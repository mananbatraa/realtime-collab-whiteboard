import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  FileVersionStore,
  MemoryVersionStore,
  parseVersionId,
  versionsToPrune,
  type VersionInfo,
  type VersionStore,
} from '../src/history.js';

const bytes = (...values: number[]) => new Uint8Array(values);
const T0 = 1_790_000_000_000;

describe('parseVersionId', () => {
  it('accepts well-formed ids only', () => {
    expect(parseVersionId(`${T0}-auto`)).toEqual({ createdAt: T0, reason: 'auto' });
    expect(parseVersionId(`${T0}-restore`)).toEqual({ createdAt: T0, reason: 'restore' });
    for (const bad of ['', `${T0}`, `${T0}-other`, `../${T0}-auto`, `${T0}-auto.ybin`, '123-auto', `${T0}-auto/x`]) {
      expect(parseVersionId(bad)).toBeNull();
    }
  });
});

describe('versionsToPrune', () => {
  const v = (createdAt: number, reason: VersionInfo['reason']): VersionInfo => ({
    id: `${createdAt}-${reason}`,
    createdAt,
    reason,
    bytes: 1,
  });

  it('keeps everything under the limit', () => {
    expect(versionsToPrune([v(1, 'auto'), v(2, 'auto')], 2)).toEqual([]);
  });

  it('drops the oldest automatic versions before any manual one', () => {
    const versions = [v(5, 'auto'), v(4, 'manual'), v(3, 'auto'), v(2, 'restore'), v(1, 'manual')];
    expect(versionsToPrune(versions, 3).map((x) => x.createdAt)).toEqual([3, 5]);
  });

  it('drops the oldest manual versions once no automatic ones are left', () => {
    const versions = [v(3, 'manual'), v(2, 'restore'), v(1, 'manual')];
    expect(versionsToPrune(versions, 1).map((x) => x.createdAt)).toEqual([1, 2]);
  });
});

let dir: string;
beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'wb-history-'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const stores: [string, (max: number) => VersionStore][] = [
  ['MemoryVersionStore', (max) => new MemoryVersionStore(max)],
  ['FileVersionStore', (max) => new FileVersionStore(dir, max)],
];

describe.each(stores)('%s', (_name, make) => {
  it('stores versions and lists them newest first', async () => {
    const store = make(10);
    expect(await store.list('r')).toEqual([]);
    const a = await store.add('r', bytes(1), 'auto', T0);
    const b = await store.add('r', bytes(2, 2), 'manual', T0 + 1000);
    expect(a).toEqual({ id: `${T0}-auto`, createdAt: T0, reason: 'auto', bytes: 1 });
    expect(await store.list('r')).toEqual([b, a]);
    expect(await store.get('r', a.id)).toEqual(bytes(1));
    expect(await store.get('r', b.id)).toEqual(bytes(2, 2));
  });

  it('keeps rooms separate and returns null for unknown or malformed ids', async () => {
    const store = make(10);
    const a = await store.add('one', bytes(1), 'manual', T0);
    expect(await store.list('two')).toEqual([]);
    expect(await store.get('two', a.id)).toBeNull();
    expect(await store.get('one', `${T0 + 5}-auto`)).toBeNull();
    expect(await store.get('one', '../one')).toBeNull();
  });

  it('never gives two versions the same id, even in the same millisecond', async () => {
    const store = make(10);
    const a = await store.add('r', bytes(1), 'manual', T0);
    const b = await store.add('r', bytes(2), 'manual', T0);
    expect(a.id).not.toBe(b.id);
    expect(await store.get('r', a.id)).toEqual(bytes(1));
    expect(await store.get('r', b.id)).toEqual(bytes(2));
  });

  it('prunes to the limit, keeping manual checkpoints longest', async () => {
    const store = make(3);
    await store.add('r', bytes(1), 'manual', T0);
    await store.add('r', bytes(2), 'auto', T0 + 1);
    await store.add('r', bytes(3), 'auto', T0 + 2);
    await store.add('r', bytes(4), 'auto', T0 + 3);
    const ids = (await store.list('r')).map((v) => v.id);
    expect(ids).toEqual([`${T0 + 3}-auto`, `${T0 + 2}-auto`, `${T0}-manual`]);
  });

  it('returns a copy, so callers cannot change a stored version', async () => {
    const store = make(10);
    const state = bytes(1, 2, 3);
    const v = await store.add('r', state, 'manual', T0);
    state[0] = 9;
    const read = await store.get('r', v.id);
    read![1] = 9;
    expect(await store.get('r', v.id)).toEqual(bytes(1, 2, 3));
  });
});

describe('FileVersionStore on disk', () => {
  it('survives a new instance and ignores stray files', async () => {
    const first = new FileVersionStore(dir, 10);
    const v = await first.add('r', bytes(7), 'manual', T0);
    await writeFile(path.join(dir, 'r', 'notes.txt'), 'hello');
    await writeFile(path.join(dir, 'r', 'garbage.ybin'), 'x');
    const second = new FileVersionStore(dir, 10);
    expect(await second.list('r')).toEqual([v]);
    expect(await second.get('r', v.id)).toEqual(bytes(7));
  });

  it('leaves no temp files behind and deletes pruned versions', async () => {
    const store = new FileVersionStore(dir, 1);
    await store.add('r', bytes(1), 'auto', T0);
    await store.add('r', bytes(2), 'auto', T0 + 1);
    expect(await readdir(path.join(dir, 'r'))).toEqual([`${T0 + 1}-auto.ybin`]);
  });
});
