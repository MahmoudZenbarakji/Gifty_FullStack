import type { Logger } from 'pino';
import { checkLedgerInvariants, type GiftyDatabase, type InvariantReport } from '@gifty/db';

/** Runs the read-only accounting invariants; any finding is logged as an error for alerting. */
export async function reconcileLedger(db: GiftyDatabase, logger: Logger): Promise<InvariantReport> {
  const report = await checkLedgerInvariants(db);
  if (report.ok) {
    logger.info('Ledger reconciliation clean');
  } else {
    logger.error({ findings: report.findings }, 'LEDGER INVARIANT VIOLATION');
  }
  return report;
}
