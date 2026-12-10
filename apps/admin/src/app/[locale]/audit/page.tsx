import type { AuditLogDto, ListDto } from '@gifty/contracts';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { AppFrame } from '@/components/AppFrame';
import { Link, redirect } from '@/i18n/navigation';
import { dateTime, shortId } from '@/lib/format';
import { apiGet, can, getSession } from '@/lib/server';

export const dynamic = 'force-dynamic';

const FILTERS = [
  ['filterAll', ''],
  ['filterAdmin', 'admin.'],
  ['filterApprovals', 'admin.approval'],
  ['filterAuth', 'auth.'],
] as const;

const OUTCOME_TONE = { success: 'ok', failure: 'stub', denied: 'restricted' } as const;

function details(metadata: Record<string, unknown>): string {
  return Object.entries(metadata)
    .filter(([, value]) => value !== null && value !== undefined && typeof value !== 'object')
    .slice(0, 6)
    .map(([key, value]) => `${key}=${String(value)}`)
    .join(' · ');
}

export default async function AuditPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ action?: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const session = await getSession();
  if (!session) {
    redirect({ href: '/', locale });
  }
  if (!can(session!, 'admin:audit:read')) {
    redirect({ href: '/', locale });
  }
  const { action: rawAction } = await searchParams;
  const action = FILTERS.find(([, prefix]) => prefix === rawAction)?.[1] ?? '';
  const t = await getTranslations();
  const result = await apiGet<ListDto<AuditLogDto>>(
    `/admin/audit-logs?limit=100${action ? `&action=${encodeURIComponent(action)}` : ''}`,
  );

  return (
    <AppFrame locale={locale} session={session} title={t('audit.title')} subtitle={t('audit.subtitle')} switchPath="/audit" active="audit">
      <div className="gifty-wide gifty-stack">
        <div className="gifty-chips" role="group" aria-label={t('audit.filterAction')}>
          {FILTERS.map(([label, prefix]) => (
            <Link
              key={label}
              className="gifty-chip"
              aria-pressed={prefix === action}
              href={{ pathname: '/audit', query: prefix ? { action: prefix } : {} }}
            >
              {t(`audit.${label}`)}
            </Link>
          ))}
        </div>
        {result.data && result.data.items.length > 0 ? (
          <div className="gifty-table-wrap">
            <table className="gifty-table" data-testid="audit-table">
              <thead>
                <tr>
                  <th>{t('audit.columns.time')}</th>
                  <th>{t('audit.columns.action')}</th>
                  <th>{t('audit.columns.outcome')}</th>
                  <th>{t('audit.columns.actor')}</th>
                  <th>{t('audit.columns.target')}</th>
                  <th>{t('audit.columns.details')}</th>
                </tr>
              </thead>
              <tbody>
                {result.data.items.map((row) => (
                  <tr key={row.id}>
                    <td>{dateTime(row.createdAt, locale)}</td>
                    <td dir="ltr">
                      <code>{row.action}</code>
                    </td>
                    <td>
                      <span className={`gifty-badge gifty-badge--${OUTCOME_TONE[row.outcome]}`}>{t(`audit.outcomes.${row.outcome}`)}</span>
                    </td>
                    <td dir="ltr">
                      {row.actorRole} · {row.actorId === 'anonymous' ? row.actorId : shortId(row.actorId)}
                      {row.ipAddress ? <span className="gifty-muted"> · {row.ipAddress}</span> : null}
                    </td>
                    <td dir="ltr">{row.targetType ? `${row.targetType} · ${row.targetId ? shortId(row.targetId) : ''}` : '—'}</td>
                    <td dir="ltr" className="gifty-muted">
                      {details(row.metadata)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="gifty-alert gifty-alert--info">{t('audit.empty')}</p>
        )}
      </div>
    </AppFrame>
  );
}
