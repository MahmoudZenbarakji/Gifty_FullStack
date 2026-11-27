import { Counter, Gauge, Registry, collectDefaultMetrics } from 'prom-client';
import { sql } from 'drizzle-orm';
import type { GiftyDatabase } from '@gifty/db';
import type { Queue } from 'bullmq';

export interface WorkerMetrics {
  readonly registry: Registry;
  recordReconciliation(result: { ok: boolean; findings: number }): void;
  recordReconciliationError(): void;
  recordExpirySweep(expired: number): void;
  recordExpirySweepError(): void;
  recordJobFailure(queue: string): void;
}

export interface WorkerMetricsSources {
  readonly db: GiftyDatabase;
  readonly queues: readonly Queue[];
}

/**
 * Prometheus registry for the worker. Queue depth and outbox lag are read at scrape time so the
 * values are always current; reconciliation and sweep results are pushed by the scheduled jobs.
 */
export function createWorkerMetrics(sources: WorkerMetricsSources): WorkerMetrics {
  const registry = new Registry();
  registry.setDefaultLabels({ service: 'gifty-worker' });
  collectDefaultMetrics({ register: registry });

  new Gauge({
    name: 'gifty_outbox_events',
    help: 'Outbox events by status (failed = dead-lettered)',
    labelNames: ['status'] as const,
    registers: [registry],
    async collect() {
      const rows = await sources.db.execute<{ status: string; count: string }>(
        sql`SELECT status::text AS status, count(*)::text AS count FROM outbox_events WHERE status <> 'published' GROUP BY status`,
      );
      this.reset();
      for (const status of ['pending', 'failed']) {
        this.set({ status }, 0);
      }
      for (const row of rows.rows) {
        this.set({ status: row.status }, Number(row.count));
      }
    },
  });

  new Gauge({
    name: 'gifty_outbox_oldest_pending_age_seconds',
    help: 'Age of the oldest outbox event that is due but not yet published (relay lag)',
    registers: [registry],
    async collect() {
      const rows = await sources.db.execute<{ age: string | null }>(
        sql`SELECT EXTRACT(EPOCH FROM (now() - min(available_at)))::text AS age FROM outbox_events WHERE status = 'pending' AND available_at <= now()`,
      );
      this.set(Math.max(Number(rows.rows[0]?.age ?? 0), 0));
    },
  });

  new Gauge({
    name: 'gifty_queue_jobs',
    help: 'BullMQ jobs per queue and state',
    labelNames: ['queue', 'state'] as const,
    registers: [registry],
    async collect() {
      this.reset();
      for (const queue of sources.queues) {
        const counts = await queue.getJobCounts('waiting', 'active', 'delayed', 'failed');
        for (const [state, count] of Object.entries(counts)) {
          this.set({ queue: queue.name, state }, count);
        }
      }
    },
  });

  const reconciliationOk = new Gauge({
    name: 'gifty_ledger_reconciliation_ok',
    help: '1 when the last ledger reconciliation found no violations, 0 otherwise',
    registers: [registry],
  });
  const reconciliationFindings = new Gauge({
    name: 'gifty_ledger_reconciliation_findings',
    help: 'Number of violations found by the last ledger reconciliation',
    registers: [registry],
  });
  const reconciliationLastRun = new Gauge({
    name: 'gifty_ledger_reconciliation_last_run_timestamp_seconds',
    help: 'Unix time of the last completed ledger reconciliation',
    registers: [registry],
  });
  const reconciliationErrors = new Counter({
    name: 'gifty_ledger_reconciliation_errors_total',
    help: 'Reconciliation runs that crashed before producing a result',
    registers: [registry],
  });
  const sweepExpired = new Counter({
    name: 'gifty_payment_codes_expired_total',
    help: 'Partner payment codes expired by the sweep',
    registers: [registry],
  });
  const sweepErrors = new Counter({
    name: 'gifty_expiry_sweep_errors_total',
    help: 'Expiry sweep runs that failed',
    registers: [registry],
  });
  const jobFailures = new Counter({
    name: 'gifty_queue_job_failures_total',
    help: 'BullMQ job failures by queue',
    labelNames: ['queue'] as const,
    registers: [registry],
  });

  return {
    registry,
    recordReconciliation({ ok, findings }) {
      reconciliationOk.set(ok ? 1 : 0);
      reconciliationFindings.set(findings);
      reconciliationLastRun.set(Math.floor(Date.now() / 1000));
    },
    recordReconciliationError() {
      reconciliationErrors.inc();
    },
    recordExpirySweep(expired) {
      sweepExpired.inc(expired);
    },
    recordExpirySweepError() {
      sweepErrors.inc();
    },
    recordJobFailure(queue) {
      jobFailures.inc({ queue });
    },
  };
}
