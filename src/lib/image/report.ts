/**
 * Plain-language findings for Redact image: what the original file carried, and what the
 * self-check found in the saved copy. Findings only, never verdicts such as "safe". Pure.
 */
import type { MetadataSummary } from './exif';
import { CHECK_RULES, type RegionCheck } from './redact';

const n = (v: number) => v.toLocaleString('en');
const plural = (v: number, one: string, many = `${one}s`) => `${n(v)} ${v === 1 ? one : many}`;
const list = (items: string[]) =>
  items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;

/** One line per kind of metadata in the original. Empty when there is none worth removing. */
export function originalFindings(s: MetadataSummary): string[] {
  const out: string[] = [];
  const e = s.exif;
  if (e) {
    const camera =
      e.model && e.make && !e.model.startsWith(e.make)
        ? `${e.make} ${e.model}`
        : (e.model ?? e.make);
    if (camera) out.push(`Camera or device: ${camera}`);
    if (e.date) out.push(`Date: ${e.date}`);
    if (e.software) out.push(`Software: ${e.software}`);
    if (e.gps === 'location') out.push('GPS location present (removed)');
    else if (e.gps === 'fields') out.push('GPS fields present, without coordinates (removed)');
    if (e.people.length) out.push(`Names or identifiers: ${list(e.people)} (removed)`);
    if (e.description) out.push('Image description or user comment (removed)');
    if (e.thumbnail)
      out.push(
        'Embedded thumbnail, a small copy of the picture that editors don’t always update (removed)',
      );
    if (e.orientation && e.orientation !== 1)
      out.push(`Orientation tag ${e.orientation} (the copy is saved upright instead)`);
    if (out.length === 0) out.push('EXIF block (removed)');
    else out.push('All EXIF fields above (removed)');
  }
  if (s.xmp) out.push('XMP metadata (removed)');
  if (s.iptc) out.push('IPTC or Photoshop data (removed)');
  if (s.comment) out.push('Comment (removed)');
  if (s.textKeys.length)
    out.push(
      `Text entries: ${list(s.textKeys.slice(0, 6))}${s.textKeys.length > 6 ? ' and more' : ''} (removed)`,
    );
  if (s.modifiedTime) out.push('Last-modified time (removed)');
  if (s.extraImages) out.push('Extra pictures or data after the main image (removed)');
  if (s.iccProfile) out.push('Colour profile (not copied; the copy is converted to standard sRGB)');
  if (s.animated) out.push('Animation (only the still image your browser shows is saved)');
  return out;
}

export interface CheckInput {
  checks: RegionCheck[];
  /** "#000000" */
  colour: string;
  format: 'jpeg' | 'png';
  /** From metadataInOutput(). */
  metadata: string[];
  /** Decoded size of the saved file and the size it should have. */
  saved: { width: number; height: number };
  expected: { width: number; height: number };
}

export interface CheckSummary {
  tone: 'pass' | 'partial' | 'fail';
  headline: string;
  details: string[];
}

const METADATA_OK = 'no EXIF, XMP or text metadata found';

export function checkSummary(c: CheckInput): CheckSummary {
  const details: string[] = [];
  if (c.saved.width !== c.expected.width || c.saved.height !== c.expected.height) {
    return {
      tone: 'fail',
      headline: `Check failed: the saved file is ${c.saved.width} × ${c.saved.height} pixels, not ${c.expected.width} × ${c.expected.height}.`,
      details: [
        'The copy isn’t offered for download. Try again; if it keeps happening, try another browser.',
      ],
    };
  }
  const bad = c.checks.map((r, i) => ({ r, i })).filter(({ r }) => r.status === 'mismatch');
  const thin = c.checks.map((r, i) => ({ r, i })).filter(({ r }) => r.status === 'too-small');
  const failures: string[] = [];
  for (const { r, i } of bad)
    failures.push(
      `region ${i + 1} is not solid ${c.colour} in the saved file (${n(r.mismatched)} of ${plural(r.checked, 'pixel')} differ)`,
    );
  if (c.metadata.length) failures.push(`the saved file still contains ${list(c.metadata)}`);
  if (failures.length) {
    const text = failures.join('; ');
    return {
      tone: 'fail',
      headline: `Check failed: ${text}.`,
      details: [
        'The copy isn’t offered for download. Try again; if it keeps failing, your browser may be changing pixels read from a canvas (some privacy settings add noise to block fingerprinting), so try another browser.',
      ],
    };
  }
  const checked = c.checks.length - thin.length;
  let headline: string;
  if (c.checks.length === 0)
    headline = `Checked: no regions were marked, so nothing was covered; ${METADATA_OK} in the saved file.`;
  else if (thin.length === 0)
    headline = `Checked: ${c.checks.length === 1 ? '1 region is' : `${n(c.checks.length)} regions are`} solid ${c.colour} in the saved file; ${METADATA_OK}.`;
  else
    headline = `Checked: ${n(checked)} of ${plural(c.checks.length, 'region')} ${checked === 1 ? 'is' : 'are'} solid ${c.colour} in the saved file; ${METADATA_OK}.`;
  if (c.format === 'jpeg' && checked > 0) {
    const rule = CHECK_RULES.jpeg;
    const max = Math.max(0, ...c.checks.map((r) => r.maxDiff));
    details.push(
      `JPEG compression blurs sharp edges slightly, so each region was checked ${rule.inset} pixels in from its edges, allowing each colour channel to be up to ${rule.tolerance} of 255 levels off. The largest difference found was ${max}.`,
    );
  }
  if (thin.length)
    details.push(
      `${thin.length === 1 ? 'Region' : 'Regions'} ${list(thin.map(({ i }) => String(i + 1)))} ${thin.length === 1 ? 'is' : 'are'} under ${2 * CHECK_RULES.jpeg.inset + 1} pixels wide or tall, too thin to check in a JPEG after skipping the edges. ${thin.length === 1 ? 'It was' : 'They were'} filled the same way; make ${thin.length === 1 ? 'it' : 'them'} a little bigger if you want ${thin.length === 1 ? 'it' : 'them'} checked.`,
    );
  details.push(
    'The check covers the regions you marked and the file’s metadata. It can’t tell whether something you meant to hide was left unmarked, so look over the saved copy before you share it.',
  );
  return { tone: thin.length ? 'partial' : 'pass', headline, details };
}
