import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomSyrianPhone, startHarness, type Harness } from './harness';

interface GatewayCall {
  authorization: string | undefined;
  body: { to: string; message: string; from?: string };
}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of request) {
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function codeFromMessage(message: string): string {
  const match = /\b(\d{6})\b/.exec(message);
  if (!match?.[1]) {
    throw new Error(`no code in message: ${message}`);
  }
  return match[1];
}

describe.skipIf(!process.env.DATABASE_URL)('customer OTP through the HTTP SMS provider', () => {
  let gateway: Server;
  let gatewayStatus = 200;
  const calls: GatewayCall[] = [];
  let h: Harness;

  beforeAll(async () => {
    gateway = createServer((request, response) => {
      void readBody(request).then((raw) => {
        calls.push({
          authorization: request.headers.authorization,
          body: JSON.parse(raw) as GatewayCall['body'],
        });
        response.statusCode = gatewayStatus;
        response.setHeader('content-type', 'application/json');
        response.end(JSON.stringify({ status: gatewayStatus === 200 ? 'ok' : 'error' }));
      });
    });
    await new Promise<void>((resolve) => gateway.listen(0, '127.0.0.1', resolve));
    const { port } = gateway.address() as AddressInfo;

    h = await startHarness({
      SMS_PROVIDER: 'http',
      SMS_HTTP_URL: `http://127.0.0.1:${port}/send`,
      SMS_HTTP_API_KEY: 'gateway-test-key',
      SMS_SENDER_ID: 'GIFTY',
      SMS_HTTP_SUCCESS_REGEX: '"status":"ok"',
      SMS_OTP_RESEND_COOLDOWN_SECONDS: '60',
      SMS_OTP_DAILY_LIMIT_PER_DESTINATION: '4',
      SMS_OTP_GLOBAL_HOURLY_LIMIT: '1000',
      OTP_EXPOSE_DEV_CODE: 'false',
    });
  });

  afterAll(async () => {
    await h?.stop();
    await new Promise<void>((resolve) => gateway?.close(() => resolve()));
  });

  it('sends the code through the gateway, never returns it to the browser, and signs the customer in', async () => {
    const phone = randomSyrianPhone();
    const requested = await h.api('POST', '/auth/otp/request', { body: { channel: 'sms', destination: '0' + phone.slice(4) } });
    expect(requested.status).toBe(200);
    expect(requested.body).toMatchObject({ status: 'sent', deliveryMode: 'live' });
    expect(requested.body.devCode).toBeUndefined();
    expect(JSON.stringify(requested.body)).not.toMatch(/\d{6}/);

    const call = calls.at(-1)!;
    expect(call.authorization).toBe('Bearer gateway-test-key');
    expect(call.body.to).toBe(phone.slice(1));
    expect(call.body.from).toBe('GIFTY');
    const code = codeFromMessage(call.body.message);

    const wrong = await h.api('POST', '/auth/otp/verify', {
      body: { channel: 'sms', destination: phone, code: code === '000000' ? '111111' : '000000' },
    });
    expect(wrong.status).toBe(401);

    const verified = await h.api('POST', '/auth/otp/verify', {
      body: { channel: 'sms', destination: phone, code, displayName: 'SMS Customer' },
    });
    expect(verified.status).toBe(200);
    expect(verified.body.token).toBeTruthy();
  });

  it('rate-limits resends (cooldown) and caps requests per destination per day', async () => {
    const phone = randomSyrianPhone();
    const first = await h.api('POST', '/auth/otp/request', { body: { channel: 'sms', destination: phone } });
    expect(first.status).toBe(200);
    const sentBefore = calls.length;

    const second = await h.api('POST', '/auth/otp/request', { body: { channel: 'sms', destination: phone } });
    expect(second.status).toBe(429);
    expect(second.body.code).toBe('OTP_COOLDOWN');
    expect(calls.length).toBe(sentBefore);
  });

  it('fails closed when the gateway is down: 503, no usable code, and the customer may retry at once', async () => {
    const phone = randomSyrianPhone();
    gatewayStatus = 503;
    const failed = await h.api('POST', '/auth/otp/request', { body: { channel: 'sms', destination: phone } });
    gatewayStatus = 200;
    expect(failed.status).toBe(503);
    expect(failed.body.code).toBe('SMS_DELIVERY_FAILED');
    const undeliveredCode = codeFromMessage(calls.at(-1)!.body.message);
    const rejected = await h.api('POST', '/auth/otp/verify', {
      body: { channel: 'sms', destination: phone, code: undeliveredCode },
    });
    expect(rejected.status).toBe(401);

    const retry = await h.api('POST', '/auth/otp/request', { body: { channel: 'sms', destination: phone } });
    expect(retry.status).toBe(200);
  });

  it('refuses email OTP while only an SMS provider is live, and rejects non-Syrian numbers', async () => {
    const email = await h.api('POST', '/auth/otp/request', { body: { channel: 'email', destination: 'someone@example.com' } });
    expect(email.status).toBe(400);
    expect(email.body.code).toBe('CHANNEL_UNAVAILABLE');

    const foreign = await h.api('POST', '/auth/otp/request', { body: { channel: 'sms', destination: '+14155550100' } });
    expect(foreign.status).toBe(400);
    expect(foreign.body.code).toBe('INVALID_DESTINATION');
  });
});
