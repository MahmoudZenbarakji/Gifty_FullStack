export type ContactChannel = 'sms' | 'email';

/**
 * Normalizes Syrian mobile numbers to `+9639XXXXXXXX` and lowercases emails.
 * Returns null when the destination is not valid for the channel.
 */
export function normalizeDestination(channel: ContactChannel, raw: string): string | null {
  const value = raw.trim();
  if (channel === 'email') {
    const email = value.toLowerCase();
    return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) && email.length <= 255 ? email : null;
  }
  const digits = value.replace(/[\s\-()]/g, '');
  let national: string | null = null;
  if (/^\+9639\d{8}$/.test(digits)) {
    national = digits.slice(4);
  } else if (/^009639\d{8}$/.test(digits)) {
    national = digits.slice(5);
  } else if (/^9639\d{8}$/.test(digits)) {
    national = digits.slice(3);
  } else if (/^09\d{8}$/.test(digits)) {
    national = digits.slice(1);
  }
  return national ? `+963${national}` : null;
}

export function maskDestination(destination: string): string {
  if (destination.includes('@')) {
    const [local = '', domain = ''] = destination.split('@');
    return `${local.slice(0, 1)}***@${domain}`;
  }
  return `${destination.slice(0, 6)}****${destination.slice(-2)}`;
}

/** Partners only ever see a masked customer name (`Sa***`). */
export function maskPersonName(name: string | null | undefined): string {
  const trimmed = (name ?? '').trim();
  if (trimmed.length === 0) {
    return '***';
  }
  return `${[...trimmed].slice(0, 2).join('')}***`;
}
