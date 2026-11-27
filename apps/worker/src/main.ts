import { workerEnvSchema } from '@gifty/config';
import { createDatabase } from '@gifty/db';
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
import { startOutboxRelayLoop } from './outbox/relay-loop';
import { DEFAULT_JOB_OPTIONS, QUEUE_NAMES } from './queues';

async function main(): Promise<void> {
  const env = workerEnvSchema.parse({
    NODE_ENV: process.env.NODE_ENV,
    APP_ENV: process.env.APP_ENV,
    LOG_LEVEL: process.env.LOG_LEVEL,
    DATABASE_URL:
      process.env.DATABASE_URL ??
      'postgresql://gifty_app:local_dev_only@localhost:5432/gifty_local',
    REDIS_URL: process.env.REDIS_URL ?? 'redis://localhost:6379',
    MARKET_COUNTRY_CODE: process.env.MARKET_COUNTRY_CODE,
    DEFAULT_CURRENCY_CODE: process.env.DEFAULT_CURRENCY_CODE,
    ONLINE_PAYMENTS_MODE: process.env.ONLINE_PAYMENTS_MODE,
    PARTNER_CASH_ENABLED: process.env.PARTNER_CASH_ENABLED,
    WORKER_CONCURRENCY: process.env.WORKER_CONCURRENCY,
    OUTBOX_POLL_INTERVAL_MS: process.env.OUTBOX_POLL_INTERVAL_MS,
  });

  const logger = pino({
    level: env.LOG_LEVEL,
    base: { service: 'gifty-worker' },
    redact: {
      paths: ['*.otp', '*.pin', '*.cardCode', '*.secret', '*.token'],
      censor: '[REDACTED]',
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
  const relay = startOutboxRelayLoop({
    db: database.db,
    handler: createOutboxHandler({ redis: connection, notifications: notificationsQueue, logger }),
    intervalMs: env.OUTBOX_POLL_INTERVAL_MS,
    logger,
  });
  const sweepTimer = setInterval(() => {
    sweepExpiredPaymentCodes(database.db).catch((err) => logger.error({ err }, 'Expiry sweep failed'));
  }, 60_000);
  const reconcileTimer = setInterval(() => {
    reconcileLedger(database.db, logger).catch((err) => logger.error({ err }, 'Reconciliation failed'));
  }, 15 * 60_000);

  const workers = [
    new Worker<OutboxRelayJobPayload>(
      QUEUE_NAMES.OUTBOX_RELAY,
      (job) => processOutboxRelayJob(job, logger),
      { connection, concurrency: env.WORKER_CONCURRENCY },
    ),
    new Worker<NotificationJobPayload>(
      QUEUE_NAMES.NOTIFICATIONS,
      (job) => processNotificationJob(job, logger),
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
      logger.error({ queue: worker.name, jobId: job?.id, err }, 'BullMQ job failed');
    });
  }

  logger.info(
    {
      queues: Object.values(QUEUE_NAMES),
      concurrency: env.WORKER_CONCURRENCY,
      appEnv: env.APP_ENV,
    },
    'GIFTY BullMQ worker started',
  );

  const shutdown = async (signal: string) => {
    logger.info({ signal }, 'Shutting down GIFTY worker');
    clearInterval(sweepTimer);
    clearInterval(reconcileTimer);
    await relay.stop();
    await Promise.allSettled(workers.map((w) => w.close()));
    await notificationsQueue.close();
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
