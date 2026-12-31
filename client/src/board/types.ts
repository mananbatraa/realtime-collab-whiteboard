/** A point in board (world) coordinates. */
export interface Point {
  x: number;
  y: number;
}

export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface ShapeStyle {
  stroke: string;
  fill: string;
  strokeWidth: number;
}

interface ShapeBase extends ShapeStyle {
  id: string;
  /** Stacking order. Ties (concurrent "bring to front") break by id. */
  z: number;
}

/**
 * Rotation in radians, clockwise on screen, about the centre of the shape's
 * unrotated bounds. Absent means 0. Lines and arrows have none: their
 * endpoints already say which way they point.
 */
interface Rotatable {
  rotation?: number;
}

export interface BoxShape extends ShapeBase, Rotatable {
  /** A note is a sticky note: a filled square without an outline, made to be written on. */
  type: 'rect' | 'ellipse' | 'note';
  x: number;
  y: number;
  w: number;
  h: number;
  /** Text inside the box, wrapped to fit when drawn (see label.ts). Absent when there is none. */
  text?: string;
}

/**
 * Ties an arrow's end to a box: the box's id, and the spot in it the arrow
 * aims at, as shares (0 to 1) of its unrotated width and height.
 */
export interface Binding {
  id: string;
  u: number;
  v: number;
}

export interface LineShape extends ShapeBase {
  type: 'line' | 'arrow';
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  /** Boxes an arrow is attached to (see connect.ts). Its coordinates follow them. Never set on a line. */
  start?: Binding;
  end?: Binding;
}

export interface FreehandShape extends ShapeBase, Rotatable {
  type: 'freehand';
  /** Origin; `points` are relative to it, so moving a stroke is O(1). */
  x: number;
  y: number;
  /** Flattened relative coordinates: [x0, y0, x1, y1, ...]. */
  points: number[];
}

export interface TextShape extends ShapeBase, Rotatable {
  type: 'text';
  x: number;
  y: number;
  text: string;
  fontSize: number;
}

export type Shape = BoxShape | LineShape | FreehandShape | TextShape;
export type ShapeType = Shape['type'];
export type RotatableShape = BoxShape | FreehandShape | TextShape;

/** A shape as it is created, before the board assigns id and z. */
export type NewShape =
  | Omit<BoxShape, 'id' | 'z'>
  | Omit<LineShape, 'id' | 'z'>
  | Omit<FreehandShape, 'id' | 'z'>
  | Omit<TextShape, 'id' | 'z'>;

/**
 * A shape added together with others. `ref` is what arrows in the same batch
 * call it in `start` and `end`; it is replaced by the new shape's id.
 */
export type BatchShape = NewShape & { ref?: string };

export type Tool = 'select' | 'hand' | 'rect' | 'ellipse' | 'note' | 'line' | 'arrow' | 'freehand' | 'text' | 'eraser';

export const SHAPE_TYPES: readonly ShapeType[] = ['rect', 'ellipse', 'note', 'line', 'arrow', 'freehand', 'text'];
