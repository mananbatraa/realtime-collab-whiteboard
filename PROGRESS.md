# Progress

Handoff notes between build runs. Newest first.

## 2026-12-31, improvement run: arrows attached to boxes

Picked up the first idea from the last run.

**Done**

- `client/src/board/connect.ts`: an arrow's `start` and `end` can hold `{ id, u, v }`: a box and the spot in it to aim at. `resolveArrow` works out the drawn endpoints from the boxes' current geometry, so moving a box writes nothing to its arrows. Only arrows attach; lines stay loose.
- `Board.getShapes` and `getShape` return arrows already resolved, so rendering, hit-testing, export, snapping and history previews needed no change. `readShape` alone returns the stored coordinates.
- `Board`: `deleteShapes` writes down where arrows were drawn but keeps the (dangling) attachment, so undo re-attaches. `moveShapes` keeps an arrow attached if one of its boxes moves too, otherwise detaches it. `updateShape` takes `null` to remove an optional field. `addShapes` takes a `ref` per shape to re-link arrows inside a pasted or duplicated batch.
- `Canvas.tsx`: attach while drawing or dragging an end handle, outline of the target box, Alt to leave loose. Shift (angle lock) doesn't attach the dragged end. Arrows pulled along by a moving box are left out of snapping.
- `board.bench.ts` also measures a board where half the shapes are attached arrows.

**Known limit:** if someone undoes the _creation_ of a box a peer's arrow is attached to, the arrow falls back to the coordinates it was last stored with, which may be out of date.

**Test status:** all passing locally.

- server vitest: 112 (unchanged)
- client vitest: 362 (was 334)
- Playwright e2e: 25 (was 24)
- lint, prettier, `tsc --noEmit` (both workspaces): clean

**Ideas next**

1. Collaborative text inside notes (`Y.Text`), so two people can write in one note at once.
2. Elbow (right-angled) arrows, and labels on arrows.

## 2026-12-25, improvement run: sticky notes and labels, cheaper drags

Picked up the sticky note idea from the earlier runs.

**Done**

- New `note` shape and optional `text` on every box (`rect`, `ellipse`, `note`). `client/src/board/label.ts` wraps, shrinks (20 down to 8) and centres it at draw time; only the text is stored (plain string, last writer wins, capped at 2,000 characters). `ShapeView` and `exportSvg` share the layout, cached per shape object in a WeakMap.
- Note tool (`N`): a click makes a 160 x 160 note, a drag sizes it, and the editor opens. Double-clicking inside any box edits its text, filled or not (`boxAt`). The editor covers the box's text area with the same font size and centring. If a peer deletes the box meanwhile, the editor closes.
- `Board.getShapes` re-reads only the shapes a change touched. It used to rebuild all of them, so `ShapeView`'s memo never helped and every drag re-rendered the whole board. New `board.bench.ts`: 4.26 ms -> 0.86 ms per move at 10k shapes, and 9,999 shapes skip rendering.
- Fixed: double-clicking a word in the text editor reset it to the saved text; Enter that confirms an input method's composition committed the text.
- `npm audit fix`: cross-spawn and minimatch (both dev only).
- README screenshot regenerated with a real sticky note and labelled boxes.

**Test status:** all passing locally.

- server vitest: 112 (unchanged)
- client vitest: 334 (was 296)
- Playwright e2e: 24 (was 22)
- lint, prettier, `tsc --noEmit` (both workspaces): clean

**Ideas next**

1. Arrows that stay attached to the boxes they connect.
2. Collaborative text inside notes (`Y.Text`), so two people can write in one note at once.

## 2026-12-17, improvement run: equal-spacing guides

Picked up the first idea from the last run.

**Done**

- `client/src/board/snap.ts`: moving now also snaps to equal spacing. In the selection's row (shapes overlapping its vertical range) it can land one gap past or before a pair of neighbours, continuing their spacing, or centred in a gap between two shapes; columns work the same along y. A gap counts only when nothing else in the row reaches into it or into the target spot (running max of right edges, one binary search). Alignment and spacing each propose a correction; the smaller wins, and both guides show when they agree. `SnapResult.spacing` carries the equal gaps, each drawn where the shapes on either side overlap.
- The index keeps each shape's extent sorted by its top (left) edge, so a row is a binary-searched window bounded by the tallest shape, and the row's spots are cached per row (key: two binary searches), so most moves cost a few binary searches.
- `Canvas.tsx`: `SpacingGap` draws each gap as a line with end ticks at constant screen size (`spacing-guide`, same pink as the snap guides), cleared on release; Alt still moves freely.
- Benchmark gained an "entering a new row" column (170 µs at 50k shapes, cached moves 3.4 µs).
- README: feature, design decision, test table, benchmark table, shortcut row.

**Test status:** all passing locally.

- server vitest: 112 (unchanged)
- client vitest: 296 (was 284): 11 spacing unit tests, 1 Whiteboard test
- Playwright e2e: 22 (was 21): equal-spacing snap with two gap guides, the peer sees it evenly spaced
- lint, prettier, `tsc --noEmit` (both workspaces): clean

**Ideas next**

1. Sticky notes / text wrapping inside shapes.
2. Equal-size snapping while resizing (match a neighbour's width or height).

## 2026-12-11, improvement run: snap while resizing

Picked up the first idea from the last run.

**Done**

- `client/src/board/snap.ts`: `snapResize` snaps the pointer before the resize maths runs. A free resize snaps each axis of the dragged corner on its own; a uniform resize (Shift, text, or a group holding text or rotated shapes) picks the edge needing the smaller correction and returns the exact corner for that scale, so `resizeShape`/`resizeGroup` land the edge on the line. `snapPoint` for line/arrow endpoints, `resizeGuides` (only moved edges, follows flips) and `guidesAt`.
- `resize.ts`: `isRigidGroup` exported so the canvas knows when a group scales uniformly.
- `Canvas.tsx`: resize and group-resize gestures build the snap index on pointer-down, draw guides while dragging and clear them on release. Alt resizes freely, Shift on a line keeps the 45 degree lock instead, rotated shapes don't snap. Still one undo step.
- README: feature, design decision, test table, shortcut row.

**Test status:** all passing locally.

- server vitest: 112 (unchanged)
- client vitest: 284 (was 264): 14 snap unit tests, 6 Whiteboard tests
- Playwright e2e: 21 (was 20): resize snaps with a guide, the peer sees the snapped size
- lint, prettier, `tsc --noEmit` (both workspaces): clean

**Ideas next**

1. Equal-spacing guides (distribute) while moving.
2. Sticky notes / text wrapping inside shapes.

## 2026-12-06, improvement run: snap and alignment guides

Picked up the first idea from the slot's closing notes.

**Done**

- `client/src/board/snap.ts`: while dragging a selection, its left/centre/right and top/middle/bottom lines snap to the same lines of other shapes on screen within 6 screen pixels (divided by zoom). Each axis snaps on its own, the closest line wins. Lines of the non-moving shapes are collected once per drag into two sorted arrays, so each pointer move is six binary searches. Guides are reported for every line that lines up after snapping and span all shapes on it.
- `Canvas.tsx`: the move gesture now works from the total pointer offset since the drag began (no drift when snapping in and out), writes only the step since the last applied offset, and draws pink `snap-guide` lines (`--snap` colour, light and dark). `Alt`/`Option` moves freely. Still one undo step per drag.
- Benchmark `client/src/board/snap.bench.ts` (tinybench, `npm run bench --workspace client`, runs only with `BENCH=1`): 2.6 µs per move at 50k shapes vs 1.2 ms for a linear scan.
- README: feature, design decision, test table, benchmark table, shortcut row.

**Test status:** all passing locally.

- server vitest: 112 (unchanged)
- client vitest: 264 (was 243): 16 snap unit tests, 5 Whiteboard tests (guide shown and cleared, centre alignment, multi-selection, Alt, zoom-scaled reach)
- Playwright e2e: 20 (was 19): snap with a guide, peer sees the aligned position, Alt moves freely
- lint, prettier, `tsc --noEmit` (both workspaces): clean

**Ideas next**

1. Snap while resizing (corner handles to neighbours' edges) and equal-spacing guides.
2. Sticky notes / text wrapping inside shapes.

## 2026-11-27, 10:40 PM run (run 6, last run of the Nov 26-27 slot)

Final polish pass. The slot is over after this run; no more scheduled work on this repo.

**Done**

- Rotated text is edited in place: double-clicking rotated text opens the editor turned by the same angle, about the same live centre the committed text uses (`client/src/components/Canvas.tsx`). This was the open item from the last run.
- New README screenshot rendered from the real app: three people, a rotated note, a peer's selection and cursors, and the Version history panel previewing a saved version. `scripts/screenshot.mjs` regenerates it (ESLint now lints `scripts/` with Node globals).
- README: feature note and e2e count.

**Test status:** ALL TESTS PASSING locally.

- server vitest: 112
- client vitest: 243
- Playwright e2e: 19 (was 18): editing rotated text opens a turned editor, the edit syncs and the rotation is kept
- lint, prettier, `tsc --noEmit` (both workspaces): clean

**Ideas if the project is picked up again**

1. Snap and alignment guides while moving shapes.
2. Sticky notes / text wrapping inside shapes.
3. Auth-backed rooms (owner, invite list) on top of the view-only tokens.

## 2026-11-27, 4:40 PM run (run 5 of the Nov 26-27 slot)

**Done**

- Rotation (`client/src/board/geometry.ts`, `resize.ts`): optional `rotation` field (radians, about the centre of the unrotated box) on rect, ellipse, freehand and text. `shapeBounds` now returns the turned axis-aligned bounds, `localBounds` the unrotated box; hit-testing turns the pointer back into the shape frame. Rendering and SVG export add a `rotate()` transform. Clipboard validates and keeps rotation; `Board.restore` removes fields a version doesn't have (so a later rotation is undone by a restore).
- Rotation handle (round, 24 px above the top edge, turns with the shape); Shift snaps to 15 degrees. Rotated shapes resize in their own frame with the opposite corner fixed on screen; resize cursors follow the turn.
- Group transforms for multi-selection: a dashed frame with corner handles scales every shape about the opposite corner, and a rotation handle turns the whole group around its centre (lines orbit by their endpoints). Groups that hold rotated shapes or text scale uniformly and never flip. `Board.applyPatches` writes a whole group in one transaction (one update for peers, one undo step).
- Fixed while testing: the group frame stayed turned after releasing a rotation until the next render.
- README: feature, design decision, test table.

**Test status:** all passing locally.

- server vitest: 112 (unchanged)
- client vitest: 243 (was 205)
- Playwright e2e: 18 (was 16): rotate by handle with Shift snapping, synced and undone, turned outline picked where drawn; group resize and group rotate reach the other browser, one undo step each
- lint, prettier, `tsc --noEmit` (both workspaces): clean

**Next steps**

1. Final polish pass on the last run (Nov 27 10:40 PM): refresh the README screenshot (maybe showing a rotated shape and the History panel), confirm CI green, report ALL TESTS PASSING / TESTS FAILING.
2. Nice to have later: rotate the text editor with rotated text while editing (it opens unrotated today).

## 2026-11-27, 10:40 AM run (run 4 of the Nov 26-27 slot)

**Done**

- Room history on the server (`server/src/history.ts`, `api.ts`, `room.ts`, `rooms.ts`): full Yjs snapshots under `data/history/<room>/<createdAt>-<reason>.ybin` (memory store for `PERSISTENCE=memory`). Autosave at most every `HISTORY_INTERVAL_MS` (5 min) and only after edits, taken on the snapshot flush (so also when a room unloads). `POST /api/rooms/<room>/versions?reason=manual|restore` checkpoints (flushes pending edits first, works on rooms nobody has open via `RoomManager.use`, which pins the room until done). `GET .../versions` lists, `GET .../versions/<id>` serves the bytes. Pruning to `HISTORY_MAX_VERSIONS` (50) drops autosaves first. New metrics `whiteboard_history_versions_total` / `_errors_total`. API routes moved out of `server.ts` into `api.ts`.
- Client History panel (`HistoryPanel.tsx`, `collab/history.ts`, `Board.restore`): list, SVG preview, Save version, Restore. Restore saves a "before a restore" version, then diffs the board to the version in one local transaction (one undo step, untouched shapes stay the same Y.Maps so a peer's concurrent edit survives). Hidden for view-only.
- README (feature, diagram, config, design decision, test table), `.env.example`, docker-compose.

**Test status:** all passing locally.

- server vitest: 112 (was 79)
- client vitest: 205 (was 178)
- Playwright e2e: 16 (was 14): restore reaches both browsers and Ctrl+Z undoes it; a newcomer restores the "before a restore" version
- lint, prettier, `tsc --noEmit` (both workspaces): clean

**Next steps**

1. (4:40 PM run) Rotation handle, and resizing a multi-selection as a group.
2. Final polish pass on the last run (Nov 27 10:40 PM): refresh the screenshot (maybe one with the History panel open), confirm CI green, report ALL TESTS PASSING / TESTS FAILING.

## 2026-11-26, 10:40 PM run (run 3 of the Nov 26-27 slot)

**Done**

- Read-only share links, enforced by the server (`server/src/share.ts`, `room.ts`, `server.ts`): `GET /api/rooms/<room>/view-link` returns a token that is the room name encrypted with AES-256-GCM (HKDF key from `SHARE_SECRET`, synthetic IV so each room has one stable link). `/ws/view/<token>` connections get the doc and presence; their document updates are dropped and counted (`whiteboard_readonly_updates_dropped_total`). Forged tokens get 403. Also fixed: broken percent-encoding in a room path now returns 400 instead of throwing.
- Client view-only mode (`?view=<token>`): select/pan only, no style panel or undo, no IndexedDB copy, "View only" badge, viewers shown as "(viewing)" in the people list. New `ShareMenu`: copy edit link or view-only link (token prefetched). Vite dev proxy forwards `/api`.
- Copy/cut/paste via native clipboard events (`client/src/board/clipboard.ts`): versioned JSON, strict validation and caps, paste centred at the pointer (or offset), one undo step via `Board.addShapes`. Arrow keys nudge (Shift = 10), a held key is one undo step.
- README, `.env.example`, docker-compose updated (`SHARE_SECRET`).

**Test status:** all passing locally.

- server vitest: 79 (was 58)
- client vitest: 178 (was 133)
- Playwright e2e: 14 (was 11): view link copied from the menu, viewer watches live and can't edit, a raw y-websocket client writing over the view socket reaches nobody (verified this test fails with enforcement switched off), forged link, cross-board copy/paste through the real clipboard, nudge, cut + undo
- lint, prettier, `tsc --noEmit` (both workspaces): clean

**Next steps (Nov 27 runs)**

1. Room history: periodic Yjs snapshots with a "restore version" panel.
2. Rotation handle, and resizing a multi-selection as a group.
3. Final polish pass on the last run (Nov 27 10:40 PM): refresh the screenshot, confirm CI green, report ALL TESTS PASSING / TESTS FAILING.

## 2026-11-26, 4:40 PM run (run 2 of the Nov 26-27 slot)

**Done**

- Resize handles (`client/src/board/resize.ts`): corner handles scale rectangles, ellipses, pen strokes (points are rescaled, flips mirror) and text (via font size); endpoint handles for lines and arrows. Shift locks aspect / snaps lines to 45 degrees. Computed from the shape at drag start (no drift), one undo step, only geometry fields written so a peer's concurrent recolour survives. `Board.resizeShape` swaps freehand points and origin in one transaction. Resize cursors on hover.
- Export (`client/src/board/exportSvg.ts`, `client/src/export/download.ts`, `ExportMenu`): PNG (2x, capped at 8192 px) or SVG of the board, or only the selection. SVG crops to painted bounds, escapes text and only allows plain colour values from peers.
- Offline support: `y-indexeddb` persistence per room (`whiteboard:<room>`), on by default, `VITE_OFFLINE=false` turns it off. Connection status tooltip says whether offline edits are kept on this device.
- README: features, architecture diagram, design decisions and test table updated.

**Test status:** all passing locally.

- server vitest: 58
- client vitest: 133 (was 88)
- Playwright e2e: 11 (was 8): resize sync, PNG+SVG downloads, offline edit + reload + reconnect (uses `context.routeWebSocket` to cut the socket; verified it fails with `VITE_OFFLINE=false`)
- lint, prettier, `tsc --noEmit` (both workspaces): clean

**Next steps (Nov 27 runs)**

1. Read-only share link or room snapshots/history (Yjs snapshots, "restore version").
2. Copy/paste between boards (clipboard JSON) and arrow keys to nudge the selection.
3. Rotation handle, and resizing a multi-selection as a group.
4. Final polish pass on the last run (Nov 27 10:40 PM), confirm CI green, report ALL TESTS PASSING / TESTS FAILING.

## 2026-11-26, first build (run 1 of the Nov 26-27 slot)

The repo was empty; scaffolded and built the whole stack.

**Done**

- `server/`: y-websocket-compatible Node + TypeScript sync server. Per-room `Y.Doc` + awareness, load-once/evict-when-empty room lifecycle, debounced atomic file snapshots with a max-wait cap and retry on failure, origin allowlist, per-room connection cap, max frame size, ping/pong heartbeat, `/healthz`, Prometheus `/metrics`, static client serving with SPA fallback, graceful SIGTERM flush. Latency benchmark in `server/bench/latency.ts`.
- `client/`: React 19 + TypeScript (Vite). Board model on Yjs (a `Y.Map` per shape, numeric z-order, `Y.Array` freehand points, RDP simplification, per-user `Y.UndoManager`). Tools: select/marquee/move, pan, rect, ellipse, line, arrow, pen, text, eraser. Style panel, duplicate, front/back, delete. Pan/zoom camera. Presence: cursors, peer selections, avatars, editable name. Connection status, share link. Peer colour clash resolution (a newer client picks a free palette colour).
- Tooling: ESLint (typescript-eslint, react-hooks), Prettier, strict tsconfig, Dockerfile (multi-stage, non-root, healthcheck), docker-compose, GitHub Actions CI (check, e2e, docker smoke), README with Mermaid diagrams and benchmarks.

**Test status:** all passing locally.

- server vitest: 58
- client vitest: 88
- Playwright e2e: 8 (multi-browser sync, per-user undo, presence, late join/reload, isolation, server restart + reconnect)
- lint, prettier, `tsc --noEmit` (both workspaces): clean

**Next steps (Nov 27 runs)**

1. Resize/rotate handles for selected shapes (box corners, line endpoints).
2. Offline support: `y-indexeddb` so a board loads instantly and edits made offline sync later. Add an e2e test that drops the network with `context.setOffline`.
3. Export the board as PNG or SVG.
4. Room snapshots/history (Yjs snapshots) or a read-only share link.
5. Final polish pass, and confirm CI is green on the last run.
