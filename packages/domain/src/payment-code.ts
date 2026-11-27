import { randomFromAlphabet } from './card-code';

const PAYMENT_CODE_LENGTH = 10;

/** Partner payment code, 10 CSPRNG characters: `K7M2Q-X9R4T`. */
export function generatePaymentCode(): string {
  const raw = randomFromAlphabet(PAYMENT_CODE_LENGTH);
  return `${raw.slice(0, 5)}-${raw.slice(5)}`;
}

export function normalizePaymentCode(input: string): string {
  const raw = input.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return raw.length === PAYMENT_CODE_LENGTH ? `${raw.slice(0, 5)}-${raw.slice(5)}` : raw;
}

export function isWellFormedPaymentCode(input: string): boolean {
  return /^[A-HJKMNP-Z2-9]{5}-[A-HJKMNP-Z2-9]{5}$/.test(normalizePaymentCode(input));
}

/** Customer-friendly order reference: `GFT-7K2M9Q4X`. */
export function generateOrderNumber(): string {
  return `GFT-${randomFromAlphabet(8)}`;
}
