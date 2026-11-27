import { useCallback, useEffect, useState } from 'react';
import {
  connect,
  randomRoomName,
  resolveServerUrl,
  roomFromSearch,
  viewTokenFromSearch,
  type BoardAccess,
  type Connection,
} from './collab/connection';
import { loadIdentity, saveIdentity, type UserIdentity } from './collab/identity';
import { Whiteboard } from './components/Whiteboard';

/**
 * What this page opens: `?view=<token>` is a view-only link, `?room=` an
 * editable room. With neither, a fresh room is created and written back into
 * the URL so it can be shared.
 */
function useAccess(): BoardAccess {
  const [access] = useState<BoardAccess>(() => {
    const token = viewTokenFromSearch(window.location.search);
    if (token) return { mode: 'view', token };
    const existing = roomFromSearch(window.location.search);
    if (existing) return { mode: 'edit', room: existing };
    const fresh = randomRoomName();
    const url = new URL(window.location.href);
    url.searchParams.set('room', fresh);
    window.history.replaceState(null, '', url);
    return { mode: 'edit', room: fresh };
  });
  return access;
}

export function App() {
  const access = useAccess();
  const [identity, setIdentity] = useState<UserIdentity>(() => loadIdentity());
  const [connection, setConnection] = useState<Connection | null>(null);

  useEffect(() => {
    const conn = connect(resolveServerUrl(window.location), access, loadIdentity());
    setConnection(conn);
    return () => {
      conn.destroy();
      setConnection(null);
    };
  }, [access]);

  const rename = useCallback((name: string) => {
    setIdentity((prev) => {
      const next = { ...prev, name };
      saveIdentity(next);
      return next;
    });
  }, []);

  if (!connection) return null;
  return (
    <Whiteboard
      connection={connection}
      room={access.mode === 'edit' ? access.room : null}
      identity={identity}
      onRename={rename}
    />
  );
}
