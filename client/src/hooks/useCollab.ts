import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { Awareness } from 'y-protocols/awareness';
import type { WebsocketProvider } from 'y-websocket';
import type { ConnectionStatus } from '../collab/connection';
import { getPeers, type Peer } from '../collab/presence';

/** Other people in the room, updated as their presence changes. */
export function usePeers(awareness: Awareness): Peer[] {
  const cache = useRef<{ version: number; peers: Peer[] }>({ version: -1, peers: [] });
  const version = useRef(0);
  return useSyncExternalStore(
    (onChange) => {
      const handler = () => {
        version.current++;
        onChange();
      };
      awareness.on('change', handler);
      return () => awareness.off('change', handler);
    },
    () => {
      if (cache.current.version !== version.current) {
        cache.current = { version: version.current, peers: getPeers(awareness) };
      }
      return cache.current.peers;
    },
  );
}

export function useConnectionStatus(provider: WebsocketProvider): {
  status: ConnectionStatus;
  synced: boolean;
} {
  const [status, setStatus] = useState<ConnectionStatus>(
    provider.wsconnected ? 'connected' : 'connecting',
  );
  const [synced, setSynced] = useState(provider.synced);
  useEffect(() => {
    const onStatus = ({ status: s }: { status: ConnectionStatus }) => setStatus(s);
    const onSync = (isSynced: boolean) => setSynced(isSynced);
    provider.on('status', onStatus);
    provider.on('sync', onSync);
    // The provider may have connected between render and this effect.
    setStatus(provider.wsconnected ? 'connected' : provider.wsconnecting ? 'connecting' : 'disconnected');
    setSynced(provider.synced);
    return () => {
      provider.off('status', onStatus);
      provider.off('sync', onSync);
    };
  }, [provider]);
  return { status, synced };
}
