# Realtime Collab Whiteboard

A multiplayer whiteboard where everyone in a room draws on the same canvas at the same time. Shapes, freehand strokes and text sync live, you see other people's cursors and selections, undo only touches your own work, and boards survive server restarts.

The client is **React + TypeScript**. Sync is built on **[Yjs](https://yjs.dev) CRDTs** over WebSockets, with a small custom **Node.js** server that speaks the standard `y-websocket` protocol and stores rooms on disk.

[![CI](https://github.com/mananbatraa/realtime-collab-whiteboard/actions/workflows/ci.yml/badge.svg)](https://github.com/mananbatraa/realtime-collab-whiteboard/actions/workflows/ci.yml)

![Three people editing one board: live cursors for Priya and Leo, their selections as dashed outlines in their colours](docs/screenshot.png)

## Features

- **Tools:** select, pan, rectangle, ellipse, line, arrow, freehand pen, text and eraser. Shift snaps lines to 45° and makes squares and circles.
- **Live sync:** every edit reaches the other people in the room in about a millisecond (see [benchmarks](#benchmarks)). Freehand strokes stream point by point while you draw.
- **Presence:** named, coloured cursors, other people's selections drawn as dashed outlines, a people list, and an editable display name. When two people get the same colour, the one who joined later switches to a free colour.
- **Per-user undo/redo:** `Ctrl+Z` reverts only _your_ changes, even when other people have edited since. A drag, a pen stroke or an eraser swipe counts as one step.
- **Editing:** marquee and shift-click selection, move, restyle (stroke, fill, width), duplicate, bring to front or send to back, delete.
- **Resize handles:** drag a corner to scale rectangles, ellipses, pen strokes and text, or drag either end of a line or arrow. Shift keeps the aspect ratio (or snaps lines to 45°). Dragging past the opposite corner flips the shape.
- **Export:** download the board, or just the selection, as a PNG (2x, for sharp results on HiDPI screens) or an SVG cropped to the drawing.
- **Offline first:** each board is also kept in the browser's IndexedDB. A board you've visited renders before the server answers, and edits made with no connection survive a reload and sync when you're back online.
- **Infinite canvas:** pan with the hand tool, space+drag, the middle mouse button or the scroll wheel. Zoom with Ctrl/⌘+wheel or a trackpad pinch, and zoom to fit with Shift+1.
- **Persistence:** rooms are written to disk as Yjs snapshots, so a board survives a server restart. Clients reconnect and resync on their own.
- **Shareable rooms:** opening `/` creates a random room and puts it in the URL. Click **Share** to copy the link.
- **Operations:** `/healthz`, Prometheus `/metrics`, structured JSON logs, an origin allowlist, per-room connection caps, message size limits and heartbeats. There's a Docker image and a docker-compose file.

## Architecture

```mermaid
flowchart LR
  subgraph Browser A
    UA[React UI<br/>Canvas · Toolbar · Cursors] --> BA[Board model<br/>Y.Map per shape]
    BA --> DA[(Y.Doc)]
    UA --> AA[Awareness<br/>cursor · selection · name]
    DA <--> PA[WebsocketProvider]
    DA <--> IA[(IndexedDB<br/>local copy)]
    AA <--> PA
  end
  subgraph Browser B
    PB[WebsocketProvider] <--> DB[(Y.Doc)]
  end
  subgraph Node server
    WS[HTTP + WebSocket<br/>/ws/:room] --> RM[RoomManager<br/>load · evict]
    RM --> R[Room<br/>Y.Doc + Awareness<br/>relay + merge]
    R -- debounced snapshot --> FS[(data/&lt;room&gt;.ybin)]
    WS --> ST[Static client<br/>/healthz · /metrics]
  end
  PA <-- sync + awareness --> WS
  PB <-- sync + awareness --> WS
```

**What happens when someone draws a rectangle:**

```mermaid
sequenceDiagram
  participant A as Alice (client)
  participant S as Server room
  participant B as Bob (client)
  A->>A: pointerdown, Board.addShape() in a LOCAL_ORIGIN transaction
  A->>S: sync update (only the new Y.Map, a few bytes)
  S->>S: Y.applyUpdate, schedule snapshot
  S->>B: broadcast update
  B->>B: Y.applyUpdate → observeDeep → React re-renders
  A->>S: pointermove → updateShape(w, h) … (live resize)
  A-->>S: awareness: cursor + selection (throttled to 25 Hz)
  S-->>B: awareness → Bob sees Alice's cursor and dashed selection
```

### Repository layout

```
server/            Node + TypeScript sync server (ws, yjs, y-protocols)
  src/room.ts        one Y.Doc + awareness per room, protocol handling, debounced persistence
  src/rooms.ts       load-once / evict-when-empty room lifecycle
  src/server.ts      HTTP + WebSocket upgrade policy (room names, origins, capacity), heartbeats
  src/persistence.ts atomic file snapshots / in-memory store
  bench/latency.ts   sync latency benchmark
client/            React + TypeScript (Vite)
  src/board/         document model (Board), geometry, hit-testing, camera, drag drafts
  src/collab/        connection, presence (awareness), identity
  src/components/    Canvas, Toolbar, StylePanel, PeerList, Cursors, Whiteboard
e2e/               Playwright multi-user tests against the production build
```

## Running it

**Requirements:** Node 22+.

```bash
npm install
npm run dev          # server on :1234, client on http://localhost:5173 (proxies /ws)
```

Open the printed URL in two windows, or send the link to someone, and draw.

**Production build, one process:**

```bash
npm run build
STATIC_DIR=client/dist npm start      # http://localhost:1234
```

**Docker:**

```bash
docker compose up --build             # http://localhost:1234, boards stored in a named volume
```

### Configuration

All server settings are environment variables. They're listed with their defaults in [`.env.example`](.env.example).

| Variable                                      | Default            | Purpose                                                                |
| --------------------------------------------- | ------------------ | ---------------------------------------------------------------------- |
| `PORT` / `HOST`                               | `1234` / `0.0.0.0` | Listen address                                                         |
| `PERSISTENCE`                                 | `file`             | `file` (snapshots in `DATA_DIR`) or `memory`                           |
| `DATA_DIR`                                    | `./data`           | Where `<room>.ybin` snapshots go                                       |
| `PERSIST_DEBOUNCE_MS` / `PERSIST_MAX_WAIT_MS` | `1000` / `10000`   | Snapshot debounce and the longest a busy room can go unsaved           |
| `ALLOWED_ORIGINS`                             | empty (any)        | Comma-separated browser origins allowed to connect                     |
| `MAX_CONNECTIONS_PER_ROOM`                    | `50`               | Upgrades past this get `503`                                           |
| `MAX_MESSAGE_BYTES`                           | `5 MiB`            | Larger frames close the socket (`1009`)                                |
| `HEARTBEAT_MS`                                | `30000`            | Ping interval; a client that misses a pong is dropped                  |
| `STATIC_DIR`                                  | unset              | Serve the built client (SPA fallback, immutable caching for `/assets`) |
| `LOG_LEVEL`                                   | `info`             | `debug` · `info` · `warn` · `error` · `silent`                         |

On the client, `VITE_WS_URL` overrides the sync server URL at build time. By default the client uses same-origin `/ws`, over `wss` on https. `VITE_OFFLINE=false` turns off the IndexedDB copy of each board.

## Design decisions

- **Why a CRDT (Yjs) instead of operational transforms or a server-authoritative state?** Peers can edit offline or concurrently and always converge, with no central conflict resolution. The server only has to merge and relay, and it would keep working with any Yjs client.
- **Each shape is its own `Y.Map`.** When one person moves a shape while another recolours it, both changes survive, because they touch different keys. A plain JSON value per shape would make the last writer win for the whole shape. Tested in `board.test.ts` ("merges concurrent edits to different fields").
- **Z-order is a number on each shape, not a shared `Y.Array` of ids.** If two people both "bring to front", they can't produce duplicate or conflicting list entries. Equal `z` values break ties by id, so every client renders the same order.
- **Freehand points are a `Y.Array` relative to the stroke's origin.** Points stream incrementally, so peers see the stroke as it's drawn. Moving a stroke changes only `x`/`y`. When the stroke finishes, it's simplified with Ramer–Douglas–Peucker, which cuts the stored points (and every later sync message) without visible change.
- **Undo is scoped to the local transaction origin.** `Y.UndoManager` tracks only `LOCAL_ORIGIN`, so remote updates are never on your undo stack. `checkpoint()` (stopCapturing) at gesture boundaries makes one drag equal one undo step.
- **Peers' data is not trusted.** `readShape` validates every field and silently skips malformed shapes. The server closes sockets that send unknown message types, and Yjs rejects corrupt updates without touching the document. Tests cover both.
- **The server is document-agnostic and stateless between restarts.** All whiteboard semantics live in the client. The server keeps a `Y.Doc` per _active_ room, loads it on first join (concurrent joins share one load), snapshots with a debounce plus a max-wait cap, and flushes and evicts the room when the last person leaves. Snapshots are written to a temp file and renamed, so a crash never leaves a truncated board. Writes are serialized, so an old snapshot can't overwrite a newer one.
- **Resizing is computed from the shape at drag start, not incrementally.** Every pointer move maps the original shape through the drag, so a long resize can't drift, and only geometry fields are written: if a peer recolours or retypes the shape mid-drag, that edit survives. A pen stroke's origin and its points change in one transaction, so peers never render a half-scaled stroke.
- **Offline support is just another Yjs provider.** `y-indexeddb` stores the same CRDT updates the server sees. On reconnect, the WebSocket provider's sync step exchanges state vectors, so the server receives exactly the updates it missed, and edits other people made meanwhile merge in without conflict.
- **Exports are rebuilt from the document, not screenshotted.** The SVG serializer renders shapes from the model, crops to their painted bounds (stroke widths and arrow heads included), escapes text and lets only plain colour values through, since all of that data can come from other people. PNG rasterises the same SVG on a canvas.
- **Presence is ephemeral.** Cursors, selections and names go over Yjs _awareness_, not the document, so they're never persisted or undone. Cursor updates are throttled to 25 Hz. When a socket drops, the server removes the presence it relayed for that socket, so ghost cursors vanish immediately.

## Testing

```bash
npm test             # server + client unit/integration tests (vitest)
npm run build && npm run test:e2e    # Playwright, multi-user, against the production build
npm run lint && npm run typecheck && npm run format:check
```

| Suite                               | Tests | What it covers                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ----------------------------------- | ----- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `server` (vitest)                   | 58    | Config, persistence (atomic writes), room protocol handling, debounce/max-wait scheduling, write-failure retry, load-once/evict races. Real `y-websocket` clients against a live server: sync, late joiners, room isolation, **8 clients writing concurrently converge to identical state**, presence add/remove on hard disconnect, restart from disk, origin allowlist, capacity, malformed and oversized frames, `/healthz`, `/metrics`, static serving and path traversal                                                                                                                                            |
| `client` (vitest + Testing Library) | 133   | Geometry and hit-testing, RDP simplification, camera math, drag drafts, resize maths for every shape type (anchors, flips, aspect lock, minimum size), SVG export (cropping, z order, text escaping, colour sanitising). The Board model: per-user undo across two linked docs, concurrent field merges, deterministic z-order, malformed peer data. Identity, presence, throttle, offline settings. Whiteboard UI: every tool, selection, marquee, move, resize handles, restyle, duplicate, reorder, eraser, text editing, export menu, keyboard shortcuts, pan/zoom, remote cursors and selections, connection status |
| `e2e` (Playwright)                  | 11    | Two or three real browsers per test: live sync of every shape type, move and delete, resize by handle, per-user undo, cursors, names, selections and leave, late joiner and reload, room isolation, fresh-room URL, PNG and SVG downloads (checks the PNG header and size), **edits made offline that survive a reload and reach the other person on reconnect**, and **a server restart (SIGTERM) where the open tab reconnects by itself and a new visitor gets the board from disk**                                                                                                                                  |

CI (GitHub Actions) runs lint, format, type-check, unit tests and build, then the Playwright suite, then builds the Docker image and probes `/healthz`, `/`, `/metrics` and a WebSocket upgrade.

## Benchmarks

`npm run bench --workspace server` starts the server and N `y-websocket` clients in one room. One client makes a series of edits, and the benchmark times how long each edit takes to arrive at every other client (server relay plus Yjs decode). Then all clients write at the same instant, and it measures time to full convergence.

Measured on a 4 vCPU Linux sandbox over localhost, with clients and server in one Node process:

| Clients | Edits | Deliveries | p50     | p95     | p99     | Max     | All-write convergence |
| ------- | ----- | ---------- | ------- | ------- | ------- | ------- | --------------------- |
| 20      | 300   | 5,700      | 0.68 ms | 1.64 ms | 2.31 ms | 5.53 ms | 16.2 ms               |
| 50      | 500   | 24,500     | 0.70 ms | 1.87 ms | 3.07 ms | 8.38 ms | 64.2 ms               |

These numbers isolate server and CRDT overhead. Over a real network, round-trip time dominates.

## Keyboard shortcuts

| Key                | Action                           | Key                        | Action           |
| ------------------ | -------------------------------- | -------------------------- | ---------------- |
| `V`                | Select                           | `Ctrl/⌘ Z`                 | Undo             |
| `H` / hold `Space` | Pan                              | `Ctrl/⌘ Shift Z`, `Ctrl Y` | Redo             |
| `R` `O` `L` `A`    | Rectangle, ellipse, line, arrow  | `Ctrl/⌘ A`                 | Select all       |
| `P`                | Pen                              | `Ctrl/⌘ D`                 | Duplicate        |
| `T`                | Text (double-click text to edit) | `Delete` / `Backspace`     | Delete selection |
| `E`                | Eraser                           | `Shift 1`                  | Zoom to fit      |

## License

MIT
