import { and, asc, eq, lte } from 'drizzle-orm';
import type { GiftyDatabase } from '../client';
import { outboxEvents } from '../schema/outbox';

export interface EnqueueOutboxEventInput {
  readonly aggregateType: string;
  readonly aggregateId: string;
  readonly eventType: string;
  readonly payload: Record<string, unknown>;
  readonly correlationId: string;
  readonly availableAt?: Date;
}

/**
 * Transactional outbox writer stub.
 * Call inside the same PostgreSQL transaction as the state mutation so events are never lost.
 */
export async function enqueueOutboxEventStub(
  db: GiftyDatabase,
  input: EnqueueOutboxEventInput,
): Promise<{ id: string }> {
  const [row] = await db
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

export async function fetchPendingOutboxEventsStub(db: GiftyDatabase, limit = 50) {
  return db
    .select()
    .from(outboxEvents)
    .where(and(eq(outboxEvents.status, 'pending'), lte(outboxEvents.availableAt, new Date())))
    .orderBy(asc(outboxEvents.createdAt))
    .limit(limit);
}
