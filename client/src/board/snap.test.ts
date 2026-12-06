import { describe, expect, it } from 'vitest';
import { buildSnapIndex, snapMove } from './snap';
import type { BoxShape, LineShape } from './types';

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
    expect(snapMove(index, moving, 20, 20, 5)).toEqual({ dx: 20, dy: 20, guides: [] });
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
    expect(snapMove(buildSnapIndex([], none), moving, 3, 4, 5)).toEqual({ dx: 3, dy: 4, guides: [] });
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
