import { describe, expect, it } from 'vitest';
import { luhnValid } from './checksums.ts';
import { DETECTOR_IDS, type DetectorId, detect } from './detectors.ts';

const values = (type: DetectorId, text: string) =>
  detect(text, [type])
    .filter((m) => m.type === type)
    .map((m) => m.value);

const none = (type: DetectorId, ...texts: string[]) => {
  for (const t of texts) expect(values(type, t), t).toEqual([]);
};

/** Appends the Luhn check digit. */
function withLuhn(stem: string): string {
  for (let d = 0; d <= 9; d++) if (luhnValid(`${stem}${d}`)) return `${stem}${d}`;
  throw new Error('unreachable');
}

describe('email', () => {
  it('finds addresses and trims trailing punctuation', () => {
    expect(values('email', 'Contact jane.doe+test@example.co.uk today')).toEqual([
      'jane.doe+test@example.co.uk',
    ]);
    expect(values('email', 'Write to alex@example.com.')).toEqual(['alex@example.com']);
  });
  it('ignores incomplete addresses', () => {
    none('email', 'a@b', 'x@localhost', 'user@-bad.com', '..lead@example.com is odd');
  });
});

describe('phone', () => {
  it('finds UK numbers', () => {
    expect(values('phone', 'Call 020 7946 0958 today')).toEqual(['020 7946 0958']);
    expect(values('phone', 'Mobile: 07700 900123')).toEqual(['07700 900123']);
    expect(values('phone', '+44 20 7946 0958')).toEqual(['+44 20 7946 0958']);
    expect(values('phone', 'Tel +44 (0)20 7946 0958')).toEqual(['+44 (0)20 7946 0958']);
    expect(values('phone', '(020) 7946 0958')).toEqual(['(020) 7946 0958']);
    expect(values('phone', 'Tel: 07700900123')).toEqual(['07700900123']);
  });
  it('finds US/Canada (NANP) numbers', () => {
    expect(values('phone', 'Phone (212) 555-0147')).toEqual(['(212) 555-0147']);
    expect(values('phone', '212-555-0147')).toEqual(['212-555-0147']);
    expect(values('phone', '212.555.0147')).toEqual(['212.555.0147']);
    expect(values('phone', '+1 212 555 0147')).toEqual(['+1 212 555 0147']);
    expect(values('phone', '1-212-555-0147')).toEqual(['1-212-555-0147']);
  });
  it('finds other international numbers', () => {
    expect(values('phone', 'Paris office +33 1 23 45 67 89')).toEqual(['+33 1 23 45 67 89']);
    expect(values('phone', '+49 30 901820')).toEqual(['+49 30 901820']);
    expect(values('phone', '+353 1 555 0123')).toEqual(['+353 1 555 0123']);
  });
  it('drops trailing groups that do not belong to the number', () => {
    expect(values('phone', 'Tel 020 7946 0958 2023')).toEqual(['020 7946 0958']);
    expect(values('phone', '020 7946 0958 020 7946 0959')).toEqual([
      '020 7946 0958',
      '020 7946 0959',
    ]);
  });
  it('does not match dates, amounts or plain digit runs', () => {
    none(
      'phone',
      '2023-01-15',
      '15/01/2023',
      '15.01.2023',
      '$1,234,567.89',
      '£ 1234567.89',
      '1 234 567 890',
      'Order 12345678901',
      'Ref 07700900123',
      'Invoice 2125550147',
      '10:30:45',
      'v1.2.3',
      'Total 1234 5678',
      '12.5%',
    );
  });
  it('applies NANP area and exchange rules', () => {
    none('phone', '123-456-7890', '911-555-1234', '212-155-0147', '292-555-0147');
  });
  it('applies UK number rules', () => {
    none('phone', '020 7946 095', '07600 900123', '04 1234 5678', '0800 123 4567');
  });
  it('rejects unknown country codes', () => {
    none('phone', '+80 1234 5678', '+0 1234 5678');
  });
});

describe('US SSN', () => {
  it('finds issued-range numbers', () => {
    expect(values('ssn', 'SSN 123-45-6789')).toEqual(['123-45-6789']);
    expect(values('ssn', '234 56 7890')).toEqual(['234 56 7890']);
    expect(values('ssn', 'Social Security number: 234567890')).toEqual(['234567890']);
  });
  it('applies the SSA exclusions', () => {
    none(
      'ssn',
      '000-12-3456',
      '666-12-3456',
      '900-12-3456',
      '999-12-3456',
      '123-00-4567',
      '123-45-0000',
      '078-05-1120',
    );
  });
  it('needs a label for nine plain digits, and consistent separators', () => {
    none('ssn', 'Order 234567890', '123-45 6789');
  });
});

describe('UK National Insurance number', () => {
  it('finds valid numbers, spaced or not', () => {
    expect(values('uk-nino', 'NI number AB 12 34 56 C')).toEqual(['AB 12 34 56 C']);
    expect(values('uk-nino', 'JG103259A')).toEqual(['JG103259A']);
  });
  it('applies HMRC prefix and suffix rules', () => {
    none(
      'uk-nino',
      'QQ 12 34 56 C', // Q is never a first letter (HMRC's own example is deliberately invalid)
      'DA123456A',
      'AO123456C',
      'AV123456C',
      'GB123456A',
      'BG123456A',
      'NK 12 34 56 A',
      'KN123456A',
      'TN123456A',
      'NT123456A',
      'ZZ123456D',
      'AB123456E',
      'ab123456c',
    );
  });
});

describe('NHS number', () => {
  it('finds labelled and spaced numbers with a valid check digit', () => {
    expect(values('nhs', 'NHS number: 943 476 5919')).toEqual(['943 476 5919']);
    expect(values('nhs', 'NHS No 9434765919')).toEqual(['9434765919']);
    expect(values('nhs', 'Patient 943 476 5919')).toEqual(['943 476 5919']);
  });
  it('rejects a wrong check digit and unlabelled plain digits', () => {
    none('nhs', 'NHS number: 943 476 5918', 'Ref 9434765919', '943-476-5919');
  });
});

describe('payment card', () => {
  it('finds test numbers from each network', () => {
    expect(values('card', 'Card 4111 1111 1111 1111')).toEqual(['4111 1111 1111 1111']);
    expect(values('card', '5555-5555-5555-4444')).toEqual(['5555-5555-5555-4444']);
    expect(values('card', 'Amex 3782 822463 10005')).toEqual(['3782 822463 10005']);
    expect(values('card', '6011111111111117')).toEqual(['6011111111111117']);
    expect(values('card', '2223 0031 2200 3222')).toEqual(['2223 0031 2200 3222']);
  });
  it('never treats a number failing Luhn as a card', () => {
    none('card', '4111 1111 1111 1112', '5555 5555 5555 4445', '1234 5678 9012 3456');
  });
  it('needs a known issuer range and length', () => {
    none(
      'card',
      withLuhn('111111111111111'),
      withLuhn('99998888777766'),
      withLuhn('411111111111111').slice(0, 15),
    );
    // A Luhn-valid 15-digit number starting 4 is not a Visa length.
    none('card', withLuhn('41111111111111'));
  });
  it('rejects mixed or odd grouping', () => {
    none('card', '4111-1111 1111 1111', '41 1111 1111 1111 11');
  });
});

describe('IBAN', () => {
  it('finds ISO 13616 examples, grouped or not', () => {
    expect(values('iban', 'IBAN GB29 NWBK 6016 1331 9268 19')).toEqual([
      'GB29 NWBK 6016 1331 9268 19',
    ]);
    expect(values('iban', 'DE89370400440532013000')).toEqual(['DE89370400440532013000']);
    expect(values('iban', 'FR14 2004 1010 0505 0001 3M02 606')).toEqual([
      'FR14 2004 1010 0505 0001 3M02 606',
    ]);
    expect(values('iban', 'CH93 0076 2011 6238 5295 7 BIC UBSWCHZH80A')).toEqual([
      'CH93 0076 2011 6238 5295 7',
    ]);
  });
  it('rejects wrong check digits, wrong lengths and unknown countries', () => {
    none(
      'iban',
      'GB28 NWBK 6016 1331 9268 19',
      'GB29 NWBK 6016 1331 9268 1',
      'DE89 3704 0044 0532 0130 0012',
      'ZZ29 NWBK 6016 1331 9268 19',
    );
  });
});

describe('UK sort code and account number', () => {
  it('finds a labelled pair', () => {
    const found = detect('Sort code: 20-00-00 Account number: 12345678', ['uk-bank']);
    expect(found.map((m) => [m.label, m.value])).toEqual([
      ['UK sort code', '20-00-00'],
      ['UK account number', '12345678'],
    ]);
  });
  it('needs the words "sort code"', () => {
    expect(detect('Ref 12-34-56 and 12345678', ['uk-bank'])).toEqual([]);
  });
});

describe('ABA routing number', () => {
  it('finds labelled numbers with a valid checksum', () => {
    expect(values('aba', 'Routing number: 021000021')).toEqual(['021000021']);
    expect(values('aba', 'ABA 011000015')).toEqual(['011000015']);
  });
  it('rejects bad checksums and unlabelled numbers', () => {
    none('aba', 'Routing: 021000022', 'Invoice 021000021');
  });
});

describe('date of birth', () => {
  it('finds labelled dates in common formats', () => {
    expect(values('dob', 'Date of birth: 04/07/1985')).toEqual(['04/07/1985']);
    expect(values('dob', 'DOB 1985-07-04')).toEqual(['1985-07-04']);
    expect(values('dob', 'Born 4 July 1985 in Leeds')).toEqual(['4 July 1985']);
    expect(values('dob', 'D.O.B.: July 4, 1985')).toEqual(['July 4, 1985']);
    expect(values('dob', 'Date of birth\n12.03.1990')).toEqual(['12.03.1990']);
  });
  it('ignores unlabelled dates and impossible dates', () => {
    none(
      'dob',
      'Invoice date: 04/07/2023',
      '04/07/1985',
      'Date of birth: 31/31/1985',
      'DOB: 1985-02-30',
    );
  });
});

describe('IP addresses', () => {
  it('finds IPv4 and IPv6', () => {
    expect(values('ip', 'Logged in from 192.168.1.20 at noon')).toEqual(['192.168.1.20']);
    expect(values('ip', 'Server 10.0.0.1')).toEqual(['10.0.0.1']);
    expect(values('ip', 'From 2001:db8::8a2e:370:7334.')).toEqual(['2001:db8::8a2e:370:7334']);
    expect(values('ip', 'fe80::1 and 2001:0db8:85a3:0000:0000:8a2e:0370:7334')).toEqual([
      'fe80::1',
      '2001:0db8:85a3:0000:0000:8a2e:0370:7334',
    ]);
  });
  it('rejects out-of-range, section numbers, versions and times', () => {
    none(
      'ip',
      '256.1.1.1',
      'Clause 1.2.3.4',
      '192.168.01.1',
      '192.168.1.20.5',
      '10:30:45',
      '12:30',
      '2001:db8:::1',
      '1::2::3',
      'a::b',
    );
  });
});

describe('postcodes and ZIP+4', () => {
  it('finds UK postcodes', () => {
    expect(values('uk-postcode', 'London SW1A 1AA')).toEqual(['SW1A 1AA']);
    expect(values('uk-postcode', 'Manchester M1 1AE')).toEqual(['M1 1AE']);
  });
  it('rejects invalid postcode letters', () => {
    none('uk-postcode', 'SW1A 1CA', 'QA1 1AA', 'VW1 1AA');
  });
  it('finds ZIP+4 only', () => {
    expect(values('us-zip4', 'Springfield, IL 62704-1234')).toEqual(['62704-1234']);
    none('us-zip4', 'Springfield, IL 62704', '123-45-6789');
  });
});

describe('passport number', () => {
  it('needs a label', () => {
    expect(values('passport', 'Passport number: 123456789')).toEqual(['123456789']);
    expect(values('passport', 'Passport No. X1234567')).toEqual(['X1234567']);
    none('passport', 'Ref 123456789', 'Passport photo attached', 'Passport: ABCDEFGH');
  });
});

describe('detect across types', () => {
  it('keeps one finding per span and notes other formats it fits', () => {
    const found = detect('Patient 943 476 5919', DETECTOR_IDS);
    expect(found).toHaveLength(1);
    expect(found[0]?.type).toBe('nhs');
    expect(found[0]?.alsoFits).toEqual(['Phone number']);
  });
  it('does not report SSNs, cards or dates as phones', () => {
    const found = detect(
      'SSN 123-45-6789. Card 4111 1111 1111 1111. Paid 2023-01-15.',
      DETECTOR_IDS,
    );
    expect(found.map((m) => m.type)).toEqual(['ssn', 'card']);
  });
  it('marks checksum and format-only matches', () => {
    const found = detect('alex@example.com 4111 1111 1111 1111', DETECTOR_IDS);
    expect(found.map((m) => m.validation)).toEqual(['format', 'checksum']);
  });
});
