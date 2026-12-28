import {
  boundsCenter,
  isRotatable,
  localBounds,
  normalizeAngle,
  rotatePoint,
  rotationOf,
  shapeBounds,
  shapeCenter,
  textSize,
  unionBounds,
} from './geometry';
import type { Bounds, Point, Shape } from './types';

/**
 * Corner handles for box-like shapes and groups, endpoint handles for lines
 * and arrows, and a rotation handle above the top edge.
 */
export type CornerHandle = 'nw' | 'ne' | 'sw' | 'se';
export type EndpointHandle = 'start' | 'end';
export type Handle = CornerHandle | EndpointHandle | 'rotate';

export interface HandlePosition {
  handle: Handle;
  point: Point;
}

/** Shapes never shrink below this (world units), so they stay grabbable. */
export const MIN_SIZE = 2;
const MIN_FONT_SIZE = 6;
const MAX_FONT_SIZE = 400;
/** Shift snaps rotation to this step. */
export const ROTATION_SNAP = Math.PI / 12;

const CORNERS: readonly CornerHandle[] = ['nw', 'ne', 'sw', 'se'];

const OPPOSITE: Record<CornerHandle, CornerHandle> = { nw: 'se', ne: 'sw', sw: 'ne', se: 'nw' };

export const isCorner = (h: Handle): h is CornerHandle => h === 'nw' || h === 'ne' || h === 'sw' || h === 'se';

function boundsCorner(b: Bounds, corner: CornerHandle): Point {
  return {
    x: corner === 'nw' || corner === 'sw' ? b.minX : b.maxX,
    y: corner === 'nw' || corner === 'ne' ? b.minY : b.maxY,
  };
}

/** A corner of the shape's own (unrotated) box. */
function cornerPoint(shape: Shape, corner: CornerHandle): Point {
  return boundsCorner(localBounds(shape), corner);
}

/** Where the rotation handle sits for a box: `offset` above the middle of the top edge. */
function rotateHandlePoint(b: Bounds, offset: number): Point {
  return { x: (b.minX + b.maxX) / 2, y: b.minY - offset };
}

/**
 * Where to draw the handles of a shape, in board coordinates. Handles turn
 * with the shape. `rotateOffset` (board units above the top edge) adds the
 * rotation handle to shapes that can rotate; 0 leaves it out.
 */
export function handlesFor(shape: Shape, rotateOffset = 0): HandlePosition[] {
  if (shape.type === 'line' || shape.type === 'arrow') {
    return [
      { handle: 'start', point: { x: shape.x1, y: shape.y1 } },
      { handle: 'end', point: { x: shape.x2, y: shape.y2 } },
    ];
  }
  const r = rotationOf(shape);
  const b = localBounds(shape);
  const c = boundsCenter(b);
  const out: HandlePosition[] = CORNERS.map((handle) => ({
    handle,
    point: rotatePoint(boundsCorner(b, handle), c, r),
  }));
  if (rotateOffset > 0) out.push({ handle: 'rotate', point: rotatePoint(rotateHandlePoint(b, rotateOffset), c, r) });
  return out;
}

/** Handles of a multi-selection: the corners of its combined bounds, plus rotation. */
export function groupHandles(bounds: Bounds, rotateOffset = 0): HandlePosition[] {
  const out: HandlePosition[] = CORNERS.map((handle) => ({ handle, point: boundsCorner(bounds, handle) }));
  if (rotateOffset > 0) out.push({ handle: 'rotate', point: rotateHandlePoint(bounds, rotateOffset) });
  return out;
}

/** Combined axis-aligned bounds of a selection. */
export function groupBounds(shapes: readonly Shape[]): Bounds | null {
  return unionBounds(shapes.map(shapeBounds));
}

/** The handle within `radius` of `p`, if any (closest wins). */
export function closestHandle(handles: readonly HandlePosition[], p: Point, radius: number): Handle | null {
  let best: Handle | null = null;
  let bestDist = radius;
  for (const { handle, point } of handles) {
    const d = Math.hypot(p.x - point.x, p.y - point.y);
    if (d <= bestDist) {
      best = handle;
      bestDist = d;
    }
  }
  return best;
}

/** The handle of `shape` within `radius` of `p`, if any (closest wins). */
export function handleAt(shape: Shape, p: Point, radius: number, rotateOffset = 0): Handle | null {
  return closestHandle(handlesFor(shape, rotateOffset), p, radius);
}

const RESIZE_CURSORS = ['ew-resize', 'nwse-resize', 'ns-resize', 'nesw-resize'] as const;
const CORNER_ANGLE: Record<CornerHandle, number> = {
  se: Math.PI / 4,
  sw: (3 * Math.PI) / 4,
  nw: (-3 * Math.PI) / 4,
  ne: -Math.PI / 4,
};

/** CSS cursor for a handle on a shape turned by `rotation` (the arrows follow the shape). */
export function cursorFor(handle: Handle, rotation = 0): string {
  if (handle === 'start' || handle === 'end') return 'move';
  if (handle === 'rotate') return 'grab';
  const angle = CORNER_ANGLE[handle] + rotation;
  // Eight compass directions; opposite directions share a cursor.
  const octant = ((Math.round(angle / (Math.PI / 4)) % 4) + 4) % 4;
  return RESIZE_CURSORS[octant]!;
}

/**
 * Fields to write to a shape for a resize or rotation. `points` replaces a
 * freehand stroke's points.
 */
export interface ResizePatch {
  [field: string]: number | number[] | undefined;
  points?: number[];
}

/** Patches for several shapes, applied by `Board.applyPatches` in one transaction. */
export type PatchSet = Map<string, ResizePatch>;

/** Snaps a line endpoint to 45 degree steps around the fixed endpoint. */
function snapAngle(anchor: Point, p: Point): Point {
  const dx = p.x - anchor.x;
  const dy = p.y - anchor.y;
  const step = Math.PI / 4;
  const angle = Math.round(Math.atan2(dy, dx) / step) * step;
  const len = Math.hypot(dx, dy);
  const r = (v: number) => Math.round(v * 1000) / 1000;
  return { x: r(anchor.x + Math.cos(angle) * len), y: r(anchor.y + Math.sin(angle) * len) };
}

/**
 * Signed scale factors that take the `handle` corner of `b` to `pointer`,
 * keeping the opposite corner fixed. Negative means the drag crossed the
 * anchor (a flip). Degenerate axes keep scale 1. `noFlip` keeps both
 * factors positive.
 */
function cornerScale(
  b: Bounds,
  handle: CornerHandle,
  pointer: Point,
  keepAspect: boolean,
  noFlip = false,
): { anchor: Point; sx: number; sy: number } {
  const anchor = boundsCorner(b, OPPOSITE[handle]);
  const corner = boundsCorner(b, handle);
  const w = corner.x - anchor.x;
  const h = corner.y - anchor.y;
  let sx = w === 0 ? 1 : (pointer.x - anchor.x) / w;
  let sy = h === 0 ? 1 : (pointer.y - anchor.y) / h;
  if (noFlip) {
    sx = Math.max(0, sx);
    sy = Math.max(0, sy);
  }
  if (keepAspect) {
    // A degenerate axis (scale pinned at 1) must not drive the other one.
    const s = w === 0 ? Math.abs(sy) : h === 0 ? Math.abs(sx) : Math.max(Math.abs(sx), Math.abs(sy));
    sx = Math.sign(sx || 1) * s;
    sy = Math.sign(sy || 1) * s;
  }
  // Keep at least MIN_SIZE on each axis that has a size.
  const minSx = w === 0 ? 0 : MIN_SIZE / Math.abs(w);
  const minSy = h === 0 ? 0 : MIN_SIZE / Math.abs(h);
  if (Math.abs(sx) < minSx) sx = Math.sign(sx || 1) * minSx;
  if (Math.abs(sy) < minSy) sy = Math.sign(sy || 1) * minSy;
  if (keepAspect && w !== 0 && h !== 0) {
    // The minimum on one axis must not break the lock.
    const s = Math.max(Math.abs(sx), Math.abs(sy));
    sx = Math.sign(sx) * s;
    sy = Math.sign(sy) * s;
  }
  return { anchor, sx, sy };
}

const clampFont = (size: number) => Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, size));

/**
 * Scales an unrotated shape about `anchor`. Text scales through its font
 * size, by |sy|, and never flips.
 */
function scaleShape(original: Shape, anchor: Point, sx: number, sy: number): ResizePatch {
  const mapX = (x: number) => anchor.x + (x - anchor.x) * sx;
  const mapY = (y: number) => anchor.y + (y - anchor.y) * sy;
  switch (original.type) {
    case 'line':
    case 'arrow':
      return { x1: mapX(original.x1), y1: mapY(original.y1), x2: mapX(original.x2), y2: mapY(original.y2) };
    case 'rect':
    case 'ellipse':
    case 'note': {
      const x1 = mapX(original.x);
      const y1 = mapY(original.y);
      const x2 = mapX(original.x + original.w);
      const y2 = mapY(original.y + original.h);
      return { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) };
    }
    case 'freehand': {
      // Points are relative to (x, y); scale them and move the origin, so a
      // flip mirrors the stroke instead of just moving it.
      const points = original.points.map((v, i) => (i % 2 === 0 ? v * sx : v * sy));
      return { x: mapX(original.x), y: mapY(original.y), points };
    }
    case 'text':
      return { x: mapX(original.x), y: mapY(original.y), fontSize: clampFont(original.fontSize * Math.abs(sy)) };
  }
}

/** The shape with a patch applied (enough of it for bounds maths). */
function withPatch(shape: Shape, patch: ResizePatch): Shape {
  return { ...shape, ...patch } as Shape;
}

/** The unrotated resize, in the shape's own frame. */
function resizeLocal(original: Shape, handle: CornerHandle, pointer: Point, keepAspect: boolean): ResizePatch {
  const isText = original.type === 'text';
  const { anchor, sx, sy } = cornerScale(localBounds(original), handle, pointer, keepAspect || isText, isText);
  if (original.type !== 'text') return scaleShape(original, anchor, sx, sy);
  // Text grows away from the anchor corner so the anchor stays put even
  // when the font size hits its limits.
  const fontSize = clampFont(original.fontSize * sy);
  const { w, h } = textSize(original.text, fontSize);
  const growsLeft = handle === 'nw' || handle === 'sw';
  const growsUp = handle === 'nw' || handle === 'ne';
  return {
    fontSize,
    x: growsLeft ? anchor.x - w : anchor.x,
    y: growsUp ? anchor.y - h : anchor.y,
  };
}

/**
 * The patch that resizes `original` (the shape as it was when the drag
 * started) by dragging `handle` to `pointer`. Always computed from the
 * original, so a long drag never accumulates rounding drift, and a peer's
 * concurrent edit to an unrelated field (colour, text) is left alone.
 *
 * `keepAspect` (Shift) locks the aspect ratio for boxes and snaps line
 * endpoints to 45 degrees. A rotated shape resizes in its own frame and the
 * opposite corner stays where it is on screen.
 */
export function resizeShape(original: Shape, handle: Handle, pointer: Point, keepAspect = false): ResizePatch {
  if (original.type === 'line' || original.type === 'arrow') {
    if (handle !== 'start' && handle !== 'end') return {};
    const fixed = handle === 'start' ? { x: original.x2, y: original.y2 } : { x: original.x1, y: original.y1 };
    const p = keepAspect ? snapAngle(fixed, pointer) : pointer;
    return handle === 'start' ? { x1: p.x, y1: p.y } : { x2: p.x, y2: p.y };
  }
  if (!isCorner(handle)) return {};

  const r = rotationOf(original);
  if (r === 0) return resizeLocal(original, handle, pointer, keepAspect);

  // Work in the shape's frame: turn the pointer back around the old centre.
  const c0 = shapeCenter(original);
  const patch = resizeLocal(original, handle, rotatePoint(pointer, c0, -r), keepAspect);
  // The anchor corner kept its local position, but the centre (the pivot)
  // moved, so the anchor would swing on screen. Shift the shape back.
  const anchor = cornerPoint(original, OPPOSITE[handle]);
  const c1 = shapeCenter(withPatch(original, patch));
  const want = rotatePoint(anchor, c0, r);
  const got = rotatePoint(anchor, c1, r);
  return { ...patch, x: (patch.x as number) + want.x - got.x, y: (patch.y as number) + want.y - got.y };
}

/**
 * Angle to turn by when the rotation handle is dragged from `start` to
 * `pointer` around `center`. With `snap` (Shift) the resulting angle
 * (`base` plus the turn) lands on a 15 degree step.
 */
export function rotationDelta(center: Point, start: Point, pointer: Point, base = 0, snap = false): number {
  const a0 = Math.atan2(start.y - center.y, start.x - center.x);
  const a1 = Math.atan2(pointer.y - center.y, pointer.x - center.x);
  // Wrapped, so crossing the atan2 seam doesn't jump by a full turn.
  let delta = normalizeAngle(a1 - a0);
  if (snap) delta = Math.round((base + delta) / ROTATION_SNAP) * ROTATION_SNAP - base;
  return delta;
}

/**
 * Patches that turn `originals` by `delta` radians around `pivot`. Each
 * shape's centre orbits the pivot and its own rotation grows by `delta`;
 * line endpoints just orbit. With one shape and its own centre as the pivot
 * this only changes `rotation`.
 */
export function rotateShapes(originals: readonly Shape[], pivot: Point, delta: number): PatchSet {
  const out: PatchSet = new Map();
  for (const s of originals) {
    if (isRotatable(s)) {
      const c = shapeCenter(s);
      const moved = rotatePoint(c, pivot, delta);
      out.set(s.id, {
        x: s.x + moved.x - c.x,
        y: s.y + moved.y - c.y,
        rotation: normalizeAngle(rotationOf(s) + delta),
      });
    } else {
      const a = rotatePoint({ x: s.x1, y: s.y1 }, pivot, delta);
      const b = rotatePoint({ x: s.x2, y: s.y2 }, pivot, delta);
      out.set(s.id, { x1: a.x, y1: a.y, x2: b.x, y2: b.y });
    }
  }
  return out;
}

/**
 * A group that holds text or a rotated shape can only scale uniformly and
 * never flips (see `resizeGroup`).
 */
export function isRigidGroup(shapes: readonly Shape[]): boolean {
  return shapes.some((s) => s.type === 'text' || rotationOf(s) !== 0);
}

/**
 * Patches that resize a multi-selection by dragging a corner of its combined
 * bounds. Every shape scales about the opposite corner, so the group keeps
 * its layout.
 *
 * A rotated shape or text can't be stretched along the group's axes without
 * distorting it, so when the group holds one the scale is uniform and never
 * flips; otherwise Shift (`keepAspect`) chooses.
 */
export function resizeGroup(
  originals: readonly Shape[],
  handle: CornerHandle,
  pointer: Point,
  keepAspect = false,
): PatchSet {
  const out: PatchSet = new Map();
  const bounds = groupBounds(originals);
  if (!bounds) return out;
  const rigid = isRigidGroup(originals);
  const { anchor, sx, sy } = cornerScale(bounds, handle, pointer, keepAspect || rigid, rigid);
  for (const s of originals) {
    if (rotationOf(s) === 0 || !isRotatable(s)) {
      out.set(s.id, scaleShape(s, anchor, sx, sy));
      continue;
    }
    // Uniform scale (sx === sy > 0 here): scale the shape about its own
    // centre, then move that centre to where the group scale puts it.
    const c = shapeCenter(s);
    const patch = scaleShape(s, c, sx, sy);
    const target = { x: anchor.x + (c.x - anchor.x) * sx, y: anchor.y + (c.y - anchor.y) * sy };
    const now = shapeCenter(withPatch(s, patch));
    out.set(s.id, { ...patch, x: (patch.x as number) + target.x - now.x, y: (patch.y as number) + target.y - now.y });
  }
  return out;
}
