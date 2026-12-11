import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomSyrianPhone, startHarness, type Harness } from './harness';

describe.skipIf(!process.env.DATABASE_URL)('stub SMS provider keeps the testing/local path working', () => {
  let h: Harness;

  beforeAll(async () => {
    // OTP_EXPOSE_DEV_CODE false on purpose: local/testing + stub must still return devCode.
    h = await startHarness({ SMS_PROVIDER: 'stub', OTP_EXPOSE_DEV_CODE: 'false' });
  });

  afterAll(async () => {
    await h?.stop();
  });

  it('returns the dev code for stub SMS even without OTP_EXPOSE_DEV_CODE, and still signs in', async () => {
    const phone = randomSyrianPhone();
    const requested = await h.api('POST', '/auth/otp/request', { body: { channel: 'sms', destination: phone } });
    expect(requested.status).toBe(200);
    expect(requested.body.deliveryMode).toBe('stub');
    expect(requested.body.devCode).toMatch(/^\d{6}$/);

    const verified = await h.api('POST', '/auth/otp/verify', {
      body: { channel: 'sms', destination: phone, code: requested.body.devCode, displayName: 'Stub Tester' },
    });
    expect(verified.status).toBe(200);
    expect(verified.body.token).toBeTruthy();
  });
});
