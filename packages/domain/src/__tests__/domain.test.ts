import { describe, expect, it } from 'vitest';
import {
  assertOrderTransition,
  base32Encode,
  canTransitionPaymentCode,
  cardCodeLastFour,
  decryptCardCode,
  encryptCardCode,
  generateCardCode,
  generateOrderNumber,
  generatePaymentCode,
  generateTotpSecret,
  hashCardCode,
  hashOtp,
  hashPassword,
  isWellFormedCardCode,
  isWellFormedPaymentCode,
  maskCardCode,
  maskDestination,
  maskPersonName,
  normalizeCardCode,
  normalizeDestination,
  normalizePaymentCode,
  otpMatches,
  signWebhookPayload,
  totpCode,
  verifyPassword,
  verifyTotp,
  verifyWebhookSignature,
} from '../index';

const PEPPER = 'a'.repeat(64);
const KEY_V1 = 'b'.repeat(64);
const KEY_V2 = 'c'.repeat(64);

describe('card codes', () => {
  it('generates unique, well-formed, unambiguous codes', () => {
    const seen = new Set<string>();
    for (let i = 0; i < 500; i += 1) {
      const code = generateCardCode();
      expect(code).toMatch(/^[A-HJKMNP-Z2-9]{4}(-[A-HJKMNP-Z2-9]{4}){3}$/);
      expect(isWellFormedCardCode(code)).toBe(true);
      seen.add(code);
    }
    expect(seen.size).toBe(500);
  });

  it('hashes deterministically on the normalized code and depends on the pepper', () => {
    const code = 'ABCD-EFGH-JKMN-PQRS';
    expect(hashCardCode(PEPPER, code)).toBe(hashCardCode(PEPPER, 'abcd efgh jkmn pqrs'));
    expect(hashCardCode(PEPPER, code)).not.toBe(hashCardCode('d'.repeat(64), code));
    expect(() => hashCardCode('short', code)).toThrow();
  });

  it('masks everything except the last four characters', () => {
    const code = 'ABCD-EFGH-JKMN-PQRS';
    const masked = maskCardCode(cardCodeLastFour(code));
    expect(masked).toBe('****-****-****-PQRS');
    expect(masked).not.toContain('ABCD');
  });

  it('round-trips AES-256-GCM encryption, supports key rotation, and detects tampering', () => {
    const code = generateCardCode();
    const ring1 = { currentVersion: 1, keys: { 1: KEY_V1 } };
    const { encrypted, keyVersion } = encryptCardCode(ring1, code);
    expect(keyVersion).toBe(1);
    expect(encrypted).not.toContain(normalizeCardCode(code));
    expect(decryptCardCode(ring1, encrypted)).toBe(code);

    const rotated = { currentVersion: 2, keys: { 1: KEY_V1, 2: KEY_V2 } };
    expect(decryptCardCode(rotated, encrypted)).toBe(code);
    expect(encryptCardCode(rotated, code).keyVersion).toBe(2);

    const parts = encrypted.split('.');
    parts[3] = Buffer.from('tampered').toString('base64url');
    expect(() => decryptCardCode(ring1, parts.join('.'))).toThrow();
    expect(() => decryptCardCode({ currentVersion: 1, keys: { 1: KEY_V2 } }, encrypted)).toThrow();
  });
});

describe('payment codes and order numbers', () => {
  it('generates normalized payment codes that survive sloppy cashier input', () => {
    const code = generatePaymentCode();
    expect(isWellFormedPaymentCode(code)).toBe(true);
    expect(normalizePaymentCode(code.toLowerCase().replace('-', ' '))).toBe(code);
    expect(isWellFormedPaymentCode('00000-00000')).toBe(false);
    expect(generateOrderNumber()).toMatch(/^GFT-[A-HJKMNP-Z2-9]{8}$/);
  });
});

describe('passwords and TOTP', () => {
  it('verifies correct passwords only', async () => {
    const hash = await hashPassword('correct horse');
    expect(await verifyPassword('correct horse', hash)).toBe(true);
    expect(await verifyPassword('wrong', hash)).toBe(false);
    expect(await verifyPassword('anything', null)).toBe(false);
    expect(await verifyPassword('anything', 'not-a-hash')).toBe(false);
  });

  it('matches the RFC 6238 SHA-1 test vector and enforces the drift window', () => {
    const secret = base32Encode(Buffer.from('12345678901234567890'));
    expect(totpCode(secret, 59_000)).toBe('287082');
    expect(verifyTotp(secret, '287082', 59_000)).toBe(true);
    expect(verifyTotp(secret, '287082', 59_000 + 30_000)).toBe(true);
    expect(verifyTotp(secret, '287082', 59_000 + 120_000)).toBe(false);
    expect(verifyTotp(secret, 'abcdef', 59_000)).toBe(false);
    expect(verifyTotp('@@@not-base32@@@', '287082', 59_000)).toBe(false);
    expect(generateTotpSecret()).toMatch(/^[A-Z2-7]{32}$/);
  });
});


describe('OTP hashing and webhook signatures', () => {
  it('binds OTP hashes to the challenge id', () => {
    const hash = hashOtp('secret', 'challenge-1', '123456');
    expect(otpMatches(hash, 'secret', 'challenge-1', '123456')).toBe(true);
    expect(otpMatches(hash, 'secret', 'challenge-2', '123456')).toBe(false);
    expect(otpMatches(hash, 'secret', 'challenge-1', '654321')).toBe(false);
  });

  it('rejects tampered, stale, and malformed webhook signatures', () => {
    const body = JSON.stringify({ id: 'evt_1' });
    const now = 1_800_000_000_000;
    const header = signWebhookPayload('whsec', body, now);
    expect(verifyWebhookSignature('whsec', body, header, now)).toEqual({ ok: true });
    expect(verifyWebhookSignature('whsec', `${body} `, header, now)).toEqual({
      ok: false,
      reason: 'bad_signature',
    });
    expect(verifyWebhookSignature('other', body, header, now)).toEqual({
      ok: false,
      reason: 'bad_signature',
    });
    expect(verifyWebhookSignature('whsec', body, header, now + 10 * 60_000)).toEqual({
      ok: false,
      reason: 'stale',
    });
    expect(verifyWebhookSignature('whsec', body, 'garbage', now)).toEqual({
      ok: false,
      reason: 'malformed',
    });
    expect(verifyWebhookSignature('whsec', body, undefined, now)).toEqual({
      ok: false,
      reason: 'malformed',
    });
  });
});

describe('contacts and state machines', () => {
  it('normalizes Syrian phone numbers and emails', () => {
    for (const raw of ['0933 123 456'.replace(/ /g, '') + '', '+963933123456', '00963933123456', '963933123456']) {
      expect(normalizeDestination('sms', raw)).toBe('+963933123456');
    }
    expect(normalizeDestination('sms', '12345')).toBeNull();
    expect(normalizeDestination('email', ' Ali@Example.COM ')).toBe('ali@example.com');
    expect(normalizeDestination('email', 'nope')).toBeNull();
    expect(maskDestination('+963933123456')).toBe('+96393****56');
    expect(maskPersonName('Samer Haddad')).toBe('Sa***');
    expect(maskPersonName(null)).toBe('***');
  });

  it('only allows forward state transitions out of the pending states', () => {
    expect(() => assertOrderTransition('pending_payment', 'paid')).not.toThrow();
    expect(() => assertOrderTransition('paid', 'pending_payment')).toThrow();
    expect(canTransitionPaymentCode('pending', 'paid')).toBe(true);
    expect(canTransitionPaymentCode('paid', 'paid')).toBe(false);
    expect(canTransitionPaymentCode('expired', 'paid')).toBe(false);
  });
});
