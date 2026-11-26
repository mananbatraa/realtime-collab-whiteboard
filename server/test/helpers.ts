import { WebSocket } from 'ws';
import * as Y from 'yjs';
import { WebsocketProvider } from 'y-websocket';
import { loadConfig, type ServerConfig } from '../src/config.js';
import { silentLogger } from '../src/logger.js';
import { MemoryPersistence, type Persistence } from '../src/persistence.js';
import { createWhiteboardServer, type WhiteboardServer } from '../src/server.js';

export interface TestServer {
  server: WhiteboardServer;
  port: number;
  url: string;
  persistence: Persistence;
}

export async function startServer(
  overrides: Partial<ServerConfig> = {},
  persistence: Persistence = new MemoryPersistence(),
): Promise<TestServer> {
  const config: ServerConfig = {
    ...loadConfig({}),
    host: '127.0.0.1',
    port: 0,
    persistence: 'memory',
    persistDebounceMs: 20,
    persistMaxWaitMs: 200,
    logLevel: 'silent',
    ...overrides,
  };
  const server = createWhiteboardServer(config, { persistence, logger: silentLogger });
  const port = await server.listen();
  return { server, port, url: `ws://127.0.0.1:${port}/ws`, persistence };
}

export interface TestClient {
  doc: Y.Doc;
  provider: WebsocketProvider;
  destroy(): void;
}

export function connect(url: string, room: string, doc = new Y.Doc()): TestClient {
  const provider = new WebsocketProvider(url, room, doc, {
    WebSocketPolyfill: WebSocket as unknown as typeof globalThis.WebSocket,
    disableBc: true,
    resyncInterval: -1,
  });
  return {
    doc,
    provider,
    destroy() {
      provider.destroy();
      doc.destroy();
    },
  };
}

export function synced(client: TestClient): Promise<void> {
  if (client.provider.synced) return Promise.resolve();
  return new Promise((resolve) => {
    const onSync = (isSynced: boolean) => {
      if (isSynced) {
        client.provider.off('sync', onSync);
        resolve();
      }
    };
    client.provider.on('sync', onSync);
  });
}

/** Polls `check` until it returns true or the timeout passes. */
export async function waitFor(check: () => boolean, timeoutMs = 3000, what = 'condition'): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 10));
  }
}
