/**
 * Sync latency benchmark.
 *
 * Starts the server in-process, opens `CLIENTS` y-websocket clients in one
 * room, and has one client make `EDITS` shape moves. For each edit we record
 * how long it takes to reach every other client (server relay + Yjs decode),
 * then report percentiles. A second phase has every client edit at once and
 * measures time to full convergence.
 *
 *   npm run bench --workspace server
 *   CLIENTS=50 EDITS=500 npm run bench --workspace server
 */
import { performance } from 'node:perf_hooks';
import { WebSocket } from 'ws';
import * as Y from 'yjs';
import { WebsocketProvider } from 'y-websocket';
import { loadConfig } from '../src/config.js';
import { silentLogger } from '../src/logger.js';
import { MemoryPersistence } from '../src/persistence.js';
import { createWhiteboardServer } from '../src/server.js';

const CLIENTS = Number(process.env.CLIENTS ?? 20);
const EDITS = Number(process.env.EDITS ?? 300);

function percentile(sorted: number[], p: number): number {
  return sorted[Math.min(sorted.length - 1, Math.floor((p / 100) * sorted.length))]!;
}

async function main() {
  const server = createWhiteboardServer(
    { ...loadConfig({}), host: '127.0.0.1', port: 0, persistence: 'memory', logLevel: 'silent' },
    { persistence: new MemoryPersistence(), logger: silentLogger },
  );
  const port = await server.listen();
  const url = `ws://127.0.0.1:${port}/ws`;

  const clients = Array.from({ length: CLIENTS }, () => {
    const doc = new Y.Doc();
    const provider = new WebsocketProvider(url, 'bench', doc, {
      WebSocketPolyfill: WebSocket as unknown as typeof globalThis.WebSocket,
      disableBc: true,
    });
    return { doc, provider };
  });
  await Promise.all(
    clients.map(
      (c) => new Promise<void>((resolve) => (c.provider.synced ? resolve() : c.provider.once('sync', () => resolve()))),
    ),
  );

  // Phase 1: one writer, everyone else measures arrival time.
  const writer = clients[0]!;
  const shapes = writer.doc.getMap<Y.Map<unknown>>('shapes');
  const shape = new Y.Map<unknown>();
  writer.doc.transact(() => {
    shapes.set('s', shape);
    shape.set('x', 0);
  });
  const readers = clients.slice(1);
  const latencies: number[] = [];
  for (let i = 1; i <= EDITS; i++) {
    const start = performance.now();
    const pending = readers.map(
      (r) =>
        new Promise<void>((resolve) => {
          const check = () => {
            if (r.doc.getMap<Y.Map<unknown>>('shapes').get('s')?.get('x') === i) {
              r.doc.off('update', check);
              latencies.push(performance.now() - start);
              resolve();
            }
          };
          r.doc.on('update', check);
        }),
    );
    shape.set('x', i);
    await Promise.all(pending);
  }
  latencies.sort((a, b) => a - b);

  // Phase 2: every client edits at the same moment; time until all converge.
  const convergeStart = performance.now();
  clients.forEach((c, i) => c.doc.getMap('burst').set(`k${i}`, i));
  await new Promise<void>((resolve) => {
    const tick = () => (clients.every((c) => c.doc.getMap('burst').size === CLIENTS) ? resolve() : setTimeout(tick, 1));
    tick();
  });
  const convergeMs = performance.now() - convergeStart;

  const fmt = (n: number) => `${n.toFixed(2)} ms`;
  console.log(`clients: ${CLIENTS}, edits: ${EDITS}, deliveries measured: ${latencies.length}`);
  console.log(
    `edit -> every peer  p50 ${fmt(percentile(latencies, 50))}  p95 ${fmt(percentile(latencies, 95))}  p99 ${fmt(percentile(latencies, 99))}  max ${fmt(latencies.at(-1)!)}`,
  );
  console.log(`${CLIENTS} simultaneous writers converged in ${fmt(convergeMs)}`);

  clients.forEach((c) => c.provider.destroy());
  await server.close();
  process.exit(0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
