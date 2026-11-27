/**
 * Server configuration, read from environment variables.
 *
 * Every value has a safe default so `npm start` works with no setup; production
 * deployments override them (see `.env.example` and docker-compose.yml).
 */

export type PersistenceKind = 'file' | 'memory';
export type LogLevel = 'debug' | 'info' | 'warn' | 'error' | 'silent';

export interface ServerConfig {
  host: string;
  port: number;
  /** Where room snapshots are written when `persistence` is `file`. */
  dataDir: string;
  persistence: PersistenceKind;
  /** Debounce between a document change and its snapshot being written. */
  persistDebounceMs: number;
  /** Upper bound on how long a busy room can go without a snapshot. */
  persistMaxWaitMs: number;
  /** Browser origins allowed to open a WebSocket. Empty = allow any origin. */
  allowedOrigins: string[];
  /** Largest single WebSocket frame accepted (bytes). */
  maxMessageBytes: number;
  maxConnectionsPerRoom: number;
  /** Interval between WebSocket pings; a client missing one pong is dropped. */
  heartbeatMs: number;
  /** Optional directory with the built client, served as a SPA. */
  staticDir: string | null;
  logLevel: LogLevel;
  /**
   * Key material for read-only share links. Unset = a random key per process,
   * so view links stop working after a restart.
   */
  shareSecret: string | null;
  /** Minimum time between automatic room versions; 0 = only manual checkpoints. */
  historyIntervalMs: number;
  /** Versions kept per room (oldest automatic ones are pruned first). 0 = history off. */
  historyMaxVersions: number;
}

export class ConfigError extends Error {}

function int(env: NodeJS.ProcessEnv, key: string, fallback: number, min = 0): number {
  const raw = env[key];
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min) {
    throw new ConfigError(`${key} must be an integer >= ${min}, got "${raw}"`);
  }
  return value;
}

function oneOf<T extends string>(env: NodeJS.ProcessEnv, key: string, allowed: readonly T[], fallback: T): T {
  const raw = env[key]?.trim();
  if (!raw) return fallback;
  if (!(allowed as readonly string[]).includes(raw)) {
    throw new ConfigError(`${key} must be one of ${allowed.join(', ')}, got "${raw}"`);
  }
  return raw as T;
}

function secret(env: NodeJS.ProcessEnv, key: string): string | null {
  const raw = env[key]?.trim();
  if (!raw) return null;
  if (raw.length < 16) throw new ConfigError(`${key} must be at least 16 characters`);
  return raw;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const origins = (env.ALLOWED_ORIGINS ?? '')
    .split(',')
    .map((o) => o.trim())
    .filter(Boolean);

  return {
    host: env.HOST?.trim() || '0.0.0.0',
    port: int(env, 'PORT', 1234),
    dataDir: env.DATA_DIR?.trim() || './data',
    persistence: oneOf(env, 'PERSISTENCE', ['file', 'memory'] as const, 'file'),
    persistDebounceMs: int(env, 'PERSIST_DEBOUNCE_MS', 1000),
    persistMaxWaitMs: int(env, 'PERSIST_MAX_WAIT_MS', 10_000),
    allowedOrigins: origins,
    maxMessageBytes: int(env, 'MAX_MESSAGE_BYTES', 5 * 1024 * 1024, 1024),
    maxConnectionsPerRoom: int(env, 'MAX_CONNECTIONS_PER_ROOM', 50, 1),
    heartbeatMs: int(env, 'HEARTBEAT_MS', 30_000, 100),
    staticDir: env.STATIC_DIR?.trim() || null,
    logLevel: oneOf(env, 'LOG_LEVEL', ['debug', 'info', 'warn', 'error', 'silent'] as const, 'info'),
    shareSecret: secret(env, 'SHARE_SECRET'),
    historyIntervalMs: int(env, 'HISTORY_INTERVAL_MS', 5 * 60_000),
    historyMaxVersions: int(env, 'HISTORY_MAX_VERSIONS', 50),
  };
}
