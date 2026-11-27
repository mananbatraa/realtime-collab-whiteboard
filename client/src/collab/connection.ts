import { IndexeddbPersistence } from 'y-indexeddb';
import { WebsocketProvider } from 'y-websocket';
import * as Y from 'yjs';
import { Board } from '../board/board';
import type { UserIdentity } from './identity';
import type { PresenceState } from './presence';

export type ConnectionStatus = 'connecting' | 'connected' | 'disconnected';

/** What a page is connected to: a room it can edit, or a view-only link. */
export type BoardAccess = { mode: 'edit'; room: string } | { mode: 'view'; token: string };

export interface Connection {
  /** True for a view-only link: the server drops document edits, so the UI offers none. */
  readOnly: boolean;
  doc: Y.Doc;
  board: Board;
  provider: WebsocketProvider;
  /**
   * Local copy of the board in IndexedDB, or null where IndexedDB is not
   * available. It makes a revisited board render before the network answers
   * and keeps edits made while offline until the server is reachable again.
   */
  local: IndexeddbPersistence | null;
  destroy(): void;
}

/** IndexedDB database name for a room's local copy. */
export const localDbName = (room: string) => `whiteboard:${room}`;

/** Offline persistence is on unless `VITE_OFFLINE=false`, and needs IndexedDB. */
export function offlineEnabled(
  env: string | undefined = import.meta.env.VITE_OFFLINE,
  hasIndexedDb: boolean = typeof indexedDB !== 'undefined',
): boolean {
  return hasIndexedDb && env !== 'false' && env !== '0';
}

/**
 * WebSocket base URL of the sync server. `VITE_WS_URL` wins; otherwise the
 * server is assumed to be on the same origin under `/ws` (the production
 * container serves both), using wss on https pages.
 */
export function resolveServerUrl(
  location: Pick<Location, 'protocol' | 'host'>,
  envUrl: string | undefined = import.meta.env.VITE_WS_URL,
): string {
  if (envUrl) return envUrl.replace(/\/+$/, '');
  const scheme = location.protocol === 'https:' ? 'wss' : 'ws';
  return `${scheme}://${location.host}/ws`;
}

const ROOM_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

export const isValidRoom = (room: string) => ROOM_RE.test(room);

export function randomRoomName(random: () => number = Math.random): string {
  const alphabet = 'abcdefghijkmnpqrstuvwxyz23456789';
  let s = '';
  for (let i = 0; i < 10; i++) s += alphabet[Math.floor(random() * alphabet.length)];
  return s;
}

/** Room from `?room=`; invalid or missing yields null. */
export function roomFromSearch(search: string): string | null {
  const room = new URLSearchParams(search).get('room');
  return room && isValidRoom(room) ? room : null;
}

const VIEW_TOKEN_RE = /^[A-Za-z0-9_-]{16,256}$/;

/** View-only token from `?view=`; malformed or missing yields null. */
export function viewTokenFromSearch(search: string): string | null {
  const token = new URLSearchParams(search).get('view');
  return token && VIEW_TOKEN_RE.test(token) ? token : null;
}

/** The page URL for a view-only token, keeping the current path. */
export function viewUrl(location: Pick<Location, 'origin' | 'pathname'>, token: string): string {
  return `${location.origin}${location.pathname}?view=${encodeURIComponent(token)}`;
}

/**
 * HTTP base of the sync server, derived from its WebSocket URL:
 * `wss://host/ws` -> `https://host`.
 */
export function httpBaseFromWs(wsUrl: string): string {
  const url = new URL(wsUrl);
  url.protocol = url.protocol === 'wss:' ? 'https:' : 'http:';
  url.pathname = url.pathname.replace(/\/ws\/?$/, '');
  return url.toString().replace(/\/+$/, '');
}

/** Asks the server for a room's view-only token. */
export async function fetchViewToken(
  wsUrl: string,
  room: string,
  fetchFn: typeof fetch = (...args) => fetch(...args),
): Promise<string> {
  const res = await fetchFn(`${httpBaseFromWs(wsUrl)}/api/rooms/${encodeURIComponent(room)}/view-link`);
  if (!res.ok) throw new Error(`view link request failed (${res.status})`);
  const body = (await res.json()) as { token?: unknown };
  if (typeof body.token !== 'string' || !VIEW_TOKEN_RE.test(body.token)) throw new Error('bad view link response');
  return body.token;
}

export function connect(serverUrl: string, access: BoardAccess, identity: UserIdentity): Connection {
  const doc = new Y.Doc();
  const board = new Board(doc);
  const readOnly = access.mode === 'view';
  // Attach local persistence first, so cached state is applied as soon as
  // IndexedDB answers and is part of what the provider syncs to the server.
  // Viewers can't edit, so they keep no local copy.
  const local =
    access.mode === 'edit' && offlineEnabled() ? new IndexeddbPersistence(localDbName(access.room), doc) : null;
  // The server routes `/ws/view/<token>` to the room behind the token, read-only.
  const path = access.mode === 'edit' ? access.room : `view/${access.token}`;
  const provider = new WebsocketProvider(serverUrl, path, doc, { maxBackoffTime: 5000 });
  const initial: PresenceState = { user: identity, cursor: null, selection: [], ...(readOnly ? { viewer: true } : {}) };
  provider.awareness.setLocalState(initial);

  // Tell peers we left right away instead of waiting for the 30s timeout.
  const onUnload = () => provider.awareness.setLocalState(null);
  window.addEventListener('pagehide', onUnload);

  return {
    readOnly,
    doc,
    board,
    provider,
    local,
    destroy() {
      window.removeEventListener('pagehide', onUnload);
      board.destroy();
      provider.destroy();
      void local?.destroy();
      doc.destroy();
    },
  };
}
