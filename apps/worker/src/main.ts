import { workerEnvSchema } from '@gifty/config';
import { createDatabase } from '@gifty/db';
import { createSmsProvider, loadSmsConfig } from '@gifty/sms';
import { Queue, Worker } from 'bullmq';
import IORedis from 'ioredis';
import pino from 'pino';
import {
  processNotificationJob,
  type NotificationJobPayload,
} from './processors/notifications.processor';
import {
  processOutboxRelayJob,
  type OutboxRelayJobPayload,
} from './processors/outbox-relay.processor';
import {
  processReconciliationJob,
  type ReconciliationJobPayload,
} from './processors/reconciliation.processor';
import { reconcileLedger } from './jobs/reconcile';
import { sweepExpiredPaymentCodes } from './jobs/expiry-sweep';
import { createOutboxHandler } from './outbox/handler';
import { createWorkerMetrics } from './observability/metrics';
import { startObservabilityServer } from './observability/server';
import { startOutboxRelayLoop } from './outbox/relay-loop';
import { DEFAULT_JOB_OPTIONS, QUEUE_NAMES } from './queues';

/** Local-only fallbacks: any other environment must configure its connections explicitly. */
function localDefault(value: string, name: string): string {
  const appEnv = process.env.APP_ENV ?? 'local';
  if (appEnv !== 'local') {
    throw new Error(`${name} must be set when APP_ENV=${appEnv}`);
  }
  return value;
}

async function main(): Promise<void> {
  const env = workerEnvSchema.parse({
    NODE_ENV: process.env.NODE_ENV,
    APP_ENV: process.env.APP_ENV,
    LOG_LEVEL: process.env.LOG_LEVEL,
    DATABASE_URL: process.env.DATABASE_URL ?? localDefault('postgresql://gifty_app:local_dev_only@localhost:5432/gifty_local', 'DATABASE_URL'),
    REDIS_URL: process.env.REDIS_URL ?? localDefault('redis://localhost:6379', 'REDIS_URL'),
    MARKET_COUNTRY_CODE: process.env.MARKET_COUNTRY_CODE,
    DEFAULT_CURRENCY_CODE: process.env.DEFAULT_CURRENCY_CODE,
    ONLINE_PAYMENTS_MODE: process.env.ONLINE_PAYMENTS_MODE,
    PARTNER_CASH_ENABLED: process.env.PARTNER_CASH_ENABLED,
    WORKER_CONCURRENCY: process.env.WORKER_CONCURRENCY,
    OUTBOX_POLL_INTERVAL_MS: process.env.OUTBOX_POLL_INTERVAL_MS,
    WORKER_METRICS_PORT: process.env.WORKER_METRICS_PORT,
    WORKER_METRICS_HOST: process.env.WORKER_METRICS_HOST,
  });

  const logger = pino({
    level: env.LOG_LEVEL,
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: { level: (label) => ({ level: label }) },
    base: { service: 'gifty-worker' },
    redact: {
      paths: ['*.otp', '*.pin', '*.cardCode', '*.secret', '*.token', 'otp', 'pin', 'cardCode', 'secret', 'token', 'code', '*.code'],
      censor: '[REDACTED]',
    },
  });

  const smsProvider = createSmsProvider(loadSmsConfig(process.env, { appEnv: env.APP_ENV }), {
    logger: {
      info: (obj, msg) => logger.info(obj, msg),
      warn: (obj, msg) => logger.warn(obj, msg),
      error: (obj, msg) => logger.error(obj, msg),
    },
  });

  const connection = new IORedis(env.REDIS_URL, {
    maxRetriesPerRequest: null,
  });

  const database = createDatabase(env.DATABASE_URL);
  const notificationsQueue = new Queue<NotificationJobPayload>(QUEUE_NAMES.NOTIFICATIONS, {
    connection,
    defaultJobOptions: DEFAULT_JOB_OPTIONS,
  });
  const monitoredQueues = [
    notificationsQueue,
    ...[QUEUE_NAMES.OUTBOX_RELAY, QUEUE_NAMES.RECONCILIATION].map(
      (name) => new Queue(name, { connection }),
    ),
  ];
  const metrics = createWorkerMetrics({ db: database.db, queues: monitoredQueues });
  const observability = startObservabilityServer({
    port: env.WORKER_METRICS_PORT,
    host: env.WORKER_METRICS_HOST,
    registry: metrics.registry,
    ready: async () => ({
      postgres: await database.pool.query('SELECT 1').then(() => 'up' as const, () => 'down' as const),
      redis: await connection.ping().then((pong) => (pong === 'PONG' ? ('up' as const) : ('down' as const)), () => 'down' as const),
    }),
  });
  const relay = startOutboxRelayLoop({
    db: database.db,
    handler: createOutboxHandler({ redis: connection, notifications: notificationsQueue, logger }),
    intervalMs: env.OUTBOX_POLL_INTERVAL_MS,
    logger,
  });
  const runSweep = () =>
    sweepExpiredPaymentCodes(database.db).then(
      (expired) => metrics.recordExpirySweep(expired),
      (err) => {
        metrics.recordExpirySweepError();
        logger.error({ err }, 'Expiry sweep failed');
      },
    );
  const runReconciliation = () =>
    reconcileLedger(database.db, logger).then(
      (report) =>
        metrics.recordReconciliation({ ok: report.ok, findings: report.ok ? 0 : report.findings.length }),
      (err) => {
        metrics.recordReconciliationError();
        logger.error({ err }, 'Reconciliation failed');
      },
    );
  const sweepTimer = setInterval(() => void runSweep(), 60_000);
  const reconcileTimer = setInterval(() => void runReconciliation(), 15 * 60_000);
  void runReconciliation();

  const workers = [
    new Worker<OutboxRelayJobPayload>(
      QUEUE_NAMES.OUTBOX_RELAY,
      (job) => processOutboxRelayJob(job, logger),
      { connection, concurrency: env.WORKER_CONCURRENCY },
    ),
    new Worker<NotificationJobPayload>(
      QUEUE_NAMES.NOTIFICATIONS,
      (job) => processNotificationJob(job, logger, { sms: smsProvider, db: database.db }),
      { connection, concurrency: env.WORKER_CONCURRENCY },
    ),
    new Worker<ReconciliationJobPayload>(
      QUEUE_NAMES.RECONCILIATION,
      (job) => processReconciliationJob(job, logger),
      { connection, concurrency: 1 },
    ),
  ];

  for (const worker of workers) {
    worker.on('failed', (job, err) => {
      metrics.recordJobFailure(worker.name);
      logger.error({ queue: worker.name, jobId: job?.id, err }, 'BullMQ job failed');
    });
  }

  logger.info(
    {
      queues: Object.values(QUEUE_NAMES),
      concurrency: env.WORKER_CONCURRENCY,
      appEnv: env.APP_ENV,
      smsProvider: smsProvider.name,
    },
    'GIFTY BullMQ worker started',
  );

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Shutting down GIFTY worker');
    clearInterval(sweepTimer);
    clearInterval(reconcileTimer);
    observability.close();
    await relay.stop();
    await Promise.allSettled(workers.map((w) => w.close()));
    await Promise.allSettled(monitoredQueues.map((q) => q.close()));
    await database.pool.end();
    await connection.quit();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
}

main().catch((err) => {
  console.error('Worker bootstrap failed:', err);
  process.exit(1);
});
