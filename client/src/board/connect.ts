import { boundsCenter, hitTest, localBounds, rotatePoint, rotationOf, shapeCenter } from './geometry';
import { isBox } from './label';
import type { Binding, BoxShape, LineShape, Point, Shape } from './types';

/**
 * Arrows attached to boxes.
 *
 * An attached end stores which box it belongs to and the spot in that box it
 * aims at. Where the arrow is drawn is worked out here from where the boxes
 * are now. So moving a box writes nothing to its arrows, and two people
 * moving the two boxes at once can't leave an arrow behind.
 */

/** Space between an attached end and the box's outline, in board units. */
const GAP = 4;
/** A spot this close to the middle (as a share of the box) counts as the middle. */
const CENTER_SNAP = 0.15;
const MAX_ID = 128;

/** Finds a shape by id. */
export type Lookup = (id: string) => Shape | null | undefined;

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** Reads an attachment written by a peer or found on the clipboard, or null if it isn't one. */
export function readBinding(value: unknown): Binding | null {
  if (typeof value !== 'object' || value === null) return null;
  const { id, u, v } = value as Record<string, unknown>;
  if (typeof id !== 'string' || id === '' || id.length > MAX_ID) return null;
  if (typeof u !== 'number' || typeof v !== 'number' || !Number.isFinite(u) || !Number.isFinite(v)) return null;
  return { id, u: clamp01(u), v: clamp01(v) };
}

export function sameBinding(a: unknown, b: unknown): boolean {
  const [x, y] = [readBinding(a), readBinding(b)];
  return x === y || (!!x && !!y && x.id === y.id && x.u === y.u && x.v === y.v);
}

/** The spot an attachment aims at, in board coordinates. */
export function anchorPoint(box: BoxShape, { u, v }: Binding): Point {
  return rotatePoint({ x: box.x + u * box.w, y: box.y + v * box.h }, shapeCenter(box), rotationOf(box));
}

function bindingTo(box: BoxShape, point: Point): Binding {
  const c = shapeCenter(box);
  const p = rotatePoint(point, c, -rotationOf(box));
  let u = box.w > 0 ? clamp01((p.x - box.x) / box.w) : 0.5;
  let v = box.h > 0 ? clamp01((p.y - box.y) / box.h) : 0.5;
  if (box.type === 'ellipse') {
    // Keep the spot inside the curve, not just inside its bounding box.
    const r = Math.hypot(u - 0.5, v - 0.5) * 2;
    if (r > 1) {
      u = 0.5 + (u - 0.5) / r;
      v = 0.5 + (v - 0.5) / r;
    }
  }
  const middle = Math.abs(u - 0.5) <= CENTER_SNAP && Math.abs(v - 0.5) <= CENTER_SNAP;
  return middle ? { id: box.id, u: 0.5, v: 0.5 } : { id: box.id, u, v };
}

/**
 * The attachment an arrow end dropped at `p` makes, or null away from any box.
 * Among boxes in view at `p` the smallest wins, so a box inside a big unfilled
 * frame can be picked whichever of them is on top. A filled box hides the rest.
 */
export function bindingAt(shapes: readonly Shape[], p: Point, tolerance = 0): Binding | null {
  let best: BoxShape | null = null;
  for (let i = shapes.length - 1; i >= 0; i--) {
    const s = shapes[i]!;
    if (!isBox(s) || !hitTest({ ...s, fill: '#fff' }, p, tolerance)) continue;
    if (!best || s.w * s.h < best.w * best.h) best = s;
    // Only its inside hides what is below, not the tolerance around it.
    const filled = s.type === 'note' || (s.fill !== 'transparent' && s.fill !== 'none');
    if (filled && hitTest(s, p, 0)) break;
  }
  return best && bindingTo(best, p);
}

/** How far along from `p` (inside the box) to `q` the line crosses the outline: 0 at `p`, 1 at `q`. */
function exitFraction(box: BoxShape, p: Point, q: Point): number {
  const b = localBounds(box);
  const c = boundsCenter(b);
  const r = rotationOf(box);
  const from = rotatePoint(p, c, -r);
  const to = rotatePoint(q, c, -r);
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  if (box.type === 'ellipse') {
    const rx = box.w / 2;
    const ry = box.h / 2;
    if (rx <= 0 || ry <= 0) return 0;
    // Scale the ellipse to a unit circle and solve |from + t * d| = 1.
    const [px, py, ex, ey] = [(from.x - c.x) / rx, (from.y - c.y) / ry, dx / rx, dy / ry];
    const qa = ex * ex + ey * ey;
    const qb = px * ex + py * ey;
    const disc = qb * qb - qa * (px * px + py * py - 1);
    return disc < 0 ? 0 : Math.max(0, (Math.sqrt(disc) - qb) / qa);
  }
  const tx = dx > 0 ? (b.maxX - from.x) / dx : dx < 0 ? (b.minX - from.x) / dx : Infinity;
  const ty = dy > 0 ? (b.maxY - from.y) / dy : dy < 0 ? (b.minY - from.y) / dy : Infinity;
  return Math.max(0, Math.min(tx, ty));
}

const boxOf = (binding: Binding | undefined, lookup: Lookup): BoxShape | null => {
  const shape = binding && lookup(binding.id);
  return shape && isBox(shape) ? shape : null;
};

/** The arrow running all the way to the spots it aims at, before it is cut off at the outlines. */
export function aimedArrow(arrow: LineShape, lookup: Lookup): LineShape {
  const a = boxOf(arrow.start, lookup);
  const b = boxOf(arrow.end, lookup);
  if (!a && !b) return arrow;
  const p = a ? anchorPoint(a, arrow.start!) : { x: arrow.x1, y: arrow.y1 };
  const q = b ? anchorPoint(b, arrow.end!) : { x: arrow.x2, y: arrow.y2 };
  return { ...arrow, x1: p.x, y1: p.y, x2: q.x, y2: q.y };
}

/**
 * The arrow as drawn: each attached end aims at its spot and stops just
 * outside the box. An end whose box is gone stays at its stored coordinates.
 * When the boxes overlap there is no room between the outlines, so the arrow
 * runs from spot to spot instead of turning backwards.
 */
export function resolveArrow(arrow: LineShape, lookup: Lookup): LineShape {
  const aimed = aimedArrow(arrow, lookup);
  if (aimed === arrow) return arrow;
  const a = boxOf(arrow.start, lookup);
  const b = boxOf(arrow.end, lookup);
  const p = { x: aimed.x1, y: aimed.y1 };
  const q = { x: aimed.x2, y: aimed.y2 };
  const dx = q.x - p.x;
  const dy = q.y - p.y;
  const length = Math.hypot(dx, dy);
  if (length === 0) return aimed;
  let t0 = a ? exitFraction(a, p, q) : 0;
  let t1 = b ? exitFraction(b, q, p) : 0;
  const room = 1 - t0 - t1;
  if (room <= 0) return aimed;
  // Close boxes get a smaller gap, so there is always some arrow left.
  const gap = (box: BoxShape) => Math.min((GAP + (box.type === 'note' ? 0 : box.strokeWidth / 2)) / length, room / 4);
  if (a) t0 += gap(a);
  if (b) t1 += gap(b);
  return { ...aimed, x1: p.x + dx * t0, y1: p.y + dy * t0, x2: q.x - dx * t1, y2: q.y - dy * t1 };
}

/** Whether moving the shapes in `ids` takes this arrow along by one of its ends. */
export function followsMove(shape: Shape, ids: ReadonlySet<string>): boolean {
  if (shape.type !== 'arrow') return false;
  return (!!shape.start && ids.has(shape.start.id)) || (!!shape.end && ids.has(shape.end.id));
}
