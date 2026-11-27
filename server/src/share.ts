import { createCipheriv, createDecipheriv, createHmac, hkdfSync, randomBytes } from 'node:crypto';
import { isValidRoomName } from './persistence.js';

/**
 * Read-only share links.
 *
 * Knowing a room's name is what lets someone edit it, so a view-only link must
 * not reveal the name. A view token is the room name encrypted with a server
 * key (AES-256-GCM): the server can map it back to the room, a viewer can't.
 *
 * The IV is derived from the room name with a separate HMAC key (synthetic IV,
 * as in AES-SIV), so a room always gets the same token: the link is stable and
 * can be shared again, and the only reuse of an IV is for identical plaintext,
 * which GCM tolerates. Rotating SHARE_SECRET revokes every view link.
 */

const VERSION = 1;
const IV_BYTES = 12;
const TAG_BYTES = 16;

export class ShareTokens {
  private readonly encKey: Buffer;
  private readonly ivKey: Buffer;

  constructor(secret: string | Buffer) {
    const ikm = typeof secret === 'string' ? Buffer.from(secret, 'utf8') : secret;
    if (ikm.length < 16) throw new Error('share secret must be at least 16 bytes');
    this.encKey = Buffer.from(hkdfSync('sha256', ikm, Buffer.alloc(0), 'whiteboard view token enc v1', 32));
    this.ivKey = Buffer.from(hkdfSync('sha256', ikm, Buffer.alloc(0), 'whiteboard view token iv v1', 32));
  }

  /** A fresh random key, for when no secret is configured (links die on restart). */
  static random(): ShareTokens {
    return new ShareTokens(randomBytes(32));
  }

  /** The view-only token for a room. */
  viewToken(room: string): string {
    if (!isValidRoomName(room)) throw new Error('invalid room name');
    const plain = Buffer.from(room, 'utf8');
    const iv = createHmac('sha256', this.ivKey).update(plain).digest().subarray(0, IV_BYTES);
    const cipher = createCipheriv('aes-256-gcm', this.encKey, iv);
    cipher.setAAD(Buffer.from([VERSION]));
    const body = Buffer.concat([cipher.update(plain), cipher.final()]);
    return Buffer.concat([Buffer.from([VERSION]), iv, body, cipher.getAuthTag()]).toString('base64url');
  }

  /** The room a view token grants read access to, or null if it is forged, corrupt or for another key. */
  roomForViewToken(token: string): string | null {
    if (!/^[A-Za-z0-9_-]{1,256}$/.test(token)) return null;
    const raw = Buffer.from(token, 'base64url');
    if (raw.length < 1 + IV_BYTES + 1 + TAG_BYTES || raw[0] !== VERSION) return null;
    const iv = raw.subarray(1, 1 + IV_BYTES);
    const tag = raw.subarray(raw.length - TAG_BYTES);
    const body = raw.subarray(1 + IV_BYTES, raw.length - TAG_BYTES);
    try {
      const decipher = createDecipheriv('aes-256-gcm', this.encKey, iv);
      decipher.setAAD(Buffer.from([VERSION]));
      decipher.setAuthTag(tag);
      const room = Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
      return isValidRoomName(room) ? room : null;
    } catch {
      return null;
    }
  }
}
