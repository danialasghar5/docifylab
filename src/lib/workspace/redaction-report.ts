/**
 * Wording for the redaction check: the verdict, each finding's label and reason, and the
 * plain-text report. Pure, so it is unit-tested. The wording states what was found and what the
 * check can't see; it never calls a document safe, clean or compliant.
 */
import type { PageRedaction, RedactionFinding, RedactionReport } from '../pdf';
import { colourName } from '../pdf/redaction-geometry';

const count = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString('en')} ${n === 1 ? one : many}`;

/** The limit shown with every result. */
export const LIMIT_NOTE =
  "This checks the PDF's text layer only. Text that was already flattened into an image, and boxes drawn as part of an image, can't be assessed here. Open the file and look at it as well.";

export interface Verdict {
  /** none: no text to check; found: recoverable text or unapplied marks; clear: nothing found. */
  tone: 'none' | 'found' | 'clear';
  headline: string;
  /** Extra sentences shown under the headline. */
  details: string[];
}

export function verdict(r: RedactionReport): Verdict {
  if (r.noTextLayer) {
    return {
      tone: 'none',
      headline: `No text layer to check: ${r.pageCount === 1 ? 'the page is an image' : `all ${count(r.pageCount, 'page')} are images`}.`,
      details: [
        'The check looks for text hidden under boxes, and this PDF has no text at all, only pictures of pages (a scan, or pages flattened to images). It can’t tell whether anything under a box in a picture was removed.',
      ],
    };
  }
  const details: string[] = [];
  let headline: string;
  const bgPages = r.pages
    .filter((p) => p.findings.some((f) => f.reason === 'background-colour'))
    .map((p) => p.page);
  const background = `text drawn in the background colour (invisible) found in ${count(r.backgroundText, 'place')} on ${count(bgPages.length, 'page')} (${pageList(bgPages)}). It doesn't show on screen but can be copied or searched.`;
  const nothingUnder =
    r.boxes === 1
      ? 'No recoverable text found under the 1 box we detected.'
      : `No recoverable text found under the ${count(r.boxes, 'box', 'boxes')} we detected.`;
  if (r.recoverable > 0) {
    headline = `Recoverable text found under ${r.recoverable.toLocaleString('en')} of ${count(r.boxes, 'box', 'boxes')} on ${count(r.pagesWithFindings.length, 'page')}.`;
    if (r.backgroundText > 0) details.push(`Also ${background}`);
  } else if (r.backgroundText > 0) {
    headline = `Text drawn in the background colour found in ${count(r.backgroundText, 'place')} on ${count(bgPages.length, 'page')}.`;
    details.push(
      `It is painted the same colour as the page behind it, so it doesn't show on screen, but it can be copied or searched. ${r.boxes > 0 ? nothingUnder : 'No redaction boxes detected.'}`,
    );
  } else if (r.boxes > 0) {
    headline = nothingUnder;
  } else {
    headline = 'No redaction boxes detected, and no text found hidden under anything on the pages.';
  }
  const emptyMarks = r.pages
    .flatMap((p) => p.findings)
    .filter((f) => f.reason === 'redact-unapplied' && f.text === '').length;
  if (emptyMarks > 0) {
    details.push(
      `${count(emptyMarks, 'area is', 'areas are')} marked for redaction but the redaction was never applied. There is no text under ${emptyMarks === 1 ? 'it' : 'them'} in the text layer, but anything else there (images, drawings) is still in the file.`,
    );
  }
  if (r.pagesWithoutText.length > 0) {
    details.push(
      `${count(r.pagesWithoutText.length, 'page has', 'pages have')} no text layer (${pageList(r.pagesWithoutText)}), so nothing on ${r.pagesWithoutText.length === 1 ? 'it' : 'them'} could be checked.`,
    );
  }
  const invisible = r.pages.filter((p) => p.invisibleChars > 0);
  if (invisible.length > 0) {
    details.push(
      `Invisible text is present on ${count(invisible.length, 'page')} (${pageList(invisible.map((p) => p.page))}). It doesn't show on screen but can be copied or searched. On a scanned page this is usually the OCR layer.`,
    );
  }
  const off = r.pages.filter((p) => p.offPageChars > 0);
  if (off.length > 0) {
    details.push(
      `Text placed outside the visible page area is on ${count(off.length, 'page')} (${pageList(off.map((p) => p.page))}). It can still be copied.`,
    );
  }
  return {
    tone:
      r.recoverable > 0 || r.unappliedRedactions > 0 || r.backgroundText > 0 ? 'found' : 'clear',
    headline,
    details,
  };
}

function pageList(pages: number[]): string {
  const shown = pages.slice(0, 12).join(', ');
  return `page${pages.length === 1 ? '' : 's'} ${shown}${pages.length > 12 ? ', …' : ''}`;
}

/** "Black box", "Black lines", "Image", "Redaction mark, not applied", "Square annotation". */
export function findingLabel(f: RedactionFinding): string {
  switch (f.reason) {
    case 'under-box':
    case 'same-colour': {
      const name = colourName(f.colour);
      return `${name.charAt(0).toUpperCase()}${name.slice(1)} box${f.colour ? ` (${f.colour})` : ''}`;
    }
    case 'under-stroke': {
      const name = colourName(f.colour);
      return `${name.charAt(0).toUpperCase()}${name.slice(1)} lines${f.colour ? ` (${f.colour})` : ''}`;
    }
    case 'background-colour':
      return `Text in the background colour${f.colour ? ` (${f.colour})` : ''}`;
    case 'under-image':
      return 'Image';
    case 'redact-unapplied':
      return 'Redaction mark, not applied';
    case 'under-annotation':
      return `${f.annotation ?? 'Drawing'} annotation`;
  }
}

/** Why the text counts as recoverable, in one or two plain sentences. */
export function findingReason(f: RedactionFinding): string {
  const invisible = f.invisibleText
    ? ' Some of it is invisible text (often an OCR layer), which copies just the same.'
    : '';
  switch (f.reason) {
    case 'under-box':
      return `The box is drawn on top of the text, but the text itself was not removed. Selecting, copying or searching the page reveals it.${invisible}`;
    case 'under-stroke':
      return `Thick lines are drawn on top of the text, but the text itself was not removed. Selecting, copying or searching the page reveals it.${invisible}`;
    case 'background-colour':
      return 'The text is drawn in the background colour (invisible): it is painted the same colour as the page behind it, so it disappears on screen but is still in the file and can be selected, copied or searched.';
    case 'under-image':
      return `An image is drawn on top of the text, but the text itself was not removed. Selecting, copying or searching the page reveals it.${invisible}`;
    case 'same-colour':
      return 'The text is painted the same colour as the box behind it, so it disappears on screen but is still in the file. This is what a black highlight does.';
    case 'redact-unapplied':
      return f.text === ''
        ? 'This area is marked for redaction, but the redaction was never applied. No text sits under it, but the mark shows that something here was meant to be removed.'
        : `This area is marked for redaction, but the redaction was never applied, so the text under it is still in the file.${invisible}`;
    case 'under-annotation':
      return `A drawn annotation sits on top of the text. Annotations are a separate layer that can be moved or deleted, and the text underneath is untouched.${invisible}`;
  }
}

/** Where on the page, in words and points from the top-left corner. */
export function position(
  f: RedactionFinding,
  page: Pick<PageRedaction, 'width' | 'height'>,
): string {
  const cx = (f.rect.x + f.rect.width / 2) / (page.width || 1);
  const cy = (f.rect.y + f.rect.height / 2) / (page.height || 1);
  const v = cy < 1 / 3 ? 'top' : cy < 2 / 3 ? 'middle' : 'bottom';
  const h = cx < 1 / 3 ? 'left' : cx < 2 / 3 ? 'centre' : 'right';
  const words = v === 'middle' && h === 'centre' ? 'centre' : `${v} ${h}`;
  const r = (n: number) => Math.round(n).toLocaleString('en');
  return `${words}, ${r(f.rect.x)} × ${r(f.rect.y)} pt from the top-left, ${r(f.rect.width)} × ${r(f.rect.height)} pt`;
}

function stamp(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())} (UTC${sign}${p(Math.floor(Math.abs(off) / 60))}:${p(Math.abs(off) % 60)})`;
}

/** The downloadable audit-trail report. */
export function reportText(r: RedactionReport, fileName: string, when: Date): string {
  const v = verdict(r);
  const lines: string[] = [
    'Redaction check report',
    '======================',
    '',
    `File:    ${fileName}`,
    `Checked: ${stamp(when)}`,
    'Tool:    DocifyLab Check PDF redaction (runs in the browser; the file was not uploaded)',
    '',
    `Pages:                               ${r.pageCount}`,
    `Boxes and marks detected:            ${r.boxes}`,
    `With recoverable text under them:    ${r.recoverable}`,
    `Redaction marks never applied:       ${r.unappliedRedactions}`,
    `Text in the background colour:       ${r.backgroundText}`,
    `Pages with recoverable text:         ${r.pagesWithFindings.length > 0 ? r.pagesWithFindings.join(', ') : 'none'}`,
    `Pages without a text layer:          ${r.pagesWithoutText.length > 0 ? r.pagesWithoutText.join(', ') : 'none'}`,
    '',
    `Result: ${v.headline}`,
    ...v.details.map((d) => `        ${d}`),
    '',
    `Limit: ${LIMIT_NOTE}`,
    '',
    'Findings',
    '--------',
  ];
  const all = r.pages.flatMap((p) => p.findings.map((f) => ({ f, p })));
  if (all.length === 0) lines.push('None.');
  all.forEach(({ f, p }, i) => {
    lines.push(`${i + 1}. Page ${f.page}: ${findingLabel(f)}, ${position(f, p)}`);
    lines.push(`   Reason: ${findingReason(f)}`);
    if (f.text !== '') {
      lines.push('   Recovered text:');
      for (const t of f.text.split('\n')) lines.push(`     ${t}`);
    }
    lines.push('');
  });
  const notes = r.pages.filter((p) => p.invisibleChars > 0 || p.offPageChars > 0);
  if (notes.length > 0) {
    lines.push('', 'Other hidden text on the pages', '------------------------------');
    for (const p of notes) {
      if (p.invisibleChars > 0)
        lines.push(
          `Page ${p.page}: ${count(p.invisibleChars, 'character')} of invisible text, starting “${p.invisibleSample}”`,
        );
      if (p.offPageChars > 0)
        lines.push(
          `Page ${p.page}: ${count(p.offPageChars, 'character')} outside the visible page, starting “${p.offPageSample}”`,
        );
    }
  }
  lines.push('', 'Other places information can remain', '-----------------------------------');
  if (r.other.length === 0)
    lines.push(
      'None found (document properties, XMP metadata, attachments, bookmarks, comments, form fields, hidden layers).',
    );
  for (const o of r.other) lines.push(`${o.label}: ${o.detail}`);
  return `${lines.join('\n').replace(/\n{3,}/g, '\n\n')}\n`;
}
