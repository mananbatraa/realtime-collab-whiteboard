import { arrowHead, freehandPath, rotationTransform, shapeBounds, unionBounds } from './geometry';
import { FONT_FAMILY, labelOf } from './label';
import type { Bounds, BoxShape, Shape } from './types';

export interface ExportOptions {
  /** Space around the drawing, in board units. */
  padding?: number;
  /** Background colour; `null` for transparent. */
  background?: string | null;
}

export interface SvgExport {
  svg: string;
  width: number;
  height: number;
}

/** Escapes text for use in XML content and double-quoted attributes. */
export function escapeXml(value: string): string {
  return value.replace(/[&<>"']/g, (c) =>
    c === '&' ? '&amp;' : c === '<' ? '&lt;' : c === '>' ? '&gt;' : c === '"' ? '&quot;' : '&apos;',
  );
}

const num = (v: number) => String(Math.round(v * 100) / 100);

/**
 * Colours come from the shared document, so a peer could put anything in
 * them. Only plain colour syntax gets through; anything else falls back.
 */
const COLOR_RE = /^(#[0-9a-f]{3,8}|[a-z]+|rgba?\([\d\s.,%]+\)|hsla?\([\d\s.,%deg]+\))$/i;
const safeColor = (c: string, fallback: string) => (COLOR_RE.test(c) ? c : fallback);

function attrs(record: Record<string, string | number>): string {
  return Object.entries(record)
    .map(([k, v]) => `${k}="${typeof v === 'number' ? num(v) : escapeXml(v)}"`)
    .join(' ');
}

/** The wrapped text inside a box, or nothing. */
function labelToSvg(shape: BoxShape, color: string, turn: Record<string, string>): string {
  const label = labelOf(shape);
  if (!label) return '';
  const lines = label.lines
    .map((line, i) => `<tspan ${attrs({ x: label.centerX, y: label.baselines[i]! })}>${escapeXml(line)}</tspan>`)
    .join('');
  return `<text ${attrs({
    'font-size': label.fontSize,
    'font-family': FONT_FAMILY,
    'text-anchor': 'middle',
    fill: color,
    ...turn,
  })} xml:space="preserve">${lines}</text>`;
}

function shapeToSvg(shape: Shape): string {
  const stroke = safeColor(shape.stroke, '#1e1e1e');
  const fill = shape.fill === 'transparent' ? 'none' : safeColor(shape.fill, 'none');
  const common = {
    stroke,
    'stroke-width': shape.strokeWidth,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
  };
  const rotate = rotationTransform(shape);
  const turn: Record<string, string> = rotate ? { transform: rotate } : {};
  switch (shape.type) {
    case 'rect':
      return (
        `<rect ${attrs({ x: shape.x, y: shape.y, width: shape.w, height: shape.h, rx: 4, fill, ...common, ...turn })}/>` +
        labelToSvg(shape, stroke, turn)
      );
    case 'note':
      return (
        `<rect ${attrs({ x: shape.x, y: shape.y, width: shape.w, height: shape.h, rx: 2, fill, ...turn })}/>` +
        labelToSvg(shape, stroke, turn)
      );
    case 'ellipse':
      return `<ellipse ${attrs({
        cx: shape.x + shape.w / 2,
        cy: shape.y + shape.h / 2,
        rx: shape.w / 2,
        ry: shape.h / 2,
        fill,
        ...common,
        ...turn,
      })}/>${labelToSvg(shape, stroke, turn)}`;
    case 'line':
      return `<line ${attrs({ x1: shape.x1, y1: shape.y1, x2: shape.x2, y2: shape.y2, fill: 'none', ...common })}/>`;
    case 'arrow': {
      const head = arrowHead(shape.x1, shape.y1, shape.x2, shape.y2, 10 + shape.strokeWidth * 2);
      return (
        `<g ${attrs({ fill: 'none', ...common })}>` +
        `<line ${attrs({ x1: shape.x1, y1: shape.y1, x2: shape.x2, y2: shape.y2 })}/>` +
        `<polyline points="${head.map((p) => `${num(p.x)},${num(p.y)}`).join(' ')}"/>` +
        `</g>`
      );
    }
    case 'freehand':
      return `<path ${attrs({
        d: freehandPath(shape.points),
        transform: `${rotate ? `${rotate} ` : ''}translate(${num(shape.x)} ${num(shape.y)})`,
        fill: 'none',
        ...common,
      })}/>`;
    case 'text': {
      const lines = shape.text
        .split('\n')
        .map(
          (line, i) =>
            `<tspan ${attrs({ x: shape.x, dy: i === 0 ? 0 : shape.fontSize * 1.25 })}>${escapeXml(line) || ' '}</tspan>`,
        )
        .join('');
      return `<text ${attrs({
        x: shape.x,
        y: shape.y,
        'font-size': shape.fontSize,
        'font-family': FONT_FAMILY,
        'dominant-baseline': 'hanging',
        fill: stroke,
        ...turn,
      })} xml:space="preserve">${lines}</text>`;
    }
  }
}

/** Bounds of a shape including its stroke, so thick outlines aren't clipped. */
function paintedBounds(shape: Shape): Bounds {
  const b = shapeBounds(shape);
  const half = shape.type === 'text' || shape.type === 'note' ? 0 : shape.strokeWidth / 2;
  // Arrow heads stick out past the endpoint.
  const extra = shape.type === 'arrow' ? 10 + shape.strokeWidth * 2 : 0;
  const pad = half + extra;
  return { minX: b.minX - pad, minY: b.minY - pad, maxX: b.maxX + pad, maxY: b.maxY + pad };
}

/**
 * Renders shapes (bottom to top) as a standalone SVG document cropped to
 * the drawing. Returns null when there is nothing to export.
 */
export function exportSvg(shapes: readonly Shape[], options: ExportOptions = {}): SvgExport | null {
  const { padding = 16, background = '#ffffff' } = options;
  const bounds = unionBounds(shapes.map(paintedBounds));
  if (!bounds) return null;
  const x = bounds.minX - padding;
  const y = bounds.minY - padding;
  const width = Math.max(1, Math.ceil(bounds.maxX - bounds.minX + padding * 2));
  const height = Math.max(1, Math.ceil(bounds.maxY - bounds.minY + padding * 2));
  const bg = background ? `<rect ${attrs({ x, y, width, height, fill: safeColor(background, '#ffffff') })}/>` : '';
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" ${attrs({ width, height, viewBox: `${num(x)} ${num(y)} ${width} ${height}` })}>` +
    bg +
    shapes.map(shapeToSvg).join('') +
    `</svg>`;
  return { svg, width, height };
}

/** File name for an export, e.g. `whiteboard-team-sync-2026-11-26.svg`. */
export function exportFileName(room: string, ext: 'svg' | 'png', now: Date = new Date()): string {
  const day = now.toISOString().slice(0, 10);
  return `whiteboard-${room}-${day}.${ext}`;
}
