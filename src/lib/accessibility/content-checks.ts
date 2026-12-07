/**
 * Checks on page content: fonts, Unicode mapping, image-only pages, untagged content, artifact
 * nesting and the contrast estimate.
 */
import type { PageContentFacts } from './content.ts';
import type { FontFacts } from './fonts.ts';
import type { StructNode } from './structure.ts';
import type { CheckResult } from './types.ts';

const LIST_MAX = 50;
const plural = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString('en')} ${n === 1 ? one : many}`;
const pageSpan = (pages: number[]) => {
  const shown = pages.slice(0, 12).join(', ');
  return `page${pages.length === 1 ? '' : 's'} ${shown}${pages.length > 12 ? ', …' : ''}`;
};
const ok = (detail: string): CheckResult => ({
  result: 'passed',
  detail,
  pages: [],
  count: 0,
  items: [],
});
const na = (detail: string): CheckResult => ({
  result: 'na',
  detail,
  pages: [],
  count: 0,
  items: [],
});

export function checkContent(
  pages: PageContentFacts[],
  fonts: FontFacts[],
  nodes: StructNode[],
  tagged: boolean,
): Record<string, CheckResult> {
  const out: Record<string, CheckResult> = {};
  const anyText = pages.some((p) => p.chars > 0);

  const notEmbedded = fonts.filter((f) => !f.embedded);
  out['fonts-embedded'] =
    fonts.length === 0
      ? na('No fonts are used.')
      : notEmbedded.length === 0
        ? ok(
            fonts.length === 1
              ? 'The one font is embedded.'
              : `All ${fonts.length} fonts are embedded.`,
          )
        : {
            result: 'failed',
            detail: `${notEmbedded.length} of ${plural(fonts.length, 'font')} ${notEmbedded.length === 1 ? 'is' : 'are'} not embedded, so the text may show in a substitute font and character mapping can’t be checked against the font.`,
            pages: [...new Set(notEmbedded.flatMap((f) => f.pages))].sort((a, b) => a - b),
            count: notEmbedded.length,
            items: notEmbedded
              .slice(0, LIST_MAX)
              .map((f) => `${f.name} (${f.subtype}), ${pageSpan(f.pages)}`),
          };

  const unmapped = fonts.filter((f) => !f.mapsToUnicode);
  const fffd = pages.filter((p) => p.replacementChars > 0);
  const pua = pages.filter((p) => p.privateUseChars > 0);
  if (!anyText && fonts.length === 0) out.unicode = na('No text in the document.');
  else if (unmapped.length > 0 || fffd.length > 0) {
    const items = [
      ...unmapped.map(
        (f) =>
          `${f.name} (${f.subtype}) has no ToUnicode map and no standard encoding, ${pageSpan(f.pages)}`,
      ),
      ...fffd.map(
        (p) => `Page ${p.page}: ${plural(p.replacementChars, 'character')} came out as � (unknown)`,
      ),
    ];
    out.unicode = {
      result: 'failed',
      detail: `Some text can’t be turned into real characters, so it reads as nonsense or silence in a screen reader and can’t be searched.`,
      pages: [...new Set([...unmapped.flatMap((f) => f.pages), ...fffd.map((p) => p.page)])].sort(
        (a, b) => a - b,
      ),
      count: unmapped.length + fffd.reduce((n, p) => n + p.replacementChars, 0),
      items: items.slice(0, LIST_MAX),
    };
  } else if (pua.length > 0) {
    out.unicode = {
      result: 'review',
      detail: `${plural(
        pua.reduce((n, p) => n + p.privateUseChars, 0),
        'character',
      )} map to private-use code points, which screen readers can’t name. Often these are symbol-font bullets or icons; check they are decorative or have alternate text.`,
      pages: pua.map((p) => p.page),
      count: pua.reduce((n, p) => n + p.privateUseChars, 0),
      items: pua
        .slice(0, LIST_MAX)
        .map((p) => `Page ${p.page}: ${plural(p.privateUseChars, 'private-use character')}`),
    };
  } else out.unicode = ok('All text maps to Unicode characters.');

  // Image-only pages, unless a described Figure stands for the page.
  const described = new Set(
    nodes
      .filter(
        (n) =>
          n.role === 'Figure' && (n.alt ?? n.actualText ?? '').trim() !== '' && n.page !== null,
      )
      .map((n) => n.page),
  );
  const imageOnly = pages.filter(
    (p) => p.chars === 0 && p.imageCount > 0 && !described.has(p.page),
  );
  out.scanned =
    imageOnly.length === 0
      ? pages.some((p) => p.imageCount > 0) || anyText
        ? ok('Every page has a text layer, or its images are described.')
        : na('No text or images on the pages.')
      : {
          result: 'failed',
          detail: `${imageOnly.length === pages.length ? (pages.length === 1 ? 'The page is' : `All ${pages.length} pages are`) : `${plural(imageOnly.length, 'page is', 'pages are')}`} only images, with no text layer: a scan or a page saved as a picture. A screen reader finds nothing to read. These pages need OCR first, then tags.`,
          pages: imageOnly.map((p) => p.page),
          count: imageOnly.length,
          items: imageOnly
            .slice(0, LIST_MAX)
            .map((p) => `Page ${p.page}: ${plural(p.imageCount, 'image')}, no text`),
        };

  const untagged = pages.filter((p) => p.untaggedChars > 0);
  out['untagged-content'] = !tagged
    ? na('The document has no tags, so all of its content is untagged (see “The PDF is tagged”).')
    : !anyText
      ? na('No text in the document.')
      : untagged.length === 0
        ? ok('All text is either in a tag or marked as an artifact.')
        : {
            result: 'failed',
            detail: `${plural(
              untagged.reduce((n, p) => n + p.untaggedChars, 0),
              'character',
            )} of text on ${plural(untagged.length, 'page')} ${untagged.length === 1 ? 'is' : 'are'} neither tagged nor marked as an artifact, so a screen reader may skip it or read it out of place.`,
            pages: untagged.map((p) => p.page),
            count: untagged.length,
            items: untagged
              .slice(0, LIST_MAX)
              .map(
                (p) =>
                  `Page ${p.page}: ${plural(p.untaggedChars, 'character')}, starting “${p.untaggedSample}”`,
              ),
          };

  const nested = pages.filter((p) => p.artifactInTagged + p.taggedInArtifact > 0);
  out['artifact-nesting'] = !tagged
    ? na('The document has no tags.')
    : nested.length === 0
      ? ok('No artifacts inside tagged content, and no tagged content inside artifacts.')
      : {
          result: 'failed',
          detail: `Artifacts and tagged content are nested inside each other on ${plural(nested.length, 'page')}.`,
          pages: nested.map((p) => p.page),
          count: nested.reduce((n, p) => n + p.artifactInTagged + p.taggedInArtifact, 0),
          items: nested
            .slice(0, LIST_MAX)
            .map((p) =>
              [
                p.artifactInTagged > 0
                  ? `${plural(p.artifactInTagged, 'artifact')} inside tagged content`
                  : '',
                p.taggedInArtifact > 0
                  ? `${plural(p.taggedInArtifact, 'tagged sequence')} inside an artifact`
                  : '',
              ]
                .filter(Boolean)
                .join('; ')
                .replace(/^/, `Page ${p.page}: `),
            ),
        };

  const low = pages.flatMap((p) => p.contrast.low);
  const measured = pages.reduce((n, p) => n + p.contrast.measured, 0);
  const unmeasured = pages.reduce((n, p) => n + p.contrast.unmeasured, 0);
  const notMeasured =
    unmeasured > 0
      ? ` ${plural(unmeasured, 'text run')} over images, gradients or see-through shapes, or in a pattern colour, couldn’t be measured.`
      : '';
  if (measured + unmeasured === 0) out.contrast = na('No visible text.');
  else if (low.length > 0) {
    low.sort((a, b) => a.ratio - b.ratio);
    out.contrast = {
      result: 'review',
      detail: `Possible low contrast in ${plural(low.length, 'text run')} on ${plural(new Set(low.map((l) => l.page)).size, 'page')}, estimated from the colours in the file.${notMeasured} Check on screen.`,
      pages: [...new Set(low.map((l) => l.page))].sort((a, b) => a - b),
      count: low.length,
      items: low
        .slice(0, LIST_MAX)
        .map(
          (l) =>
            `Page ${l.page}: ${l.ratio.toFixed(2)}:1, needs ${l.required}:1 (${l.fg} on ${l.bg}, ${l.size} pt) “${l.text}”${l.passesIfBold ? ' (passes at 3:1 if bold)' : ''}`,
        ),
    };
  } else if (unmeasured > 0) {
    out.contrast = {
      result: 'review',
      detail: `${plural(measured, 'text run')} measured, none below the WCAG thresholds.${notMeasured} Check those on screen.`,
      pages: [],
      count: unmeasured,
      items: [],
    };
  } else {
    out.contrast = ok(
      `${plural(measured, 'text run')} measured; all meet 4.5:1 (3:1 for large text), estimated from the colours in the file.`,
    );
  }
  return out;
}
