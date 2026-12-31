import { readBinding } from './connect';
import { normalizeAngle, shapeBounds, unionBounds } from './geometry';
import { MAX_LABEL } from './label';
import type { BatchShape, NewShape, Point, Shape } from './types';

/**
 * Copy and paste of shapes through the system clipboard.
 *
 * Shapes travel as plain-text JSON with a marker, so they paste between
 * boards, tabs and browsers, and pasting into a text editor shows something
 * readable. Pasted text is untrusted: anything malformed is rejected and only
 * known fields are kept, the same way the board treats a peer's shapes.
 */

export const CLIPBOARD_KIND = 'whiteboard/shapes';
export const CLIPBOARD_VERSION = 1;
/** Upper bounds that keep one paste from flooding the shared document. */
export const MAX_PASTE_SHAPES = 2000;
const MAX_POINTS = 20_000;
const MAX_TEXT = 10_000;
const MAX_STYLE_LENGTH = 64;
const MAX_REF = 128;
const MAX_COORD = 1e7;

interface ClipboardPayload {
  kind: typeof CLIPBOARD_KIND;
  version: typeof CLIPBOARD_VERSION;
  shapes: BatchShape[];
}

/** Strips board-assigned fields (id, stacking). */
function toNewShape(shape: Shape): NewShape {
  const { id: _id, z: _z, ...rest } = shape;
  return rest as NewShape;
}

/**
 * Shapes ready to be added again. Arrows keep the attachments whose box is
 * copied too; those boxes carry a `ref` for the arrows to name them by.
 */
function toBatch(shapes: readonly Shape[]): BatchShape[] {
  const ids = new Set(shapes.map((s) => s.id));
  const named = new Set<string>();
  const out = shapes.map((shape): BatchShape => {
    if (shape.type !== 'arrow') return toNewShape(shape);
    const { start, end, ...rest } = shape;
    const kept = { ...(start && ids.has(start.id) && { start }), ...(end && ids.has(end.id) && { end }) };
    for (const binding of Object.values(kept)) named.add(binding.id);
    return toNewShape({ ...rest, ...kept });
  });
  return out.map((s, i) => (named.has(shapes[i]!.id) ? { ...s, ref: shapes[i]!.id } : s));
}

export function serializeShapes(shapes: readonly Shape[]): string {
  const ordered = [...shapes].sort((a, b) => a.z - b.z || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const payload: ClipboardPayload = {
    kind: CLIPBOARD_KIND,
    version: CLIPBOARD_VERSION,
    shapes: toBatch(ordered),
  };
  return JSON.stringify(payload);
}

const isCoord = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= MAX_COORD;
const isStyle = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= MAX_STYLE_LENGTH;

function readStyle(o: Record<string, unknown>) {
  if (!isStyle(o.stroke) || !isStyle(o.fill)) return null;
  const strokeWidth = o.strokeWidth;
  if (typeof strokeWidth !== 'number' || !(strokeWidth > 0 && strokeWidth <= 100)) return null;
  return { stroke: o.stroke, fill: o.fill, strokeWidth };
}

function numbers(o: Record<string, unknown>, keys: readonly string[]): Record<string, number> | null {
  const out: Record<string, number> = {};
  for (const k of keys) {
    const v = o[k];
    if (!isCoord(v)) return null;
    out[k] = v;
  }
  return out;
}

/**
 * The optional rotation of a pasted shape: `{}` when absent or 0, the
 * normalized angle when valid, null (reject) for anything else.
 */
function readRotation(o: Record<string, unknown>): { rotation?: number } | null {
  if (o.rotation === undefined) return {};
  if (typeof o.rotation !== 'number' || !Number.isFinite(o.rotation) || Math.abs(o.rotation) > 100) return null;
  const rotation = normalizeAngle(o.rotation);
  return rotation === 0 ? {} : { rotation };
}

/** Validates one pasted shape, returning a clean copy or null. */
export function validateShape(value: unknown): NewShape | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
  const o = value as Record<string, unknown>;
  const style = readStyle(o);
  if (!style) return null;
  const rot = o.type === 'line' || o.type === 'arrow' ? {} : readRotation(o);
  if (!rot) return null;
  switch (o.type) {
    case 'rect':
    case 'ellipse':
    case 'note': {
      const n = numbers(o, ['x', 'y', 'w', 'h']);
      if (!n || n.w! < 0 || n.h! < 0) return null;
      if (o.text !== undefined && (typeof o.text !== 'string' || o.text.length > MAX_LABEL)) return null;
      const label = o.text ? { text: o.text } : {};
      return { type: o.type, x: n.x!, y: n.y!, w: n.w!, h: n.h!, ...label, ...style, ...rot };
    }
    case 'line':
    case 'arrow': {
      const n = numbers(o, ['x1', 'y1', 'x2', 'y2']);
      if (!n) return null;
      const start = o.type === 'arrow' ? readBinding(o.start) : null;
      const end = o.type === 'arrow' ? readBinding(o.end) : null;
      const ends = { ...(start && { start }), ...(end && { end }) };
      return { type: o.type, x1: n.x1!, y1: n.y1!, x2: n.x2!, y2: n.y2!, ...style, ...ends };
    }
    case 'freehand': {
      const n = numbers(o, ['x', 'y']);
      const pts = o.points;
      if (!n || !Array.isArray(pts) || pts.length < 2 || pts.length % 2 !== 0 || pts.length > MAX_POINTS * 2) {
        return null;
      }
      if (!pts.every(isCoord)) return null;
      return { type: 'freehand', x: n.x!, y: n.y!, points: [...(pts as number[])], ...style, ...rot };
    }
    case 'text': {
      const n = numbers(o, ['x', 'y', 'fontSize']);
      if (!n || typeof o.text !== 'string' || o.text.length === 0 || o.text.length > MAX_TEXT) return null;
      if (n.fontSize! <= 0 || n.fontSize! > 1000) return null;
      return { type: 'text', x: n.x!, y: n.y!, text: o.text, fontSize: n.fontSize!, ...style, ...rot };
    }
    default:
      return null;
  }
}

/**
 * Parses clipboard text. Returns null if it isn't whiteboard data at all, so
 * the caller can ignore an ordinary text paste. Invalid shapes inside valid
 * whiteboard data are skipped.
 */
export function parseClipboard(text: string): BatchShape[] | null {
  if (!text.trimStart().startsWith('{')) return null;
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof data !== 'object' || data === null) return null;
  const payload = data as Partial<ClipboardPayload>;
  if (payload.kind !== CLIPBOARD_KIND || payload.version !== CLIPBOARD_VERSION || !Array.isArray(payload.shapes)) {
    return null;
  }
  const out: BatchShape[] = [];
  for (const item of payload.shapes.slice(0, MAX_PASTE_SHAPES)) {
    const shape = validateShape(item);
    if (!shape) continue;
    const ref = (item as { ref?: unknown }).ref;
    out.push(typeof ref === 'string' && ref.length <= MAX_REF ? { ...shape, ref } : shape);
  }
  return out;
}

export function translateShape(shape: BatchShape, dx: number, dy: number): BatchShape {
  if (shape.type === 'line' || shape.type === 'arrow') {
    const l = shape as Extract<BatchShape, { x1: number }>;
    return { ...l, x1: l.x1 + dx, y1: l.y1 + dy, x2: l.x2 + dx, y2: l.y2 + dy };
  }
  const p = shape as Exclude<BatchShape, { x1: number }>;
  return { ...p, x: p.x + dx, y: p.y + dy };
}

/**
 * Where to put pasted shapes: centred on `target` (the pointer) when given,
 * otherwise shifted by `fallbackOffset` so a paste never lands exactly on
 * top of the original.
 */
export function placeShapes(shapes: readonly BatchShape[], target: Point | null, fallbackOffset: number): BatchShape[] {
  const bounds = unionBounds(shapes.map((s) => shapeBounds({ ...s, id: '', z: 0 } as Shape)));
  if (!bounds) return [];
  let dx = fallbackOffset;
  let dy = fallbackOffset;
  if (target) {
    dx = Math.round(target.x - (bounds.minX + bounds.maxX) / 2);
    dy = Math.round(target.y - (bounds.minY + bounds.maxY) / 2);
  }
  return shapes.map((s) => translateShape(s, dx, dy));
}
