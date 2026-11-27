import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import * as Y from 'yjs';
import { FilePersistence, MemoryPersistence } from '../src/persistence.js';
import { connect, startServer, synced, waitFor, type TestClient, type TestServer } from './helpers.js';

const servers: TestServer[] = [];
const clients: TestClient[] = [];

async function server(...args: Parameters<typeof startServer>) {
  const s = await startServer(...args);
  servers.push(s);
  return s;
}
function client(url: string, room: string, doc?: Y.Doc) {
  const c = connect(url, room, doc);
  clients.push(c);
  return c;
}

afterEach(async () => {
  clients.splice(0).forEach((c) => c.destroy());
  await Promise.all(servers.splice(0).map((s) => s.server.close()));
});

/** Opens a raw socket and resolves with the HTTP status of a rejected upgrade. */
function upgradeStatus(url: string, headers: Record<string, string> = {}): Promise<number> {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, { headers });
    ws.on('unexpected-response', (_req, res) => {
      resolve(res.statusCode ?? 0);
      ws.terminate();
    });
    ws.on('open', () => {
      ws.close();
      resolve(101);
    });
    ws.on('error', (err) => reject(err));
  });
}

describe('document sync', () => {
  it('syncs edits between two clients in the same room', async () => {
    const s = await server();
    const a = client(s.url, 'room1');
    const b = client(s.url, 'room1');
    await Promise.all([synced(a), synced(b)]);

    a.doc.getMap('shapes').set('r1', { type: 'rect', x: 10 });
    await waitFor(() => b.doc.getMap('shapes').has('r1'), 3000, 'edit to reach b');
    expect(b.doc.getMap('shapes').get('r1')).toEqual({ type: 'rect', x: 10 });

    b.doc.getMap('shapes').delete('r1');
    await waitFor(() => !a.doc.getMap('shapes').has('r1'), 3000, 'delete to reach a');
  });

  it('gives a late joiner the full current state', async () => {
    const s = await server();
    const a = client(s.url, 'late');
    await synced(a);
    const arr = a.doc.getArray<number>('items');
    arr.push([1, 2, 3]);

    const b = client(s.url, 'late');
    await synced(b);
    await waitFor(() => b.doc.getArray('items').length === 3);
    expect(b.doc.getArray('items').toArray()).toEqual([1, 2, 3]);
  });

  it('keeps rooms isolated from each other', async () => {
    const s = await server();
    const a = client(s.url, 'alpha');
    const b = client(s.url, 'beta');
    await Promise.all([synced(a), synced(b)]);
    a.doc.getMap('m').set('k', 'alpha-only');
    // Give the edit time to (not) arrive.
    await new Promise((r) => setTimeout(r, 150));
    expect(b.doc.getMap('m').has('k')).toBe(false);
  });

  it('converges when many clients edit concurrently (CRDT merge through the server)', async () => {
    const s = await server();
    const n = 8;
    const perClient = 25;
    const cs = Array.from({ length: n }, () => client(s.url, 'stress'));
    await Promise.all(cs.map(synced));

    // Every client writes at the same time: distinct keys plus contested ones.
    cs.forEach((c, i) => {
      const map = c.doc.getMap<number>('m');
      for (let j = 0; j < perClient; j++) {
        c.doc.transact(() => {
          map.set(`c${i}-${j}`, j);
          map.set(`shared-${j % 5}`, i);
        });
      }
      c.doc.getArray<string>('log').push([`client-${i}`]);
    });

    const expectedKeys = n * perClient + 5;
    await waitFor(
      () => cs.every((c) => c.doc.getMap('m').size === expectedKeys && c.doc.getArray('log').length === n),
      8000,
      'all clients to converge',
    );
    const reference = cs[0]!.doc.getMap('m').toJSON();
    const referenceLog = cs[0]!.doc.getArray('log').toJSON();
    for (const c of cs) {
      expect(c.doc.getMap('m').toJSON()).toEqual(reference);
      expect(c.doc.getArray('log').toJSON()).toEqual(referenceLog);
    }
    // The server's copy matches the clients' too.
    const room = s.server.rooms.peek('stress')!;
    expect(room.doc.getMap('m').toJSON()).toEqual(reference);
  });
});

describe('presence (awareness)', () => {
  it('shares cursors and removes them when a client disconnects', async () => {
    const s = await server();
    const a = client(s.url, 'presence');
    const b = client(s.url, 'presence');
    await Promise.all([synced(a), synced(b)]);

    a.provider.awareness.setLocalState({ user: { name: 'Ada' }, cursor: { x: 1, y: 2 } });
    const aId = a.doc.clientID;
    await waitFor(() => b.provider.awareness.getStates().get(aId)?.cursor?.x === 1, 3000, 'cursor');

    a.provider.awareness.setLocalStateField('cursor', { x: 50, y: 60 });
    await waitFor(() => b.provider.awareness.getStates().get(aId)?.cursor?.x === 50, 3000, 'move');

    // Hard drop (no graceful awareness removal from the client): the server
    // must clean up the presence it relayed for that socket.
    (a.provider.ws as unknown as { terminate?: () => void } | null)?.terminate?.();
    a.provider.shouldConnect = false;
    await waitFor(() => !b.provider.awareness.getStates().has(aId), 5000, 'cursor removal');
  });

  it('sends existing presence to a client that joins later', async () => {
    const s = await server();
    const a = client(s.url, 'presence2');
    await synced(a);
    a.provider.awareness.setLocalState({ user: { name: 'Grace' } });
    await waitFor(() => s.server.rooms.peek('presence2')?.awareness.getStates().has(a.doc.clientID) ?? false);

    const b = client(s.url, 'presence2');
    await synced(b);
    await waitFor(
      () => b.provider.awareness.getStates().get(a.doc.clientID)?.user?.name === 'Grace',
      3000,
      'existing presence',
    );
  });
});

describe('persistence', () => {
  it('restores a room after a server restart (file storage)', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'wb-restart-'));
    try {
      const first = await startServer({}, new FilePersistence(dir));
      const a = connect(first.url, 'durable');
      await synced(a);
      a.doc.getMap('shapes').set('s1', { type: 'ellipse' });
      await waitFor(() => first.server.rooms.peek('durable')?.doc.getMap('shapes').has('s1') ?? false);
      a.destroy();
      await first.server.close();

      const second = await server({}, new FilePersistence(dir));
      const b = client(second.url, 'durable');
      await synced(b);
      await waitFor(() => b.doc.getMap('shapes').has('s1'), 3000, 'restored shape');
      expect(b.doc.getMap('shapes').get('s1')).toEqual({ type: 'ellipse' });
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('debounces snapshots while clients are connected', async () => {
    const persistence = new MemoryPersistence();
    const s = await server({ persistDebounceMs: 30, persistMaxWaitMs: 5000 }, persistence);
    const a = client(s.url, 'debounced');
    await synced(a);
    a.doc.getMap('m').set('x', 1);
    await waitFor(() => persistence.snapshots.has('debounced'), 3000, 'snapshot');
    const doc = new Y.Doc();
    Y.applyUpdate(doc, persistence.snapshots.get('debounced')!);
    expect(doc.getMap('m').get('x')).toBe(1);
  });

  it('unloads an empty room after flushing it', async () => {
    const persistence = new MemoryPersistence();
    const s = await server({ persistDebounceMs: 10_000, persistMaxWaitMs: 10_000 }, persistence);
    const a = client(s.url, 'evict');
    await synced(a);
    a.doc.getMap('m').set('k', 'v');
    await waitFor(() => s.server.rooms.peek('evict')?.doc.getMap('m').has('k') ?? false);
    expect(persistence.snapshots.has('evict')).toBe(false); // debounce not elapsed yet

    a.destroy();
    await waitFor(() => s.server.rooms.peek('evict') === undefined, 3000, 'eviction');
    expect(persistence.snapshots.has('evict')).toBe(true);
    expect(s.server.rooms.size).toBe(0);
  });
});

describe('connection policy', () => {
  it('rejects invalid room names and unknown paths', async () => {
    const s = await server();
    const base = `ws://127.0.0.1:${s.port}`;
    expect(await upgradeStatus(`${base}/ws/bad.name`)).toBe(400);
    expect(await upgradeStatus(`${base}/ws/`)).toBe(400);
    expect(await upgradeStatus(`${base}/other/room`)).toBe(404);
    expect(await upgradeStatus(`${base}/ws/good-room`)).toBe(101);
    expect(s.server.metrics.connectionsRejectedTotal).toBe(3);
  });

  it('enforces the origin allowlist when configured', async () => {
    const s = await server({ allowedOrigins: ['https://board.example'] });
    const url = `ws://127.0.0.1:${s.port}/ws/room`;
    expect(await upgradeStatus(url, { Origin: 'https://evil.example' })).toBe(403);
    expect(await upgradeStatus(url)).toBe(403);
    expect(await upgradeStatus(url, { Origin: 'https://board.example' })).toBe(101);
  });

  it('caps connections per room', async () => {
    const s = await server({ maxConnectionsPerRoom: 2 });
    const a = client(s.url, 'small');
    const b = client(s.url, 'small');
    await Promise.all([synced(a), synced(b)]);
    expect(await upgradeStatus(`${s.url}/small`)).toBe(503);
    // Other rooms are unaffected.
    expect(await upgradeStatus(`${s.url}/other`)).toBe(101);
  });

  it('closes a socket that sends a malformed message without breaking the room', async () => {
    const s = await server();
    const good = client(s.url, 'robust');
    await synced(good);

    const bad = new WebSocket(`${s.url}/robust`);
    const closeCode = new Promise<number>((resolve) => bad.on('close', (code) => resolve(code)));
    await new Promise((r) => bad.on('open', r));
    bad.send(new Uint8Array([42, 1, 2, 3])); // unknown message type
    expect(await closeCode).toBe(1003);

    good.doc.getMap('m').set('still', 'works');
    await waitFor(() => s.server.rooms.peek('robust')?.doc.getMap('m').get('still') === 'works');
  });

  it('rejects frames larger than MAX_MESSAGE_BYTES', async () => {
    const s = await server({ maxMessageBytes: 1024 });
    const ws = new WebSocket(`${s.url}/big`);
    await new Promise((r) => ws.on('open', r));
    const closeCode = new Promise<number>((resolve) => ws.on('close', (code) => resolve(code)));
    ws.send(new Uint8Array(4096));
    expect(await closeCode).toBe(1009);
  });
});

describe('HTTP endpoints', () => {
  it('serves health and Prometheus metrics', async () => {
    const s = await server();
    const a = client(s.url, 'm1');
    await synced(a);
    const health = await fetch(`http://127.0.0.1:${s.port}/healthz`);
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ status: 'ok', rooms: 1, connections: 1 });

    const metrics = await (await fetch(`http://127.0.0.1:${s.port}/metrics`)).text();
    expect(metrics).toContain('whiteboard_connections_active 1');
    expect(metrics).toMatch(/whiteboard_messages_received_total [1-9]/);
  });

  it('returns 404 for other paths when no static dir is configured', async () => {
    const s = await server();
    expect((await fetch(`http://127.0.0.1:${s.port}/`)).status).toBe(404);
  });

  it('serves the built client with SPA fallback and blocks traversal', async () => {
    const outer = await mkdtemp(path.join(tmpdir(), 'wb-static-'));
    const dir = path.join(outer, 'public');
    try {
      await mkdir(path.join(dir, 'assets'), { recursive: true });
      await writeFile(path.join(outer, 'secret.txt'), 'top secret');
      await writeFile(path.join(dir, 'index.html'), '<!doctype html><title>wb</title>');
      await writeFile(path.join(dir, 'assets', 'app.js'), 'console.log(1)');
      const s = await server({ staticDir: dir });
      const base = `http://127.0.0.1:${s.port}`;

      const index = await fetch(`${base}/`);
      expect(index.status).toBe(200);
      expect(index.headers.get('content-type')).toContain('text/html');

      const asset = await fetch(`${base}/assets/app.js`);
      expect(await asset.text()).toBe('console.log(1)');
      expect(asset.headers.get('cache-control')).toContain('immutable');

      const spa = await fetch(`${base}/board/some-room`);
      expect(spa.status).toBe(200);
      expect(await spa.text()).toContain('<title>wb</title>');

      expect((await fetch(`${base}/assets/missing.js`)).status).toBe(404);
      // Encoded and raw dot segments must never reach files outside the root.
      for (const p of ['/%2e%2e/secret.txt', '/..%2fsecret.txt', '/assets/..%2f..%2fsecret.txt']) {
        const res = await fetch(`${base}${p}`);
        expect(await res.text()).not.toContain('top secret');
      }
    } finally {
      await rm(outer, { recursive: true, force: true });
    }
  });
});

describe('view-only links', () => {
  async function viewToken(port: number, room: string): Promise<string> {
    const res = await fetch(`http://127.0.0.1:${port}/api/rooms/${room}/view-link`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { room: string; token: string };
    expect(body.room).toBe(room);
    return body.token;
  }

  it('issues a stable token per room and validates the room name', async () => {
    const s = await server();
    const base = `http://127.0.0.1:${s.port}/api/rooms`;
    expect(await viewToken(s.port, 'shared')).toBe(await viewToken(s.port, 'shared'));
    expect((await fetch(`${base}/bad.name/view-link`)).status).toBe(400);
    expect((await fetch(`${base}/%E0%A4%A/view-link`)).status).toBe(400);
    expect((await fetch(`${base}/shared/view-link`, { method: 'POST' })).status).toBe(405);
  });

  it('lets a viewer watch live edits but not make any', async () => {
    const s = await server();
    const token = await viewToken(s.port, 'gallery');
    const editor = client(s.url, 'gallery');
    editor.doc.getMap('m').set('before', 1);
    await synced(editor);

    const viewer = client(s.url, `view/${token}`);
    await synced(viewer);
    await waitFor(() => viewer.doc.getMap('m').get('before') === 1, 3000, 'initial state');

    editor.doc.getMap('m').set('live', 2);
    await waitFor(() => viewer.doc.getMap('m').get('live') === 2, 3000, 'live update');

    viewer.doc.getMap('m').set('vandal', true);
    // Give the server time to (not) apply and relay it.
    editor.doc.getMap('m').set('after', 3);
    await waitFor(() => viewer.doc.getMap('m').get('after') === 3, 3000, 'later update');
    expect(s.server.rooms.peek('gallery')?.doc.getMap('m').has('vandal')).toBe(false);
    expect(editor.doc.getMap('m').has('vandal')).toBe(false);
    expect(s.server.metrics.readOnlyUpdatesDroppedTotal).toBeGreaterThan(0);
    const metrics = await (await fetch(`http://127.0.0.1:${s.port}/metrics`)).text();
    expect(metrics).toMatch(/whiteboard_readonly_updates_dropped_total [1-9]/);
  });

  it('shares presence between viewers and editors', async () => {
    const s = await server();
    const token = await viewToken(s.port, 'presence-view');
    const editor = client(s.url, 'presence-view');
    const viewer = client(s.url, `view/${token}`);
    await Promise.all([synced(editor), synced(viewer)]);
    viewer.provider.awareness.setLocalStateField('user', { name: 'Viewer' });
    await waitFor(
      () => [...editor.provider.awareness.getStates().values()].some((st) => st.user?.name === 'Viewer'),
      3000,
      'viewer presence',
    );
  });

  it('rejects forged tokens and tokens from another server secret', async () => {
    const s = await server({ shareSecret: 'first-secret-0123456789' });
    const other = await server({ shareSecret: 'other-secret-0123456789' });
    const foreign = await viewToken(other.port, 'room');
    const base = `ws://127.0.0.1:${s.port}/ws/view`;
    expect(await upgradeStatus(`${base}/${foreign}`)).toBe(403);
    expect(await upgradeStatus(`${base}/room`)).toBe(403);
    expect(await upgradeStatus(`${base}/`)).toBe(403);
    expect(await upgradeStatus(`${base}/${await viewToken(s.port, 'room')}`)).toBe(101);
  });

  it('keeps view links valid across a restart when SHARE_SECRET is set', async () => {
    const a = await server({ shareSecret: 'stable-secret-0123456789' });
    const token = await viewToken(a.port, 'durable');
    const b = await server({ shareSecret: 'stable-secret-0123456789' });
    expect(await upgradeStatus(`ws://127.0.0.1:${b.port}/ws/view/${token}`)).toBe(101);
  });

  it('a room literally named "view" is still an ordinary room', async () => {
    const s = await server();
    expect(await upgradeStatus(`ws://127.0.0.1:${s.port}/ws/view`)).toBe(101);
  });

  it('rejects room paths with broken percent-encoding', async () => {
    const s = await server();
    expect(await upgradeStatus(`ws://127.0.0.1:${s.port}/ws/%E0%A4%A`)).toBe(400);
  });
});

describe('room history API', () => {
  const api = (s: TestServer, p: string, init?: RequestInit) =>
    fetch(`http://127.0.0.1:${s.port}/api/rooms/${p}`, init);

  it('saves a checkpoint of a live room and serves it back', async () => {
    const s = await server();
    const a = client(s.url, 'hist');
    await synced(a);
    a.doc.getMap('shapes').set('r1', 'rect');

    // A checkpoint taken right after an edit still captures it.
    await waitFor(() => s.server.rooms.peek('hist')?.doc.getMap('shapes').has('r1') ?? false);
    const created = await api(s, 'hist/versions', { method: 'POST' });
    expect(created.status).toBe(201);
    const info = (await created.json()) as { id: string; reason: string; bytes: number };
    expect(info.reason).toBe('manual');

    // The newest entry is the checkpoint (an automatic version may precede it).
    const list = (await (await api(s, 'hist/versions')).json()) as { versions: unknown[] };
    expect(list.versions[0]).toEqual(info);

    const res = await api(s, `hist/versions/${info.id}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/octet-stream');
    const doc = new Y.Doc();
    Y.applyUpdate(doc, new Uint8Array(await res.arrayBuffer()));
    expect(doc.getMap('shapes').get('r1')).toBe('rect');

    const metrics = await (await fetch(`http://127.0.0.1:${s.port}/metrics`)).text();
    expect(metrics).toMatch(/whiteboard_history_versions_total [1-9]/);
  });

  it('checkpoints a room nobody has open, from storage, and unloads it again', async () => {
    const persistence = new MemoryPersistence();
    const stored = new Y.Doc();
    stored.getMap('shapes').set('saved', 1);
    await persistence.save('cold', Y.encodeStateAsUpdate(stored));
    const s = await server({}, persistence);

    const created = await api(s, 'cold/versions?reason=restore', { method: 'POST' });
    expect(created.status).toBe(201);
    const info = (await created.json()) as { id: string; reason: string };
    expect(info.reason).toBe('restore');
    expect(s.server.rooms.size).toBe(0);
    const doc = new Y.Doc();
    Y.applyUpdate(doc, (await s.server.history!.get('cold', info.id))!);
    expect(doc.getMap('shapes').get('saved')).toBe(1);
  });

  it('validates rooms, reasons, ids and methods', async () => {
    const s = await server();
    expect((await api(s, 'bad%20room/versions')).status).toBe(400);
    expect((await api(s, '%E0%A4%A/versions')).status).toBe(400);
    expect((await api(s, 'ok/versions?reason=auto', { method: 'POST' })).status).toBe(400);
    expect((await api(s, 'ok/versions/1790000000000-auto')).status).toBe(404);
    expect((await api(s, 'ok/versions/..%2F..%2Fsecret')).status).toBe(404);
    expect((await api(s, 'ok/versions', { method: 'DELETE' })).status).toBe(405);
    expect((await api(s, 'ok/view-link', { method: 'POST' })).status).toBe(405);
    expect((await api(s, 'ok/other')).status).toBe(404);
    expect((await fetch(`http://127.0.0.1:${s.port}/api/nope`)).status).toBe(404);
    expect(await (await api(s, 'ok/versions')).json()).toEqual({ room: 'ok', enabled: true, versions: [] });
  });

  it('refuses checkpoints from origins outside the allowlist', async () => {
    const s = await server({ allowedOrigins: ['https://board.example'] });
    const post = (origin?: string) =>
      api(s, 'o/versions', { method: 'POST', headers: origin ? { Origin: origin } : {} });
    expect((await post('https://evil.example')).status).toBe(403);
    expect((await post()).status).toBe(403);
    expect((await post('https://board.example')).status).toBe(201);
  });

  it('reports history as disabled when HISTORY_MAX_VERSIONS is 0', async () => {
    const s = await server({ historyMaxVersions: 0 });
    expect(await (await api(s, 'x/versions')).json()).toEqual({ room: 'x', enabled: false, versions: [] });
    expect((await api(s, 'x/versions', { method: 'POST' })).status).toBe(409);
  });

  it('keeps versions on disk next to the room snapshots', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'wb-hist-'));
    try {
      const s = await server({ persistence: 'file', dataDir: dir }, new FilePersistence(dir));
      const a = client(s.url, 'disk');
      await synced(a);
      a.doc.getMap('shapes').set('k', 1);
      const info = (await (await api(s, 'disk/versions', { method: 'POST' })).json()) as { id: string };
      expect(existsSync(path.join(dir, 'history', 'disk', `${info.id}.ybin`))).toBe(true);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
