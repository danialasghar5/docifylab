/**
 * ID photo sheet: the measurements behind /id-photo-sheet. Pure functions only (no canvas), so
 * every number the page prints is unit-tested. Sizes are in millimetres unless named *Px or *Pt.
 *
 * Presets describe printed photos. Each cites the official page it came from and the date it was
 * checked; head sizes are measured chin to crown (top of the head, not the hair).
 */
import { PDFDocument, rgb } from 'pdf-lib';

export interface PhotoSpec {
  id: string;
  label: string;
  widthMm: number;
  heightMm: number;
  /** Allowed chin-to-crown height on the print. */
  headMinMm: number;
  headMaxMm: number;
  /**
   * Where the chin guide sits, from the top edge. A layout choice (not part of any spec) that
   * leaves room for hair above the crown and keeps the eyes near the usual height.
   */
  chinFromTopMm: number;
  source: { name: string; url: string; checked: string };
  /** Shown under the preset: what the spec says that this tool can't check for you. */
  note: string;
}

const IN = 25.4;

export const PHOTO_SPECS: PhotoSpec[] = [
  {
    id: 'us',
    label: 'US passport and visa, 2 × 2 in',
    widthMm: 2 * IN,
    heightMm: 2 * IN,
    headMinMm: 1 * IN,
    headMaxMm: 1.375 * IN,
    // Eyes then sit about 1⅛–1⅜ in above the bottom edge, as the State Department's template shows.
    chinFromTopMm: 36,
    source: {
      name: 'US Department of State, passport photos',
      url: 'https://travel.state.gov/content/travel/en/passports/how-apply/photos.html',
      checked: '2026-12-31',
    },
    note: 'Head 1 to 1⅜ in (25–35 mm) from chin to the top of the head. Colour, plain white or off-white background, taken in the last 6 months.',
  },
  {
    id: 'uk',
    label: 'UK passport, 35 × 45 mm',
    widthMm: 35,
    heightMm: 45,
    headMinMm: 29,
    headMaxMm: 34,
    chinFromTopMm: 39,
    source: {
      name: 'GOV.UK, passport photos: guidance for photographers',
      url: 'https://www.gov.uk/government/publications/passport-photos-guide-for-photographers/guidance-for-photographers',
      checked: '2026-12-31',
    },
    note: 'Face 29–34 mm from chin to crown. Plain cream or light grey background. Online applications take a digital photo instead of a print.',
  },
  {
    id: 'schengen',
    label: 'Schengen and EU visas, 35 × 45 mm',
    widthMm: 35,
    heightMm: 45,
    headMinMm: 32,
    headMaxMm: 36,
    chinFromTopMm: 40,
    source: {
      name: 'Ministry of Foreign Affairs of the Czech Republic, photo requirements',
      url: 'https://mzv.gov.cz/jnp/en/information_for_aliens/supporting_documents_overview/photo.html',
      checked: '2026-12-31',
    },
    note: 'Most consulates and visa centres ask for a 32–36 mm face, but there is no single EU-wide figure. Check the page of the country you apply to.',
  },
  {
    id: 'ca',
    label: 'Canada passport, 50 × 70 mm',
    widthMm: 50,
    heightMm: 70,
    headMinMm: 31,
    headMaxMm: 36,
    chinFromTopMm: 49,
    source: {
      name: 'Government of Canada, passport photo requirements',
      url: 'https://www.canada.ca/en/immigration-refugees-citizenship/services/canadian-passports/photos.html',
      checked: '2026-12-31',
    },
    note: 'Face 31–36 mm from chin to crown, face and shoulders centred. Two identical photos; a guarantor or the photographer may need to sign the back.',
  },
  {
    id: 'au',
    label: 'Australia passport, 35 × 45 mm',
    widthMm: 35,
    heightMm: 45,
    headMinMm: 32,
    headMaxMm: 36,
    chinFromTopMm: 40,
    source: {
      name: 'Australian Passport Office, passport photos',
      url: 'https://www.passports.gov.au/passport-photos',
      checked: '2026-12-31',
    },
    note: 'Face 32–36 mm from chin to crown. The Passport Office recommends a professional photographer; every photo must still meet its guidelines.',
  },
];

export function specById(id: string): PhotoSpec {
  return PHOTO_SPECS.find((s) => s.id === id) ?? PHOTO_SPECS[0]!;
}

export const mmToPx = (mm: number, dpi: number) => Math.round((mm / IN) * dpi);
export const mmToPt = (mm: number) => (mm / IN) * 72;

/** Pixel size of the single photo file at a resolution. */
export function photoPixels(spec: PhotoSpec, dpi: number): { width: number; height: number } {
  return { width: mmToPx(spec.widthMm, dpi), height: mmToPx(spec.heightMm, dpi) };
}

/** Guide lines as fractions of the photo height from the top: crown band and chin line. */
export function guides(spec: PhotoSpec): { crownHigh: number; crownLow: number; chin: number } {
  const h = spec.heightMm;
  return {
    crownHigh: (spec.chinFromTopMm - spec.headMaxMm) / h,
    crownLow: (spec.chinFromTopMm - spec.headMinMm) / h,
    chin: spec.chinFromTopMm / h,
  };
}

/**
 * The user's framing: `zoom` 1 shows the most of the picture the photo shape allows (the crop
 * covers the image's shorter fit); larger zooms in. `cx`, `cy` are the crop centre in image pixels.
 */
export interface Framing {
  zoom: number;
  cx: number;
  cy: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const MAX_ZOOM = 8;

/**
 * Source rectangle of the picture that becomes the photo. Always the photo's aspect ratio and
 * always inside the picture, so the photo never has empty edges; the centre is clamped to fit.
 */
export function cropRect(
  image: { width: number; height: number },
  aspect: number,
  f: Framing,
): Rect {
  const zoom = Math.min(MAX_ZOOM, Math.max(1, f.zoom));
  // Largest rectangle of this aspect (width ÷ height) inside the image, then shrunk by the zoom.
  const fullH = Math.min(image.height, image.width / aspect);
  const height = fullH / zoom;
  const width = height * aspect;
  const x = Math.min(image.width - width, Math.max(0, f.cx - width / 2));
  const y = Math.min(image.height - height, Math.max(0, f.cy - height / 2));
  return { x, y, width, height };
}

/** Framing whose crop is `rect`'s centre, after clamping: keeps panning from drifting off the edge. */
export function clampFraming(
  image: { width: number; height: number },
  aspect: number,
  f: Framing,
): Framing {
  const r = cropRect(image, aspect, f);
  return {
    zoom: Math.min(MAX_ZOOM, Math.max(1, f.zoom)),
    cx: r.x + r.width / 2,
    cy: r.y + r.height / 2,
  };
}

/** Pixels of the original picture across the photo's width per inch of print. */
export function sourceDpi(rect: Rect, spec: PhotoSpec): number {
  return rect.width / (spec.widthMm / IN);
}

export interface Sheet {
  id: string;
  label: string;
  widthMm: number;
  heightMm: number;
}

export const SHEETS: Record<'4x6' | 'a4' | 'letter', Sheet> = {
  '4x6': { id: '4x6', label: '4 × 6 in photo print', widthMm: 4 * IN, heightMm: 6 * IN },
  a4: { id: 'a4', label: 'A4', widthMm: 210, heightMm: 297 },
  letter: { id: 'letter', label: 'US Letter', widthMm: 8.5 * IN, heightMm: 11 * IN },
};

export interface SheetLayout {
  cols: number;
  rows: number;
  /** Top-left corner of each photo, from the sheet's top-left, in mm. */
  cells: { x: number; y: number }[];
}

/**
 * As many photos as fit, upright, in a grid centred on the sheet with `gap` between photos and at
 * least `margin` to the edges.
 */
export function sheetLayout(
  sheet: Sheet,
  spec: PhotoSpec,
  gap: number,
  margin: number,
): SheetLayout {
  const across = (avail: number, size: number) =>
    Math.max(0, Math.floor((avail + gap + 1e-9) / (size + gap)));
  const cols = across(sheet.widthMm - 2 * margin, spec.widthMm);
  const rows = across(sheet.heightMm - 2 * margin, spec.heightMm);
  const gridW = cols * spec.widthMm + Math.max(0, cols - 1) * gap;
  const gridH = rows * spec.heightMm + Math.max(0, rows - 1) * gap;
  const left = (sheet.widthMm - gridW) / 2;
  const top = (sheet.heightMm - gridH) / 2;
  const cells: { x: number; y: number }[] = [];
  for (let r = 0; r < rows; r++)
    for (let c = 0; c < cols; c++)
      cells.push({ x: left + c * (spec.widthMm + gap), y: top + r * (spec.heightMm + gap) });
  return { cols, rows, cells };
}

/** Gap and margin per output: kiosk prints are borderless, home printers need an edge. */
export const PRINT_SPACING = { photoPrint: { gap: 0, margin: 0 }, paper: { gap: 4, margin: 10 } };

/**
 * Stamps the print resolution into a JPEG's JFIF header (APP0), inserting one when the encoder
 * wrote none, so print dialogs and kiosks size the photo correctly. Returns a new array.
 */
export function setJpegDpi(bytes: Uint8Array, dpi: number): Uint8Array {
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new Error('Not a JPEG');
  const d = Math.max(1, Math.min(65535, Math.round(dpi)));
  const isJfif =
    bytes[2] === 0xff &&
    bytes[3] === 0xe0 &&
    String.fromCharCode(...bytes.subarray(6, 11)) === 'JFIF\0';
  if (isJfif) {
    const out = bytes.slice();
    out[13] = 1; // units: dots per inch
    out[14] = d >> 8;
    out[15] = d & 0xff;
    out[16] = d >> 8;
    out[17] = d & 0xff;
    return out;
  }
  const app0 = new Uint8Array([
    0xff,
    0xe0,
    0x00,
    0x10,
    0x4a,
    0x46,
    0x49,
    0x46,
    0x00,
    0x01,
    0x01,
    0x01,
    d >> 8,
    d & 0xff,
    d >> 8,
    d & 0xff,
    0x00,
    0x00,
  ]);
  const out = new Uint8Array(bytes.length + app0.length);
  out.set(bytes.subarray(0, 2));
  out.set(app0, 2);
  out.set(bytes.subarray(2), 2 + app0.length);
  return out;
}

/** Reads the JFIF resolution back (dots per inch), or null when absent or not in inches. */
export function readJpegDpi(bytes: Uint8Array): number | null {
  if (bytes[2] !== 0xff || bytes[3] !== 0xe0 || bytes[13] !== 1) return null;
  return (bytes[14]! << 8) | bytes[15]!;
}

const CROP_MARK = { length: 2.5, offset: 1 };

/**
 * A printable sheet: the photo placed at its true size in every cell, with crop marks outside each
 * corner. Print it at 100% ("Actual size"), not "Fit to page".
 */
export async function buildSheetPdf(
  photoJpeg: Uint8Array,
  spec: PhotoSpec,
  sheet: Sheet,
): Promise<Uint8Array> {
  const { gap, margin } = PRINT_SPACING.paper;
  const layout = sheetLayout(sheet, spec, gap, margin);
  const doc = await PDFDocument.create();
  doc.setTitle(`${spec.label} photos`);
  doc.setProducer('DocifyLab');
  doc.setCreator('DocifyLab ID photo sheet');
  const page = doc.addPage([mmToPt(sheet.widthMm), mmToPt(sheet.heightMm)]);
  const img = await doc.embedJpg(photoJpeg);
  const H = sheet.heightMm;
  const w = mmToPt(spec.widthMm);
  const h = mmToPt(spec.heightMm);
  const mark = { thickness: 0.4, color: rgb(0.45, 0.45, 0.45) };
  const { length: L, offset: O } = CROP_MARK;
  for (const { x, y } of layout.cells) {
    // PDF origin is bottom-left; layout is top-left.
    page.drawImage(img, { x: mmToPt(x), y: mmToPt(H - y - spec.heightMm), width: w, height: h });
    const xs = [x, x + spec.widthMm];
    const ys = [y, y + spec.heightMm];
    for (const cx of xs)
      for (const cy of ys) {
        const dx = cx === x ? -1 : 1;
        const dy = cy === y ? -1 : 1;
        const line = (x1: number, y1: number, x2: number, y2: number) =>
          page.drawLine({
            start: { x: mmToPt(x1), y: mmToPt(H - y1) },
            end: { x: mmToPt(x2), y: mmToPt(H - y2) },
            ...mark,
          });
        line(cx + dx * O, cy, cx + dx * (O + L), cy);
        line(cx, cy + dy * O, cx, cy + dy * (O + L));
      }
  }
  return doc.save();
}
