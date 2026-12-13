'use client';

import type { OrderDto, OrderLiveEventDto } from '@gifty/contracts';
import { ONLINE_RAILS } from '@gifty/contracts';
import QRCode from 'qrcode';
import { useTranslations } from 'next-intl';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowIcon, CheckIcon } from './Icons';
import { MerchantAvatar } from './MerchantArt';
import { OrderShareGift } from './OrderShareGift';
import { Link } from '@/i18n/navigation';
import { brandVars } from '@/lib/brand';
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
  return src ? <img className="gw-qr" src={src} alt={code} width={220} height={220} /> : null;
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
  const tone = order.status === 'paid' ? 'ok' : order.status === 'pending_payment' ? 'wait' : 'bad';
  const hasPayment = order.paymentCode !== null || order.paymentIntent !== null;
  const stage = order.status === 'paid' ? 3 : order.status === 'pending_payment' ? (hasPayment ? 2 : 1) : 1;
  const closed = order.status === 'expired' || order.status === 'cancelled' || order.status === 'voided';

  return (
    <div className="gw-stack">
      <section className="gw-order-head gw-enter" style={brandVars(order.merchantBrandColor, order.merchantId)}>
        <MerchantAvatar name={merchantName} color={order.merchantBrandColor} seed={order.merchantId} />
        <div className="gw-order-head-main">
          <span className="gw-muted">
            {t('orderNumber')} <span dir="ltr">{order.orderNumber}</span>
          </span>
          <h2>{merchantName}</h2>
        </div>
        <div className="gw-order-head-side">
          <strong className="gw-amount-lg">{money(order.amountMinor, order.currencyCode, locale)}</strong>
          <span className={`gw-badge gw-badge--${tone}`} data-testid="order-status">
            {t(`statuses.${order.status}`)}
          </span>
        </div>
      </section>

      {!closed ? (
        <ol className="gw-progress gw-enter" style={{ ['--i' as string]: 1 }} aria-label={t('stepsLabel')}>
          {(['stepChoose', 'stepPay', 'stepCard'] as const).map((key, index) => (
            <li key={key} data-state={index + 1 < stage ? 'done' : index + 1 === stage ? 'now' : 'todo'}>
              <span className="gw-progress-dot">{index + 1 < stage || stage === 3 ? <CheckIcon /> : index + 1}</span>
              {t(key)}
            </li>
          ))}
        </ol>
      ) : null}

      {order.status === 'paid' ? (
        <section className="gw-panel gw-panel--success gw-enter" role="status">
          <h3>{t('paidTitle')}</h3>
          <p>{t('paidBody')}</p>
          {order.cardId ? (
            <Link className="gw-btn" href={`/cards/${order.cardId}`}>
              {t('viewCard')}
              <ArrowIcon />
            </Link>
          ) : null}
        </section>
      ) : null}

      {order.status === 'paid' && order.cardId ? <OrderShareGift cardId={order.cardId} locale={locale} /> : null}

      {order.status === 'voided' ? (
        <p className="gw-error" role="status" data-testid="order-voided">
          <strong>{t('voidedTitle')}</strong> {t('voidedBody')}
        </p>
      ) : null}

      {order.status === 'expired' || order.status === 'cancelled' ? (
        <p className="gw-error" role="status">
          <strong>{t('expiredTitle')}</strong> {t('expiredBody')}
        </p>
      ) : null}

      {order.status === 'pending_payment' && !hasPayment ? (
        <section className="gw-panel gw-enter" style={{ ['--i' as string]: 2 }}>
          <h3>{t('choosePayment')}</h3>
          <button className="gw-option" type="button" disabled={busy} onClick={payCash}>
            <span className="gw-option-title">{t('payCash')}</span>
            <ArrowIcon />
          </button>
          <p className="gw-label">{t('payOnline')}</p>
          <div className="gw-rails">
            {ONLINE_RAILS.map((rail) => (
              <button key={rail} className="gw-rail" type="button" disabled={busy} onClick={() => payOnline(rail)}>
                {t(`rails.${rail}`)}
              </button>
            ))}
          </div>
          <p className="gw-hint">{t('stubNote')}</p>
        </section>
      ) : null}

      {order.status === 'pending_payment' && order.paymentCode ? (
        <section className="gw-ticket gw-enter" aria-live="polite" style={{ ['--i' as string]: 2 }}>
          <h3>{t('cashTitle')}</h3>
          <div className="gw-ticket-body">
            <PaymentQr code={order.paymentCode.code} />
            <div className="gw-ticket-main">
              <p className="gw-code" data-testid="payment-code">
                {order.paymentCode.code}
              </p>
              <button
                className="gw-btn gw-btn--ghost"
                type="button"
                onClick={async () => {
                  await navigator.clipboard?.writeText(order.paymentCode?.code ?? '');
                  setCopied(true);
                }}
              >
                {copied ? t('copied') : t('copy')}
              </button>
              <p>{t('cashInstructions')}</p>
              <p className="gw-hint">{t('cashExpires', { date: dateTime(order.paymentCode.expiresAt, locale) })}</p>
            </div>
          </div>
          <p className="gw-note gw-pulse">
            {t('waiting')} · {live ? t('live') : t('polling')}
          </p>
        </section>
      ) : null}

      {order.status === 'pending_payment' && order.paymentIntent ? (
        <section className="gw-panel gw-enter" style={{ ['--i' as string]: 2 }}>
          <p className="gw-note">
            {t('stubNote')} · {t(`rails.${order.paymentIntent.rail}`)}
          </p>
          <div className="gw-row">
            <button className="gw-btn" type="button" disabled={busy} onClick={() => simulate('succeeded')}>
              {t('simulateSuccess')}
            </button>
            <button className="gw-btn gw-btn--ghost" type="button" disabled={busy} onClick={() => simulate('failed')}>
              {t('simulateFail')}
            </button>
          </div>
        </section>
      ) : null}

      {error ? (
        <p className="gw-error" role="alert">
          {error}
        </p>
      ) : null}
    </div>
  );
}
