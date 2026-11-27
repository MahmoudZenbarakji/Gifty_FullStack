export type SmsPhoneFormat = 'e164' | 'digits' | 'local';

/**
 * Formats a normalized Syrian E.164 number (`+9639XXXXXXXX`) the way a gateway expects it:
 * `e164` -> `+963933123456`, `digits` -> `963933123456`, `local` -> `0933123456`.
 */
export function formatSyrianMsisdn(e164: string, format: SmsPhoneFormat): string {
  if (!/^\+9639\d{8}$/.test(e164)) {
    throw new Error('Destination must be a normalized Syrian mobile number (+9639XXXXXXXX)');
  }
  switch (format) {
    case 'e164':
      return e164;
    case 'digits':
      return e164.slice(1);
    case 'local':
      return `0${e164.slice(4)}`;
  }
}

export function maskMsisdn(destination: string): string {
  if (destination.includes('@')) {
    return '***';
  }
  return `${destination.slice(0, 6)}****${destination.slice(-2)}`;
}
