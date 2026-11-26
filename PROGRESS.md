# Progress

Handoff notes between build runs. Newest first.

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
