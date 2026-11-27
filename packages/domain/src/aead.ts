import crypto from 'node:crypto';

const VERSION_PREFIX = 'v';

export function parseHexKey(hex: string, label: string): Buffer {
  if (!/^[0-9a-fA-F]{64}$/.test(hex)) {
    throw new Error(`${label} must be 64 hex characters (32 bytes)`);
  }
  return Buffer.from(hex, 'hex');
}

/**
 * AES-256-GCM envelope: `v<keyVersion>.<iv>.<tag>.<ciphertext>` (base64url segments).
 * The key version is embedded so keys can rotate without breaking old rows.
 */
export function encryptString(
  key: Buffer,
  keyVersion: number,
  plaintext: string,
  aad?: string,
): string {
  if (key.length !== 32) {
    throw new Error('AES-256-GCM key must be 32 bytes');
  }
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  if (aad) {
    cipher.setAAD(Buffer.from(aad, 'utf8'));
  }
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [
    `${VERSION_PREFIX}${keyVersion}`,
    iv.toString('base64url'),
    tag.toString('base64url'),
    ciphertext.toString('base64url'),
  ].join('.');
}

export function readKeyVersion(envelope: string): number {
  const header = envelope.split('.')[0] ?? '';
  const match = /^v(\d+)$/.exec(header);
  if (!match?.[1]) {
    throw new Error('Malformed encrypted envelope');
  }
  return Number(match[1]);
}

export function decryptString(
  keyForVersion: (version: number) => Buffer,
  envelope: string,
  aad?: string,
): string {
  const parts = envelope.split('.');
  if (parts.length !== 4) {
    throw new Error('Malformed encrypted envelope');
  }
  const [, ivB64, tagB64, ctB64] = parts as [string, string, string, string];
  const key = keyForVersion(readKeyVersion(envelope));
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(ivB64, 'base64url'));
  decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
  if (aad) {
    decipher.setAAD(Buffer.from(aad, 'utf8'));
  }
  return Buffer.concat([
    decipher.update(Buffer.from(ctB64, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
}
