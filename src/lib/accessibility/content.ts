/**
 * Page content facts read with pdf.js: the text in and out of marked content, text that doesn't
 * map to real characters, images, and the glyph and shape colours the contrast estimate uses.
 */
import type { PDFDocumentProxy } from 'pdfjs-dist';
import type { ProgressFn } from '../pdf/errors.ts';
import type { PdfJsLib } from '../pdf/pdfjs.ts';
import { fontLookup, walkOperatorList } from '../pdf/redaction.ts';
import { type PageContrast, pageContrast } from './contrast.ts';

export interface PageContentFacts {
  page: number;
  /** Non-space characters in the text layer. */
  chars: number;
  imageCount: number;
  /** Characters outside any marked content that has an MCID or is an Artifact. */
  untaggedChars: number;
  untaggedSample: string;
  /** Artifact sequences opened inside tagged content, and tagged sequences inside artifacts. */
  artifactInTagged: number;
  taggedInArtifact: number;
  /** U+FFFD replacement characters and private-use characters in the extracted text. */
  replacementChars: number;
  privateUseChars: number;
  /** Text of each marked-content sequence by MCID. */
  mcText: Record<number, string>;
  contrast: PageContrast;
}

type TextItem =
  | { str: string }
  | {
      type: 'beginMarkedContent' | 'beginMarkedContentProps';
      tag?: string | null;
      id?: string | null;
    }
  | { type: 'endMarkedContent' };

interface Frame {
  mcid: number | null;
  artifact: boolean;
}

/** Pure: reads a getTextContent({ includeMarkedContent: true }) item list. */
export function readTextItems(
  items: readonly TextItem[],
): Omit<PageContentFacts, 'page' | 'imageCount' | 'contrast'> {
  const stack: Frame[] = [];
  const mcText: Record<number, string> = {};
  let chars = 0;
  let untaggedChars = 0;
  let untagged = '';
  let artifactInTagged = 0;
  let taggedInArtifact = 0;
  let replacementChars = 0;
  let privateUseChars = 0;
  for (const it of items) {
    if ('type' in it) {
      if (it.type === 'endMarkedContent') {
        stack.pop();
        continue;
      }
      const mc = 'id' in it && it.id ? /_mc(\d+)$/.exec(it.id) : null;
      const frame: Frame = { mcid: mc ? Number(mc[1]) : null, artifact: it.tag === 'Artifact' };
      const inTagged = stack.some((f) => f.mcid !== null);
      const inArtifact = stack.some((f) => f.artifact);
      if (frame.artifact && inTagged) artifactInTagged++;
      if (frame.mcid !== null && inArtifact) taggedInArtifact++;
      stack.push(frame);
      continue;
    }
    const s = it.str;
    const n = s.replace(/\s/g, '').length;
    if (n === 0) {
      const top = [...stack].reverse().find((f) => f.mcid !== null);
      if (top?.mcid != null && s !== '') mcText[top.mcid] = `${mcText[top.mcid] ?? ''} `;
      continue;
    }
    chars += n;
    replacementChars += (s.match(/�/g) ?? []).length;
    privateUseChars += (s.match(/[-]/g) ?? []).length;
    const tagged = stack.some((f) => f.mcid !== null || f.artifact);
    if (!tagged) {
      untaggedChars += n;
      if (untagged.length < 80) untagged += `${s} `;
    }
    const top = [...stack].reverse().find((f) => f.mcid !== null);
    if (top?.mcid != null && !stack.some((f) => f.artifact)) {
      mcText[top.mcid] = (mcText[top.mcid] ?? '') + s;
    }
  }
  return {
    chars,
    untaggedChars,
    untaggedSample: untagged.replace(/\s+/g, ' ').trim().slice(0, 80),
    artifactInTagged,
    taggedInArtifact,
    replacementChars,
    privateUseChars,
    mcText,
  };
}

export async function readContent(
  doc: PDFDocumentProxy,
  lib: PdfJsLib,
  onProgress?: ProgressFn,
): Promise<PageContentFacts[]> {
  const out: PageContentFacts[] = [];
  for (let i = 1; i <= doc.numPages; i++) {
    onProgress?.(i - 1, doc.numPages, `Checking page ${i}`);
    const page = await doc.getPage(i);
    const viewport = page.getViewport({ scale: 1 });
    const content = await page.getTextContent({ includeMarkedContent: true });
    const facts = readTextItems(content.items as TextItem[]);
    const list = await page.getOperatorList({ annotationMode: lib.AnnotationMode.DISABLE });
    const walk = walkOperatorList(list, lib.OPS, viewport.transform, fontLookup(page));
    out.push({
      page: i,
      ...facts,
      imageCount: walk.imageCount,
      contrast: pageContrast(i, walk.glyphs, walk.covers),
    });
    page.cleanup();
  }
  return out;
}
