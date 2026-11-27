'use client';

import type { OrderDto, OrderLiveEventDto } from '@gifty/contracts';
import { ONLINE_RAILS } from '@gifty/contracts';
import QRCode from 'qrcode';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from '@/i18n/navigation';
import { ApiCallError, callApi, newIdempotencyKey } from '@/lib/client';
import { dateTime, money } from '@/lib/format';

const POLL_INTERVAL_MS = 4000;

function PaymentQr({ code }: { code: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    QRCode.toDataURL(code, { margin: 1, width: 220, errorCorrectionLevel: 'M' }).then((url) => {
      if (!cancelled) setSrc(url);
    });
    return () => {
      cancelled = true;
    };
  }, [code]);
  return src ? <img className="gifty-qr" src={src} alt={code} width={220} height={220} /> : null;
}

export function OrderView({ initial, locale }: { initial: OrderDto; locale: string }) {
  const t = useTranslations('orders');
  const [order, setOrder] = useState(initial);
  const [live, setLive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const keys = useRef({ cash: newIdempotencyKey('cash'), online: newIdempotencyKey('online') });

  const refresh = useCallback(async () => {
    try {
      setOrder(await callApi<OrderDto>(`/api/bff/orders/${initial.id}`));
    } catch {
      /* transient; the next poll retries */
    }
  }, [initial.id]);

  const pending = order.status === 'pending_payment' && (order.paymentCode !== null || order.paymentIntent !== null);

  useEffect(() => {
    if (!pending) return;
    let closed = false;
    const source = new EventSource(`/api/bff/orders/${initial.id}/events`);
    source.onopen = () => setLive(true);
    source.onmessage = (message) => {
      try {
        const event = JSON.parse(message.data) as OrderLiveEventDto | { type: 'ping' };
        if (event.type !== 'ping') void refresh();
      } catch {
        /* ignore malformed frame */
      }
    };
    source.onerror = () => setLive(false);
    const poll = setInterval(() => {
      if (!closed) void refresh();
    }, POLL_INTERVAL_MS);
    return () => {
      closed = true;
      source.close();
      clearInterval(poll);
    };
  }, [pending, initial.id, refresh]);

  async function run(action: () => Promise<OrderDto>) {
    setBusy(true);
    setError(null);
    try {
      setOrder(await action());
    } catch (err) {
      const code = err instanceof ApiCallError ? err.code : 'generic';
      setError(t.has(`errors.${code}`) ? t(`errors.${code}`) : t('errors.generic'));
    } finally {
      setBusy(false);
    }
  }

  const payCash = () =>
    run(() => callApi<OrderDto>(`/api/bff/orders/${order.id}/pay/partner-cash`, { method: 'POST', body: {}, idempotencyKey: keys.current.cash }));
  const payOnline = (rail: string) =>
    run(() =>
      callApi<OrderDto>(`/api/bff/orders/${order.id}/pay/online`, {
        body: { rail },
        idempotencyKey: `${keys.current.online}-${rail}`,
      }),
    );
  const simulate = (outcome: 'succeeded' | 'failed') =>
    run(() => callApi<OrderDto>(`/api/bff/orders/${order.id}/pay/online/simulate`, { body: { outcome } }));

  const merchantName = locale === 'ar' ? order.merchantNameAr : order.merchantNameEn;
  const tone = order.status === 'paid' ? 'ok' : order.status === 'pending_payment' ? 'stub' : 'restricted';

  return (
    <div className="gifty-stack">
      <section className="gifty-card">
        <div className="gifty-card-header">
          <h2 className="gifty-card-title">{t('detailTitle', { number: order.orderNumber })}</h2>
          <span className={`gifty-badge gifty-badge--${tone}`} data-testid="order-status">
            {t(`statuses.${order.status}`)}
          </span>
        </div>
        <dl className="gifty-kv">
          <div className="gifty-kv-row"><dt>{t('merchant')}</dt><dd>{merchantName}</dd></div>
          <div className="gifty-kv-row"><dt>{t('amount')}</dt><dd className="gifty-amount">{money(order.amountMinor, order.currencyCode, locale)}</dd></div>
        </dl>
      </section>

      {order.status === 'paid' ? (
        <section className="gifty-card" role="status">
          <p className="gifty-alert gifty-alert--success"><strong>{t('paidTitle')}</strong> {t('paidBody')}</p>
          {order.cardId ? (
            <p>
              <Link className="gifty-btn" href={`/cards/${order.cardId}`}>{t('viewCard')}</Link>
            </p>
          ) : null}
        </section>
      ) : null}

      {order.status === 'voided' ? (
        <p className="gifty-alert gifty-alert--error" role="status" data-testid="order-voided">
          <strong>{t('voidedTitle')}</strong> {t('voidedBody')}
        </p>
      ) : null}

      {order.status === 'expired' || order.status === 'cancelled' ? (
        <p className="gifty-alert gifty-alert--error" role="status">
          <strong>{t('expiredTitle')}</strong> {t('expiredBody')}
        </p>
      ) : null}

      {order.status === 'pending_payment' && !order.paymentCode && !order.paymentIntent ? (
        <section className="gifty-card">
          <h2 className="gifty-card-title">{t('choosePayment')}</h2>
          <div className="gifty-stack">
            <button className="gifty-btn gifty-btn--block" type="button" disabled={busy} onClick={payCash}>
              {t('payCash')}
            </button>
            <p className="gifty-muted">{t('payOnline')}</p>
            <div className="gifty-chips">
              {ONLINE_RAILS.map((rail) => (
                <button key={rail} className="gifty-chip" type="button" disabled={busy} onClick={() => payOnline(rail)}>
                  {t(`rails.${rail}`)}
                </button>
              ))}
            </div>
            <p className="gifty-muted">{t('stubNote')}</p>
          </div>
        </section>
      ) : null}

      {order.status === 'pending_payment' && order.paymentCode ? (
        <section className="gifty-card" aria-live="polite">
          <h2 className="gifty-card-title">{t('cashTitle')}</h2>
          <div className="gifty-stack">
            <PaymentQr code={order.paymentCode.code} />
            <p className="gifty-code" data-testid="payment-code">{order.paymentCode.code}</p>
            <div className="gifty-row">
              <button
                className="gifty-btn gifty-btn--secondary"
                type="button"
                onClick={async () => {
                  await navigator.clipboard?.writeText(order.paymentCode?.code ?? '');
                  setCopied(true);
                }}
              >
                {copied ? t('copied') : t('copy')}
              </button>
            </div>
            <p>{t('cashInstructions')}</p>
            <p className="gifty-muted">{t('cashExpires', { date: dateTime(order.paymentCode.expiresAt, locale) })}</p>
            <p className="gifty-alert gifty-alert--info">{t('waiting')} · {live ? t('live') : t('polling')}</p>
          </div>
        </section>
      ) : null}

      {order.status === 'pending_payment' && order.paymentIntent ? (
        <section className="gifty-card">
          <p className="gifty-alert gifty-alert--info">{t('stubNote')} · {t(`rails.${order.paymentIntent.rail}`)}</p>
          <div className="gifty-row">
            <button className="gifty-btn" type="button" disabled={busy} onClick={() => simulate('succeeded')}>{t('simulateSuccess')}</button>
            <button className="gifty-btn gifty-btn--secondary" type="button" disabled={busy} onClick={() => simulate('failed')}>{t('simulateFail')}</button>
          </div>
        </section>
      ) : null}

      {error ? <p className="gifty-alert gifty-alert--error" role="alert">{error}</p> : null}
    </div>
  );
}
