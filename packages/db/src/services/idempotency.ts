import { and, eq } from 'drizzle-orm';
import type { GiftyDatabase } from '../client';
import { idempotencyKeys } from '../schema/idempotency';
import { computeIdempotencyRequestHash, type IdempotencyScope } from '../stubs/idempotency';
import type { DbTransaction } from './executor';

export interface IdempotentResponse<T> {
  readonly status: number;
  readonly body: T;
}

export type IdempotentOutcome<T> =
  | { readonly state: 'executed' | 'replayed'; readonly status: number; readonly body: T }
  | { readonly state: 'payload_mismatch' }
  | { readonly state: 'in_progress' };

/**
 * Runs `handler` exactly once per (realm, actor, endpoint, key), inside ONE database transaction
 * that also stores the response. A concurrent request carrying the same key blocks on the unique
 * index until the first transaction commits, then replays the stored response; reusing a key with
 * a different payload is reported as `payload_mismatch`. If the handler throws, everything
 * (including the key) rolls back so the client may retry the same key.
 */
export async function runIdempotent<T>(
  db: GiftyDatabase,
  scope: IdempotencyScope,
  requestPayload: unknown,
  handler: (tx: DbTransaction) => Promise<IdempotentResponse<T>>,
  ttlSeconds = 86_400,
): Promise<IdempotentOutcome<T>> {
  const requestHash = computeIdempotencyRequestHash(requestPayload);

  return db.transaction(async (tx) => {
    const scopeFilter = and(
      eq(idempotencyKeys.actorRealm, scope.actorRealm),
      eq(idempotencyKeys.actorId, scope.actorId),
      eq(idempotencyKeys.endpoint, scope.endpoint),
      eq(idempotencyKeys.idempotencyKey, scope.idempotencyKey),
    );

    let [inserted] = await tx
      .insert(idempotencyKeys)
      .values({
        ...scope,
        requestHash,
        status: 'in_progress',
        expiresAt: new Date(Date.now() + ttlSeconds * 1000),
      })
      .onConflictDoNothing()
      .returning({ id: idempotencyKeys.id });

    if (!inserted) {
      const [existing] = await tx.select().from(idempotencyKeys).where(scopeFilter).limit(1);
      if (!existing) {
        throw new Error('Idempotency conflict detected but the existing key was not found');
      }
      if (existing.expiresAt.getTime() > Date.now()) {
        if (existing.requestHash !== requestHash) {
          return { state: 'payload_mismatch' } as const;
        }
        if (existing.status === 'completed' && existing.responseStatus !== null) {
          return {
            state: 'replayed',
            status: existing.responseStatus,
            body: existing.responseBodyJson as T,
          } as const;
        }
        return { state: 'in_progress' } as const;
      }
      await tx.delete(idempotencyKeys).where(eq(idempotencyKeys.id, existing.id));
      [inserted] = await tx
        .insert(idempotencyKeys)
        .values({
          ...scope,
          requestHash,
          status: 'in_progress',
          expiresAt: new Date(Date.now() + ttlSeconds * 1000),
        })
        .returning({ id: idempotencyKeys.id });
    }
    if (!inserted) {
      throw new Error('Failed to acquire idempotency key');
    }

    const result = await handler(tx);
    await tx
      .update(idempotencyKeys)
      .set({
        status: 'completed',
        responseStatus: result.status,
        responseBodyJson: result.body as Record<string, unknown>,
        updatedAt: new Date(),
      })
      .where(eq(idempotencyKeys.id, inserted.id));

    return { state: 'executed', status: result.status, body: result.body } as const;
  });
}
