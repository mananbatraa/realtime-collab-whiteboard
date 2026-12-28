import * as Y from 'yjs';
import { normalizeAngle, simplifyPoints } from './geometry';
import { MAX_LABEL } from './label';
import type { PatchSet, ResizePatch } from './resize';
import type { NewShape, Shape, ShapeStyle } from './types';

/**
 * Transaction origin for edits made by this client. The UndoManager only
 * tracks this origin, so undo/redo never reverts somebody else's work.
 */
export const LOCAL_ORIGIN = Symbol('local-user');

type YShape = Y.Map<unknown>;

const NUMBER_FIELDS: Record<Shape['type'], readonly string[]> = {
  rect: ['x', 'y', 'w', 'h'],
  ellipse: ['x', 'y', 'w', 'h'],
  note: ['x', 'y', 'w', 'h'],
  line: ['x1', 'y1', 'x2', 'y2'],
  arrow: ['x1', 'y1', 'x2', 'y2'],
  freehand: ['x', 'y'],
  text: ['x', 'y', 'fontSize'],
};

/** Shapes that can carry an optional `rotation` field. */
const ROTATABLE: ReadonlySet<string> = new Set(['rect', 'ellipse', 'note', 'freehand', 'text']);

const isFiniteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

/** Number fields a resize or rotation may write on a shape of this type. */
function geometryFields(type: unknown): readonly string[] {
  const fields = NUMBER_FIELDS[type as Shape['type']] ?? [];
  return ROTATABLE.has(type as string) ? [...fields, 'rotation'] : fields;
}

/**
 * Reads a shape out of its Y.Map. Returns null for anything malformed, so a
 * buggy or malicious peer can't crash every other client's renderer.
 */
export function readShape(id: string, m: YShape): Shape | null {
  const type = m.get('type');
  if (typeof type !== 'string' || !(type in NUMBER_FIELDS)) return null;
  const t = type as Shape['type'];
  const out: Record<string, unknown> = {
    id,
    type: t,
    z: isFiniteNumber(m.get('z')) ? m.get('z') : 0,
    stroke: typeof m.get('stroke') === 'string' ? m.get('stroke') : '#1e1e1e',
    fill: typeof m.get('fill') === 'string' ? m.get('fill') : 'transparent',
    strokeWidth: isFiniteNumber(m.get('strokeWidth')) ? m.get('strokeWidth') : 2,
  };
  for (const field of NUMBER_FIELDS[t]) {
    const v = m.get(field);
    if (!isFiniteNumber(v)) return null;
    out[field] = v;
  }
  if (ROTATABLE.has(t)) {
    // Optional; anything that isn't a finite number reads as unrotated.
    const rotation = m.get('rotation');
    if (isFiniteNumber(rotation)) {
      const r = normalizeAngle(rotation);
      if (r !== 0) out.rotation = r;
    }
  }
  if (t === 'freehand') {
    const pts = m.get('points');
    if (!(pts instanceof Y.Array)) return null;
    const arr = pts.toArray();
    if (!arr.every(isFiniteNumber) || arr.length < 2) return null;
    out.points = arr.length % 2 === 0 ? arr : arr.slice(0, -1);
  }
  if (t === 'text') {
    const text = m.get('text');
    if (typeof text !== 'string') return null;
    out.text = text;
  }
  if (t === 'rect' || t === 'ellipse' || t === 'note') {
    // Optional; anything that isn't text reads as no label.
    const text = m.get('text');
    if (typeof text === 'string' && text !== '') out.text = text.slice(0, MAX_LABEL);
  }
  return out as unknown as Shape;
}

function newId(): string {
  return typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export type ShapePatch = Partial<Omit<Shape, 'id' | 'type' | 'points'>> & Record<string, unknown>;

/**
 * The whiteboard document model, on top of a Y.Doc.
 *
 * Layout: `doc.getMap('shapes')` maps shape id -> Y.Map of fields. Each shape
 * being its own Y.Map means concurrent edits to different properties of the
 * same shape (one user moves it, another recolours it) both survive. Stacking
 * uses a numeric `z` on each shape instead of a shared ordered list, so two
 * users reordering at once can't conflict; ties break by id.
 */
export class Board {
  readonly shapes: Y.Map<YShape>;
  readonly undoManager: Y.UndoManager;
  /** The sorted list handed out by `getShapes`, until something changes. */
  private cache: Shape[] | null = null;
  /** Every shape as last read (null = malformed). Only shapes that change are read again. */
  private readonly read = new Map<string, Shape | null>();
  private readonly listeners = new Set<() => void>();

  constructor(readonly doc: Y.Doc) {
    this.shapes = doc.getMap<YShape>('shapes');
    this.undoManager = new Y.UndoManager(this.shapes, {
      trackedOrigins: new Set([LOCAL_ORIGIN]),
      captureTimeout: 400,
    });
    this.shapes.observeDeep((events) => {
      this.cache = null;
      for (const event of events) {
        // An event on the top-level map names the shapes added, replaced or
        // deleted; one from deeper starts its path with the shape's id.
        if (event instanceof Y.YMapEvent && event.target === this.shapes) {
          for (const id of event.keysChanged) this.read.delete(id as string);
        } else {
          this.read.delete(event.path[0] as string);
        }
      }
      this.listeners.forEach((l) => l());
    });
    // Undo/redo availability changes without the shapes changing (e.g. a
    // capture boundary), so notify on stack changes too.
    const notify = () => this.listeners.forEach((l) => l());
    this.undoManager.on('stack-item-added', notify);
    this.undoManager.on('stack-item-popped', notify);
    this.undoManager.on('stack-cleared', notify);
  }

  /** Subscribe to any change; returns an unsubscribe function. */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /**
   * All valid shapes, bottom to top. Cached until the next change, and a
   * shape that didn't change keeps its object identity, so dragging one shape
   * on a big board re-renders that shape and not the whole board.
   */
  getShapes = (): Shape[] => {
    if (!this.cache) {
      const list: Shape[] = [];
      this.shapes.forEach((m, id) => {
        let s = this.read.get(id);
        if (s === undefined) {
          s = readShape(id, m);
          this.read.set(id, s);
        }
        if (s) list.push(s);
      });
      list.sort((a, b) => a.z - b.z || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      this.cache = list;
    }
    return this.cache;
  };

  getShape(id: string): Shape | null {
    const m = this.shapes.get(id);
    return m ? readShape(id, m) : null;
  }

  private topZ(): number {
    let max = 0;
    this.shapes.forEach((m) => {
      const z = m.get('z');
      if (isFiniteNumber(z) && z > max) max = z;
    });
    return max;
  }

  private transact(fn: () => void): void {
    this.doc.transact(fn, LOCAL_ORIGIN);
  }

  private insert(shape: NewShape, id: string, z: number): void {
    const m = new Y.Map<unknown>();
    for (const [key, value] of Object.entries(shape)) {
      if (key === 'points') {
        const arr = new Y.Array<number>();
        arr.push(value as number[]);
        m.set('points', arr);
      } else {
        m.set(key, value);
      }
    }
    m.set('z', z);
    this.shapes.set(id, m);
  }

  /** Adds a shape on top of the stack and returns its id. */
  addShape(shape: NewShape, id: string = newId()): string {
    this.transact(() => this.insert(shape, id, this.topZ() + 1));
    return id;
  }

  /**
   * Adds several shapes on top of the stack in one transaction, keeping their
   * order (first = lowest). Used by paste; returns the new ids.
   */
  addShapes(shapes: readonly NewShape[]): string[] {
    const ids = shapes.map(() => newId());
    if (shapes.length === 0) return ids;
    this.transact(() => {
      let z = this.topZ();
      shapes.forEach((shape, i) => this.insert(shape, ids[i]!, ++z));
    });
    return ids;
  }

  /** Sets fields on a shape; unknown ids are ignored (it may have been deleted by a peer). */
  updateShape(id: string, patch: ShapePatch): void {
    const m = this.shapes.get(id);
    if (!m) return;
    this.transact(() => {
      for (const [key, value] of Object.entries(patch)) {
        if (key === 'id' || key === 'type' || key === 'points') continue;
        if (value !== undefined && m.get(key) !== value) m.set(key, value);
      }
    });
  }

  /** Appends points (absolute board coordinates) to a freehand stroke. */
  appendPoints(id: string, absolute: readonly number[]): void {
    const m = this.shapes.get(id);
    const pts = m?.get('points');
    if (!m || !(pts instanceof Y.Array)) return;
    const ox = m.get('x') as number;
    const oy = m.get('y') as number;
    const rel: number[] = [];
    for (let i = 0; i + 1 < absolute.length; i += 2) rel.push(absolute[i]! - ox, absolute[i + 1]! - oy);
    this.transact(() => pts.push(rel));
  }

  /** Replaces a finished stroke's points with a simplified version. */
  simplifyStroke(id: string, epsilon = 0.75): void {
    const m = this.shapes.get(id);
    const pts = m?.get('points');
    if (!(pts instanceof Y.Array)) return;
    const current = pts.toArray() as number[];
    const simplified = simplifyPoints(current, epsilon);
    if (simplified.length === current.length) return;
    this.transact(() => {
      pts.delete(0, pts.length);
      pts.push(simplified);
    });
  }

  /**
   * Applies a resize or rotation patch (see `resizeShape`). A `points` entry
   * replaces a freehand stroke's points in the same transaction, so peers
   * never see the stroke at its new origin with its old scale.
   */
  resizeShape(id: string, patch: ResizePatch): void {
    this.applyPatches(new Map([[id, patch]]));
  }

  /**
   * Applies geometry patches to several shapes in one transaction (a group
   * resize or rotation), so peers see the whole group change at once. Only
   * geometry fields are written, so a peer's concurrent recolour survives;
   * shapes a peer deleted meanwhile are skipped.
   */
  applyPatches(patches: PatchSet): void {
    if (patches.size === 0) return;
    this.transact(() => {
      for (const [id, patch] of patches) {
        const m = this.shapes.get(id);
        if (!m) continue;
        const { points, ...fields } = patch;
        const allowed = geometryFields(m.get('type'));
        for (const [key, value] of Object.entries(fields)) {
          if (!isFiniteNumber(value) || !allowed.includes(key)) continue;
          if (m.get(key) !== value) m.set(key, value);
        }
        const pts = m.get('points');
        if (points && pts instanceof Y.Array && points.every(isFiniteNumber)) {
          pts.delete(0, pts.length);
          pts.push(points);
        }
      }
    });
  }

  moveShapes(ids: Iterable<string>, dx: number, dy: number): void {
    if (dx === 0 && dy === 0) return;
    this.transact(() => {
      for (const id of ids) {
        const m = this.shapes.get(id);
        const type = m?.get('type');
        if (!m) continue;
        const shift = (key: string, d: number) => {
          const v = m.get(key);
          if (isFiniteNumber(v)) m.set(key, v + d);
        };
        if (type === 'line' || type === 'arrow') {
          shift('x1', dx);
          shift('y1', dy);
          shift('x2', dx);
          shift('y2', dy);
        } else {
          shift('x', dx);
          shift('y', dy);
        }
      }
    });
  }

  setStyle(ids: Iterable<string>, style: Partial<ShapeStyle>): void {
    this.transact(() => {
      for (const id of ids) this.updateShape(id, style);
    });
  }

  deleteShapes(ids: Iterable<string>): void {
    this.transact(() => {
      for (const id of ids) this.shapes.delete(id);
    });
  }

  /** Copies shapes, offset by (dx, dy). Returns the new ids. */
  duplicate(ids: Iterable<string>, dx = 16, dy = 16): string[] {
    const created: string[] = [];
    this.transact(() => {
      for (const id of ids) {
        const s = this.getShape(id);
        if (!s) continue;
        const { id: _id, z: _z, ...rest } = s;
        const copyId = this.addShape(rest as NewShape);
        this.moveShapes([copyId], dx, dy);
        created.push(copyId);
      }
    });
    return created;
  }

  bringToFront(ids: Iterable<string>): void {
    this.transact(() => {
      let z = this.topZ();
      for (const id of ids) this.shapes.get(id)?.set('z', ++z);
    });
  }

  sendToBack(ids: Iterable<string>): void {
    this.transact(() => {
      let min = Infinity;
      this.shapes.forEach((m) => {
        const z = m.get('z');
        if (isFiniteNumber(z) && z < min) min = z;
      });
      let z = (min === Infinity ? 0 : min) - 1;
      for (const id of ids) this.shapes.get(id)?.set('z', z--);
    });
  }

  /**
   * Makes the board match `target` (e.g. a saved version) in one local
   * transaction, so it is a single undo step and syncs like any other edit.
   *
   * Only the differences are written: shapes missing from `target` are
   * deleted, missing ones are re-created under their old id, and fields that
   * differ are set. Untouched shapes stay the same Yjs objects, so a peer who
   * is editing one of them right now doesn't lose that edit.
   */
  restore(target: readonly Shape[]): { added: number; removed: number; changed: number } {
    const result = { added: 0, removed: 0, changed: 0 };
    const wanted = new Map(target.map((s) => [s.id, s]));
    this.transact(() => {
      for (const id of [...this.shapes.keys()]) {
        if (!wanted.has(id)) {
          this.shapes.delete(id);
          result.removed++;
        }
      }
      for (const shape of target) {
        const { id, z, ...fields } = shape;
        const m = this.shapes.get(id);
        const current = m ? readShape(id, m) : null;
        if (!m || !current || current.type !== shape.type) {
          if (m) this.shapes.delete(id);
          this.insert(fields as NewShape, id, z);
          if (m) result.changed++;
          else result.added++;
          continue;
        }
        let changed = false;
        // Fields the version doesn't have (say, a rotation added since) go.
        for (const key of [...m.keys()]) {
          if (key === 'type' || key === 'z' || key in fields) continue;
          // A stored rotation of 0 or an empty label already reads as absent: not a change.
          if (key in current) changed = true;
          m.delete(key);
        }
        for (const [key, value] of Object.entries({ ...fields, z })) {
          if (key === 'points') {
            const pts = m.get('points') as Y.Array<number>;
            const next = value as number[];
            const old = pts.toArray();
            if (old.length !== next.length || old.some((v, i) => v !== next[i])) {
              pts.delete(0, pts.length);
              pts.push(next);
              changed = true;
            }
          } else if (m.get(key) !== value) {
            m.set(key, value);
            changed = true;
          }
        }
        if (changed) result.changed++;
      }
    });
    return result;
  }

  clear(): void {
    this.transact(() => this.shapes.clear());
  }

  /** Ends the current undo capture group so the next edit is its own step. */
  checkpoint(): void {
    this.undoManager.stopCapturing();
  }

  undo(): void {
    this.undoManager.undo();
  }

  redo(): void {
    this.undoManager.redo();
  }

  get canUndo(): boolean {
    return this.undoManager.canUndo();
  }

  get canRedo(): boolean {
    return this.undoManager.canRedo();
  }

  destroy(): void {
    this.undoManager.destroy();
    this.listeners.clear();
  }
}
