import { describe, expect, it } from 'vitest';
import { escapeXml, exportFileName, exportSvg } from './exportSvg';
import type { Shape } from './types';

const style = { stroke: '#1e1e1e', fill: 'transparent', strokeWidth: 2, z: 1 };

function parse(svg: string): Document {
  const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
  expect(doc.querySelector('parsererror')).toBeNull();
  return doc;
}

describe('exportSvg', () => {
  it('returns null for an empty board', () => {
    expect(exportSvg([])).toBeNull();
  });

  it('crops to the drawing plus padding and stroke', () => {
    const shapes: Shape[] = [{ id: 'a', type: 'rect', x: 100, y: 200, w: 50, h: 30, ...style }];
    const out = exportSvg(shapes, { padding: 10 })!;
    // 50 wide + 2 * (1 half-stroke) + 2 * 10 padding.
    expect(out.width).toBe(72);
    expect(out.height).toBe(52);
    const root = parse(out.svg).documentElement;
    expect(root.getAttribute('viewBox')).toBe('89 189 72 52');
    expect(root.getAttribute('xmlns')).toBe('http://www.w3.org/2000/svg');
  });

  it('renders every shape type in z order', () => {
    const shapes: Shape[] = [
      { id: '1', type: 'rect', x: 0, y: 0, w: 10, h: 10, ...style, fill: '#a5d8ff' },
      { id: '2', type: 'ellipse', x: 20, y: 0, w: 10, h: 10, ...style },
      { id: '3', type: 'line', x1: 0, y1: 20, x2: 30, y2: 20, ...style },
      { id: '4', type: 'arrow', x1: 0, y1: 30, x2: 30, y2: 30, ...style },
      { id: '5', type: 'freehand', x: 0, y: 40, points: [0, 0, 5, 5, 10, 0], ...style },
      { id: '6', type: 'text', x: 0, y: 50, text: 'one\ntwo', fontSize: 16, ...style },
    ];
    const doc = parse(exportSvg(shapes, { background: null })!.svg);
    const tags = [...doc.documentElement.children].map((c) => c.tagName);
    expect(tags).toEqual(['rect', 'ellipse', 'line', 'g', 'path', 'text']);
    expect(doc.querySelector('rect')!.getAttribute('fill')).toBe('#a5d8ff');
    expect(doc.querySelector('ellipse')!.getAttribute('fill')).toBe('none');
    expect(doc.querySelector('g polyline')).not.toBeNull();
    expect(doc.querySelector('path')!.getAttribute('transform')).toBe('translate(0 40)');
    expect([...doc.querySelectorAll('tspan')].map((t) => t.textContent)).toEqual(['one', 'two']);
  });

  it('adds a background rect unless disabled', () => {
    const shapes: Shape[] = [{ id: 'a', type: 'rect', x: 0, y: 0, w: 10, h: 10, ...style }];
    const withBg = parse(exportSvg(shapes)!.svg);
    expect(withBg.querySelectorAll('rect')).toHaveLength(2);
    expect(withBg.querySelector('rect')!.getAttribute('fill')).toBe('#ffffff');
    expect(parse(exportSvg(shapes, { background: null })!.svg).querySelectorAll('rect')).toHaveLength(1);
  });

  it('escapes text so a peer cannot inject markup', () => {
    const shapes: Shape[] = [
      { id: 'a', type: 'text', x: 0, y: 0, text: '<script>alert(1)</script> & "q"', fontSize: 16, ...style },
    ];
    const out = exportSvg(shapes)!.svg;
    expect(out).not.toContain('<script>');
    const doc = parse(out);
    expect(doc.querySelector('script')).toBeNull();
    expect(doc.querySelector('tspan')!.textContent).toBe('<script>alert(1)</script> & "q"');
  });

  it('replaces colours that are not plain colour syntax', () => {
    const shapes: Shape[] = [
      { id: 'a', type: 'rect', x: 0, y: 0, w: 10, h: 10, ...style, stroke: 'url(javascript:x)', fill: '"/><x a="' },
    ];
    const doc = parse(exportSvg(shapes, { background: null })!.svg);
    const rect = doc.querySelector('rect')!;
    expect(rect.getAttribute('stroke')).toBe('#1e1e1e');
    expect(rect.getAttribute('fill')).toBe('none');
    expect(doc.querySelector('x')).toBeNull();
  });

  it('includes arrow heads in the bounds', () => {
    const shapes: Shape[] = [{ id: 'a', type: 'arrow', x1: 0, y1: 0, x2: 100, y2: 0, ...style }];
    const out = exportSvg(shapes, { padding: 0 })!;
    expect(out.height).toBeGreaterThanOrEqual(28);
  });
});

describe('helpers', () => {
  it('escapes XML special characters', () => {
    expect(escapeXml(`<a href="x">'&'</a>`)).toBe('&lt;a href=&quot;x&quot;&gt;&apos;&amp;&apos;&lt;/a&gt;');
  });

  it('names export files after the room and date', () => {
    expect(exportFileName('team-sync', 'png', new Date('2026-11-26T12:00:00Z'))).toBe(
      'whiteboard-team-sync-2026-11-26.png',
    );
  });
});

describe('text in boxes', () => {
  const note: Shape = {
    id: 'n',
    type: 'note',
    x: 0,
    y: 0,
    w: 160,
    h: 160,
    z: 1,
    stroke: '#111111',
    fill: '#ffec99',
    strokeWidth: 8,
    text: 'ship <b>the</b> thing on friday',
  };

  it('exports the wrapped, escaped lines, and no outline around a note', () => {
    const { svg } = exportSvg([note])!;
    const doc = new DOMParser().parseFromString(svg, 'image/svg+xml');
    const lines = [...doc.querySelectorAll('tspan')].map((t) => t.textContent);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join(' ')).toBe(note.text);
    expect(doc.querySelector('text')!.getAttribute('text-anchor')).toBe('middle');
    const rect = doc.querySelectorAll('rect')[1]!;
    expect(rect.getAttribute('fill')).toBe('#ffec99');
    expect(rect.hasAttribute('stroke')).toBe(false);
  });

  it('turns the text with its box', () => {
    const { svg } = exportSvg([{ ...note, rotation: Math.PI / 2 }])!;
    expect(svg.match(/transform="rotate\(90 80 80\)"/g)).toHaveLength(2);
  });
});
