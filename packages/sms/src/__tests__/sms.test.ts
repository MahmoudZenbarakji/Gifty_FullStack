import { describe, expect, it } from 'vitest';
import {
  createSmsProvider,
  formatSyrianMsisdn,
  HttpSmsProvider,
  loadSmsConfig,
  MemorySmsProvider,
  parseExtraFields,
  renderOtpMessage,
  renderTransactionalMessage,
  sanitizeGatewayText,
  SmsDeliveryError,
  StubSmsProvider,
  type FetchLike,
  type SmsLogger,
} from '../index';

const PHONE = '+963933123456';

function recordingLogger() {
  const lines: string[] = [];
  const push = (level: string) => (obj: Record<string, unknown>, msg: string) => {
    lines.push(`${level} ${msg} ${JSON.stringify(obj)}`);
  };
  const logger: SmsLogger = { info: push('info'), warn: push('warn'), error: push('error') };
  return { logger, lines };
}

interface Captured {
  url: string;
  init: RequestInit;
}

function fakeFetch(respond: () => Response | Promise<Response>): { fetch: FetchLike; calls: Captured[] } {
  const calls: Captured[] = [];
  return {
    calls,
    fetch: async (url, init) => {
      calls.push({ url, init });
      return respond();
    },
  };
}

function httpConfig(extra: Record<string, string> = {}) {
  return loadSmsConfig(
    { SMS_PROVIDER: 'http', SMS_HTTP_URL: 'https://sms.example.sy/api/send', SMS_HTTP_API_KEY: 'key-123', ...extra },
    { appEnv: 'production' },
  );
}

describe('SMS config and provider selection', () => {
  it('defaults to the stub provider and treats empty compose values as unset', () => {
    const config = loadSmsConfig({ SMS_PROVIDER: '', SMS_HTTP_URL: '' }, { appEnv: 'production' });
    expect(config.provider).toBe('stub');
    expect(config.http).toBeUndefined();
    expect(createSmsProvider(config)).toBeInstanceOf(StubSmsProvider);
    expect(config.limits).toEqual({ resendCooldownSeconds: 60, dailyPerDestination: 10, globalHourly: 300 });
  });

  it('selects the HTTP adapter when SMS_PROVIDER=http', () => {
    const provider = createSmsProvider(httpConfig());
    expect(provider).toBeInstanceOf(HttpSmsProvider);
    expect(provider.mode).toBe('live');
  });

  it('rejects incomplete or unsafe HTTP settings', () => {
    expect(() => loadSmsConfig({ SMS_PROVIDER: 'http' })).toThrow(/SMS_HTTP_URL/);
    expect(() => loadSmsConfig({ SMS_PROVIDER: 'http', SMS_HTTP_URL: 'https://x.sy' })).toThrow(/SMS_HTTP_API_KEY/);
    expect(() =>
      loadSmsConfig({ SMS_PROVIDER: 'http', SMS_HTTP_URL: 'http://x.sy', SMS_HTTP_API_KEY: 'k' }, { appEnv: 'production' }),
    ).toThrow(/https/);
    expect(() =>
      loadSmsConfig({ SMS_PROVIDER: 'http', SMS_HTTP_URL: 'https://x.sy', SMS_HTTP_AUTH: 'basic', SMS_HTTP_API_KEY: 'nocolon' }),
    ).toThrow(/username:password/);
    expect(() => httpConfig({ SMS_HTTP_SUCCESS_REGEX: '(' })).toThrow(/regular expression/);
    expect(() => httpConfig({ SMS_OTP_TEMPLATE_AR: 'no placeholder' })).toThrow(/\{code\}/);
    expect(() => parseExtraFields('broken')).toThrow(/name=value/);
  });

  it('allows plain http only for local/testing or when explicitly opted in', () => {
    const source = { SMS_PROVIDER: 'http', SMS_HTTP_URL: 'http://127.0.0.1:9999/send', SMS_HTTP_API_KEY: 'k' };
    expect(loadSmsConfig(source, { appEnv: 'local' }).http?.url).toContain('http://127.0.0.1:9999');
    expect(loadSmsConfig(source, { appEnv: 'testing' }).provider).toBe('http');
    expect(() => loadSmsConfig(source, { appEnv: 'production' })).toThrow();
    expect(loadSmsConfig({ ...source, SMS_HTTP_ALLOW_INSECURE: 'true' }, { appEnv: 'production' }).provider).toBe('http');
  });
});

describe('Syrian phone formatting and templates', () => {
  it('formats a normalized +963 number for gateways', () => {
    expect(formatSyrianMsisdn(PHONE, 'e164')).toBe('+963933123456');
    expect(formatSyrianMsisdn(PHONE, 'digits')).toBe('963933123456');
    expect(formatSyrianMsisdn(PHONE, 'local')).toBe('0933123456');
    expect(() => formatSyrianMsisdn('0933123456', 'digits')).toThrow();
  });

  it('renders Arabic and English OTP texts and honours overrides', () => {
    expect(renderOtpMessage({}, 'ar', '123456', 300)).toContain('123456');
    expect(renderOtpMessage({}, 'ar', '123456', 300)).toContain('5');
    expect(renderOtpMessage({}, 'en', '654321', 90)).toBe(
      'Your GIFTY verification code is 654321. It is valid for 2 minutes. Do not share it with anyone.',
    );
    expect(renderOtpMessage({ en: 'Code {code} ({minutes}m)' }, 'en', '111111', 300)).toBe('Code 111111 (5m)');
    expect(renderTransactionalMessage('card_issued', 'ar')).toBeTruthy();
    expect(renderTransactionalMessage('unknown_template', 'ar')).toBeNull();
  });
});

describe('StubSmsProvider', () => {
  it('delivers nothing and never logs the code, the text or the full number', async () => {
    const { logger, lines } = recordingLogger();
    const stub = new StubSmsProvider(logger);
    const result = await stub.sendOtp({ to: PHONE, code: '482913', ttlSeconds: 300 });
    await stub.sendTransactional({ to: PHONE, text: 'secret text 482913' });
    expect(result).toEqual({ provider: 'stub', mode: 'stub' });
    const logged = lines.join('\n');
    expect(logged).not.toContain('482913');
    expect(logged).not.toContain('secret text');
    expect(logged).not.toContain(PHONE);
    expect(logged).toContain('+96393****56');
  });
});

describe('HttpSmsProvider', () => {
  it('posts JSON with a bearer key, configured field names and the rendered OTP text', async () => {
    const { fetch, calls } = fakeFetch(() => new Response(JSON.stringify({ id: 'm-1' }), { status: 200 }));
    const provider = createSmsProvider(
      httpConfig({
        SMS_SENDER_ID: 'GIFTY',
        SMS_HTTP_FIELD_TO: 'recipient',
        SMS_HTTP_FIELD_MESSAGE: 'text',
        SMS_HTTP_FIELD_SENDER: 'sender',
        SMS_HTTP_FIELD_REFERENCE: 'ref',
        SMS_HTTP_EXTRA_FIELDS: 'type=unicode,priority=high',
        SMS_HTTP_RESPONSE_ID_FIELD: 'id',
        SMS_OTP_TEMPLATE_EN: 'Code {code}',
      }),
      { fetch },
    );
    const result = await provider.sendOtp({ to: PHONE, code: '123456', ttlSeconds: 300, locale: 'en', reference: 'ch-1' });

    expect(result).toEqual({ provider: 'http', mode: 'live', messageId: 'm-1' });
    expect(calls).toHaveLength(1);
    const call = calls[0]!;
    expect(call.url).toBe('https://sms.example.sy/api/send');
    expect(call.init.method).toBe('POST');
    const headers = call.init.headers as Record<string, string>;
    expect(headers.Authorization).toBe('Bearer key-123');
    expect(headers['Content-Type']).toContain('application/json');
    expect(JSON.parse(call.init.body as string)).toEqual({
      type: 'unicode',
      priority: 'high',
      recipient: '963933123456',
      text: 'Code 123456',
      sender: 'GIFTY',
      ref: 'ch-1',
    });
  });

  it('supports form posts with the key in the body, and GET with the key in the query', async () => {
    const form = fakeFetch(() => new Response('OK', { status: 200 }));
    await createSmsProvider(
      httpConfig({ SMS_HTTP_BODY_FORMAT: 'form', SMS_HTTP_AUTH: 'body', SMS_HTTP_AUTH_NAME: 'apikey', SMS_HTTP_TO_FORMAT: 'local' }),
      { fetch: form.fetch },
    ).sendTransactional({ to: PHONE, text: 'hello' });
    const params = new URLSearchParams(form.calls[0]!.init.body as string);
    expect(params.get('apikey')).toBe('key-123');
    expect(params.get('to')).toBe('0933123456');
    expect(params.get('message')).toBe('hello');
    expect((form.calls[0]!.init.headers as Record<string, string>)['Content-Type']).toContain('x-www-form-urlencoded');

    const get = fakeFetch(() => new Response('OK', { status: 200 }));
    await createSmsProvider(httpConfig({ SMS_HTTP_METHOD: 'GET', SMS_HTTP_AUTH: 'query', SMS_HTTP_TO_FORMAT: 'e164' }), {
      fetch: get.fetch,
    }).sendTransactional({ to: PHONE, text: 'hi' });
    const url = new URL(get.calls[0]!.url);
    expect(get.calls[0]!.init.method).toBe('GET');
    expect(get.calls[0]!.init.body).toBeUndefined();
    expect(url.searchParams.get('api_key')).toBe('key-123');
    expect(url.searchParams.get('to')).toBe('+963933123456');
  });

  it('supports basic and custom-header authentication', async () => {
    const basic = fakeFetch(() => new Response('{}', { status: 200 }));
    await createSmsProvider(httpConfig({ SMS_HTTP_AUTH: 'basic', SMS_HTTP_API_KEY: 'user:pass' }), {
      fetch: basic.fetch,
    }).sendTransactional({ to: PHONE, text: 'x' });
    expect((basic.calls[0]!.init.headers as Record<string, string>).Authorization).toBe(
      `Basic ${Buffer.from('user:pass').toString('base64')}`,
    );

    const header = fakeFetch(() => new Response('{}', { status: 200 }));
    await createSmsProvider(httpConfig({ SMS_HTTP_AUTH: 'header', SMS_HTTP_AUTH_NAME: 'X-Token' }), {
      fetch: header.fetch,
    }).sendTransactional({ to: PHONE, text: 'x' });
    expect((header.calls[0]!.init.headers as Record<string, string>)['X-Token']).toBe('key-123');
  });

  it('treats a 200 response that fails SMS_HTTP_SUCCESS_REGEX as a rejection', async () => {
    const ok = fakeFetch(() => new Response('{"status":"queued"}', { status: 200 }));
    const provider = (fetchLike: FetchLike) =>
      createSmsProvider(httpConfig({ SMS_HTTP_SUCCESS_REGEX: 'queued|sent' }), { fetch: fetchLike });
    await expect(provider(ok.fetch).sendTransactional({ to: PHONE, text: 'x' })).resolves.toMatchObject({ mode: 'live' });

    const bad = fakeFetch(() => new Response('{"status":"error"}', { status: 200 }));
    await expect(provider(bad.fetch).sendTransactional({ to: PHONE, text: 'x' })).rejects.toMatchObject({ retryable: false });
  });

  it('marks 5xx/429/network errors retryable and 4xx not, without leaking the code into logs', async () => {
    const { logger, lines } = recordingLogger();
    const make = (respond: () => Response | Promise<Response>) =>
      createSmsProvider(httpConfig(), { logger, fetch: fakeFetch(respond).fetch });

    await expect(
      make(() => new Response('server down for 123456', { status: 503 })).sendOtp({ to: PHONE, code: '123456', ttlSeconds: 300 }),
    ).rejects.toMatchObject({ name: 'SmsDeliveryError', retryable: true, status: 503 });
    await expect(
      make(() => new Response('slow down', { status: 429 })).sendTransactional({ to: PHONE, text: 'x' }),
    ).rejects.toMatchObject({ retryable: true });
    await expect(
      make(() => new Response('bad sender', { status: 400 })).sendTransactional({ to: PHONE, text: 'x' }),
    ).rejects.toMatchObject({ retryable: false, status: 400 });
    await expect(
      make(() => {
        throw new Error('ECONNREFUSED');
      }).sendTransactional({ to: PHONE, text: 'x' }),
    ).rejects.toBeInstanceOf(SmsDeliveryError);

    const logged = lines.join('\n');
    expect(logged).not.toContain('123456');
    expect(logged).not.toContain(PHONE);
    expect(logged).not.toContain('key-123');
  });

  it('sanitizes gateway text for logs', () => {
    expect(sanitizeGatewayText('code 123456 to 963933123456\n\nfailed')).toBe('code *** to *** failed');
    expect(sanitizeGatewayText('x'.repeat(500))).toHaveLength(200);
  });
});

describe('MemorySmsProvider', () => {
  it('records messages and can be told to fail once', async () => {
    const memory = new MemorySmsProvider();
    await memory.sendOtp({ to: PHONE, code: '111111', ttlSeconds: 60 });
    expect(memory.sent).toEqual([{ kind: 'otp', to: PHONE, text: '111111' }]);
    memory.failNext = new SmsDeliveryError('down', true);
    await expect(memory.sendTransactional({ to: PHONE, text: 'x' })).rejects.toThrow('down');
    await expect(memory.sendTransactional({ to: PHONE, text: 'x' })).resolves.toBeDefined();
  });
});
