/**
 * Snapping cost per pointer move on large boards, against a linear scan of
 * every other shape. Run with `npm run bench --workspace client` (not part
 * of `npm test`).
 */
import { Bench } from 'tinybench';
import { it } from 'vitest';
import { buildSnapIndex, snapMove } from './snap';
import type { BoxShape } from './types';

const moving = { minX: 0, minY: 0, maxX: 50, maxY: 50 };

function board(n: number): BoxShape[] {
  return Array.from({ length: n }, (_, i) => ({
    id: `s${i}`,
    type: 'rect',
    x: (i % 250) * 37,
    y: Math.floor(i / 250) * 41,
    w: 20,
    h: 20,
    stroke: '#000',
    fill: 'none',
    strokeWidth: 2,
    z: i,
  }));
}

/** What snapping costs without the index: every line of every shape, every move. */
function linearSnap(xs: readonly number[], ys: readonly number[], dx: number, dy: number, threshold: number) {
  let bx = Infinity;
  let by = Infinity;
  for (const c of [moving.minX + dx, (moving.minX + moving.maxX) / 2 + dx, moving.maxX + dx]) {
    for (const x of xs) if (Math.abs(x - c) <= threshold && Math.abs(x - c) < Math.abs(bx)) bx = x - c;
  }
  for (const c of [moving.minY + dy, (moving.minY + moving.maxY) / 2 + dy, moving.maxY + dy]) {
    for (const y of ys) if (Math.abs(y - c) <= threshold && Math.abs(y - c) < Math.abs(by)) by = y - c;
  }
  return { bx, by };
}

it('snapping benchmark', async () => {
  const rows: Record<string, string>[] = [];
  for (const n of [1_000, 10_000, 50_000]) {
    const shapes = board(n);
    const index = buildSnapIndex(shapes, new Set());
    const xs = index.xs.map((a) => a.value);
    const ys = index.ys.map((a) => a.value);
    let i = 0;
    const b = new Bench({ time: 300 });
    b.add('snapMove', () => {
      i++;
      snapMove(index, moving, (i * 0.07) % 9000, (i * 0.03) % 8000, 6);
    })
      .add('linear', () => {
        i++;
        linearSnap(xs, ys, (i * 0.07) % 9000, (i * 0.03) % 8000, 6);
      })
      .add('new row', () => {
        // Entering a new row or column rebuilds its equal-spacing candidates.
        i++;
        index.spacingX.cache.clear();
        index.spacingY.cache.clear();
        snapMove(index, moving, (i * 0.07) % 9000, (i * 0.03) % 8000, 6);
      })
      .add('build', () => {
        buildSnapIndex(shapes, new Set());
      });
    await b.run();
    const us = (name: string) => {
      const result = b.getTask(name)?.result;
      if (result?.state !== 'completed') throw new Error(`benchmark ${name} did not complete`);
      return result.latency.mean * 1000; // ms -> µs
    };
    rows.push({
      shapes: n.toLocaleString('en'),
      'snapMove per pointer move': `${us('snapMove').toFixed(2)} µs`,
      'snapMove entering a new row': `${us('new row').toFixed(1)} µs`,
      'linear scan per move': `${us('linear').toFixed(1)} µs`,
      'buildSnapIndex (once per drag)': `${(us('build') / 1000).toFixed(2)} ms`,
    });
  }
  console.table(rows);
}, 60_000);
