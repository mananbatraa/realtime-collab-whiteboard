import { describe, expect, it } from 'vitest';
import { isDragTool, NOTE_FILL, noteAt, shapeFromDrag } from './draft';

const style = { stroke: '#000', fill: 'transparent', strokeWidth: 2 };

describe('shapeFromDrag', () => {
  it('normalizes boxes dragged up and left', () => {
    expect(shapeFromDrag('rect', { x: 50, y: 50 }, { x: 10, y: 20 }, style)).toMatchObject({
      type: 'rect',
      x: 10,
      y: 20,
      w: 40,
      h: 30,
    });
  });

  it('makes squares and circles with Shift', () => {
    expect(shapeFromDrag('ellipse', { x: 0, y: 0 }, { x: 30, y: -10 }, style, true)).toMatchObject({
      x: 0,
      y: -30,
      w: 30,
      h: 30,
    });
  });

  it('keeps line direction and snaps to 45 degrees with Shift', () => {
    expect(shapeFromDrag('arrow', { x: 5, y: 5 }, { x: 1, y: 2 }, style)).toMatchObject({ x1: 5, y1: 5, x2: 1, y2: 2 });
    const snapped = shapeFromDrag('line', { x: 0, y: 0 }, { x: 100, y: 8 }, style, true);
    expect((snapped as { y2: number }).y2).toBe(0);
    expect((snapped as { x2: number }).x2).toBeCloseTo(Math.hypot(100, 8), 2); // length preserved
    const diag = shapeFromDrag('line', { x: 0, y: 0 }, { x: 50, y: 45 }, style, true) as { x2: number; y2: number };
    expect(diag.x2).toBeCloseTo(diag.y2);
  });

  it('identifies drag tools', () => {
    expect(isDragTool('rect')).toBe(true);
    expect(isDragTool('arrow')).toBe(true);
    expect(isDragTool('freehand')).toBe(false);
    expect(isDragTool('select')).toBe(false);
  });
});

describe('sticky notes', () => {
  const style = { stroke: '#111', fill: 'transparent', strokeWidth: 2 };

  it('are yellow unless a fill is chosen', () => {
    expect(shapeFromDrag('note', { x: 0, y: 0 }, { x: 50, y: 40 }, style)).toMatchObject({
      type: 'note',
      w: 50,
      h: 40,
      fill: NOTE_FILL,
    });
    expect(noteAt({ x: 0, y: 0 }, { ...style, fill: '#a5d8ff' })).toMatchObject({ fill: '#a5d8ff' });
  });

  it('are centred on the click', () => {
    expect(noteAt({ x: 200, y: 100 }, style)).toMatchObject({ x: 120, y: 20, w: 160, h: 160 });
  });
});
