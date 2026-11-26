/// <reference types="vite/client" />

interface ImportMetaEnv {
  /** Override for the sync server WebSocket base URL, e.g. wss://board.example.com/ws */
  readonly VITE_WS_URL?: string;
  readonly VITE_OFFLINE?: string;
}
