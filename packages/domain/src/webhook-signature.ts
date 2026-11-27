import crypto from 'node:crypto';

export const WEBHOOK_TOLERANCE_SECONDS = 300;

/** Header format: `t=<unix seconds>,v1=<hex hmac-sha256 of "t.rawBody">`. */
export function signWebhookPayload(secret: string, rawBody: string, atMs: number = Date.now()): string {
  const timestamp = Math.floor(atMs / 1000);
  const mac = crypto.createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
  return `t=${timestamp},v1=${mac}`;
}

export type WebhookVerification =
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: 'malformed' | 'stale' | 'bad_signature' };

export function verifyWebhookSignature(
  secret: string,
  rawBody: string,
  header: string | undefined,
  atMs: number = Date.now(),
  toleranceSeconds: number = WEBHOOK_TOLERANCE_SECONDS,
): WebhookVerification {
  if (!header) {
    return { ok: false, reason: 'malformed' };
  }
  const fields = new Map(
    header.split(',').map((part) => {
      const [k, ...rest] = part.trim().split('=');
      return [k ?? '', rest.join('=')] as const;
    }),
  );
  const timestamp = Number(fields.get('t'));
  const signature = fields.get('v1');
  if (!Number.isInteger(timestamp) || !signature || !/^[0-9a-f]{64}$/.test(signature)) {
    return { ok: false, reason: 'malformed' };
  }
  if (Math.abs(Math.floor(atMs / 1000) - timestamp) > toleranceSeconds) {
    return { ok: false, reason: 'stale' };
  }
  const expected = crypto.createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest();
  const given = Buffer.from(signature, 'hex');
  if (expected.length !== given.length || !crypto.timingSafeEqual(expected, given)) {
    return { ok: false, reason: 'bad_signature' };
  }
  return { ok: true };
}
