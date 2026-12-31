import {
  useEffect,
  useReducer,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react';
import type { Board } from '../board/board';
import { aimedArrow, anchorPoint, bindingAt, followsMove } from '../board/connect';
import { panBy, screenToWorld, zoomAt, type Camera } from '../board/camera';
import { isDragTool, MIN_DRAG_PX, noteAt, shapeFromDrag, type DragTool } from '../board/draft';
import {
  boundsCenter,
  boxAt,
  localBounds,
  normalizeRect,
  rotationOf,
  rotationTransform,
  shapeAt,
  shapeBounds,
  shapesInMarquee,
  textSize,
} from '../board/geometry';
import { isBox, labelBox, layoutLabel, LABEL_FONT_SIZE, LINE_HEIGHT, MAX_LABEL } from '../board/label';
import {
  closestHandle,
  cursorFor,
  groupBounds,
  groupHandles,
  handlesFor,
  isCorner,
  isRigidGroup,
  resizeGroup,
  resizeShape,
  rotateShapes,
  rotationDelta,
  type CornerHandle,
  type Handle,
  type HandlePosition,
} from '../board/resize';
import {
  buildSnapIndex,
  guidesAt,
  SNAP_PX,
  snapMove,
  snapPoint,
  snapResize,
  resizeGuides,
  type Guide,
  type SnapIndex,
  type SpacingGuide,
  type Gap,
} from '../board/snap';
import type { Binding, Bounds, BoxShape, NewShape, Point, Shape, ShapeStyle, TextShape, Tool } from '../board/types';
import type { Peer } from '../collab/presence';
import { Cursors } from './Cursors';
import { ShapeView } from './ShapeView';

type Gesture =
  | { kind: 'none' }
  | { kind: 'pan'; last: Point }
  | {
      kind: 'draw';
      tool: DragTool;
      id: string | null;
      start: Point;
      startScreen: Point;
      /** The box an arrow starts from, if it was drawn out of one. */
      from: Binding | null;
    }
  | { kind: 'freehand'; id: string }
  | {
      kind: 'move';
      ids: string[];
      /** Pointer at the start of the drag; the move is computed from the total offset so snapping never drifts. */
      start: Point;
      /** Offset already written to the board. */
      applied: Point;
      /** Bounds of the selection at the start, and the other shapes' snap lines. */
      bounds: Bounds | null;
      snap: SnapIndex;
      moved: boolean;
    }
  | {
      kind: 'resize';
      id: string;
      handle: Handle;
      original: Shape;
      /** Other shapes' snap lines (unused for rotated shapes, whose edges aren't axis-aligned). */
      snap: SnapIndex;
    }
  | { kind: 'group-resize'; handle: CornerHandle; originals: Shape[]; bounds: Bounds | null; snap: SnapIndex }
  | {
      kind: 'rotate';
      originals: Shape[];
      pivot: Point;
      start: Point;
      /** Rotation of the single shape being turned (0 for a group): Shift snaps the result. */
      base: number;
      /** Group bounds at the start, drawn turned by `delta` while dragging. */
      frame: Bounds | null;
      delta: number;
    }
  | { kind: 'marquee'; start: Point; additive: boolean; base: Set<string> }
  | { kind: 'erase' };

interface TextEdit {
  /** Existing shape being edited, or null for a new one. */
  id: string | null;
  x: number;
  y: number;
  value: string;
  /** Rotation of the text being edited (radians), so the editor sits where the text is drawn. */
  rotation?: number;
  /** Editing the text inside a box; the editor follows the box, not x and y. */
  label?: boolean;
}

export interface CanvasProps {
  board: Board;
  shapes: Shape[];
  tool: Tool;
  style: ShapeStyle;
  camera: Camera;
  onCameraChange(camera: Camera): void;
  selection: ReadonlySet<string>;
  onSelectionChange(selection: Set<string>): void;
  peers: Peer[];
  onCursorMove(point: Point | null): void;
  fontSize?: number;
  /** View-only: clicking selects, but nothing can be drawn, moved, resized or edited. */
  readOnly?: boolean;
}

const SELECTION_PAD = 4;
/** Resize handle size and grab radius, in screen pixels. */
const HANDLE_PX = 8;
const HANDLE_GRAB_PX = 9;
/** An arrow's end attaches to a box within this many screen pixels of it. */
const ATTACH_PX = 8;
/** How far the rotation handle sits above the top edge, in screen pixels. */
const ROTATE_OFFSET_PX = 24;

/** What the selection's handles act on: one shape, or the whole multi-selection. */
type HandleTarget =
  | { kind: 'single'; shape: Shape; handles: HandlePosition[] }
  | { kind: 'group'; shapes: Shape[]; bounds: Bounds; handles: HandlePosition[] };

export function Canvas({
  board,
  shapes,
  tool,
  style,
  camera,
  onCameraChange,
  selection,
  onSelectionChange,
  peers,
  onCursorMove,
  fontSize = 20,
  readOnly = false,
}: CanvasProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture>({ kind: 'none' });
  const [marquee, setMarquee] = useState<{ a: Point; b: Point } | null>(null);
  const [textEdit, setTextEditState] = useState<TextEdit | null>(null);
  // Mirrors textEdit so commit (fired by Enter, blur and canvas clicks) runs once.
  const textEditRef = useRef<TextEdit | null>(null);
  const setTextEdit = (next: TextEdit | null) => {
    textEditRef.current = next;
    setTextEditState(next);
  };
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [hoverHandle, setHoverHandle] = useState<Handle | null>(null);
  const [guides, setGuides] = useState<Guide[]>([]);
  const [spacing, setSpacing] = useState<SpacingGuide[]>([]);
  /** Boxes the arrow being drawn (or about to be) attaches to, outlined. */
  const [attachTo, setAttachTo] = useState<string[]>([]);
  // The gesture lives in a ref; some of what it draws (a turning group
  // frame) has to be redrawn when it ends even if the board didn't change.
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const cameraRef = useRef(camera);
  cameraRef.current = camera;

  // Holding space temporarily switches to panning, like most canvas apps.
  useEffect(() => {
    const isTyping = (e: KeyboardEvent) =>
      e.target instanceof HTMLElement && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA');
    const down = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !isTyping(e)) setSpaceHeld(true);
    };
    const up = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpaceHeld(false);
    };
    window.addEventListener('keydown', down);
    window.addEventListener('keyup', up);
    return () => {
      window.removeEventListener('keydown', down);
      window.removeEventListener('keyup', up);
    };
  }, []);

  // Wheel: pan; Ctrl/Cmd + wheel (and trackpad pinch): zoom around the pointer.
  // Registered natively because React's wheel listener is passive.
  useEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const p = { x: e.clientX - rect.left, y: e.clientY - rect.top };
      const cam = cameraRef.current;
      if (e.ctrlKey || e.metaKey) onCameraChange(zoomAt(cam, p, Math.exp(-e.deltaY * 0.01)));
      else onCameraChange(panBy(cam, -e.deltaX, -e.deltaY));
    };
    el.addEventListener('wheel', onWheel, { passive: false });
    return () => el.removeEventListener('wheel', onWheel);
  }, [onCameraChange]);

  const screenPoint = (e: { clientX: number; clientY: number }): Point => {
    const rect = rootRef.current!.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };
  const worldPoint = (e: { clientX: number; clientY: number }) => screenToWorld(camera, screenPoint(e));
  const tolerance = 6 / camera.zoom;
  /** The part of the board on screen, or null before layout (tests). */
  const viewBounds = (): Bounds | null => {
    const rect = rootRef.current?.getBoundingClientRect();
    if (!rect || rect.width === 0 || rect.height === 0) return null;
    const a = screenToWorld(camera, { x: 0, y: 0 });
    const b = screenToWorld(camera, { x: rect.width, y: rect.height });
    return { minX: a.x, minY: a.y, maxX: b.x, maxY: b.y };
  };

  const rotateOffset = ROTATE_OFFSET_PX / camera.zoom;

  /** The handles on offer: a single shape's own, or a box around a multi-selection. */
  const handleTarget = (): HandleTarget | null => {
    if (readOnly || tool !== 'select' || selection.size === 0) return null;
    const picked = board.getShapes().filter((s) => selection.has(s.id));
    if (picked.length === 1) {
      const shape = picked[0]!;
      return { kind: 'single', shape, handles: handlesFor(shape, rotateOffset) };
    }
    const bounds = groupBounds(picked);
    if (!bounds) return null;
    return { kind: 'group', shapes: picked, bounds, handles: groupHandles(bounds, rotateOffset) };
  };

  const handleUnder = (target: HandleTarget | null, p: Point): Handle | null =>
    target ? closestHandle(target.handles, p, HANDLE_GRAB_PX / camera.zoom) : null;

  /** What an arrow end at `p` would attach to. Alt (Option) leaves it free. */
  const attachmentAt = (p: Point, e: { altKey: boolean }): Binding | null =>
    e.altKey ? null : bindingAt(board.getShapes(), p, ATTACH_PX / camera.zoom);

  const showAttach = (...ends: (Binding | null)[]) => {
    const ids = ends.flatMap((b) => (b ? [b.id] : []));
    setAttachTo((prev) => (prev.length === ids.length && prev.every((id, i) => id === ids[i]) ? prev : ids));
  };

  const eraseAt = (p: Point) => {
    const hit = shapeAt(board.getShapes(), p, tolerance);
    if (hit) board.deleteShapes([hit.id]);
  };

  const commitText = () => {
    const edit = textEditRef.current;
    if (!edit) return;
    setTextEdit(null);
    const value = edit.value.replace(/\s+$/, '');
    board.checkpoint();
    if (edit.id && edit.label) {
      // An empty box is still a box, so clearing its text doesn't delete it.
      const shape = board.getShape(edit.id);
      if (shape && isBox(shape) && value !== (shape.text ?? '')) board.updateShape(edit.id, { text: value });
    } else if (edit.id) {
      if (value) board.updateShape(edit.id, { text: value });
      else board.deleteShapes([edit.id]);
    } else if (value) {
      const id = board.addShape({
        type: 'text',
        x: edit.x,
        y: edit.y,
        text: value,
        fontSize,
        ...style,
        fill: 'transparent',
      });
      onSelectionChange(new Set([id]));
    }
    board.checkpoint();
  };

  const editLabel = (shape: BoxShape) =>
    setTextEdit({ id: shape.id, x: shape.x, y: shape.y, value: shape.text ?? '', label: true });

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.button !== 1) return;
    // Keep focus handling in our hands: without this the browser's default
    // mousedown focus change would immediately blur a just-opened text editor.
    e.preventDefault();
    if (document.activeElement instanceof HTMLElement && document.activeElement !== document.body) {
      document.activeElement.blur();
    }
    if (textEditRef.current) {
      commitText();
      return;
    }
    rootRef.current?.setPointerCapture?.(e.pointerId);
    const p = worldPoint(e);
    showAttach();

    if (e.button === 1 || tool === 'hand' || spaceHeld) {
      gesture.current = { kind: 'pan', last: screenPoint(e) };
      return;
    }
    // The toolbar only offers select and pan to viewers; guard anyway.
    if (readOnly && tool !== 'select') return;

    if (isDragTool(tool)) {
      board.checkpoint();
      const from = tool === 'arrow' ? attachmentAt(p, e) : null;
      gesture.current = { kind: 'draw', tool, id: null, start: p, startScreen: screenPoint(e), from };
      return;
    }

    switch (tool) {
      case 'freehand': {
        board.checkpoint();
        const id = board.addShape({ type: 'freehand', x: p.x, y: p.y, points: [0, 0], ...style, fill: 'transparent' });
        gesture.current = { kind: 'freehand', id };
        return;
      }
      case 'text': {
        setTextEdit({ id: null, x: p.x, y: p.y, value: '' });
        return;
      }
      case 'eraser': {
        board.checkpoint();
        gesture.current = { kind: 'erase' };
        eraseAt(p);
        return;
      }
      case 'select': {
        const target = handleTarget();
        const handle = handleUnder(target, p);
        if (target && handle) {
          board.checkpoint();
          if (handle === 'rotate') {
            const single = target.kind === 'single';
            gesture.current = {
              kind: 'rotate',
              originals: single ? [target.shape] : target.shapes,
              pivot: single ? boundsCenter(localBounds(target.shape)) : boundsCenter(target.bounds),
              start: p,
              base: single ? rotationOf(target.shape) : 0,
              frame: single ? null : target.bounds,
              delta: 0,
            };
          } else if (target.kind === 'single') {
            gesture.current = {
              kind: 'resize',
              id: target.shape.id,
              handle,
              // Shift locks an arrow's angle around the spot its other end aims at.
              original:
                target.shape.type === 'arrow' ? aimedArrow(target.shape, (id) => board.getShape(id)) : target.shape,
              snap: buildSnapIndex(board.getShapes(), new Set([target.shape.id]), viewBounds()),
            };
          } else if (isCorner(handle)) {
            gesture.current = {
              kind: 'group-resize',
              handle,
              originals: target.shapes,
              bounds: groupBounds(target.shapes),
              snap: buildSnapIndex(board.getShapes(), new Set(target.shapes.map((s) => s.id)), viewBounds()),
            };
          }
          return;
        }
        const hit = shapeAt(board.getShapes(), p, tolerance);
        if (hit) {
          let next = selection;
          if (e.shiftKey) {
            const toggled = new Set(selection);
            if (toggled.has(hit.id)) toggled.delete(hit.id);
            else toggled.add(hit.id);
            next = toggled;
            onSelectionChange(toggled);
          } else if (!selection.has(hit.id)) {
            next = new Set([hit.id]);
            onSelectionChange(next as Set<string>);
          }
          if (next.has(hit.id) && !readOnly) {
            board.checkpoint();
            const ids = new Set(next);
            const all = board.getShapes();
            gesture.current = {
              kind: 'move',
              ids: [...ids],
              start: p,
              applied: { x: 0, y: 0 },
              // Arrows pulled along by a box stretch as it moves, so they neither snap nor get snapped to.
              bounds: groupBounds(all.filter((s) => ids.has(s.id) && !followsMove(s, ids))),
              snap: buildSnapIndex(
                all,
                new Set(all.filter((s) => ids.has(s.id) || followsMove(s, ids)).map((s) => s.id)),
                viewBounds(),
              ),
              moved: false,
            };
          }
        } else {
          const base = e.shiftKey ? new Set(selection) : new Set<string>();
          if (!e.shiftKey) onSelectionChange(base);
          gesture.current = { kind: 'marquee', start: p, additive: e.shiftKey, base };
          setMarquee({ a: p, b: p });
        }
        return;
      }
      default:
        return;
    }
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const p = worldPoint(e);
    onCursorMove(p);
    const g = gesture.current;
    switch (g.kind) {
      case 'pan': {
        const s = screenPoint(e);
        onCameraChange(panBy(camera, s.x - g.last.x, s.y - g.last.y));
        g.last = s;
        return;
      }
      case 'draw': {
        const s = screenPoint(e);
        const far = Math.hypot(s.x - g.startScreen.x, s.y - g.startScreen.y) >= MIN_DRAG_PX;
        if (!g.id && !far) return;
        let from = g.from;
        // Shift locks the angle, so the end goes where the lock puts it.
        let to = g.tool === 'arrow' && !e.shiftKey ? attachmentAt(p, e) : null;
        // An arrow drawn inside one box belongs to neither side of it.
        if (from && from.id === to?.id) from = to = null;
        const box = from && board.getShape(from.id);
        const start = box && isBox(box) ? anchorPoint(box, from!) : g.start;
        const draft = shapeFromDrag(g.tool, start, p, style, e.shiftKey);
        if (!g.id)
          g.id = board.addShape({ ...draft, ...(from && { start: from }), ...(to && { end: to }) } as NewShape);
        else board.updateShape(g.id, g.tool === 'arrow' ? { ...draft, start: from, end: to } : draft);
        showAttach(from, to);
        return;
      }
      case 'freehand': {
        board.appendPoints(g.id, [p.x, p.y]);
        return;
      }
      case 'move': {
        let dx = p.x - g.start.x;
        let dy = p.y - g.start.y;
        let nextGuides: Guide[] = [];
        let nextSpacing: SpacingGuide[] = [];
        // Alt (Option) moves freely.
        if (g.bounds && !e.altKey) {
          const snapped = snapMove(g.snap, g.bounds, dx, dy, SNAP_PX / camera.zoom);
          ({ dx, dy } = snapped);
          nextGuides = snapped.guides;
          nextSpacing = snapped.spacing;
        }
        setGuides((prev) => (prev.length === 0 && nextGuides.length === 0 ? prev : nextGuides));
        setSpacing((prev) => (prev.length === 0 && nextSpacing.length === 0 ? prev : nextSpacing));
        const stepX = dx - g.applied.x;
        const stepY = dy - g.applied.y;
        if (stepX !== 0 || stepY !== 0) {
          board.moveShapes(g.ids, stepX, stepY);
          g.applied = { x: dx, y: dy };
          g.moved = true;
        }
        return;
      }
      case 'resize': {
        // Alt (Option) resizes freely; rotated edges don't line up with the axes.
        const snapping = !e.altKey && rotationOf(g.original) === 0;
        const threshold = SNAP_PX / camera.zoom;
        const o = g.original;
        let pointer = p;
        if (o.type === 'arrow' && (g.handle === 'start' || g.handle === 'end')) {
          const other = g.handle === 'start' ? o.end : o.start;
          const found = e.shiftKey ? null : attachmentAt(p, e);
          const to = found && found.id !== other?.id ? found : null;
          showAttach(to);
          if (to) {
            const at = g.handle === 'start' ? { x1: p.x, y1: p.y } : { x2: p.x, y2: p.y };
            board.updateShape(g.id, { ...at, [g.handle]: to });
            setGuides((prev) => (prev.length === 0 ? prev : []));
            return;
          }
        }
        if (snapping && (o.type === 'line' || o.type === 'arrow')) {
          // Shift locks the angle instead.
          if (!e.shiftKey) pointer = snapPoint(g.snap, p, threshold);
        } else if (snapping && isCorner(g.handle)) {
          const text = o.type === 'text';
          pointer = snapResize(g.snap, localBounds(o), g.handle, p, threshold, e.shiftKey || text, text);
        }
        const patch = resizeShape(o, g.handle, pointer, e.shiftKey);
        // Dragged off its box, an arrow's end comes loose.
        if (o.type === 'arrow') board.updateShape(g.id, { ...patch, [g.handle]: null });
        else board.resizeShape(g.id, patch);
        const after = { ...o, ...patch } as Shape;
        let next: Guide[] = [];
        if (snapping && (after.type === 'line' || after.type === 'arrow')) {
          const end = g.handle === 'start' ? { x: after.x1, y: after.y1 } : { x: after.x2, y: after.y2 };
          next = guidesAt(g.snap, shapeBounds(after), [end.x], [end.y]);
        } else if (snapping && isCorner(g.handle)) {
          next = resizeGuides(g.snap, localBounds(o), localBounds(after), g.handle);
        }
        setGuides((prev) => (prev.length === 0 && next.length === 0 ? prev : next));
        return;
      }
      case 'group-resize': {
        const snapping = !e.altKey && g.bounds !== null;
        let pointer = p;
        if (snapping) {
          const rigid = isRigidGroup(g.originals);
          pointer = snapResize(g.snap, g.bounds!, g.handle, p, SNAP_PX / camera.zoom, e.shiftKey || rigid, rigid);
        }
        const patches = resizeGroup(g.originals, g.handle, pointer, e.shiftKey);
        board.applyPatches(patches);
        const after = snapping ? groupBounds(g.originals.map((s) => ({ ...s, ...patches.get(s.id) }) as Shape)) : null;
        const next = after ? resizeGuides(g.snap, g.bounds!, after, g.handle) : [];
        setGuides((prev) => (prev.length === 0 && next.length === 0 ? prev : next));
        return;
      }
      case 'rotate': {
        g.delta = rotationDelta(g.pivot, g.start, p, g.base, e.shiftKey);
        board.applyPatches(rotateShapes(g.originals, g.pivot, g.delta));
        return;
      }
      case 'marquee': {
        setMarquee({ a: g.start, b: p });
        const inside = shapesInMarquee(board.getShapes(), g.start, p).map((s) => s.id);
        onSelectionChange(new Set([...g.base, ...inside]));
        return;
      }
      case 'erase':
        eraseAt(p);
        return;
      case 'none': {
        if (tool === 'arrow' && !readOnly) showAttach(attachmentAt(p, e));
        const handle = handleUnder(handleTarget(), p);
        if (handle !== hoverHandle) setHoverHandle(handle);
        return;
      }
    }
  };

  const endGesture = (e: ReactPointerEvent<HTMLDivElement>) => {
    const g = gesture.current;
    gesture.current = { kind: 'none' };
    showAttach();
    switch (g.kind) {
      case 'draw': {
        const cancelled = e.type === 'pointercancel';
        // A click with the note tool makes a note of the usual size.
        if (!g.id && g.tool === 'note' && !cancelled) g.id = board.addShape(noteAt(g.start, style));
        if (g.id) onSelectionChange(new Set([g.id]));
        board.checkpoint();
        // A new note is there to be written on.
        const drawn = g.id && !cancelled ? board.getShape(g.id) : null;
        if (drawn?.type === 'note') editLabel(drawn);
        break;
      }
      case 'freehand':
        board.simplifyStroke(g.id);
        board.checkpoint();
        break;
      case 'rotate':
        board.checkpoint();
        rerender();
        break;
      case 'move':
        setGuides([]);
        setSpacing([]);
        board.checkpoint();
        break;
      case 'resize':
      case 'group-resize':
        setGuides([]);
        board.checkpoint();
        break;
      case 'erase':
        board.checkpoint();
        break;
      case 'marquee':
        setMarquee(null);
        break;
      default:
        break;
    }
  };

  const onDoubleClick = (e: ReactMouseEvent<HTMLDivElement>) => {
    if (readOnly || (tool !== 'select' && tool !== 'text')) return;
    const p = worldPoint(e);
    const all = board.getShapes();
    // The inside of an unfilled box doesn't count as a hit, but can be written in.
    const hit = shapeAt(all, p, tolerance) ?? boxAt(all, p);
    if (hit?.type === 'text') {
      setTextEdit({ id: hit.id, x: hit.x, y: hit.y, value: hit.text, rotation: rotationOf(hit) });
    } else if (hit && isBox(hit)) {
      onSelectionChange(new Set([hit.id]));
      editLabel(hit);
    }
  };

  const selected = shapes.filter((s) => selection.has(s.id));
  const editingId = textEdit?.id;
  const editingShape = editingId ? shapes.find((s) => s.id === editingId) : undefined;
  const labelled = textEdit?.label && editingShape && isBox(editingShape) ? editingShape : null;
  // Somebody deleted the box being written in: nothing is left to edit.
  const labelGone = textEdit?.label === true && !labelled;
  useEffect(() => {
    if (!labelGone) return;
    textEditRef.current = null;
    setTextEditState(null);
  }, [labelGone]);
  const peerSelections = peers.flatMap((peer) =>
    shapes.filter((s) => peer.selection.includes(s.id)).map((s) => ({ peer, shape: s })),
  );
  const g = gesture.current;
  const activeHandle =
    g.kind === 'resize' || g.kind === 'group-resize' ? g.handle : g.kind === 'rotate' ? 'rotate' : hoverHandle;
  const showHandles =
    !readOnly && tool === 'select' && selected.length > 0 && !selected.some((s) => s.id === editingId);
  const single = selected.length === 1 ? selected[0]! : null;
  const group = selected.length > 1 ? groupBounds(selected) : null;
  const cursorStyle =
    tool === 'hand' || spaceHeld
      ? 'grab'
      : tool === 'select'
        ? g.kind === 'rotate'
          ? 'grabbing'
          : activeHandle && showHandles
            ? cursorFor(activeHandle, single ? rotationOf(single) : 0)
            : 'default'
        : tool === 'text'
          ? 'text'
          : 'crosshair';

  return (
    <div
      ref={rootRef}
      className="canvas"
      data-testid="canvas"
      style={{ cursor: cursorStyle }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endGesture}
      onPointerCancel={endGesture}
      onPointerLeave={() => {
        onCursorMove(null);
        if (gesture.current.kind === 'none') showAttach();
      }}
      onDoubleClick={onDoubleClick}
    >
      <svg className="canvas-svg" width="100%" height="100%">
        <defs>
          <pattern
            id="grid"
            width={24 * camera.zoom}
            height={24 * camera.zoom}
            patternUnits="userSpaceOnUse"
            x={-camera.x * camera.zoom}
            y={-camera.y * camera.zoom}
          >
            <circle cx={1} cy={1} r={1} fill="var(--grid)" />
          </pattern>
        </defs>
        <rect width="100%" height="100%" fill="url(#grid)" />
        <g transform={`scale(${camera.zoom}) translate(${-camera.x} ${-camera.y})`}>
          {shapes.map((s) =>
            s.id === editingId && !labelled ? null : <ShapeView key={s.id} shape={s} hideLabel={s.id === editingId} />,
          )}
          {peerSelections.map(({ peer, shape }) => (
            <SelectionBox
              key={`${peer.clientId}-${shape.id}`}
              shape={shape}
              color={peer.user.color}
              zoom={camera.zoom}
              dashed
            />
          ))}
          {selected.map((s) => (
            <SelectionBox key={s.id} shape={s} color="var(--accent)" zoom={camera.zoom} />
          ))}
          {(tool === 'arrow' || g.kind === 'resize') &&
            shapes
              .filter((s) => attachTo.includes(s.id))
              .map((s) => <AttachOutline key={s.id} shape={s} zoom={camera.zoom} />)}
          {showHandles && single && (
            <Handles handles={handlesFor(single, rotateOffset)} zoom={camera.zoom} testPrefix="resize-handle" />
          )}
          {showHandles && group && (
            <GroupFrame
              bounds={g.kind === 'rotate' && g.frame ? g.frame : group}
              turn={g.kind === 'rotate' && g.frame ? g.delta : 0}
              zoom={camera.zoom}
              rotateOffset={rotateOffset}
            />
          )}
          {guides.map((guide) => (
            <line
              key={`${guide.axis}-${guide.at}`}
              className="snap-guide"
              x1={guide.axis === 'x' ? guide.at : guide.from}
              y1={guide.axis === 'x' ? guide.from : guide.at}
              x2={guide.axis === 'x' ? guide.at : guide.to}
              y2={guide.axis === 'x' ? guide.to : guide.at}
              strokeWidth={1 / camera.zoom}
              pointerEvents="none"
              data-testid="snap-guide"
            />
          ))}
          {spacing.flatMap((guide) =>
            guide.gaps.map((gap) => (
              <SpacingGap key={`${guide.axis}-${gap.from}-${gap.to}`} axis={guide.axis} gap={gap} zoom={camera.zoom} />
            )),
          )}
          {marquee && (
            <rect
              {...(({ x, y, w, h }) => ({ x, y, width: w, height: h }))(normalizeRect(marquee.a, marquee.b))}
              className="marquee"
              strokeWidth={1 / camera.zoom}
              data-testid="marquee"
            />
          )}
        </g>
      </svg>
      <Cursors peers={peers} camera={camera} />
      {textEdit && labelled && (
        <TextEditor
          value={textEdit.value}
          maxLength={MAX_LABEL}
          className="text-editor label-editor"
          style={labelEditorStyle({ ...labelled, text: textEdit.value }, camera)}
          onChange={(value) => setTextEdit({ ...textEdit, value })}
          onCommit={commitText}
          onCancel={() => setTextEdit(null)}
        />
      )}
      {textEdit && !textEdit.label && (
        <TextEditor
          value={textEdit.value}
          className="text-editor"
          style={textEditorStyle(
            textEdit,
            camera,
            (editingShape as TextShape | undefined)?.fontSize ?? fontSize,
            style,
          )}
          onChange={(value) => setTextEdit({ ...textEdit, value })}
          onCommit={commitText}
          onCancel={() => setTextEdit(null)}
        />
      )}
    </div>
  );
}

function SelectionBox({
  shape,
  color,
  zoom,
  dashed = false,
}: {
  shape: Shape;
  color: string;
  zoom: number;
  dashed?: boolean;
}) {
  // Drawn in the shape's own frame, turned with it.
  const b = localBounds(shape);
  const pad = SELECTION_PAD / zoom;
  return (
    <rect
      transform={rotationTransform(shape)}
      x={b.minX - pad}
      y={b.minY - pad}
      width={b.maxX - b.minX + pad * 2}
      height={b.maxY - b.minY + pad * 2}
      fill="none"
      stroke={color}
      strokeWidth={1.5 / zoom}
      strokeDasharray={dashed ? `${4 / zoom} ${3 / zoom}` : undefined}
      pointerEvents="none"
      data-testid={dashed ? 'peer-selection' : 'selection'}
    />
  );
}

/** Outlines a box an arrow is about to attach to. */
function AttachOutline({ shape, zoom }: { shape: Shape; zoom: number }) {
  const b = localBounds(shape);
  const common = {
    transform: rotationTransform(shape),
    className: 'attach-outline',
    strokeWidth: 3 / zoom,
    pointerEvents: 'none' as const,
    'data-testid': 'attach-outline',
  };
  const w = b.maxX - b.minX;
  const h = b.maxY - b.minY;
  return shape.type === 'ellipse' ? (
    <ellipse cx={b.minX + w / 2} cy={b.minY + h / 2} rx={w / 2} ry={h / 2} {...common} />
  ) : (
    <rect x={b.minX} y={b.minY} width={w} height={h} rx={4} {...common} />
  );
}

function Handles({ handles, zoom, testPrefix }: { handles: HandlePosition[]; zoom: number; testPrefix: string }) {
  const size = HANDLE_PX / zoom;
  return (
    <g pointerEvents="none">
      {handles.map(({ handle, point }) =>
        handle === 'rotate' ? (
          <circle
            key={handle}
            className="rotate-handle"
            cx={point.x}
            cy={point.y}
            r={size / 2 + 1 / zoom}
            strokeWidth={1.5 / zoom}
            data-testid={testPrefix === 'resize-handle' ? 'rotate-handle' : 'group-rotate-handle'}
          />
        ) : (
          <rect
            key={handle}
            className="resize-handle"
            x={point.x - size / 2}
            y={point.y - size / 2}
            width={size}
            height={size}
            rx={handle === 'start' || handle === 'end' ? size / 2 : 1.5 / zoom}
            strokeWidth={1.5 / zoom}
            data-testid={`${testPrefix}-${handle}`}
          />
        ),
      )}
    </g>
  );
}

/**
 * The box around a multi-selection with its handles. While the group is
 * being rotated, the box from the start of the drag turns with it instead of
 * re-fitting every frame.
 */
function GroupFrame({
  bounds,
  turn,
  zoom,
  rotateOffset,
}: {
  bounds: Bounds;
  turn: number;
  zoom: number;
  rotateOffset: number;
}) {
  const pad = SELECTION_PAD / zoom;
  const c = boundsCenter(bounds);
  const transform = turn ? `rotate(${(turn * 180) / Math.PI} ${c.x} ${c.y})` : undefined;
  return (
    <g transform={transform}>
      <rect
        x={bounds.minX - pad}
        y={bounds.minY - pad}
        width={bounds.maxX - bounds.minX + pad * 2}
        height={bounds.maxY - bounds.minY + pad * 2}
        fill="none"
        stroke="var(--accent)"
        strokeWidth={1 / zoom}
        strokeDasharray={`${6 / zoom} ${4 / zoom}`}
        pointerEvents="none"
        data-testid="group-selection"
      />
      <Handles handles={groupHandles(bounds, rotateOffset)} zoom={zoom} testPrefix="group-handle" />
    </g>
  );
}

/** Places the editor over a free-standing text. */
function textEditorStyle(edit: TextEdit, camera: Camera, fontSize: number, style: ShapeStyle): CSSProperties {
  const placed = {
    left: (edit.x - camera.x) * camera.zoom,
    top: (edit.y - camera.y) * camera.zoom,
    fontSize: fontSize * camera.zoom,
    color: style.stroke,
  };
  if (!edit.rotation) return placed;
  // Rotated text turns about the centre of its box (see geometry.ts), which
  // moves as the text grows, so the editor is turned about the same live
  // centre: what you type lines up with what is committed.
  const { w, h } = textSize(edit.value, fontSize);
  return {
    ...placed,
    transform: `rotate(${edit.rotation}rad)`,
    transformOrigin: `${(w / 2) * camera.zoom}px ${(h / 2) * camera.zoom}px`,
  };
}

/**
 * Places the editor over the text area of a box, with the font size and
 * vertical centring the finished label will have for what is typed so far.
 */
function labelEditorStyle(shape: BoxShape, camera: Camera): CSSProperties {
  const box = labelBox(shape);
  const layout = layoutLabel(shape);
  const fontSize = layout?.fontSize ?? LABEL_FONT_SIZE;
  const textHeight = (layout?.lines.length ?? 1) * fontSize * LINE_HEIGHT;
  const height = box.maxY - box.minY;
  return {
    left: (box.minX - camera.x) * camera.zoom,
    top: (box.minY - camera.y) * camera.zoom,
    width: (box.maxX - box.minX) * camera.zoom,
    height: height * camera.zoom,
    paddingTop: Math.max(0, (height - textHeight) / 2) * camera.zoom,
    fontSize: fontSize * camera.zoom,
    color: shape.stroke,
    transform: shape.rotation ? `rotate(${shape.rotation}rad)` : undefined,
  };
}

interface TextEditorProps {
  value: string;
  maxLength?: number;
  className: string;
  style: CSSProperties;
  onChange(value: string): void;
  onCommit(): void;
  onCancel(): void;
}

function TextEditor({ value, maxLength, className, style, onChange, onCommit, onCancel }: TextEditorProps) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.focus();
    el.setSelectionRange(el.value.length, el.value.length);
  }, []);
  return (
    <textarea
      className={className}
      aria-label="Text"
      ref={ref}
      value={value}
      maxLength={maxLength}
      style={style}
      rows={Math.max(1, value.split('\n').length)}
      onPointerDown={(e) => e.stopPropagation()}
      // Double-clicking a word selects it; the canvas would reopen the editor
      // with the old text and lose what was typed.
      onDoubleClick={(e) => e.stopPropagation()}
      onChange={(e) => onChange(e.target.value)}
      onBlur={onCommit}
      onKeyDown={(e) => {
        e.stopPropagation();
        // Enter and Escape belong to the input method while it is composing.
        if (e.nativeEvent.isComposing) return;
        if (e.key === 'Escape') onCancel();
        else if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          onCommit();
        }
      }}
    />
  );
}

/**
 * One gap of an equal-spacing guide: a line across the gap with a short tick
 * at each end, drawn at a constant screen size.
 */
function SpacingGap({ axis, gap, zoom }: { axis: 'x' | 'y'; gap: Gap; zoom: number }) {
  const tick = 4 / zoom;
  const at = (main: number, cross: number) => (axis === 'x' ? { x: main, y: cross } : { x: cross, y: main });
  const segment = (a: Point, b: Point) => ({ x1: a.x, y1: a.y, x2: b.x, y2: b.y });
  return (
    <g className="spacing-guide" strokeWidth={1 / zoom} pointerEvents="none" data-testid="spacing-guide">
      <line {...segment(at(gap.from, gap.at), at(gap.to, gap.at))} />
      <line {...segment(at(gap.from, gap.at - tick), at(gap.from, gap.at + tick))} />
      <line {...segment(at(gap.to, gap.at - tick), at(gap.to, gap.at + tick))} />
    </g>
  );
}
