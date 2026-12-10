import type { AdminOverviewDto, ApprovalListDto } from '@gifty/contracts';
import { SurfaceCard } from '@gifty/ui';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { AppFrame } from '@/components/AppFrame';
import { ApprovalTable } from '@/components/ApprovalTable';
import { LoginForm } from '@/components/LoginForm';
import { Link } from '@/i18n/navigation';
import { dateTime, money } from '@/lib/format';
import { apiGet, getSession } from '@/lib/server';

export const dynamic = 'force-dynamic';

export default async function AdminHomePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations();
  const session = await getSession();

  if (!session) {
    return (
      <AppFrame locale={locale} session={null} title={t('login.title')} subtitle={t('login.subtitle')}>
        <SurfaceCard title={t('login.title')} badge={{ label: 'TOTP', tone: 'restricted' }}>
          <LoginForm />
        </SurfaceCard>
      </AppFrame>
    );
  }

  const [overview, pending] = await Promise.all([
    apiGet<AdminOverviewDto>('/admin/overview'),
    apiGet<ApprovalListDto>('/admin/approvals?status=pending'),
  ]);
  const data = overview.data;
  const rules = t.raw('overview.rules') as string[];

  return (
    <AppFrame locale={locale} session={session} title={t('overview.title')} subtitle={t('overview.subtitle')} active="overview">
      {data ? (
        <div className="gifty-wide gifty-stack gifty-enter">
          <div className="gifty-kpis" data-testid="kpis">
            {(
              [
                ['customers', data.customers],
                ['cardsIssued', data.cardsIssued],
                ['cardsWithBalance', data.cardsWithBalance],
                ['ordersPaid', data.ordersPaid],
                ['ordersPending', data.ordersPending],
                ['pendingApprovals', data.pendingApprovals],
              ] as const
            ).map(([key, value], index) => (
              <div key={key} className="gifty-kpi gifty-enter" style={{ ['--i' as string]: index }}>
                <span className="gifty-muted">{t(`overview.${key}`)}</span>
                <strong data-testid={`kpi-${key}`}>{value.toLocaleString(locale === 'ar' ? 'ar-SY' : 'en-US')}</strong>
              </div>
            ))}
          </div>
          <p className="gifty-muted">{t('overview.generatedAt', { time: dateTime(data.generatedAt, locale) })}</p>
        </div>
      ) : null}

      {data ? (
        <SurfaceCard
          title={t('overview.ledgerTitle')}
          badge={
            data.ledger.ok
              ? { label: t('overview.ledgerOk'), tone: 'ok' }
              : { label: t('overview.ledgerBroken', { count: data.ledger.findings }), tone: 'restricted' }
          }
        >
          <dl className="gifty-kv">
            {data.outstandingLiability.map((row) => (
              <div key={`l-${row.currencyCode}`} className="gifty-kv-row">
                <dt>{t('overview.liability')}</dt>
                <dd data-testid="liability">{money(row.amountMinor, row.currencyCode, locale)}</dd>
              </div>
            ))}
            {data.partnerCashHeld.map((row) => (
              <div key={`c-${row.currencyCode}`} className="gifty-kv-row">
                <dt>{t('overview.cashHeld')}</dt>
                <dd>{money(row.amountMinor, row.currencyCode, locale)}</dd>
              </div>
            ))}
          </dl>
        </SurfaceCard>
      ) : null}

      <SurfaceCard title={t('overview.rulesTitle')} badge={{ label: 'Maker-Checker', tone: 'restricted' }}>
        <ul className="gifty-stack" style={{ gap: '0.45rem', margin: 0, paddingInlineStart: '1.1rem' }}>
          {rules.map((rule) => (
            <li key={rule}>{rule}</li>
          ))}
        </ul>
      </SurfaceCard>

      <div className="gifty-wide">
        <SurfaceCard title={t('overview.pendingTitle')}>
          {pending.data && pending.data.items.length > 0 ? (
            <ApprovalTable items={pending.data.items.slice(0, 10)} locale={locale} viewerId={session.id} />
          ) : (
            <p className="gifty-muted">{t('overview.none')}</p>
          )}
          <p>
            <Link className="gifty-btn gifty-btn--secondary" href="/approvals">
              {t('overview.viewAll')}
            </Link>
          </p>
        </SurfaceCard>
      </div>
    </AppFrame>
  );
}
