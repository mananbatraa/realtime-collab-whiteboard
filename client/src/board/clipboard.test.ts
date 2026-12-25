import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { Board } from './board';
import {
  CLIPBOARD_KIND,
  MAX_PASTE_SHAPES,
  parseClipboard,
  placeShapes,
  serializeShapes,
  translateShape,
  validateShape,
} from './clipboard';
import { shapeBounds, unionBounds } from './geometry';
import type { NewShape, Shape } from './types';

const style = { stroke: '#1e1e1e', fill: 'transparent', strokeWidth: 2 };
const all: NewShape[] = [
  { type: 'rect', x: 10, y: 10, w: 40, h: 20, ...style },
  { type: 'ellipse', x: 60, y: 10, w: 30, h: 30, ...style, fill: '#a5d8ff' },
  { type: 'line', x1: 0, y1: 0, x2: 50, y2: 50, ...style },
  { type: 'arrow', x1: 5, y1: 5, x2: 80, y2: 5, ...style },
  { type: 'freehand', x: 100, y: 100, points: [0, 0, 5, 5, 10, 0], ...style },
  { type: 'text', x: 0, y: 200, text: 'Hello\nworld', fontSize: 20, ...style },
];

const payload = (shapes: unknown[]) => JSON.stringify({ kind: CLIPBOARD_KIND, version: 1, shapes });

describe('serialize / parse', () => {
  it('round-trips every shape type, bottom to top, without ids or z', () => {
    const board = new Board(new Y.Doc());
    board.addShapes(all);
    const text = serializeShapes([...board.getShapes()].reverse());
    const parsed = parseClipboard(text);
    expect(parsed).toEqual(all);
    expect(text).not.toMatch(/"id"|"z"/);
  });

  it('returns null for text that is not whiteboard data', () => {
    expect(parseClipboard('hello')).toBeNull();
    expect(parseClipboard('{ not json')).toBeNull();
    expect(parseClipboard('{"kind":"other","version":1,"shapes":[]}')).toBeNull();
    expect(parseClipboard(`{"kind":"${CLIPBOARD_KIND}","version":2,"shapes":[]}`)).toBeNull();
    expect(parseClipboard(`{"kind":"${CLIPBOARD_KIND}","version":1}`)).toBeNull();
    expect(parseClipboard('null')).toBeNull();
  });

  it('skips invalid shapes inside valid data', () => {
    const parsed = parseClipboard(
      payload([all[0], { type: 'rect', x: 'a', y: 0, w: 1, h: 1, ...style }, { type: 'script' }, null, all[2]]),
    );
    expect(parsed).toEqual([all[0], all[2]]);
  });

  it('caps the number of shapes in one paste', () => {
    const many = Array.from({ length: MAX_PASTE_SHAPES + 50 }, () => all[0]);
    expect(parseClipboard(payload(many))).toHaveLength(MAX_PASTE_SHAPES);
  });
});

describe('validateShape', () => {
  it('drops unknown fields', () => {
    const out = validateShape({ ...all[0], id: 'x', z: 99, onclick: 'alert(1)', __proto__: { evil: 1 } });
    expect(out).toEqual(all[0]);
  });

  it.each([
    ['NaN coordinates', { ...all[0], x: Number.NaN }],
    ['huge coordinates', { ...all[0], x: 1e12 }],
    ['negative size', { ...all[0], w: -5 }],
    ['missing stroke', { ...all[0], stroke: undefined }],
    ['overlong style', { ...all[0], fill: 'x'.repeat(65) }],
    ['zero stroke width', { ...all[0], strokeWidth: 0 }],
    ['odd point count', { ...all[4], points: [0, 0, 1] }],
    ['non-numeric point', { ...all[4], points: [0, 0, '1', 1] }],
    ['empty text', { ...all[5], text: '' }],
    ['text that is not a string', { ...all[5], text: 42 }],
    ['zero font size', { ...all[5], fontSize: 0 }],
    ['an array', [1, 2]],
    ['a string', 'rect'],
  ])('rejects %s', (_name, value) => {
    expect(validateShape(value)).toBeNull();
  });
});

describe('placement', () => {
  const center = (shapes: NewShape[]) => {
    const b = unionBounds(shapes.map((s) => shapeBounds({ ...s, id: '', z: 0 } as Shape)))!;
    return { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 };
  };

  it('translates every shape type', () => {
    expect(translateShape(all[0]!, 5, -5)).toMatchObject({ x: 15, y: 5 });
    expect(translateShape(all[2]!, 5, -5)).toMatchObject({ x1: 5, y1: -5, x2: 55, y2: 45 });
    // Freehand points are relative to the origin, so only the origin moves.
    expect(translateShape(all[4]!, 1, 1)).toMatchObject({ x: 101, y: 101, points: [0, 0, 5, 5, 10, 0] });
  });

  it('centres the pasted group on the pointer', () => {
    const placed = placeShapes(all, { x: 500, y: 400 }, 16);
    const c = center(placed);
    expect(Math.abs(c.x - 500)).toBeLessThanOrEqual(0.5);
    expect(Math.abs(c.y - 400)).toBeLessThanOrEqual(0.5);
    // Relative layout is kept.
    const before = center(all);
    expect(placed[0]!.type === 'rect' && placed[0]!.x - (all[0] as { x: number }).x).toBe(Math.round(500 - before.x));
  });

  it('offsets from the original without a pointer', () => {
    expect(placeShapes([all[0]!], null, 16)[0]).toMatchObject({ x: 26, y: 26 });
    expect(placeShapes([], null, 16)).toEqual([]);
  });
});

describe('text in boxes', () => {
  const note = { type: 'note', x: 0, y: 0, w: 10, h: 10, stroke: '#111', fill: '#ffec99', strokeWidth: 2 };

  it('is kept by copy and paste', () => {
    expect(validateShape({ ...note, text: 'hi' })).toEqual({ ...note, text: 'hi' });
    expect(validateShape({ ...note, type: 'rect', text: 'hi' })).toMatchObject({ type: 'rect', text: 'hi' });
    expect(validateShape({ ...note, text: '' })).toEqual(note);
  });

  it('is rejected when it is not text or too long', () => {
    expect(validateShape({ ...note, text: 7 })).toBeNull();
    expect(validateShape({ ...note, text: 'x'.repeat(2001) })).toBeNull();
  });
});
