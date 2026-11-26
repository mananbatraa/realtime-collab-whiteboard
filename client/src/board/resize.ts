import { shapeBounds, textSize } from './geometry';
import type { Point, Shape } from './types';

/** Corner handles for box-like shapes; endpoint handles for lines and arrows. */
export type CornerHandle = 'nw' | 'ne' | 'sw' | 'se';
export type EndpointHandle = 'start' | 'end';
export type Handle = CornerHandle | EndpointHandle;

export interface HandlePosition {
  handle: Handle;
  point: Point;
}

/** Shapes never shrink below this (world units), so they stay grabbable. */
export const MIN_SIZE = 2;
const MIN_FONT_SIZE = 6;
const MAX_FONT_SIZE = 400;

const CORNERS: readonly CornerHandle[] = ['nw', 'ne', 'sw', 'se'];

const OPPOSITE: Record<CornerHandle, CornerHandle> = { nw: 'se', ne: 'sw', sw: 'ne', se: 'nw' };

function cornerPoint(shape: Shape, corner: CornerHandle): Point {
  const b = shapeBounds(shape);
  return {
    x: corner === 'nw' || corner === 'sw' ? b.minX : b.maxX,
    y: corner === 'nw' || corner === 'ne' ? b.minY : b.maxY,
  };
}

/** Where to draw the resize handles of a shape. */
export function handlesFor(shape: Shape): HandlePosition[] {
  if (shape.type === 'line' || shape.type === 'arrow') {
    return [
      { handle: 'start', point: { x: shape.x1, y: shape.y1 } },
      { handle: 'end', point: { x: shape.x2, y: shape.y2 } },
    ];
  }
  return CORNERS.map((handle) => ({ handle, point: cornerPoint(shape, handle) }));
}

/** The handle within `radius` of `p`, if any (closest wins). */
export function handleAt(shape: Shape, p: Point, radius: number): Handle | null {
  let best: Handle | null = null;
  let bestDist = radius;
  for (const { handle, point } of handlesFor(shape)) {
    const d = Math.hypot(p.x - point.x, p.y - point.y);
    if (d <= bestDist) {
      best = handle;
      bestDist = d;
    }
  }
  return best;
}

export function cursorFor(handle: Handle): string {
  if (handle === 'start' || handle === 'end') return 'move';
  return handle === 'nw' || handle === 'se' ? 'nwse-resize' : 'nesw-resize';
}

/** Fields to write to a shape for a resize. `points` replaces a freehand stroke's points. */
export interface ResizePatch {
  [field: string]: number | number[] | undefined;
  points?: number[];
}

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
 * Signed scale factors that take the original handle corner to `pointer`,
 * keeping the opposite corner fixed. Negative means the drag crossed the
 * anchor (the shape flips). Degenerate axes keep scale 1.
 */
function cornerScale(
  original: Shape,
  handle: CornerHandle,
  pointer: Point,
  keepAspect: boolean,
): { anchor: Point; sx: number; sy: number } {
  const anchor = cornerPoint(original, OPPOSITE[handle]);
  const corner = cornerPoint(original, handle);
  const w = corner.x - anchor.x;
  const h = corner.y - anchor.y;
  let sx = w === 0 ? 1 : (pointer.x - anchor.x) / w;
  let sy = h === 0 ? 1 : (pointer.y - anchor.y) / h;
  if (keepAspect) {
    const s = Math.max(Math.abs(sx), Math.abs(sy));
    sx = Math.sign(sx || 1) * s;
    sy = Math.sign(sy || 1) * s;
  }
  // Keep at least MIN_SIZE on each axis that has a size.
  const minSx = w === 0 ? 0 : MIN_SIZE / Math.abs(w);
  const minSy = h === 0 ? 0 : MIN_SIZE / Math.abs(h);
  if (Math.abs(sx) < minSx) sx = Math.sign(sx || 1) * minSx;
  if (Math.abs(sy) < minSy) sy = Math.sign(sy || 1) * minSy;
  return { anchor, sx, sy };
}

/**
 * The patch that resizes `original` (the shape as it was when the drag
 * started) by dragging `handle` to `pointer`. Always computed from the
 * original, so a long drag never accumulates rounding drift, and a peer's
 * concurrent edit to an unrelated field (colour, text) is left alone.
 *
 * `keepAspect` (Shift) locks the aspect ratio for boxes and snaps line
 * endpoints to 45 degrees.
 */
export function resizeShape(original: Shape, handle: Handle, pointer: Point, keepAspect = false): ResizePatch {
  if (original.type === 'line' || original.type === 'arrow') {
    if (handle !== 'start' && handle !== 'end') return {};
    const fixed = handle === 'start' ? { x: original.x2, y: original.y2 } : { x: original.x1, y: original.y1 };
    const p = keepAspect ? snapAngle(fixed, pointer) : pointer;
    return handle === 'start' ? { x1: p.x, y1: p.y } : { x2: p.x, y2: p.y };
  }
  if (handle === 'start' || handle === 'end') return {};

  const { anchor, sx, sy } = cornerScale(original, handle, pointer, keepAspect || original.type === 'text');
  const mapX = (x: number) => anchor.x + (x - anchor.x) * sx;
  const mapY = (y: number) => anchor.y + (y - anchor.y) * sy;

  switch (original.type) {
    case 'rect':
    case 'ellipse': {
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
    case 'text': {
      // Text scales uniformly through its font size and never flips.
      const s = Math.abs(sy);
      const fontSize = Math.min(MAX_FONT_SIZE, Math.max(MIN_FONT_SIZE, original.fontSize * s));
      const { w, h } = textSize(original.text, fontSize);
      const growsLeft = handle === 'nw' || handle === 'sw';
      const growsUp = handle === 'nw' || handle === 'ne';
      return {
        fontSize,
        x: growsLeft ? anchor.x - w : anchor.x,
        y: growsUp ? anchor.y - h : anchor.y,
      };
    }
  }
}
