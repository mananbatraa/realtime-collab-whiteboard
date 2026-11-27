import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import type { Duplex } from 'node:stream';
import { WebSocketServer, type WebSocket, type RawData } from 'ws';
import { createApiHandler } from './api.js';
import type { ServerConfig } from './config.js';
import { FileVersionStore, MemoryVersionStore, type VersionStore } from './history.js';
import { createLogger, type Logger } from './logger.js';
import { Metrics } from './metrics.js';
import { FilePersistence, MemoryPersistence, isValidRoomName, type Persistence } from './persistence.js';
import { RoomManager } from './rooms.js';
import type { Room } from './room.js';
import { ShareTokens } from './share.js';
import { createStaticHandler } from './static.js';

/** WebSocket endpoint prefix: clients connect to `/ws/<room>`. */
export const WS_PATH_PREFIX = '/ws/';
/** View-only WebSocket endpoint: `/ws/view/<token>`. Room names can't contain `/`, so this can't clash. */
export const WS_VIEW_PREFIX = '/ws/view/';

export interface WhiteboardServer {
  readonly http: Server;
  readonly shareTokens: ShareTokens;
  readonly rooms: RoomManager;
  readonly metrics: Metrics;
  readonly history: VersionStore | null;
  /** Start listening; resolves with the bound port (useful with port 0). */
  listen(): Promise<number>;
  /** Stop accepting connections, flush every room and close sockets. */
  close(): Promise<void>;
}

export interface ServerDeps {
  persistence?: Persistence;
  logger?: Logger;
  shareTokens?: ShareTokens;
  /** Room history store; `null` turns history off. Defaults from config. */
  history?: VersionStore | null;
}

function toUint8(data: RawData): Uint8Array {
  if (Array.isArray(data)) return new Uint8Array(Buffer.concat(data));
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
}

function rejectUpgrade(socket: Duplex, status: number, reason: string): void {
  socket.write(
    `HTTP/1.1 ${status} ${reason}\r\nConnection: close\r\nContent-Type: text/plain\r\n` +
      `Content-Length: ${Buffer.byteLength(reason)}\r\n\r\n${reason}`,
  );
  socket.destroy();
}

export function createWhiteboardServer(config: ServerConfig, deps: ServerDeps = {}): WhiteboardServer {
  const logger = deps.logger ?? createLogger(config.logLevel);
  const persistence =
    deps.persistence ?? (config.persistence === 'file' ? new FilePersistence(config.dataDir) : new MemoryPersistence());

  // The gauges callback only runs at scrape time, after `rooms` exists.
  const metrics: Metrics = new Metrics(() => ({ rooms: rooms.size, connections: rooms.connectionCount }));
  const history =
    deps.history !== undefined
      ? deps.history
      : config.historyMaxVersions === 0
        ? null
        : config.persistence === 'file'
          ? new FileVersionStore(path.join(config.dataDir, 'history'), config.historyMaxVersions)
          : new MemoryVersionStore(config.historyMaxVersions);
  const rooms: RoomManager = new RoomManager({
    persistence,
    logger,
    metrics,
    persistDebounceMs: config.persistDebounceMs,
    persistMaxWaitMs: config.persistMaxWaitMs,
    history: history ? { store: history, intervalMs: config.historyIntervalMs } : undefined,
  });

  if (!deps.shareTokens && !config.shareSecret) {
    logger.warn('SHARE_SECRET is not set; view-only links will stop working when the server restarts');
  }
  const shareTokens =
    deps.shareTokens ?? (config.shareSecret ? new ShareTokens(config.shareSecret) : ShareTokens.random());

  const api = createApiHandler({ rooms, shareTokens, history, allowedOrigins: config.allowedOrigins, logger });
  const serveStatic = config.staticDir ? createStaticHandler(config.staticDir) : null;

  const http = createServer((req, res) => {
    const url = req.url ?? '/';
    if (url === '/healthz') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ status: 'ok', rooms: rooms.size, connections: rooms.connectionCount }));
      return;
    }
    if (url === '/metrics') {
      res.writeHead(200, { 'Content-Type': 'text/plain; version=0.0.4' });
      res.end(metrics.render());
      return;
    }
    const notFound = () => {
      if (res.headersSent) return;
      res.writeHead(404, { 'Content-Type': 'text/plain' });
      res.end('not found');
    };
    const serve = async () => {
      if (await api(req, res)) return;
      if (!serveStatic || !(await serveStatic(req, res))) notFound();
    };
    serve().catch((err: unknown) => {
      logger.error('request failed', { url, error: (err as Error).message });
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });

  const wss = new WebSocketServer({ noServer: true, maxPayload: config.maxMessageBytes });
  const alive = new WeakMap<WebSocket, boolean>();

  http.on('upgrade', (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    const reject = (status: number, reason: string) => {
      metrics.connectionsRejectedTotal++;
      logger.debug('upgrade rejected', { url: req.url, status, reason });
      rejectUpgrade(socket, status, reason);
    };

    let pathname: string;
    try {
      pathname = new URL(req.url ?? '/', 'http://x').pathname;
    } catch {
      return reject(400, 'Bad Request');
    }
    if (!pathname.startsWith(WS_PATH_PREFIX)) return reject(404, 'Not Found');
    let roomName: string;
    let readOnly = false;
    if (pathname.startsWith(WS_VIEW_PREFIX)) {
      const room = shareTokens.roomForViewToken(pathname.slice(WS_VIEW_PREFIX.length));
      if (!room) return reject(403, 'Invalid view link');
      roomName = room;
      readOnly = true;
    } else {
      try {
        roomName = decodeURIComponent(pathname.slice(WS_PATH_PREFIX.length));
      } catch {
        return reject(400, 'Invalid room name');
      }
      if (!isValidRoomName(roomName)) return reject(400, 'Invalid room name');
    }

    const origin = req.headers.origin;
    if (config.allowedOrigins.length > 0 && (!origin || !config.allowedOrigins.includes(origin))) {
      return reject(403, 'Origin not allowed');
    }
    const loadedRoom = rooms.peek(roomName);
    if (loadedRoom && loadedRoom.connectionCount >= config.maxConnectionsPerRoom) {
      return reject(503, 'Room is full');
    }

    wss.handleUpgrade(req, socket, head, (ws) => onConnection(ws, roomName, readOnly));
  });

  function onConnection(ws: WebSocket, roomName: string, readOnly: boolean): void {
    ws.binaryType = 'arraybuffer';
    alive.set(ws, true);
    ws.on('pong', () => alive.set(ws, true));

    // Frames can arrive while the room is still loading from storage; queue
    // them and replay in order once it is ready.
    let room: Room | null = null;
    const queued: Uint8Array[] = [];
    let closed = false;

    ws.on('message', (data: RawData) => {
      const bytes = toUint8(data);
      metrics.messagesReceivedTotal++;
      metrics.bytesReceivedTotal += bytes.byteLength;
      if (room) room.handleMessage(ws, bytes);
      else queued.push(bytes);
    });

    ws.on('close', () => {
      closed = true;
      if (!room) return;
      room.removeConnection(ws);
      rooms.release(room).catch((err: unknown) => {
        logger.error('failed to release room', { room: roomName, error: (err as Error).message });
      });
    });
    ws.on('error', (err) => logger.warn('socket error', { room: roomName, error: err.message }));

    rooms.get(roomName).then(
      (r) => {
        if (closed) {
          void rooms.release(r);
          return;
        }
        // Re-check capacity: several clients may have raced past the upgrade check.
        if (r.connectionCount >= config.maxConnectionsPerRoom) {
          metrics.connectionsRejectedTotal++;
          ws.close(1013, 'Room is full');
          return;
        }
        room = r;
        metrics.connectionsTotal++;
        r.addConnection(ws, { readOnly });
        for (const bytes of queued.splice(0)) r.handleMessage(ws, bytes);
        logger.debug('client joined', { room: roomName, readOnly, connections: r.connectionCount });
      },
      (err: unknown) => {
        logger.error('failed to load room', { room: roomName, error: (err as Error).message });
        ws.close(1011, 'failed to load room');
      },
    );
  }

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      if (alive.get(ws) === false) {
        ws.terminate();
        continue;
      }
      alive.set(ws, false);
      ws.ping();
    }
  }, config.heartbeatMs);
  heartbeat.unref();

  return {
    http,
    shareTokens,
    rooms,
    metrics,
    history,
    listen() {
      return new Promise((resolve, reject) => {
        http.once('error', reject);
        http.listen(config.port, config.host, () => {
          http.off('error', reject);
          const port = (http.address() as AddressInfo).port;
          logger.info('whiteboard server listening', {
            host: config.host,
            port,
            persistence: config.persistence,
          });
          resolve(port);
        });
      });
    },
    async close() {
      clearInterval(heartbeat);
      await rooms.closeAll();
      for (const ws of wss.clients) ws.terminate();
      wss.close();
      await new Promise<void>((resolve) => {
        if (!http.listening) return resolve();
        http.close(() => resolve());
        http.closeAllConnections();
      });
    },
  };
}
