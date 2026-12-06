import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import { env } from './env';

/**
 * Platform tokens stored on a community row (Slack bot tokens), encrypted with AES-256-GCM.
 * Stored as `v1.<iv>.<tag>.<ciphertext>`, each part base64url. The key is derived from
 * CREDENTIALS_KEY; production refuses to use the development fallback.
 */

function key(secret = env.CREDENTIALS_KEY): Buffer {
  if (!secret) {
    if (env.NODE_ENV === 'production') throw new Error('CREDENTIALS_KEY must be set in production to store Slack tokens');
    secret = 'dev-only-credentials-key';
  }
  return createHash('sha256').update(secret).digest();
}

export function encryptCredential(plain: string, secret?: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(secret), iv);
  const data = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), data.toString('base64url')].join('.');
}

/** The token, or throws when it was encrypted with another key or tampered with. */
export function decryptCredential(stored: string, secret?: string): string {
  const [version, iv, tag, data] = stored.split('.');
  if (version !== 'v1' || !iv || !tag || data === undefined) throw new Error('Unreadable stored credential');
  const decipher = createDecipheriv('aes-256-gcm', key(secret), Buffer.from(iv, 'base64url'));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8');
}
