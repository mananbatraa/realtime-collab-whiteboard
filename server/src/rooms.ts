import { Room, type RoomOptions } from './room.js';

/**
 * Loads rooms on first use and unloads them when the last client leaves.
 *
 * Concurrent first connections share one load promise, so a room is never
 * loaded twice. An empty room is flushed to storage and then evicted, unless
 * someone joined while the flush was running.
 */
export class RoomManager {
  private readonly rooms = new Map<string, Promise<Room>>();
  private readonly loaded = new Map<string, Room>();
  /** Rooms held open by in-flight HTTP requests (see `use`). */
  private readonly holds = new Map<Room, number>();

  constructor(private readonly opts: RoomOptions) {}

  get size(): number {
    return this.loaded.size;
  }

  get connectionCount(): number {
    let n = 0;
    for (const room of this.loaded.values()) n += room.connectionCount;
    return n;
  }

  /** The loaded room, if any (no loading). */
  peek(name: string): Room | undefined {
    return this.loaded.get(name);
  }

  get(name: string): Promise<Room> {
    let pending = this.rooms.get(name);
    if (!pending) {
      const room = new Room(name, this.opts);
      pending = room.load().then(
        () => {
          this.loaded.set(name, room);
          return room;
        },
        (err: unknown) => {
          this.rooms.delete(name);
          throw err;
        },
      );
      this.rooms.set(name, pending);
    }
    return pending;
  }

  /**
   * Runs `fn` with the room loaded and keeps it loaded until `fn` settles,
   * even if every socket leaves meanwhile. Used by HTTP requests that act on
   * a room (e.g. saving a version) whether or not anyone is connected.
   */
  async use<T>(name: string, fn: (room: Room) => Promise<T>): Promise<T> {
    for (;;) {
      const room = await this.get(name);
      // The room may have been evicted between loading and now; load it again.
      if (room.closed || this.loaded.get(name) !== room) continue;
      this.holds.set(room, (this.holds.get(room) ?? 0) + 1);
      try {
        return await fn(room);
      } finally {
        const n = (this.holds.get(room) ?? 1) - 1;
        if (n > 0) this.holds.set(room, n);
        else this.holds.delete(room);
        await this.release(room);
      }
    }
  }

  /** Called after a socket leaves; evicts the room once it is empty. */
  async release(room: Room): Promise<void> {
    if (room.connectionCount > 0 || this.holds.has(room)) return;
    await room.flush();
    // Someone may have joined while we were writing.
    if (room.connectionCount > 0 || this.holds.has(room) || this.loaded.get(room.name) !== room) return;
    this.loaded.delete(room.name);
    this.rooms.delete(room.name);
    await room.destroy();
    this.opts.logger.debug('room unloaded', { room: room.name });
  }

  /** Flush and close every room (graceful shutdown). */
  async closeAll(): Promise<void> {
    const rooms = [...this.loaded.values()];
    this.loaded.clear();
    this.rooms.clear();
    await Promise.all(rooms.map((r) => r.destroy()));
  }
}
