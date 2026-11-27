import type { ReactNode } from 'react';
import type { UserIdentity } from '../collab/identity';
import type { ConnectionStatus } from '../collab/connection';
import type { Peer } from '../collab/presence';

interface PeerListProps {
  me: UserIdentity;
  peers: Peer[];
  status: ConnectionStatus;
  synced: boolean;
  /** Whether edits are kept on this device (IndexedDB) while offline. */
  savesLocally?: boolean;
  onRename(name: string): void;
  /** Rendered after the name field (the share button). */
  children?: ReactNode;
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');

export function PeerList({ me, peers, status, synced, savesLocally = false, onRename, children }: PeerListProps) {
  const label =
    status === 'connected' ? (synced ? 'Live' : 'Syncing…') : status === 'connecting' ? 'Connecting…' : 'Offline';
  const hint =
    status === 'connected'
      ? undefined
      : savesLocally
        ? 'Your edits are saved on this device and sync when the connection is back'
        : 'Edits made now are lost if you close this tab before reconnecting';
  return (
    <div className="peers">
      <span className={`status status-${status}`} role="status" data-testid="connection-status" title={hint}>
        <span className="status-dot" aria-hidden />
        {label}
      </span>
      <ul className="avatars" aria-label="People in this room">
        <li className="avatar" style={{ background: me.color }} title={`${me.name} (you)`}>
          {initials(me.name)}
        </li>
        {peers.map((p) => (
          <li
            key={p.clientId}
            className={p.viewer ? 'avatar avatar-viewer' : 'avatar'}
            style={{ background: p.user.color }}
            title={p.viewer ? `${p.user.name} (viewing)` : p.user.name}
            data-testid="peer-avatar"
          >
            {initials(p.user.name)}
          </li>
        ))}
      </ul>
      <input
        className="name-input"
        aria-label="Your name"
        defaultValue={me.name}
        maxLength={32}
        onBlur={(e) => {
          const name = e.currentTarget.value.trim();
          if (name && name !== me.name) onRename(name);
          else e.currentTarget.value = me.name;
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
      />
      {children}
    </div>
  );
}
