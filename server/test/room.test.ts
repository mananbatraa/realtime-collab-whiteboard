import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import * as syncProtocol from 'y-protocols/sync';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import { silentLogger } from '../src/logger.js';
import { Metrics } from '../src/metrics.js';
import { MemoryPersistence, type Persistence } from '../src/persistence.js';
import { MessageType, Room, type RoomSocket } from '../src/room.js';
import { RoomManager } from '../src/rooms.js';

class FakeSocket implements RoomSocket {
  readyState = 1;
  sent: Uint8Array[] = [];
  closed: { code?: number; reason?: string } | null = null;
  send(data: Uint8Array) {
    this.sent.push(data);
  }
  close(code?: number, reason?: string) {
    this.closed = { code, reason };
    this.readyState = 3;
  }
}

function updateMessage(update: Uint8Array): Uint8Array {
  const enc = encoding.createEncoder();
  encoding.writeVarUint(enc, MessageType.Sync);
  syncProtocol.writeUpdate(enc, update);
  return encoding.toUint8Array(enc);
}

function makeUpdate(key: string, value: unknown): Uint8Array {
  const doc = new Y.Doc();
  doc.getMap('m').set(key, value);
  return Y.encodeStateAsUpdate(doc);
}

const baseOpts = (persistence: Persistence, metrics?: Metrics) => ({
  persistence,
  logger: silentLogger,
  metrics,
  persistDebounceMs: 100,
  persistMaxWaitMs: 250,
});

describe('Room persistence scheduling', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('debounces bursts but still writes within persistMaxWaitMs', async () => {
    const persistence = new MemoryPersistence();
    const save = vi.spyOn(persistence, 'save');
    const room = new Room('r', baseOpts(persistence));
    const sock = new FakeSocket();
    room.addConnection(sock);

    // An edit every 50ms keeps resetting the 100ms debounce...
    for (let i = 0; i < 4; i++) {
      room.handleMessage(sock, updateMessage(makeUpdate(`k${i}`, i)));
      await vi.advanceTimersByTimeAsync(50);
    }
    // ...but the 250ms max wait forces a write anyway.
    await vi.advanceTimersByTimeAsync(60);
    expect(save).toHaveBeenCalledTimes(1);

    // A later edit gets its own, debounced, write.
    room.handleMessage(sock, updateMessage(makeUpdate('late', true)));
    await vi.advanceTimersByTimeAsync(99);
    expect(save).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2);
    expect(save).toHaveBeenCalledTimes(2);
    await room.destroy();
  });

  it('does not write back state that was just loaded', async () => {
    const persistence = new MemoryPersistence();
    await persistence.save('r', makeUpdate('a', 1));
    const save = vi.spyOn(persistence, 'save');
    const room = new Room('r', baseOpts(persistence));
    await room.load();
    expect(room.doc.getMap('m').get('a')).toBe(1);
    await vi.advanceTimersByTimeAsync(1000);
    await room.flush();
    expect(save).not.toHaveBeenCalled();
    await room.destroy();
  });

  it('retries after a failed write and counts the error', async () => {
    const persistence = new MemoryPersistence();
    const metrics = new Metrics(() => ({ rooms: 0, connections: 0 }));
    const save = vi.spyOn(persistence, 'save').mockRejectedValueOnce(new Error('disk full'));
    const room = new Room('r', baseOpts(persistence, metrics));
    const sock = new FakeSocket();
    room.addConnection(sock);
    room.handleMessage(sock, updateMessage(makeUpdate('k', 1)));

    await room.flush();
    expect(metrics.persistErrorsTotal).toBe(1);
    expect(persistence.snapshots.has('r')).toBe(false);

    await room.flush();
    expect(save).toHaveBeenCalledTimes(2);
    expect(metrics.persistWritesTotal).toBe(1);
    expect(persistence.snapshots.has('r')).toBe(true);
    await room.destroy();
  });
});

describe('Room protocol handling', () => {
  it('starts the handshake with sync step 1 on connect', () => {
    const room = new Room('r', baseOpts(new MemoryPersistence()));
    const sock = new FakeSocket();
    room.addConnection(sock);
    expect(sock.sent).toHaveLength(1);
    expect(sock.sent[0]![0]).toBe(MessageType.Sync);
    expect(sock.sent[0]![1]).toBe(0); // messageYjsSyncStep1
  });

  it('broadcasts an update to every other socket', () => {
    const room = new Room('r', baseOpts(new MemoryPersistence()));
    const a = new FakeSocket();
    const b = new FakeSocket();
    room.addConnection(a);
    room.addConnection(b);
    b.sent = [];
    room.handleMessage(a, updateMessage(makeUpdate('x', 1)));
    expect(room.doc.getMap('m').get('x')).toBe(1);
    expect(b.sent.some((m) => m[0] === MessageType.Sync)).toBe(true);
  });

  it('drops sockets that are no longer open instead of throwing', () => {
    const room = new Room('r', baseOpts(new MemoryPersistence()));
    const a = new FakeSocket();
    const dead = new FakeSocket();
    room.addConnection(a);
    room.addConnection(dead);
    dead.readyState = 3;
    room.handleMessage(a, updateMessage(makeUpdate('x', 1)));
    expect(room.connectionCount).toBe(1);
  });

  it('closes a socket that sends an unknown sync sub-message', () => {
    const room = new Room('r', baseOpts(new MemoryPersistence()));
    const sock = new FakeSocket();
    room.addConnection(sock);
    room.handleMessage(sock, new Uint8Array([MessageType.Sync, 9]));
    expect(sock.closed?.code).toBe(1003);
    expect(room.connectionCount).toBe(0);
  });

  it('survives a corrupt update payload and keeps accepting valid ones', () => {
    // Yjs rejects the corrupt update itself (and logs it); the doc is untouched.
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const room = new Room('r', baseOpts(new MemoryPersistence()));
    const sock = new FakeSocket();
    room.addConnection(sock);
    room.handleMessage(sock, new Uint8Array([MessageType.Sync, 2, 3, 200, 200, 200]));
    room.handleMessage(sock, updateMessage(makeUpdate('ok', true)));
    expect(room.doc.getMap('m').get('ok')).toBe(true);
    consoleError.mockRestore();
  });

  it('answers a query-awareness message', () => {
    const room = new Room('r', baseOpts(new MemoryPersistence()));
    const sock = new FakeSocket();
    room.addConnection(sock);
    sock.sent = [];
    room.handleMessage(sock, new Uint8Array([MessageType.QueryAwareness]));
    expect(sock.sent[0]![0]).toBe(MessageType.Awareness);
  });
});

describe('RoomManager', () => {
  it('loads a room once even under concurrent first access', async () => {
    const persistence = new MemoryPersistence();
    const load = vi.spyOn(persistence, 'load');
    const mgr = new RoomManager(baseOpts(persistence));
    const [a, b, c] = await Promise.all([mgr.get('x'), mgr.get('x'), mgr.get('x')]);
    expect(a).toBe(b);
    expect(b).toBe(c);
    expect(load).toHaveBeenCalledTimes(1);
    await mgr.closeAll();
  });

  it('does not evict a room someone joined during the flush', async () => {
    const persistence = new MemoryPersistence();
    const mgr = new RoomManager(baseOpts(persistence));
    const room = await mgr.get('x');
    const sock = new FakeSocket();
    room.addConnection(sock);
    room.handleMessage(sock, updateMessage(makeUpdate('k', 1)));
    room.removeConnection(sock);

    const releasing = mgr.release(room);
    room.addConnection(new FakeSocket()); // joins while the flush is in flight
    await releasing;
    expect(mgr.peek('x')).toBe(room);
    await mgr.closeAll();
  });

  it('forgets a room whose load failed so the next attempt retries', async () => {
    const persistence = new MemoryPersistence();
    vi.spyOn(persistence, 'load').mockRejectedValueOnce(new Error('io'));
    const mgr = new RoomManager(baseOpts(persistence));
    await expect(mgr.get('x')).rejects.toThrow('io');
    await expect(mgr.get('x')).resolves.toBeDefined();
    await mgr.closeAll();
  });
});

function syncStep1Message(doc: Y.Doc): Uint8Array {
  const enc = encoding.createEncoder();
  encoding.writeVarUint(enc, MessageType.Sync);
  syncProtocol.writeSyncStep1(enc, doc);
  return encoding.toUint8Array(enc);
}

function step2Message(update: Uint8Array): Uint8Array {
  const manual = encoding.createEncoder();
  encoding.writeVarUint(manual, MessageType.Sync);
  encoding.writeVarUint(manual, syncProtocol.messageYjsSyncStep2);
  encoding.writeVarUint8Array(manual, update);
  return encoding.toUint8Array(manual);
}

describe('Room view-only connections', () => {
  it('sends the document to a viewer in reply to its sync step 1', () => {
    const room = new Room('r', baseOpts(new MemoryPersistence()));
    const editor = new FakeSocket();
    room.addConnection(editor);
    room.handleMessage(editor, updateMessage(makeUpdate('title', 'hello')));

    const viewer = new FakeSocket();
    room.addConnection(viewer, { readOnly: true });
    viewer.sent = [];
    const viewerDoc = new Y.Doc();
    room.handleMessage(viewer, syncStep1Message(viewerDoc));
    expect(viewer.sent).toHaveLength(1);

    // Apply the reply (step 2) to the viewer's doc.
    const reply = viewer.sent[0]!;
    const dec = decoding.createDecoder(reply);
    expect(decoding.readVarUint(dec)).toBe(MessageType.Sync);
    syncProtocol.readSyncMessage(dec, encoding.createEncoder(), viewerDoc, null);
    expect(viewerDoc.getMap('m').get('title')).toBe('hello');
  });

  it('drops document updates from a viewer but keeps the connection', () => {
    const metrics = new Metrics(() => ({ rooms: 0, connections: 0 }));
    const room = new Room('r', baseOpts(new MemoryPersistence(), metrics));
    const viewer = new FakeSocket();
    const editor = new FakeSocket();
    room.addConnection(viewer, { readOnly: true });
    room.addConnection(editor);
    editor.sent = [];

    room.handleMessage(viewer, updateMessage(makeUpdate('hacked', true)));
    room.handleMessage(viewer, step2Message(makeUpdate('also', true)));
    expect(room.doc.getMap('m').size).toBe(0);
    expect(editor.sent).toHaveLength(0);
    expect(viewer.closed).toBeNull();
    expect(metrics.readOnlyUpdatesDroppedTotal).toBe(2);
  });

  it('does not count the empty step 2 of a normal handshake as a dropped write', () => {
    const metrics = new Metrics(() => ({ rooms: 0, connections: 0 }));
    const room = new Room('r', baseOpts(new MemoryPersistence(), metrics));
    const viewer = new FakeSocket();
    room.addConnection(viewer, { readOnly: true });
    room.handleMessage(viewer, step2Message(Y.encodeStateAsUpdate(new Y.Doc())));
    expect(metrics.readOnlyUpdatesDroppedTotal).toBe(0);
  });

  it('still relays editor updates and presence to viewers', () => {
    const room = new Room('r', baseOpts(new MemoryPersistence()));
    const viewer = new FakeSocket();
    const editor = new FakeSocket();
    room.addConnection(viewer, { readOnly: true });
    room.addConnection(editor);
    viewer.sent = [];
    room.handleMessage(editor, updateMessage(makeUpdate('x', 1)));
    expect(room.doc.getMap('m').get('x')).toBe(1);
    expect(viewer.sent.some((m) => m[0] === MessageType.Sync)).toBe(true);
  });

  it('closes a viewer that sends an unknown sync message type', () => {
    const room = new Room('r', baseOpts(new MemoryPersistence()));
    const viewer = new FakeSocket();
    room.addConnection(viewer, { readOnly: true });
    room.handleMessage(viewer, new Uint8Array([MessageType.Sync, 9, 0]));
    expect(viewer.closed?.code).toBe(1003);
    expect(room.connectionCount).toBe(0);
  });
});
