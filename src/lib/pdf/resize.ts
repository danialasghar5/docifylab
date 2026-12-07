import {
  clip,
  concatTransformationMatrix,
  drawObject,
  endPath,
  PDFArray,
  PDFContentStream,
  PDFDict,
  PDFName,
  PDFNumber,
  type PDFPage,
  type PDFRef,
  popGraphicsState,
  pushGraphicsState,
  rectangle,
} from 'pdf-lib';
import { PdfEngineError, type ProgressFn } from './errors.ts';
import { MM_TO_PT, PAGE_SIZES } from './images-to-pdf.ts';
import { loadPdf, savePdf } from './load.ts';

export type PaperSize = 'a4' | 'letter';
/** fit: whole page visible, scaled to fit. fill: covers the page, edges cropped. */
export type ResizeFit = 'fit' | 'fill';
/** auto keeps each page's own orientation. */
export type ResizeOrientation = 'auto' | 'portrait' | 'landscape';

export interface ResizeOptions {
  size: PaperSize;
  fit?: ResizeFit;
  /** White space kept around resized content, in millimetres. */
  marginMm?: number;
  orientation?: ResizeOrientation;
}

export interface ResizeResult {
  bytes: Uint8Array;
  pageCount: number;
  /** Pages redrawn onto the new size. */
  resized: number;
  /** Pages already the chosen size and orientation, left exactly as they were. */
  unchanged: number;
  /** Annotations (links, comments, form fields) moved and scaled with their page's content. */
  annotationsMoved: number;
}

/** Pages within this many points of the target count as already that size. */
const TOLERANCE_PT = 1;

type Box = { x: number; y: number; width: number; height: number };
type Matrix = [number, number, number, number, number, number];

export interface PagePlan {
  /** Displayed (after /Rotate) target size, in points. */
  width: number;
  height: number;
  /** null when the page already has the target size and is left alone. */
  scale: number | null;
}

/** Target size in displayed orientation for a page that displays as w × h. */
export function targetSize(
  size: PaperSize,
  orientation: ResizeOrientation,
  displayW: number,
  displayH: number,
): [number, number] {
  const [short, long] = PAGE_SIZES[size];
  const landscape = orientation === 'landscape' || (orientation === 'auto' && displayW > displayH);
  return landscape ? [long, short] : [short, long];
}

/** Uniform scale that fits (or, for fill, covers) a w × h box inside an aw × ah area. */
export function scaleFor(fit: ResizeFit, w: number, h: number, aw: number, ah: number): number {
  const sx = aw / w;
  const sy = ah / h;
  return fit === 'fill' ? Math.max(sx, sy) : Math.min(sx, sy);
}

function near(a: number, b: number): boolean {
  return Math.abs(a - b) <= TOLERANCE_PT;
}

function sameBox(a: Box, b: Box): boolean {
  return near(a.x, b.x) && near(a.y, b.y) && near(a.width, b.width) && near(a.height, b.height);
}

/** Maps every x,y pair of a coordinate array through `m`. Rect is re-normalised afterwards. */
function mapPairs(arr: PDFArray, m: Matrix): void {
  for (let i = 0; i + 1 < arr.size(); i += 2) {
    const x = arr.lookup(i);
    const y = arr.lookup(i + 1);
    if (!(x instanceof PDFNumber) || !(y instanceof PDFNumber)) continue;
    const px = x.asNumber();
    const py = y.asNumber();
    arr.set(i, PDFNumber.of(m[0] * px + m[2] * py + m[4]));
    arr.set(i + 1, PDFNumber.of(m[1] * px + m[3] * py + m[5]));
  }
}

/** Moves an annotation's geometry with its page content, so links and fields stay over their text. */
function moveAnnotation(annot: PDFDict, m: Matrix): void {
  for (const key of ['Rect', 'QuadPoints', 'Vertices', 'L', 'CL']) {
    const arr = annot.lookup(PDFName.of(key));
    if (arr instanceof PDFArray) mapPairs(arr, m);
  }
  const ink = annot.lookup(PDFName.of('InkList'));
  if (ink instanceof PDFArray) {
    for (let i = 0; i < ink.size(); i++) {
      const path = ink.lookup(i);
      if (path instanceof PDFArray) mapPairs(path, m);
    }
  }
  const rd = annot.lookup(PDFName.of('RD'));
  if (rd instanceof PDFArray) {
    for (let i = 0; i < rd.size(); i++) {
      const v = rd.lookup(i);
      if (v instanceof PDFNumber) rd.set(i, PDFNumber.of(v.asNumber() * m[0]));
    }
  }
}

/**
 * Puts every page on A4 or US Letter. Each page that is not already that size has its content
 * wrapped in a form XObject and drawn scaled and centred onto the new page, so text and drawings
 * stay vector. The page's /Rotate is kept (the new media box is laid out in unrotated space), and
 * its annotations are moved with the content. Pages already at the target size are untouched.
 */
export async function resizePdf(
  bytes: Uint8Array,
  opts: ResizeOptions,
  onProgress?: ProgressFn,
): Promise<ResizeResult> {
  const size = opts.size;
  if (!(size in PAGE_SIZES)) {
    throw new PdfEngineError('INVALID_OPTION', `Unknown page size "${String(size)}".`);
  }
  const fit = opts.fit ?? 'fit';
  const orientation = opts.orientation ?? 'auto';
  const marginMm = opts.marginMm ?? 0;
  if (!Number.isFinite(marginMm) || marginMm < 0 || marginMm > 50) {
    throw new PdfEngineError('INVALID_OPTION', 'Margin must be between 0 and 50 mm.');
  }
  const margin = marginMm * MM_TO_PT;

  const doc = await loadPdf(bytes);
  const pages = doc.getPages();
  const moved = new Set<PDFDict>();
  let resized = 0;

  for (const [i, page] of pages.entries()) {
    onProgress?.(i, pages.length, `Page ${i + 1} of ${pages.length}`);
    const crop = page.getCropBox();
    const media = page.getMediaBox();
    const rotation = ((page.getRotation().angle % 360) + 360) % 360;
    const quarter = rotation === 90 || rotation === 270;
    const displayW = quarter ? crop.height : crop.width;
    const displayH = quarter ? crop.width : crop.height;
    const [tw, th] = targetSize(size, orientation, displayW, displayH);

    if (near(displayW, tw) && near(displayH, th) && sameBox(crop, media)) continue;

    // Lay out in unrotated space; /Rotate then turns the page as before.
    const mw = quarter ? th : tw;
    const mh = quarter ? tw : th;
    const s = scaleFor(fit, crop.width, crop.height, mw - 2 * margin, mh - 2 * margin);
    const tx = (mw - crop.width * s) / 2;
    const ty = (mh - crop.height * s) / 2;
    // Source user space → new page: shift the crop box to the origin, scale, centre.
    const m: Matrix = [s, 0, 0, s, tx - crop.x * s, ty - crop.y * s];

    await redraw(page, crop, s, tx, ty, fit === 'fill' ? margin : null, mw, mh);

    const annots = page.node.Annots();
    if (annots) {
      for (let a = 0; a < annots.size(); a++) {
        const annot = annots.lookup(a);
        if (annot instanceof PDFDict && !moved.has(annot)) {
          moveAnnotation(annot, m);
          moved.add(annot);
        }
      }
    }
    resized++;
  }
  onProgress?.(pages.length, pages.length, 'Saving');

  return {
    bytes: await savePdf(doc),
    pageCount: pages.length,
    resized,
    unchanged: pages.length - resized,
    annotationsMoved: moved.size,
  };
}

async function redraw(
  page: PDFPage,
  crop: Box,
  s: number,
  tx: number,
  ty: number,
  clipMargin: number | null,
  mw: number,
  mh: number,
): Promise<void> {
  const doc = page.doc;
  const node = page.node;
  const ops = [pushGraphicsState()];
  if (clipMargin !== null) {
    ops.push(
      rectangle(clipMargin, clipMargin, mw - 2 * clipMargin, mh - 2 * clipMargin),
      clip(),
      endPath(),
    );
  }
  const resources = doc.context.obj({});
  if (node.Contents()) {
    const ref = await embedNow(page, crop);
    const name = 'DocifyPage';
    resources.set(PDFName.of('XObject'), doc.context.obj({ [name]: ref }));
    ops.push(concatTransformationMatrix(s, 0, 0, s, tx, ty), drawObject(name));
  }
  ops.push(popGraphicsState());
  const stream = PDFContentStream.of(doc.context.obj({}), ops);
  node.set(PDFName.of('Contents'), doc.context.register(stream));
  node.set(PDFName.of('Resources'), resources);
  node.set(PDFName.of('MediaBox'), doc.context.obj([0, 0, mw, mh]));
  node.set(PDFName.of('CropBox'), doc.context.obj([0, 0, mw, mh]));
  for (const key of ['BleedBox', 'TrimBox', 'ArtBox']) node.delete(PDFName.of(key));
}

/** Wraps the page's current content (clipped to `crop`) in a form XObject and returns its ref. */
async function embedNow(page: PDFPage, crop: Box): Promise<PDFRef> {
  const doc = page.doc;
  try {
    const [embedded] = await doc.embedPages(
      [page],
      [{ left: crop.x, bottom: crop.y, right: crop.x + crop.width, top: crop.y + crop.height }],
    );
    if (!embedded) throw new Error('no page embedded');
    // Embed now: the embedder reads the page's contents lazily, and the caller replaces them.
    await embedded.embed();
    return embedded.ref;
  } catch {
    throw new PdfEngineError(
      'INVALID_PDF',
      `Page ${doc.getPages().indexOf(page) + 1} uses content this tool can't read, so it couldn't be resized.`,
    );
  }
}
