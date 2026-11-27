import { and, asc, eq, lte, sql } from 'drizzle-orm';
import type { GiftyDatabase } from '../client';
import { outboxEvents } from '../schema/outbox';
import type { DbExecutor } from './executor';

export interface OutboxEventInput {
  readonly aggregateType: string;
  readonly aggregateId: string;
  readonly eventType: string;
  readonly payload: Record<string, unknown>;
  readonly correlationId: string;
  readonly availableAt?: Date;
}

/** Call inside the same transaction as the state change so the event can never be lost. */
export async function enqueueOutboxEvent(ex: DbExecutor, input: OutboxEventInput): Promise<{ id: string }> {
  const [row] = await ex
    .insert(outboxEvents)
    .values({
      aggregateType: input.aggregateType,
      aggregateId: input.aggregateId,
      eventType: input.eventType,
      payloadJson: input.payload,
      correlationId: input.correlationId,
      status: 'pending',
      availableAt: input.availableAt ?? new Date(),
    })
    .returning({ id: outboxEvents.id });
  if (!row) {
    throw new Error('Failed to enqueue outbox event');
  }
  return row;
}

export type OutboxEventRow = typeof outboxEvents.$inferSelect;

export interface RelayOptions {
  readonly batchSize?: number;
  readonly maxAttempts?: number;
}

export interface RelayResult {
  readonly published: number;
  readonly retried: number;
  readonly failed: number;
}

/**
 * Publishes pending outbox events at-least-once. Rows are claimed with FOR UPDATE SKIP LOCKED so
 * several relay instances can run safely; handler failures back off exponentially and become
 * `failed` after `maxAttempts` (operator-visible dead letters).
 */
export async function relayOutboxBatch(
  db: GiftyDatabase,
  handler: (event: OutboxEventRow) => Promise<void>,
  options: RelayOptions = {},
): Promise<RelayResult> {
  const batchSize = options.batchSize ?? 50;
  const maxAttempts = options.maxAttempts ?? 8;

  return db.transaction(async (tx) => {
    const events = await tx
      .select()
      .from(outboxEvents)
      .where(and(eq(outboxEvents.status, 'pending'), lte(outboxEvents.availableAt, new Date())))
      .orderBy(asc(outboxEvents.createdAt))
      .limit(batchSize)
      .for('update', { skipLocked: true });

    let published = 0;
    let retried = 0;
    let failed = 0;

    for (const event of events) {
      try {
        await handler(event);
        await tx
          .update(outboxEvents)
          .set({ status: 'published', publishedAt: new Date(), attempts: event.attempts + 1, lastError: null })
          .where(eq(outboxEvents.id, event.id));
        published += 1;
      } catch (error) {
        const attempts = event.attempts + 1;
        const exhausted = attempts >= maxAttempts;
        await tx
          .update(outboxEvents)
          .set({
            attempts,
            status: exhausted ? 'failed' : 'pending',
            lastError: error instanceof Error ? error.message.slice(0, 500) : 'unknown error',
            availableAt: sql`NOW() + (${Math.min(2 ** attempts, 300)} * INTERVAL '1 second')`,
          })
          .where(eq(outboxEvents.id, event.id));
        if (exhausted) {
          failed += 1;
        } else {
          retried += 1;
        }
      }
    }
    return { published, retried, failed };
  });
}
