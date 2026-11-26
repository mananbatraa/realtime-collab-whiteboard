import { WebsocketProvider } from 'y-websocket';
import * as Y from 'yjs';
import { Board } from '../board/board';
import type { UserIdentity } from './identity';
import type { PresenceState } from './presence';

export type ConnectionStatus = 'connecting' | 'connected' | 'disconnected';

export interface Connection {
  doc: Y.Doc;
  board: Board;
  provider: WebsocketProvider;
  destroy(): void;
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

export function connect(serverUrl: string, room: string, identity: UserIdentity): Connection {
  const doc = new Y.Doc();
  const board = new Board(doc);
  const provider = new WebsocketProvider(serverUrl, room, doc, { maxBackoffTime: 5000 });
  const initial: PresenceState = { user: identity, cursor: null, selection: [] };
  provider.awareness.setLocalState(initial);

  // Tell peers we left right away instead of waiting for the 30s timeout.
  const onUnload = () => provider.awareness.setLocalState(null);
  window.addEventListener('pagehide', onUnload);

  return {
    doc,
    board,
    provider,
    destroy() {
      window.removeEventListener('pagehide', onUnload);
      board.destroy();
      provider.destroy();
      doc.destroy();
    },
  };
}
