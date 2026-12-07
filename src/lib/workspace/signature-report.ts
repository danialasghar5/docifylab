/**
 * Wording for Verify PDF signature: the headline, one block per signature, and the plain-text
 * report. Pure, so it is unit-tested. It states findings, never trust: no line says a signer is
 * trusted or a document is valid, because the tool has no trust list and checks no revocation.
 */
import type { RevisionChange } from '../signature/changes';
import type { CertSummary, SignatureCheck, SignatureReport } from '../signature/verify';

const count = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString('en')} ${n === 1 ? one : many}`;

/** Shown with every result. */
export const TRUST_NOTE =
  "Trust not evaluated: we don't check whether the certificate was issued by an authority your organisation trusts, or whether it was revoked.";

export const TRUST_HOW =
  'To check trust, open the file in Adobe Acrobat or Reader, which checks the certificate against the Adobe Approved Trust List (AATL) and the EU Trusted Lists (EUTL), use the validation service of the authority that issued the certificate, or, for an EU qualified signature, look the issuer up in the EU trusted list browser.';

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const pad = (n: number) => String(n).padStart(2, '0');

/** "30 Nov 2026, 14:05:09 UTC" */
export function formatTime(iso: string): string {
  const d = new Date(iso);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}, ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())} UTC`;
}

/** "30 Nov 2026" */
export function formatDay(iso: string): string {
  const d = new Date(iso);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

export interface Headline {
  tone: 'intact' | 'broken' | 'unverified' | 'none';
  text: string;
  details: string[];
}

export function headline(r: SignatureReport): Headline {
  const details: string[] = [];
  if (r.emptyFields.length > 0)
    details.push(
      `${count(r.emptyFields.length, 'signature field has', 'signature fields have')} not been signed: ${r.emptyFields.join(', ')}.`,
    );
  if (r.passwordNote) details.push(r.passwordNote);
  if (r.signatures.length === 0) {
    return {
      tone: 'none',
      text: 'No digital signatures found in this PDF.',
      details: [
        ...details,
        'A typed name, a drawn signature or a picture of a signature on the page is not a digital signature: there is nothing cryptographic to check.',
      ],
    };
  }
  const n = (s: SignatureCheck['status']) => r.signatures.filter((x) => x.status === s).length;
  const parts = [
    n('intact') && `${n('intact')} intact`,
    n('broken') && `${n('broken')} broken`,
    n('unverified') && `${n('unverified')} couldn't be verified`,
  ].filter(Boolean);
  const changedAfter = r.signatures.filter((s) => s.coverage && !s.coverage.wholeFile).length;
  const pageChangedAfter =
    changedAfter > 0 &&
    r.signatures.some((s) =>
      s.coverage?.later.some((c) => c.pageContent.length > 0 || c.pagesAdded > 0),
    );
  if (pageChangedAfter)
    details.unshift(
      'Page content was changed after at least one signature. See the coverage under each signature.',
    );
  // An intact signature on a page that changed later is not an all-clear: show the warning colour.
  const tone =
    n('broken') > 0 ? 'broken' : n('unverified') > 0 || pageChangedAfter ? 'unverified' : 'intact';
  return {
    tone,
    text: `${count(r.signatures.length, 'signature')} found: ${parts.join(', ')}.`,
    details,
  };
}

export function kindLabel(s: SignatureCheck): string {
  return s.kind === 'timestamp'
    ? 'Document timestamp'
    : s.kind === 'certification'
      ? 'Certification signature'
      : 'Approval signature';
}

/** "Signature 1 of 2: approval signature in field "Signature1"" */
export function cardTitle(s: SignatureCheck, total: number): string {
  const what = kindLabel(s).toLowerCase();
  return `Signature ${s.index} of ${total}: ${what}${s.field ? ` in field “${s.field}”` : ''}`;
}

/** What one later revision changed, as one line. */
export function changeLine(c: RevisionChange): string {
  const parts: string[] = [];
  if (c.signatures) parts.push(count(c.signatures, 'new signature'));
  if (c.timestamps) parts.push(count(c.timestamps, 'document timestamp'));
  if (c.dss) parts.push('validation data (DSS) added');
  if (c.formFields) parts.push(`${count(c.formFields, 'form field')} changed`);
  if (c.annotations)
    parts.push(
      `${count(c.annotations, 'comment or annotation', 'comments or annotations')} added or changed`,
    );
  if (c.pagesAdded) parts.push(`${count(c.pagesAdded, 'page')} added`);
  if (c.metadata) parts.push('XMP metadata changed');
  if (c.other) parts.push(`${count(c.other, 'other object')} changed`);
  if (c.unread)
    parts.push(
      `${count(c.unread, 'compressed object stream')} that can't be read in an encrypted file`,
    );
  if (c.pageContent.length)
    return `Revision ${c.revision}: page content changed (${c.pageContent.join('; ')})${parts.length ? `; also ${parts.join(', ')}` : ''}.`;
  if (parts.length === 0)
    return `Revision ${c.revision}: no changes this tool recognises. No page content changed.`;
  return `Revision ${c.revision}: ${parts.join(', ')}. No page content changed.`;
}

/** Coverage lines: what the signature covers and what came after it. */
export function coverageLines(s: SignatureCheck): string[] {
  const c = s.coverage;
  if (!c) return ['Coverage: unknown, because the byte range could not be read.'];
  if (c.revision < 1)
    return [
      "Coverage: the signed range doesn't end at a revision boundary, so what it covers is unclear.",
    ];
  if (c.wholeFile) return [`Covers the whole file (revision ${c.revision} of ${c.revisions}).`];
  return [
    `Covers revision ${c.revision} of ${c.revisions}: the file was changed after signing.`,
    ...c.later.map(changeLine),
  ];
}

export function docMdpLine(s: SignatureCheck): string | undefined {
  const d = s.docMdp;
  if (!d) return undefined;
  const allows = {
    1: 'no changes',
    2: 'filling in forms and signing',
    3: 'filling in forms, signing, and comments',
  }[d.p];
  const head = `Certification level P=${d.p}: allows ${allows} after certifying.`;
  if (d.later === 'none') return `${head} Nothing was changed after it.`;
  if (d.later === 'fit') return `${head} The later changes fit these permissions.`;
  if (d.later === 'unknown')
    return `${head} Some later changes couldn't be classified, so whether they fit is unknown.`;
  return `${head} Later changes go beyond them: ${d.beyond.join(', ')}.`;
}

export function signingTimeLine(s: SignatureCheck): string | undefined {
  if (!s.signingTime) return undefined;
  const src =
    s.signingTime.source === 'signed attribute'
      ? 'from the signed attributes'
      : s.signingTime.source === 'timestamp token'
        ? "from the timestamp authority's token"
        : "from the signature dictionary, as the signer's computer recorded it";
  return `Signing time: ${formatTime(s.signingTime.iso)} (${src}).`;
}

export function timestampLine(s: SignatureCheck): string | undefined {
  const t = s.timestamp;
  if (!t || s.kind === 'timestamp') return undefined;
  const imprint =
    t.imprint === 'matches'
      ? 'its imprint matches this signature'
      : t.imprint === 'differs'
        ? "its imprint doesn't match this signature"
        : `its ${t.hash} imprint can't be checked in this browser`;
  const token =
    t.token === 'intact'
      ? "the timestamp authority's signature is intact"
      : (t.tokenDetail ?? "the timestamp authority's signature wasn't checked");
  return `Timestamp: ${formatTime(t.genTime)} from ${t.tsa ?? t.tsaCertificate ?? 'an unnamed authority'}; ${imprint}; ${token.charAt(0).toLowerCase()}${token.slice(1)}.`;
}

/** "Jane Example → Example Test CA (self-signed)" */
export function chainLine(s: SignatureCheck): string | undefined {
  if (s.chain.length === 0) return undefined;
  const certs = s.chain.map((i) => s.certificates[i]!);
  const top = certs[certs.length - 1]!;
  const end = top.selfSigned ? ' (self-signed)' : ' (its issuer is not included in the file)';
  return `Certificate chain: ${certs.map((c) => c.name).join(' → ')}${end}.`;
}

export function linkLine(c: CertSummary, certs: CertSummary[]): string {
  if (c.selfSigned) {
    return c.link === 'intact'
      ? 'Self-signed: its own signature is intact.'
      : c.link === 'broken'
        ? "Self-signed, but its own signature doesn't verify."
        : `Self-signed; its signature can't be checked (${c.linkDetail}).`;
  }
  if (c.issuedBy === undefined)
    return 'Issuer not included in the file, so this link can’t be checked.';
  const by = certs[c.issuedBy]!.name;
  if (c.link === 'intact') return `Issued by ${by}: signature intact.`;
  if (c.link === 'broken') return `Names ${by} as issuer, but ${by}'s key doesn't verify it.`;
  return `Issued by ${by}: can't check (${c.linkDetail}).`;
}

export function validityLine(c: CertSummary): string {
  const at =
    c.atSigningTime === 'within'
      ? ' The signing time falls within this period.'
      : c.atSigningTime === 'before'
        ? ' The signing time is before this certificate was valid.'
        : c.atSigningTime === 'after'
          ? ' The signing time is after this certificate expired.'
          : '';
  return `Valid from ${formatDay(c.notBefore)} to ${formatDay(c.notAfter)}.${at}`;
}

export function certLines(c: CertSummary, certs: CertSummary[], isSigner: boolean): string[] {
  return [
    `${c.name}${isSigner ? ' (signer)' : ''}`,
    `Subject: ${c.subject}`,
    `Issuer: ${c.issuer}`,
    `Serial number: ${c.serial}`,
    validityLine(c),
    `Key: ${c.key}${c.keyUsage.length ? `; key usage: ${c.keyUsage.join(', ')}` : ''}.`,
    `SHA-256 fingerprint: ${c.sha256}`,
    linkLine(c, certs),
  ];
}

const STEP_LABEL: Record<string, string> = {
  'byte-range': 'Byte range',
  digest: 'Digest',
  'message-digest': 'Message digest',
  signature: 'Signature value',
  chain: 'Certificate chain',
  timestamp: 'Timestamp',
};
const OUTCOME: Record<string, string> = {
  pass: 'ok',
  fail: 'failed',
  warn: 'note',
  skip: 'not checked',
};

export function stepLine(st: SignatureCheck['steps'][number]): string {
  return `${STEP_LABEL[st.step]} (${OUTCOME[st.outcome]}): ${st.detail}`;
}

/** The text block for one signature, as in the report and the card. */
export function signatureLines(s: SignatureCheck, total: number): string[] {
  const lines = [cardTitle(s, total), s.statusLine];
  const signer = s.signer !== undefined ? s.certificates[s.signer] : undefined;
  if (signer) lines.push(`Signer named in the certificate: ${signer.subject}`);
  if (s.name) lines.push(`Name written by the signing software: ${s.name}`);
  if (s.reason) lines.push(`Reason: ${s.reason}`);
  if (s.location) lines.push(`Location: ${s.location}`);
  if (s.contactInfo) lines.push(`Contact: ${s.contactInfo}`);
  if (s.stringsEncrypted)
    lines.push('Name, reason and location: encrypted; enter the password to show them.');
  const time = signingTimeLine(s);
  if (time) lines.push(time);
  lines.push(...coverageLines(s));
  const mdp = docMdpLine(s);
  if (mdp) lines.push(mdp);
  const ts = timestampLine(s);
  if (ts) lines.push(ts);
  const chain = chainLine(s);
  if (chain) lines.push(chain);
  if (s.subFilter)
    lines.push(
      `Format: ${s.subFilter}${s.digestAlgorithm ? `, ${s.digestAlgorithm}` : ''}${s.signatureAlgorithm ? `, ${s.signatureAlgorithm}` : ''}.`,
    );
  return lines;
}

export function dssLine(dss: NonNullable<SignatureReport['dss']>): string {
  return `Long-term validation data (DSS) in the file: ${count(dss.certs, 'certificate')}, ${count(dss.crls, 'CRL')}, ${count(dss.ocsps, 'OCSP response')}. Revocation was not checked.`;
}

export function reportText(r: SignatureReport, fileName: string, when: Date): string {
  const h = headline(r);
  const out: string[] = [
    'Verify PDF signature: report',
    `File: ${fileName}`,
    `Checked: ${formatTime(when.toISOString())}, in the browser (nothing was uploaded)`,
    `File size: ${count(r.fileBytes, 'byte')}; ${count(r.revisions, 'revision')}`,
    '',
    h.text,
    ...h.details,
    '',
    TRUST_NOTE,
    TRUST_HOW,
  ];
  if (r.dss) out.push('', dssLine(r.dss));
  for (const s of r.signatures) {
    out.push('', ...signatureLines(s, r.signatures.length), '', 'Checks:');
    for (const st of s.steps) out.push(`  ${stepLine(st)}`);
    if (s.certificates.length) {
      out.push('', `Certificates in this signature (${s.certificates.length}):`);
      s.certificates.forEach((c, i) => {
        const [first, ...rest] = certLines(c, s.certificates, i === s.signer);
        out.push(`  ${i + 1}. ${first}`, ...rest.map((l) => `     ${l}`));
      });
    }
  }
  return `${out.join('\n')}\n`;
}
