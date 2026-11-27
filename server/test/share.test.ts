import { describe, expect, it } from 'vitest';
import { ShareTokens } from '../src/share.js';

const SECRET = 'test-secret-0123456789';

describe('ShareTokens', () => {
  it('round-trips a room name', () => {
    const t = new ShareTokens(SECRET);
    expect(t.roomForViewToken(t.viewToken('team-board_1'))).toBe('team-board_1');
  });

  it('is stable per room and different between rooms', () => {
    const t = new ShareTokens(SECRET);
    expect(t.viewToken('alpha')).toBe(t.viewToken('alpha'));
    expect(new ShareTokens(SECRET).viewToken('alpha')).toBe(t.viewToken('alpha'));
    expect(t.viewToken('alpha')).not.toBe(t.viewToken('beta'));
  });

  it('does not reveal the room name', () => {
    const token = new ShareTokens(SECRET).viewToken('secretroomname');
    expect(token).not.toContain('secretroomname');
    expect(Buffer.from(token, 'base64url').toString('latin1')).not.toContain('secretroomname');
  });

  it('is URL safe', () => {
    expect(new ShareTokens(SECRET).viewToken('a')).toMatch(/^[A-Za-z0-9_-]+$/);
  });

  it('rejects tokens made with another secret', () => {
    const token = new ShareTokens(SECRET).viewToken('alpha');
    expect(new ShareTokens('another-secret-abcdefgh').roomForViewToken(token)).toBeNull();
  });

  it('rejects tampered, truncated and garbage tokens', () => {
    const t = new ShareTokens(SECRET);
    const raw = Buffer.from(t.viewToken('alpha'), 'base64url');
    for (let i = 0; i < raw.length; i++) {
      const copy = Buffer.from(raw);
      copy[i] = copy[i]! ^ 0x01;
      expect(t.roomForViewToken(copy.toString('base64url'))).toBeNull();
    }
    expect(t.roomForViewToken(raw.subarray(0, raw.length - 1).toString('base64url'))).toBeNull();
    expect(t.roomForViewToken('')).toBeNull();
    expect(t.roomForViewToken('not a token!')).toBeNull();
    expect(t.roomForViewToken('alpha')).toBeNull();
    expect(t.roomForViewToken('x'.repeat(1000))).toBeNull();
  });

  it('refuses invalid room names and short secrets', () => {
    expect(() => new ShareTokens(SECRET).viewToken('../etc')).toThrow();
    expect(() => new ShareTokens('short')).toThrow(/16 bytes/);
  });

  it('random keys do not accept each other', () => {
    const a = ShareTokens.random();
    expect(a.roomForViewToken(a.viewToken('alpha'))).toBe('alpha');
    expect(ShareTokens.random().roomForViewToken(a.viewToken('alpha'))).toBeNull();
  });
});
