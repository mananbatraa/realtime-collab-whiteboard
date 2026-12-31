/**
 * What one pointer move of a drag costs the document model on large boards:
 * write the new position, then read the shape list back for rendering. Run
 * with `npm run bench --workspace client` (not part of `npm test`).
 */
import { Bench } from 'tinybench';
import { it } from 'vitest';
import * as Y from 'yjs';
import { Board } from './board';
import type { BatchShape, NewShape } from './types';

/** Mostly boxes, with a 60-point pen stroke in every tenth place. */
function shapes(n: number): NewShape[] {
  const style = { stroke: '#000', fill: 'none', strokeWidth: 2 };
  return Array.from({ length: n }, (_, i): NewShape => {
    const at = { x: (i % 250) * 37, y: Math.floor(i / 250) * 41 };
    if (i % 10 !== 0) return { type: 'rect', ...at, w: 20, h: 20, ...style };
    return { type: 'freehand', ...at, points: Array.from({ length: 120 }, (_, k) => k), ...style };
  });
}

/** Every shape a box, with an attached arrow between each pair of neighbours. */
function diagram(n: number): BatchShape[] {
  const style = { stroke: '#000', fill: 'none', strokeWidth: 2 };
  const boxes = Array.from({ length: n / 2 }, (_, i): BatchShape => {
    return { type: 'rect', x: (i % 250) * 80, y: Math.floor(i / 250) * 80, w: 40, h: 40, ref: `${i}`, ...style };
  });
  const arrows = boxes.map((_, i): BatchShape => {
    const [start, end] = [i, (i + 1) % boxes.length].map((at) => ({ id: `${at}`, u: 0.5, v: 0.5 }));
    return { type: 'arrow', x1: 0, y1: 0, x2: 0, y2: 0, start, end, ...style };
  });
  return [...boxes, ...arrows];
}

it('board drag benchmark', async () => {
  const rows: Record<string, string>[] = [];
  for (const [n, kind] of [
    [1_000, 'mixed'],
    [10_000, 'mixed'],
    [1_000, 'half attached arrows'],
    [10_000, 'half attached arrows'],
  ] as const) {
    const board = new Board(new Y.Doc());
    const [first] = board.addShapes(kind === 'mixed' ? shapes(n) : diagram(n));
    board.getShapes();
    let kept = 0;
    const b = new Bench({ time: 1000 });
    b.add('move', () => {
      const before = board.getShapes();
      board.moveShapes([first!], 1, 0);
      const after = board.getShapes();
      kept = after.filter((s, i) => s === before[i]).length;
    });
    await b.run();
    const result = b.getTask('move')?.result;
    if (result?.state !== 'completed') throw new Error('benchmark did not complete');
    rows.push({
      shapes: n.toLocaleString('en'),
      board: kind,
      'move one shape and re-read the board': `${result.latency.mean.toFixed(3)} ms`,
      'shapes React can skip': `${kept.toLocaleString('en')} of ${n.toLocaleString('en')}`,
    });
    board.destroy();
  }
  console.table(rows);
}, 60_000);
