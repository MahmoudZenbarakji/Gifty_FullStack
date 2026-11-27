import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { createTestDatabase, type TestDatabase } from '@gifty/db/testing';
import { createWorkerMetrics } from '../observability/metrics';

describe.skipIf(!process.env.DATABASE_URL)('worker Prometheus metrics', () => {
  let db: TestDatabase;

  beforeAll(async () => {
    db = await createTestDatabase();
  });

  afterAll(async () => {
    await db?.drop();
  });

  it('reports outbox backlog, dead letters and reconciliation state', async () => {
    await db.db.execute(sql`
      INSERT INTO outbox_events (aggregate_type, aggregate_id, event_type, payload_json, correlation_id, status, available_at)
      VALUES ('order', 'o1', 'ORDER_PAID_BY_PARTNER', '{}'::jsonb, 'c1', 'pending', now() - interval '90 seconds'),
             ('order', 'o2', 'ORDER_PAID_BY_PARTNER', '{}'::jsonb, 'c2', 'failed', now())`);

    const metrics = createWorkerMetrics({ db: db.db, queues: [] });
    metrics.recordReconciliation({ ok: false, findings: 2 });
    metrics.recordJobFailure('gifty-notifications');

    const text = await metrics.registry.metrics();
    expect(text).toMatch(/gifty_outbox_events\{status="pending"[^}]*\} 1/);
    expect(text).toMatch(/gifty_outbox_events\{status="failed"[^}]*\} 1/);
    const lag = /gifty_outbox_oldest_pending_age_seconds\{[^}]*\} ([0-9.]+)/.exec(text);
    expect(Number(lag?.[1])).toBeGreaterThanOrEqual(89);
    expect(text).toMatch(/gifty_ledger_reconciliation_ok\{[^}]*\} 0/);
    expect(text).toMatch(/gifty_ledger_reconciliation_findings\{[^}]*\} 2/);
    expect(text).toMatch(/gifty_queue_job_failures_total\{queue="gifty-notifications"[^}]*\} 1/);
  });
});
