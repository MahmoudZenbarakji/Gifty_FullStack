import type { Logger } from 'pino';
import { relayOutboxBatch, type GiftyDatabase, type OutboxEventRow } from '@gifty/db';

export interface RelayLoopOptions {
  readonly db: GiftyDatabase;
  readonly handler: (event: OutboxEventRow) => Promise<void>;
  readonly intervalMs: number;
  readonly logger: Logger;
}

/** Polls the outbox; drains immediately while batches are full, otherwise waits `intervalMs`. */
export function startOutboxRelayLoop(options: RelayLoopOptions): { stop(): Promise<void> } {
  let stopped = false;
  let timer: NodeJS.Timeout | null = null;
  let current: Promise<void> = Promise.resolve();

  const tick = async (): Promise<void> => {
    let delay = options.intervalMs;
    try {
      const result = await relayOutboxBatch(options.db, options.handler, { batchSize: 50 });
      if (result.published + result.retried + result.failed >= 50) {
        delay = 0;
      }
      if (result.failed > 0) {
        options.logger.error({ failed: result.failed }, 'Outbox events moved to dead letter');
      }
    } catch (error) {
      options.logger.error({ err: error }, 'Outbox relay batch failed');
    }
    if (!stopped) {
      timer = setTimeout(() => {
        current = tick();
      }, delay);
    }
  };

  current = tick();
  return {
    async stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      await current;
    },
  };
}
