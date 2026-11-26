import type { UserIdentity } from '../collab/identity';
import type { ConnectionStatus } from '../collab/connection';
import type { Peer } from '../collab/presence';

interface PeerListProps {
  me: UserIdentity;
  peers: Peer[];
  status: ConnectionStatus;
  synced: boolean;
  onRename(name: string): void;
  onCopyLink(): void;
  copied: boolean;
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');

export function PeerList({ me, peers, status, synced, onRename, onCopyLink, copied }: PeerListProps) {
  const label =
    status === 'connected' ? (synced ? 'Live' : 'Syncing…') : status === 'connecting' ? 'Connecting…' : 'Offline';
  return (
    <div className="peers">
      <span className={`status status-${status}`} role="status" data-testid="connection-status">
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
            className="avatar"
            style={{ background: p.user.color }}
            title={p.user.name}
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
      <button type="button" className="text-button primary" onClick={onCopyLink}>
        {copied ? 'Link copied' : 'Share'}
      </button>
    </div>
  );
}
