/**
 * Browser side of ID photo sheet: a framing editor (drag, wheel, keys, zoom slider) drawn with the
 * spec's head guides, and the canvas work that turns the framing into the photo, the 4 × 6 print
 * and the paper sheet. The numbers come from src/lib/image/id-photo.ts.
 */
import {
  buildSheetPdf,
  clampFraming,
  cropRect,
  type Framing,
  guides,
  MAX_ZOOM,
  mmToPx,
  type PhotoSpec,
  PRINT_SPACING,
  photoPixels,
  type Rect,
  SHEETS,
  type Sheet,
  setJpegDpi,
  sheetLayout,
} from '../image/id-photo';
import type { Size } from '../image/regions';
import { ToolInputError } from './tool';

/** Print resolutions: the single photo is sharp enough for online forms that ask for pixels too. */
export const PHOTO_DPI = 600;
export const PRINT_DPI = 300;

export class CropEditor {
  private canvas: HTMLCanvasElement;
  private zoomInput: HTMLInputElement;
  private zoomLabel: HTMLElement;
  private source: CanvasImageSource | null = null;
  private size: Size = { width: 1, height: 1 };
  private spec!: PhotoSpec;
  framing: Framing = { zoom: 1, cx: 0, cy: 0 };
  private drag: { id: number; x: number; y: number } | null = null;

  constructor(
    private root: HTMLElement,
    private onChange: () => void,
  ) {
    this.canvas = root.querySelector('[data-crop-canvas]')!;
    this.zoomInput = root.querySelector('[data-crop-zoom]')!;
    this.zoomLabel = root.querySelector('[data-crop-zoom-label]')!;
    this.zoomInput.max = String(MAX_ZOOM);
    this.zoomInput.addEventListener('input', () =>
      this.set({ ...this.framing, zoom: Number(this.zoomInput.value) }),
    );
    root.querySelector('[data-crop-reset]')!.addEventListener('click', () => this.reset());

    const c = this.canvas;
    c.addEventListener('pointerdown', (e) => {
      c.setPointerCapture(e.pointerId);
      this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
    });
    c.addEventListener('pointermove', (e) => {
      if (!this.drag || this.drag.id !== e.pointerId) return;
      const per = this.rect().width / c.clientWidth;
      const f = this.framing;
      this.set({
        ...f,
        cx: f.cx - (e.clientX - this.drag.x) * per,
        cy: f.cy - (e.clientY - this.drag.y) * per,
      });
      this.drag = { id: e.pointerId, x: e.clientX, y: e.clientY };
    });
    const end = () => (this.drag = null);
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);
    c.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        this.set({ ...this.framing, zoom: this.framing.zoom * Math.exp(-e.deltaY * 0.0015) });
      },
      { passive: false },
    );
    c.addEventListener('keydown', (e) => {
      const r = this.rect();
      const step = (e.shiftKey ? 0.1 : 0.01) * r.width;
      const move: Record<string, [number, number]> = {
        ArrowLeft: [step, 0],
        ArrowRight: [-step, 0],
        ArrowUp: [0, step],
        ArrowDown: [0, -step],
      };
      const f = this.framing;
      if (move[e.key]) {
        const [dx, dy] = move[e.key]!;
        this.set({ ...f, cx: f.cx + dx, cy: f.cy + dy });
      } else if (e.key === '+' || e.key === '=') this.set({ ...f, zoom: f.zoom * 1.05 });
      else if (e.key === '-' || e.key === '_') this.set({ ...f, zoom: f.zoom / 1.05 });
      else return;
      e.preventDefault();
    });
  }

  show(source: CanvasImageSource, size: Size, spec: PhotoSpec) {
    this.source = source;
    this.size = size;
    this.spec = spec;
    this.root.hidden = false;
    this.reset();
  }

  hide() {
    this.source = null;
    this.root.hidden = true;
  }

  get loaded() {
    return this.source !== null;
  }

  setSpec(spec: PhotoSpec) {
    this.spec = spec;
    if (this.source) this.set(this.framing);
  }

  /** Crop in source pixels for the current framing. */
  rect(): Rect {
    return cropRect(this.size, this.spec.widthMm / this.spec.heightMm, this.framing);
  }

  private reset() {
    this.set({ zoom: 1, cx: this.size.width / 2, cy: this.size.height / 2 });
  }

  private set(f: Framing) {
    this.framing = clampFraming(this.size, this.spec.widthMm / this.spec.heightMm, f);
    this.zoomInput.value = String(this.framing.zoom);
    this.zoomLabel.textContent = `${this.framing.zoom.toFixed(1)}×`;
    this.draw();
    this.onChange();
  }

  private draw() {
    if (!this.source) return;
    const c = this.canvas;
    const cssW = Math.min(320, this.root.clientWidth || 320);
    const cssH = cssW * (this.spec.heightMm / this.spec.widthMm);
    const dpr = window.devicePixelRatio || 1;
    c.style.width = `${cssW}px`;
    c.style.height = `${cssH}px`;
    c.width = Math.round(cssW * dpr);
    c.height = Math.round(cssH * dpr);
    const ctx = c.getContext('2d')!;
    const r = this.rect();
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(this.source, r.x, r.y, r.width, r.height, 0, 0, c.width, c.height);

    const g = guides(this.spec);
    const W = c.width;
    const H = c.height;
    ctx.save();
    ctx.fillStyle = 'rgba(0, 120, 90, 0.18)';
    ctx.fillRect(0, g.crownHigh * H, W, (g.crownLow - g.crownHigh) * H);
    ctx.lineWidth = Math.max(1, dpr);
    ctx.strokeStyle = 'rgba(0, 110, 80, 0.95)';
    ctx.setLineDash([6 * dpr, 4 * dpr]);
    for (const y of [g.crownHigh, g.crownLow]) line(ctx, 0, y * H, W, y * H);
    ctx.setLineDash([]);
    ctx.strokeStyle = 'rgba(200, 40, 40, 0.95)';
    line(ctx, 0, g.chin * H, W, g.chin * H);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.7)';
    ctx.setLineDash([2 * dpr, 4 * dpr]);
    line(ctx, W / 2, 0, W / 2, H);
    ctx.restore();
  }
}

function line(ctx: CanvasRenderingContext2D, x1: number, y1: number, x2: number, y2: number) {
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
}

function canvasOf(width: number, height: number) {
  const c = document.createElement('canvas');
  c.width = width;
  c.height = height;
  const ctx = c.getContext('2d');
  if (!ctx)
    throw new ToolInputError('This browser couldn’t make the photo. Try a desktop browser.');
  ctx.imageSmoothingQuality = 'high';
  return { c, ctx };
}

async function jpeg(c: HTMLCanvasElement, dpi: number): Promise<Uint8Array> {
  const blob = await new Promise<Blob | null>((res) => c.toBlob(res, 'image/jpeg', 0.95));
  if (!blob)
    throw new ToolInputError('This browser couldn’t save the photo. Try a desktop browser.');
  return setJpegDpi(new Uint8Array(await blob.arrayBuffer()), dpi);
}

export interface PhotoOutputs {
  photo: Uint8Array;
  print4x6: Uint8Array;
  printCount: number;
  sheetPdf: Uint8Array;
  sheetCount: number;
}

/**
 * Renders the outputs from the original picture (never from the preview), so each one gets the
 * full detail the source has at its own resolution.
 */
export async function makePhotos(
  source: CanvasImageSource,
  rect: Rect,
  spec: PhotoSpec,
  paper: Sheet,
  progress: (done: number, total: number, text: string) => void,
): Promise<PhotoOutputs> {
  progress(0, 3, 'Making the photo');
  const px = photoPixels(spec, PHOTO_DPI);
  const one = canvasOf(px.width, px.height);
  one.ctx.drawImage(source, rect.x, rect.y, rect.width, rect.height, 0, 0, px.width, px.height);
  const photo = await jpeg(one.c, PHOTO_DPI);

  progress(1, 3, 'Laying out the 4 × 6 print');
  const sheet = SHEETS['4x6'];
  const { gap, margin } = PRINT_SPACING.photoPrint;
  const layout = sheetLayout(sheet, spec, gap, margin);
  const print = canvasOf(mmToPx(sheet.widthMm, PRINT_DPI), mmToPx(sheet.heightMm, PRINT_DPI));
  print.ctx.fillStyle = '#ffffff';
  print.ctx.fillRect(0, 0, print.c.width, print.c.height);
  const w = mmToPx(spec.widthMm, PRINT_DPI);
  const h = mmToPx(spec.heightMm, PRINT_DPI);
  // Positions from whole-pixel steps, so photos and cut lines meet exactly.
  const x0 = layout.cells.length ? mmToPx(layout.cells[0]!.x, PRINT_DPI) : 0;
  const y0 = layout.cells.length ? mmToPx(layout.cells[0]!.y, PRINT_DPI) : 0;
  layout.cells.forEach((_, i) => {
    const x = x0 + (i % layout.cols) * w;
    const y = y0 + Math.floor(i / layout.cols) * h;
    print.ctx.drawImage(source, rect.x, rect.y, rect.width, rect.height, x, y, w, h);
  });
  // Hairline cut guides on every grid line, so photos that touch can still be told apart.
  if (layout.cells.length) {
    const ctx = print.ctx;
    ctx.strokeStyle = '#b3b3b3';
    ctx.lineWidth = 1;
    for (let i = 0; i <= layout.cols; i++)
      line(ctx, x0 + i * w + 0.5, 0, x0 + i * w + 0.5, print.c.height);
    for (let j = 0; j <= layout.rows; j++)
      line(ctx, 0, y0 + j * h + 0.5, print.c.width, y0 + j * h + 0.5);
  }
  const print4x6 = await jpeg(print.c, PRINT_DPI);

  progress(2, 3, `Laying out the ${paper.label} sheet`);
  const sheetPdf = await buildSheetPdf(photo, spec, paper);
  const sheetCount = sheetLayout(paper, spec, PRINT_SPACING.paper.gap, PRINT_SPACING.paper.margin)
    .cells.length;
  progress(3, 3, 'Done');
  return { photo, print4x6, printCount: layout.cells.length, sheetPdf, sheetCount };
}
