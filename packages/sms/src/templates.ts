import type { SmsLocale } from './types';

export const DEFAULT_OTP_TEMPLATES: Record<SmsLocale, string> = {
  ar: 'رمز التحقق الخاص بك في GIFTY هو {code}. صالح لمدة {minutes} دقائق. لا تشاركه مع أحد.',
  en: 'Your GIFTY verification code is {code}. It is valid for {minutes} minutes. Do not share it with anyone.',
};

export const TRANSACTIONAL_TEMPLATES: Record<string, Record<SmsLocale, string>> = {
  card_issued: {
    ar: 'GIFTY: تم إصدار بطاقة الهدية الخاصة بك. افتح التطبيق لعرضها.',
    en: 'GIFTY: your gift card has been issued. Open the app to view it.',
  },
  order_expired: {
    ar: 'GIFTY: انتهت صلاحية طلبك دون دفع. يمكنك إنشاء طلب جديد في أي وقت.',
    en: 'GIFTY: your order expired without payment. You can place a new order at any time.',
  },
};

export function renderOtpMessage(
  templates: Partial<Record<SmsLocale, string>>,
  locale: SmsLocale,
  code: string,
  ttlSeconds: number,
): string {
  const template = templates[locale] ?? DEFAULT_OTP_TEMPLATES[locale];
  const minutes = Math.max(1, Math.round(ttlSeconds / 60));
  return template.replaceAll('{code}', code).replaceAll('{minutes}', String(minutes));
}

/** Returns null for templates that have no SMS text (the worker then skips the SMS). */
export function renderTransactionalMessage(template: string, locale: SmsLocale): string | null {
  return TRANSACTIONAL_TEMPLATES[template]?.[locale] ?? null;
}
