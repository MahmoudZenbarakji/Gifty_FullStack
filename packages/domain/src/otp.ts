import crypto from 'node:crypto';

export function generateOtpCode(): string {
  return String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
}

/** HMAC bound to the challenge id so a hash cannot be replayed against another challenge. */
export function hashOtp(secret: string, challengeId: string, code: string): string {
  return crypto.createHmac('sha256', secret).update(`${challengeId}:${code}`).digest('hex');
}

export function otpMatches(expectedHash: string, secret: string, challengeId: string, code: string): boolean {
  const actual = Buffer.from(hashOtp(secret, challengeId, code), 'hex');
  const expected = Buffer.from(expectedHash, 'hex');
  return actual.length === expected.length && crypto.timingSafeEqual(actual, expected);
}

export function hashSessionToken(secret: string, token: string): string {
  return crypto.createHmac('sha256', secret).update(token).digest('hex');
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('base64url');
}
