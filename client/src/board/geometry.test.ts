import { describe, expect, it } from 'vitest';
import {
  arrowHead,
  boundsIntersect,
  distanceToSegment,
  freehandPath,
  hitTest,
  normalizeRect,
  shapeAt,
  shapeBounds,
  shapesInMarquee,
  simplifyPoints,
  textSize,
  unionBounds,
} from './geometry';
import type { BoxShape, FreehandShape, LineShape, Shape, TextShape } from './types';

const style = { stroke: '#000', fill: 'transparent', strokeWidth: 2 };
const rect = (over: Partial<BoxShape> = {}): BoxShape => ({
  id: 'r',
  z: 1,
  type: 'rect',
  x: 0,
  y: 0,
  w: 100,
  h: 50,
  ...style,
  ...over,
});
const line = (over: Partial<LineShape> = {}): LineShape => ({
  id: 'l',
  z: 1,
  type: 'line',
  x1: 0,
  y1: 0,
  x2: 100,
  y2: 0,
  ...style,
  ...over,
});
const stroke = (over: Partial<FreehandShape> = {}): FreehandShape => ({
  id: 'f',
  z: 1,
  type: 'freehand',
  x: 10,
  y: 10,
  points: [0, 0, 10, 0, 20, 10],
  ...style,
  ...over,
});
const text = (over: Partial<TextShape> = {}): TextShape => ({
  id: 't',
  z: 1,
  type: 'text',
  x: 0,
  y: 0,
  text: 'hello',
  fontSize: 20,
  ...style,
  ...over,
});

describe('normalizeRect', () => {
  it('handles drags in every direction', () => {
    expect(normalizeRect({ x: 10, y: 10 }, { x: 0, y: 30 })).toEqual({ x: 0, y: 10, w: 10, h: 20 });
    expect(normalizeRect({ x: 5, y: 5 }, { x: 5, y: 5 })).toEqual({ x: 5, y: 5, w: 0, h: 0 });
  });
});

describe('shapeBounds', () => {
  it('covers boxes, lines, strokes and text', () => {
    expect(shapeBounds(rect())).toEqual({ minX: 0, minY: 0, maxX: 100, maxY: 50 });
    expect(shapeBounds(line({ x1: 50, y1: 40, x2: 10, y2: 5 }))).toEqual({ minX: 10, minY: 5, maxX: 50, maxY: 40 });
    expect(shapeBounds(stroke())).toEqual({ minX: 10, minY: 10, maxX: 30, maxY: 20 });
    const t = shapeBounds(text());
    expect(t.minX).toBe(0);
    expect(t.maxX).toBeCloseTo(textSize('hello', 20).w);
  });

  it('measures multi-line text by its longest line', () => {
    const size = textSize('a\nlonger line\nb', 10);
    expect(size.w).toBeCloseTo(11 * 6);
    expect(size.h).toBeCloseTo(3 * 12.5);
  });
});

describe('unionBounds / boundsIntersect', () => {
  it('unions and intersects', () => {
    expect(unionBounds([])).toBeNull();
    expect(
      unionBounds([
        { minX: 0, minY: 0, maxX: 1, maxY: 1 },
        { minX: -5, minY: 2, maxX: 0, maxY: 9 },
      ]),
    ).toEqual({ minX: -5, minY: 0, maxX: 1, maxY: 9 });
    expect(boundsIntersect({ minX: 0, minY: 0, maxX: 10, maxY: 10 }, { minX: 10, minY: 10, maxX: 20, maxY: 20 })).toBe(
      true,
    );
    expect(boundsIntersect({ minX: 0, minY: 0, maxX: 10, maxY: 10 }, { minX: 11, minY: 0, maxX: 20, maxY: 10 })).toBe(
      false,
    );
  });
});

describe('distanceToSegment', () => {
  it('projects onto the segment and clamps to its ends', () => {
    expect(distanceToSegment({ x: 50, y: 10 }, { x: 0, y: 0 }, { x: 100, y: 0 })).toBe(10);
    expect(distanceToSegment({ x: -30, y: 40 }, { x: 0, y: 0 }, { x: 100, y: 0 })).toBe(50);
    expect(distanceToSegment({ x: 3, y: 4 }, { x: 0, y: 0 }, { x: 0, y: 0 })).toBe(5);
  });
});

describe('hitTest', () => {
  it('hits only the outline of an unfilled rectangle', () => {
    expect(hitTest(rect(), { x: 0, y: 25 })).toBe(true);
    expect(hitTest(rect(), { x: 50, y: 25 })).toBe(false);
    expect(hitTest(rect(), { x: 200, y: 25 })).toBe(false);
  });

  it('hits anywhere inside a filled rectangle', () => {
    expect(hitTest(rect({ fill: '#f00' }), { x: 50, y: 25 })).toBe(true);
  });

  it('tests ellipses by their outline or area', () => {
    const e: Shape = { ...rect(), type: 'ellipse', w: 100, h: 100 };
    expect(hitTest(e, { x: 50, y: 0 })).toBe(true); // top of the outline
    expect(hitTest(e, { x: 50, y: 50 })).toBe(false); // hollow centre
    expect(hitTest({ ...e, fill: '#0f0' }, { x: 50, y: 50 })).toBe(true);
    expect(hitTest(e, { x: 2, y: 2 })).toBe(false); // bounding box corner, outside the ellipse
  });

  it('tests lines and arrows by distance', () => {
    expect(hitTest(line(), { x: 50, y: 4 })).toBe(true);
    expect(hitTest(line(), { x: 50, y: 20 })).toBe(false);
    expect(hitTest({ ...line(), type: 'arrow' }, { x: 99, y: 0 })).toBe(true);
  });

  it('tests freehand strokes against each segment, including single dots', () => {
    expect(hitTest(stroke(), { x: 25, y: 15 })).toBe(true);
    expect(hitTest(stroke(), { x: 10, y: 40 })).toBe(false);
    expect(hitTest(stroke({ points: [0, 0] }), { x: 11, y: 11 })).toBe(true);
  });

  it('tests text by its box', () => {
    expect(hitTest(text(), { x: 5, y: 5 })).toBe(true);
    expect(hitTest(text(), { x: 500, y: 5 })).toBe(false);
  });
});

describe('shapeAt / shapesInMarquee', () => {
  const bottom = rect({ id: 'bottom', fill: '#eee' });
  const top = rect({ id: 'top', fill: '#ccc', x: 50 });
  it('returns the topmost hit', () => {
    expect(shapeAt([bottom, top], { x: 60, y: 10 })?.id).toBe('top');
    expect(shapeAt([bottom, top], { x: 10, y: 10 })?.id).toBe('bottom');
    expect(shapeAt([bottom, top], { x: 500, y: 500 })).toBeNull();
  });

  it('selects shapes intersecting the marquee', () => {
    const far = rect({ id: 'far', x: 1000, y: 1000 });
    expect(shapesInMarquee([bottom, top, far], { x: 120, y: 60 }, { x: -10, y: -10 }).map((s) => s.id)).toEqual([
      'bottom',
      'top',
    ]);
  });
});

describe('simplifyPoints', () => {
  it('drops collinear points but keeps the ends and corners', () => {
    const pts = [0, 0, 1, 0, 2, 0, 3, 0, 4, 0, 4, 1, 4, 2, 4, 3];
    expect(simplifyPoints(pts, 0.1)).toEqual([0, 0, 4, 0, 4, 3]);
  });

  it('leaves tiny strokes alone and does not mutate the input', () => {
    const pts = [1, 1, 2, 2];
    const out = simplifyPoints(pts);
    expect(out).toEqual(pts);
    expect(out).not.toBe(pts);
  });

  it('keeps detail larger than epsilon', () => {
    const zigzag = [0, 0, 5, 5, 10, 0, 15, 5, 20, 0];
    expect(simplifyPoints(zigzag, 1)).toEqual(zigzag);
  });
});

describe('freehandPath', () => {
  it('builds an SVG path for 0, 1, 2 and many points', () => {
    expect(freehandPath([])).toBe('');
    expect(freehandPath([1, 2])).toBe('M 1 2 l 0.01 0');
    expect(freehandPath([0, 0, 10, 10])).toBe('M 0 0 L 10 10');
    const d = freehandPath([0, 0, 10, 0, 20, 10, 30, 10]);
    expect(d.startsWith('M 0 0')).toBe(true);
    expect(d).toContain('Q 10 0 15 5');
    expect(d.endsWith('L 30 10')).toBe(true);
  });
});

describe('arrowHead', () => {
  it('places the tip at the end point, with symmetric barbs', () => {
    const [left, tip, right] = arrowHead(0, 0, 100, 0, 10);
    expect(tip).toEqual({ x: 100, y: 0 });
    expect(left!.x).toBeLessThan(100);
    expect(left!.y).toBeCloseTo(-right!.y);
  });
});
