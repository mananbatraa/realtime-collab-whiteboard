import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * Durable storage for room documents.
 *
 * Rooms are stored as a single Yjs state snapshot (`Y.encodeStateAsUpdate`).
 * A snapshot already contains the merged history, so loading is one
 * `Y.applyUpdate` and the file never grows with the number of edits, only with
 * the size of the document (Yjs garbage-collects deleted content).
 */
export interface Persistence {
  load(room: string): Promise<Uint8Array | null>;
  save(room: string, state: Uint8Array): Promise<void>;
  delete(room: string): Promise<void>;
}

/** Keeps snapshots in process memory. Used by tests and `PERSISTENCE=memory`. */
export class MemoryPersistence implements Persistence {
  readonly snapshots = new Map<string, Uint8Array>();

  async load(room: string): Promise<Uint8Array | null> {
    return this.snapshots.get(room) ?? null;
  }

  async save(room: string, state: Uint8Array): Promise<void> {
    this.snapshots.set(room, state.slice());
  }

  async delete(room: string): Promise<void> {
    this.snapshots.delete(room);
  }
}

/**
 * One `<room>.ybin` file per room. Writes go to a temp file that is renamed
 * over the old one, so a crash mid-write never leaves a truncated snapshot.
 * Room names are validated before they reach here (see `isValidRoomName`),
 * so they are safe to use as file names.
 */
export class FilePersistence implements Persistence {
  private ready: Promise<void> | null = null;
  private writeSeq = 0;

  constructor(private readonly dir: string) {}

  private ensureDir(): Promise<void> {
    this.ready ??= mkdir(this.dir, { recursive: true }).then(() => undefined);
    return this.ready;
  }

  private file(room: string): string {
    return path.join(this.dir, `${room}.ybin`);
  }

  async load(room: string): Promise<Uint8Array | null> {
    try {
      const buf = await readFile(this.file(room));
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw err;
    }
  }

  async save(room: string, state: Uint8Array): Promise<void> {
    await this.ensureDir();
    const target = this.file(room);
    const tmp = `${target}.${process.pid}.${++this.writeSeq}.tmp`;
    await writeFile(tmp, state);
    await rename(tmp, target);
  }

  async delete(room: string): Promise<void> {
    await rm(this.file(room), { force: true });
  }
}

const ROOM_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;

/** Room names are 1-64 chars of letters, digits, `_` and `-` (not leading). */
export function isValidRoomName(name: string): boolean {
  return ROOM_NAME.test(name);
}
