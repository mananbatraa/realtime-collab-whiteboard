import type { IncomingMessage, ServerResponse } from 'node:http';
import type { VersionReason, VersionStore } from './history.js';
import type { Logger } from './logger.js';
import { isValidRoomName } from './persistence.js';
import type { RoomManager } from './rooms.js';
import type { ShareTokens } from './share.js';

/**
 * JSON/HTTP API next to the WebSocket endpoint. Everything is scoped to a
 * room, and knowing a room's name is what grants edit access (the same rule
 * as `/ws/<room>`), so view-only link holders, who never learn the name,
 * can't reach any of it.
 *
 *   GET  /api/rooms/<room>/view-link             -> { room, token }
 *   GET  /api/rooms/<room>/versions              -> { room, enabled, versions }
 *   POST /api/rooms/<room>/versions?reason=...   -> 201 VersionInfo   (manual | restore)
 *   GET  /api/rooms/<room>/versions/<id>         -> Yjs state snapshot (application/octet-stream)
 */
export interface ApiDeps {
  rooms: RoomManager;
  shareTokens: ShareTokens;
  history: VersionStore | null;
  /** Browser origins allowed to make changes (POST). Empty = any. */
  allowedOrigins: readonly string[];
  logger: Logger;
}

const ROUTE = /^\/api\/rooms\/([^/]+)\/(view-link|versions)(?:\/([^/]+))?$/;
const CHECKPOINT_REASONS: readonly VersionReason[] = ['manual', 'restore'];

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(body));
}

function decode(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

/** Returns a request handler that answers `/api/...` requests and returns false for anything else. */
export function createApiHandler(deps: ApiDeps): (req: IncomingMessage, res: ServerResponse) => Promise<boolean> {
  const { rooms, shareTokens, history, allowedOrigins, logger } = deps;

  return async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    if (!url.pathname.startsWith('/api/')) return false;
    const match = ROUTE.exec(url.pathname);
    if (!match) {
      json(res, 404, { error: 'not found' });
      return true;
    }
    const [, rawRoom, resource, rawId] = match;
    const room = decode(rawRoom!);
    if (room === null || !isValidRoomName(room)) {
      json(res, 400, { error: 'invalid room name' });
      return true;
    }
    const method = req.method ?? 'GET';

    if (resource === 'view-link') {
      if (rawId !== undefined) json(res, 404, { error: 'not found' });
      else if (method !== 'GET') json(res, 405, { error: 'method not allowed' });
      else json(res, 200, { room, token: shareTokens.viewToken(room) });
      return true;
    }

    // versions
    if (rawId === undefined && method === 'GET') {
      const versions = history ? await history.list(room) : [];
      json(res, 200, { room, enabled: history !== null, versions });
      return true;
    }
    if (rawId === undefined && method === 'POST') {
      // A cross-site form or fetch carries its Origin; refuse ones not on the list.
      const origin = req.headers.origin;
      if (allowedOrigins.length > 0 && (!origin || !allowedOrigins.includes(origin))) {
        json(res, 403, { error: 'origin not allowed' });
        return true;
      }
      if (!history) {
        json(res, 409, { error: 'room history is disabled' });
        return true;
      }
      const reason = (url.searchParams.get('reason') ?? 'manual') as VersionReason;
      if (!CHECKPOINT_REASONS.includes(reason)) {
        json(res, 400, { error: 'reason must be manual or restore' });
        return true;
      }
      try {
        const info = await rooms.use(room, (r) => r.checkpoint(reason as Exclude<VersionReason, 'auto'>));
        json(res, 201, info);
      } catch (err) {
        logger.error('checkpoint failed', { room, error: (err as Error).message });
        json(res, 500, { error: 'failed to save version' });
      }
      return true;
    }
    if (rawId !== undefined && method === 'GET') {
      const id = decode(rawId);
      const state = history && id ? await history.get(room, id) : null;
      if (!state) {
        json(res, 404, { error: 'version not found' });
        return true;
      }
      res.writeHead(200, {
        'Content-Type': 'application/octet-stream',
        'Content-Length': state.byteLength,
        // A version never changes once written.
        'Cache-Control': 'private, max-age=31536000, immutable',
      });
      res.end(state);
      return true;
    }
    json(res, 405, { error: 'method not allowed' });
    return true;
  };
}
