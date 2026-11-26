import { describe, expect, it } from 'vitest';
import {
  isValidRoom,
  localDbName,
  offlineEnabled,
  randomRoomName,
  resolveServerUrl,
  roomFromSearch,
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
