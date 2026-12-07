import { describe, expect, it } from 'vitest';
import {
  abaValid,
  ibanSteps,
  ibanValid,
  luhnSteps,
  luhnValid,
  nhsCheckDigit,
  nhsSteps,
  nhsValid,
} from './checksums.ts';

describe('luhn', () => {
  it('accepts documented test card numbers', () => {
    for (const n of [
      '4111111111111111',
      '5555555555554444',
      '378282246310005',
      '6011111111111117',
      '2223003122003222',
    ]) {
      expect(luhnValid(n), n).toBe(true);
    }
  });
  it('rejects a one-digit change and a transposition', () => {
    expect(luhnValid('4111111111111112')).toBe(false);
    expect(luhnValid('4111111111111121')).toBe(false);
    expect(luhnValid('1234567812345678')).toBe(false);
  });
  it('reports the steps', () => {
    const s = luhnSteps('79927398713');
    expect(s.sum).toBe(70);
    expect(s.valid).toBe(true);
  });
});

describe('NHS number mod 11', () => {
  it('computes the check digit', () => {
    expect(nhsCheckDigit('943476591')).toBe(9);
    expect(nhsValid('9434765919')).toBe(true);
  });
  it('rejects a wrong check digit and the "remainder 1" case', () => {
    expect(nhsValid('9434765918')).toBe(false);
    // A stem whose check digit would be 10 has no valid number.
    const stem = Array.from({ length: 1000 }, (_, i) => String(100000000 + i)).find(
      (s) => nhsCheckDigit(s) === null,
    )!;
    expect(stem).toBeDefined();
    for (let d = 0; d <= 9; d++) expect(nhsValid(`${stem}${d}`)).toBe(false);
  });
  it('maps 11 to 0', () => {
    const stem = Array.from({ length: 1000 }, (_, i) => String(100000000 + i)).find(
      (s) => nhsSteps(`${s}0`).remainder === 0,
    )!;
    expect(nhsCheckDigit(stem)).toBe(0);
  });
  it('rejects wrong lengths', () => {
    expect(nhsValid('943476591')).toBe(false);
  });
});

describe('IBAN mod 97', () => {
  it('accepts ISO 13616 registry examples', () => {
    for (const i of [
      'GB29NWBK60161331926819',
      'DE89370400440532013000',
      'FR1420041010050500013M02606',
      'CH9300762011623852957',
      'NL91ABNA0417164300',
    ]) {
      expect(ibanValid(i), i).toBe(true);
    }
  });
  it('rejects wrong check digits and wrong lengths', () => {
    expect(ibanValid('GB28NWBK60161331926819')).toBe(false);
    expect(ibanValid('GB29NWBK6016133192681')).toBe(false);
    expect(ibanValid('XX29NWBK60161331926819')).toBe(false);
  });
  it('reports the rearranged number and remainder', () => {
    const s = ibanSteps('GB82WEST12345698765432');
    expect(s.rearranged).toBe('WEST12345698765432GB82');
    expect(s.numeric).toBe('3214282912345698765432161182');
    expect(s.remainder).toBe(1);
  });
});

describe('ABA routing number', () => {
  it('accepts valid routing numbers', () => {
    expect(abaValid('011000015')).toBe(true);
    expect(abaValid('021000021')).toBe(true);
  });
  it('rejects bad checksums and unused prefixes', () => {
    expect(abaValid('021000022')).toBe(false);
    expect(abaValid('123456789')).toBe(false);
    // Checksum passes (3·5 + 5 = 20) but 50 is not a routing prefix.
    expect(abaValid('500000005')).toBe(false);
  });
});
