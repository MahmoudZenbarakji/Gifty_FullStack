import type { CSSProperties } from 'react';

const FALLBACK_COLORS = ['#0E7C86', '#C2416B', '#2F5D8A', '#A3711F', '#1D6FD8', '#B83A2E', '#3B7D4F'] as const;
const HEX = /^#[0-9a-fA-F]{6}$/;

function hashSeed(seed: string): number {
  let hash = 0;
  for (const char of seed) {
    hash = (hash * 31 + (char.codePointAt(0) ?? 0)) >>> 0;
  }
  return hash;
}

export function brandColorFor(color: string | null | undefined, seed: string): string {
  if (color && HEX.test(color)) return color;
  return FALLBACK_COLORS[hashSeed(seed) % FALLBACK_COLORS.length] ?? FALLBACK_COLORS[0];
}

function channels(hex: string): [number, number, number] {
  return [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16)) as [number, number, number];
}

function mix(hex: string, target: [number, number, number], amount: number): string {
  const [r, g, b] = channels(hex);
  const blend = (from: number, to: number) => Math.round(from + (to - from) * amount);
  return `rgb(${blend(r, target[0])} ${blend(g, target[1])} ${blend(b, target[2])})`;
}

/** CSS custom properties that let one stylesheet paint every merchant in its own brand color. */
export function brandVars(color: string | null | undefined, seed: string): CSSProperties {
  const base = brandColorFor(color, seed);
  return {
    '--brand': base,
    '--brand-deep': mix(base, [4, 22, 26], 0.62),
    '--brand-mid': mix(base, [4, 22, 26], 0.25),
    '--brand-soft': mix(base, [255, 255, 255], 0.88),
  } as CSSProperties;
}

export function monogram(name: string): string {
  return Array.from(name.trim())[0] ?? '·';
}

export function safeNextPath(value: string | string[] | undefined): string {
  const raw = Array.isArray(value) ? value[0] : value;
  return raw && raw.startsWith('/') && !raw.startsWith('//') && !raw.includes('\\') ? raw : '/';
}
