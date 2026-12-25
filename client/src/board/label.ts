import type { Bounds, BoxShape, Shape } from './types';

/**
 * Text inside boxes: sticky notes, and labels on rectangles and ellipses.
 *
 * Only the text itself is shared. Where it wraps and how far it shrinks to
 * fit is worked out here, from the shape's size, so resizing a note never has
 * to write its text, and one peer's resize merges with another's typing.
 */

export const FONT_FAMILY = 'ui-sans-serif, system-ui, sans-serif';
/** Labels are drawn at this size (board units) and shrink to fit, but not below the minimum. */
export const LABEL_FONT_SIZE = 20;
export const MIN_LABEL_FONT_SIZE = 8;
export const LINE_HEIGHT = 1.25;
/** Longest label. Keeps layout cheap whatever a peer puts in the document. */
export const MAX_LABEL = 2000;
const PADDING = 8;
/** Baseline of a line, as a share of the font size below the top of its line box. */
const BASELINE = 0.95;

/** Width of `text` at font size 1. */
export type Measure = (text: string) => number;

export interface LabelLayout {
  lines: string[];
  fontSize: number;
  /** Middle of every line, in the shape's own unrotated frame. */
  centerX: number;
  /** Baseline of each line. */
  baselines: number[];
  /** The block of text itself. */
  bounds: Bounds;
}

export function isBox(shape: Shape): shape is BoxShape {
  return shape.type === 'rect' || shape.type === 'ellipse' || shape.type === 'note';
}

const MEASURE_PX = 100;
let context: OffscreenCanvasRenderingContext2D | null | undefined;

/** Measures with the browser's fonts, or estimates where there is no canvas (tests). */
export const measureText: Measure = (text) => {
  if (context === undefined) {
    context = typeof OffscreenCanvas === 'undefined' ? null : new OffscreenCanvas(1, 1).getContext('2d');
    if (context) context.font = `${MEASURE_PX}px ${FONT_FAMILY}`;
  }
  return context ? context.measureText(text).width / MEASURE_PX : text.length * 0.6;
};

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
/** What a reader sees as characters, so an emoji or accent is never cut in half. */
const graphemes = (text: string): string[] => Array.from(segmenter.segment(text), (s) => s.segment);

/** How many leading `chars` fit in `maxWidth`: at least one, so breaking always gets somewhere. */
function fitCount(chars: readonly string[], maxWidth: number, measure: Measure): number {
  let lo = 1;
  let hi = chars.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (measure(chars.slice(0, mid).join('')) <= maxWidth) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/**
 * Greedy word wrap. Line breaks in the text are kept, spaces at a wrap are
 * dropped, and a word wider than a line is broken between characters.
 */
export function wrapText(text: string, maxWidth: number, measure: Measure = measureText): string[] {
  const out: string[] = [];
  for (const paragraph of text.split('\n')) {
    let line = '';
    for (const token of paragraph.match(/\s+|\S+/g) ?? []) {
      if (/^\s/.test(token) || measure(line + token) <= maxWidth) {
        line += token;
        continue;
      }
      if (line.trim()) out.push(line.trimEnd());
      let rest = graphemes(token);
      while (rest.length > 1 && measure(rest.join('')) > maxWidth) {
        const n = fitCount(rest, maxWidth, measure);
        out.push(rest.slice(0, n).join(''));
        rest = rest.slice(n);
      }
      line = rest.join('');
    }
    out.push(line.trimEnd());
  }
  return out;
}

/** The part of a box its text may use: inside the padding, and for an ellipse inside the curve. */
export function labelBox(shape: BoxShape): Bounds {
  const fit = shape.type === 'ellipse' ? Math.SQRT1_2 : 1;
  const w = Math.max(0, shape.w * fit - PADDING * 2);
  const h = Math.max(0, shape.h * fit - PADDING * 2);
  const minX = shape.x + (shape.w - w) / 2;
  const minY = shape.y + (shape.h - h) / 2;
  return { minX, minY, maxX: minX + w, maxY: minY + h };
}

/** Cuts the text to `count` lines, marking the cut with an ellipsis that fits. */
function clip(lines: string[], count: number, maxWidth: number, measure: Measure): string[] {
  if (lines.length <= count) return lines;
  const kept = lines.slice(0, count);
  const last = graphemes(kept[count - 1]!);
  while (last.length > 0 && measure(`${last.join('')}…`) > maxWidth) last.pop();
  kept[count - 1] = `${last.join('').trimEnd()}…`;
  return kept;
}

/**
 * Lays out a box's text: wrapped to its width and centred, at the largest
 * font size up to `LABEL_FONT_SIZE` whose lines fit its height. Text that is
 * too long even at the smallest size is cut with an ellipsis. Null when there
 * is no text, or no room for any.
 */
export function layoutLabel(shape: BoxShape, measure: Measure = measureText): LabelLayout | null {
  if (!shape.text) return null;
  const box = labelBox(shape);
  const width = box.maxX - box.minX;
  const height = box.maxY - box.minY;
  if (width < MIN_LABEL_FONT_SIZE || height < MIN_LABEL_FONT_SIZE * LINE_HEIGHT) return null;

  let fontSize = LABEL_FONT_SIZE;
  let lines = wrapText(shape.text, width / fontSize, measure);
  while (lines.length * fontSize * LINE_HEIGHT > height && fontSize > MIN_LABEL_FONT_SIZE) {
    fontSize--;
    lines = wrapText(shape.text, width / fontSize, measure);
  }
  const lineHeight = fontSize * LINE_HEIGHT;
  lines = clip(lines, Math.floor(height / lineHeight), width / fontSize, measure);

  const centerX = (box.minX + box.maxX) / 2;
  const blockHeight = lines.length * lineHeight;
  const top = (box.minY + box.maxY - blockHeight) / 2;
  const blockWidth = Math.max(...lines.map((l) => measure(l))) * fontSize;
  return {
    lines,
    fontSize,
    centerX,
    baselines: lines.map((_, i) => top + i * lineHeight + BASELINE * fontSize),
    bounds: { minX: centerX - blockWidth / 2, minY: top, maxX: centerX + blockWidth / 2, maxY: top + blockHeight },
  };
}

const layouts = new WeakMap<BoxShape, LabelLayout | null>();

/** `layoutLabel`, computed once per shape object (the board makes a new one when a shape changes). */
export function labelOf(shape: BoxShape): LabelLayout | null {
  let layout = layouts.get(shape);
  if (layout === undefined) {
    layout = layoutLabel(shape);
    layouts.set(shape, layout);
  }
  return layout;
}
