import { Inject, Injectable, Logger, type OnModuleDestroy } from '@nestjs/common';
import { Observable, Subject, filter, map, merge, interval } from 'rxjs';
import Redis from 'ioredis';
import { CUSTOMER_EVENTS_CHANNEL_PREFIX, type OrderLiveEventDto } from '@gifty/contracts';
import { APP_CONFIG_TOKEN, type AppConfig } from '../config/app-config';

interface HubEvent {
  readonly customerId: string;
  readonly event: OrderLiveEventDto;
}

export interface SseMessage {
  readonly data: OrderLiveEventDto | { type: 'ping' };
}

/**
 * Bridges Redis Pub/Sub (published by the outbox relay) to per-order SSE streams. Clients that
 * cannot hold a stream fall back to polling GET /orders/:id, so a Redis blip degrades latency only.
 */
@Injectable()
export class LiveEventsService implements OnModuleDestroy {
  private readonly logger = new Logger(LiveEventsService.name);
  private readonly events$ = new Subject<HubEvent>();
  private subscriber: Redis | null = null;

  constructor(@Inject(APP_CONFIG_TOKEN) private readonly config: AppConfig) {}

  private ensureSubscribed(): void {
    if (this.subscriber) {
      return;
    }
    const subscriber = new Redis(this.config.env.REDIS_URL, { maxRetriesPerRequest: null });
    subscriber.on('error', (error) => this.logger.warn(`Live events Redis error: ${error.message}`));
    subscriber.on('pmessage', (_pattern, channel, message) => {
      try {
        this.events$.next({
          customerId: channel.slice(CUSTOMER_EVENTS_CHANNEL_PREFIX.length),
          event: JSON.parse(message) as OrderLiveEventDto,
        });
      } catch {
        this.logger.warn('Dropped malformed live event');
      }
    });
    void subscriber.psubscribe(`${CUSTOMER_EVENTS_CHANNEL_PREFIX}*`);
    this.subscriber = subscriber;
  }

  stream(customerId: string, orderId: string, snapshot: OrderLiveEventDto): Observable<SseMessage> {
    this.ensureSubscribed();
    const live = this.events$.pipe(
      filter((e) => e.customerId === customerId && e.event.orderId === orderId),
      map((e): SseMessage => ({ data: e.event })),
    );
    const heartbeat = interval(25_000).pipe(map((): SseMessage => ({ data: { type: 'ping' } })));
    return new Observable<SseMessage>((subscriber) => {
      subscriber.next({ data: snapshot });
      return merge(live, heartbeat).subscribe(subscriber);
    });
  }

  async onModuleDestroy(): Promise<void> {
    this.events$.complete();
    await this.subscriber?.quit().catch(() => undefined);
  }
}
