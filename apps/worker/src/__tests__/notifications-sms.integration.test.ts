import { randomUUID } from 'node:crypto';
import pino from 'pino';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { users } from '@gifty/db';
import { createTestDatabase, type TestDatabase } from '@gifty/db/testing';
import { MemorySmsProvider, SmsDeliveryError, StubSmsProvider } from '@gifty/sms';
import { processNotificationJob, type NotificationJobPayload } from '../processors/notifications.processor';

const logger = pino({ level: 'silent' });

function job(recipientRef: string, template = 'card_issued', channel: NotificationJobPayload['channel'] = 'sms') {
  return { id: 'job-1', data: { channel, template, locale: 'ar', recipientRef, correlationId: 'corr-1' } as NotificationJobPayload };
}

describe.skipIf(!process.env.DATABASE_URL)('notification worker sends SMS through the shared provider', () => {
  let db: TestDatabase;
  let customerId: string;

  beforeAll(async () => {
    db = await createTestDatabase();
    const [customer] = await db.db
      .insert(users)
      .values({ realm: 'customer', phone: '+963933000111', displayName: 'Notified' })
      .returning({ id: users.id });
    customerId = customer!.id;
  });

  afterAll(async () => {
    await db?.drop();
  });

  it('sends the templated text to the customer phone via the live provider', async () => {
    const sms = new MemorySmsProvider();
    const result = await processNotificationJob(job(customerId), logger, { sms, db: db.db });
    expect(result.status).toBe('sent');
    expect(sms.sent).toHaveLength(1);
    expect(sms.sent[0]).toMatchObject({ kind: 'transactional', to: '+963933000111' });
    expect(sms.sent[0]?.text).toContain('GIFTY');
  });

  it('does nothing with the stub provider, for email/in-app, unknown templates or unknown customers', async () => {
    const live = new MemorySmsProvider();
    const stub = await processNotificationJob(job(customerId), logger, { sms: new StubSmsProvider(), db: db.db });
    expect(stub.status).toBe('stub_sent');
    const email = await processNotificationJob(job(customerId, 'card_issued', 'email'), logger, { sms: live, db: db.db });
    expect(email.status).toBe('stub_sent');
    const unknownTemplate = await processNotificationJob(job(customerId, 'no_such_template'), logger, { sms: live, db: db.db });
    expect(unknownTemplate.status).toBe('skipped');
    const unknownCustomer = await processNotificationJob(job(randomUUID()), logger, { sms: live, db: db.db });
    expect(unknownCustomer.status).toBe('skipped');
    expect(live.sent).toHaveLength(0);
  });

  it('lets BullMQ retry transient gateway failures and stops on permanent ones', async () => {
    const sms = new MemorySmsProvider();
    sms.failNext = new SmsDeliveryError('gateway down', true, 503);
    await expect(processNotificationJob(job(customerId), logger, { sms, db: db.db })).rejects.toMatchObject({
      name: 'SmsDeliveryError',
    });
    sms.failNext = new SmsDeliveryError('bad sender', false, 400);
    await expect(processNotificationJob(job(customerId), logger, { sms, db: db.db })).rejects.toMatchObject({
      name: 'UnrecoverableError',
    });
  });
});
