import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomSyrianPhone, startHarness, type Harness } from './harness';

describe.skipIf(!process.env.DATABASE_URL)('stub SMS provider keeps the testing/local path working', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await startHarness({ SMS_PROVIDER: 'stub', OTP_EXPOSE_DEV_CODE: 'true' });
  });

  afterAll(async () => {
    await h?.stop();
  });

  it('returns the dev code, reports stub delivery and still signs in', async () => {
    const phone = randomSyrianPhone();
    const requested = await h.api('POST', '/auth/otp/request', { body: { channel: 'sms', destination: phone } });
    expect(requested.status).toBe(200);
    expect(requested.body.deliveryMode).toBe('stub');
    expect(requested.body.devCode).toMatch(/^\d{6}$/);
    const login = await h.customerLogin();
    expect(login.token).toBeTruthy();
  });
});

describe.skipIf(!process.env.DATABASE_URL)('stub SMS auto-exposes OTP without OTP_EXPOSE_DEV_CODE', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await startHarness({ SMS_PROVIDER: 'stub', OTP_EXPOSE_DEV_CODE: 'false' });
  });

  afterAll(async () => {
    await h?.stop();
  });

  it('still returns the dev code when OTP_EXPOSE_DEV_CODE is false but SMS_PROVIDER is stub', async () => {
    const phone = randomSyrianPhone();
    const requested = await h.api('POST', '/auth/otp/request', {
      body: { channel: 'sms', destination: phone },
    });
    expect(requested.status).toBe(200);
    expect(requested.body.deliveryMode).toBe('stub');
    expect(requested.body.devCode).toMatch(/^\d{6}$/);
  });
});
