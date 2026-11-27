import { mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * Room history: point-in-time copies of a room's document.
 *
 * A version is a full Yjs state snapshot (`Y.encodeStateAsUpdate`), the same
 * format as the room's main snapshot, so any version can be opened on its own.
 * The server never interprets them; the client reads a version and restores
 * it as ordinary (undoable) edits, which keeps the server document-agnostic.
 */

/** Why a version was taken. */
export type VersionReason = 'auto' | 'manual' | 'restore';
export const VERSION_REASONS: readonly VersionReason[] = ['auto', 'manual', 'restore'];

export interface VersionInfo {
  /** `<createdAt ms>-<reason>`, unique per room. */
  id: string;
  createdAt: number;
  reason: VersionReason;
  bytes: number;
}

export interface VersionStore {
  /** Versions of a room, newest first. */
  list(room: string): Promise<VersionInfo[]>;
  /** A version's document state, or null if it doesn't exist. */
  get(room: string, id: string): Promise<Uint8Array | null>;
  /** Stores a version and prunes the room's history down to the limit. */
  add(room: string, state: Uint8Array, reason: VersionReason, now?: number): Promise<VersionInfo>;
}

const VERSION_ID = /^(\d{13})-(auto|manual|restore)$/;

export function parseVersionId(id: string): { createdAt: number; reason: VersionReason } | null {
  const m = VERSION_ID.exec(id);
  if (!m) return null;
  return { createdAt: Number(m[1]), reason: m[2] as VersionReason };
}

const versionId = (createdAt: number, reason: VersionReason) => `${String(createdAt).padStart(13, '0')}-${reason}`;

/**
 * Which versions to drop so at most `max` remain. Automatic versions go
 * first (oldest first), so a checkpoint someone saved on purpose outlives
 * the periodic ones; only when every version is manual do manual ones go.
 */
export function versionsToPrune(versions: readonly VersionInfo[], max: number): VersionInfo[] {
  const excess = versions.length - max;
  if (excess <= 0) return [];
  const oldestFirst = [...versions].sort((a, b) => a.createdAt - b.createdAt);
  const auto = oldestFirst.filter((v) => v.reason === 'auto');
  const rest = oldestFirst.filter((v) => v.reason !== 'auto');
  return [...auto, ...rest].slice(0, excess);
}

/** Picks a creation time that doesn't collide with an existing version. */
function uniqueTime(existing: readonly VersionInfo[], now: number): number {
  const taken = new Set(existing.map((v) => v.createdAt));
  let t = now;
  while (taken.has(t)) t++;
  return t;
}

const newestFirst = (a: VersionInfo, b: VersionInfo) => b.createdAt - a.createdAt;

/** Keeps versions in process memory. Used by tests and `PERSISTENCE=memory`. */
export class MemoryVersionStore implements VersionStore {
  private readonly rooms = new Map<string, Map<string, { info: VersionInfo; state: Uint8Array }>>();

  constructor(private readonly maxVersions: number) {}

  async list(room: string): Promise<VersionInfo[]> {
    return [...(this.rooms.get(room)?.values() ?? [])].map((v) => v.info).sort(newestFirst);
  }

  async get(room: string, id: string): Promise<Uint8Array | null> {
    return this.rooms.get(room)?.get(id)?.state.slice() ?? null;
  }

  async add(room: string, state: Uint8Array, reason: VersionReason, now = Date.now()): Promise<VersionInfo> {
    let versions = this.rooms.get(room);
    if (!versions) {
      versions = new Map();
      this.rooms.set(room, versions);
    }
    const createdAt = uniqueTime(await this.list(room), now);
    const info: VersionInfo = { id: versionId(createdAt, reason), createdAt, reason, bytes: state.byteLength };
    versions.set(info.id, { info, state: state.slice() });
    for (const v of versionsToPrune(await this.list(room), this.maxVersions)) versions.delete(v.id);
    return info;
  }
}

/**
 * `<dir>/<room>/<id>.ybin`. Writes are atomic (temp file + rename), and the
 * listing is the directory itself, so there is no index to get out of sync.
 * Room names are validated before they get here and version ids are checked
 * against a strict pattern, so both are safe as path segments.
 */
export class FileVersionStore implements VersionStore {
  private writeSeq = 0;

  constructor(
    private readonly dir: string,
    private readonly maxVersions: number,
  ) {}

  private roomDir(room: string): string {
    return path.join(this.dir, room);
  }

  async list(room: string): Promise<VersionInfo[]> {
    let names: string[];
    try {
      names = await readdir(this.roomDir(room));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw err;
    }
    const versions = await Promise.all(
      names.map(async (name): Promise<VersionInfo | null> => {
        if (!name.endsWith('.ybin')) return null;
        const id = name.slice(0, -'.ybin'.length);
        const parsed = parseVersionId(id);
        if (!parsed) return null;
        try {
          const { size } = await stat(path.join(this.roomDir(room), name));
          return { id, ...parsed, bytes: size };
        } catch {
          return null; // pruned between readdir and stat
        }
      }),
    );
    return versions.filter((v): v is VersionInfo => v !== null).sort(newestFirst);
  }

  async get(room: string, id: string): Promise<Uint8Array | null> {
    if (!parseVersionId(id)) return null;
    try {
      const buf = await readFile(path.join(this.roomDir(room), `${id}.ybin`));
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return null;
      throw err;
    }
  }

  async add(room: string, state: Uint8Array, reason: VersionReason, now = Date.now()): Promise<VersionInfo> {
    const dir = this.roomDir(room);
    await mkdir(dir, { recursive: true });
    const createdAt = uniqueTime(await this.list(room), now);
    const info: VersionInfo = { id: versionId(createdAt, reason), createdAt, reason, bytes: state.byteLength };
    const target = path.join(dir, `${info.id}.ybin`);
    const tmp = `${target}.${process.pid}.${++this.writeSeq}.tmp`;
    await writeFile(tmp, state);
    await rename(tmp, target);
    const prune = versionsToPrune(await this.list(room), this.maxVersions);
    await Promise.all(prune.map((v) => rm(path.join(dir, `${v.id}.ybin`), { force: true })));
    return info;
  }
}
