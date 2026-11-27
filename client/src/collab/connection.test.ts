import { describe, expect, it, vi } from 'vitest';
import {
  fetchViewToken,
  httpBaseFromWs,
  isValidRoom,
  localDbName,
  offlineEnabled,
  randomRoomName,
  resolveServerUrl,
  roomFromSearch,
  viewTokenFromSearch,
  viewUrl,
} from './connection';

describe('resolveServerUrl', () => {
  it('uses the same origin with ws or wss', () => {
    expect(resolveServerUrl({ protocol: 'http:', host: 'localhost:5173' }, undefined)).toBe('ws://localhost:5173/ws');
    expect(resolveServerUrl({ protocol: 'https:', host: 'board.example' }, undefined)).toBe('wss://board.example/ws');
  });

  it('prefers an explicit URL and trims trailing slashes', () => {
    expect(resolveServerUrl({ protocol: 'https:', host: 'x' }, 'wss://sync.example/ws//')).toBe(
      'wss://sync.example/ws',
    );
  });
});

describe('rooms', () => {
  it('reads valid room names from the query string only', () => {
    expect(roomFromSearch('?room=team-1')).toBe('team-1');
    expect(roomFromSearch('?room=../x')).toBeNull();
    expect(roomFromSearch('?other=1')).toBeNull();
    expect(roomFromSearch('')).toBeNull();
  });

  it('generates valid, unambiguous room names', () => {
    const name = randomRoomName();
    expect(name).toHaveLength(10);
    expect(isValidRoom(name)).toBe(true);
    expect(name).not.toMatch(/[l01o]/);
  });

  it('matches the server room rules', () => {
    expect(isValidRoom('a'.repeat(64))).toBe(true);
    expect(isValidRoom('a'.repeat(65))).toBe(false);
    expect(isValidRoom('-x')).toBe(false);
  });
});

describe('offline persistence', () => {
  it('is on by default when IndexedDB exists', () => {
    expect(offlineEnabled(undefined, true)).toBe(true);
    expect(offlineEnabled('true', true)).toBe(true);
  });

  it('can be switched off and needs IndexedDB', () => {
    expect(offlineEnabled('false', true)).toBe(false);
    expect(offlineEnabled('0', true)).toBe(false);
    expect(offlineEnabled(undefined, false)).toBe(false);
  });

  it('keeps one local database per room', () => {
    expect(localDbName('team-1')).toBe('whiteboard:team-1');
    expect(localDbName('a')).not.toBe(localDbName('b'));
  });
});

describe('view-only links', () => {
  const token = 'AbCdEfGhIjKlMnOpQrStUv_-0123';

  it('reads well-formed tokens from ?view=', () => {
    expect(viewTokenFromSearch(`?view=${token}`)).toBe(token);
    expect(viewTokenFromSearch('?view=short')).toBeNull();
    expect(viewTokenFromSearch('?view=has%20space%20in%20it%20ok')).toBeNull();
    expect(viewTokenFromSearch('?room=abc')).toBeNull();
  });

  it('builds the view URL on the current path', () => {
    expect(viewUrl({ origin: 'https://board.example', pathname: '/app/' }, token)).toBe(
      `https://board.example/app/?view=${token}`,
    );
  });

  it('derives the HTTP base from the WebSocket URL', () => {
    expect(httpBaseFromWs('ws://localhost:5173/ws')).toBe('http://localhost:5173');
    expect(httpBaseFromWs('wss://board.example/ws/')).toBe('https://board.example');
    expect(httpBaseFromWs('wss://sync.example/prefix/ws')).toBe('https://sync.example/prefix');
  });

  it('fetches the token for a room', async () => {
    const fetchFn = vi.fn(async () => new Response(JSON.stringify({ room: 'team', token }), { status: 200 }));
    await expect(fetchViewToken('wss://board.example/ws', 'team', fetchFn)).resolves.toBe(token);
    expect(fetchFn).toHaveBeenCalledWith('https://board.example/api/rooms/team/view-link');
  });

  it('rejects failed or malformed responses', async () => {
    const fail = vi.fn(async () => new Response('nope', { status: 500 }));
    await expect(fetchViewToken('ws://x/ws', 'team', fail)).rejects.toThrow(/500/);
    const bad = vi.fn(async () => new Response(JSON.stringify({ token: '<script>' }), { status: 200 }));
    await expect(fetchViewToken('ws://x/ws', 'team', bad)).rejects.toThrow(/bad view link/);
  });
});
