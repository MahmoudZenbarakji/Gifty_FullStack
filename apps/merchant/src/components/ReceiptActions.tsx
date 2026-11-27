'use client';

import { useTranslations } from 'next-intl';

export function ReceiptActions({ text, filename }: { text: string; filename: string }) {
  const t = useTranslations('receipt');

  function download() {
    const blob = new Blob([`\uFEFF${text}`], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="gifty-row gifty-no-print">
      <button className="gifty-btn" type="button" onClick={() => window.print()}>
        {t('print')}
      </button>
      <button className="gifty-btn gifty-btn--secondary" type="button" onClick={download}>
        {t('download')}
      </button>
    </div>
  );
}
