import * as Y from 'yjs';
import { readShape } from '../board/board';
import type { Shape } from '../board/types';
import { httpBaseFromWs } from './connection';

/** Why the server took a version (mirrors the server's `VersionReason`). */
export type VersionReason = 'auto' | 'manual' | 'restore';

export interface VersionInfo {
  id: string;
  createdAt: number;
  reason: VersionReason;
  bytes: number;
}

export interface HistoryListing {
  /** False when the server runs with history turned off. */
  enabled: boolean;
  /** Newest first. */
  versions: VersionInfo[];
}

/** The room history calls the UI needs; injectable for tests. */
export interface HistoryApi {
  list(): Promise<HistoryListing>;
  checkpoint(reason: 'manual' | 'restore'): Promise<VersionInfo>;
  /** The shapes of a version, read the same defensive way as the live board. */
  shapes(id: string): Promise<Shape[]>;
}

type FetchFn = typeof fetch;

const REASONS: readonly string[] = ['auto', 'manual', 'restore'];
const VERSION_ID = /^\d{13}-(auto|manual|restore)$/;

function isVersionInfo(v: unknown): v is VersionInfo {
  if (typeof v !== 'object' || v === null) return false;
  const r = v as Record<string, unknown>;
  return (
    typeof r.id === 'string' &&
    VERSION_ID.test(r.id) &&
    typeof r.createdAt === 'number' &&
    Number.isFinite(r.createdAt) &&
    typeof r.reason === 'string' &&
    REASONS.includes(r.reason) &&
    typeof r.bytes === 'number'
  );
}

/** Reads every valid shape out of a Yjs state snapshot, bottom to top. */
export function shapesFromState(state: Uint8Array): Shape[] {
  const doc = new Y.Doc();
  try {
    Y.applyUpdate(doc, state);
    const list: Shape[] = [];
    doc.getMap<Y.Map<unknown>>('shapes').forEach((m, id) => {
      const s = m instanceof Y.Map ? readShape(id, m) : null;
      if (s) list.push(s);
    });
    return list.sort((a, b) => a.z - b.z || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  } finally {
    doc.destroy();
  }
}

/** History API for one room on the sync server at `wsUrl`. */
export function historyApi(wsUrl: string, room: string, fetchFn: FetchFn = (...args) => fetch(...args)): HistoryApi {
  const base = `${httpBaseFromWs(wsUrl)}/api/rooms/${encodeURIComponent(room)}/versions`;
  return {
    async list() {
      const res = await fetchFn(base, { cache: 'no-store' });
      if (!res.ok) throw new Error(`history request failed (${res.status})`);
      const body = (await res.json()) as { enabled?: unknown; versions?: unknown };
      if (!Array.isArray(body.versions)) throw new Error('bad history response');
      return { enabled: body.enabled !== false, versions: body.versions.filter(isVersionInfo) };
    },
    async checkpoint(reason) {
      const res = await fetchFn(`${base}?reason=${reason}`, { method: 'POST' });
      if (!res.ok) throw new Error(`saving a version failed (${res.status})`);
      const body: unknown = await res.json();
      if (!isVersionInfo(body)) throw new Error('bad checkpoint response');
      return body;
    },
    async shapes(id) {
      if (!VERSION_ID.test(id)) throw new Error('invalid version id');
      const res = await fetchFn(`${base}/${id}`);
      if (!res.ok) throw new Error(`loading the version failed (${res.status})`);
      return shapesFromState(new Uint8Array(await res.arrayBuffer()));
    },
  };
}

/** Short label for a version, e.g. "Saved by hand" or "Before a restore". */
export function reasonLabel(reason: VersionReason): string {
  return reason === 'manual' ? 'Saved version' : reason === 'restore' ? 'Before a restore' : 'Autosave';
}

/** "just now", "5 min ago", "3 h ago", or a date for anything older than a day. */
export function relativeTime(then: number, now: number = Date.now()): string {
  const s = Math.max(0, Math.round((now - then) / 1000));
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return new Date(then).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}
