import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { Board } from './board';
import { parseClipboard, placeShapes, serializeShapes } from './clipboard';
import { anchorPoint, bindingAt, readBinding, resolveArrow } from './connect';
import { hitTest } from './geometry';
import type { Binding, BoxShape, LineShape, NewShape, Shape } from './types';

const style = { stroke: '#000', fill: 'transparent', strokeWidth: 2 };
const box = (id: string, x: number, y: number, extra: Partial<BoxShape> = {}): BoxShape => ({
  id,
  z: 1,
  type: 'rect',
  x,
  y,
  w: 100,
  h: 100,
  ...style,
  ...extra,
});
const newBox = (x: number, y: number, extra: Partial<BoxShape> = {}): NewShape => {
  const { id: _id, z: _z, ...rest } = box('', x, y, extra);
  return rest;
};
const mid = (id: string): Binding => ({ id, u: 0.5, v: 0.5 });
const arrow = (extra: Partial<LineShape> = {}): LineShape => ({
  id: 'arrow',
  z: 9,
  type: 'arrow',
  x1: 0,
  y1: 0,
  x2: 1,
  y2: 1,
  ...style,
  ...extra,
});
const among =
  (...shapes: Shape[]) =>
  (id: string) =>
    shapes.find((s) => s.id === id);
const ends = (s: Shape | null) => {
  const { x1, y1, x2, y2 } = s as LineShape;
  return [x1, y1, x2, y2].map((v) => Math.round(v * 1000) / 1000);
};

describe('resolveArrow', () => {
  it('runs between the outlines of the two boxes, with a small gap', () => {
    const lookup = among(box('a', 0, 0), box('b', 300, 0));
    expect(ends(resolveArrow(arrow({ start: mid('a'), end: mid('b') }), lookup))).toEqual([105, 50, 295, 50]);
  });

  it('keeps a free end where it was put', () => {
    const lookup = among(box('a', 0, 0));
    expect(ends(resolveArrow(arrow({ start: mid('a'), x2: 50, y2: 300 }), lookup))).toEqual([50, 105, 50, 300]);
  });

  it('stops at the curve of an ellipse and at the edge of a rotated box', () => {
    const round = among(box('a', 0, 0, { type: 'ellipse' }));
    const [x, y] = ends(resolveArrow(arrow({ start: mid('a'), x2: 350, y2: 350 }), round));
    expect(Math.hypot(x! - 50, y! - 50)).toBeCloseTo(55, 2);
    const turned = among(box('a', 0, 0, { rotation: Math.PI / 4 }));
    // A corner of the turned square points at the arrow.
    expect(ends(resolveArrow(arrow({ start: mid('a'), x2: 400, y2: 50 }), turned))[0]).toBeCloseTo(
      50 + 50 * Math.SQRT2 + 5,
      2,
    );
  });

  it('never points backwards when the boxes touch or overlap', () => {
    for (const x of [0, 5, 60, 99, 100, 100.5, 104, 110, 150]) {
      const [x1, y1, x2, y2] = ends(
        resolveArrow(arrow({ start: mid('a'), end: mid('b') }), among(box('a', 0, 0), box('b', x, 0))),
      );
      expect([x1, y1, x2, y2].every(Number.isFinite)).toBe(true);
      expect(x2! - x1!).toBeGreaterThanOrEqual(0);
    }
  });

  it('survives boxes without a size', () => {
    for (const type of ['rect', 'ellipse'] as const) {
      const lookup = among(box('a', 10, 10, { type, w: 0, h: 0 }));
      const out = ends(resolveArrow(arrow({ start: mid('a'), x2: 110, y2: 10 }), lookup));
      expect(out).toEqual([15, 10, 110, 10]);
    }
  });

  it('uses the stored coordinates when the box is gone or is not a box', () => {
    const a = arrow({ start: mid('a') });
    expect(resolveArrow(a, () => null)).toBe(a);
    expect(resolveArrow(a, () => arrow({ id: 'a' }))).toBe(a);
  });

  it('puts attached ends outside the box, for random boxes', () => {
    let seed = 7;
    const rnd = (n: number) => ((seed = (seed * 16807) % 2147483647) / 2147483647) * n;
    for (let i = 0; i < 300; i++) {
      const b = box('a', rnd(100), rnd(100), {
        type: i % 2 ? 'ellipse' : 'rect',
        w: 20 + rnd(200),
        h: 20 + rnd(200),
        rotation: rnd(6) - 3,
      });
      const binding = bindingAt([b], anchorPoint(b, { id: 'a', u: 0.2 + rnd(0.6), v: 0.2 + rnd(0.6) }))!;
      const [x1, y1] = ends(resolveArrow(arrow({ start: binding, x2: 2000, y2: rnd(2000) }), among(b)));
      expect(hitTest({ ...b, fill: '#fff', strokeWidth: 0 }, { x: x1!, y: y1! }, 0)).toBe(false);
      // Going back along the arrow by the gap (4, plus half the stroke) lands on the outline.
      const aim = anchorPoint(b, binding);
      const back = 5.01 / Math.hypot(aim.x - x1!, aim.y - y1!);
      const edge = { x: x1! + (aim.x - x1!) * back, y: y1! + (aim.y - y1!) * back };
      expect(hitTest({ ...b, fill: '#fff', strokeWidth: 0 }, edge, 0)).toBe(true);
    }
  });
});

describe('bindingAt', () => {
  it('snaps to the middle, and otherwise keeps the spot', () => {
    expect(bindingAt([box('a', 0, 0)], { x: 58, y: 44 })).toEqual(mid('a'));
    expect(bindingAt([box('a', 0, 0)], { x: 90, y: 20 })).toEqual({ id: 'a', u: 0.9, v: 0.2 });
  });

  it('reaches a little past the outline and no further', () => {
    expect(bindingAt([box('a', 0, 0)], { x: 106, y: 20 }, 8)).toEqual({ id: 'a', u: 1, v: 0.2 });
    expect(bindingAt([box('a', 0, 0)], { x: 112, y: 20 }, 8)).toBeNull();
  });

  it('picks a box inside a big frame, but nothing hidden behind a filled box', () => {
    const inner = box('inner', 100, 100);
    const frame = box('frame', 0, 0, { w: 400, h: 400 });
    expect(bindingAt([inner, frame], { x: 150, y: 150 })?.id).toBe('inner');
    expect(bindingAt([frame, inner], { x: 150, y: 150 })?.id).toBe('inner');
    expect(bindingAt([inner, { ...frame, fill: '#fff' }], { x: 150, y: 150 })?.id).toBe('frame');
  });

  it('finds the same spot again on a rotated box', () => {
    const b = box('a', 0, 0, { rotation: 1 });
    const want = { id: 'a', u: 0.8, v: 0.1 };
    const got = bindingAt([b], anchorPoint(b, want))!;
    expect(got.u).toBeCloseTo(0.8);
    expect(got.v).toBeCloseTo(0.1);
  });

  it('ignores shapes that are not boxes', () => {
    expect(bindingAt([arrow({ x2: 100, y2: 100 })], { x: 50, y: 50 }, 8)).toBeNull();
  });
});

describe('readBinding', () => {
  it('rejects malformed values and clamps the spot', () => {
    for (const bad of [null, 'a', 3, [], {}, { id: 'a' }, { id: '', u: 0, v: 0 }, { id: 'a', u: NaN, v: 0 }]) {
      expect(readBinding(bad)).toBeNull();
    }
    expect(readBinding({ id: 'x'.repeat(200), u: 0, v: 0 })).toBeNull();
    expect(readBinding({ id: 'a', u: -5, v: 9, extra: 1 })).toEqual({ id: 'a', u: 0, v: 1 });
  });
});

describe('attached arrows on a board', () => {
  function setup() {
    const board = new Board(new Y.Doc());
    const a = board.addShape(newBox(0, 0));
    const b = board.addShape(newBox(300, 0));
    const { id: _id, z: _z, ...rest } = arrow({ start: mid(a), end: mid(b), x1: 7, x2: 8 });
    const id = board.addShape(rest);
    board.checkpoint();
    const at = () => ends(board.getShapes().find((s) => s.id === id)!);
    return { board, a, b, id, at };
  }
  /** Two boards that exchange updates only when told to. */
  function pair() {
    const s = setup();
    const doc = new Y.Doc();
    const peer = new Board(doc);
    const sync = () => {
      Y.applyUpdate(doc, Y.encodeStateAsUpdate(s.board.doc));
      Y.applyUpdate(s.board.doc, Y.encodeStateAsUpdate(doc));
    };
    sync();
    return { ...s, peer, sync };
  }

  it('follows a moved, resized or rotated box without being written to', () => {
    const { board, a, b, id, at } = setup();
    const before = board.shapes.get(id)!.toJSON();
    board.moveShapes([b], 0, 300);
    expect(at()).not.toEqual([105, 50, 295, 50]);
    board.moveShapes([b], 0, -300);
    board.applyPatches(new Map([[a, { w: 200 }]]));
    expect(at()).toEqual([205, 50, 295, 50]);
    expect(ends(board.getShape(id))).toEqual(at());
    expect(board.shapes.get(id)!.toJSON()).toEqual(before);
  });

  it('keeps its identity until it or one of its boxes changes', () => {
    const { board, a, id } = setup();
    const other = board.addShape(newBox(900, 900));
    const find = () => board.getShapes().find((s) => s.id === id);
    const first = find();
    board.moveShapes([other], 1, 1);
    expect(find()).toBe(first);
    board.moveShapes([a], 1, 1);
    expect(find()).not.toBe(first);
  });

  it('stays attached when two people move the two boxes at once', () => {
    const { board, a, b, peer, sync, at } = pair();
    board.moveShapes([a], 0, 200);
    peer.moveShapes([b], 0, 200);
    sync();
    expect(at()).toEqual([105, 250, 295, 250]);
    expect(peer.getShapes()).toEqual(board.getShapes());
  });

  it('stays put when its box is deleted, and is picked up again by undo', () => {
    const { board, a, b, at } = setup();
    board.moveShapes([a, b], 0, 40);
    board.checkpoint();
    board.deleteShapes([a]);
    expect(at()).toEqual([105, 90, 295, 90]);
    board.undo();
    expect(at()).toEqual([105, 90, 295, 90]);
    board.moveShapes([a], 0, -40);
    expect(at()).not.toEqual([105, 90, 295, 90]);
  });

  it('is still drawn when a peer deletes the box while the arrow is being attached', () => {
    const { board, b, id, peer, sync } = pair();
    const c = board.addShape(newBox(300, 300));
    sync();
    peer.deleteShapes([c]);
    board.updateShape(id, { x2: 350, y2: 350, end: mid(c) });
    sync();
    expect(board.getShape(b)).not.toBeNull();
    expect(ends(board.getShape(id)).slice(2)).toEqual([350, 350]);
    expect(peer.getShapes()).toEqual(board.getShapes());
  });

  it('moves with its box, and comes off when moved alone', () => {
    const { board, a, b, id, at } = setup();
    board.moveShapes([a, id], 0, 0.5);
    expect(board.getShape(id)).toMatchObject({ start: mid(a), end: mid(b) });
    board.moveShapes([a], 0, -0.5);
    board.moveShapes([id], 0, 10);
    expect(at()).toEqual([105, 60, 295, 60]);
    expect(board.getShape(id)).not.toHaveProperty('start');
    expect(board.getShape(id)).not.toHaveProperty('end');
    board.checkpoint();
    board.moveShapes([a, b], 5, 5);
    expect(at()).toEqual([105, 60, 295, 60]);
  });

  it('moves the free end along with the box', () => {
    const { board, a, id, at } = setup();
    board.updateShape(id, { end: null, x2: 300, y2: 50 });
    board.moveShapes([a, id], 10, 20);
    expect(at()).toEqual([115, 70, 310, 70]);
  });

  it('duplicates onto the copied boxes, or loose without them', () => {
    const { board, a, b, id } = setup();
    const [a2, b2, id2] = board.duplicate([a, b, id], 0, 500);
    expect(board.getShape(id2!)).toMatchObject({ start: mid(a2!), end: mid(b2!) });
    expect(ends(board.getShape(id2!))).toEqual([105, 550, 295, 550]);
    const [loose] = board.duplicate([id], 0, 10);
    expect(board.getShape(loose!)).not.toHaveProperty('start');
    expect(ends(board.getShape(loose!))).toEqual([105, 60, 295, 60]);
    expect(board.shapes.get(a2!)!.has('ref')).toBe(false);
  });

  it('is copied and pasted onto another board with the boxes it has there', () => {
    const { board, a, id } = setup();
    const copied = board.getShapes().filter((s) => s.id === a || s.id === id);
    const pasted = placeShapes(parseClipboard(serializeShapes(copied))!, null, 10);
    const other = new Board(new Y.Doc());
    const [box2, arrow2] = other.addShapes(pasted);
    const got = other.getShape(arrow2!) as LineShape;
    expect(got.start).toEqual(mid(box2!));
    expect(got.end).toBeUndefined(); // the box at that end wasn't copied
    expect(ends(got)).toEqual([115, 60, 305, 60]);
    other.moveShapes([box2!], 0, 100);
    expect(ends(other.getShape(arrow2!))).not.toEqual([115, 60, 305, 60]);
  });

  it('restores a version with its attachments, and counts only what changed', () => {
    const { board, a, b, id, at } = setup();
    const version = board.getShapes();
    expect(board.restore(version)).toEqual({ added: 0, removed: 0, changed: 0 });
    board.moveShapes([id], 50, 50);
    board.deleteShapes([b]);
    expect(board.restore(version)).toEqual({ added: 1, removed: 0, changed: 1 });
    expect(at()).toEqual([105, 50, 295, 50]);
    board.moveShapes([a], 0, 100);
    expect(at()).not.toEqual([105, 50, 295, 50]);
  });

  it('reads an arrow with a malformed attachment as a loose one', () => {
    const { board, id } = setup();
    board.shapes.get(id)!.set('start', { id: 5 });
    board.shapes.get(id)!.set('end', { id, u: 0, v: 0 }); // itself
    expect(ends(board.getShape(id))).toEqual([7, 0, 8, 1]);
  });
});
