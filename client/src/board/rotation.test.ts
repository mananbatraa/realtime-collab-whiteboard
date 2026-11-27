import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { Board } from './board';
import { parseClipboard, serializeShapes, validateShape } from './clipboard';
import { exportSvg } from './exportSvg';
import {
  hitTest,
  localBounds,
  normalizeAngle,
  rotatePoint,
  rotationOf,
  rotationTransform,
  shapeBounds,
  shapeCenter,
  shapeCorners,
} from './geometry';
import {
  cursorFor,
  groupBounds,
  groupHandles,
  handleAt,
  handlesFor,
  resizeGroup,
  resizeShape,
  rotateShapes,
  rotationDelta,
  ROTATION_SNAP,
} from './resize';
import type { BoxShape, FreehandShape, LineShape, Point, Shape, TextShape } from './types';

const style = { stroke: '#111', fill: 'transparent', strokeWidth: 2, z: 1 };
const QUARTER = Math.PI / 2;
const rect = (over: Partial<BoxShape> = {}): BoxShape => ({
  id: 'r',
  type: 'rect',
  x: 0,
  y: 0,
  w: 100,
  h: 50,
  ...style,
  ...over,
});
const line: LineShape = { id: 'l', type: 'line', x1: 0, y1: 0, x2: 100, y2: 0, ...style };
const text: TextShape = { id: 't', type: 'text', x: 0, y: 0, text: 'hello', fontSize: 20, ...style };

const expectPoint = (actual: Point, expected: Point) => {
  expect(actual.x).toBeCloseTo(expected.x, 6);
  expect(actual.y).toBeCloseTo(expected.y, 6);
};
const apply = <T extends Shape>(shape: T, patch: object): T => ({ ...shape, ...patch }) as T;

describe('angles and points', () => {
  it('normalizes angles into (-PI, PI] and turns full turns into 0', () => {
    expect(normalizeAngle(0)).toBe(0);
    expect(normalizeAngle(Math.PI * 2)).toBe(0);
    expect(normalizeAngle(-Math.PI * 4)).toBe(0);
    expect(normalizeAngle(Math.PI)).toBeCloseTo(Math.PI);
    expect(normalizeAngle(-Math.PI)).toBeCloseTo(Math.PI);
    expect(normalizeAngle((3 * Math.PI) / 2)).toBeCloseTo(-QUARTER);
  });

  it('rotates points clockwise on screen (y down)', () => {
    expectPoint(rotatePoint({ x: 10, y: 0 }, { x: 0, y: 0 }, QUARTER), { x: 0, y: 10 });
    expectPoint(rotatePoint({ x: 15, y: 5 }, { x: 5, y: 5 }, Math.PI), { x: -5, y: 5 });
    expect(rotatePoint({ x: 1, y: 2 }, { x: 0, y: 0 }, 0)).toEqual({ x: 1, y: 2 });
  });

  it('reads rotation as 0 for lines and unrotated shapes', () => {
    expect(rotationOf(rect())).toBe(0);
    expect(rotationOf(rect({ rotation: 1 }))).toBe(1);
    expect(rotationOf({ ...line, rotation: 1 } as unknown as Shape)).toBe(0);
  });
});

describe('rotated geometry', () => {
  const turned = rect({ rotation: QUARTER });

  it('turns about the centre of the unrotated box', () => {
    expect(shapeCenter(turned)).toEqual({ x: 50, y: 25 });
    expect(localBounds(turned)).toEqual({ minX: 0, minY: 0, maxX: 100, maxY: 50 });
  });

  it('has axis-aligned bounds that cover the turned box', () => {
    const b = shapeBounds(turned);
    expect(b.minX).toBeCloseTo(25);
    expect(b.maxX).toBeCloseTo(75);
    expect(b.minY).toBeCloseTo(-25);
    expect(b.maxY).toBeCloseTo(75);
    // The unrotated shape is unchanged.
    expect(shapeBounds(rect())).toEqual({ minX: 0, minY: 0, maxX: 100, maxY: 50 });
  });

  it('lists the turned corners', () => {
    const [nw, ne] = shapeCorners(turned);
    expectPoint(nw!, { x: 75, y: -25 });
    expectPoint(ne!, { x: 75, y: 75 });
  });

  it('hit-tests in the shape frame', () => {
    const filled = rect({ rotation: QUARTER, fill: '#ccc' });
    // Inside the turned box, outside the unturned one.
    expect(hitTest(filled, { x: 50, y: 70 })).toBe(true);
    // Inside the unturned box, outside the turned one.
    expect(hitTest(filled, { x: 5, y: 25 })).toBe(false);
    const turnedText = { ...text, rotation: QUARTER };
    const c = shapeCenter(turnedText);
    expect(hitTest(turnedText, { x: c.x, y: c.y + 20 })).toBe(true);
    expect(hitTest(turnedText, { x: c.x + 25, y: c.y })).toBe(false);
  });

  it('builds an SVG rotate transform only for rotated shapes', () => {
    expect(rotationTransform(rect())).toBeUndefined();
    expect(rotationTransform(turned)).toBe('rotate(90 50 25)');
  });
});

describe('handles on rotated shapes', () => {
  it('turns the corner handles and adds a rotation handle when asked', () => {
    const turned = rect({ rotation: QUARTER });
    const handles = handlesFor(turned, 20);
    expect(handles.map((h) => h.handle)).toEqual(['nw', 'ne', 'sw', 'se', 'rotate']);
    expectPoint(handles[0]!.point, { x: 75, y: -25 });
    // Above the top edge in the shape frame is to the right on screen.
    expectPoint(handles[4]!.point, { x: 95, y: 25 });
    expect(handleAt(turned, { x: 94, y: 26 }, 4, 20)).toBe('rotate');
    expect(handleAt(turned, { x: 94, y: 26 }, 4)).toBeNull();
  });

  it('gives lines no rotation handle', () => {
    expect(handlesFor(line, 20).map((h) => h.handle)).toEqual(['start', 'end']);
  });

  it('turns the resize cursor with the shape', () => {
    expect(cursorFor('se', 0)).toBe('nwse-resize');
    expect(cursorFor('se', QUARTER)).toBe('nesw-resize');
    expect(cursorFor('se', Math.PI / 4)).toBe('ns-resize');
    expect(cursorFor('ne', Math.PI / 4)).toBe('ew-resize');
    expect(cursorFor('ne', -Math.PI / 4)).toBe('ns-resize');
    expect(cursorFor('rotate')).toBe('grab');
  });

  it('puts group handles on the combined bounds', () => {
    const b = groupBounds([rect(), rect({ id: 'b', x: 200, y: 100, w: 10, h: 10 })])!;
    expect(b).toEqual({ minX: 0, minY: 0, maxX: 210, maxY: 110 });
    expect(groupHandles(b, 10).at(-1)).toEqual({ handle: 'rotate', point: { x: 105, y: -10 } });
    expect(groupBounds([])).toBeNull();
  });
});

describe('resizing a rotated shape', () => {
  it('resizes in the shape frame and keeps the opposite corner fixed on screen', () => {
    const turned = rect({ rotation: QUARTER });
    const [nw] = shapeCorners(turned);
    // The se corner is at (25, 75) on screen; drag it 30 further along the
    // shape's own x axis (screen +y) and 20 along its y axis (screen -x).
    const patch = resizeShape(turned, 'se', { x: 5, y: 105 });
    const resized = apply(turned, patch);
    expect(resized.w).toBeCloseTo(130);
    expect(resized.h).toBeCloseTo(70);
    expect(resized.rotation).toBe(QUARTER);
    expectPoint(shapeCorners(resized)[0]!, nw!);
    expectPoint(shapeCorners(resized)[2]!, { x: 5, y: 105 });
  });

  it('keeps the anchor of rotated text and freehand strokes', () => {
    const turnedText = { ...text, rotation: 0.5 };
    const anchor = shapeCorners(turnedText)[0]!;
    const grown = apply(
      turnedText,
      resizeShape(turnedText, 'se', rotatePoint({ x: 120, y: 60 }, shapeCenter(turnedText), 0.5)),
    );
    expect(grown.fontSize).toBeGreaterThan(20);
    expectPoint(shapeCorners(grown)[0]!, anchor);

    const stroke: FreehandShape = {
      id: 'f',
      type: 'freehand',
      x: 10,
      y: 10,
      points: [0, 0, 20, 10, 40, 0],
      rotation: -1,
      ...style,
    };
    const fixed = shapeCorners(stroke)[2]!;
    const nwPointer = rotatePoint({ x: -10, y: -10 }, shapeCenter(stroke), -1);
    const resized = apply(stroke, resizeShape(stroke, 'nw', nwPointer));
    expectPoint(shapeCorners(resized)[2]!, fixed);
    expect(localBounds(resized).maxX - localBounds(resized).minX).toBeCloseTo(60);
  });
});

describe('rotationDelta', () => {
  const c = { x: 0, y: 0 };
  it('is the angle swept around the pivot', () => {
    expect(rotationDelta(c, { x: 0, y: -10 }, { x: 10, y: 0 })).toBeCloseTo(QUARTER);
    expect(rotationDelta(c, { x: 0, y: -10 }, { x: -10, y: 0 })).toBeCloseTo(-QUARTER);
  });

  it('snaps the resulting angle to 15 degree steps with Shift', () => {
    const d = rotationDelta(c, { x: 0, y: -10 }, rotatePoint({ x: 0, y: -10 }, c, 0.3), 0.1, true);
    // 0.1 + 0.3 = 0.4 rad (~22.9 deg) snaps to 30 deg.
    expect(0.1 + d).toBeCloseTo(2 * ROTATION_SNAP);
  });
});

describe('rotateShapes', () => {
  it('turns a single shape about its own centre: only rotation changes', () => {
    const r = rect({ rotation: 0.2 });
    const patch = rotateShapes([r], shapeCenter(r), 0.5).get('r')!;
    expect(patch.x).toBeCloseTo(0);
    expect(patch.y).toBeCloseTo(0);
    expect(patch.rotation).toBeCloseTo(0.7);
  });

  it('orbits each shape around the group pivot and spins lines by their endpoints', () => {
    const a = rect({ id: 'a', x: 0, y: 0, w: 20, h: 20 });
    const l: LineShape = { ...line, id: 'l', x1: 80, y1: 10, x2: 100, y2: 10 };
    const pivot = { x: 50, y: 10 };
    const patches = rotateShapes([a, l], pivot, Math.PI);
    const turnedA = apply(a, patches.get('a')!);
    expectPoint(shapeCenter(turnedA), { x: 90, y: 10 });
    expect(turnedA.rotation).toBeCloseTo(Math.PI);
    const p = patches.get('l')!;
    expectPoint({ x: p.x1 as number, y: p.y1 as number }, { x: 20, y: 10 });
    expectPoint({ x: p.x2 as number, y: p.y2 as number }, { x: 0, y: 10 });
    expect(p.rotation).toBeUndefined();
  });

  it('wraps a full turn back to 0', () => {
    const r = rect({ rotation: Math.PI });
    expect(rotateShapes([r], shapeCenter(r), Math.PI).get('r')!.rotation).toBe(0);
  });
});

describe('resizeGroup', () => {
  const a = rect({ id: 'a', x: 0, y: 0, w: 50, h: 50 });
  const b = rect({ id: 'b', x: 100, y: 50, w: 100, h: 50 });

  it('scales every shape about the opposite corner of the group', () => {
    const patches = resizeGroup([a, b], 'se', { x: 400, y: 200 });
    expect(patches.get('a')).toEqual({ x: 0, y: 0, w: 100, h: 100 });
    expect(patches.get('b')).toEqual({ x: 200, y: 100, w: 200, h: 100 });
  });

  it('keeps the aspect ratio with Shift and can flip a plain group', () => {
    const locked = resizeGroup([a, b], 'se', { x: 400, y: 120 }, true);
    expect(locked.get('b')).toEqual({ x: 200, y: 100, w: 200, h: 100 });
    const flipped = resizeGroup([a, b], 'se', { x: -200, y: 100 });
    expect(flipped.get('b')).toEqual({ x: -200, y: 50, w: 100, h: 50 });
  });

  it('scales lines and freehand points with the group', () => {
    const l: LineShape = { ...line, id: 'l', x1: 0, y1: 0, x2: 100, y2: 100 };
    const f: FreehandShape = { id: 'f', type: 'freehand', x: 50, y: 50, points: [0, 0, 10, 10], ...style };
    const patches = resizeGroup([l, f], 'se', { x: 200, y: 200 });
    expect(patches.get('l')).toEqual({ x1: 0, y1: 0, x2: 200, y2: 200 });
    expect(patches.get('f')).toEqual({ x: 100, y: 100, points: [0, 0, 20, 20] });
  });

  it('scales uniformly and never flips when the group holds text or a rotated shape', () => {
    const t = { ...text, id: 't', x: 100, y: 0 };
    const patches = resizeGroup([a, t], 'se', { x: 400, y: 50 });
    const bounds = groupBounds([a, t])!;
    const s = (400 - bounds.minX) / (bounds.maxX - bounds.minX);
    expect(patches.get('a')!.w).toBeCloseTo(50 * s);
    expect(patches.get('a')!.h).toBeCloseTo(50 * s);
    expect(patches.get('t')!.fontSize).toBeCloseTo(20 * s);
    const noFlip = resizeGroup([a, t], 'se', { x: -500, y: -500 });
    expect(noFlip.get('a')!.w).toBeGreaterThan(0);
    expect(noFlip.get('a')!.x).toBe(0);
  });

  it('moves a rotated member by its centre and keeps its rotation', () => {
    const turned = rect({ id: 'c', x: 100, y: 0, w: 40, h: 20, rotation: QUARTER });
    const group = [a, turned];
    const bounds = groupBounds(group)!;
    const anchor = { x: bounds.minX, y: bounds.minY };
    const patches = resizeGroup(group, 'se', { x: bounds.maxX * 2 - anchor.x, y: bounds.maxY * 2 - anchor.y });
    const resized = apply(turned, patches.get('c')!);
    expect(resized.w).toBeCloseTo(80);
    expect(resized.h).toBeCloseTo(40);
    expect(resized.rotation).toBe(QUARTER);
    const c = shapeCenter(turned);
    expectPoint(shapeCenter(resized), { x: anchor.x + (c.x - anchor.x) * 2, y: anchor.y + (c.y - anchor.y) * 2 });
  });

  it('returns nothing for an empty selection', () => {
    expect(resizeGroup([], 'se', { x: 1, y: 1 }).size).toBe(0);
  });
});

describe('Board: rotation and patch sets', () => {
  it('reads a normalized rotation and treats 0 or garbage as unrotated', () => {
    const board = new Board(new Y.Doc());
    const id = board.addShape({ type: 'rect', x: 0, y: 0, w: 10, h: 10, ...style, rotation: Math.PI * 2 + 0.5 });
    expect((board.getShape(id) as BoxShape).rotation).toBeCloseTo(0.5);
    board.shapes.get(id)!.set('rotation', 0);
    expect(board.getShape(id)).not.toHaveProperty('rotation');
    board.shapes.get(id)!.set('rotation', 'sideways');
    expect(board.getShape(id)).not.toHaveProperty('rotation');
  });

  it('applies a whole patch set as one update and one undo step', () => {
    const board = new Board(new Y.Doc());
    const a = board.addShape({ type: 'rect', x: 0, y: 0, w: 10, h: 10, ...style });
    const l = board.addShape({ type: 'line', x1: 0, y1: 0, x2: 10, y2: 0, ...style });
    board.checkpoint();
    let updates = 0;
    board.doc.on('update', () => updates++);
    board.applyPatches(
      new Map([
        [a, { rotation: 1, x: 5 }],
        [l, { x2: 20, rotation: 1 }],
        ['missing', { x: 1 }],
      ]),
    );
    expect(updates).toBe(1);
    expect(board.getShape(a)).toMatchObject({ x: 5, rotation: 1 });
    expect(board.shapes.get(l)!.has('rotation')).toBe(false);
    expect(board.getShape(l)).toMatchObject({ x2: 20 });
    board.applyPatches(new Map());
    board.undo();
    expect(board.getShape(a)).not.toHaveProperty('rotation');
    expect(board.getShape(l)).toMatchObject({ x2: 10 });
  });

  it('restore clears a rotation the version did not have', () => {
    const board = new Board(new Y.Doc());
    const id = board.addShape({ type: 'rect', x: 0, y: 0, w: 10, h: 10, ...style });
    const version = board.getShapes().map((s) => ({ ...s }));
    board.resizeShape(id, { rotation: 1 });
    expect(board.restore(version)).toEqual({ added: 0, removed: 0, changed: 1 });
    expect(board.getShape(id)).not.toHaveProperty('rotation');
    expect(board.shapes.get(id)!.has('rotation')).toBe(false);
  });

  it('duplicates keep the rotation', () => {
    const board = new Board(new Y.Doc());
    const id = board.addShape({ type: 'ellipse', x: 0, y: 0, w: 10, h: 10, ...style, rotation: 0.3 });
    const [copy] = board.duplicate([id]);
    expect((board.getShape(copy!) as BoxShape).rotation).toBeCloseTo(0.3);
  });
});

describe('rotation in clipboard and export', () => {
  it('round-trips rotation through the clipboard and rejects bad values', () => {
    const turned = rect({ rotation: 0.75 });
    const [pasted] = parseClipboard(serializeShapes([turned]))!;
    expect(pasted).toMatchObject({ type: 'rect', rotation: 0.75 });
    expect(validateShape({ ...turned, rotation: 'x' })).toBeNull();
    expect(validateShape({ ...turned, rotation: Number.POSITIVE_INFINITY })).toBeNull();
    expect(validateShape({ ...turned, rotation: 1e9 })).toBeNull();
    expect(validateShape({ ...turned, rotation: 0 })).not.toHaveProperty('rotation');
    // Lines never carry one.
    expect(validateShape({ ...line, rotation: 1 })).not.toHaveProperty('rotation');
  });

  it('exports rotated shapes with a transform and crops to their turned bounds', () => {
    const out = exportSvg([rect({ rotation: QUARTER })], { padding: 0 })!;
    const doc = new DOMParser().parseFromString(out.svg, 'image/svg+xml');
    expect(doc.querySelector('rect[transform]')!.getAttribute('transform')).toBe('rotate(90 50 25)');
    // 50 wide once turned, plus the stroke.
    expect(out.width).toBe(52);
    expect(out.height).toBe(102);
    const stroke = exportSvg([
      { id: 'f', type: 'freehand', x: 0, y: 0, points: [0, 0, 10, 0], rotation: QUARTER, ...style },
    ])!;
    expect(stroke.svg).toContain('transform="rotate(90 5 0) translate(0 0)"');
  });
});
