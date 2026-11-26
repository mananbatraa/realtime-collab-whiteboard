import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Camera } from '../board/camera';
import { clampZoom, zoomAt } from '../board/camera';
import { exportFileName, exportSvg } from '../board/exportSvg';
import { shapeBounds, unionBounds } from '../board/geometry';
import type { Point, ShapeStyle, Tool } from '../board/types';
import type { Connection } from '../collab/connection';
import { distinctColor, type UserIdentity } from '../collab/identity';
import { throttle } from '../collab/presence';
import { useShapes, useUndoState } from '../hooks/useBoard';
import { useConnectionStatus, usePeers } from '../hooks/useCollab';
import { downloadBlob, svgToPng } from '../export/download';
import { Canvas } from './Canvas';
import { ExportMenu, type ExportFormat } from './ExportMenu';
import { PeerList } from './PeerList';
import { StylePanel } from './StylePanel';
import { TOOLS, Toolbar } from './Toolbar';

interface WhiteboardProps {
  connection: Connection;
  room: string;
  identity: UserIdentity;
  onRename(name: string): void;
}

const CURSOR_THROTTLE_MS = 40;

export function Whiteboard({ connection, room, identity, onRename }: WhiteboardProps) {
  const { board, provider } = connection;
  const awareness = provider.awareness;
  const shapes = useShapes(board);
  const { canUndo, canRedo } = useUndoState(board);
  const peers = usePeers(awareness);
  const { status, synced } = useConnectionStatus(provider);

  const [tool, setTool] = useState<Tool>('select');
  const [style, setStyle] = useState<ShapeStyle>({ stroke: '#1e1e1e', fill: 'transparent', strokeWidth: 2 });
  const [camera, setCamera] = useState<Camera>({ x: 0, y: 0, zoom: 1 });
  const [selection, setSelection] = useState<Set<string>>(() => new Set());
  const [copied, setCopied] = useState(false);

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
      downloadBlob(blob, exportFileName(room, format));
    },
    [shapes, liveSelection, room],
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

  // Keyboard shortcuts.
  const handlers = useRef({ deleteSelection, duplicateSelection, zoomToFit, shapes });
  handlers.current = { deleteSelection, duplicateSelection, zoomToFit, shapes };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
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
      if (mod && key === 'a') {
        e.preventDefault();
        setSelection(new Set(handlers.current.shapes.map((s) => s.id)));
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
      if (key === 'escape') {
        setSelection(new Set());
        return;
      }
      if (mod || e.altKey) return;
      if (e.shiftKey && key === '1') {
        handlers.current.zoomToFit();
        return;
      }
      const match = TOOLS.find((t) => t.key === key);
      if (match) setTool(match.tool);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [board]);

  const copyLink = useCallback(() => {
    const url = window.location.href;
    navigator.clipboard?.writeText(url).then(
      () => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
      },
      () => setCopied(false),
    );
  }, []);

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
        onCursorMove={publishCursor}
      />
      <header className="topbar">
        <div className="brand">
          <strong>Whiteboard</strong>
          <span className="room" title="Room">
            #{room}
          </span>
        </div>
        <Toolbar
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
          onCopyLink={copyLink}
          copied={copied}
        />
      </header>
      <StylePanel
        style={style}
        onChange={changeStyle}
        selectionCount={liveSelection.size}
        onDelete={deleteSelection}
        onDuplicate={duplicateSelection}
        onBringToFront={() => board.bringToFront(liveSelection)}
        onSendToBack={() => board.sendToBack(liveSelection)}
      />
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
        <ExportMenu selectionCount={liveSelection.size} disabled={shapes.length === 0} onExport={exportBoard} />
        <div className="shape-count" data-testid="shape-count">
          {shapes.length} {shapes.length === 1 ? 'shape' : 'shapes'}
        </div>
      </div>
    </div>
  );
}
