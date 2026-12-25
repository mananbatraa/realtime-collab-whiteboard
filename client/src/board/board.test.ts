import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { Board, LOCAL_ORIGIN, readShape } from './board';
import { MAX_LABEL } from './label';
import type { BoxShape, FreehandShape, LineShape, NewShape, TextShape } from './types';

const style = { stroke: '#111', fill: 'transparent', strokeWidth: 2 };
const box = (x = 0, y = 0): NewShape => ({ type: 'rect', x, y, w: 10, h: 10, ...style });

/** Two boards whose docs exchange every update, like two browsers through the server. */
function linkedBoards(): [Board, Board] {
  const a = new Y.Doc();
  const b = new Y.Doc();
  a.on('update', (u: Uint8Array, origin: unknown) => {
    if (origin !== 'remote') Y.applyUpdate(b, u, 'remote');
  });
  b.on('update', (u: Uint8Array, origin: unknown) => {
    if (origin !== 'remote') Y.applyUpdate(a, u, 'remote');
  });
  return [new Board(a), new Board(b)];
}

describe('Board basics', () => {
  it('adds shapes on top and returns them bottom to top', () => {
    const board = new Board(new Y.Doc());
    const a = board.addShape(box());
    const b = board.addShape({ type: 'ellipse', x: 5, y: 5, w: 20, h: 20, ...style });
    const shapes = board.getShapes();
    expect(shapes.map((s) => s.id)).toEqual([a, b]);
    expect(shapes[1]!.z).toBeGreaterThan(shapes[0]!.z);
    expect(board.getShape(b)).toMatchObject({ type: 'ellipse', w: 20 });
  });

  it('uses a caller-provided id when given', () => {
    const board = new Board(new Y.Doc());
    expect(board.addShape(box(), 'fixed-id')).toBe('fixed-id');
    expect(board.getShape('fixed-id')).not.toBeNull();
  });

  it('caches getShapes until something changes', () => {
    const board = new Board(new Y.Doc());
    board.addShape(box());
    const first = board.getShapes();
    expect(board.getShapes()).toBe(first);
    board.addShape(box());
    expect(board.getShapes()).not.toBe(first);
  });

  it('notifies subscribers and stops after unsubscribe', () => {
    const board = new Board(new Y.Doc());
    let calls = 0;
    const off = board.subscribe(() => calls++);
    board.addShape(box());
    expect(calls).toBeGreaterThan(0);
    const seen = calls;
    off();
    board.addShape(box());
    expect(calls).toBe(seen);
  });

  it('updates fields but never id, type or points', () => {
    const board = new Board(new Y.Doc());
    const id = board.addShape(box());
    board.updateShape(id, { x: 42, type: 'ellipse', id: 'nope' } as never);
    expect(board.getShape(id)).toMatchObject({ id, type: 'rect', x: 42 });
    board.updateShape('missing', { x: 1 }); // no throw
  });

  it('moves every kind of shape', () => {
    const board = new Board(new Y.Doc());
    const r = board.addShape(box(1, 2));
    const l = board.addShape({ type: 'line', x1: 0, y1: 0, x2: 10, y2: 10, ...style });
    const f = board.addShape({ type: 'freehand', x: 5, y: 5, points: [0, 0, 3, 3], ...style });
    board.moveShapes([r, l, f, 'ghost'], 10, -1);
    expect(board.getShape(r)).toMatchObject({ x: 11, y: 1 });
    expect(board.getShape(l)).toMatchObject({ x1: 10, y1: -1, x2: 20, y2: 9 });
    const stroke = board.getShape(f) as FreehandShape;
    expect([stroke.x, stroke.y, stroke.points]).toEqual([15, 4, [0, 0, 3, 3]]);
  });

  it('deletes, duplicates and restyles', () => {
    const board = new Board(new Y.Doc());
    const a = board.addShape(box());
    const b = board.addShape({ type: 'freehand', x: 0, y: 0, points: [0, 0, 1, 1], ...style });
    const copies = board.duplicate([a, b]);
    expect(copies).toHaveLength(2);
    expect(board.getShape(copies[0]!)).toMatchObject({ type: 'rect', x: 16, y: 16 });
    expect((board.getShape(copies[1]!) as FreehandShape).points).toEqual([0, 0, 1, 1]);

    board.setStyle([a], { stroke: '#f00', strokeWidth: 8 });
    expect(board.getShape(a)).toMatchObject({ stroke: '#f00', strokeWidth: 8 });

    board.deleteShapes([a, b]);
    expect(board.getShapes().map((s) => s.id)).toEqual(copies);
    board.clear();
    expect(board.getShapes()).toEqual([]);
  });

  it('reorders with bring to front and send to back', () => {
    const board = new Board(new Y.Doc());
    const a = board.addShape(box());
    const b = board.addShape(box());
    const c = board.addShape(box());
    board.bringToFront([a]);
    expect(board.getShapes().map((s) => s.id)).toEqual([b, c, a]);
    board.sendToBack([c]);
    expect(board.getShapes().map((s) => s.id)).toEqual([c, b, a]);
  });

  it('appends stroke points relative to the origin and simplifies them', () => {
    const board = new Board(new Y.Doc());
    const id = board.addShape({ type: 'freehand', x: 100, y: 100, points: [0, 0], ...style });
    board.appendPoints(id, [101, 100, 102, 100, 103, 100, 110, 100]);
    expect((board.getShape(id) as FreehandShape).points).toEqual([0, 0, 1, 0, 2, 0, 3, 0, 10, 0]);
    board.simplifyStroke(id);
    expect((board.getShape(id) as FreehandShape).points).toEqual([0, 0, 10, 0]);
    board.appendPoints('missing', [1, 1]); // no throw
  });

  it('stores text shapes', () => {
    const board = new Board(new Y.Doc());
    const id = board.addShape({ type: 'text', x: 1, y: 2, text: 'hi', fontSize: 20, ...style });
    board.updateShape(id, { text: 'hello' });
    expect((board.getShape(id) as TextShape).text).toBe('hello');
  });
});

describe('readShape validation', () => {
  const doc = new Y.Doc();
  const shapes = doc.getMap<Y.Map<unknown>>('shapes');
  const make = (fields: Record<string, unknown>) => {
    const m = new Y.Map<unknown>();
    shapes.set('x', m);
    for (const [k, v] of Object.entries(fields)) m.set(k, v);
    return m;
  };

  it('rejects unknown types and missing or non-finite geometry', () => {
    expect(readShape('x', make({ type: 'hexagon', x: 0 }))).toBeNull();
    expect(readShape('x', make({ type: 'rect', x: 0, y: 0, w: 10 }))).toBeNull();
    expect(readShape('x', make({ type: 'rect', x: 0, y: 0, w: 10, h: Number.NaN }))).toBeNull();
    expect(readShape('x', make({ type: 'text', x: 0, y: 0, fontSize: 10, text: 5 }))).toBeNull();
    expect(readShape('x', make({ type: 'freehand', x: 0, y: 0, points: [1, 2] }))).toBeNull(); // not a Y.Array
  });

  it('fills in default styles', () => {
    const s = readShape('x', make({ type: 'line', x1: 0, y1: 0, x2: 1, y2: 1 })) as LineShape;
    expect(s).toMatchObject({ stroke: '#1e1e1e', fill: 'transparent', strokeWidth: 2, z: 0 });
  });

  it('drops a dangling odd coordinate from freehand points', () => {
    const pts = new Y.Array<unknown>();
    const m = make({ type: 'freehand', x: 0, y: 0 });
    m.set('points', pts);
    pts.push([1, 2, 3]);
    expect((readShape('x', m) as FreehandShape).points).toEqual([1, 2]);
    pts.push(['bad']);
    expect(readShape('x', m)).toBeNull();
  });

  it('skips malformed shapes in getShapes instead of throwing', () => {
    const d = new Y.Doc();
    const board = new Board(d);
    board.addShape(box());
    const broken = new Y.Map<unknown>();
    d.getMap<Y.Map<unknown>>('shapes').set('broken', broken);
    broken.set('type', 'rect');
    expect(board.getShapes()).toHaveLength(1);
  });
});

describe('undo / redo', () => {
  it('undoes and redoes local edits, grouped by checkpoints', () => {
    const board = new Board(new Y.Doc());
    const id = board.addShape(box());
    board.checkpoint();
    board.moveShapes([id], 5, 0);
    board.moveShapes([id], 5, 0);
    board.checkpoint();
    expect(board.canUndo).toBe(true);

    board.undo(); // both moves are one step
    expect(board.getShape(id)).toMatchObject({ x: 0 });
    board.undo();
    expect(board.getShape(id)).toBeNull();
    expect(board.canUndo).toBe(false);
    expect(board.canRedo).toBe(true);

    board.redo();
    board.redo();
    expect(board.getShape(id)).toMatchObject({ x: 10 });
  });

  it("never undoes another user's work", () => {
    const [alice, bob] = linkedBoards();
    const mine = alice.addShape(box());
    alice.checkpoint();
    const theirs = bob.addShape(box(50, 50));
    bob.checkpoint();
    expect(alice.getShapes()).toHaveLength(2);

    alice.undo();
    expect(alice.getShape(mine)).toBeNull();
    expect(alice.getShape(theirs)).not.toBeNull();
    expect(bob.getShape(mine)).toBeNull();
    expect(bob.getShape(theirs)).not.toBeNull();
    expect(alice.canUndo).toBe(false);
  });

  it('ignores remote updates even when they are applied with an untracked origin', () => {
    const doc = new Y.Doc();
    const board = new Board(doc);
    doc.transact(() => {
      const m = new Y.Map<unknown>();
      doc.getMap<Y.Map<unknown>>('shapes').set('remote', m);
      for (const [k, v] of Object.entries(box())) m.set(k, v);
    }, 'provider');
    expect(board.canUndo).toBe(false);
    doc.transact(() => doc.getMap('shapes').delete('remote'), LOCAL_ORIGIN);
    expect(board.canUndo).toBe(true);
  });
});

describe('concurrent editing', () => {
  it('merges concurrent edits to different fields of the same shape', () => {
    const da = new Y.Doc();
    const db = new Y.Doc();
    const a = new Board(da);
    const b = new Board(db);
    const id = a.addShape(box());
    Y.applyUpdate(db, Y.encodeStateAsUpdate(da));

    // Offline at the same time: Alice moves it, Bob recolours it.
    a.moveShapes([id], 100, 0);
    b.setStyle([id], { stroke: '#e03131' });
    Y.applyUpdate(db, Y.encodeStateAsUpdate(da));
    Y.applyUpdate(da, Y.encodeStateAsUpdate(db));

    for (const board of [a, b]) {
      expect(board.getShape(id)).toMatchObject({ x: 100, stroke: '#e03131' });
    }
  });

  it('converges on the same stacking order after concurrent reorders', () => {
    const da = new Y.Doc();
    const db = new Y.Doc();
    const a = new Board(da);
    const b = new Board(db);
    const s1 = a.addShape(box());
    const s2 = a.addShape(box());
    Y.applyUpdate(db, Y.encodeStateAsUpdate(da));
    a.bringToFront([s1]);
    b.bringToFront([s2]); // same z on both sides
    Y.applyUpdate(db, Y.encodeStateAsUpdate(da));
    Y.applyUpdate(da, Y.encodeStateAsUpdate(db));
    expect(a.getShapes().map((s) => s.id)).toEqual(b.getShapes().map((s) => s.id));
  });

  it('keeps a shape deleted by one user while another moves it', () => {
    const [a, b] = linkedBoards();
    const id = a.addShape(box());
    b.deleteShapes([id]);
    a.moveShapes([id], 10, 10); // unknown id now: ignored
    expect(a.getShapes()).toEqual([]);
    expect((b.getShapes() as BoxShape[]).length).toBe(0);
  });
});

describe('Board.resizeShape', () => {
  it('writes the patch, replaces freehand points and syncs to peers in one update', () => {
    const [a, b] = linkedBoards();
    const id = a.addShape({ type: 'freehand', x: 0, y: 0, points: [0, 0, 10, 10], ...style });
    let updates = 0;
    b.subscribe(() => updates++);
    a.resizeShape(id, { x: 5, y: 5, points: [0, 0, 20, 20] });
    expect(updates).toBe(1);
    expect(b.getShape(id)).toMatchObject({ x: 5, y: 5, points: [0, 0, 20, 20] } satisfies Partial<FreehandShape>);
  });

  it('ignores fields that do not belong to the shape type and non-finite values', () => {
    const board = new Board(new Y.Doc());
    const id = board.addShape(box());
    board.resizeShape(id, { w: 40, h: Number.NaN, x1: 3, fontSize: 9 });
    const m = board.shapes.get(id)!;
    expect(m.get('w')).toBe(40);
    expect(m.get('h')).toBe(10);
    expect(m.has('x1')).toBe(false);
    expect(m.has('fontSize')).toBe(false);
  });

  it('is undone as one step and ignores unknown ids', () => {
    const board = new Board(new Y.Doc());
    const id = board.addShape(box());
    board.checkpoint();
    board.resizeShape(id, { w: 20 });
    board.resizeShape(id, { w: 30, h: 30 });
    board.checkpoint();
    board.resizeShape('missing', { w: 1 });
    board.undo();
    expect(board.getShape(id)).toMatchObject({ w: 10, h: 10 } satisfies Partial<BoxShape>);
  });

  it('keeps a concurrent recolour by a peer', () => {
    const [a, b] = linkedBoards();
    const id = a.addShape(box());
    b.setStyle([id], { stroke: '#e03131' });
    a.resizeShape(id, { w: 50 });
    expect(a.getShape(id)).toMatchObject({ w: 50, stroke: '#e03131' });
    expect(b.getShape(id)).toMatchObject({ w: 50, stroke: '#e03131' });
  });
});

describe('Board.addShapes', () => {
  it('adds many shapes above existing ones, in order, as one undo step', () => {
    const board = new Board(new Y.Doc());
    const existing = board.addShape(box());
    board.checkpoint();
    const ids = board.addShapes([box(1, 1), { type: 'line', x1: 0, y1: 0, x2: 5, y2: 5, ...style }, box(2, 2)]);
    expect(ids).toHaveLength(3);
    expect(new Set(ids).size).toBe(3);
    expect(board.getShapes().map((s) => s.id)).toEqual([existing, ...ids]);
    board.undo();
    expect(board.getShapes().map((s) => s.id)).toEqual([existing]);
  });

  it('is a no-op for an empty list', () => {
    const board = new Board(new Y.Doc());
    expect(board.addShapes([])).toEqual([]);
    expect(board.canUndo).toBe(false);
  });

  it('copies freehand points into a Y.Array', () => {
    const board = new Board(new Y.Doc());
    const [id] = board.addShapes([{ type: 'freehand', x: 5, y: 5, points: [0, 0, 3, 4], ...style }]);
    expect(board.shapes.get(id!)!.get('points')).toBeInstanceOf(Y.Array);
    expect((board.getShape(id!) as FreehandShape).points).toEqual([0, 0, 3, 4]);
  });
});

describe('Board.restore', () => {
  /** A copy of the board's shapes, as a saved version would hold them. */
  const snapshot = (board: Board) => structuredClone(board.getShapes());

  it('brings back deleted shapes, removes new ones and reverts changes', () => {
    const board = new Board(new Y.Doc());
    const kept = board.addShape(box(0, 0));
    const deleted = board.addShape({ type: 'text', x: 5, y: 5, text: 'hi', fontSize: 16, ...style });
    const stroke = board.addShape({ type: 'freehand', x: 0, y: 0, points: [0, 0, 5, 5, 10, 0], ...style });
    const version = snapshot(board);

    board.deleteShapes([deleted]);
    board.moveShapes([kept], 30, 40);
    board.setStyle([kept], { stroke: '#f00' });
    board.resizeShape(stroke, { points: [0, 0, 1, 1] });
    const added = board.addShape(box(100, 100));

    const result = board.restore(version);
    expect(result).toEqual({ added: 1, removed: 1, changed: 2 });
    expect(board.getShapes()).toEqual(version);
    expect(board.getShape(added)).toBeNull();
  });

  it('is one undo step, and redo re-applies it', () => {
    const board = new Board(new Y.Doc());
    board.addShape(box(0, 0));
    const version = snapshot(board);
    board.checkpoint();
    board.clear();
    board.addShape(box(50, 50));
    board.addShape(box(60, 60));
    const before = snapshot(board);

    board.checkpoint();
    board.restore(version);
    board.checkpoint();
    expect(board.getShapes()).toEqual(version);
    board.undo();
    expect(board.getShapes()).toEqual(before);
    board.redo();
    expect(board.getShapes()).toEqual(version);
  });

  it('does nothing to a board that already matches', () => {
    const board = new Board(new Y.Doc());
    board.addShape(box(0, 0));
    board.addShape({ type: 'freehand', x: 0, y: 0, points: [0, 0, 5, 5], ...style });
    const updates: Uint8Array[] = [];
    board.doc.on('update', (u: Uint8Array) => updates.push(u));
    expect(board.restore(snapshot(board))).toEqual({ added: 0, removed: 0, changed: 0 });
    expect(updates).toHaveLength(0);
  });

  it('replaces a shape whose type changed or that is malformed now', () => {
    const board = new Board(new Y.Doc());
    const id = board.addShape(box(0, 0));
    const version = snapshot(board);
    board.doc.transact(() => board.shapes.get(id)!.set('w', 'broken'));
    expect(board.getShapes()).toHaveLength(0);
    expect(board.restore(version)).toEqual({ added: 0, removed: 0, changed: 1 });
    expect(board.getShapes()).toEqual(version);
  });

  it("keeps a peer's concurrent edit to a shape the restore didn't touch", () => {
    const a = new Board(new Y.Doc());
    const untouched = a.addShape(box(0, 0));
    const version = snapshot(a);
    const extra = a.addShape(box(50, 50));
    const b = new Board(new Y.Doc());
    Y.applyUpdate(b.doc, Y.encodeStateAsUpdate(a.doc));

    // Concurrently: b recolours a shape, a restores the version.
    b.shapes.get(untouched)!.set('fill', '#0f0');
    a.restore(version);
    Y.applyUpdate(a.doc, Y.encodeStateAsUpdate(b.doc));
    Y.applyUpdate(b.doc, Y.encodeStateAsUpdate(a.doc));

    for (const board of [a, b]) {
      expect(board.getShape(extra)).toBeNull();
      expect(board.getShape(untouched)!.fill).toBe('#0f0');
    }
  });

  it('syncs the restore to other clients as ordinary edits', () => {
    const [a, b] = linkedBoards();
    a.addShape(box(0, 0));
    const version = snapshot(a);
    a.clear();
    a.addShape(box(9, 9));
    a.restore(version);
    expect(b.getShapes()).toEqual(version);
  });
});

describe('Board shape cache', () => {
  it('keeps the identity of shapes that did not change, for local and remote edits', () => {
    const [a, b] = linkedBoards();
    const ids = a.addShapes([box(0), box(50), box(100)]);
    const beforeA = a.getShapes();
    const beforeB = b.getShapes();
    a.moveShapes([ids[1]!], 5, 0);
    for (const [board, before] of [
      [a, beforeA],
      [b, beforeB],
    ] as const) {
      const after = board.getShapes();
      expect(after[0]).toBe(before[0]);
      expect(after[1]).not.toBe(before[1]);
      expect(after[1]).toMatchObject({ x: 55 });
      expect(after[2]).toBe(before[2]);
    }
  });

  it('re-reads a stroke when points are appended deep inside it', () => {
    const board = new Board(new Y.Doc());
    const id = board.addShape({ type: 'freehand', x: 0, y: 0, points: [0, 0], ...style });
    board.getShapes();
    board.appendPoints(id, [3, 4]);
    expect((board.getShapes()[0] as FreehandShape).points).toEqual([0, 0, 3, 4]);
  });

  it('re-reads a shape that was replaced under the same id', () => {
    const board = new Board(new Y.Doc());
    board.addShape(box(1), 'same');
    board.getShapes();
    board.addShape({ type: 'ellipse', x: 2, y: 2, w: 5, h: 5, ...style }, 'same');
    expect(board.getShapes()).toMatchObject([{ id: 'same', type: 'ellipse', x: 2 }]);
  });

  it('never drifts from the document over a long mix of edits, undos and remote changes', () => {
    const [a, b] = linkedBoards();
    // A small deterministic generator, so a failure reproduces.
    let seed = 42;
    const rand = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return Math.floor((seed / 2147483648) * n);
    };
    const fresh = (board: Board) => {
      const other = new Board(new Y.Doc());
      Y.applyUpdate(other.doc, Y.encodeStateAsUpdate(board.doc));
      return other.getShapes();
    };
    for (let step = 0; step < 400; step++) {
      const board = rand(2) ? a : b;
      const list = board.getShapes();
      const target = list[rand(list.length || 1)];
      switch (rand(7)) {
        case 0:
          board.addShape(box(rand(100), rand(100)));
          break;
        case 1:
          board.addShape({ type: 'freehand', x: 0, y: 0, points: [0, 0, 1, 1], ...style });
          break;
        case 2:
          if (target) board.moveShapes([target.id], rand(9) - 4, 1);
          break;
        case 3:
          if (target?.type === 'freehand') board.appendPoints(target.id, [rand(50), rand(50)]);
          break;
        case 4:
          if (target && list.length > 5) board.deleteShapes([target.id]);
          break;
        case 5:
          if (target) board.sendToBack([target.id]);
          break;
        case 6:
          board.checkpoint();
          if (rand(3)) board.undo();
          else board.redo();
          break;
      }
      if (step % 20 === 0) {
        expect(a.getShapes()).toEqual(fresh(a));
        expect(b.getShapes()).toEqual(a.getShapes());
      }
    }
    expect(a.getShapes().length).toBeGreaterThan(0);
  });
});

describe('text in boxes', () => {
  const note = (text?: string): NewShape => ({ type: 'note', x: 0, y: 0, w: 100, h: 100, ...style, text });

  it('reads the text of notes, rectangles and ellipses, and leaves it out when empty', () => {
    const board = new Board(new Y.Doc());
    const a = board.addShape(note('hello'));
    const b = board.addShape({ ...box(), text: '' } as NewShape);
    expect(board.getShape(a)).toMatchObject({ type: 'note', text: 'hello' });
    expect(board.getShape(b)).not.toHaveProperty('text');
  });

  it("ignores a peer's malformed text and caps its length", () => {
    const board = new Board(new Y.Doc());
    const id = board.addShape(note());
    board.updateShape(id, { text: 42 });
    expect(board.getShape(id)).not.toBeNull();
    expect(board.getShape(id)).not.toHaveProperty('text');
    board.updateShape(id, { text: 'x'.repeat(5000) });
    expect((board.getShape(id) as BoxShape).text).toHaveLength(MAX_LABEL);
  });

  it('merges writing in a note with a peer resizing and recolouring it', () => {
    const docs = [new Y.Doc(), new Y.Doc()] as const;
    const [a, b] = [new Board(docs[0]), new Board(docs[1])];
    const id = a.addShape(note());
    Y.applyUpdate(docs[1], Y.encodeStateAsUpdate(docs[0]));
    a.updateShape(id, { text: 'agenda' });
    b.resizeShape(id, { x: 0, y: 0, w: 300, h: 200 });
    b.setStyle([id], { fill: '#b2f2bb' });
    Y.applyUpdate(docs[1], Y.encodeStateAsUpdate(docs[0]));
    Y.applyUpdate(docs[0], Y.encodeStateAsUpdate(docs[1]));
    for (const board of [a, b]) {
      expect(board.getShape(id)).toMatchObject({ text: 'agenda', w: 300, h: 200, fill: '#b2f2bb' });
    }
  });

  it('restores a version from before a box had text', () => {
    const board = new Board(new Y.Doc());
    const id = board.addShape(note());
    const saved = structuredClone(board.getShapes());
    board.updateShape(id, { text: 'later' });
    expect(board.restore(saved)).toEqual({ added: 0, removed: 0, changed: 1 });
    expect(board.getShape(id)).not.toHaveProperty('text');
    // Text that was cleared again already reads as none, so nothing changed.
    board.updateShape(id, { text: '' });
    expect(board.restore(saved)).toEqual({ added: 0, removed: 0, changed: 0 });
  });
});
