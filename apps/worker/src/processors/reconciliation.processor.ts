import type { Job } from 'bullmq';
import type { Logger } from 'pino';

export interface ReconciliationJobPayload {
  readonly runDateIso: string;
  readonly correlationId: string;
}

/**
 * Phase 1 daily ledger reconciliation skeleton.
 * Full invariant queries (Debits == Credits, card balances == Liability) land with Phases 2-6.
 */
export async function processReconciliationJob(
  job: Pick<Job<ReconciliationJobPayload>, 'id' | 'data'>,
  logger: Logger,
): Promise<{ status: 'stub_checked'; runDateIso: string; discrepancyMinor: string }> {
  logger.info(
    {
      jobId: job.id,
      runDateIso: job.data.runDateIso,
      correlationId: job.data.correlationId,
    },
    'Ledger reconciliation stub executed',
  );
  return {
    status: 'stub_checked',
    runDateIso: job.data.runDateIso,
    discrepancyMinor: '0',
  };
}
