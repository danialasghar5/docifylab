import { EncryptedPDFError, PDFDocument } from 'pdf-lib';
import { PdfEngineError } from './errors.ts';

/** Loads a PDF with pdf-lib, translating failures into PdfEngineError with user-facing copy. */
export async function loadPdf(bytes: Uint8Array, label = 'This file'): Promise<PDFDocument> {
  if (bytes.byteLength === 0) throw new PdfEngineError('EMPTY_INPUT', `${label} is empty.`);
  try {
    // updateMetadata: false keeps the source's Producer/ModDate unless we change them on purpose.
    return await PDFDocument.load(bytes, { updateMetadata: false });
  } catch (err) {
    if (err instanceof EncryptedPDFError) {
      throw new PdfEngineError(
        'ENCRYPTED',
        `${label} is password-protected. Unlock it with its password first, then try again.`,
      );
    }
    throw new PdfEngineError(
      'INVALID_PDF',
      `${label} could not be read as a PDF. It may be damaged or not a PDF.`,
    );
  }
}

/** Saves with object streams (smaller output); pdf-lib default. */
export function savePdf(doc: PDFDocument): Promise<Uint8Array> {
  return doc.save({ useObjectStreams: true });
}

/** Creates a new document containing `pages` (1-based, in order) copied from `src`. */
export async function copyPagesToNew(src: PDFDocument, pages: number[]): Promise<PDFDocument> {
  const out = await PDFDocument.create({ updateMetadata: false });
  const copied = await out.copyPages(
    src,
    pages.map((p) => p - 1),
  );
  for (const page of copied) out.addPage(page);
  carryOverInfo(src, out);
  return out;
}

/** Copies the human-readable Info fields so derived files keep their title and author. */
export function carryOverInfo(src: PDFDocument, out: PDFDocument): void {
  const title = src.getTitle();
  if (title) out.setTitle(title);
  const author = src.getAuthor();
  if (author) out.setAuthor(author);
  const subject = src.getSubject();
  if (subject) out.setSubject(subject);
  out.setProducer('DocifyLab (pdf-lib)');
}
