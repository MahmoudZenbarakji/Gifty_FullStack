import { describe, expect, it } from 'vitest';
import {
  createGiftyApiClient,
  createOrderSchema,
  deductCardSchema,
  formatMinorAmount,
  GiftyApiError,
  parseMajorToMinor,
  verifyOtpSchema,
} from '../index';

describe('@gifty/contracts', () => {
  it('rejects non-integer, zero, negative, and float order amounts', () => {
    const productId = '3f2b7c4e-90c8-4a53-8d4e-6a9d0f0b9a11';
    expect(createOrderSchema.safeParse({ productId, amountMinor: '5000000' }).success).toBe(true);
    for (const amountMinor of ['0', '-5', '10.5', '1e6', '', 'abc', '01']) {
      expect(createOrderSchema.safeParse({ productId, amountMinor }).success).toBe(false);
    }
    expect(createOrderSchema.safeParse({ productId, amountMinor: 5000000 }).success).toBe(false);
  });

  it('requires six digit OTP codes', () => {
    const base = { channel: 'sms', destination: '0933123456' };
    expect(verifyOtpSchema.safeParse({ ...base, code: '123456' }).success).toBe(true);
    expect(verifyOtpSchema.safeParse({ ...base, code: '12345' }).success).toBe(false);
  });

  it('formats minor units without floating point math', () => {
    expect(formatMinorAmount('5000000', 'SYP', 'en')).toBe('50,000 SYP');
    expect(formatMinorAmount('12345', 'USD', 'en')).toBe('123.45 USD');
    expect(formatMinorAmount('9007199254740993123', 'SYP', 'en')).toContain('90,071,992,547,409,931');
    expect(formatMinorAmount('5000000', 'SYP', 'ar')).toContain('٥٠');
  });

  it('wraps API failures in GiftyApiError and sends auth/idempotency headers', async () => {
    const calls: { url: string; headers: Record<string, string> }[] = [];
    const fetchImpl = (async (url: string, init: RequestInit) => {
      calls.push({ url, headers: init.headers as Record<string, string> });
      return new Response(JSON.stringify({ statusCode: 409, message: 'nope', code: 'already_paid' }), {
        status: 409,
      });
    }) as unknown as typeof fetch;
    const client = createGiftyApiClient({ baseUrl: 'http://api.test/', fetchImpl });
    await expect(
      client.request('/x', { body: { a: 1 }, token: 't0k', idempotencyKey: 'key-12345678' }),
    ).rejects.toMatchObject({ status: 409, code: 'already_paid' });
    expect(calls[0]?.url).toBe('http://api.test/x');
    expect(calls[0]?.headers.authorization).toBe('Bearer t0k');
    expect(calls[0]?.headers['idempotency-key']).toBe('key-12345678');
    expect(new GiftyApiError(500, null).message).toContain('500');
  });

  it('parses typed amounts to minor units with string math only', () => {
    expect(parseMajorToMinor('1500')).toBe('150000');
    expect(parseMajorToMinor('1,500.5')).toBe('150050');
    expect(parseMajorToMinor('٢٥٠٫٧٥')).toBe('25075');
    expect(parseMajorToMinor('0')).toBeNull();
    expect(parseMajorToMinor('1.234')).toBeNull();
    expect(parseMajorToMinor('-5')).toBeNull();
    expect(parseMajorToMinor('abc')).toBeNull();
  });

  it('validates deduct bodies as positive integer minor units', () => {
    expect(deductCardSchema.safeParse({ amountMinor: '250000' }).success).toBe(true);
    expect(deductCardSchema.safeParse({ amountMinor: '0' }).success).toBe(false);
    expect(deductCardSchema.safeParse({ amountMinor: '-1' }).success).toBe(false);
    expect(deductCardSchema.safeParse({ amountMinor: '1.5' }).success).toBe(false);
  });
});
