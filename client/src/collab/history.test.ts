import { describe, expect, it, vi } from 'vitest';
import * as Y from 'yjs';
import { Board } from '../board/board';
import { historyApi, reasonLabel, relativeTime, shapesFromState } from './history';

const style = { stroke: '#111', fill: 'transparent', strokeWidth: 2 };
const VERSION = { id: '1790000000000-manual', createdAt: 1_790_000_000_000, reason: 'manual', bytes: 12 };

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

describe('shapesFromState', () => {
  it('reads valid shapes bottom to top and skips malformed ones', () => {
    const board = new Board(new Y.Doc());
    const a = board.addShape({ type: 'rect', x: 0, y: 0, w: 10, h: 10, ...style });
    const b = board.addShape({ type: 'freehand', x: 1, y: 1, points: [0, 0, 2, 2], ...style });
    board.doc.getMap('shapes').set('junk', 'not a map' as never);
    board.doc.transact(() => {
      const m = new Y.Map<unknown>();
      m.set('type', 'rect');
      board.shapes.set('broken', m);
    });
    const shapes = shapesFromState(Y.encodeStateAsUpdate(board.doc));
    expect(shapes.map((s) => s.id)).toEqual([a, b]);
    expect(shapes[1]).toMatchObject({ type: 'freehand', points: [0, 0, 2, 2] });
  });

  it('returns nothing for an empty document', () => {
    expect(shapesFromState(Y.encodeStateAsUpdate(new Y.Doc()))).toEqual([]);
  });
});

describe('historyApi', () => {
  it('lists versions from the room endpoint and drops malformed entries', async () => {
    const fetchFn = vi.fn(async () =>
      jsonResponse({ room: 'my-room', enabled: true, versions: [VERSION, { id: '../x' }, null] }),
    );
    const api = historyApi('wss://board.example/ws', 'my-room', fetchFn as typeof fetch);
    expect(await api.list()).toEqual({ enabled: true, versions: [VERSION] });
    expect(fetchFn).toHaveBeenCalledWith('https://board.example/api/rooms/my-room/versions', { cache: 'no-store' });
  });

  it('reports history as disabled', async () => {
    const api = historyApi('ws://h/ws', 'r', (async () => jsonResponse({ enabled: false, versions: [] })) as never);
    expect(await api.list()).toEqual({ enabled: false, versions: [] });
  });

  it('posts checkpoints with their reason', async () => {
    const fetchFn = vi.fn(async () => jsonResponse(VERSION, 201));
    const api = historyApi('ws://h:1234/ws', 'r', fetchFn as typeof fetch);
    expect(await api.checkpoint('restore')).toEqual(VERSION);
    expect(fetchFn).toHaveBeenCalledWith('http://h:1234/api/rooms/r/versions?reason=restore', { method: 'POST' });
  });

  it('loads and decodes a version', async () => {
    const board = new Board(new Y.Doc());
    board.addShape({ type: 'rect', x: 3, y: 4, w: 10, h: 10, ...style });
    const state = Y.encodeStateAsUpdate(board.doc);
    const fetchFn = vi.fn(async () => new Response(new Uint8Array(state)));
    const api = historyApi('ws://h/ws', 'r', fetchFn as typeof fetch);
    const shapes = await api.shapes(VERSION.id);
    expect(shapes).toEqual(board.getShapes());
    expect(fetchFn).toHaveBeenCalledWith(`http://h/api/rooms/r/versions/${VERSION.id}`);
  });

  it('turns HTTP errors and bad responses into errors', async () => {
    const failing = historyApi('ws://h/ws', 'r', (async () => jsonResponse({ error: 'x' }, 500)) as never);
    await expect(failing.list()).rejects.toThrow('500');
    await expect(failing.checkpoint('manual')).rejects.toThrow('500');
    await expect(failing.shapes(VERSION.id)).rejects.toThrow('500');
    const odd = historyApi('ws://h/ws', 'r', (async () => jsonResponse({ nope: true })) as never);
    await expect(odd.list()).rejects.toThrow('bad history response');
    await expect(odd.checkpoint('manual')).rejects.toThrow('bad checkpoint response');
    await expect(odd.shapes('../../etc')).rejects.toThrow('invalid version id');
  });
});

describe('labels', () => {
  it('names each kind of version', () => {
    expect(reasonLabel('auto')).toBe('Autosave');
    expect(reasonLabel('manual')).toBe('Saved version');
    expect(reasonLabel('restore')).toBe('Before a restore');
  });

  it('formats relative times', () => {
    const now = 1_790_000_000_000;
    expect(relativeTime(now - 10_000, now)).toBe('just now');
    expect(relativeTime(now - 5 * 60_000, now)).toBe('5 min ago');
    expect(relativeTime(now - 3 * 3_600_000, now)).toBe('3 h ago');
    expect(relativeTime(now + 5_000, now)).toBe('just now');
    expect(relativeTime(now - 3 * 86_400_000, now)).not.toMatch(/ago/);
  });
});
