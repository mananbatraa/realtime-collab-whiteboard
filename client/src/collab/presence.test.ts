import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Awareness } from 'y-protocols/awareness';
import * as Y from 'yjs';
import { getPeers, throttle } from './presence';

describe('getPeers', () => {
  it('lists well-formed remote states and skips self and junk', () => {
    const local = new Awareness(new Y.Doc());
    local.setLocalState({ user: { name: 'me', color: '#000' }, cursor: null, selection: [] });
    const states = local.getStates();
    states.set(101, { user: { name: 'Ada', color: '#f00' }, cursor: { x: 1, y: 2 }, selection: ['a', 5] });
    states.set(102, { user: { name: 'NoCursor', color: '#0f0' } });
    states.set(103, { cursor: { x: 1, y: 1 } }); // no user
    states.set(104, { user: { name: 'Bad', color: '#00f' }, cursor: { x: 'nope' } });

    const peers = getPeers(local);
    expect(peers.map((p) => p.user.name)).toEqual(['Ada', 'NoCursor']);
    expect(peers[0]).toMatchObject({ clientId: 101, cursor: { x: 1, y: 2 }, selection: ['a'] });
    expect(peers[1]).toMatchObject({ cursor: null, selection: [] });
  });
});

describe('throttle', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('runs immediately, then at most once per interval with the latest args', () => {
    const fn = vi.fn();
    const t = throttle(fn, 100);
    t(1);
    expect(fn).toHaveBeenCalledWith(1);
    t(2);
    t(3);
    expect(fn).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(100);
    expect(fn).toHaveBeenCalledTimes(2);
    expect(fn).toHaveBeenLastCalledWith(3);
  });

  it('flushes a pending call and cancels cleanly', () => {
    const fn = vi.fn();
    const t = throttle(fn, 100);
    t('a');
    t('b');
    t.flush();
    expect(fn).toHaveBeenLastCalledWith('b');
    t('c');
    t.cancel();
    vi.advanceTimersByTime(500);
    expect(fn).toHaveBeenCalledTimes(2);
  });
});
