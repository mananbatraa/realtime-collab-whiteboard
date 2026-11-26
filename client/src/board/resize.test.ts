import { describe, expect, it } from 'vitest';
import { shapeBounds } from './geometry';
import { cursorFor, handleAt, handlesFor, MIN_SIZE, resizeShape } from './resize';
import type { BoxShape, FreehandShape, LineShape, TextShape } from './types';

const style = { stroke: '#111', fill: 'transparent', strokeWidth: 2, z: 1 };
const rect: BoxShape = { id: 'r', type: 'rect', x: 10, y: 20, w: 100, h: 50, ...style };
const line: LineShape = { id: 'l', type: 'line', x1: 0, y1: 0, x2: 100, y2: 0, ...style };
const stroke: FreehandShape = { id: 'f', type: 'freehand', x: 10, y: 10, points: [0, 0, 20, 10, 40, 0], ...style };
const text: TextShape = { id: 't', type: 'text', x: 0, y: 0, text: 'hello', fontSize: 20, ...style };

describe('handlesFor / handleAt', () => {
  it('puts corner handles on the bounds of box-like shapes', () => {
    expect(handlesFor(rect)).toEqual([
      { handle: 'nw', point: { x: 10, y: 20 } },
      { handle: 'ne', point: { x: 110, y: 20 } },
      { handle: 'sw', point: { x: 10, y: 70 } },
      { handle: 'se', point: { x: 110, y: 70 } },
    ]);
    expect(handlesFor(stroke).map((h) => h.handle)).toEqual(['nw', 'ne', 'sw', 'se']);
  });

  it('puts endpoint handles on lines', () => {
    expect(handlesFor(line)).toEqual([
      { handle: 'start', point: { x: 0, y: 0 } },
      { handle: 'end', point: { x: 100, y: 0 } },
    ]);
  });

  it('finds the closest handle within the radius', () => {
    expect(handleAt(rect, { x: 112, y: 72 }, 5)).toBe('se');
    expect(handleAt(rect, { x: 60, y: 45 }, 5)).toBeNull();
    // Two handles in range: the nearer one wins.
    const tiny: BoxShape = { ...rect, w: 4, h: 4 };
    expect(handleAt(tiny, { x: 13, y: 23 }, 10)).toBe('se');
  });

  it('maps handles to resize cursors', () => {
    expect(cursorFor('nw')).toBe('nwse-resize');
    expect(cursorFor('se')).toBe('nwse-resize');
    expect(cursorFor('ne')).toBe('nesw-resize');
    expect(cursorFor('end')).toBe('move');
  });
});

describe('resizeShape: boxes', () => {
  it('drags the south-east corner, keeping the north-west fixed', () => {
    expect(resizeShape(rect, 'se', { x: 210, y: 120 })).toEqual({ x: 10, y: 20, w: 200, h: 100 });
  });

  it('drags the north-west corner, keeping the south-east fixed', () => {
    expect(resizeShape(rect, 'nw', { x: 60, y: 45 })).toEqual({ x: 60, y: 45, w: 50, h: 25 });
  });

  it('flips when dragged past the opposite corner', () => {
    expect(resizeShape(rect, 'se', { x: -40, y: 20 - 30 })).toEqual({ x: -40, y: -10, w: 50, h: 30 });
  });

  it('locks the aspect ratio with keepAspect', () => {
    const r = resizeShape(rect, 'se', { x: 310, y: 80 }, true);
    expect(r).toEqual({ x: 10, y: 20, w: 300, h: 150 });
  });

  it('never shrinks below the minimum size', () => {
    const r = resizeShape(rect, 'se', { x: 10, y: 20 });
    expect(r.w).toBeCloseTo(MIN_SIZE);
    expect(r.h).toBeCloseTo(MIN_SIZE);
  });

  it('ignores endpoint handles on boxes and corner handles on lines', () => {
    expect(resizeShape(rect, 'end', { x: 0, y: 0 })).toEqual({});
    expect(resizeShape(line, 'se', { x: 0, y: 0 })).toEqual({});
  });
});

describe('resizeShape: lines', () => {
  it('moves only the dragged endpoint', () => {
    expect(resizeShape(line, 'end', { x: 50, y: 80 })).toEqual({ x2: 50, y2: 80 });
    expect(resizeShape(line, 'start', { x: -5, y: 7 })).toEqual({ x1: -5, y1: 7 });
  });

  it('snaps to 45 degrees around the fixed endpoint with keepAspect', () => {
    const r = resizeShape(line, 'end', { x: 100, y: 90 }, true);
    expect(r.x2).toBeCloseTo(r.y2 as number);
  });
});

describe('resizeShape: freehand', () => {
  it('scales the stroke points and keeps the anchor corner fixed', () => {
    // Stroke bounds: (10,10)-(50,20). Double the size from the north-west.
    const r = resizeShape(stroke, 'se', { x: 90, y: 30 });
    expect(r.points).toEqual([0, 0, 40, 20, 80, 0]);
    const resized: FreehandShape = { ...stroke, x: r.x as number, y: r.y as number, points: r.points! };
    expect(shapeBounds(resized)).toEqual({ minX: 10, minY: 10, maxX: 90, maxY: 30 });
  });

  it('mirrors the stroke when flipped horizontally', () => {
    const r = resizeShape(stroke, 'se', { x: -30, y: 20 });
    const resized: FreehandShape = { ...stroke, x: r.x as number, y: r.y as number, points: r.points! };
    expect(shapeBounds(resized)).toEqual({ minX: -30, minY: 10, maxX: 10, maxY: 20 });
    // The first point (formerly leftmost) is now on the right edge.
    expect(resized.x + resized.points[0]!).toBe(10);
  });

  it('handles a perfectly flat stroke (zero height)', () => {
    const flat: FreehandShape = { ...stroke, points: [0, 0, 40, 0] };
    const r = resizeShape(flat, 'se', { x: 130, y: 99 });
    expect(r.points).toEqual([0, 0, 120, 0]);
    expect(r.points!.every(Number.isFinite)).toBe(true);
  });
});

describe('resizeShape: text', () => {
  it('scales the font size uniformly from the anchor corner', () => {
    // 'hello' at 20px is 60 x 25.
    const r = resizeShape(text, 'se', { x: 120, y: 50 });
    expect(r).toEqual({ fontSize: 40, x: 0, y: 0 });
  });

  it('grows up and left from the north-west handle', () => {
    const r = resizeShape(text, 'nw', { x: -60, y: -25 });
    expect(r.fontSize).toBe(40);
    expect(r.x).toBeCloseTo(-60);
    expect(r.y).toBeCloseTo(-25);
  });

  it('clamps the font size', () => {
    expect(resizeShape(text, 'se', { x: 1, y: 1 }).fontSize).toBe(6);
    expect(resizeShape(text, 'se', { x: 99999, y: 99999 }).fontSize).toBe(400);
  });
});
