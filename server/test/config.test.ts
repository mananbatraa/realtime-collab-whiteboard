import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../src/config.js';

describe('loadConfig', () => {
  it('uses safe defaults when nothing is set', () => {
    const c = loadConfig({});
    expect(c.port).toBe(1234);
    expect(c.host).toBe('0.0.0.0');
    expect(c.persistence).toBe('file');
    expect(c.dataDir).toBe('./data');
    expect(c.allowedOrigins).toEqual([]);
    expect(c.staticDir).toBeNull();
    expect(c.maxConnectionsPerRoom).toBe(50);
    expect(c.shareSecret).toBeNull();
  });

  it('reads SHARE_SECRET and requires at least 16 characters', () => {
    expect(loadConfig({ SHARE_SECRET: ' 0123456789abcdef ' }).shareSecret).toBe('0123456789abcdef');
    expect(() => loadConfig({ SHARE_SECRET: 'too-short' })).toThrow(ConfigError);
  });

  it('parses overrides and trims origin lists', () => {
    const c = loadConfig({
      PORT: '8080',
      PERSISTENCE: 'memory',
      ALLOWED_ORIGINS: ' https://a.example , https://b.example ,',
      MAX_CONNECTIONS_PER_ROOM: '3',
      STATIC_DIR: '/srv/client',
      LOG_LEVEL: 'warn',
    });
    expect(c.port).toBe(8080);
    expect(c.persistence).toBe('memory');
    expect(c.allowedOrigins).toEqual(['https://a.example', 'https://b.example']);
    expect(c.maxConnectionsPerRoom).toBe(3);
    expect(c.staticDir).toBe('/srv/client');
    expect(c.logLevel).toBe('warn');
  });

  it.each([
    ['PORT', 'abc'],
    ['PORT', '-1'],
    ['MAX_CONNECTIONS_PER_ROOM', '0'],
    ['MAX_MESSAGE_BYTES', '10'],
    ['PERSISTENCE', 'redis'],
    ['LOG_LEVEL', 'loud'],
  ])('rejects invalid %s=%s', (key, value) => {
    expect(() => loadConfig({ [key]: value })).toThrow(ConfigError);
  });
});
