import { describe, expect, it } from 'vitest';
import { createLogger } from '../src/logger.js';
import { Metrics } from '../src/metrics.js';

describe('Metrics', () => {
  it('renders Prometheus text format with gauges and counters', () => {
    const m = new Metrics(() => ({ rooms: 2, connections: 5 }));
    m.connectionsTotal = 7;
    m.persistWritesTotal = 3;
    const text = m.render();
    expect(text).toContain('# TYPE whiteboard_rooms_active gauge\nwhiteboard_rooms_active 2');
    expect(text).toContain('whiteboard_connections_active 5');
    expect(text).toContain('# TYPE whiteboard_connections_total counter\nwhiteboard_connections_total 7');
    expect(text).toContain('whiteboard_persist_writes_total 3');
    expect(text.endsWith('\n')).toBe(true);
  });
});

describe('createLogger', () => {
  it('writes JSON lines at or above the level and drops the rest', () => {
    const lines: string[] = [];
    const log = createLogger('warn', (l) => lines.push(l));
    log.info('hidden');
    log.warn('shown', { room: 'r' });
    log.error('also shown');
    expect(lines).toHaveLength(2);
    const first = JSON.parse(lines[0]!);
    expect(first).toMatchObject({ level: 'warn', msg: 'shown', room: 'r' });
    expect(typeof first.time).toBe('string');
  });

  it('silent logs nothing', () => {
    const lines: string[] = [];
    const log = createLogger('silent', (l) => lines.push(l));
    log.error('x');
    expect(lines).toEqual([]);
  });
});
