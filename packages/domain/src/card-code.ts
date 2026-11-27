import crypto from 'node:crypto';
import { decryptString, encryptString, parseHexKey } from './aead';

/** No 0/O/1/I/L: avoids ambiguity when a cashier types a code manually. */
export const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

const CARD_CODE_LENGTH = 16;
const CARD_CODE_GROUP = 4;

export function randomFromAlphabet(length: number): string {
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
  }
  return out;
}

function groupCode(raw: string, groupSize: number): string {
  const groups: string[] = [];
  for (let i = 0; i < raw.length; i += groupSize) {
    groups.push(raw.slice(i, i + groupSize));
  }
  return groups.join('-');
}

/** 16 CSPRNG characters (~79 bits), grouped for display: `ABCD-EFGH-JKMN-PQRS`. */
export function generateCardCode(): string {
  return groupCode(randomFromAlphabet(CARD_CODE_LENGTH), CARD_CODE_GROUP);
}

export function normalizeCardCode(input: string): string {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function isWellFormedCardCode(input: string): boolean {
  const normalized = normalizeCardCode(input);
  return (
    normalized.length === CARD_CODE_LENGTH &&
    [...normalized].every((char) => CODE_ALPHABET.includes(char))
  );
}

export function cardCodeLastFour(code: string): string {
  return normalizeCardCode(code).slice(-4);
}

/** `****-****-****-4829`. Never derive anything but the last four characters. */
export function maskCardCode(lastFour: string): string {
  return `****-****-****-${lastFour}`;
}

/** Keyed lookup hash: `HMAC-SHA256(pepper, normalized_code)`. */
export function hashCardCode(pepperHex: string, code: string): string {
  const pepper = parseHexKey(pepperHex, 'CARD_CODE_HMAC_PEPPER');
  return crypto.createHmac('sha256', pepper).update(normalizeCardCode(code)).digest('hex');
}

export interface CardCodeKeyring {
  readonly currentVersion: number;
  readonly keys: Readonly<Record<number, string>>;
}

export function encryptCardCode(keyring: CardCodeKeyring, code: string): {
  readonly encrypted: string;
  readonly keyVersion: number;
} {
  const keyHex = keyring.keys[keyring.currentVersion];
  if (!keyHex) {
    throw new Error(`No card-code encryption key for version ${keyring.currentVersion}`);
  }
  return {
    encrypted: encryptString(
      parseHexKey(keyHex, 'CARD_CODE_ENCRYPTION_KEY'),
      keyring.currentVersion,
      normalizeCardCode(code),
    ),
    keyVersion: keyring.currentVersion,
  };
}

export function decryptCardCode(keyring: CardCodeKeyring, encrypted: string): string {
  const normalized = decryptString((version) => {
    const keyHex = keyring.keys[version];
    if (!keyHex) {
      throw new Error(`No card-code encryption key for version ${version}`);
    }
    return parseHexKey(keyHex, 'CARD_CODE_ENCRYPTION_KEY');
  }, encrypted);
  return groupCode(normalized, CARD_CODE_GROUP);
}
