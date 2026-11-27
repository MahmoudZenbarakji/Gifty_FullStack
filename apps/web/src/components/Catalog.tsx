'use client';

import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { ArrowIcon } from './Icons';
import { MerchantCover } from './MerchantArt';
import { Link } from '@/i18n/navigation';

export interface CatalogItem {
  readonly slug: string;
  readonly name: string;
  readonly category: string | null;
  readonly color: string | null;
  readonly productCount: number;
  readonly fromLabel: string;
  readonly blurb: string;
}

export function Catalog({ items }: { items: readonly CatalogItem[] }) {
  const t = useTranslations('home');
  const tc = useTranslations('categories');
  const [active, setActive] = useState<string>('all');

  const categories = useMemo(() => [...new Set(items.map((i) => i.category ?? 'other'))], [items]);
  const visible = active === 'all' ? items : items.filter((i) => (i.category ?? 'other') === active);
  const label = (category: string) => (tc.has(category) ? tc(category) : tc('other'));

  return (
    <div>
      {categories.length > 1 ? (
        <div className="gw-filters" role="group" aria-label={t('filterLabel')}>
          {['all', ...categories].map((category) => (
            <button
              key={category}
              type="button"
              className="gw-filter"
              aria-pressed={active === category}
              onClick={() => setActive(category)}
            >
              {category === 'all' ? t('filterAll') : label(category)}
            </button>
          ))}
        </div>
      ) : null}
      <ul className="gw-catalog" key={active}>
        {visible.map((item, index) => (
          <li key={item.slug} className="gw-catalog-item" style={{ ['--i' as string]: index }}>
            <Link className="gw-merchant" href={`/merchants/${item.slug}`}>
              <MerchantCover
                name={item.name}
                color={item.color}
                seed={item.slug}
                badge={item.category ? label(item.category) : undefined}
              />
              <span className="gw-merchant-body">
                <span className="gw-merchant-name">{item.name}</span>
                <span className="gw-merchant-blurb">{item.blurb}</span>
                <span className="gw-merchant-meta">
                  <span>{t('from', { price: item.fromLabel })}</span>
                  <span className="gw-merchant-go" aria-hidden="true">
                    <ArrowIcon />
                  </span>
                </span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
