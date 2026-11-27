import type { LedgerLinePreviewDto } from '@gifty/contracts';
import { useTranslations } from 'next-intl';
import { money } from '@/lib/format';

export function LedgerLines({
  lines,
  currencyCode,
  locale,
  testId,
}: {
  lines: readonly LedgerLinePreviewDto[];
  currencyCode: string;
  locale: string;
  testId: string;
}) {
  const t = useTranslations('approval');
  return (
    <div className="gifty-table-wrap">
      <table className="gifty-table" data-testid={testId}>
        <thead>
          <tr>
            <th>{t('account')}</th>
            <th>{t('debit')}</th>
            <th>{t('credit')}</th>
          </tr>
        </thead>
        <tbody>
          {lines.map((line) => (
            <tr key={`${line.accountCode}-${line.direction}`}>
              <td dir="ltr"><code>{line.accountCode}</code></td>
              <td dir="ltr">{line.direction === 'debit' ? money(line.amountMinor, currencyCode, locale) : ''}</td>
              <td dir="ltr">{line.direction === 'credit' ? money(line.amountMinor, currencyCode, locale) : ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
