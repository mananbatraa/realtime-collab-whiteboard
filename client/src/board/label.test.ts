import { describe, expect, it } from 'vitest';
import { boxAt, hitTest, shapeAt } from './geometry';
import { labelBox, labelOf, layoutLabel, LABEL_FONT_SIZE, LINE_HEIGHT, MIN_LABEL_FONT_SIZE, wrapText } from './label';
import type { BoxShape } from './types';

/** Every character one unit wide, so widths below read as character counts. */
const mono = (text: string) => Array.from(text).length;

const box = (patch: Partial<BoxShape> = {}): BoxShape => ({
  id: 'b',
  type: 'note',
  x: 100,
  y: 50,
  w: 160,
  h: 160,
  z: 1,
  stroke: '#111',
  fill: '#ffec99',
  strokeWidth: 2,
  ...patch,
});

describe('wrapText', () => {
  it('wraps between words and drops the space at the wrap', () => {
    expect(wrapText('the quick brown fox', 10, mono)).toEqual(['the quick', 'brown fox']);
  });

  it('fills a line exactly', () => {
    expect(wrapText('12345 789 x', 9, mono)).toEqual(['12345 789', 'x']);
  });

  it('keeps line breaks, blank lines and indentation', () => {
    expect(wrapText('a\n\n  b c\n', 10, mono)).toEqual(['a', '', '  b c', '']);
  });

  it('breaks a word that is wider than a line and carries on after it', () => {
    expect(wrapText('go abcdefghijkl ok', 5, mono)).toEqual(['go', 'abcde', 'fghij', 'kl ok']);
  });

  it('never cuts an emoji or a combined accent in half', () => {
    const family = '👨‍👩‍👧';
    const accent = 'e\u0301';
    expect(wrapText(family.repeat(3), 5, mono)).toEqual([family, family, family]);
    expect(wrapText(accent.repeat(4), 4, mono)).toEqual([accent.repeat(2), accent.repeat(2)]);
  });

  it('always makes progress, even with no room for one character', () => {
    expect(wrapText('abc', 0, mono)).toEqual(['a', 'b', 'c']);
  });
});

describe('layoutLabel', () => {
  it('centres short text at full size', () => {
    const l = layoutLabel(box({ text: 'Hi' }))!;
    expect(l.lines).toEqual(['Hi']);
    expect(l.fontSize).toBe(LABEL_FONT_SIZE);
    expect(l.centerX).toBe(180);
    expect((l.bounds.minY + l.bounds.maxY) / 2).toBe(130);
    expect(l.baselines[0]).toBeGreaterThan(l.bounds.minY);
    expect(l.baselines[0]).toBeLessThan(l.bounds.maxY);
  });

  it('shrinks long text until it fits, and keeps it inside the box', () => {
    const shape = box({ text: 'plan the launch and tell everyone about it '.repeat(5) });
    const l = layoutLabel(shape)!;
    const area = labelBox(shape);
    expect(l.fontSize).toBeLessThan(LABEL_FONT_SIZE);
    expect(l.fontSize).toBeGreaterThan(MIN_LABEL_FONT_SIZE);
    expect(l.lines.at(-1)).not.toContain('…');
    expect(l.bounds.minX).toBeGreaterThanOrEqual(area.minX);
    expect(l.bounds.maxX).toBeLessThanOrEqual(area.maxX);
    expect(l.bounds.minY).toBeGreaterThanOrEqual(area.minY);
    expect(l.bounds.maxY).toBeLessThanOrEqual(area.maxY);
  });

  it('cuts text that is too long at the smallest size, with an ellipsis that fits', () => {
    const shape = box({ text: 'word '.repeat(400) });
    const l = layoutLabel(shape)!;
    const area = labelBox(shape);
    expect(l.fontSize).toBe(MIN_LABEL_FONT_SIZE);
    expect(l.lines.at(-1)).toMatch(/…$/);
    expect(l.lines.length * l.fontSize * LINE_HEIGHT).toBeLessThanOrEqual(area.maxY - area.minY);
    expect(l.bounds.maxX).toBeLessThanOrEqual(area.maxX);
  });

  it('gives an ellipse less room than a rectangle of the same size', () => {
    const e = labelBox(box({ type: 'ellipse' }));
    const r = labelBox(box({ type: 'rect' }));
    expect(e.maxX - e.minX).toBeLessThan(r.maxX - r.minX);
    // The corners of the text area lie inside the curve.
    expect(Math.hypot((e.maxX - 180) / 80, (e.maxY - 130) / 80)).toBeLessThan(1);
  });

  it('draws nothing without text or without room', () => {
    expect(layoutLabel(box())).toBeNull();
    expect(layoutLabel(box({ text: 'Hi', w: 10 }))).toBeNull();
    expect(layoutLabel(box({ text: 'Hi', h: 0 }))).toBeNull();
  });

  it('is computed once per shape object', () => {
    const shape = box({ text: 'Hi' });
    expect(labelOf(shape)).toBe(labelOf(shape));
  });
});

describe('hit-testing boxes with text', () => {
  const open = { type: 'rect', fill: 'transparent' } as const;

  it('hits the label of an unfilled box but not the empty space around it', () => {
    const shape = box({ ...open, text: 'Hi' });
    expect(hitTest(shape, { x: 180, y: 130 })).toBe(true);
    expect(hitTest(shape, { x: 130, y: 80 })).toBe(false);
    expect(hitTest(box(open), { x: 180, y: 130 })).toBe(false);
  });

  it('hits a note anywhere, even with its fill removed', () => {
    expect(hitTest(box({ fill: 'transparent' }), { x: 130, y: 80 })).toBe(true);
  });

  it('boxAt finds the topmost box around a point, filled or not', () => {
    const under = box({ id: 'under', type: 'rect' });
    const over = box({ id: 'over', ...open, w: 60, h: 60 });
    expect(boxAt([under, over], { x: 130, y: 80 })?.id).toBe('over');
    expect(boxAt([under, over], { x: 200, y: 150 })?.id).toBe('under');
    expect(boxAt([under, over], { x: 0, y: 0 })).toBeNull();
    expect(shapeAt([over], { x: 130, y: 80 })).toBeNull();
  });
});
