import type { ReactNode } from 'react';

export type StatusTone = 'ok' | 'stub' | 'restricted' | 'info';

export interface StatusBadgeProps {
  readonly label: string;
  readonly tone?: StatusTone;
}

export function StatusBadge({ label, tone = 'info' }: StatusBadgeProps) {
  return <span className={`gifty-badge gifty-badge--${tone}`}>{label}</span>;
}

export interface SurfaceCardProps {
  readonly title: string;
  readonly badge?: StatusBadgeProps;
  readonly children: ReactNode;
  readonly className?: string;
}

export function SurfaceCard({ title, badge, children, className }: SurfaceCardProps) {
  return (
    <section className={['gifty-card', className].filter(Boolean).join(' ')}>
      <div className="gifty-card-header">
        <h2 className="gifty-card-title">{title}</h2>
        {badge ? <StatusBadge label={badge.label} tone={badge.tone} /> : null}
      </div>
      <div className="gifty-card-body">{children}</div>
    </section>
  );
}

export interface KeyValueItem {
  readonly label: string;
  readonly value: string;
}

export function KeyValueList({ items }: { readonly items: readonly KeyValueItem[] }) {
  return (
    <dl className="gifty-kv">
      {items.map((item) => (
        <div key={item.label} className="gifty-kv-row">
          <dt>{item.label}</dt>
          <dd>{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

export interface SurfaceShellProps {
  readonly brandLabel: string;
  readonly brandHref?: string;
  readonly surfaceBadge: string;
  readonly surfaceTone?: StatusTone;
  readonly switchLocaleHref: string;
  readonly switchLocaleLabel: string;
  readonly title: string;
  readonly subtitle: string;
  readonly footerNote: string;
  readonly footerMeta?: string;
  readonly nav?: ReactNode;
  readonly variant?: 'workspace' | 'auth';
  readonly children: ReactNode;
}

export function SurfaceShell({
  brandLabel,
  brandHref = '/',
  surfaceBadge,
  surfaceTone = 'info',
  switchLocaleHref,
  switchLocaleLabel,
  title,
  subtitle,
  footerNote,
  footerMeta,
  nav,
  variant = 'workspace',
  children,
}: SurfaceShellProps) {
  const shellClass = variant === 'auth' ? 'gifty-shell gifty-shell--auth' : 'gifty-shell';

  return (
    <div className={shellClass}>
      <header className="gifty-header">
        <div className="gifty-header-inner">
          <div className="gifty-brand">
            <a className="gifty-logo" href={brandHref}>
              <span className="gifty-logo-mark" aria-hidden="true" />
              {brandLabel}
            </a>
            <StatusBadge label={surfaceBadge} tone={surfaceTone} />
          </div>
          <nav className="gifty-nav-actions" aria-label="Surface controls">
            {nav}
            <a className="gifty-locale-link" href={switchLocaleHref}>
              {switchLocaleLabel}
            </a>
          </nav>
        </div>
      </header>

      <main className="gifty-main">
        <div className="gifty-hero gifty-enter">
          <h1>{title}</h1>
          <p>{subtitle}</p>
        </div>
        <div className={variant === 'auth' ? 'gifty-workbench gifty-enter' : 'gifty-grid'} style={variant === 'auth' ? { ['--i' as string]: 1 } : undefined}>
          {children}
        </div>
      </main>

      <footer className="gifty-footer">
        <div className="gifty-footer-inner">
          <span>{footerNote}</span>
          {footerMeta ? <span>{footerMeta}</span> : null}
        </div>
      </footer>
    </div>
  );
}
