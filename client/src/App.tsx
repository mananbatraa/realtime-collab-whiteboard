import { useCallback, useEffect, useState } from 'react';
import { connect, randomRoomName, resolveServerUrl, roomFromSearch, type Connection } from './collab/connection';
import { loadIdentity, saveIdentity, type UserIdentity } from './collab/identity';
import { Whiteboard } from './components/Whiteboard';

/** Room from `?room=`, or a fresh one written back into the URL so it can be shared. */
function useRoom(): string {
  const [room] = useState(() => {
    const existing = roomFromSearch(window.location.search);
    if (existing) return existing;
    const fresh = randomRoomName();
    const url = new URL(window.location.href);
    url.searchParams.set('room', fresh);
    window.history.replaceState(null, '', url);
    return fresh;
  });
  return room;
}

export function App() {
  const room = useRoom();
  const [identity, setIdentity] = useState<UserIdentity>(() => loadIdentity());
  const [connection, setConnection] = useState<Connection | null>(null);

  useEffect(() => {
    const conn = connect(resolveServerUrl(window.location), room, loadIdentity());
    setConnection(conn);
    return () => {
      conn.destroy();
      setConnection(null);
    };
  }, [room]);

  const rename = useCallback((name: string) => {
    setIdentity((prev) => {
      const next = { ...prev, name };
      saveIdentity(next);
      return next;
    });
  }, []);

  if (!connection) return null;
  return <Whiteboard connection={connection} room={room} identity={identity} onRename={rename} />;
}
