/**
 * Text contrast estimated from the colours in the file, not from a rendering: each glyph's fill
 * colour against the topmost opaque shape painted before it under most of its box, or the white
 * page when there is none. Text over images, gradients, patterns or see-through shapes can't be
 * measured this way and is counted as not measured.
 *
 * WCAG 2.1 SC 1.4.3: contrast ratio (L1 + 0.05) / (L2 + 0.05) of at least 4.5:1, or 3:1 for large
 * text (18 pt, or 14 pt bold). Font weight isn't known here, so text from 14 pt to under 18 pt
 * between 3:1 and 4.5:1 is reported with a note that it passes if it is bold.
 */
import type { Cover, Glyph } from '../pdf/redaction.ts';
import { contrastRatio, overlapRatio } from '../pdf/redaction-geometry.ts';

export const NORMAL_MIN = 4.5;
export const LARGE_MIN = 3;
export const LARGE_PT = 18;
export const LARGE_BOLD_PT = 14;

export interface LowContrast {
  page: number;
  /** Lowest ratio in the run, rounded to 2 decimals. */
  ratio: number;
  required: number;
  /** 14–18 pt text that would pass at 3:1 if it is bold. */
  passesIfBold: boolean;
  size: number;
  text: string;
  fg: string;
  bg: string;
}

export interface PageContrast {
  measured: number;
  unmeasured: number;
  low: LowContrast[];
}

function background(g: Glyph, covers: readonly Cover[]): string | null | undefined {
  let under: Cover | null = null;
  for (const c of covers) {
    if (c.order >= g.order || c.kind === 'stroke') continue;
    const w = c.box.x1 - c.box.x0;
    const h = c.box.y1 - c.box.y0;
    if (c.fillRatio < 0.6 || w < 2 || h < 2) continue;
    if (overlapRatio(g.box, c.box) < 0.5) continue;
    if (!under || c.order > under.order) under = c;
  }
  if (!under) return '#ffffff';
  const opaque = under.alpha >= 0.9 && under.blend === 'source-over';
  if (!opaque || under.kind !== 'box') return undefined;
  return under.colour;
}

/** One entry per text-showing operation (a run), keeping its lowest ratio. */
export function pageContrast(
  page: number,
  glyphs: readonly Glyph[],
  covers: readonly Cover[],
): PageContrast {
  const runs = new Map<
    number,
    {
      min: number;
      fg: string;
      bg: string;
      size: number;
      text: string;
      measured: boolean;
      unmeasured: boolean;
    }
  >();
  for (const g of glyphs) {
    if (g.invisible) continue;
    if (g.str.trim() === '') {
      const prev = runs.get(g.order);
      if (prev) prev.text += ' ';
      continue;
    }
    let run = runs.get(g.order);
    if (!run) {
      run = { min: 21, fg: '', bg: '', size: g.size, text: '', measured: false, unmeasured: false };
      runs.set(g.order, run);
    }
    run.text += g.str;
    run.size = Math.max(run.size, g.size);
    const bg = background(g, covers);
    if (!g.colour || !bg) {
      run.unmeasured = true;
      continue;
    }
    run.measured = true;
    const r = contrastRatio(g.colour, bg);
    if (r < run.min) {
      run.min = r;
      run.fg = g.colour;
      run.bg = bg;
    }
  }
  const out: PageContrast = { measured: 0, unmeasured: 0, low: [] };
  for (const run of runs.values()) {
    if (!run.measured) {
      out.unmeasured++;
      continue;
    }
    out.measured++;
    const size = Math.round(run.size * 10) / 10;
    const large = size >= LARGE_PT;
    const required = large ? LARGE_MIN : NORMAL_MIN;
    const ratio = Math.floor(run.min * 100) / 100;
    if (run.min < required) {
      out.low.push({
        page,
        ratio,
        required,
        passesIfBold: !large && size >= LARGE_BOLD_PT && run.min >= LARGE_MIN,
        size,
        text: run.text.replace(/\s+/g, ' ').trim().slice(0, 60),
        fg: run.fg,
        bg: run.bg,
      });
    }
  }
  return out;
}
