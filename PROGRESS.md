# Progress

Handoff notes between build runs. Newest first.

## 2026-11-26, first build (run 1 of the Nov 26-27 slot)

The repo was empty; scaffolded and built the whole stack.

**Done**

- `server/`: y-websocket-compatible Node + TypeScript sync server. Per-room `Y.Doc` + awareness, load-once/evict-when-empty room lifecycle, debounced atomic file snapshots with a max-wait cap and retry on failure, origin allowlist, per-room connection cap, max frame size, ping/pong heartbeat, `/healthz`, Prometheus `/metrics`, static client serving with SPA fallback, graceful SIGTERM flush. Latency benchmark in `server/bench/latency.ts`.
- `client/`: React 19 + TypeScript (Vite). Board model on Yjs (a `Y.Map` per shape, numeric z-order, `Y.Array` freehand points, RDP simplification, per-user `Y.UndoManager`). Tools: select/marquee/move, pan, rect, ellipse, line, arrow, pen, text, eraser. Style panel, duplicate, front/back, delete. Pan/zoom camera. Presence: cursors, peer selections, avatars, editable name. Connection status, share link.
- Tooling: ESLint (typescript-eslint, react-hooks), Prettier, strict tsconfig, Dockerfile (multi-stage, non-root, healthcheck), docker-compose, GitHub Actions CI (check, e2e, docker smoke), README with Mermaid diagrams and benchmarks.

**Test status:** all passing locally.

- server vitest: 58
- client vitest: 83
- Playwright e2e: 8 (multi-browser sync, per-user undo, presence, late join/reload, isolation, server restart + reconnect)
- lint, prettier, `tsc --noEmit` (both workspaces): clean

**Next steps (Nov 27 runs)**

1. Resize/rotate handles for selected shapes (box corners, line endpoints).
2. Offline support: `y-indexeddb` so a board loads instantly and edits made offline sync later. Add an e2e test that drops the network with `context.setOffline`.
3. Export the board as PNG or SVG.
4. Make peer colours unique within a room (derive from clientID when they clash).
5. Room snapshots/history (Yjs snapshots) or a read-only share link.
6. Final polish pass, and confirm CI is green on the last run.
