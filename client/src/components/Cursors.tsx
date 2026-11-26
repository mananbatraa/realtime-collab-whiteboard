import type { Camera } from '../board/camera';
import { worldToScreen } from '../board/camera';
import type { Peer } from '../collab/presence';

/** Other users' pointers, drawn in screen space so they keep a constant size. */
export function Cursors({ peers, camera }: { peers: Peer[]; camera: Camera }) {
  return (
    <div className="cursors" aria-hidden>
      {peers.map((peer) => {
        if (!peer.cursor) return null;
        const p = worldToScreen(camera, peer.cursor);
        return (
          <div
            key={peer.clientId}
            className="cursor"
            data-testid="peer-cursor"
            data-peer-name={peer.user.name}
            style={{ transform: `translate(${p.x}px, ${p.y}px)` }}
          >
            <svg width="18" height="18" viewBox="0 0 18 18">
              <path
                d="M1 1 L1 15 L5 11 L8 17 L10.5 16 L7.5 10 L13 10 Z"
                fill={peer.user.color}
                stroke="#fff"
                strokeWidth="1.2"
              />
            </svg>
            <span className="cursor-label" style={{ background: peer.user.color }}>
              {peer.user.name}
            </span>
          </div>
        );
      })}
    </div>
  );
}
