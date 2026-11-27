import { brandVars, monogram } from '@/lib/brand';
import { StarPattern } from './Icons';

/** Placeholder cover artwork painted from the merchant's brand color until real images are uploaded. */
export function MerchantCover({
  name,
  color,
  seed,
  badge,
  className = '',
}: {
  name: string;
  color: string | null | undefined;
  seed: string;
  badge?: string;
  className?: string;
}) {
  return (
    <div className={`gw-cover ${className}`} style={brandVars(color, seed)} aria-hidden="true">
      <StarPattern id={`cover-${seed}`} />
      <span className="gw-cover-mark">{monogram(name)}</span>
      {badge ? <span className="gw-cover-badge">{badge}</span> : null}
    </div>
  );
}

export function MerchantAvatar({ name, color, seed }: { name: string; color: string | null | undefined; seed: string }) {
  return (
    <span className="gw-avatar" style={brandVars(color, seed)} aria-hidden="true">
      {monogram(name)}
    </span>
  );
}

export function GiftCardArt({
  merchantName,
  color,
  seed,
  amount,
  caption,
  footnote,
  dim = false,
  tilt = false,
  brand = 'GIFTY',
}: {
  merchantName: string;
  color: string | null | undefined;
  seed: string;
  amount: string;
  caption?: string;
  footnote?: string;
  dim?: boolean;
  tilt?: boolean;
  brand?: string;
}) {
  return (
    <div className={`gw-giftcard ${dim ? 'gw-giftcard--dim' : ''} ${tilt ? 'gw-giftcard--tilt' : ''}`} style={brandVars(color, seed)}>
      <StarPattern id={`gc-${seed}`} />
      <div className="gw-giftcard-top">
        <span className="gw-giftcard-merchant">{merchantName}</span>
        <span className="gw-giftcard-brand">{brand}</span>
      </div>
      <div className="gw-giftcard-body">
        {caption ? <span className="gw-giftcard-caption">{caption}</span> : null}
        <span className="gw-giftcard-amount">{amount}</span>
      </div>
      {footnote ? (
        <div className="gw-giftcard-foot" dir="ltr">
          {footnote}
        </div>
      ) : null}
    </div>
  );
}
