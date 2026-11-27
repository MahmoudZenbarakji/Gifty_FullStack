import crypto from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import type { AuthRealm } from '@gifty/config';
import type { GiftyDatabase } from '../client';
import { idempotencyKeys } from '../schema/idempotency';

function canonicalize(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalize(item)).join(',')}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) =>
    a.localeCompare(b),
  );
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalize(v)}`).join(',')}}`;
}

export function computeIdempotencyRequestHash(payload: unknown): string {
  return crypto.createHash('sha256').update(canonicalize(payload)).digest('hex');
}

export interface IdempotencyScope {
  readonly actorRealm: AuthRealm;
  readonly actorId: string;
  readonly endpoint: string;
  readonly idempotencyKey: string;
}

export type AcquireIdempotencyResult =
  | { readonly state: 'acquired'; readonly recordId: string }
  | {
      readonly state: 'replay';
      readonly responseStatus: number;
      readonly responseBody: unknown;
    }
  | { readonly state: 'in_progress' }
  | { readonly state: 'payload_mismatch' };

/**
 * Phase 1 idempotency acquisition stub.
 * Guards money-moving operations against duplicate retries and payload reuse conflicts.
 */
export async function acquireIdempotencyKeyStub(
  db: GiftyDatabase,
  scope: IdempotencyScope,
  requestPayload: unknown,
  ttlSeconds = 86_400,
): Promise<AcquireIdempotencyResult> {
  const requestHash = computeIdempotencyRequestHash(requestPayload);
  const expiresAt = new Date(Date.now() + ttlSeconds * 1000);

  const [inserted] = await db
    .insert(idempotencyKeys)
    .values({
      actorRealm: scope.actorRealm,
      actorId: scope.actorId,
      endpoint: scope.endpoint,
      idempotencyKey: scope.idempotencyKey,
      requestHash,
      status: 'in_progress',
      expiresAt,
    })
    .onConflictDoNothing()
    .returning({ id: idempotencyKeys.id });

  if (inserted) {
    return { state: 'acquired', recordId: inserted.id };
  }

  const [existing] = await db
    .select()
    .from(idempotencyKeys)
    .where(
      and(
        eq(idempotencyKeys.actorRealm, scope.actorRealm),
        eq(idempotencyKeys.actorId, scope.actorId),
        eq(idempotencyKeys.endpoint, scope.endpoint),
        eq(idempotencyKeys.idempotencyKey, scope.idempotencyKey),
      ),
    )
    .limit(1);

  if (!existing) {
    throw new Error('Idempotency key conflict detected but existing record not found');
  }

  if (existing.requestHash !== requestHash) {
    return { state: 'payload_mismatch' };
  }

  if (existing.status === 'completed' && existing.responseStatus !== null) {
    return {
      state: 'replay',
      responseStatus: existing.responseStatus,
      responseBody: existing.responseBodyJson,
    };
  }

  return { state: 'in_progress' };
}

export async function completeIdempotencyKeyStub(
  db: GiftyDatabase,
  recordId: string,
  responseStatus: number,
  responseBody: unknown,
): Promise<void> {
  await db
    .update(idempotencyKeys)
    .set({
      status: 'completed',
      responseStatus,
      responseBodyJson: responseBody as Record<string, unknown>,
      updatedAt: new Date(),
    })
    .where(eq(idempotencyKeys.id, recordId));
}
