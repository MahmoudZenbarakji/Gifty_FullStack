import type { ApprovalDto } from '@gifty/contracts';
import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { dateTime, signedMoney } from '@/lib/format';

const STATUS_TONE: Record<ApprovalDto['status'], string> = {
  pending: 'stub',
  approved: 'ok',
  rejected: 'restricted',
  cancelled: 'info',
};

export async function ApprovalTable({
  items,
  locale,
  viewerId,
}: {
  items: readonly ApprovalDto[];
  locale: string;
  viewerId: string;
}) {
  const t = await getTranslations();
  return (
    <div className="gifty-table-wrap">
      <table className="gifty-table" data-testid="approvals-table">
        <thead>
          <tr>
            <th>{t('approvals.columns.requested')}</th>
            <th>{t('approvals.columns.type')}</th>
            <th>{t('approvals.columns.card')}</th>
            <th>{t('approvals.columns.change')}</th>
            <th>{t('approvals.columns.requester')}</th>
            <th>{t('approvals.columns.status')}</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {items.map((item) => (
            <tr key={item.id} data-testid="approval-row">
              <td>{dateTime(item.requestedAt, locale)}</td>
              <td>{t(`types.${item.actionType}`)}</td>
              <td dir="ltr">{item.maskedCode}</td>
              <td dir="ltr">{signedMoney(item.deltaMinor, item.currencyCode, locale)}</td>
              <td>
                {item.requestedBy.displayName ?? item.requestedBy.email}
                {item.requestedBy.id === viewerId ? <span className="gifty-muted"> ({t('approvals.yours')})</span> : null}
              </td>
              <td>
                <span className={`gifty-badge gifty-badge--${STATUS_TONE[item.status]}`}>
                  {t(`approvalStatuses.${item.status}`)}
                </span>
              </td>
              <td>
                <Link href={`/approvals/${item.id}`}>{t('approvals.open')}</Link>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
