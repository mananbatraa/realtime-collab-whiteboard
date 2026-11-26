import { describe, expect, it } from 'vitest';
import { distinctColor, loadIdentity, PEER_COLORS, randomIdentity, saveIdentity } from './identity';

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

describe('distinctColor', () => {
  const [red, green, blue] = PEER_COLORS;
  it('keeps my colour when nobody else has it', () => {
    expect(distinctColor(red!, 5, [{ clientId: 1, color: green! }])).toBe(red);
  });
  it('switches to an unused colour when an older client has mine', () => {
    expect(
      distinctColor(red!, 5, [
        { clientId: 1, color: red! },
        { clientId: 2, color: green! },
      ]),
    ).toBe(blue);
  });
  it('lets the newer client switch, not the older one', () => {
    expect(distinctColor(red!, 1, [{ clientId: 5, color: red! }])).toBe(red);
  });
  it('keeps my colour when the palette is used up', () => {
    const peers = PEER_COLORS.map((color, i) => ({ clientId: i, color }));
    expect(distinctColor(red!, 99, peers)).toBe(red);
  });
});
