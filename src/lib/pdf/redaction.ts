/**
 * Redaction check: finds text that is still in a PDF's text layer even though something is drawn
 * over it (a box, an image, an annotation), or painted in the same colour as the box behind it.
 *
 * How: walk each page's pdf.js operator list, tracking the graphics state (CTM, clip, fill colour,
 * alpha, blend mode) and the text state (text matrix, font size, spacing), so every glyph gets a
 * box in page space and a paint order, and every filled path or image gets a box too. A glyph
 * counts as covered when something opaque drawn *after* it hides at least half its box. Paint
 * order is what tells a redaction box (drawn over text) from a shaded table header (drawn under
 * it). Annotations come from getAnnotations(): an unapplied /Redact, or a Square or Ink mark
 * sitting over text.
 *
 * It reads the text layer only. Text inside images, and boxes that are part of an image, are
 * beyond it; the UI says so with every result.
 */
import type { PDFDocumentProxy, PDFPageProxy } from 'pdfjs-dist';
import type { ProgressFn } from './errors.ts';
import { closePdfJs, getPdfJs, openPdfJs, type PdfJsLib } from './pdfjs.ts';
import {
  applyPoint,
  area,
  type Box,
  colourDistance,
  filledShapes,
  IDENTITY,
  intersect,
  luminance,
  type Matrix,
  multiply,
  overlapRatio,
  toHex,
  transformBox,
} from './redaction-geometry.ts';

/** Share of a glyph's box that must be hidden for it to count as covered. */
export const COVER_THRESHOLD = 0.5;

export interface Glyph {
  str: string;
  box: Box;
  /** Paint order (operator index). */
  order: number;
  /** Em size in page space, for spacing when joining glyphs. */
  size: number;
  /** Start and end along the reading direction, and the baseline across it (page space). */
  u0: number;
  u1: number;
  v: number;
  /** '#rrggbb' that the glyph is painted in; null when a pattern or unknown. */
  colour: string | null;
  /** Render mode 3 or 7, or fully transparent: present in the file but never shown. */
  invisible: boolean;
}

export interface Cover {
  kind: 'box' | 'image';
  box: Box;
  order: number;
  colour: string | null;
  /** Polygon area ÷ bounding-box area. */
  fillRatio: number;
}

export type FindingReason =
  /** Text sits under an opaque box drawn after it. */
  | 'under-box'
  /** Text sits under an image drawn after it. */
  | 'under-image'
  /** Text is painted on a box of the same colour. */
  | 'same-colour'
  /** A /Redact annotation marks the area, but the redaction was never applied. */
  | 'redact-unapplied'
  /** A drawn annotation (Square, Ink…) sits over the text. */
  | 'under-annotation';

export interface RedactionFinding {
  page: number;
  reason: FindingReason;
  /** Box or mark position in top-down page space, points. */
  rect: { x: number; y: number; width: number; height: number };
  /** '#rrggbb' of the box or mark; null when unknown (images, patterns). */
  colour: string | null;
  /** Annotation subtype for annotation findings, e.g. "Square". */
  annotation?: string;
  /** The text still in the file under it ('' when none). */
  text: string;
  /** Some of the recovered characters are also invisible (render mode 3). */
  invisibleText: boolean;
}

export interface PageRedaction {
  page: number;
  width: number;
  height: number;
  /** Non-space glyphs in the text layer. */
  charCount: number;
  /** Images painted on the page. */
  imageCount: number;
  /** No text layer, at least one image: probably a scan or a page flattened to an image. */
  imageOnly: boolean;
  /** Boxes and marks looked at on this page (redaction-style boxes plus anything with a finding). */
  boxes: number;
  findings: RedactionFinding[];
  /** Invisible characters not under any box (often an OCR layer on a scan). */
  invisibleChars: number;
  invisibleSample: string;
  /** Characters placed outside the visible page area. */
  offPageChars: number;
  offPageSample: string;
}

export interface OtherPlace {
  label: string;
  detail: string;
}

export interface RedactionReport {
  pageCount: number;
  pages: PageRedaction[];
  /** Totals across pages. */
  boxes: number;
  /** Boxes and marks with recoverable text under them. */
  recoverable: number;
  /** /Redact annotations that were never applied (with or without text under them). */
  unappliedRedactions: number;
  /** Pages with at least one finding that has text. */
  pagesWithFindings: number[];
  /** Pages with no text layer. */
  pagesWithoutText: number[];
  /** Every page lacks a text layer. */
  noTextLayer: boolean;
  /** Metadata, attachments, bookmarks and similar: other places information can remain. */
  other: OtherPlace[];
}

// ---- operator-list walk ----

interface FontInfo {
  matrix: number[];
  vertical: boolean;
}

interface State {
  ctm: Matrix;
  clip: Box | null;
  fill: string | null;
  stroke: string | null;
  fillAlpha: number;
  strokeAlpha: number;
  /** Blend mode other than normal, or a soft mask: what is drawn doesn't simply hide what's below. */
  blended: boolean;
  font: FontInfo;
  fontSize: number;
  fontDirection: number;
  charSpacing: number;
  wordSpacing: number;
  hScale: number;
  leading: number;
  rise: number;
  mode: number;
  textMatrix: Matrix;
  x: number;
  y: number;
  lineX: number;
  lineY: number;
}

const DEFAULT_FONT: FontInfo = { matrix: [0.001, 0, 0, 0.001, 0, 0], vertical: false };

function initialState(): State {
  return {
    ctm: IDENTITY,
    clip: null,
    fill: '#000000',
    stroke: '#000000',
    fillAlpha: 1,
    strokeAlpha: 1,
    blended: false,
    font: DEFAULT_FONT,
    fontSize: 0,
    fontDirection: 1,
    charSpacing: 0,
    wordSpacing: 0,
    hScale: 1,
    leading: 0,
    rise: 0,
    mode: 0,
    textMatrix: IDENTITY,
    x: 0,
    y: 0,
    lineX: 0,
    lineY: 0,
  };
}

type Ops = PdfJsLib['OPS'];
type GlyphArg =
  | number
  | { unicode?: string; width?: number; isSpace?: boolean; vmetric?: number[] }
  | null;

export interface WalkResult {
  glyphs: Glyph[];
  covers: Cover[];
  imageCount: number;
}

/**
 * Walks an operator list (pdf.js "oplist" intent, so not optimised) and returns glyph and
 * cover boxes in the space `base` maps user space to (the viewport for real pages).
 */
export function walkOperatorList(
  list: { fnArray: number[]; argsArray: unknown[] },
  OPS: Ops,
  base: readonly number[],
  fontOf: (id: string) => FontInfo | undefined,
): WalkResult {
  const glyphs: Glyph[] = [];
  const covers: Cover[] = [];
  let imageCount = 0;
  let s = initialState();
  const stack: State[] = [];
  let pendingClip = false;
  const opaque = () => s.fillAlpha >= 0.9 && !s.blended;
  const toPage = (m: readonly number[]) => multiply(base, m);
  const clipTo = (b: Box): Box | null => (s.clip ? intersect(s.clip, b) : b);

  const addCover = (
    kind: Cover['kind'],
    b: Box | null,
    order: number,
    colour: string | null,
    fillRatio = 1,
  ) => {
    if (!b || !opaque()) return;
    const clipped = clipTo(b);
    if (clipped) covers.push({ kind, box: clipped, order, colour, fillRatio });
  };

  const unitSquare = (order: number, kind: Cover['kind'], colour: string | null) =>
    addCover(kind, transformBox(toPage(s.ctm), { x0: 0, y0: 0, x1: 1, y1: 1 }), order, colour);

  const showText = (order: number, items: GlyphArg[]) => {
    const { font, fontSize } = s;
    if (fontSize === 0) return;
    const vertical = font.vertical;
    const was = fontSize * (font.matrix[0] || 0.001);
    const em = fontSize * Math.abs((font.matrix[3] || 0.001) * 1000);
    const th = s.hScale * s.fontDirection;
    const spacingDir = vertical ? 1 : -1;
    const m = toPage(multiply(s.ctm, s.textMatrix));
    const size = Math.abs(em) * Math.hypot(m[2], m[3]);
    const visible = s.mode !== 3 && s.mode !== 7;
    const usesStroke = s.mode === 1 || s.mode === 5;
    const colour = usesStroke ? s.stroke : s.fill;
    const alpha = usesStroke ? s.strokeAlpha : s.fillAlpha;
    // Reading direction in page space, so joined text follows rotated lines too.
    const [dx, dy] = vertical ? [-m[2], -m[3]] : [m[0], m[1]];
    const len = Math.hypot(dx, dy) || 1;
    const dir: [number, number] = [dx / len, dy / len];
    const project = (px: number, py: number): [number, number] => {
      const [X, Y] = applyPoint(m, px, py);
      return [X * dir[0] + Y * dir[1], Y * dir[0] - X * dir[1]];
    };
    let x = 0;
    for (const g of items) {
      if (typeof g === 'number') {
        x += (spacingDir * g * fontSize) / 1000;
        continue;
      }
      if (!g) continue;
      const spacing = (g.isSpace ? s.wordSpacing : 0) + s.charSpacing;
      let local: Box;
      let advance: number;
      let start: [number, number];
      let end: [number, number];
      if (vertical) {
        const w = g.vmetric ? -(g.vmetric[0] ?? 0) : (g.width ?? 1000);
        advance = w * was - spacing * s.fontDirection;
        // Vertical writing runs downward; the box is one em wide, centred on the origin.
        const top = s.y - x;
        local = { x0: s.x - em / 2, y0: top - Math.abs(advance), x1: s.x + em / 2, y1: top };
        start = project(s.x, top);
        end = project(s.x, top - Math.abs(advance));
      } else {
        const w = g.width ?? 500;
        advance = w * was + spacing * s.fontDirection;
        const gx = s.x + x * th;
        const gw = w * was * th;
        local = {
          x0: Math.min(gx, gx + gw),
          y0: s.y + s.rise - 0.2 * em,
          x1: Math.max(gx, gx + gw),
          y1: s.y + s.rise + 0.8 * em,
        };
        start = project(local.x0, s.y + s.rise);
        end = project(local.x1, s.y + s.rise);
      }
      x += advance;
      const str = g.unicode ?? '';
      if (str === '') continue;
      glyphs.push({
        str,
        box: transformBox(m, local),
        order,
        size,
        u0: Math.min(start[0], end[0]),
        u1: Math.max(start[0], end[0]),
        v: start[1],
        colour,
        invisible: !visible || alpha < 0.05,
      });
    }
    if (vertical) s.y -= x;
    else s.x += x * th;
  };

  const { fnArray, argsArray } = list;
  for (let i = 0; i < fnArray.length; i++) {
    const fn = fnArray[i];
    const args = (argsArray[i] ?? []) as unknown[];
    switch (fn) {
      case OPS.save:
        stack.push({ ...s });
        break;
      case OPS.restore:
        s = stack.pop() ?? s;
        break;
      case OPS.transform:
        s.ctm = multiply(s.ctm, args as number[]);
        break;
      case OPS.paintFormXObjectBegin: {
        stack.push({ ...s });
        const [matrix, bbox] = args as [number[] | null, number[] | null];
        if (matrix) s.ctm = multiply(s.ctm, matrix);
        if (bbox && bbox.length === 4) {
          const [a = 0, b = 0, c = 0, d = 0] = bbox;
          const box = transformBox(toPage(s.ctm), {
            x0: Math.min(a, c),
            y0: Math.min(b, d),
            x1: Math.max(a, c),
            y1: Math.max(b, d),
          });
          s.clip = clipTo(box) ?? { x0: 0, y0: 0, x1: 0, y1: 0 };
        }
        break;
      }
      case OPS.paintFormXObjectEnd:
        s = stack.pop() ?? s;
        break;
      case OPS.clip:
      case OPS.eoClip:
        pendingClip = true;
        break;
      case OPS.setFillRGBColor:
        s.fill = typeof args[0] === 'string' ? args[0] : null;
        break;
      case OPS.setStrokeRGBColor:
        s.stroke = typeof args[0] === 'string' ? args[0] : null;
        break;
      case OPS.setFillColorN:
        s.fill = null; // pattern
        break;
      case OPS.setStrokeColorN:
        s.stroke = null;
        break;
      case OPS.setGState:
        for (const pair of (args[0] ?? []) as [string, unknown][]) {
          const [key, value] = pair;
          if (key === 'ca' && typeof value === 'number') s.fillAlpha = value;
          else if (key === 'CA' && typeof value === 'number') s.strokeAlpha = value;
          else if (key === 'BM') s.blended = typeof value === 'string' && value !== 'source-over';
          else if (key === 'SMask') s.blended = s.blended || !!value;
          else if (key === 'Font' && Array.isArray(value)) {
            s.font = fontOf(String(value[0])) ?? DEFAULT_FONT;
            setSize(s, Number(value[1]));
          }
        }
        break;
      case OPS.beginText:
        s.textMatrix = IDENTITY;
        s.x = s.lineX = s.y = s.lineY = 0;
        break;
      case OPS.setFont:
        s.font = fontOf(String(args[0])) ?? DEFAULT_FONT;
        setSize(s, Number(args[1]));
        break;
      case OPS.setCharSpacing:
        s.charSpacing = Number(args[0]) || 0;
        break;
      case OPS.setWordSpacing:
        s.wordSpacing = Number(args[0]) || 0;
        break;
      case OPS.setHScale:
        s.hScale = (Number(args[0]) || 100) / 100;
        break;
      case OPS.setLeading:
        s.leading = -(Number(args[0]) || 0);
        break;
      case OPS.setTextRise:
        s.rise = Number(args[0]) || 0;
        break;
      case OPS.setTextRenderingMode:
        s.mode = Number(args[0]) || 0;
        break;
      case OPS.moveText:
        s.x = s.lineX += Number(args[0]) || 0;
        s.y = s.lineY += Number(args[1]) || 0;
        break;
      case OPS.setLeadingMoveText:
        s.leading = Number(args[1]) || 0;
        s.x = s.lineX += Number(args[0]) || 0;
        s.y = s.lineY += Number(args[1]) || 0;
        break;
      case OPS.setTextMatrix: {
        const m = (
          Array.isArray(args[0]) || ArrayBuffer.isView(args[0]) ? args[0] : args
        ) as ArrayLike<number>;
        s.textMatrix = Array.from(m).slice(0, 6) as Matrix;
        s.x = s.lineX = s.y = s.lineY = 0;
        break;
      }
      case OPS.nextLine:
        s.x = s.lineX += 0;
        s.y = s.lineY += s.leading;
        break;
      case OPS.showText:
      case OPS.showSpacedText:
        showText(i, (args[0] ?? []) as GlyphArg[]);
        break;
      case OPS.nextLineShowText:
        s.y = s.lineY += s.leading;
        s.x = s.lineX;
        showText(i, (args[0] ?? []) as GlyphArg[]);
        break;
      case OPS.constructPath: {
        const [paint, buffers] = args as [number, (ArrayLike<number> | null)[]];
        const data = buffers?.[0];
        const fills =
          paint === OPS.fill ||
          paint === OPS.eoFill ||
          paint === OPS.fillStroke ||
          paint === OPS.eoFillStroke ||
          paint === OPS.closeFillStroke ||
          paint === OPS.closeEOFillStroke;
        const evenOdd =
          paint === OPS.eoFill || paint === OPS.eoFillStroke || paint === OPS.closeEOFillStroke;
        if (data && data.length > 0) {
          const shapes = filledShapes(data, toPage(s.ctm), evenOdd);
          if (fills) {
            for (const shape of shapes) addCover('box', shape.box, i, s.fill, shape.fillRatio);
          }
          if (pendingClip && shapes.length > 0) {
            const all = shapes.reduce((acc, sh) => ({
              box: {
                x0: Math.min(acc.box.x0, sh.box.x0),
                y0: Math.min(acc.box.y0, sh.box.y0),
                x1: Math.max(acc.box.x1, sh.box.x1),
                y1: Math.max(acc.box.y1, sh.box.y1),
              },
              fillRatio: 1,
              winding: 0,
            }));
            s.clip = clipTo(all.box) ?? { x0: 0, y0: 0, x1: 0, y1: 0 };
          }
        }
        pendingClip = false;
        break;
      }
      case OPS.paintImageXObject:
      case OPS.paintInlineImageXObject:
        imageCount++;
        unitSquare(i, 'image', null);
        break;
      case OPS.paintImageMaskXObject:
        imageCount++;
        unitSquare(i, 'image', s.fill);
        break;
      case OPS.paintSolidColorImageMask:
        unitSquare(i, 'box', s.fill);
        break;
      default:
        break;
    }
  }
  return { glyphs, covers, imageCount };
}

function setSize(s: State, size: number) {
  if (!Number.isFinite(size)) return;
  s.fontDirection = size < 0 ? -1 : 1;
  s.fontSize = Math.abs(size);
}

// ---- analysis (pure) ----

export interface AnnotationMark {
  subtype: string;
  box: Box;
  colour: string | null;
}

const MARK_SUBTYPES = new Set([
  'Square',
  'Circle',
  'Polygon',
  'Ink',
  'PolyLine',
  'FreeText',
  'Stamp',
]);

/** A box that looks like a redaction: opaque, rectangular, dark, not a page background. */
export function isRedactionStyle(c: Cover, pageArea: number): boolean {
  const w = c.box.x1 - c.box.x0;
  const h = c.box.y1 - c.box.y0;
  return (
    c.kind === 'box' &&
    c.fillRatio >= 0.85 &&
    w >= 3 &&
    h >= 3 &&
    area(c.box) < 0.85 * pageArea &&
    c.colour !== null &&
    luminance(c.colour) <= 0.2
  );
}

/** Usable as something that hides what's under it. Thin rules and specks are ignored. */
function canHide(c: Cover): boolean {
  const w = c.box.x1 - c.box.x0;
  const h = c.box.y1 - c.box.y0;
  return c.fillRatio >= 0.6 && w >= 2 && h >= 2;
}

/** Joins glyphs into readable text: spaces at gaps, new lines when the baseline moves. */
export function joinGlyphs(glyphs: readonly Glyph[]): string {
  let out = '';
  let prev: Glyph | null = null;
  for (const g of glyphs) {
    if (prev) {
      const size = Math.max(1, Math.min(prev.size, g.size));
      const gap = g.u0 - prev.u1;
      if (Math.abs(g.v - prev.v) > 0.6 * size) out = `${out.trimEnd()}\n`;
      else if ((gap > 0.2 * size || gap < -size) && !out.endsWith(' ') && !g.str.startsWith(' '))
        out += ' ';
    }
    out += g.str;
    prev = g;
  }
  return out
    .split('\n')
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter((l) => l !== '')
    .join('\n');
}

const isBlank = (g: Glyph) => g.str.trim() === '';

function rectOf(b: Box): RedactionFinding['rect'] {
  const r = (n: number) => Math.round(n * 10) / 10;
  return { x: r(b.x0), y: r(b.y0), width: r(b.x1 - b.x0), height: r(b.y1 - b.y0) };
}

/** Findings for one page from its walked content and annotations. */
export function analyzePage(
  page: number,
  size: { width: number; height: number },
  walk: WalkResult,
  annotations: readonly AnnotationMark[],
): PageRedaction {
  const { glyphs, covers } = walk;
  const pageBox: Box = { x0: 0, y0: 0, x1: size.width, y1: size.height };
  const pageArea = area(pageBox);
  const hiders = covers.filter(canHide);
  const text = glyphs.filter((g) => !isBlank(g));

  type Bucket = {
    reason: FindingReason;
    box: Box;
    colour: string | null;
    annotation?: string;
    glyphs: Glyph[];
  };
  const byCover = new Map<Cover | AnnotationMark, Bucket>();
  const bucket = (key: Cover | AnnotationMark, init: () => Bucket) => {
    let b = byCover.get(key);
    if (!b) {
      b = init();
      byCover.set(key, b);
    }
    return b;
  };

  let invisible: Glyph[] = [];
  const offPage: Glyph[] = [];

  for (const g of glyphs) {
    // Topmost opaque thing drawn after the glyph that hides most of it.
    let over: Cover | null = null;
    let under: Cover | null = null;
    for (const c of hiders) {
      if (overlapRatio(g.box, c.box) < COVER_THRESHOLD) continue;
      if (c.order > g.order) {
        if (!over || c.order > over.order) over = c;
      } else if (c.order < g.order) {
        if (!under || c.order > under.order) under = c;
      }
    }
    // An invisible glyph under an image is the usual OCR layer on a scan, not a redaction.
    if (over && over.kind === 'image' && g.invisible) over = null;
    if (over) {
      const cover = over;
      bucket(cover, () => ({
        reason: cover.kind === 'image' ? 'under-image' : 'under-box',
        box: cover.box,
        colour: cover.colour,
        glyphs: [],
      })).glyphs.push(g);
      continue;
    }
    if (
      !g.invisible &&
      under &&
      under.kind === 'box' &&
      colourDistance(g.colour, under.colour) <= 0.08
    ) {
      const cover = under;
      bucket(cover, () => ({
        reason: 'same-colour',
        box: cover.box,
        colour: cover.colour,
        glyphs: [],
      })).glyphs.push(g);
      continue;
    }
    if (isBlank(g)) continue;
    if (g.invisible) invisible.push(g);
    if (!intersect(g.box, pageBox)) offPage.push(g);
  }

  for (const a of annotations) {
    const redact = a.subtype === 'Redact';
    if (!redact && !MARK_SUBTYPES.has(a.subtype)) continue;
    const under = glyphs.filter((g) => overlapRatio(g.box, a.box) >= COVER_THRESHOLD);
    if (!redact && !under.some((g) => !isBlank(g))) continue;
    bucket(a, () => ({
      reason: redact ? 'redact-unapplied' : 'under-annotation',
      box: a.box,
      colour: a.colour,
      annotation: a.subtype,
      glyphs: [],
    })).glyphs.push(...under);
  }

  const findings: RedactionFinding[] = [];
  // The same box can be drawn twice (fill, then an outline path); count distinct positions.
  const key = (b: Box) =>
    `${Math.round(b.x0)},${Math.round(b.y0)},${Math.round(b.x1)},${Math.round(b.y1)}`;
  const reported = new Set<string>();
  for (const [cover, b] of byCover) {
    const found = [...b.glyphs].sort((x, y) => x.order - y.order);
    const t = joinGlyphs(found);
    if (t === '' && b.reason !== 'redact-unapplied') continue;
    if ('kind' in cover) reported.add(key(cover.box));
    findings.push({
      page,
      reason: b.reason,
      rect: rectOf(b.box),
      colour: b.colour,
      ...(b.annotation ? { annotation: b.annotation } : {}),
      text: t,
      invisibleText: found.some((g) => g.invisible && !isBlank(g)),
    });
  }
  findings.sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x);

  const distinct = new Set(
    covers
      .filter((c) => isRedactionStyle(c, pageArea))
      .map((c) => key(c.box))
      .filter((k) => !reported.has(k)),
  );
  invisible = invisible.filter((g) => intersect(g.box, pageBox));
  const sample = (gs: Glyph[]) => joinGlyphs(gs).slice(0, 120);
  return {
    page,
    width: size.width,
    height: size.height,
    charCount: text.reduce((n, g) => n + g.str.replace(/\s/g, '').length, 0),
    imageCount: walk.imageCount,
    imageOnly: text.length === 0 && walk.imageCount > 0,
    boxes: distinct.size + findings.length,
    findings,
    invisibleChars: invisible.reduce((n, g) => n + g.str.replace(/\s/g, '').length, 0),
    invisibleSample: sample(invisible),
    offPageChars: offPage.reduce((n, g) => n + g.str.replace(/\s/g, '').length, 0),
    offPageSample: sample(offPage),
  };
}

// ---- pdf.js driver ----

function fontLookup(page: PDFPageProxy): (id: string) => FontInfo | undefined {
  const cache = new Map<string, FontInfo | undefined>();
  return (id) => {
    if (cache.has(id)) return cache.get(id);
    let info: FontInfo | undefined;
    try {
      const objs = (
        page as unknown as { commonObjs: { has(id: string): boolean; get(id: string): unknown } }
      ).commonObjs;
      const f = objs.has(id)
        ? (objs.get(id) as { fontMatrix?: number[]; vertical?: boolean } | null)
        : null;
      if (f) info = { matrix: f.fontMatrix ?? DEFAULT_FONT.matrix, vertical: !!f.vertical };
    } catch {
      info = undefined;
    }
    cache.set(id, info);
    return info;
  };
}

interface RawAnnotation {
  subtype?: string;
  rect?: number[];
  color?: ArrayLike<number> | null;
  contentsObj?: { str?: string };
  fieldValue?: unknown;
}

/** Annotation rectangles in viewport space, with their colour. */
export function annotationMarks(
  list: readonly RawAnnotation[],
  viewportTransform: readonly number[],
): AnnotationMark[] {
  const out: AnnotationMark[] = [];
  for (const a of list) {
    if (!a.subtype || !a.rect || a.rect.length !== 4) continue;
    const [a0 = 0, b0 = 0, a1 = 0, b1 = 0] = a.rect;
    const c = a.color;
    out.push({
      subtype: a.subtype,
      box: transformBox(viewportTransform, {
        x0: Math.min(a0, a1),
        y0: Math.min(b0, b1),
        x1: Math.max(a0, a1),
        y1: Math.max(b0, b1),
      }),
      colour: c && c.length >= 3 ? toHex(c) : null,
    });
  }
  return out;
}

const clean = (v: unknown): string | null =>
  typeof v === 'string' && v.trim() !== '' ? v.trim() : null;

/** Other places a document can keep information: properties, XMP, attachments, bookmarks, comments. */
async function otherPlaces(
  doc: PDFDocumentProxy,
  comments: number,
  fields: number,
): Promise<OtherPlace[]> {
  const out: OtherPlace[] = [];
  try {
    const { info, metadata } = (await doc.getMetadata()) as {
      info: Record<string, unknown>;
      metadata: unknown;
    };
    const props: [string, unknown][] = [
      ['Title', info.Title],
      ['Author', info.Author],
      ['Subject', info.Subject],
      ['Keywords', info.Keywords],
      ['Creator', info.Creator],
      ['Producer', info.Producer],
    ];
    const set = props.map(([k, v]) => [k, clean(v)] as const).filter(([, v]) => v !== null);
    if (set.length > 0) {
      out.push({
        label: 'Document properties',
        detail: set.map(([k, v]) => `${k}: ${v}`).join('; '),
      });
    }
    if (metadata) {
      out.push({
        label: 'XMP metadata',
        detail:
          'Present. This XML copy of the properties can keep earlier titles, authors and editing history.',
      });
    }
  } catch {
    // Metadata is optional.
  }
  try {
    const files = (await doc.getAttachments()) as Record<string, { filename?: string }> | null;
    const names = files ? Object.entries(files).map(([k, v]) => v?.filename || k) : [];
    if (names.length > 0) out.push({ label: 'Attached files', detail: names.join(', ') });
  } catch {
    // Attachments are optional.
  }
  try {
    const outline = (await doc.getOutline()) as { title: string; items?: unknown[] }[] | null;
    const titles: string[] = [];
    const walk = (items: { title: string; items?: unknown[] }[] | null | undefined) => {
      for (const it of items ?? []) {
        titles.push(it.title);
        walk(it.items as { title: string; items?: unknown[] }[]);
      }
    };
    walk(outline);
    if (titles.length > 0) {
      const shown = titles
        .slice(0, 5)
        .map((t) => `“${t}”`)
        .join(', ');
      out.push({
        label: 'Bookmarks',
        detail: `${titles.length} bookmark${titles.length === 1 ? '' : 's'}: ${shown}${titles.length > 5 ? ', …' : ''}`,
      });
    }
  } catch {
    // Outline is optional.
  }
  if (comments > 0) {
    out.push({
      label: 'Annotation comments',
      detail: `${comments} annotation${comments === 1 ? ' has' : 's have'} comment text.`,
    });
  }
  if (fields > 0) {
    out.push({
      label: 'Form fields',
      detail: `${fields} form field${fields === 1 ? ' has' : 's have'} a value filled in.`,
    });
  }
  try {
    const config = (await doc.getOptionalContentConfig()) as unknown as Iterable<
      [string, { visible?: boolean }]
    >;
    let hidden = 0;
    for (const [, group] of config) if (group && group.visible === false) hidden++;
    if (hidden > 0) {
      out.push({
        label: 'Hidden layers',
        detail: `${hidden} layer${hidden === 1 ? ' is' : 's are'} switched off. Their content is not checked here and may still be in the file.`,
      });
    }
  } catch {
    // Optional content is optional.
  }
  return out;
}

export async function checkRedaction(
  bytes: Uint8Array,
  opts: { password?: string; onProgress?: ProgressFn } = {},
): Promise<RedactionReport> {
  const lib = await getPdfJs();
  const doc = await openPdfJs(bytes, { password: opts.password });
  try {
    const n = doc.numPages;
    const pages: PageRedaction[] = [];
    let comments = 0;
    let fields = 0;
    for (let i = 1; i <= n; i++) {
      opts.onProgress?.(i - 1, n, `Checking page ${i}`);
      const page = await doc.getPage(i);
      const viewport = page.getViewport({ scale: 1 });
      const list = await page.getOperatorList({ annotationMode: lib.AnnotationMode.DISABLE });
      const walk = walkOperatorList(list, lib.OPS, viewport.transform, fontLookup(page));
      const rawAnnots = (await page.getAnnotations({ intent: 'display' })) as RawAnnotation[];
      comments += rawAnnots.filter((a) => clean(a.contentsObj?.str)).length;
      fields += rawAnnots.filter((a) =>
        typeof a.fieldValue === 'string' ? a.fieldValue.trim() !== '' : false,
      ).length;
      const marks = annotationMarks(rawAnnots, viewport.transform);
      pages.push(analyzePage(i, { width: viewport.width, height: viewport.height }, walk, marks));
      page.cleanup();
    }
    opts.onProgress?.(n, n, 'Done');
    const recoverable = pages.reduce(
      (k, p) => k + p.findings.filter((f) => f.text !== '').length,
      0,
    );
    const unapplied = pages.reduce(
      (k, p) => k + p.findings.filter((f) => f.reason === 'redact-unapplied').length,
      0,
    );
    const pagesWithoutText = pages.filter((p) => p.charCount === 0).map((p) => p.page);
    return {
      pageCount: n,
      pages,
      boxes: pages.reduce((k, p) => k + p.boxes, 0),
      recoverable,
      unappliedRedactions: unapplied,
      pagesWithFindings: pages
        .filter((p) => p.findings.some((f) => f.text !== ''))
        .map((p) => p.page),
      pagesWithoutText,
      noTextLayer: n > 0 && pagesWithoutText.length === n,
      other: await otherPlaces(doc, comments, fields),
    };
  } finally {
    await closePdfJs(doc);
  }
}
