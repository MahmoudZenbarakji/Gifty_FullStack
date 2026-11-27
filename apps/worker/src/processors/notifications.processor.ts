import { UnrecoverableError, type Job } from 'bullmq';
import { and, eq } from 'drizzle-orm';
import type { Logger } from 'pino';
import { users, type GiftyDatabase } from '@gifty/db';
import { renderTransactionalMessage, SmsDeliveryError, type SmsLocale, type SmsProvider } from '@gifty/sms';

export interface NotificationJobPayload {
  readonly channel: 'sms' | 'email' | 'in_app';
  readonly template: string;
  readonly locale: 'ar' | 'en';
  readonly recipientRef: string;
  readonly correlationId: string;
}

export interface NotificationDeps {
  readonly sms: SmsProvider;
  readonly db: GiftyDatabase;
}

export type NotificationJobResult = {
  status: 'stub_sent' | 'sent' | 'skipped';
  channel: NotificationJobPayload['channel'];
};

/**
 * Customer notifications. SMS goes through the shared provider (`SMS_PROVIDER`); without deps, or
 * with the stub provider, nothing is delivered. Email and in-app have no provider yet. Message text
 * is looked up by template name so job payloads never carry personal data or codes.
 */
export async function processNotificationJob(
  job: Pick<Job<NotificationJobPayload>, 'id' | 'data'>,
  logger: Logger,
  deps?: NotificationDeps,
): Promise<NotificationJobResult> {
  const { channel, template, locale, correlationId } = job.data;
  const context = { jobId: job.id, channel, template, locale, correlationId };

  if (channel !== 'sms' || !deps || deps.sms.mode === 'stub') {
    logger.info(context, 'Notification stub executed (no live provider for this channel)');
    return { status: 'stub_sent', channel };
  }

  const text = renderTransactionalMessage(template, locale as SmsLocale);
  if (!text) {
    logger.warn(context, 'Notification skipped: no SMS text for this template');
    return { status: 'skipped', channel };
  }

  const [recipient] = await deps.db
    .select({ phone: users.phone, status: users.status })
    .from(users)
    .where(and(eq(users.id, job.data.recipientRef), eq(users.realm, 'customer')))
    .limit(1);
  if (!recipient?.phone || recipient.status !== 'active') {
    logger.warn(context, 'Notification skipped: recipient has no phone or is not active');
    return { status: 'skipped', channel };
  }

  try {
    const result = await deps.sms.sendTransactional({
      to: recipient.phone,
      text,
      reference: `notify-${String(job.id ?? correlationId)}`.slice(0, 64),
    });
    logger.info({ ...context, provider: result.provider, messageId: result.messageId }, 'Notification SMS sent');
    return { status: 'sent', channel };
  } catch (error) {
    if (error instanceof SmsDeliveryError && !error.retryable) {
      throw new UnrecoverableError(error.message);
    }
    throw error;
  }
}
