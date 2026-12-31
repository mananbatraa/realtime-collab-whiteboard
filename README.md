# Realtime Collab Whiteboard

A multiplayer whiteboard where everyone in a room draws on the same canvas at the same time. Shapes, freehand strokes and text sync live, you see other people's cursors and selections, undo only touches your own work, and boards survive server restarts.

The client is **React + TypeScript**. Sync is built on **[Yjs](https://yjs.dev) CRDTs** over WebSockets, with a small custom **Node.js** server that speaks the standard `y-websocket` protocol and stores rooms on disk.

[![CI](https://github.com/mananbatraa/realtime-collab-whiteboard/actions/workflows/ci.yml/badge.svg)](https://github.com/mananbatraa/realtime-collab-whiteboard/actions/workflows/ci.yml)

![Three people editing one board: live cursors for Priya and Leo, Priya's selection as a dashed outline in Priya's colour, a rotated sticky note, labelled boxes, and the Version history panel previewing a saved version](docs/screenshot.png)

<sub>Rendered from the real app by `scripts/screenshot.mjs`.</sub>

## Features

- **Tools:** select, pan, rectangle, ellipse, sticky note, line, arrow, freehand pen, text and eraser. Shift snaps lines to 45° and makes squares and circles.
- **Live sync:** every edit reaches the other people in the room in about a millisecond (see [benchmarks](#benchmarks)). Freehand strokes stream point by point while you draw.
- **Presence:** named, coloured cursors, other people's selections drawn as dashed outlines, a people list, and an editable display name. When two people get the same colour, the one who joined later switches to a free colour.
- **Per-user undo/redo:** `Ctrl+Z` reverts only _your_ changes, even when other people have edited since. A drag, a pen stroke or an eraser swipe counts as one step.
- **Editing:** marquee and shift-click selection, move, restyle (stroke, fill, width), duplicate, bring to front or send to back, delete.
- **Resize handles:** drag a corner to scale rectangles, ellipses, pen strokes and text, or drag either end of a line or arrow. Shift keeps the aspect ratio (or snaps lines to 45°). Dragging past the opposite corner flips the shape.
- **Sticky notes and labels:** click with the note tool (or drag out a size) and start typing. Double-click a rectangle or an ellipse to write inside it too. Text wraps to the shape and stays centred, shrinks when there's a lot of it, and refits as the shape is resized. It turns with the shape and is included in exports, copy and paste, and version history.
- **Attached arrows:** draw an arrow from one box to another (rectangle, ellipse or note) and it stays connected: move, resize or rotate either box, or let someone else do it, and the arrow follows, always stopping just outside the outline. Boxes light up when an end is about to attach. Drag an end off a box to detach it, drag the arrow itself to take it off both, or hold `Alt`/`Option` to draw it loose. Delete a box and its arrows stay where they were; undo brings the box back with its arrows still attached. Copies keep the attachments to boxes that were copied too.
- **Rotation and group transforms:** drag the round handle above a shape to rotate it (Shift snaps to 15°). Rotated shapes keep turned handles, so they resize in their own frame and the opposite corner stays put. Select several shapes and the group gets one frame: drag a corner to scale them all together, or the round handle to rotate the whole group around its centre. Double-clicking rotated text opens the editor turned the same way, so you type where the text is drawn. Each transform is one undo step and reaches peers as one update.
- **Snap and alignment guides:** while you drag a selection, its edges and centre lines snap to the edges and centres of the other shapes on screen (within 6 screen pixels, at any zoom), and pink guides show every line that matches. Resizing snaps too: the edges a corner handle moves (and a line or arrow endpoint) land on other shapes' edges and centres, for single shapes and for groups. With Shift the aspect ratio stays locked, so whichever edge is closer snaps and the other follows. Rotated shapes resize freely, since their edges aren't on the axes. Moving also snaps to **equal spacing**: in a row or column of shapes, the selection is pulled to one gap past (or before) a pair of neighbours, continuing their spacing, or to the middle of a gap between two shapes, and the equal gaps are drawn with end ticks. Hold `Alt`/`Option` to move or resize freely. Snapping is local to the person dragging: peers just see the shape land in its aligned spot.
- **Export:** download the board, or just the selection, as a PNG (2x, for sharp results on HiDPI screens) or an SVG cropped to the drawing.
- **Offline first:** each board is also kept in the browser's IndexedDB. A board you've visited renders before the server answers, and edits made with no connection survive a reload and sync when you're back online.
- **Infinite canvas:** pan with the hand tool, space+drag, the middle mouse button or the scroll wheel. Zoom with Ctrl/⌘+wheel or a trackpad pinch, and zoom to fit with Shift+1.
- **Persistence:** rooms are written to disk as Yjs snapshots, so a board survives a server restart. Clients reconnect and resync on their own.
- **Shareable rooms and view-only links:** opening `/` creates a random room and puts it in the URL. **Share** copies either the edit link or a **view-only link**. Viewers watch live (and appear in the people list as watching), can select, pan, zoom, export and copy, but can't change anything. The server enforces this, not just the UI.
- **Version history:** the server keeps versions of every room: an autosave at most every 5 minutes while people draw, plus any version you save by hand. **History** lists them, previews one as a picture, and restores it for everyone. A restore first saves the current board as a version, and it's a single `Ctrl+Z` step, so nothing is lost either way.
- **Copy and paste:** `Ctrl/⌘ C`, `X` and `V` move shapes through the system clipboard as JSON, so they paste between boards, tabs and browsers. A paste lands under the pointer and becomes the selection. Arrow keys nudge the selection (Shift for 10 units).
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
    WS[HTTP + WebSocket<br/>/ws/:room · /ws/view/:token] --> RM[RoomManager<br/>load · evict]
    WS --> SH[ShareTokens<br/>AES-GCM view tokens]
    RM --> R[Room<br/>Y.Doc + Awareness<br/>relay + merge]
    R -- debounced snapshot --> FS[(data/&lt;room&gt;.ybin)]
    R -- autosave · checkpoint --> HS[(data/history/&lt;room&gt;/*.ybin)]
    WS --> API["/api/rooms/:room<br/>view-link · versions"]
    API --> HS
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
  src/server.ts      HTTP + WebSocket upgrade policy (room names, origins, capacity, view links), heartbeats
  src/api.ts         JSON API: view links, list/save/fetch versions
  src/history.ts     version store (files or memory) with pruning
  src/share.ts       encrypted, stable view-only tokens
  src/persistence.ts atomic file snapshots / in-memory store
  bench/latency.ts   sync latency benchmark
client/            React + TypeScript (Vite)
  src/board/         document model (Board), geometry, hit-testing, camera, drag drafts, clipboard, snapping, label layout, attached arrows
  src/collab/        connection, presence (awareness), identity, history API client
  src/components/    Canvas, Toolbar, StylePanel, PeerList, ShareMenu, HistoryPanel, Cursors, Whiteboard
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
| `SHARE_SECRET`                                | random per process | Key for view-only links (16+ chars). Set it so links survive restarts  |
| `HISTORY_INTERVAL_MS`                         | `300000` (5 min)   | Least time between autosaved versions of a room; `0` = manual only     |
| `HISTORY_MAX_VERSIONS`                        | `50`               | Versions kept per room (autosaves pruned first); `0` turns history off |

On the client, `VITE_WS_URL` overrides the sync server URL at build time. By default the client uses same-origin `/ws`, over `wss` on https. `VITE_OFFLINE=false` turns off the IndexedDB copy of each board.

## Design decisions

- **Why a CRDT (Yjs) instead of operational transforms or a server-authoritative state?** Peers can edit offline or concurrently and always converge, with no central conflict resolution. The server only has to merge and relay, and it would keep working with any Yjs client.
- **Each shape is its own `Y.Map`.** When one person moves a shape while another recolours it, both changes survive, because they touch different keys. A plain JSON value per shape would make the last writer win for the whole shape. Tested in `board.test.ts` ("merges concurrent edits to different fields").
- **Wrapping is computed, not stored.** A note's document holds only its text and its size. Each client works out the line breaks and the font size when it draws (`label.ts`), so resizing a note never rewrites its text, and one person's resize merges with another's typing. The text itself is a plain string: if two people edit the same note at once, the last to finish wins. The editor uses the same layout, so nothing jumps when you press Enter.
- **An attached arrow stores what it points at, not where it ends up.** Each attached end is one value: the box's id and a spot inside it, as shares of its size. Every client works out the endpoints from where the boxes are now (`connect.ts`). The usual alternative, rewriting the arrow whenever a box moves, breaks when two people move the two boxes at once: each writes an arrow that is right for one box only, and the last one wins. Here moving a box writes nothing to its arrows, so there is nothing to conflict. The arrow's stored coordinates are only a fallback for when a box is gone: deleting a box writes them in the same transaction, so the arrow doesn't jump. A drawn arrow is cached until it or one of its two boxes changes, so React still skips the rest.
- **Only changed shapes are read again.** Yjs events say which shapes a change touched. The rest keep their object identity, so React skips them and dragging one shape doesn't re-render the whole board. A randomized test checks the cache against a fresh read of the document through edits, undos and remote changes.
- **Z-order is a number on each shape, not a shared `Y.Array` of ids.** If two people both "bring to front", they can't produce duplicate or conflicting list entries. Equal `z` values break ties by id, so every client renders the same order.
- **Freehand points are a `Y.Array` relative to the stroke's origin.** Points stream incrementally, so peers see the stroke as it's drawn. Moving a stroke changes only `x`/`y`. When the stroke finishes, it's simplified with Ramer–Douglas–Peucker, which cuts the stored points (and every later sync message) without visible change.
- **Undo is scoped to the local transaction origin.** `Y.UndoManager` tracks only `LOCAL_ORIGIN`, so remote updates are never on your undo stack. `checkpoint()` (stopCapturing) at gesture boundaries makes one drag equal one undo step.
- **Peers' data is not trusted.** `readShape` validates every field and silently skips malformed shapes. The server closes sockets that send unknown message types, and Yjs rejects corrupt updates without touching the document. Tests cover both.
- **The server is document-agnostic and stateless between restarts.** All whiteboard semantics live in the client. The server keeps a `Y.Doc` per _active_ room, loads it on first join (concurrent joins share one load), snapshots with a debounce plus a max-wait cap, and flushes and evicts the room when the last person leaves. Snapshots are written to a temp file and renamed, so a crash never leaves a truncated board. Writes are serialized, so an old snapshot can't overwrite a newer one.
- **Rotation is a field, not baked into the geometry.** Rectangles, ellipses, pen strokes and text store an optional `rotation` (radians, about the centre of their unrotated box); lines and arrows don't need one since their endpoints already point somewhere. Keeping the box unrotated keeps every other piece simple: hit-testing turns the pointer back into the shape's frame, resize runs the unrotated maths on the turned-back pointer and then shifts the shape so the anchor corner stays fixed on screen, and rendering and SVG export add one `rotate()` transform. Since `rotation` is its own Y.Map field, a peer moving a shape while someone else rotates it both survive. A group transform writes every member in one transaction. A rotated member can't be stretched along the group's axes without shearing it, so a group holding rotated shapes or text scales uniformly.
- **Resizing is computed from the shape at drag start, not incrementally.** Every pointer move maps the original shape through the drag, so a long resize can't drift, and only geometry fields are written: if a peer recolours or retypes the shape mid-drag, that edit survives. A pen stroke's origin and its points change in one transaction, so peers never render a half-scaled stroke.
- **Snapping searches a sorted index built once per drag.** The shapes that aren't moving can't change their snap lines during your drag (a peer's edit shows up on the next drag), so on pointer-down the client collects the left/centre/right and top/middle/bottom lines of every other shape on screen into two sorted arrays. Each pointer move is then six binary searches, not a scan of the board. The move is computed from the total pointer offset since the drag began, not from the last step, so snapping in and out never accumulates drift, and the whole drag is still one undo step. Resizing reuses the same index and snaps the _pointer_ before the resize maths runs, rather than patching the result: a free resize moves the corner with the pointer, so each axis snaps on its own; a uniform resize (Shift, text, or a group holding text or rotated shapes) has one scale factor, so the client picks the edge that needs the smaller correction, solves for the scale that lands it exactly, and feeds back the corner that scale gives. That keeps every resize rule (minimum size, flips, text growing through its font size) in one place. Equal spacing can't be a sorted list of lines, because which shapes count depends on the row the selection is in. So the index also keeps every shape's extent sorted by its top edge (and by its left edge for columns): a row is a binary-searched window of that list (no shape starting more than the tallest shape's height above the row can reach into it), and its spacing spots come from one sweep over the row sorted along the axis, with a running "furthest right edge so far" so that "is this gap clear?" is one binary search. A gap only counts when nothing else in the row reaches into it or into the spot the selection would take. The spots only change when the selection's top or bottom passes another shape's edge, so they're cached per row (the cache key is two binary searches) and most pointer moves pay one more binary search. Alignment and spacing each propose a correction and the smaller one wins, so a shape never jumps further than the snap reach. See [benchmarks](#benchmarks).
- **Offline support is just another Yjs provider.** `y-indexeddb` stores the same CRDT updates the server sees. On reconnect, the WebSocket provider's sync step exchanges state vectors, so the server receives exactly the updates it missed, and edits other people made meanwhile merge in without conflict.
- **Exports are rebuilt from the document, not screenshotted.** The SVG serializer renders shapes from the model, crops to their painted bounds (stroke widths and arrow heads included), escapes text and lets only plain colour values through, since all of that data can come from other people. PNG rasterises the same SVG on a canvas.
- **View-only links hide the room name and are enforced by the server.** Whoever knows a room's name can edit it, so a view link can't contain it. A view token is the room name encrypted with AES-256-GCM under a key derived (HKDF) from `SHARE_SECRET`. The IV is an HMAC of the room name (a synthetic IV, as in AES-SIV), so a room always has the same link and IVs only repeat for identical plaintext. Forged or tampered tokens fail authentication and get `403`. On a view connection the server still answers sync step 1, so the viewer receives the document and live updates, but drops every update the viewer sends (and counts them in `whiteboard_readonly_updates_dropped_total`). It drops rather than disconnects because a stock `y-websocket` client always sends its own state once. An e2e test drives a modified client that writes anyway and checks that nobody sees the change. Rotating `SHARE_SECRET` revokes every view link.
- **Restoring a version is an edit, not a rewind.** You can't roll a CRDT back: other people's replicas would merge the old state with the new and resurrect what you removed. So the server only stores versions (full Yjs snapshots under `data/history/<room>/`, written atomically, listed straight from the directory) and the client restores one by diffing: shapes missing from the version are deleted, missing ones are re-created under their old ids, and only fields that differ are set, all in one local transaction. That makes a restore one undo step, syncs it like any other edit, and leaves a shape someone else is editing at that moment alone if the version didn't change it. Before applying it, the client asks the server to save the current board as a "before a restore" version, so someone who joins later (and has no undo history) can still go back. Pruning drops the oldest autosaves first, so versions people saved on purpose last longest. Version endpoints need the room name, so view-only viewers can't reach them, and `POST` honours the same origin allowlist as the WebSocket.
- **Clipboard data is treated like a peer's data.** Copy writes plain-text JSON with a `kind` and `version` marker, so a paste from anywhere else is ignored as ordinary text. Pasted shapes are validated field by field, unknown fields are dropped, coordinates, text and point counts are capped, and one paste can add at most 2,000 shapes, all in one transaction and one undo step.
- **Presence is ephemeral.** Cursors, selections and names go over Yjs _awareness_, not the document, so they're never persisted or undone. Cursor updates are throttled to 25 Hz. When a socket drops, the server removes the presence it relayed for that socket, so ghost cursors vanish immediately.

## Testing

```bash
npm test             # server + client unit/integration tests (vitest)
npm run build && npm run test:e2e    # Playwright, multi-user, against the production build
npm run lint && npm run typecheck && npm run format:check
```

| Suite                               | Tests | What it covers                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| ----------------------------------- | ----- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `server` (vitest)                   | 112   | Room history (autosave at most once per interval and only after edits, checkpoints flush pending edits first, failures counted and retried, pruning keeps manual versions longest, unique ids in the same millisecond, file and memory stores, checkpointing a room nobody has open, origin allowlist on `POST`, path-traversal ids rejected). View tokens (round trip, stable per room, room name not visible, every flipped bit rejected, wrong key rejected), read-only sync (viewer gets the doc, its updates are dropped and counted, connection stays open, forged tokens `403`, links survive a restart with the same secret). Config, persistence (atomic writes), room protocol handling, debounce/max-wait scheduling, write-failure retry, load-once/evict races. Real `y-websocket` clients against a live server: sync, late joiners, room isolation, **8 clients writing concurrently converge to identical state**, presence add/remove on hard disconnect, restart from disk, origin allowlist, capacity, malformed and oversized frames, `/healthz`, `/metrics`, static serving and path traversal                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `client` (vitest + Testing Library) | 362   | Attached arrows (stop outside rectangles, ellipses and 300 random rotated boxes, never point backwards when boxes overlap, stay attached when two people move the two boxes at once, stay put when a box is deleted and come back with undo, copy, paste, duplicate and restore, malformed attachments from a peer), Text in boxes (word wrap, long words, emoji never cut, shrink to fit, ellipsis at the smallest size, malformed or huge text from a peer, writing merges with a concurrent resize), the shape cache against a fresh read over 400 random edits, Equal-spacing snapping (one gap past or before a pair, centred in a gap, only shapes in the same row or column, gaps another shape reaches into or a shape in the way are skipped, gaps drawn where the shapes overlap, the closer of alignment and spacing wins and both guides show when they agree, the cached row stays correct as the drag crosses rows, regular grids, guides drawn and cleared, Alt, one undo step). Snapping while resizing (per-axis corner snap, Shift keeps the ratio and the closer edge wins, text lands exactly through its font size, zero-width boxes, group resize by combined bounds, line endpoints and no snap with Shift, rotated shapes resize freely, anchored edges never get a guide even after a flip, Alt resizes freely, guides cleared on release, one undo step). Snapping (edge, centre and edge-to-opposite-edge matches, closest line wins, each axis independent, exact threshold, guides spanning every shape on the line, rotated bounds, viewport filter, Alt to move freely, reach measured in screen pixels at any zoom, multi-selection by combined bounds, one undo step). Rotation and group transforms (turned bounds and hit-testing, resize of a rotated shape keeps the opposite corner fixed on screen, cursors follow the turn, 15° snapping, group scale and rotate including lines, uniform scale for groups with rotated shapes or text, one transaction and one undo step, restore clears a stale rotation, rotation through clipboard and SVG export). Version restore (diff-only writes, one undo step, a peer's concurrent edit survives, malformed shapes replaced), history API client and panel (preview, backup before restore, out-of-order responses, errors). Clipboard (serialize/parse round trip for every shape type, validation of malicious input, caps, placement at the pointer), view-link helpers, share menu, view-only UI (no edit path works), copy/cut/paste and arrow-key nudging. Geometry and hit-testing, RDP simplification, camera math, drag drafts, resize maths for every shape type (anchors, flips, aspect lock, minimum size), SVG export (cropping, z order, text escaping, colour sanitising). The Board model: per-user undo across two linked docs, concurrent field merges, deterministic z-order, malformed peer data. Identity, presence, throttle, offline settings. Whiteboard UI: every tool, selection, marquee, move, resize handles, restyle, duplicate, reorder, eraser, text editing, export menu, keyboard shortcuts, pan/zoom, remote cursors and selections, connection status |
| `e2e` (Playwright)                  | 25    | Two or three real browsers per test: **an arrow stays attached while two people drag its two boxes at the same time, then survives a delete and an undo**, **a sticky note wraps its text inside its edges, refits when the other person resizes it, and exports with the same lines**, a rectangle labelled by double-click and dragged by its label, **a dragged shape snaps to its neighbour with a guide and the other browser sees it aligned, Alt moves freely**, **a dragged shape snaps to equal spacing in a row with two gap guides and the other browser sees it evenly spaced**, **a resized shape snaps its dragged edge to a neighbour with a guide and the other browser sees the snapped size**, **rotating a shape by its handle (Shift-snapped) syncs and undoes, and the turned outline is picked where it is drawn**, editing rotated text opens a turned editor and keeps the rotation, **a multi-selection scales and rotates as a group for everyone, one undo step each**, **restoring a saved version reaches everyone and is one undo step, and a newcomer can undo a restore through the "before a restore" version**, **a viewer opens the copied view-only link, watches live and can't edit, and a modified client writing over the view socket reaches nobody**, a forged view link, copy and paste between two boards through the real clipboard plus nudging and cut/undo, live sync of every shape type, move and delete, resize by handle, per-user undo, cursors, names, selections and leave, late joiner and reload, room isolation, fresh-room URL, PNG and SVG downloads (checks the PNG header and size), **edits made offline that survive a reload and reach the other person on reconnect**, and **a server restart (SIGTERM) where the open tab reconnects by itself and a new visitor gets the board from disk**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |

CI (GitHub Actions) runs lint, format, type-check, unit tests and build, then the Playwright suite, then builds the Docker image and probes `/healthz`, `/`, `/metrics` and a WebSocket upgrade.

## Benchmarks

`npm run bench --workspace server` starts the server and N `y-websocket` clients in one room. One client makes a series of edits, and the benchmark times how long each edit takes to arrive at every other client (server relay plus Yjs decode). Then all clients write at the same instant, and it measures time to full convergence.

Measured on a 4 vCPU Linux sandbox over localhost, with clients and server in one Node process:

| Clients | Edits | Deliveries | p50     | p95     | p99     | Max     | All-write convergence |
| ------- | ----- | ---------- | ------- | ------- | ------- | ------- | --------------------- |
| 20      | 300   | 5,700      | 0.68 ms | 1.64 ms | 2.31 ms | 5.53 ms | 16.2 ms               |
| 50      | 500   | 24,500     | 0.70 ms | 1.87 ms | 3.07 ms | 8.38 ms | 64.2 ms               |

These numbers isolate server and CRDT overhead. Over a real network, round-trip time dominates.

`npm run bench --workspace client` times snap-to-shape lookups (`client/src/board/snap.bench.ts`, tinybench, Node 22, same sandbox). The cost per pointer move barely grows with the board, while scanning every shape on every move would cost a millisecond per move at 50,000 shapes. Equal-spacing spots are rebuilt only when the selection enters a new row or column (the "new row" column: on this grid a row holds 250 shapes at 50,000). The index is built once per drag, and only from the shapes on screen.

| Shapes | `snapMove` per pointer move | `snapMove` entering a new row | Linear scan per move | `buildSnapIndex` (once per drag) |
| ------ | --------------------------- | ----------------------------- | -------------------- | -------------------------------- |
| 1,000  | 0.85 µs                     | 6.4 µs                        | 16.6 µs              | 0.65 ms                          |
| 10,000 | 1.54 µs                     | 8.8 µs                        | 165 µs               | 11 ms                            |
| 50,000 | 3.43 µs                     | 170 µs                        | 939 µs               | 74 ms                            |

The same command also times one pointer move of a drag in the document model (`client/src/board/board.bench.ts`): write the new position, then read the shape list back for rendering. "Before" re-read every shape after any change, and re-rendered them all.

| Shapes | Before  | Now     | Shapes React can skip (was 0) |
| ------ | ------- | ------- | ----------------------------- |
| 1,000  | 0.41 ms | 0.06 ms | 999                           |
| 10,000 | 4.26 ms | 0.86 ms | 9,999                         |

On a board where half the shapes are attached arrows, the same move takes 0.12 ms at 1,000 shapes and 1.8 ms at 10,000, and only the moved box and its two arrows render again.

## Keyboard shortcuts

| Key                           | Action                                                              | Key                        | Action           |
| ----------------------------- | ------------------------------------------------------------------- | -------------------------- | ---------------- |
| `V`                           | Select                                                              | `Ctrl/⌘ Z`                 | Undo             |
| `H` / hold `Space`            | Pan                                                                 | `Ctrl/⌘ Shift Z`, `Ctrl Y` | Redo             |
| `R` `O` `L` `A`               | Rectangle, ellipse, line, arrow                                     | `Ctrl/⌘ A`                 | Select all       |
| `P`                           | Pen                                                                 | `Ctrl/⌘ D`                 | Duplicate        |
| `N`                           | Sticky note (double-click any box to write in it)                   |                            |                  |
| `T`                           | Text (double-click text to edit)                                    | `Delete` / `Backspace`     | Delete selection |
| `E`                           | Eraser                                                              | `Shift 1`                  | Zoom to fit      |
| Arrow keys                    | Nudge selection (Shift: 10)                                         | `Ctrl/⌘ C` `X` `V`         | Copy, cut, paste |
| Hold `Alt`/`⌥` while dragging | Move or resize without snapping, draw an arrow without attaching it |                            |                  |

## License

MIT
