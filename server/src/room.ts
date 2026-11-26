import * as Y from 'yjs';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as syncProtocol from 'y-protocols/sync';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import type { Logger } from './logger.js';
import type { Persistence } from './persistence.js';
import type { Metrics } from './metrics.js';

/** Message types of the y-websocket wire protocol. */
export const MessageType = {
  Sync: 0,
  Awareness: 1,
  Auth: 2,
  QueryAwareness: 3,
} as const;

/** The subset of a WebSocket a room needs; lets tests use fakes. */
export interface RoomSocket {
  readonly readyState: number;
  send(data: Uint8Array, cb?: (err?: Error) => void): void;
  close(code?: number, reason?: string): void;
}

const OPEN = 1;

export interface RoomOptions {
  persistence: Persistence;
  logger: Logger;
  metrics?: Metrics;
  persistDebounceMs: number;
  persistMaxWaitMs: number;
}

/**
 * One shared document plus the sockets editing it.
 *
 * The server is document-agnostic: it relays and merges Yjs updates and
 * awareness (presence) without knowing what a shape is. All whiteboard
 * semantics live in the client, which keeps the server small and lets any
 * Yjs client use it.
 */
export class Room {
  readonly doc = new Y.Doc({ gc: true });
  readonly awareness = new awarenessProtocol.Awareness(this.doc);
  /** socket -> awareness client ids that socket introduced. */
  private readonly conns = new Map<RoomSocket, Set<number>>();
  private persistTimer: NodeJS.Timeout | null = null;
  private firstPendingChangeAt: number | null = null;
  private saving: Promise<void> = Promise.resolve();
  private dirty = false;
  private destroyed = false;

  constructor(
    readonly name: string,
    private readonly opts: RoomOptions,
  ) {
    // The server itself has no presence.
    this.awareness.setLocalState(null);

    this.doc.on('update', (update: Uint8Array, origin: unknown) => {
      const encoder = encoding.createEncoder();
      encoding.writeVarUint(encoder, MessageType.Sync);
      syncProtocol.writeUpdate(encoder, update);
      this.broadcast(encoding.toUint8Array(encoder));
      // Updates applied from the stored snapshot don't need writing back.
      if (origin !== this) this.markDirty();
    });

    this.awareness.on(
      'update',
      (
        { added, updated, removed }: { added: number[]; updated: number[]; removed: number[] },
        origin: unknown,
      ) => {
        const changed = added.concat(updated, removed);
        const socket = origin as RoomSocket | null;
        const ids = socket ? this.conns.get(socket) : undefined;
        if (ids) {
          added.forEach((id) => ids.add(id));
          removed.forEach((id) => ids.delete(id));
        }
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, MessageType.Awareness);
        encoding.writeVarUint8Array(
          encoder,
          awarenessProtocol.encodeAwarenessUpdate(this.awareness, changed),
        );
        this.broadcast(encoding.toUint8Array(encoder));
      },
    );
  }

  get connectionCount(): number {
    return this.conns.size;
  }

  /** Load the stored snapshot. Call once, before the first connection. */
  async load(): Promise<void> {
    const state = await this.opts.persistence.load(this.name);
    if (state) Y.applyUpdate(this.doc, state, this);
  }

  /** Register a socket and start the sync handshake (server sends step 1). */
  addConnection(socket: RoomSocket): void {
    if (this.destroyed) throw new Error(`room ${this.name} is closed`);
    this.conns.set(socket, new Set());

    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MessageType.Sync);
    syncProtocol.writeSyncStep1(encoder, this.doc);
    this.send(socket, encoding.toUint8Array(encoder));

    const states = this.awareness.getStates();
    if (states.size > 0) {
      const enc = encoding.createEncoder();
      encoding.writeVarUint(enc, MessageType.Awareness);
      encoding.writeVarUint8Array(
        enc,
        awarenessProtocol.encodeAwarenessUpdate(this.awareness, [...states.keys()]),
      );
      this.send(socket, encoding.toUint8Array(enc));
    }
  }

  /**
   * Handle one binary frame from a socket. Malformed frames close that socket
   * (protocol error) instead of crashing the room.
   */
  handleMessage(socket: RoomSocket, data: Uint8Array): void {
    if (!this.conns.has(socket)) return;
    try {
      const decoder = decoding.createDecoder(data);
      const encoder = encoding.createEncoder();
      const type = decoding.readVarUint(decoder);
      switch (type) {
        case MessageType.Sync: {
          encoding.writeVarUint(encoder, MessageType.Sync);
          syncProtocol.readSyncMessage(decoder, encoder, this.doc, socket);
          // Only sync step 1 produces a reply (step 2); a lone type byte means no reply.
          if (encoding.length(encoder) > 1) this.send(socket, encoding.toUint8Array(encoder));
          break;
        }
        case MessageType.Awareness: {
          awarenessProtocol.applyAwarenessUpdate(
            this.awareness,
            decoding.readVarUint8Array(decoder),
            socket,
          );
          break;
        }
        case MessageType.QueryAwareness: {
          encoding.writeVarUint(encoder, MessageType.Awareness);
          encoding.writeVarUint8Array(
            encoder,
            awarenessProtocol.encodeAwarenessUpdate(this.awareness, [
              ...this.awareness.getStates().keys(),
            ]),
          );
          this.send(socket, encoding.toUint8Array(encoder));
          break;
        }
        default:
          throw new Error(`unknown message type ${type}`);
      }
    } catch (err) {
      this.opts.logger.warn('dropping client after malformed message', {
        room: this.name,
        error: (err as Error).message,
      });
      socket.close(1003, 'protocol error');
      this.removeConnection(socket);
    }
  }

  /** Forget a socket and remove the presence it introduced (its cursors). */
  removeConnection(socket: RoomSocket): void {
    const ids = this.conns.get(socket);
    if (!ids) return;
    this.conns.delete(socket);
    if (ids.size > 0) {
      awarenessProtocol.removeAwarenessStates(this.awareness, [...ids], null);
    }
  }

  private send(socket: RoomSocket, message: Uint8Array): void {
    if (socket.readyState !== OPEN) {
      this.removeConnection(socket);
      return;
    }
    try {
      socket.send(message, (err) => {
        if (err) this.removeConnection(socket);
      });
    } catch {
      this.removeConnection(socket);
    }
  }

  private broadcast(message: Uint8Array): void {
    for (const socket of [...this.conns.keys()]) this.send(socket, message);
  }

  private markDirty(): void {
    this.dirty = true;
    const now = Date.now();
    this.firstPendingChangeAt ??= now;
    if (this.persistTimer) clearTimeout(this.persistTimer);
    // Debounce bursts of edits, but never wait longer than persistMaxWaitMs
    // in total, so a room with continuous drawing still gets snapshots.
    const waited = now - this.firstPendingChangeAt;
    const delay = Math.max(
      0,
      Math.min(this.opts.persistDebounceMs, this.opts.persistMaxWaitMs - waited),
    );
    this.persistTimer = setTimeout(() => {
      void this.flush();
    }, delay);
    this.persistTimer.unref?.();
  }

  /**
   * Write the current state if it changed. Writes are serialized, so a slow
   * write can never overwrite a newer snapshot.
   */
  flush(): Promise<void> {
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    this.saving = this.saving.then(async () => {
      if (!this.dirty) return;
      this.dirty = false;
      this.firstPendingChangeAt = null;
      const state = Y.encodeStateAsUpdate(this.doc);
      try {
        await this.opts.persistence.save(this.name, state);
        if (this.opts.metrics) this.opts.metrics.persistWritesTotal++;
      } catch (err) {
        // Keep the room dirty so the next change or flush retries.
        this.dirty = true;
        if (this.opts.metrics) this.opts.metrics.persistErrorsTotal++;
        this.opts.logger.error('failed to persist room', {
          room: this.name,
          error: (err as Error).message,
        });
      }
    });
    return this.saving;
  }

  /** Flush, close every socket and release the document. */
  async destroy(): Promise<void> {
    if (this.destroyed) return;
    await this.flush();
    this.destroyed = true;
    for (const socket of [...this.conns.keys()]) {
      socket.close(1001, 'server shutting down');
      this.removeConnection(socket);
    }
    this.awareness.destroy();
    this.doc.destroy();
  }
}
