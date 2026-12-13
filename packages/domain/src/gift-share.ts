import { randomBytes } from 'node:crypto';

/** Opaque URL-safe share token for the gift unbox link (never the card code). */
export function generateGiftShareToken(): string {
  return randomBytes(32).toString('base64url');
}

const SHARE_TOKEN_PATTERN = /^[A-Za-z0-9_-]{32,64}$/;

export function isGiftShareToken(value: string): boolean {
  return SHARE_TOKEN_PATTERN.test(value);
}
