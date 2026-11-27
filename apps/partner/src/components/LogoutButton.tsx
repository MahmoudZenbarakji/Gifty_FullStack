'use client';

import { useTranslations } from 'next-intl';

export function LogoutButton() {
  const t = useTranslations('nav');
  return (
    <button
      type="button"
      className="gifty-locale-link"
      onClick={async () => {
        await fetch('/api/session/logout', { method: 'POST' });
        window.location.href = '/';
      }}
    >
      {t('logout')}
    </button>
  );
}
