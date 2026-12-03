import { degrees } from 'pdf-lib';
import { PdfEngineError } from './errors.ts';
import { loadPdf, savePdf } from './load.ts';
import type { PageSelection } from './pages.ts';
import { resolvePages } from './ranges.ts';

/** Clockwise degrees. Negative values rotate anticlockwise. */
export type RotationAngle = 0 | 90 | 180 | 270 | -90 | -180 | -270;

export type RotateSpec =
  /** Same rotation for the selected pages (default all). */
  | { angle: RotationAngle; pages?: PageSelection }
  /** Per-page rotation, keyed by 1-based page number. */
  | { perPage: Record<number, RotationAngle> };

export function normaliseAngle(angle: number): number {
  if (!Number.isInteger(angle) || angle % 90 !== 0) {
    throw new PdfEngineError(
      'INVALID_OPTION',
      `Rotation must be a multiple of 90 degrees, not ${angle}.`,
    );
  }
  return ((angle % 360) + 360) % 360;
}

/**
 * Adds the rotation to each page's existing /Rotate (including inherited values), so rotating a
 * page that is already at 90 by another 90 gives 180. Content is not re-rendered.
 */
export async function rotatePdf(bytes: Uint8Array, spec: RotateSpec): Promise<Uint8Array> {
  const doc = await loadPdf(bytes);
  const count = doc.getPageCount();
  const deltas = new Map<number, number>();
  if ('perPage' in spec) {
    const keys = Object.keys(spec.perPage).map(Number);
    resolvePages(keys, count);
    for (const k of keys) deltas.set(k, normaliseAngle(spec.perPage[k] as number));
  } else {
    const angle = normaliseAngle(spec.angle);
    for (const p of resolvePages(spec.pages, count)) deltas.set(p, angle);
  }
  const pages = doc.getPages();
  for (const [p, delta] of deltas) {
    if (delta === 0) continue;
    const page = pages[p - 1];
    if (!page) continue;
    const current = normaliseAngle(page.getRotation().angle);
    page.setRotation(degrees((current + delta) % 360));
  }
  return savePdf(doc);
}
