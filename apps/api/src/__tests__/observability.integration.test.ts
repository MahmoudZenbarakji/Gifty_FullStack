import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { startHarness, type Harness } from './harness';

describe.skipIf(!process.env.DATABASE_URL)('API health, metrics and response headers', () => {
  let h: Harness;

  beforeAll(async () => {
    h = await startHarness();
  });

  afterAll(async () => {
    await h?.stop();
  });

  it('serves readiness with both Postgres and Redis up before any rate-limited request', async () => {
    const response = await h.api('GET', '/health/ready');
    expect(response.status).toBe(200);
    expect(response.body.checks).toEqual({ postgres: 'up', redis: 'up' });
  });

  it('exposes Prometheus metrics labelled by route template, not raw URL', async () => {
    await h.api('GET', '/health/live');
    await h.api('GET', '/orders/00000000-0000-0000-0000-000000000000');
    const response = await h.api('GET', '/metrics');
    expect(response.status).toBe(200);
    const text = String(response.body);
    expect(text).toContain('gifty_http_requests_total');
    expect(text).toContain('route="/health/live"');
    expect(text).toContain('route="/orders/:id"');
    expect(text).not.toContain('00000000-0000-0000-0000-000000000000');
    expect(text).toContain('process_cpu_user_seconds_total');
  });

  it('marks API responses as non-cacheable and non-sniffable and echoes a correlation id', async () => {
    const response = await h.api('GET', '/health/live', { headers: { 'x-correlation-id': 'phase5-corr-1' } });
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['x-correlation-id']).toBe('phase5-corr-1');
  });
});
