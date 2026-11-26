/** Display identity shown to other people in the room. */
export interface UserIdentity {
  name: string;
  color: string;
}

export const PEER_COLORS = [
  '#e03131',
  '#2f9e44',
  '#1971c2',
  '#f08c00',
  '#9c36b5',
  '#0c8599',
  '#e64980',
  '#5c940d',
] as const;

const ADJECTIVES = ['Swift', 'Calm', 'Bright', 'Clever', 'Bold', 'Quiet', 'Lucky', 'Sunny'];
const ANIMALS = ['Otter', 'Falcon', 'Panda', 'Lynx', 'Heron', 'Koala', 'Fox', 'Orca'];

const STORAGE_KEY = 'whiteboard.identity';

export function randomIdentity(random: () => number = Math.random): UserIdentity {
  const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)]!;
  return { name: `${pick(ADJECTIVES)} ${pick(ANIMALS)}`, color: pick(PEER_COLORS) };
}

function isIdentity(v: unknown): v is UserIdentity {
  if (!v || typeof v !== 'object') return false;
  const o = v as Record<string, unknown>;
  return typeof o.name === 'string' && o.name.trim() !== '' && typeof o.color === 'string';
}

/** Identity remembered across visits; storage failures fall back to a fresh one. */
export function loadIdentity(storage: Pick<Storage, 'getItem' | 'setItem'> | null = safeStorage()): UserIdentity {
  try {
    const raw = storage?.getItem(STORAGE_KEY);
    if (raw) {
      const parsed: unknown = JSON.parse(raw);
      if (isIdentity(parsed)) return { name: parsed.name.slice(0, 32), color: parsed.color };
    }
  } catch {
    // fall through
  }
  const fresh = randomIdentity();
  saveIdentity(fresh, storage);
  return fresh;
}

export function saveIdentity(identity: UserIdentity, storage: Pick<Storage, 'setItem'> | null = safeStorage()): void {
  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify(identity));
  } catch {
    // Private mode or blocked storage: identity just won't persist.
  }
}

function safeStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/**
 * Keeps `mine` unless a peer already uses it; then the first palette colour
 * nobody uses (or `mine` if the palette is exhausted). Only the newer client
 * (higher id) gives way, so two clashing clients don't both switch.
 */
export function distinctColor(
  mine: string,
  myClientId: number,
  peers: ReadonlyArray<{ clientId: number; color: string }>,
  palette: readonly string[] = PEER_COLORS,
): string {
  const clash = peers.some((p) => p.color === mine && p.clientId < myClientId);
  if (!clash) return mine;
  const taken = new Set(peers.map((p) => p.color));
  return palette.find((c) => !taken.has(c)) ?? mine;
}
