import { shapeBounds } from './geometry';
import type { Bounds, Point, Shape } from './types';

/**
 * Snapping while moving shapes: the dragged selection's left edge, centre and
 * right edge (and top, middle, bottom) are pulled onto the same lines of the
 * other shapes when they come within a few screen pixels, and the matched
 * lines are drawn as guides. While resizing, the edges the handle moves (and
 * line endpoints) snap to the same lines.
 *
 * The other shapes don't move during a drag, so their lines are collected
 * once when the drag starts and kept sorted; each pointer move is then six
 * binary searches, whatever the size of the board.
 */

/** Snap distance in screen pixels (divide by the zoom for board units). */
export const SNAP_PX = 6;

/** Coordinates closer than this are treated as the same line when drawing guides. */
const SAME_LINE = 1e-6;

/** One line a shape offers: `value` on the snapping axis, spanning `lo..hi` on the other axis. */
interface Anchor {
  value: number;
  lo: number;
  hi: number;
}

export interface SnapIndex {
  /** Vertical lines (left, centre, right of each shape), sorted by x. */
  xs: Anchor[];
  /** Horizontal lines (top, middle, bottom of each shape), sorted by y. */
  ys: Anchor[];
}

/** A guide to draw: a vertical line at x = `at` (axis 'x') or a horizontal one at y = `at`, from `from` to `to`. */
export interface Guide {
  axis: 'x' | 'y';
  at: number;
  from: number;
  to: number;
}

export interface SnapResult {
  dx: number;
  dy: number;
  guides: Guide[];
}

const byValue = (a: Anchor, b: Anchor) => a.value - b.value;

function lines(min: number, max: number): number[] {
  return [min, (min + max) / 2, max];
}

/**
 * Collects the snap lines of every shape not in `exclude` (the shapes being
 * moved). With `view`, only shapes that overlap it are used, like the
 * on-screen guides of design tools: snapping to something off screen is
 * surprising.
 */
export function buildSnapIndex(
  shapes: readonly Shape[],
  exclude: ReadonlySet<string>,
  view?: Bounds | null,
): SnapIndex {
  const xs: Anchor[] = [];
  const ys: Anchor[] = [];
  for (const shape of shapes) {
    if (exclude.has(shape.id)) continue;
    const b = shapeBounds(shape);
    if (![b.minX, b.minY, b.maxX, b.maxY].every(Number.isFinite)) continue;
    if (view && (b.maxX < view.minX || b.minX > view.maxX || b.maxY < view.minY || b.minY > view.maxY)) continue;
    for (const x of lines(b.minX, b.maxX)) xs.push({ value: x, lo: b.minY, hi: b.maxY });
    for (const y of lines(b.minY, b.maxY)) ys.push({ value: y, lo: b.minX, hi: b.maxX });
  }
  xs.sort(byValue);
  ys.sort(byValue);
  return { xs, ys };
}

/** Index of the first anchor with value >= v. */
function lowerBound(anchors: readonly Anchor[], v: number): number {
  let lo = 0;
  let hi = anchors.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (anchors[mid]!.value < v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * The smallest correction (anchor - line) that puts one of `candidates` on an
 * anchor, if it is within `threshold`. Ties go to the first candidate, so the
 * leading edge wins over the centre over the trailing edge.
 */
function bestCorrection(anchors: readonly Anchor[], candidates: readonly number[], threshold: number): number | null {
  let best: number | null = null;
  for (const c of candidates) {
    const i = lowerBound(anchors, c);
    for (const j of [i - 1, i]) {
      const a = anchors[j];
      if (!a) continue;
      const d = a.value - c;
      if (Math.abs(d) <= threshold && (best === null || Math.abs(d) < Math.abs(best))) best = d;
    }
  }
  return best;
}

/** Guides along one axis: every anchor that lies exactly on one of the moved box's lines. */
function guidesFor(
  axis: 'x' | 'y',
  anchors: readonly Anchor[],
  candidates: readonly number[],
  lo: number,
  hi: number,
): Guide[] {
  const out: Guide[] = [];
  for (const c of candidates) {
    if (out.some((g) => Math.abs(g.at - c) < SAME_LINE)) continue;
    let from = lo;
    let to = hi;
    let matched = false;
    for (let i = lowerBound(anchors, c - SAME_LINE); i < anchors.length; i++) {
      const a = anchors[i]!;
      if (a.value > c + SAME_LINE) break;
      matched = true;
      from = Math.min(from, a.lo);
      to = Math.max(to, a.hi);
    }
    if (matched) out.push({ axis, at: c, from, to });
  }
  return out;
}

/**
 * Adjusts a move of a selection whose bounds were `moving` before the drag by
 * (`dx`, `dy`) so that its edges or centre line up with other shapes, when
 * they come within `threshold` board units. Each axis snaps on its own.
 */
export function snapMove(index: SnapIndex, moving: Bounds, dx: number, dy: number, threshold: number): SnapResult {
  const xLines = lines(moving.minX + dx, moving.maxX + dx);
  const yLines = lines(moving.minY + dy, moving.maxY + dy);
  const cx = bestCorrection(index.xs, xLines, threshold);
  const cy = bestCorrection(index.ys, yLines, threshold);
  const sdx = dx + (cx ?? 0);
  const sdy = dy + (cy ?? 0);
  const minX = moving.minX + sdx;
  const maxX = moving.maxX + sdx;
  const minY = moving.minY + sdy;
  const maxY = moving.maxY + sdy;
  const guides = [
    ...(cx === null ? [] : guidesFor('x', index.xs, lines(minX, maxX), minY, maxY)),
    ...(cy === null ? [] : guidesFor('y', index.ys, lines(minY, maxY), minX, maxX)),
  ];
  return { dx: sdx, dy: sdy, guides };
}

/** Corner of a resize handle; the same names as `CornerHandle` in resize.ts. */
type Corner = 'nw' | 'ne' | 'sw' | 'se';

/**
 * Pulls a line endpoint (or any free point) onto the nearest vertical and
 * horizontal snap lines within `threshold`. Each axis snaps on its own.
 */
export function snapPoint(index: SnapIndex, p: Point, threshold: number): Point {
  const cx = bestCorrection(index.xs, [p.x], threshold);
  const cy = bestCorrection(index.ys, [p.y], threshold);
  return { x: p.x + (cx ?? 0), y: p.y + (cy ?? 0) };
}

/**
 * Snapping while resizing: returns the pointer to feed the resize maths so
 * that the edges the `handle` moves land on other shapes' lines. `box` is the
 * axis-aligned box being resized as it was when the drag began.
 *
 * A free resize moves the corner with the pointer, so each axis snaps on its
 * own. A `uniform` resize (Shift, text, or a group holding rotated shapes or
 * text) has one scale factor: the edge that needs the smaller correction
 * wins and the other edge follows the aspect ratio. The returned pointer is
 * then exactly the corner that scale gives, so the resize maths (which takes
 * the larger of the two axis scales) lands on it. `noFlip` mirrors the
 * resize maths for shapes that can't flip.
 */
export function snapResize(
  index: SnapIndex,
  box: Bounds,
  handle: Corner,
  pointer: Point,
  threshold: number,
  uniform = false,
  noFlip = false,
): Point {
  const west = handle === 'nw' || handle === 'sw';
  const north = handle === 'nw' || handle === 'ne';
  const ax = west ? box.maxX : box.minX;
  const ay = north ? box.maxY : box.minY;
  const w = (west ? box.minX : box.maxX) - ax;
  const h = (north ? box.minY : box.maxY) - ay;
  if (!uniform) return snapPoint(index, pointer, threshold);

  let sx = w === 0 ? 1 : (pointer.x - ax) / w;
  let sy = h === 0 ? 1 : (pointer.y - ay) / h;
  if (noFlip) {
    sx = Math.max(0, sx);
    sy = Math.max(0, sy);
  }
  const signX = Math.sign(sx || 1);
  const signY = Math.sign(sy || 1);
  const s = w === 0 ? Math.abs(sy) : h === 0 ? Math.abs(sx) : Math.max(Math.abs(sx), Math.abs(sy));
  const cornerX = ax + w * signX * s;
  const cornerY = ay + h * signY * s;
  const ex = w === 0 ? null : bestCorrection(index.xs, [cornerX], threshold);
  const ey = h === 0 ? null : bestCorrection(index.ys, [cornerY], threshold);
  if (ex === null && ey === null) return pointer;
  const useX = ex !== null && (ey === null || Math.abs(ex) <= Math.abs(ey));
  const s2 = useX ? Math.abs((cornerX + ex! - ax) / w) : Math.abs((cornerY + ey! - ay) / h);
  return { x: ax + w * signX * s2, y: ay + h * signY * s2 };
}

/**
 * Guides for the lines `xs` (vertical) and `ys` (horizontal) of a shape or
 * selection whose bounds are now `bounds`: one for each line that lies on
 * another shape's line, spanning both. Used after a resize, where only the
 * moved edges are checked.
 */
export function guidesAt(index: SnapIndex, bounds: Bounds, xs: readonly number[], ys: readonly number[]): Guide[] {
  return [
    ...guidesFor('x', index.xs, xs, bounds.minY, bounds.maxY),
    ...guidesFor('y', index.ys, ys, bounds.minX, bounds.maxX),
  ];
}

/**
 * Guides after a corner resize: the edges that moved (not the anchored
 * ones, even after a flip) that now lie on other shapes' lines. `before` and
 * `after` are the bounds of what is being resized.
 */
export function resizeGuides(index: SnapIndex, before: Bounds, after: Bounds, handle: Corner): Guide[] {
  const west = handle === 'nw' || handle === 'sw';
  const north = handle === 'nw' || handle === 'ne';
  const ax = west ? before.maxX : before.minX;
  const ay = north ? before.maxY : before.minY;
  const moved = (v: number, anchor: number) => Math.abs(v - anchor) > SAME_LINE;
  return guidesAt(
    index,
    after,
    [after.minX, after.maxX].filter((x) => moved(x, ax)),
    [after.minY, after.maxY].filter((y) => moved(y, ay)),
  );
}
