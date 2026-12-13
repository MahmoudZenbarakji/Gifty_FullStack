import { describe, expect, it } from 'vitest';
import { generateGiftShareToken, isGiftShareToken } from '../gift-share';

describe('gift share tokens', () => {
  it('generates unique URL-safe tokens', () => {
    const a = generateGiftShareToken();
    const b = generateGiftShareToken();
    expect(a).not.toBe(b);
    expect(isGiftShareToken(a)).toBe(true);
    expect(isGiftShareToken(b)).toBe(true);
  });

  it('rejects short or unsafe values', () => {
    expect(isGiftShareToken('short')).toBe(false);
    expect(isGiftShareToken('has spaces and!!')).toBe(false);
    expect(isGiftShareToken('')).toBe(false);
  });
});
