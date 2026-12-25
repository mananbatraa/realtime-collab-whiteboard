import { isBox, labelOf } from './label';
import type { Bounds, BoxShape, FreehandShape, Point, RotatableShape, Shape } from './types';

export function normalizeRect(a: Point, b: Point): { x: number; y: number; w: number; h: number } {
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    w: Math.abs(b.x - a.x),
    h: Math.abs(b.y - a.y),
  };
}

/** Rough text box: good enough for hit-testing and selection outlines. */
export function textSize(text: string, fontSize: number): { w: number; h: number } {
  const lines = text.split('\n');
  const longest = Math.max(1, ...lines.map((l) => l.length));
  return { w: longest * fontSize * 0.6, h: lines.length * fontSize * 1.25 };
}

export function isRotatable(shape: Shape): shape is RotatableShape {
  return shape.type !== 'line' && shape.type !== 'arrow';
}

/** The shape's rotation in radians (0 for lines, arrows and unrotated shapes). */
export function rotationOf(shape: Shape): number {
  return isRotatable(shape) && shape.rotation ? shape.rotation : 0;
}

/** Wraps an angle into (-PI, PI], so repeated rotation never grows without bound. */
export function normalizeAngle(angle: number): number {
  const turn = Math.PI * 2;
  let a = angle % turn;
  if (a <= -Math.PI) a += turn;
  else if (a > Math.PI) a -= turn;
  // Clean up float noise so a full turn reads as exactly 0.
  return Math.abs(a) < 1e-9 ? 0 : a;
}

export function rotatePoint(p: Point, center: Point, angle: number): Point {
  if (angle === 0) return p;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const dx = p.x - center.x;
  const dy = p.y - center.y;
  return { x: center.x + dx * cos - dy * sin, y: center.y + dx * sin + dy * cos };
}

export function boundsCenter(b: Bounds): Point {
  return { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 };
}

/** Bounds of the shape as if it were not rotated (its own frame). */
export function localBounds(shape: Shape): Bounds {
  switch (shape.type) {
    case 'rect':
    case 'ellipse':
    case 'note':
      return { minX: shape.x, minY: shape.y, maxX: shape.x + shape.w, maxY: shape.y + shape.h };
    case 'line':
    case 'arrow':
      return {
        minX: Math.min(shape.x1, shape.x2),
        minY: Math.min(shape.y1, shape.y2),
        maxX: Math.max(shape.x1, shape.x2),
        maxY: Math.max(shape.y1, shape.y2),
      };
    case 'freehand': {
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (let i = 0; i + 1 < shape.points.length; i += 2) {
        const px = shape.points[i]!;
        const py = shape.points[i + 1]!;
        if (px < minX) minX = px;
        if (py < minY) minY = py;
        if (px > maxX) maxX = px;
        if (py > maxY) maxY = py;
      }
      if (minX === Infinity) return { minX: shape.x, minY: shape.y, maxX: shape.x, maxY: shape.y };
      return { minX: shape.x + minX, minY: shape.y + minY, maxX: shape.x + maxX, maxY: shape.y + maxY };
    }
    case 'text': {
      const { w, h } = textSize(shape.text, shape.fontSize);
      return { minX: shape.x, minY: shape.y, maxX: shape.x + w, maxY: shape.y + h };
    }
  }
}

/** The point a shape rotates about: the centre of its unrotated bounds. */
export function shapeCenter(shape: Shape): Point {
  return boundsCenter(localBounds(shape));
}

/** The four corners of the shape's own box, in board coordinates (nw, ne, se, sw). */
export function shapeCorners(shape: Shape): Point[] {
  const b = localBounds(shape);
  const r = rotationOf(shape);
  const c = boundsCenter(b);
  return [
    { x: b.minX, y: b.minY },
    { x: b.maxX, y: b.minY },
    { x: b.maxX, y: b.maxY },
    { x: b.minX, y: b.maxY },
  ].map((p) => rotatePoint(p, c, r));
}

/** Axis-aligned bounds in board coordinates, accounting for rotation. */
export function shapeBounds(shape: Shape): Bounds {
  if (rotationOf(shape) === 0) return localBounds(shape);
  const xs: number[] = [];
  const ys: number[] = [];
  for (const p of shapeCorners(shape)) {
    xs.push(p.x);
    ys.push(p.y);
  }
  return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
}

/** SVG `transform` value that draws a shape at its rotation, or undefined when unrotated. */
export function rotationTransform(shape: Shape): string | undefined {
  const r = rotationOf(shape);
  if (r === 0) return undefined;
  const c = shapeCenter(shape);
  const f = (v: number) => Math.round(v * 1000) / 1000;
  return `rotate(${f((r * 180) / Math.PI)} ${f(c.x)} ${f(c.y)})`;
}

export function unionBounds(list: Bounds[]): Bounds | null {
  if (list.length === 0) return null;
  return list.reduce((acc, b) => ({
    minX: Math.min(acc.minX, b.minX),
    minY: Math.min(acc.minY, b.minY),
    maxX: Math.max(acc.maxX, b.maxX),
    maxY: Math.max(acc.maxY, b.maxY),
  }));
}

export function boundsIntersect(a: Bounds, b: Bounds): boolean {
  return a.minX <= b.maxX && a.maxX >= b.minX && a.minY <= b.maxY && a.maxY >= b.minY;
}

/** Distance from p to the segment a-b. */
export function distanceToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSq = dx * dx + dy * dy;
  if (lengthSq === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSq));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function freehandHit(shape: FreehandShape, p: Point, tolerance: number): boolean {
  const pts = shape.points;
  if (pts.length === 2) return Math.hypot(p.x - shape.x - pts[0]!, p.y - shape.y - pts[1]!) <= tolerance;
  for (let i = 0; i + 3 < pts.length; i += 2) {
    const a = { x: shape.x + pts[i]!, y: shape.y + pts[i + 1]! };
    const b = { x: shape.x + pts[i + 2]!, y: shape.y + pts[i + 3]! };
    if (distanceToSegment(p, a, b) <= tolerance) return true;
  }
  return false;
}

/**
 * Whether `p` touches the shape. Filled shapes hit anywhere inside; outlines
 * and strokes hit within `tolerance` (plus half the stroke width) of the line.
 */
export function hitTest(shape: Shape, point: Point, tolerance = 4): boolean {
  // Test rotated shapes in their own frame: turn the point back instead.
  const r = rotationOf(shape);
  const p = r === 0 ? point : rotatePoint(point, shapeCenter(shape), -r);
  const tol = tolerance + shape.strokeWidth / 2;
  const filled = shape.type === 'note' || (shape.fill !== 'transparent' && shape.fill !== 'none');
  // The text in an unfilled box can be grabbed too.
  if (!filled && isBox(shape)) {
    const b = labelOf(shape)?.bounds;
    if (b && p.x >= b.minX && p.x <= b.maxX && p.y >= b.minY && p.y <= b.maxY) return true;
  }
  switch (shape.type) {
    case 'rect':
    case 'note': {
      const inside =
        p.x >= shape.x - tol &&
        p.x <= shape.x + shape.w + tol &&
        p.y >= shape.y - tol &&
        p.y <= shape.y + shape.h + tol;
      if (!inside) return false;
      if (filled) return true;
      const innerX = p.x > shape.x + tol && p.x < shape.x + shape.w - tol;
      const innerY = p.y > shape.y + tol && p.y < shape.y + shape.h - tol;
      return !(innerX && innerY);
    }
    case 'ellipse': {
      const rx = shape.w / 2;
      const ry = shape.h / 2;
      const cx = shape.x + rx;
      const cy = shape.y + ry;
      const norm = (dx: number, dy: number, ax: number, ay: number) =>
        ax <= 0 || ay <= 0 ? Infinity : (dx * dx) / (ax * ax) + (dy * dy) / (ay * ay);
      const dx = p.x - cx;
      const dy = p.y - cy;
      const outer = norm(dx, dy, rx + tol, ry + tol) <= 1;
      if (!outer) return false;
      if (filled) return true;
      return norm(dx, dy, rx - tol, ry - tol) >= 1;
    }
    case 'line':
    case 'arrow':
      return distanceToSegment(p, { x: shape.x1, y: shape.y1 }, { x: shape.x2, y: shape.y2 }) <= tol;
    case 'freehand':
      return freehandHit(shape, p, tol);
    case 'text': {
      const b = localBounds(shape);
      return p.x >= b.minX && p.x <= b.maxX && p.y >= b.minY && p.y <= b.maxY;
    }
  }
}

/** Topmost shape under `p` (shapes are given bottom-to-top). */
export function shapeAt(shapes: readonly Shape[], p: Point, tolerance = 4): Shape | null {
  for (let i = shapes.length - 1; i >= 0; i--) {
    const s = shapes[i]!;
    if (hitTest(s, p, tolerance)) return s;
  }
  return null;
}

/** Topmost box with `p` anywhere inside it, filled or not: where a double-click writes. */
export function boxAt(shapes: readonly Shape[], p: Point): BoxShape | null {
  for (let i = shapes.length - 1; i >= 0; i--) {
    const s = shapes[i]!;
    if (isBox(s) && hitTest({ ...s, fill: '#fff' }, p, 0)) return s;
  }
  return null;
}

/** Shapes whose bounds intersect the marquee from `a` to `b`. */
export function shapesInMarquee(shapes: readonly Shape[], a: Point, b: Point): Shape[] {
  const r = normalizeRect(a, b);
  const box: Bounds = { minX: r.x, minY: r.y, maxX: r.x + r.w, maxY: r.y + r.h };
  return shapes.filter((s) => boundsIntersect(box, shapeBounds(s)));
}

/**
 * Ramer-Douglas-Peucker simplification of a flattened point list. Freehand
 * strokes capture many near-collinear points; dropping them shrinks the
 * document (and every sync message) without visible change.
 */
export function simplifyPoints(points: readonly number[], epsilon = 0.75): number[] {
  const n = points.length / 2;
  if (n <= 2) return points.slice();
  const keep = new Uint8Array(n);
  keep[0] = 1;
  keep[n - 1] = 1;
  const stack: Array<[number, number]> = [[0, n - 1]];
  const pt = (i: number): Point => ({ x: points[i * 2]!, y: points[i * 2 + 1]! });
  while (stack.length) {
    const [start, end] = stack.pop()!;
    let maxDist = 0;
    let index = -1;
    for (let i = start + 1; i < end; i++) {
      const d = distanceToSegment(pt(i), pt(start), pt(end));
      if (d > maxDist) {
        maxDist = d;
        index = i;
      }
    }
    if (index !== -1 && maxDist > epsilon) {
      keep[index] = 1;
      stack.push([start, index], [index, end]);
    }
  }
  const out: number[] = [];
  for (let i = 0; i < n; i++) if (keep[i]) out.push(points[i * 2]!, points[i * 2 + 1]!);
  return out;
}

/**
 * Smooth SVG path through a stroke: quadratic curves via the midpoints of
 * consecutive points, which looks hand-drawn instead of jagged.
 */
export function freehandPath(points: readonly number[]): string {
  const n = points.length / 2;
  if (n === 0) return '';
  const f = (v: number) => Math.round(v * 100) / 100;
  const x = (i: number) => f(points[i * 2]!);
  const y = (i: number) => f(points[i * 2 + 1]!);
  if (n === 1) return `M ${x(0)} ${y(0)} l 0.01 0`;
  if (n === 2) return `M ${x(0)} ${y(0)} L ${x(1)} ${y(1)}`;
  let d = `M ${x(0)} ${y(0)}`;
  for (let i = 1; i < n - 1; i++) {
    const mx = f((points[i * 2]! + points[(i + 1) * 2]!) / 2);
    const my = f((points[i * 2 + 1]! + points[(i + 1) * 2 + 1]!) / 2);
    d += ` Q ${x(i)} ${y(i)} ${mx} ${my}`;
  }
  d += ` L ${x(n - 1)} ${y(n - 1)}`;
  return d;
}

/** Points of the arrow head at (x2, y2). */
export function arrowHead(x1: number, y1: number, x2: number, y2: number, size: number): Point[] {
  const angle = Math.atan2(y2 - y1, x2 - x1);
  const spread = Math.PI / 7;
  return [
    { x: x2 - size * Math.cos(angle - spread), y: y2 - size * Math.sin(angle - spread) },
    { x: x2, y: y2 },
    { x: x2 - size * Math.cos(angle + spread), y: y2 - size * Math.sin(angle + spread) },
  ];
}
