/// <reference types="vitest/config" />
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// In dev, the client runs on :5173 and proxies /ws to the sync server, so the
// app always talks to "same origin /ws" exactly like in production.
const wsTarget = process.env.WS_PROXY_TARGET ?? 'ws://localhost:1234';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/ws': { target: wsTarget, ws: true },
    },
  },
  preview: {
    port: 4173,
    proxy: {
      '/ws': { target: wsTarget, ws: true },
    },
  },
  build: {
    sourcemap: true,
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    css: false,
  },
});
