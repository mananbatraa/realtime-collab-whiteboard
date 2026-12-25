import { normalizeRect } from './geometry';
import type { NewShape, Point, ShapeStyle, Tool } from './types';

/** Shape tools that draw by dragging from a start point. */
export type DragTool = Extract<Tool, 'rect' | 'ellipse' | 'note' | 'line' | 'arrow'>;

export const isDragTool = (tool: Tool): tool is DragTool =>
  tool === 'rect' || tool === 'ellipse' || tool === 'note' || tool === 'line' || tool === 'arrow';

/**
 * The shape a drag from `start` to `end` produces. With `constrain` (Shift),
 * boxes become squares/circles and lines snap to 45 degree steps.
 */
export function shapeFromDrag(
  tool: DragTool,
  start: Point,
  end: Point,
  style: ShapeStyle,
  constrain = false,
): NewShape {
  if (tool === 'line' || tool === 'arrow') {
    let { x, y } = end;
    if (constrain) {
      const dx = end.x - start.x;
      const dy = end.y - start.y;
      const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
      const len = Math.hypot(dx, dy);
      x = start.x + Math.round(Math.cos(angle) * len * 1000) / 1000;
      y = start.y + Math.round(Math.sin(angle) * len * 1000) / 1000;
    }
    return { type: tool, x1: start.x, y1: start.y, x2: x, y2: y, ...style };
  }
  let target = end;
  if (constrain) {
    const size = Math.max(Math.abs(end.x - start.x), Math.abs(end.y - start.y));
    target = {
      x: start.x + Math.sign(end.x - start.x || 1) * size,
      y: start.y + Math.sign(end.y - start.y || 1) * size,
    };
  }
  const box = normalizeRect(start, target);
  return { type: tool, ...box, ...(tool === 'note' ? noteStyle(style) : style) };
}

/** Side of the sticky note a plain click makes, in board units. */
export const NOTE_SIZE = 160;
export const NOTE_FILL = '#ffec99';

/** Notes are always paper: with no fill chosen they are yellow. */
function noteStyle(style: ShapeStyle): ShapeStyle {
  return style.fill === 'transparent' ? { ...style, fill: NOTE_FILL } : style;
}

/** The sticky note a click at `center` makes. */
export function noteAt(center: Point, style: ShapeStyle): NewShape {
  const half = NOTE_SIZE / 2;
  return shapeFromDrag(
    'note',
    { x: center.x - half, y: center.y - half },
    { x: center.x + half, y: center.y + half },
    style,
  );
}

/** Drags shorter than this (in screen px) count as clicks, not shapes. */
export const MIN_DRAG_PX = 3;
