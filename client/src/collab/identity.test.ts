import { describe, expect, it } from 'vitest';
import { loadIdentity, PEER_COLORS, randomIdentity, saveIdentity } from './identity';

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
  };
}

describe('identity', () => {
  it('generates a name and a palette colour', () => {
    const id = randomIdentity(() => 0);
    expect(id).toEqual({ name: 'Swift Otter', color: PEER_COLORS[0] });
  });

  it('creates and remembers an identity', () => {
    const storage = memoryStorage();
    const first = loadIdentity(storage);
    expect(loadIdentity(storage)).toEqual(first);
  });

  it('replaces corrupt or invalid stored data', () => {
    for (const bad of ['{not json', '{"name":"","color":"#fff"}', '"str"']) {
      const storage = memoryStorage({ 'whiteboard.identity': bad });
      const id = loadIdentity(storage);
      expect(id.name.length).toBeGreaterThan(0);
    }
  });

  it('truncates long stored names', () => {
    const storage = memoryStorage({ 'whiteboard.identity': JSON.stringify({ name: 'x'.repeat(100), color: '#000' }) });
    expect(loadIdentity(storage).name).toHaveLength(32);
  });

  it('survives storage that throws', () => {
    const throwing = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: () => {
        throw new Error('blocked');
      },
    };
    expect(loadIdentity(throwing).name).toBeTruthy();
    expect(() => saveIdentity({ name: 'a', color: '#000' }, throwing)).not.toThrow();
    expect(loadIdentity(null).name).toBeTruthy();
  });
});
