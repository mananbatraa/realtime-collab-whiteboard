import { describe, expect, it } from 'vitest';
import { buildSnapIndex, guidesAt, resizeGuides, snapMove, snapPoint, snapResize } from './snap';
import { resizeGroup, resizeShape } from './resize';
import { localBounds } from './geometry';
import type { BoxShape, LineShape, TextShape } from './types';

const style = { stroke: '#111', fill: 'transparent', strokeWidth: 2, z: 1 };
const box = (id: string, x: number, y: number, w: number, h: number, rotation?: number): BoxShape => ({
  id,
  type: 'rect',
  x,
  y,
  w,
  h,
  ...style,
  ...(rotation === undefined ? {} : { rotation }),
});

// The shape being dragged: 50x50 at (0, 0).
const moving = { minX: 0, minY: 0, maxX: 50, maxY: 50 };
const none = new Set<string>();

describe('buildSnapIndex', () => {
  it('collects left/centre/right and top/middle/bottom lines, sorted, without the moving shapes', () => {
    const index = buildSnapIndex(
      [box('a', 100, 10, 40, 20), box('m', 0, 0, 50, 50), box('b', 0, 200, 10, 10)],
      new Set(['m']),
    );
    expect(index.xs.map((a) => a.value)).toEqual([0, 5, 10, 100, 120, 140]);
    expect(index.ys.map((a) => a.value)).toEqual([10, 20, 30, 200, 205, 210]);
    // Each vertical line spans its shape's height.
    expect(index.xs[3]).toEqual({ value: 100, lo: 10, hi: 30 });
  });

  it('uses the turned bounds of rotated shapes', () => {
    const index = buildSnapIndex([box('r', 0, 0, 100, 100, Math.PI / 4)], none);
    const half = 50 * Math.SQRT2;
    expect(index.xs[0]!.value).toBeCloseTo(50 - half);
    expect(index.xs[2]!.value).toBeCloseTo(50 + half);
  });

  it('skips shapes outside the view', () => {
    const view = { minX: 0, minY: 0, maxX: 500, maxY: 500 };
    const index = buildSnapIndex([box('in', 400, 400, 200, 200), box('out', 900, 0, 10, 10)], none, view);
    expect(index.xs.map((a) => a.value)).toEqual([400, 500, 600]);
  });

  it('skips shapes with non-finite coordinates', () => {
    expect(buildSnapIndex([box('bad', Number.NaN, 0, 10, 10)], none).xs).toEqual([]);
  });
});

describe('snapMove', () => {
  const target = box('t', 200, 300, 100, 60);
  const index = buildSnapIndex([target], none);

  it('leaves a move alone when nothing is in range', () => {
    expect(snapMove(index, moving, 20, 20, 5)).toEqual({ dx: 20, dy: 20, guides: [], spacing: [] });
  });

  it('pulls the left edge onto a left edge and reports a guide spanning both shapes', () => {
    const r = snapMove(index, moving, 197, 0, 5);
    expect(r.dx).toBe(200);
    expect(r.dy).toBe(0);
    // Its right edge (250) now also sits on the target's centre line.
    expect(r.guides).toEqual([
      { axis: 'x', at: 200, from: 0, to: 360 },
      { axis: 'x', at: 250, from: 0, to: 360 },
    ]);
  });

  it('pulls the right edge onto a left edge (shapes side by side)', () => {
    // Right edge at 148 + 50 = 198, two units from the target's left edge.
    expect(snapMove(index, moving, 148, 0, 5).dx).toBe(150);
  });

  it('aligns centres', () => {
    // Centre x 25 + 223 = 248; target centre 250. Centre y 25 + 306 = 331; target middle 330.
    const r = snapMove(index, moving, 223, 306, 5);
    expect(r.dx).toBe(225);
    expect(r.dy).toBe(305);
    expect(r.guides).toEqual([
      { axis: 'x', at: 250, from: 300, to: 360 },
      { axis: 'y', at: 330, from: 200, to: 300 },
    ]);
  });

  it('snaps each axis on its own', () => {
    const r = snapMove(index, moving, 199, 100, 5);
    expect(r).toMatchObject({ dx: 200, dy: 100 });
    expect(r.guides.every((g) => g.axis === 'x')).toBe(true);
  });

  it('picks the closest line when several are in range', () => {
    const two = buildSnapIndex([box('a', 100, 0, 10, 10), box('b', 103, 100, 10, 10)], none);
    expect(snapMove(two, moving, 102, 500, 5).dx).toBe(103);
    expect(snapMove(two, moving, 101, 500, 5).dx).toBe(100);
  });

  it('respects the threshold exactly', () => {
    expect(snapMove(index, moving, 195, 0, 5).dx).toBe(200);
    expect(snapMove(index, moving, 194.9, 0, 5).dx).toBe(194.9);
  });

  it('draws one guide per line through every shape that shares it', () => {
    const column = buildSnapIndex([box('a', 100, 0, 20, 20), box('b', 100, 400, 60, 20)], none);
    const r = snapMove(column, moving, 101, 200, 5);
    expect(r.dx).toBe(100);
    expect(r.guides).toEqual([{ axis: 'x', at: 100, from: 0, to: 420 }]);
  });

  it('shows every line that lines up once snapped, not only the one that pulled', () => {
    // Same width as the moving box: left, centre and right all line up.
    const same = buildSnapIndex([box('s', 100, 200, 50, 10)], none);
    const r = snapMove(same, moving, 102, 0, 5);
    expect(r.guides.map((g) => g.at)).toEqual([100, 125, 150]);
  });

  it('snaps to line endpoints by their bounds', () => {
    const line: LineShape = { id: 'l', type: 'line', x1: 400, y1: 0, x2: 400, y2: 100, ...style };
    const r = snapMove(buildSnapIndex([line], none), moving, 397, 600, 5);
    expect(r.dx).toBe(400);
  });

  it('does nothing on an empty board', () => {
    expect(snapMove(buildSnapIndex([], none), moving, 3, 4, 5)).toEqual({ dx: 3, dy: 4, guides: [], spacing: [] });
  });

  it('stays fast on a large board', () => {
    const shapes = Array.from({ length: 20_000 }, (_, i) =>
      box(`s${i}`, (i % 200) * 37, Math.floor(i / 200) * 41, 20, 20),
    );
    const big = buildSnapIndex(shapes, none);
    const t0 = performance.now();
    for (let i = 0; i < 10_000; i++) snapMove(big, moving, i * 0.7, i * 0.3, 5);
    // 10k pointer moves; a linear scan would be 600M comparisons.
    expect(performance.now() - t0).toBeLessThan(500);
  });
});

describe('snapMove equal spacing', () => {
  // A row: a at 100..140 and b at 200..240, both 0..50 tall, so the gap is 60.
  const a = box('a', 100, 0, 40, 50);
  const b = box('b', 200, 0, 40, 50);
  const row = buildSnapIndex([a, b], none);

  it('continues the spacing one gap past the last shape, with guides for both gaps', () => {
    // Left edge at 297; one gap past b is 240 + 60 = 300. No edge or centre is near 297.
    const r = snapMove(row, moving, 297, 0, 5);
    expect(r.dx).toBe(300);
    expect(r.spacing).toEqual([
      {
        axis: 'x',
        gaps: [
          { from: 140, to: 200, at: 25 },
          { from: 240, to: 300, at: 25 },
        ],
      },
    ]);
  });

  it('continues the spacing one gap before the first shape', () => {
    // Right edge must end at 100 - 60 = 40, so the left edge at -10.
    const r = snapMove(row, moving, -12, 0, 5);
    expect(r.dx).toBe(-10);
    expect(r.spacing[0]!.gaps.map((g) => [g.from, g.to])).toEqual([
      [40, 100],
      [140, 200],
    ]);
  });

  it('centres the selection in the gap between two shapes', () => {
    const wide = buildSnapIndex([box('l', 0, 0, 40, 50), box('r', 200, 0, 40, 50)], none);
    // The gap 40..200 is 160; a 50-wide box centred in it starts at 95.
    const r = snapMove(wide, moving, 93, 0, 5);
    expect(r.dx).toBe(95);
    expect(r.spacing[0]!.gaps.map((g) => [g.from, g.to])).toEqual([
      [40, 95],
      [145, 200],
    ]);
  });

  it('draws each gap where the shapes on either side overlap', () => {
    // The box spans y 12..62: its gap to b is drawn mid-way through 12..50.
    const r = snapMove(row, moving, 297, 12, 5);
    expect(r.dy).toBe(12);
    expect(r.spacing[0]!.gaps).toEqual([
      { from: 140, to: 200, at: 25 },
      { from: 240, to: 300, at: 31 },
    ]);
  });

  it('only uses shapes in the same row', () => {
    const r = snapMove(row, moving, 297, 200, 5);
    expect(r.dx).toBe(297);
    expect(r.spacing).toEqual([]);
  });

  it('is not offered when another shape sits in the way', () => {
    // c at 260..270 is between b and the spot 300 would take. Its own pair
    // (b, c) has a gap of 20, so its next spot is 290: out of reach of 297.
    const blocked = buildSnapIndex([a, b, box('c', 260, 0, 10, 50)], none);
    const r = snapMove(blocked, moving, 297, 0, 5);
    expect(r.dx).toBe(297);
    expect(r.spacing).toEqual([]);
  });

  it('ignores a gap that another shape reaches into', () => {
    // A tall shape spanning 120..210 covers the gap between a and b.
    const covered = buildSnapIndex([a, b, box('c', 120, -20, 90, 200)], none);
    expect(snapMove(covered, moving, 297, 0, 5).spacing).toEqual([]);
  });

  it('works along y for a column of shapes', () => {
    const column = buildSnapIndex([box('a', 0, 100, 50, 40), box('b', 0, 200, 50, 40)], none);
    const r = snapMove(column, moving, 0, 297, 5);
    expect(r.dy).toBe(300);
    expect(r.spacing).toEqual([
      {
        axis: 'y',
        gaps: [
          { from: 140, to: 200, at: 25 },
          { from: 240, to: 300, at: 25 },
        ],
      },
    ]);
  });

  it('lets a closer edge alignment win, and shows both when they agree', () => {
    // Another shape far below whose left edge is at 298: one unit away beats three.
    const closer = buildSnapIndex([a, b, box('d', 298, 500, 10, 10)], none);
    const r = snapMove(closer, moving, 297, 0, 5);
    expect(r.dx).toBe(298);
    expect(r.spacing).toEqual([]);

    const agree = buildSnapIndex([a, b, box('d', 300, 500, 10, 10)], none);
    const both = snapMove(agree, moving, 297, 0, 5);
    expect(both.dx).toBe(300);
    expect(both.guides.some((g) => g.axis === 'x' && g.at === 300)).toBe(true);
    expect(both.spacing).toHaveLength(1);
  });

  it('gives the same answers when the cached row changes during a drag', () => {
    const index = buildSnapIndex([a, b], none);
    expect(snapMove(index, moving, 297, 200, 5).dx).toBe(297);
    expect(snapMove(index, moving, 297, 0, 5).dx).toBe(300);
    expect(snapMove(index, moving, 297, 200, 5).dx).toBe(297);
    expect(snapMove(index, moving, 297, 5, 5).dx).toBe(300);
  });

  it('matches a regular grid in every row and column', () => {
    // 5x5 grid of 20x20 shapes every 40 units, so every gap is 20.
    const grid = buildSnapIndex(
      Array.from({ length: 25 }, (_, i) => box(`g${i}`, (i % 5) * 40, Math.floor(i / 5) * 40, 20, 20)),
      none,
    );
    const small = { minX: 0, minY: 0, maxX: 20, maxY: 20 };
    // The last column is 160..180, so one gap past it starts at 200; row 3 is at y 80.
    const r = snapMove(grid, small, 198, 80, 3);
    expect(r.dx).toBe(200);
    expect(r.spacing[0]!.axis).toBe('x');
  });
});

describe('snapPoint', () => {
  const index = buildSnapIndex([box('a', 100, 100, 50, 50)], none);

  it('pulls each axis onto the nearest line within reach', () => {
    expect(snapPoint(index, { x: 97, y: 153 }, 6)).toEqual({ x: 100, y: 150 });
    expect(snapPoint(index, { x: 127, y: 300 }, 6)).toEqual({ x: 125, y: 300 });
  });

  it('leaves the point alone when nothing is near', () => {
    expect(snapPoint(index, { x: 300, y: 300 }, 6)).toEqual({ x: 300, y: 300 });
    expect(snapPoint(buildSnapIndex([], none), { x: 1, y: 2 }, 6)).toEqual({ x: 1, y: 2 });
  });
});

describe('snapResize', () => {
  // A neighbour whose left edge is x = 200 and top y = 100 (bottom 160).
  const index = buildSnapIndex([box('n', 200, 100, 80, 60)], none);
  const own = { minX: 0, minY: 0, maxX: 100, maxY: 50 };

  it('snaps the dragged corner per axis on a free resize', () => {
    expect(snapResize(index, own, 'se', { x: 196, y: 103 }, 6)).toEqual({ x: 200, y: 100 });
    // Only x is in reach.
    expect(snapResize(index, own, 'se', { x: 204, y: 80 }, 6)).toEqual({ x: 200, y: 80 });
  });

  it('snaps the west/north edges when dragging those handles', () => {
    const right = { minX: 300, minY: 200, maxX: 400, maxY: 260 };
    // nw corner pulled onto the neighbour's right edge (280) and bottom (160).
    expect(snapResize(index, right, 'nw', { x: 277, y: 158 }, 6)).toEqual({ x: 280, y: 160 });
  });

  it('keeps the aspect ratio on a uniform resize and lets the closer edge win', () => {
    // 100x50 box: pointer gives scale 1.96 (corner 196, 98). x is 4 off, y is 2 off: y wins.
    const p = snapResize(index, own, 'se', { x: 196, y: 98 }, 6, true);
    expect(p.x).toBeCloseTo(200);
    expect(p.y).toBeCloseTo(100);
    // Only a vertical line in reach (x = 203, 1 off): x wins and y follows the 2:1 ratio.
    const lone = buildSnapIndex([box('n', 203, 500, 10, 10)], none);
    const q = snapResize(lone, own, 'se', { x: 204, y: 102 }, 6, true);
    expect(q.x).toBeCloseTo(203);
    expect(q.y).toBeCloseTo(101.5);
  });

  it('feeds resizeShape a pointer that lands the edge exactly, with Shift', () => {
    const shape = box('m', 0, 0, 100, 50);
    const pointer = snapResize(index, localBounds(shape), 'se', { x: 150, y: 101 }, 6, true);
    // The larger scale is the y one (101/50): the bottom edge snaps to 100.
    expect(resizeShape(shape, 'se', pointer, true)).toMatchObject({ x: 0, y: 0, w: 200, h: 100 });
  });

  it('lands a text box edge on a neighbour although text scales through its font size', () => {
    const text: TextShape = { id: 't', type: 'text', x: 0, y: 0, text: 'hello', fontSize: 20, ...style };
    const b = localBounds(text); // 60 x 25
    const pointer = snapResize(index, b, 'se', { x: 197, y: 82 }, 6, true, true);
    const after = localBounds({ ...text, ...resizeShape(text, 'se', pointer) } as TextShape);
    expect(after.maxX).toBeCloseTo(200);
    expect(after.minX).toBe(0);
  });

  it('returns the pointer untouched when nothing is in reach', () => {
    expect(snapResize(index, own, 'se', { x: 150, y: 70 }, 6)).toEqual({ x: 150, y: 70 });
    expect(snapResize(index, own, 'se', { x: 150, y: 70 }, 6, true)).toEqual({ x: 150, y: 70 });
  });

  it('ignores the axis of a zero-width box on a uniform resize', () => {
    const flat = { minX: 0, minY: 0, maxX: 0, maxY: 50 };
    const p = snapResize(index, flat, 'se', { x: 0, y: 97 }, 6, true);
    expect(p.x).toBe(0);
    expect(p.y).toBeCloseTo(100);
  });

  it('snaps a group resize so its edge lands on the neighbour', () => {
    const shapes = [box('a', 0, 0, 40, 40), box('b', 60, 0, 40, 40)];
    const bounds = { minX: 0, minY: 0, maxX: 100, maxY: 40 };
    const pointer = snapResize(index, bounds, 'se', { x: 203, y: 60 }, 6);
    const patches = resizeGroup(shapes, 'se', pointer);
    const b = patches.get('b')!;
    expect((b.x as number) + (b.w as number)).toBeCloseTo(200);
  });
});

describe('resizeGuides', () => {
  const index = buildSnapIndex([box('n', 200, 100, 80, 60)], none);

  it('reports moved edges that sit on a line, spanning both shapes', () => {
    const guides = resizeGuides(
      index,
      { minX: 0, minY: 0, maxX: 100, maxY: 50 },
      { minX: 0, minY: 0, maxX: 200, maxY: 100 },
      'se',
    );
    expect(guides).toEqual([
      { axis: 'x', at: 200, from: 0, to: 160 },
      { axis: 'y', at: 100, from: 0, to: 280 },
    ]);
  });

  it('never reports the anchored edges', () => {
    // The anchored left edge (200) lines up with the neighbour, but it didn't move.
    const before = { minX: 200, minY: 300, maxX: 250, maxY: 350 };
    const after = { minX: 200, minY: 300, maxX: 263, maxY: 370 };
    expect(resizeGuides(index, before, after, 'se')).toEqual([]);
  });

  it('follows the moving edge across a flip', () => {
    // Dragging the se corner left past the anchor: the moved edge is now minX.
    const before = { minX: 300, minY: 0, maxX: 400, maxY: 50 };
    const after = { minX: 280, minY: 0, maxX: 300, maxY: 50 };
    expect(resizeGuides(index, before, after, 'se')).toEqual([{ axis: 'x', at: 280, from: 0, to: 160 }]);
  });
});

describe('guidesAt', () => {
  it('draws a guide for a line endpoint that sits on a line', () => {
    const index = buildSnapIndex([box('n', 200, 100, 80, 60)], none);
    expect(guidesAt(index, { minX: 0, minY: 0, maxX: 240, maxY: 130 }, [240], [130])).toEqual([
      { axis: 'x', at: 240, from: 0, to: 160 },
      { axis: 'y', at: 130, from: 0, to: 280 },
    ]);
  });
});
