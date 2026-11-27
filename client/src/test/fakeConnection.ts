import { Awareness } from 'y-protocols/awareness';
import * as Y from 'yjs';
import { Board } from '../board/board';
import type { Connection } from '../collab/connection';

type Handler = (...args: never[]) => void;

/** A Connection backed by a local Y.Doc and a real Awareness, without a network. */
export function fakeConnection({ readOnly = false }: { readOnly?: boolean } = {}): Connection & {
  awareness: Awareness;
  emit(event: string, ...args: unknown[]): void;
} {
  const doc = new Y.Doc();
  const board = new Board(doc);
  const awareness = new Awareness(doc);
  awareness.setLocalState({ user: { name: 'Me', color: '#000' }, cursor: null, selection: [] });
  const handlers = new Map<string, Set<Handler>>();
  const provider = {
    awareness,
    wsconnected: true,
    wsconnecting: false,
    synced: true,
    on(event: string, h: Handler) {
      if (!handlers.has(event)) handlers.set(event, new Set());
      handlers.get(event)!.add(h);
    },
    off(event: string, h: Handler) {
      handlers.get(event)?.delete(h);
    },
  };
  return {
    readOnly,
    doc,
    board,
    awareness,
    provider: provider as unknown as Connection['provider'],
    local: null,
    emit(event, ...args) {
      handlers.get(event)?.forEach((h) => (h as (...a: unknown[]) => void)(...args));
    },
    destroy() {
      board.destroy();
      awareness.destroy();
      doc.destroy();
    },
  };
}
