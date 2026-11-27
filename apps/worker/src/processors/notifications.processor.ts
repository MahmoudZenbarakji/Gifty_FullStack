import type { Job } from 'bullmq';
import type { Logger } from 'pino';

export interface NotificationJobPayload {
  readonly channel: 'sms' | 'email' | 'in_app';
  readonly template: string;
  readonly locale: 'ar' | 'en';
  readonly recipientRef: string;
  readonly correlationId: string;
}

/**
 * Phase 1 notification worker stub.
 * Live SMS and email providers are not provisioned yet; local/staging use Mailpit or stub logs.
 */
export async function processNotificationJob(
  job: Pick<Job<NotificationJobPayload>, 'id' | 'data'>,
  logger: Logger,
): Promise<{ status: 'stub_sent'; channel: NotificationJobPayload['channel'] }> {
  logger.info(
    {
      jobId: job.id,
      channel: job.data.channel,
      template: job.data.template,
      locale: job.data.locale,
      correlationId: job.data.correlationId,
    },
    'Notification stub executed (no live SMS/email provider configured)',
  );
  return { status: 'stub_sent', channel: job.data.channel };
}
