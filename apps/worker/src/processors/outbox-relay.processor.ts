import type { Job } from 'bullmq';
import type { Logger } from 'pino';

export interface OutboxRelayJobPayload {
  readonly eventId: string;
  readonly eventType: string;
  readonly correlationId: string;
}

export async function processOutboxRelayJob(
  job: Pick<Job<OutboxRelayJobPayload>, 'id' | 'data'>,
  logger: Logger,
): Promise<{ status: 'stub_relayed'; eventId: string }> {
  logger.info(
    {
      jobId: job.id,
      eventId: job.data.eventId,
      eventType: job.data.eventType,
      correlationId: job.data.correlationId,
    },
    'Outbox relay stub processed event',
  );
  return { status: 'stub_relayed', eventId: job.data.eventId };
}
