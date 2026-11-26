import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { FilePersistence, MemoryPersistence, isValidRoomName } from '../src/persistence.js';

describe('isValidRoomName', () => {
  it.each(['a', 'demo', 'team-42_board', 'A'.repeat(64)])('accepts %s', (name) => {
    expect(isValidRoomName(name)).toBe(true);
  });

  it.each(['', '-lead', '_lead', '../etc', 'a/b', 'a.b', 'space here', 'A'.repeat(65), 'ünicode'])(
    'rejects %j',
    (name) => {
      expect(isValidRoomName(name)).toBe(false);
    },
  );
});

describe('FilePersistence', () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), 'wb-persist-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('returns null for a room that was never saved', async () => {
    expect(await new FilePersistence(dir).load('nope')).toBeNull();
  });

  it('round-trips a Yjs snapshot and creates the directory lazily', async () => {
    const nested = path.join(dir, 'nested', 'data');
    const store = new FilePersistence(nested);
    const doc = new Y.Doc();
    doc.getMap('shapes').set('a', 1);
    await store.save('room1', Y.encodeStateAsUpdate(doc));

    const restored = new Y.Doc();
    const state = await store.load('room1');
    expect(state).not.toBeNull();
    Y.applyUpdate(restored, state!);
    expect(restored.getMap('shapes').get('a')).toBe(1);
  });

  it('overwrites atomically and leaves no temp files', async () => {
    const store = new FilePersistence(dir);
    await Promise.all(
      Array.from({ length: 20 }, (_, i) => store.save('r', new Uint8Array([i]))),
    );
    const files = await readdir(dir);
    expect(files).toEqual(['r.ybin']);
    const data = await store.load('r');
    expect(data?.length).toBe(1);
  });

  it('deletes a room', async () => {
    const store = new FilePersistence(dir);
    await store.save('r', new Uint8Array([1]));
    await store.delete('r');
    expect(await store.load('r')).toBeNull();
    await expect(store.delete('r')).resolves.toBeUndefined();
  });
});

describe('MemoryPersistence', () => {
  it('stores a copy so later mutation of the input does not leak', async () => {
    const store = new MemoryPersistence();
    const input = new Uint8Array([1, 2, 3]);
    await store.save('r', input);
    input[0] = 9;
    expect([...(await store.load('r'))!]).toEqual([1, 2, 3]);
    await store.delete('r');
    expect(await store.load('r')).toBeNull();
  });
});
