import type { Awareness } from 'y-protocols/awareness';
import type { Point } from '../board/types';
import type { UserIdentity } from './identity';

/** What each client publishes through Yjs awareness. */
export interface PresenceState {
  user: UserIdentity;
  /** Pointer position in board coordinates, or null when off the canvas. */
  cursor: Point | null;
  /** Ids of the shapes this user has selected. */
  selection: string[];
  /** Watching through a view-only link. */
  viewer?: boolean;
}

export interface Peer extends PresenceState {
  clientId: number;
}

function isPresence(v: unknown): v is PresenceState {
  if (!v || typeof v !== 'object') return false;
  const s = v as Record<string, unknown>;
  const user = s.user as Record<string, unknown> | undefined;
  if (!user || typeof user.name !== 'string' || typeof user.color !== 'string') return false;
  const c = s.cursor as Record<string, unknown> | null | undefined;
  if (c != null && (typeof c.x !== 'number' || typeof c.y !== 'number')) return false;
  return s.selection === undefined || Array.isArray(s.selection);
}

/** Everyone else in the room with a well-formed presence state. */
export function getPeers(awareness: Awareness): Peer[] {
  const peers: Peer[] = [];
  awareness.getStates().forEach((state, clientId) => {
    if (clientId === awareness.clientID || !isPresence(state)) return;
    peers.push({
      clientId,
      user: state.user,
      cursor: state.cursor ?? null,
      selection: (state.selection ?? []).filter((id): id is string => typeof id === 'string'),
      viewer: state.viewer === true,
    });
  });
  return peers.sort((a, b) => a.clientId - b.clientId);
}

/**
 * Calls `fn` at most once per `ms`, always delivering the latest arguments
 * (trailing call). Used for cursor updates, which would otherwise send a
 * message per pointermove.
 */
export function throttle<A extends unknown[]>(
  fn: (...args: A) => void,
  ms: number,
): ((...args: A) => void) & { flush(): void; cancel(): void } {
  let last = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let pending: A | null = null;

  const run = () => {
    timer = null;
    last = Date.now();
    if (pending) {
      const args = pending;
      pending = null;
      fn(...args);
    }
  };

  const throttled = (...args: A) => {
    pending = args;
    const wait = ms - (Date.now() - last);
    if (wait <= 0) {
      if (timer) clearTimeout(timer);
      run();
    } else if (!timer) {
      timer = setTimeout(run, wait);
    }
  };
  throttled.flush = () => {
    if (timer) clearTimeout(timer);
    run();
  };
  throttled.cancel = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    pending = null;
  };
  return throttled;
}
