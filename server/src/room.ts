import * as Y from 'yjs';
import * as awarenessProtocol from 'y-protocols/awareness';
import * as syncProtocol from 'y-protocols/sync';
import * as decoding from 'lib0/decoding';
import * as encoding from 'lib0/encoding';
import type { Logger } from './logger.js';
import type { Persistence } from './persistence.js';
import type { VersionInfo, VersionReason, VersionStore } from './history.js';
import type { Metrics } from './metrics.js';

/** Message types of the y-websocket wire protocol. */
export const MessageType = {
  Sync: 0,
  Awareness: 1,
  Auth: 2,
  QueryAwareness: 3,
} as const;

/** True for an update that changes nothing (no structs, empty delete set). */
function isEmptyUpdate(update: Uint8Array): boolean {
  const { structs, ds } = Y.decodeUpdate(update);
  return structs.length === 0 && ds.clients.size === 0;
}

/** The subset of a WebSocket a room needs; lets tests use fakes. */
export interface RoomSocket {
  readonly readyState: number;
  send(data: Uint8Array, cb?: (err?: Error) => void): void;
  close(code?: number, reason?: string): void;
}

const OPEN = 1;

export interface ConnectionOptions {
  /** View-only: the socket receives the document and presence but its document updates are dropped. */
  readOnly?: boolean;
}

interface Connection {
  ids: Set<number>;
  readOnly: boolean;
}

export interface RoomOptions {
  persistence: Persistence;
  logger: Logger;
  metrics?: Metrics;
  persistDebounceMs: number;
  persistMaxWaitMs: number;
  /** Room history. Absent = no versions are kept. */
  history?: {
    store: VersionStore;
    /** Minimum time between automatic versions; 0 turns automatic versions off. */
    intervalMs: number;
  };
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
  /** socket -> awareness client ids that socket introduced, and its access. */
  private readonly conns = new Map<RoomSocket, Connection>();
  private persistTimer: NodeJS.Timeout | null = null;
  private firstPendingChangeAt: number | null = null;
  private saving: Promise<void> = Promise.resolve();
  private dirty = false;
  private destroyed = false;
  private closing = false;
  /** The document changed since the last version was taken. */
  private changedSinceVersion = false;
  /** When the newest version was taken (0 = never). */
  private lastVersionAt = 0;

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
      if (origin !== this) {
        this.changedSinceVersion = true;
        this.markDirty();
      }
    });

    this.awareness.on(
      'update',
      ({ added, updated, removed }: { added: number[]; updated: number[]; removed: number[] }, origin: unknown) => {
        const changed = added.concat(updated, removed);
        const socket = origin as RoomSocket | null;
        const ids = socket ? this.conns.get(socket)?.ids : undefined;
        if (ids) {
          added.forEach((id) => ids.add(id));
          removed.forEach((id) => ids.delete(id));
        }
        const encoder = encoding.createEncoder();
        encoding.writeVarUint(encoder, MessageType.Awareness);
        encoding.writeVarUint8Array(encoder, awarenessProtocol.encodeAwarenessUpdate(this.awareness, changed));
        this.broadcast(encoding.toUint8Array(encoder));
      },
    );
  }

  /** True once `destroy` has started; a closed room can't take connections. */
  get closed(): boolean {
    return this.closing;
  }

  get connectionCount(): number {
    return this.conns.size;
  }

  /** Load the stored snapshot. Call once, before the first connection. */
  async load(): Promise<void> {
    const state = await this.opts.persistence.load(this.name);
    if (state) Y.applyUpdate(this.doc, state, this);
    const history = this.opts.history;
    if (history) {
      try {
        const [latest] = await history.store.list(this.name);
        this.lastVersionAt = latest?.createdAt ?? 0;
      } catch (err) {
        this.opts.logger.warn('failed to read room history', { room: this.name, error: (err as Error).message });
      }
    }
  }

  /** Register a socket and start the sync handshake (server sends step 1). */
  addConnection(socket: RoomSocket, options: ConnectionOptions = {}): void {
    if (this.destroyed) throw new Error(`room ${this.name} is closed`);
    this.conns.set(socket, { ids: new Set(), readOnly: options.readOnly ?? false });

    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, MessageType.Sync);
    syncProtocol.writeSyncStep1(encoder, this.doc);
    this.send(socket, encoding.toUint8Array(encoder));

    const states = this.awareness.getStates();
    if (states.size > 0) {
      const enc = encoding.createEncoder();
      encoding.writeVarUint(enc, MessageType.Awareness);
      encoding.writeVarUint8Array(enc, awarenessProtocol.encodeAwarenessUpdate(this.awareness, [...states.keys()]));
      this.send(socket, encoding.toUint8Array(enc));
    }
  }

  /**
   * Handle one binary frame from a socket. Malformed frames close that socket
   * (protocol error) instead of crashing the room.
   */
  handleMessage(socket: RoomSocket, data: Uint8Array): void {
    const conn = this.conns.get(socket);
    if (!conn) return;
    try {
      const decoder = decoding.createDecoder(data);
      const encoder = encoding.createEncoder();
      const type = decoding.readVarUint(decoder);
      switch (type) {
        case MessageType.Sync: {
          encoding.writeVarUint(encoder, MessageType.Sync);
          if (conn.readOnly) this.readOnlySync(decoder, encoder);
          else syncProtocol.readSyncMessage(decoder, encoder, this.doc, socket);
          // Only sync step 1 produces a reply (step 2); a lone type byte means no reply.
          if (encoding.length(encoder) > 1) this.send(socket, encoding.toUint8Array(encoder));
          break;
        }
        case MessageType.Awareness: {
          awarenessProtocol.applyAwarenessUpdate(this.awareness, decoding.readVarUint8Array(decoder), socket);
          break;
        }
        case MessageType.QueryAwareness: {
          encoding.writeVarUint(encoder, MessageType.Awareness);
          encoding.writeVarUint8Array(
            encoder,
            awarenessProtocol.encodeAwarenessUpdate(this.awareness, [...this.awareness.getStates().keys()]),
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

  /**
   * Sync for a view-only socket: answer its state vector (step 1) so it gets
   * the document, and drop anything that would change the document (step 2
   * and updates). Dropping instead of closing keeps a stock y-websocket client
   * working, since it always sends its own state as step 2.
   */
  private readOnlySync(decoder: decoding.Decoder, encoder: encoding.Encoder): void {
    const sub = decoding.readVarUint(decoder);
    if (sub === syncProtocol.messageYjsSyncStep1) {
      syncProtocol.readSyncStep1(decoder, encoder, this.doc);
      return;
    }
    if (sub !== syncProtocol.messageYjsSyncStep2 && sub !== syncProtocol.messageYjsUpdate) {
      throw new Error(`unknown sync message ${sub}`);
    }
    const update = decoding.readVarUint8Array(decoder);
    // An empty step 2 (a viewer with nothing local) is the normal handshake.
    if (!isEmptyUpdate(update) && this.opts.metrics) this.opts.metrics.readOnlyUpdatesDroppedTotal++;
  }

  /** Forget a socket and remove the presence it introduced (its cursors). */
  removeConnection(socket: RoomSocket): void {
    const ids = this.conns.get(socket)?.ids;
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
    const delay = Math.max(0, Math.min(this.opts.persistDebounceMs, this.opts.persistMaxWaitMs - waited));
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
        if (this.autoVersionDue()) await this.addVersion(state, 'auto');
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

  private autoVersionDue(now = Date.now()): boolean {
    const history = this.opts.history;
    return (
      !!history && history.intervalMs > 0 && this.changedSinceVersion && now - this.lastVersionAt >= history.intervalMs
    );
  }

  /** Stores `state` as a version. Failures are logged and counted, never thrown. */
  private async addVersion(state: Uint8Array, reason: VersionReason): Promise<VersionInfo | null> {
    const history = this.opts.history;
    if (!history) return null;
    // Edits that land while the write is running belong to the next version.
    this.changedSinceVersion = false;
    try {
      const info = await history.store.add(this.name, state, reason);
      this.lastVersionAt = info.createdAt;
      if (this.opts.metrics) this.opts.metrics.historyVersionsTotal++;
      return info;
    } catch (err) {
      this.changedSinceVersion = true;
      if (this.opts.metrics) this.opts.metrics.historyErrorsTotal++;
      this.opts.logger.error('failed to save room version', { room: this.name, error: (err as Error).message });
      return null;
    }
  }

  /**
   * Takes a version of the current document now (a "checkpoint"), after any
   * pending snapshot write. Runs in the same queue as snapshot writes, so two
   * versions of a room are never written at once. Throws if history is off or
   * the write fails.
   */
  checkpoint(reason: Exclude<VersionReason, 'auto'>): Promise<VersionInfo> {
    if (!this.opts.history) return Promise.reject(new Error('room history is disabled'));
    const done = this.flush().then(async () => {
      const info = await this.addVersion(Y.encodeStateAsUpdate(this.doc), reason);
      if (!info) throw new Error('failed to save version');
      return info;
    });
    this.saving = done.then(
      () => undefined,
      () => undefined,
    );
    return done;
  }

  /** Flush, close every socket and release the document. */
  async destroy(): Promise<void> {
    if (this.closing) return;
    this.closing = true;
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
