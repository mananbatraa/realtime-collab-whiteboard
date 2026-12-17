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
 *
 * Moving also snaps to equal spacing: when the selection sits in a row (or
 * column) of shapes, it is pulled to the spot where the gap to its neighbour
 * matches the gap between the next two shapes, or to the middle of a gap
 * between two shapes, and the equal gaps are drawn as spacing guides.
 */

/** Snap distance in screen pixels (divide by the zoom for board units). */
export const SNAP_PX = 6;

/** Coordinates closer than this are treated as the same line when drawing guides. */
const SAME_LINE = 1e-6;

/** Rows of spacing candidates kept per axis during a drag. */
const CACHE_ROWS = 4;

/** One line a shape offers: `value` on the snapping axis, spanning `lo..hi` on the other axis. */
interface Anchor {
  value: number;
  lo: number;
  hi: number;
}

/**
 * A shape's extent along a main axis (`a0..a1`) and across it (`c0..c1`).
 * For the x axis that is minX..maxX and minY..maxY; for y the other way round.
 */
interface Span {
  a0: number;
  a1: number;
  c0: number;
  c1: number;
}

/** The shapes' extents along one axis, for equal spacing. */
interface SpacingAxis {
  /** Sorted by c0, so a row is found from a window of this array rather than a scan. */
  spans: Span[];
  /** The tallest span across the axis: no span starting more than this before a row's top reaches into it. */
  maxCross: number;
  /** Every span's c0 (in the same order as `spans`) and every c1, sorted: which shapes share a row is two binary searches. */
  crossStarts: number[];
  crossEnds: number[];
  /**
   * Candidates for the last few rows asked for. The row only changes when the
   * box's cross range passes a shape's edge; a few entries, because one move
   * can ask for the row before and after the other axis snaps.
   */
  cache: Map<string, SpacingCandidate[]>;
}

export interface SnapIndex {
  /** Vertical lines (left, centre, right of each shape), sorted by x. */
  xs: Anchor[];
  /** Horizontal lines (top, middle, bottom of each shape), sorted by y. */
  ys: Anchor[];
  /** Spans along x (rows of shapes) and along y (columns), for equal spacing. */
  spacingX: SpacingAxis;
  spacingY: SpacingAxis;
}

/** A guide to draw: a vertical line at x = `at` (axis 'x') or a horizontal one at y = `at`, from `from` to `to`. */
export interface Guide {
  axis: 'x' | 'y';
  at: number;
  from: number;
  to: number;
}

/** One gap of a spacing guide: from `from` to `to` along the guide's axis, drawn at `at` on the other axis. */
export interface Gap {
  from: number;
  to: number;
  at: number;
}

/**
 * Equal gaps to draw after a spacing snap: for axis 'x' the gaps are
 * horizontal (measured along x), for 'y' vertical. All gaps are the same length.
 */
export interface SpacingGuide {
  axis: 'x' | 'y';
  gaps: Gap[];
}

export interface SnapResult {
  dx: number;
  dy: number;
  guides: Guide[];
  spacing: SpacingGuide[];
}

const byValue = (a: Anchor, b: Anchor) => a.value - b.value;
const byStart = (a: Span, b: Span) => a.a0 - b.a0;
const ascending = (a: number, b: number) => a - b;

function spacingAxis(spans: Span[]): SpacingAxis {
  spans.sort((a, b) => a.c0 - b.c0);
  return {
    spans,
    maxCross: spans.reduce((m, s) => Math.max(m, s.c1 - s.c0), 0),
    crossStarts: spans.map((s) => s.c0),
    crossEnds: spans.map((s) => s.c1).sort(ascending),
    cache: new Map(),
  };
}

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
  const spansX: Span[] = [];
  const spansY: Span[] = [];
  for (const shape of shapes) {
    if (exclude.has(shape.id)) continue;
    const b = shapeBounds(shape);
    if (![b.minX, b.minY, b.maxX, b.maxY].every(Number.isFinite)) continue;
    if (view && (b.maxX < view.minX || b.minX > view.maxX || b.maxY < view.minY || b.minY > view.maxY)) continue;
    for (const x of lines(b.minX, b.maxX)) xs.push({ value: x, lo: b.minY, hi: b.maxY });
    for (const y of lines(b.minY, b.maxY)) ys.push({ value: y, lo: b.minX, hi: b.maxX });
    spansX.push({ a0: b.minX, a1: b.maxX, c0: b.minY, c1: b.maxY });
    spansY.push({ a0: b.minY, a1: b.maxY, c0: b.minX, c1: b.maxX });
  }
  xs.sort(byValue);
  ys.sort(byValue);
  return { xs, ys, spacingX: spacingAxis(spansX), spacingY: spacingAxis(spansY) };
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
 * One gap of a spacing candidate. `p` and `q` are the shapes on either side
 * (null for the box being moved); the gap is drawn in the middle of where
 * their cross ranges overlap, which for the box is only known per move.
 */
interface GapRef {
  from: number;
  to: number;
  p: Span | null;
  q: Span | null;
}

/** A place the moving box can start (along the main axis) to sit at equal spacing, and the equal gaps there. */
interface SpacingCandidate {
  start: number;
  gaps: GapRef[];
}

/** Index of the first span with a0 >= v (spans sorted by a0). */
function lowerBoundSpan(spans: readonly Span[], v: number): number {
  let lo = 0;
  let hi = spans.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (spans[mid]!.a0 < v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** Number of values in a sorted array that are < v. */
function countBelow(values: readonly number[], v: number): number {
  let lo = 0;
  let hi = values.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (values[mid]! < v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/**
 * Every position along the main axis where a box `len` long, spanning
 * `c0..c1` across it, sits at equal spacing with the shapes in its row: the
 * middle of a clear gap between two shapes, or one gap past (or before) a
 * pair of neighbours, continuing their spacing. "Row" means shapes that
 * overlap `c0..c1`; "clear" means no other shape in the row reaches into the
 * gap or into the spot the box would take. Sorted by start.
 *
 * The row is read from a window of the shapes sorted by their top edge (only
 * shapes starting less than the tallest shape's height above the row can
 * reach into it), and building the list is O(k log k) for a row of k. The
 * row is the same until the box's cross range passes another shape's
 * edge, so the list is cached on the index and most pointer moves cost two
 * binary searches for the cache key and one for the nearest candidate.
 */
function spacingCandidates(axis: SpacingAxis, c0: number, c1: number, len: number): SpacingCandidate[] {
  // Shapes overlap the range when c1' > c0 and c0' < c1: that is decided by
  // how many shapes end at or before c0 and how many start before c1.
  const key = `${len}:${countBelow(axis.crossEnds, c0 + SAME_LINE)}:${countBelow(axis.crossStarts, c1 - SAME_LINE)}`;
  const hit = axis.cache.get(key);
  if (hit) return hit;
  // Only spans starting within maxCross above the row can reach into it.
  const from = countBelow(axis.crossStarts, c0 - axis.maxCross);
  const to = countBelow(axis.crossStarts, c1 - SAME_LINE);
  const row = axis.spans.slice(from, to).filter((s) => s.c1 > c0 + SAME_LINE);
  const cands = buildCandidates(row.sort(byStart), len);
  if (axis.cache.size >= CACHE_ROWS) axis.cache.delete(axis.cache.keys().next().value!);
  axis.cache.set(key, cands);
  return cands;
}

/** Candidates for one row: the shapes overlapping the box's cross range, sorted by a0. */
function buildCandidates(row: readonly Span[], len: number): SpacingCandidate[] {
  if (row.length < 2) return [];
  // reach[i]: the furthest any of row[0..i] extends, so "does anything starting
  // before v reach past e?" is one binary search.
  const reach: number[] = [];
  for (let i = 0; i < row.length; i++) reach.push(Math.max(reach[i - 1] ?? -Infinity, row[i]!.a1));
  const reachBefore = (v: number) => {
    const i = lowerBoundSpan(row, v - SAME_LINE);
    return i === 0 ? -Infinity : reach[i - 1]!;
  };
  const out: SpacingCandidate[] = [];
  // A gap is found once per right-hand shape: shapes sharing a right edge all lead to the same one.
  const seen = new Uint8Array(row.length);
  for (const a of row) {
    const j = lowerBoundSpan(row, a.a1 - SAME_LINE);
    const b = row[j];
    if (!b || b === a) continue;
    const gap = b.a0 - a.a1;
    if (gap <= SAME_LINE) continue;
    // Something else covers part of the gap: not a clean pair of neighbours.
    if (reachBefore(b.a0) > a.a1 + SAME_LINE) continue;
    if (seen[j]) continue;
    seen[j] = 1;
    const pair: GapRef = { from: a.a1, to: b.a0, p: a, q: b };

    // Centred in the gap between a and b.
    if (gap - len > 2 * SAME_LINE) {
      const start = a.a1 + (gap - len) / 2;
      out.push({
        start,
        gaps: [
          { from: a.a1, to: start, p: a, q: null },
          { from: start + len, to: b.a0, p: null, q: b },
        ],
      });
    }
    // One gap after b, with nothing in between.
    const after = b.a1 + gap;
    if (reachBefore(after + len) <= b.a1 + SAME_LINE) {
      out.push({ start: after, gaps: [pair, { from: b.a1, to: after, p: b, q: null }] });
    }
    // One gap before a, with nothing in between.
    const before = a.a0 - gap - len;
    if (reachBefore(a.a0) <= before + SAME_LINE) {
      out.push({ start: before, gaps: [{ from: before + len, to: a.a0, p: null, q: a }, pair] });
    }
  }
  return out.sort((p, q) => p.start - q.start);
}

/** Index of the first candidate with start >= v. */
function lowerBoundCand(cands: readonly SpacingCandidate[], v: number): number {
  let lo = 0;
  let hi = cands.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (cands[mid]!.start < v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** The candidate closest to `start` within `threshold`, as a correction. */
function nearestSpacing(cands: readonly SpacingCandidate[], start: number, threshold: number): number | null {
  const i = lowerBoundCand(cands, start);
  let best: number | null = null;
  for (const c of [cands[i - 1], cands[i]]) {
    if (!c) continue;
    const d = c.start - start;
    if (Math.abs(d) <= threshold && (best === null || Math.abs(d) < Math.abs(best))) best = d;
  }
  return best;
}

/**
 * Spacing guides for a box that starts at `start` and spans `c0..c1` across
 * the axis: the gaps of every candidate that matches exactly.
 */
function spacingGuidesAt(
  axis: 'x' | 'y',
  cands: readonly SpacingCandidate[],
  start: number,
  c0: number,
  c1: number,
): SpacingGuide[] {
  const gaps: Gap[] = [];
  for (let i = lowerBoundCand(cands, start - SAME_LINE); i < cands.length; i++) {
    const c = cands[i]!;
    if (c.start > start + SAME_LINE) break;
    for (const g of c.gaps) {
      if (gaps.some((o) => Math.abs(o.from - g.from) < SAME_LINE && Math.abs(o.to - g.to) < SAME_LINE)) continue;
      const p = g.p ?? { c0, c1 };
      const q = g.q ?? { c0, c1 };
      gaps.push({ from: g.from, to: g.to, at: (Math.max(p.c0, q.c0) + Math.min(p.c1, q.c1)) / 2 });
    }
  }
  return gaps.length === 0 ? [] : [{ axis, gaps: gaps.sort((p, q) => p.from - q.from) }];
}

/**
 * Picks the correction for one axis: the alignment snap or the spacing snap,
 * whichever is smaller (alignment wins a tie).
 */
function pick(align: number | null, spacing: number | null): number | null {
  if (spacing === null) return align;
  if (align === null) return spacing;
  return Math.abs(spacing) < Math.abs(align) - SAME_LINE ? spacing : align;
}

/**
 * Adjusts a move of a selection whose bounds were `moving` before the drag by
 * (`dx`, `dy`) so that its edges or centre line up with other shapes, or it
 * sits at equal spacing with its neighbours, when that is within `threshold`
 * board units. Each axis snaps on its own: x first, then y (whose row depends
 * on where x landed).
 */
export function snapMove(index: SnapIndex, moving: Bounds, dx: number, dy: number, threshold: number): SnapResult {
  const w = moving.maxX - moving.minX;
  const h = moving.maxY - moving.minY;
  const cy0 = bestCorrection(index.ys, lines(moving.minY + dy, moving.maxY + dy), threshold);
  const ay = dy + (cy0 ?? 0);

  const xCands = spacingCandidates(index.spacingX, moving.minY + ay, moving.maxY + ay, w);
  const cx = pick(
    bestCorrection(index.xs, lines(moving.minX + dx, moving.maxX + dx), threshold),
    nearestSpacing(xCands, moving.minX + dx, threshold),
  );
  const sdx = dx + (cx ?? 0);
  const minX = moving.minX + sdx;
  const maxX = moving.maxX + sdx;

  const yCands = spacingCandidates(index.spacingY, minX, maxX, h);
  const cy = pick(cy0, nearestSpacing(yCands, moving.minY + dy, threshold));
  const sdy = dy + (cy ?? 0);
  const minY = moving.minY + sdy;
  const maxY = moving.maxY + sdy;

  const guides = [
    ...(cx === null ? [] : guidesFor('x', index.xs, lines(minX, maxX), minY, maxY)),
    ...(cy === null ? [] : guidesFor('y', index.ys, lines(minY, maxY), minX, maxX)),
  ];
  // The x row was found before y's spacing snap; find it again where the box ended up.
  const spacing = [
    ...(cx === null ? [] : spacingGuidesAt('x', spacingCandidates(index.spacingX, minY, maxY, w), minX, minY, maxY)),
    ...(cy === null ? [] : spacingGuidesAt('y', yCands, minY, minX, maxX)),
  ];
  return { dx: sdx, dy: sdy, guides, spacing };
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
