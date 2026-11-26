import { useCallback, useSyncExternalStore } from 'react';
import type { Board } from '../board/board';
import type { Shape } from '../board/types';

/** Current shapes, bottom to top; re-renders on any local or remote change. */
export function useShapes(board: Board): Shape[] {
  return useSyncExternalStore(board.subscribe, board.getShapes, board.getShapes);
}

/** Undo/redo availability for this user's own history. */
export function useUndoState(board: Board): { canUndo: boolean; canRedo: boolean } {
  const get = useCallback(() => (board.canUndo ? 1 : 0) | (board.canRedo ? 2 : 0), [board]);
  const bits = useSyncExternalStore(board.subscribe, get, get);
  return { canUndo: (bits & 1) !== 0, canRedo: (bits & 2) !== 0 };
}
