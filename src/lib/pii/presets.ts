/**
 * Presets for the personal data finder: which detectors run, and an honest list of the
 * identifiers each preset covers fully, partly or not at all. The "not" and "partly" lists are
 * shown with every result so nobody reads an empty result as "no personal data".
 */
import type { DetectorId } from './detectors.ts';

export type PresetId = 'all' | 'hipaa' | 'uk-gdpr';

export type CoverageStatus = 'detected' | 'partial' | 'not-detected';

export interface Coverage {
  identifier: string;
  status: CoverageStatus;
  note: string;
}

export interface Preset {
  id: PresetId;
  name: string;
  /** Detectors always run for this preset. */
  detectors: DetectorId[];
  /** Partial-address detectors run when the option is on. */
  addressDetectors: DetectorId[];
  coverage: (addresses: boolean) => Coverage[];
}

const NAMES: Coverage = {
  identifier: 'Names',
  status: 'not-detected',
  note: 'Finding names reliably needs a language model, which this tool does not include.',
};
const IMAGES: Coverage = {
  identifier: 'Photos, faces, signatures, handwriting and text inside images or scans',
  status: 'not-detected',
  note: 'Only the text layer is read. Scanned pages are listed as not checked.',
};

const HIPAA: Preset = {
  id: 'hipaa',
  name: 'HIPAA Safe Harbor',
  detectors: ['email', 'phone', 'ssn', 'card', 'iban', 'uk-bank', 'aba', 'dob', 'ip', 'passport'],
  addressDetectors: ['us-zip4'],
  coverage: (addresses) => [
    { ...NAMES, identifier: '(A) Names' },
    {
      identifier: '(B) Geographic subdivisions smaller than a state',
      status: addresses ? 'partial' : 'not-detected',
      note: addresses
        ? 'ZIP+4 codes only. Street addresses, cities, counties and 5-digit ZIP codes are not detected.'
        : 'Not detected. Turning on partial addresses finds ZIP+4 codes only; street addresses, cities, counties and 5-digit ZIP codes are never detected.',
    },
    {
      identifier: '(C) Dates related to the individual, and ages over 89',
      status: 'partial',
      note: 'Dates of birth after a label (DOB, Date of birth, Born). Admission, discharge and death dates, other dates and ages are not detected.',
    },
    {
      identifier: '(D) Telephone numbers',
      status: 'detected',
      note: 'UK, US/Canada and +country-code numbers.',
    },
    {
      identifier: '(E) Fax numbers',
      status: 'detected',
      note: 'Found as phone numbers; not told apart from phones.',
    },
    { identifier: '(F) Email addresses', status: 'detected', note: '' },
    {
      identifier: '(G) Social Security numbers',
      status: 'detected',
      note: 'Formatted, or nine digits after an SSN label.',
    },
    {
      identifier: '(H) Medical record numbers',
      status: 'not-detected',
      note: 'Each provider sets its own format, so there is no pattern to look for.',
    },
    {
      identifier: '(I) Health plan beneficiary numbers',
      status: 'not-detected',
      note: 'No common format.',
    },
    {
      identifier: '(J) Account numbers',
      status: 'partial',
      note: 'Payment card numbers, IBANs, US routing numbers and UK account numbers next to a sort code. Other account, policy and member numbers are not detected.',
    },
    {
      identifier: '(K) Certificate and license numbers',
      status: 'partial',
      note: "Passport numbers after a 'passport' label. Driver's license and professional license numbers are not detected.",
    },
    {
      identifier: '(L) Vehicle identifiers, serial numbers and license plates',
      status: 'not-detected',
      note: '',
    },
    { identifier: '(M) Device identifiers and serial numbers', status: 'not-detected', note: '' },
    { identifier: '(N) Web URLs', status: 'not-detected', note: '' },
    { identifier: '(O) IP addresses', status: 'detected', note: 'IPv4 and IPv6.' },
    {
      identifier: '(P) Biometric identifiers (fingerprints, voiceprints)',
      status: 'not-detected',
      note: '',
    },
    {
      identifier: '(Q) Full-face photographs and comparable images',
      status: 'not-detected',
      note: 'Images are not examined.',
    },
    {
      identifier: '(R) Any other unique identifying number, characteristic or code',
      status: 'not-detected',
      note: 'Only the number types above are found; employee, student, case or claim numbers are not.',
    },
  ],
};

const UK_GDPR: Preset = {
  id: 'uk-gdpr',
  name: 'UK GDPR subject access request',
  detectors: [
    'email',
    'phone',
    'uk-nino',
    'nhs',
    'card',
    'iban',
    'uk-bank',
    'dob',
    'ip',
    'passport',
  ],
  addressDetectors: ['uk-postcode'],
  coverage: (addresses) => [
    NAMES,
    {
      identifier: 'Postal addresses',
      status: addresses ? 'partial' : 'not-detected',
      note: addresses
        ? 'Postcodes only; the street, house and town are not detected.'
        : 'Not detected. Turning on partial addresses finds postcodes only.',
    },
    { identifier: 'Email addresses', status: 'detected', note: '' },
    {
      identifier: 'Phone numbers',
      status: 'detected',
      note: 'UK, US/Canada and +country-code numbers.',
    },
    {
      identifier: 'Dates of birth',
      status: 'partial',
      note: 'Only after a label (DOB, Date of birth, Born).',
    },
    { identifier: 'National Insurance numbers', status: 'detected', note: '' },
    {
      identifier: 'NHS numbers',
      status: 'detected',
      note: 'Labelled, or grouped 3 3 4, with a valid check digit.',
    },
    {
      identifier: 'Bank and card details',
      status: 'partial',
      note: 'Card numbers, IBANs, and sort codes after the words "sort code" with an account number near them. Other account numbers are not detected.',
    },
    {
      identifier: 'Online identifiers',
      status: 'partial',
      note: 'IP addresses only. Usernames, cookie and device IDs are not detected.',
    },
    {
      identifier: 'Passport and driving licence numbers',
      status: 'partial',
      note: "Passport numbers after a 'passport' label. Driving licence numbers are not detected.",
    },
    {
      identifier:
        'Special category data (health, ethnicity, religion, sexual orientation, union membership)',
      status: 'not-detected',
      note: 'This is written in sentences, not as numbers, and needs a person to read it.',
    },
    {
      identifier: 'Opinions about people, and third parties mentioned in free text',
      status: 'not-detected',
      note: 'Deciding what to withhold in a SAR response is a judgment the tool cannot make.',
    },
    {
      identifier: 'Staff, customer, case and vehicle registration numbers',
      status: 'not-detected',
      note: 'Formats vary by organisation.',
    },
    IMAGES,
  ],
};

const ALL: Preset = {
  id: 'all',
  name: 'All checks',
  detectors: [
    'email',
    'phone',
    'ssn',
    'uk-nino',
    'nhs',
    'card',
    'iban',
    'uk-bank',
    'aba',
    'dob',
    'ip',
    'passport',
  ],
  addressDetectors: ['uk-postcode', 'us-zip4'],
  coverage: (addresses) => [
    { identifier: 'Email addresses, phone numbers and IP addresses', status: 'detected', note: '' },
    {
      identifier: 'US SSNs, UK National Insurance numbers and NHS numbers',
      status: 'detected',
      note: 'NHS numbers need a label or 3 3 4 grouping; nine plain digits count as an SSN only after a label.',
    },
    {
      identifier: 'Payment cards, IBANs and US routing numbers',
      status: 'detected',
      note: 'Routing numbers only after a label.',
    },
    {
      identifier: 'UK sort codes and account numbers',
      status: 'partial',
      note: 'Only after the words "sort code".',
    },
    {
      identifier: 'Dates of birth',
      status: 'partial',
      note: 'Only after a label (DOB, Date of birth, Born).',
    },
    { identifier: 'Passport numbers', status: 'partial', note: "Only after a 'passport' label." },
    {
      identifier: 'Addresses',
      status: addresses ? 'partial' : 'not-detected',
      note: addresses
        ? 'UK postcodes and US ZIP+4 codes only; streets, towns and 5-digit ZIP codes are not detected.'
        : 'Not detected. Turning on partial addresses finds UK postcodes and US ZIP+4 codes only.',
    },
    NAMES,
    {
      identifier: 'Other dates, ages and other ID numbers',
      status: 'not-detected',
      note: 'Medical record, employee, student, case, policy, driving licence and vehicle numbers have no shared format.',
    },
    { identifier: 'URLs, usernames, device and cookie IDs', status: 'not-detected', note: '' },
    {
      identifier: 'Health, ethnicity, religion and other sensitive details written in sentences',
      status: 'not-detected',
      note: 'These need a person to read them.',
    },
    IMAGES,
  ],
};

export const PRESETS: Record<PresetId, Preset> = { all: ALL, hipaa: HIPAA, 'uk-gdpr': UK_GDPR };

/** The detectors a run uses. */
export function presetDetectors(id: PresetId, addresses: boolean): DetectorId[] {
  const p = PRESETS[id];
  return addresses ? [...p.detectors, ...p.addressDetectors] : [...p.detectors];
}
