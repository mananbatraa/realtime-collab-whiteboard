import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Camera } from '../board/camera';
import { clampZoom, zoomAt } from '../board/camera';
import { parseClipboard, placeShapes, serializeShapes } from '../board/clipboard';
import { exportFileName, exportSvg } from '../board/exportSvg';
import { shapeBounds, unionBounds } from '../board/geometry';
import type { Point, Shape, ShapeStyle, Tool } from '../board/types';
import { fetchViewToken, resolveServerUrl, viewUrl, type Connection } from '../collab/connection';
import { historyApi, type HistoryApi } from '../collab/history';
import { distinctColor, type UserIdentity } from '../collab/identity';
import { throttle } from '../collab/presence';
import { useShapes, useUndoState } from '../hooks/useBoard';
import { useConnectionStatus, usePeers } from '../hooks/useCollab';
import { downloadBlob, svgToPng } from '../export/download';
import { Canvas } from './Canvas';
import { ExportMenu, type ExportFormat } from './ExportMenu';
import { HistoryPanel } from './HistoryPanel';
import { PeerList } from './PeerList';
import { ShareMenu } from './ShareMenu';
import { StylePanel } from './StylePanel';
import { TOOLS, Toolbar, VIEWER_TOOLS } from './Toolbar';

interface WhiteboardProps {
  connection: Connection;
  /** The room being edited, or null on a view-only link (viewers never learn the room name). */
  room: string | null;
  identity: UserIdentity;
  onRename(name: string): void;
  /** Fetches a room's view-only token; injectable for tests. */
  loadViewToken?: (room: string) => Promise<string>;
  /** Room history API; injectable for tests. Defaults to the sync server's. */
  history?: HistoryApi;
}

const defaultLoadViewToken = (room: string) => fetchViewToken(resolveServerUrl(window.location), room);

const CURSOR_THROTTLE_MS = 40;
/** Arrow keys nudge the selection by this many board units (Shift: NUDGE_LARGE). */
const NUDGE = 1;
const NUDGE_LARGE = 10;
const PASTE_OFFSET = 16;
const ARROWS: Record<string, [number, number]> = {
  arrowleft: [-1, 0],
  arrowright: [1, 0],
  arrowup: [0, -1],
  arrowdown: [0, 1],
};

const isEditable = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable);

export function Whiteboard({
  connection,
  room,
  identity,
  onRename,
  loadViewToken = defaultLoadViewToken,
  history: historyOverride,
}: WhiteboardProps) {
  const { board, provider, readOnly } = connection;
  const awareness = provider.awareness;
  const shapes = useShapes(board);
  const { canUndo, canRedo } = useUndoState(board);
  const peers = usePeers(awareness);
  const { status, synced } = useConnectionStatus(provider);

  const history = useMemo(
    () => historyOverride ?? (room && !readOnly ? historyApi(resolveServerUrl(window.location), room) : null),
    [historyOverride, room, readOnly],
  );

  const [tool, setTool] = useState<Tool>('select');
  const [style, setStyle] = useState<ShapeStyle>({ stroke: '#1e1e1e', fill: 'transparent', strokeWidth: 2 });
  const [camera, setCamera] = useState<Camera>({ x: 0, y: 0, zoom: 1 });
  const [selection, setSelection] = useState<Set<string>>(() => new Set());
  const [viewToken, setViewToken] = useState<string | null>(null);
  const [viewTokenError, setViewTokenError] = useState(false);
  /** Last pointer position over the canvas, in board coordinates: where a paste lands. */
  const pointer = useRef<Point | null>(null);
  /** Consecutive pastes without a pointer step further out, so they don't stack exactly. */
  const pasteCount = useRef(0);

  // Editors fetch the room's view-only token up front, so copying the link
  // later is synchronous (some browsers only allow clipboard writes then).
  useEffect(() => {
    if (readOnly || !room) return;
    let cancelled = false;
    loadViewToken(room).then(
      (token) => {
        if (!cancelled) setViewToken(token);
      },
      () => {
        if (!cancelled) setViewTokenError(true);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [readOnly, room, loadViewToken]);

  // Keep presence in sync with identity and selection. If a peer who joined
  // earlier already has our colour, show ourselves in a free one instead.
  const color = distinctColor(
    identity.color,
    awareness.clientID,
    peers.map((p) => ({ clientId: p.clientId, color: p.user.color })),
  );
  const me = useMemo(() => ({ name: identity.name, color }), [identity.name, color]);
  useEffect(() => {
    awareness.setLocalStateField('user', me);
  }, [awareness, me]);
  useEffect(() => {
    awareness.setLocalStateField('selection', [...selection]);
  }, [awareness, selection]);

  const publishCursor = useMemo(
    () => throttle((p: Point | null) => awareness.setLocalStateField('cursor', p), CURSOR_THROTTLE_MS),
    [awareness],
  );
  const onCursorMove = useCallback(
    (p: Point | null) => {
      pointer.current = p;
      if (p) pasteCount.current = 0;
      publishCursor(p);
    },
    [publishCursor],
  );
  useEffect(() => () => publishCursor.cancel(), [publishCursor]);

  // A peer (or our own undo) can delete shapes we have selected.
  const liveSelection = useMemo(() => {
    const ids = new Set(shapes.map((s) => s.id));
    const kept = [...selection].filter((id) => ids.has(id));
    return kept.length === selection.size ? selection : new Set(kept);
  }, [shapes, selection]);
  useEffect(() => {
    if (liveSelection !== selection) setSelection(liveSelection);
  }, [liveSelection, selection]);

  const changeStyle = useCallback(
    (patch: Partial<ShapeStyle>) => {
      setStyle((s) => ({ ...s, ...patch }));
      if (liveSelection.size > 0) {
        board.checkpoint();
        board.setStyle(liveSelection, patch);
        board.checkpoint();
      }
    },
    [board, liveSelection],
  );

  const deleteSelection = useCallback(() => {
    if (liveSelection.size === 0) return;
    board.checkpoint();
    board.deleteShapes(liveSelection);
    board.checkpoint();
    setSelection(new Set());
  }, [board, liveSelection]);

  const duplicateSelection = useCallback(() => {
    if (liveSelection.size === 0) return;
    board.checkpoint();
    setSelection(new Set(board.duplicate(liveSelection)));
    board.checkpoint();
  }, [board, liveSelection]);

  /** Exports the selection if there is one, otherwise the whole board. */
  const exportBoard = useCallback(
    async (format: ExportFormat) => {
      const subset = liveSelection.size > 0 ? shapes.filter((s) => liveSelection.has(s.id)) : shapes;
      const result = exportSvg(subset);
      if (!result) return;
      const blob =
        format === 'svg'
          ? new Blob([result.svg], { type: 'image/svg+xml' })
          : await svgToPng(result.svg, result.width, result.height, Math.max(2, window.devicePixelRatio || 1));
      downloadBlob(blob, exportFileName(room ?? 'shared', format));
    },
    [shapes, liveSelection, room],
  );

  /** Applies a saved version as one undoable edit. */
  const restoreVersion = useCallback(
    (target: Shape[]) => {
      board.checkpoint();
      board.restore(target);
      board.checkpoint();
      setSelection(new Set());
    },
    [board],
  );

  const zoomToFit = useCallback(() => {
    const b = unionBounds(shapes.map(shapeBounds));
    if (!b) return setCamera({ x: 0, y: 0, zoom: 1 });
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const pad = 80;
    const zoom = clampZoom(
      Math.min((vw - pad * 2) / Math.max(1, b.maxX - b.minX), (vh - pad * 2) / Math.max(1, b.maxY - b.minY), 2),
    );
    setCamera({
      zoom,
      x: (b.minX + b.maxX) / 2 - vw / 2 / zoom,
      y: (b.minY + b.maxY) / 2 - vh / 2 / zoom,
    });
  }, [shapes]);

  const nudgeSelection = useCallback(
    (dx: number, dy: number, repeat: boolean) => {
      if (liveSelection.size === 0) return false;
      // Holding an arrow key is one undo step; separate presses are separate steps.
      if (!repeat) board.checkpoint();
      board.moveShapes(liveSelection, dx, dy);
      return true;
    },
    [board, liveSelection],
  );

  /** Pastes shapes from clipboard text; returns false if it wasn't whiteboard data. */
  const pasteText = useCallback(
    (text: string) => {
      const parsed = parseClipboard(text);
      if (!parsed) return false;
      if (parsed.length === 0) return true;
      const offset = PASTE_OFFSET * ++pasteCount.current;
      const placed = placeShapes(parsed, pointer.current, offset);
      board.checkpoint();
      const ids = board.addShapes(placed);
      board.checkpoint();
      setSelection(new Set(ids));
      return true;
    },
    [board],
  );

  // Clipboard: the native copy/cut/paste events work with the system
  // clipboard without a permission prompt, and leave text fields alone.
  const clip = useRef({ shapes, liveSelection, readOnly, pasteText, deleteSelection });
  clip.current = { shapes, liveSelection, readOnly, pasteText, deleteSelection };
  useEffect(() => {
    const onCopy = (e: ClipboardEvent, cut: boolean) => {
      const c = clip.current;
      if (isEditable(e.target) || window.getSelection()?.toString() || c.liveSelection.size === 0) return;
      const selected = c.shapes.filter((s) => c.liveSelection.has(s.id));
      if (selected.length === 0 || !e.clipboardData) return;
      e.preventDefault();
      e.clipboardData.setData('text/plain', serializeShapes(selected));
      pasteCount.current = 0;
      if (cut && !c.readOnly) c.deleteSelection();
    };
    const copy = (e: ClipboardEvent) => onCopy(e, false);
    const cut = (e: ClipboardEvent) => onCopy(e, true);
    const paste = (e: ClipboardEvent) => {
      const c = clip.current;
      if (c.readOnly || isEditable(e.target)) return;
      const text = e.clipboardData?.getData('text/plain');
      if (text && c.pasteText(text)) e.preventDefault();
    };
    document.addEventListener('copy', copy);
    document.addEventListener('cut', cut);
    document.addEventListener('paste', paste);
    return () => {
      document.removeEventListener('copy', copy);
      document.removeEventListener('cut', cut);
      document.removeEventListener('paste', paste);
    };
  }, []);

  // Keyboard shortcuts.
  const handlers = useRef({ deleteSelection, duplicateSelection, zoomToFit, nudgeSelection, shapes, readOnly });
  handlers.current = { deleteSelection, duplicateSelection, zoomToFit, nudgeSelection, shapes, readOnly };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isEditable(e.target)) return;
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      const h = handlers.current;
      if (mod && key === 'a') {
        e.preventDefault();
        setSelection(new Set(h.shapes.map((s) => s.id)));
        return;
      }
      if (key === 'escape') {
        setSelection(new Set());
        return;
      }
      if (!mod && !e.altKey && e.shiftKey && key === '1') {
        h.zoomToFit();
        return;
      }
      if (h.readOnly) {
        // Viewers can select, pan and copy, nothing that edits.
        const match = TOOLS.find((t) => t.key === key && VIEWER_TOOLS.includes(t.tool));
        if (match && !mod && !e.altKey) setTool(match.tool);
        return;
      }
      const arrow = ARROWS[key];
      if (arrow && !mod && !e.altKey) {
        const step = e.shiftKey ? NUDGE_LARGE : NUDGE;
        if (h.nudgeSelection(arrow[0] * step, arrow[1] * step, e.repeat)) e.preventDefault();
        return;
      }
      if (mod && key === 'z') {
        e.preventDefault();
        if (e.shiftKey) board.redo();
        else board.undo();
        return;
      }
      if (mod && key === 'y') {
        e.preventDefault();
        board.redo();
        return;
      }
      if (mod && key === 'd') {
        e.preventDefault();
        handlers.current.duplicateSelection();
        return;
      }
      if (key === 'delete' || key === 'backspace') {
        handlers.current.deleteSelection();
        return;
      }
      if (mod || e.altKey) return;
      const match = TOOLS.find((t) => t.key === key);
      if (match) setTool(match.tool);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [board]);

  const shareViewUrl = readOnly ? window.location.href : viewToken ? viewUrl(window.location, viewToken) : null;

  const zoomBy = (factor: number) =>
    setCamera((c) => zoomAt(c, { x: window.innerWidth / 2, y: window.innerHeight / 2 }, factor));

  return (
    <div className="whiteboard">
      <Canvas
        board={board}
        shapes={shapes}
        tool={tool}
        style={style}
        camera={camera}
        onCameraChange={setCamera}
        selection={liveSelection}
        onSelectionChange={setSelection}
        peers={peers}
        onCursorMove={onCursorMove}
        readOnly={readOnly}
      />
      <header className="topbar">
        <div className="brand">
          <strong>Whiteboard</strong>
          {room ? (
            <span className="room" title="Room">
              #{room}
            </span>
          ) : (
            <span className="badge-view-only" data-testid="view-only-badge" title="You can watch and copy, not edit">
              View only
            </span>
          )}
        </div>
        <Toolbar
          readOnly={readOnly}
          tool={tool}
          onToolChange={setTool}
          canUndo={canUndo}
          canRedo={canRedo}
          onUndo={() => board.undo()}
          onRedo={() => board.redo()}
        />
        <PeerList
          me={me}
          peers={peers}
          status={status}
          synced={synced}
          savesLocally={connection.local !== null}
          onRename={onRename}
        >
          <ShareMenu
            editUrl={readOnly ? null : window.location.href}
            viewUrl={shareViewUrl}
            viewError={viewTokenError}
          />
        </PeerList>
      </header>
      {!readOnly && (
        <StylePanel
          style={style}
          onChange={changeStyle}
          selectionCount={liveSelection.size}
          onDelete={deleteSelection}
          onDuplicate={duplicateSelection}
          onBringToFront={() => board.bringToFront(liveSelection)}
          onSendToBack={() => board.sendToBack(liveSelection)}
        />
      )}
      <div className="zoom-controls">
        <button type="button" className="tool-button" aria-label="Zoom out" onClick={() => zoomBy(1 / 1.2)}>
          −
        </button>
        <button
          type="button"
          className="text-button"
          aria-label="Zoom to fit"
          title="Zoom to fit (Shift+1)"
          onClick={zoomToFit}
        >
          {Math.round(camera.zoom * 100)}%
        </button>
        <button type="button" className="tool-button" aria-label="Zoom in" onClick={() => zoomBy(1.2)}>
          +
        </button>
      </div>
      <div className="footer-right">
        {history && !readOnly && <HistoryPanel api={history} onRestore={restoreVersion} shapeCount={shapes.length} />}
        <ExportMenu selectionCount={liveSelection.size} disabled={shapes.length === 0} onExport={exportBoard} />
        <div className="shape-count" data-testid="shape-count">
          {shapes.length} {shapes.length === 1 ? 'shape' : 'shapes'}
        </div>
      </div>
    </div>
  );
}
