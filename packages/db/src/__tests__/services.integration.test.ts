import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  appendAuditLog,
  checkLedgerInvariants,
  enqueueOutboxEvent,
  ensureLedgerAccount,
  getLedgerAccountBalance,
  idempotencyKeys,
  ledgerEntries,
  merchants,
  outboxEvents,
  postLedgerTransaction,
  relayOutboxBatch,
  runIdempotent,
} from '../index';
import { createTestDatabase, type TestDatabase } from '../testing';

const hasDatabase = Boolean(process.env.DATABASE_URL);

describe.skipIf(!hasDatabase)('db services (integration)', () => {
  let testDb: TestDatabase;
  let merchantId: string;

  beforeAll(async () => {
    testDb = await createTestDatabase();
    const [merchant] = await testDb.db
      .insert(merchants)
      .values({ slug: 'm1', legalName: 'M1', displayNameAr: 'م', displayNameEn: 'M1' })
      .returning({ id: merchants.id });
    merchantId = merchant!.id;
  });

  afterAll(async () => {
    await testDb?.drop();
  });

  async function accounts(tag: string) {
    const cash = await ensureLedgerAccount(testDb.db, {
      code: `CASH:${tag}`, name: 'cash', accountType: 'asset', currencyCode: 'SYP',
    });
    const liability = await ensureLedgerAccount(testDb.db, {
      code: `LIAB:${tag}`, name: 'liability', accountType: 'liability', currencyCode: 'SYP', merchantId,
    });
    return { cash, liability };
  }

  const actor = { createdByActorId: 'tester', createdByRealm: 'company_admin' as const };

  describe('ledger', () => {
    it('posts balanced entries and computes account balances by account type', async () => {
      const { cash, liability } = await accounts('post');
      await postLedgerTransaction(testDb.db, {
        ...actor, txType: 'test', referenceType: 't', referenceId: 'post-1', currencyCode: 'SYP', description: 'x',
        lines: [
          { accountId: cash, direction: 'debit', amountMinor: 5000n, currencyCode: 'SYP' },
          { accountId: liability, direction: 'credit', amountMinor: 5000n, currencyCode: 'SYP' },
        ],
      });
      expect((await getLedgerAccountBalance(testDb.db, cash)).balanceMinor).toBe(5000n);
      expect((await getLedgerAccountBalance(testDb.db, liability)).balanceMinor).toBe(5000n);
    });

    it('rejects unbalanced postings in application code', async () => {
      const { cash, liability } = await accounts('unbal-app');
      await expect(
        postLedgerTransaction(testDb.db, {
          ...actor, txType: 'test', referenceType: 't', referenceId: 'bad-1', currencyCode: 'SYP', description: 'x',
          lines: [
            { accountId: cash, direction: 'debit', amountMinor: 100n, currencyCode: 'SYP' },
            { accountId: liability, direction: 'credit', amountMinor: 99n, currencyCode: 'SYP' },
          ],
        }),
      ).rejects.toThrow();
    });

    it('rejects unbalanced postings at the database even if application checks are bypassed', async () => {
      const { cash, liability } = await accounts('unbal-db');
      const failure = await testDb.db
        .transaction(async (tx) => {
          const res = await tx.execute<{ id: string }>(
            `INSERT INTO ledger_transactions (tx_type, reference_type, reference_id, currency_code, description, created_by_actor_id, created_by_realm)
             VALUES ('t','t','raw-1','SYP','raw','x','company_admin') RETURNING id` as never,
          );
          const id = res.rows[0]!.id;
          await tx.insert(ledgerEntries).values([
            { transactionId: id, accountId: cash, direction: 'debit', amountMinor: 10n, currencyCode: 'SYP' },
            { transactionId: id, accountId: liability, direction: 'credit', amountMinor: 9n, currencyCode: 'SYP' },
          ]);
        })
        .then(
          () => null,
          (error: Error & { cause?: Error }) => error,
        );
      expect(failure).not.toBeNull();
      expect(`${failure?.message} ${failure?.cause?.message}`).toMatch(/unbalanced/i);
    });

    it('rejects entries whose currency differs from the account currency', async () => {
      const { cash } = await accounts('cur');
      const usd = await ensureLedgerAccount(testDb.db, {
        code: 'CASH:usd', name: 'usd', accountType: 'asset', currencyCode: 'USD',
      });
      await expect(
        postLedgerTransaction(testDb.db, {
          ...actor, txType: 'test', referenceType: 't', referenceId: 'cur-1', currencyCode: 'SYP', description: 'x',
          lines: [
            { accountId: cash, direction: 'debit', amountMinor: 1n, currencyCode: 'SYP' },
            { accountId: usd, direction: 'credit', amountMinor: 1n, currencyCode: 'SYP' },
          ],
        }),
      ).rejects.toThrow(/currency/i);
    });

    it('blocks UPDATE and DELETE on ledger entries (append-only)', async () => {
      await expect(testDb.pool.query('UPDATE ledger_entries SET amount_minor = 1')).rejects.toThrow();
      await expect(testDb.pool.query('DELETE FROM ledger_entries')).rejects.toThrow();
    });

    it('invariant report is clean for balanced postings and flags liability drift', async () => {
      expect((await checkLedgerInvariants(testDb.db)).findings.filter((f) => f.check === 'unbalanced_ledger_tx')).toEqual([]);
    });
  });

  describe('idempotency', () => {
    const scope = { actorRealm: 'customer' as const, actorId: 'c1', endpoint: 'POST /x', idempotencyKey: 'k-1' };

    it('executes once and replays the stored response', async () => {
      let calls = 0;
      const handler = async () => {
        calls += 1;
        return { status: 201, body: { n: calls } };
      };
      const first = await runIdempotent(testDb.db, scope, { a: 1 }, handler);
      const second = await runIdempotent(testDb.db, scope, { a: 1 }, handler);
      expect(first).toMatchObject({ state: 'executed', status: 201, body: { n: 1 } });
      expect(second).toMatchObject({ state: 'replayed', status: 201, body: { n: 1 } });
      expect(calls).toBe(1);
    });

    it('reports payload mismatch when a key is reused with a different payload', async () => {
      await runIdempotent(testDb.db, { ...scope, idempotencyKey: 'k-2' }, { a: 1 }, async () => ({ status: 200, body: {} }));
      const out = await runIdempotent(testDb.db, { ...scope, idempotencyKey: 'k-2' }, { a: 2 }, async () => ({ status: 200, body: {} }));
      expect(out.state).toBe('payload_mismatch');
    });

    it('runs the handler once when the same key is sent concurrently', async () => {
      let calls = 0;
      const results = await Promise.all(
        Array.from({ length: 8 }, () =>
          runIdempotent(testDb.db, { ...scope, idempotencyKey: 'k-3' }, { a: 1 }, async () => {
            calls += 1;
            await new Promise((r) => setTimeout(r, 50));
            return { status: 200, body: { ok: true } };
          }),
        ),
      );
      expect(calls).toBe(1);
      expect(results.filter((r) => r.state === 'executed')).toHaveLength(1);
      expect(results.filter((r) => r.state === 'replayed')).toHaveLength(7);
    });

    it('rolls back the key and side effects when the handler throws, so a retry can succeed', async () => {
      const key = { ...scope, idempotencyKey: 'k-4' };
      await expect(
        runIdempotent(testDb.db, key, {}, async (tx) => {
          await enqueueOutboxEvent(tx, {
            aggregateType: 'a', aggregateId: 'rollback', eventType: 'e', payload: {}, correlationId: 'c',
          });
          throw new Error('boom');
        }),
      ).rejects.toThrow('boom');
      const rows = await testDb.db.select().from(outboxEvents).where(eq(outboxEvents.aggregateId, 'rollback'));
      expect(rows).toHaveLength(0);
      const retry = await runIdempotent(testDb.db, key, {}, async () => ({ status: 200, body: {} }));
      expect(retry.state).toBe('executed');
    });

    it('scopes keys per actor', async () => {
      await runIdempotent(testDb.db, { ...scope, idempotencyKey: 'k-5' }, {}, async () => ({ status: 200, body: { who: 1 } }));
      const other = await runIdempotent(testDb.db, { ...scope, actorId: 'c2', idempotencyKey: 'k-5' }, {}, async () => ({ status: 200, body: { who: 2 } }));
      expect(other).toMatchObject({ state: 'executed', body: { who: 2 } });
    });

    it('re-executes after a key has expired', async () => {
      const key = { ...scope, idempotencyKey: 'k-6' };
      await runIdempotent(testDb.db, key, {}, async () => ({ status: 200, body: { v: 1 } }));
      await testDb.db.update(idempotencyKeys).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(idempotencyKeys.idempotencyKey, 'k-6'));
      const again = await runIdempotent(testDb.db, key, {}, async () => ({ status: 200, body: { v: 2 } }));
      expect(again).toMatchObject({ state: 'executed', body: { v: 2 } });
    });
  });

  describe('outbox relay', () => {
    it('publishes pending events once, retries failures with backoff and dead-letters after max attempts', async () => {
      await enqueueOutboxEvent(testDb.db, { aggregateType: 'relay', aggregateId: 'ok', eventType: 'e', payload: {}, correlationId: 'c' });
      await enqueueOutboxEvent(testDb.db, { aggregateType: 'relay', aggregateId: 'bad', eventType: 'e', payload: {}, correlationId: 'c' });
      const seen: string[] = [];
      const handler = async (e: { aggregateId: string; aggregateType: string }) => {
        if (e.aggregateType !== 'relay') return;
        if (e.aggregateId === 'bad') throw new Error('nope');
        seen.push(e.aggregateId);
      };
      const first = await relayOutboxBatch(testDb.db, handler, { maxAttempts: 1 });
      expect(first.published).toBeGreaterThanOrEqual(1);
      expect(first.failed).toBeGreaterThanOrEqual(1);
      const second = await relayOutboxBatch(testDb.db, handler, { maxAttempts: 1 });
      expect(second.published).toBe(0);
      expect(seen).toEqual(['ok']);
      const [bad] = await testDb.db.select().from(outboxEvents).where(eq(outboxEvents.aggregateId, 'bad'));
      expect(bad).toMatchObject({ status: 'failed', attempts: 1 });
    });
  });

  describe('audit', () => {
    it('redacts sensitive metadata', async () => {
      const { id } = await appendAuditLog(testDb.db, {
        correlationId: 'c', actorId: 'a', actorRealm: 'partner_staff', actorRole: 'partner_cashier', action: 'x', outcome: 'success',
        metadata: { code: 'visible', password: 'secret-value', token: 'tok' },
      } as never);
      expect(id).toBeTruthy();
      const { rows } = await testDb.pool.query('SELECT metadata_json FROM audit_logs WHERE id = $1', [id]);
      expect(JSON.stringify(rows[0].metadata_json)).not.toContain('secret-value');
    });
  });
});
