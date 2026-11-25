import type { JobsOptions } from 'bullmq';

export const QUEUE_NAMES = {
  OUTBOX_RELAY: 'gifty-outbox-relay',
  NOTIFICATIONS: 'gifty-notifications',
  RECONCILIATION: 'gifty-reconciliation',
  EXPIRY_SWEEP: 'gifty-expiry-sweep',
} as const;

export type QueueName = (typeof QUEUE_NAMES)[keyof typeof QUEUE_NAMES];

export const DEFAULT_JOB_OPTIONS: JobsOptions = {
  attempts: 5,
  backoff: {
    type: 'exponential',
    delay: 2_000,
  },
  removeOnComplete: {
    age: 3_600,
    count: 1_000,
  },
  removeOnFail: false,
};
