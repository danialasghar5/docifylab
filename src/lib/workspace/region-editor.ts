/**
 * The region editor for Redact image: a zoomable preview with boxes drawn by pointer or touch,
 * moved and resized by dragging or by keyboard, and a list of the same regions with numeric
 * inputs in image pixels. All geometry goes through src/lib/image/regions.ts.
 */
import {
  clampRegion,
  defaultRegion,
  describeRegion,
  dragHandle,
  type Handle,
  keyStep,
  moveRegion,
  type Region,
  rectFromPoints,
  resizeRegion,
  type Size,
} from '../image/regions';

/** Longest side of the preview bitmap; the saved file always uses full resolution. */
const PREVIEW_MAX = 3000;
/** Height the "Fit" zoom aims for, in CSS pixels. */
const FIT_HEIGHT = 640;
const FIELDS = ['x', 'y', 'width', 'height'] as const;

type Drag =
  | { mode: 'draw'; id: number; ax: number; ay: number }
  | {
      mode: 'move' | 'resize';
      id: number;
      index: number;
      start: Region;
      px: number;
      py: number;
      handle?: Handle;
    };

export class RegionEditor {
  regions: Region[] = [];
  private size: Size = { width: 1, height: 1 };
  private zoom = 1;
  private fit = 1;
  private drag: Drag | null = null;
  private readonly stage: HTMLElement;
  private readonly wrap: HTMLElement;
  private readonly preview: HTMLCanvasElement;
  private readonly layer: HTMLElement;
  private readonly list: HTMLOListElement;
  private readonly empty: HTMLElement;
  private readonly status: HTMLElement;
  private readonly zoomLabel: HTMLElement;
  private readonly count: HTMLElement;

  constructor(
    private readonly root: HTMLElement,
    private readonly onChange: () => void,
  ) {
    const q = <T extends HTMLElement>(s: string) => root.querySelector<T>(s)!;
    this.stage = q('[data-stage]');
    this.wrap = q('[data-wrap]');
    this.preview = q('[data-preview]');
    this.layer = q('[data-layer]');
    this.list = q('[data-list]');
    this.empty = q('[data-empty]');
    this.status = q('[data-status]');
    this.zoomLabel = q('[data-zoom-label]');
    this.count = q('[data-count]');
    q('[data-add]').addEventListener('click', () => this.add(defaultRegion(this.size)));
    q('[data-zoom-in]').addEventListener('click', () => this.setZoom(this.zoom * 1.25));
    q('[data-zoom-out]').addEventListener('click', () => this.setZoom(this.zoom / 1.25));
    q('[data-fit]').addEventListener('click', () => this.setZoom(this.fit));
    q('[data-actual]').addEventListener('click', () => this.setZoom(1));
    this.wrap.addEventListener('pointerdown', (e) => this.pointerDown(e));
    this.wrap.addEventListener('pointermove', (e) => this.pointerMove(e));
    this.wrap.addEventListener('pointerup', (e) => this.pointerUp(e));
    this.wrap.addEventListener('pointercancel', () => this.cancelDrag());
    this.layer.addEventListener('keydown', (e) => this.keyDown(e));
    // Escape cancels a drag in progress.
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.drag) this.cancelDrag();
    });
    new ResizeObserver(() => {
      const wasFit = this.zoom === this.fit;
      this.fit = this.fitZoom();
      if (wasFit) this.setZoom(this.fit);
    }).observe(this.stage);
  }

  show(source: CanvasImageSource, size: Size): void {
    this.size = size;
    this.regions = [];
    const scale = Math.min(1, PREVIEW_MAX / Math.max(size.width, size.height));
    this.preview.width = Math.max(1, Math.round(size.width * scale));
    this.preview.height = Math.max(1, Math.round(size.height * scale));
    this.preview.getContext('2d')?.drawImage(source, 0, 0, this.preview.width, this.preview.height);
    this.root.hidden = false;
    this.fit = this.fitZoom();
    this.setZoom(this.fit);
    this.render();
    this.say(
      `Picture loaded: ${size.width} × ${size.height} pixels. Draw boxes over the areas to hide, or use Add region.`,
    );
  }

  hide(): void {
    this.root.hidden = true;
    this.regions = [];
    this.preview.width = this.preview.height = 0;
    this.render();
  }

  setColour(hex: string): void {
    this.layer.style.setProperty('--ri-fill', hex);
  }

  // ---------------------------------------------------------------- zoom

  private fitZoom(): number {
    const width = this.stage.clientWidth - 2;
    if (width <= 0) return 1;
    return Math.min(1, width / this.size.width, FIT_HEIGHT / this.size.height);
  }

  private setZoom(z: number): void {
    const min = Math.min(this.fit, 0.05);
    this.zoom = Math.min(8, Math.max(min, z));
    this.wrap.style.width = `${this.size.width * this.zoom}px`;
    this.wrap.style.height = `${this.size.height * this.zoom}px`;
    this.zoomLabel.textContent = `${Math.round(this.zoom * 100)}%`;
  }

  // ---------------------------------------------------------------- regions

  private add(r: Region, focus = true): void {
    this.regions.push(clampRegion(r, this.size));
    this.render();
    const i = this.regions.length - 1;
    if (focus) this.box(i)?.focus();
    this.say(`Region ${i + 1} added: ${describeRegion(this.regions[i]!)}.`);
    this.onChange();
  }

  private remove(i: number): void {
    this.regions.splice(i, 1);
    this.render();
    const next = this.box(Math.min(i, this.regions.length - 1));
    (next ?? this.root.querySelector<HTMLElement>('[data-add]'))?.focus();
    this.say(
      `Region ${i + 1} removed. ${this.regions.length === 1 ? '1 region' : `${this.regions.length} regions`} left.`,
    );
    this.onChange();
  }

  private update(i: number, r: Region, announce = false): void {
    this.regions[i] = r;
    this.place(i);
    if (announce) this.say(`Region ${i + 1}: ${describeRegion(r)}.`);
    this.onChange();
  }

  private box(i: number): HTMLElement | null {
    return this.layer.querySelector<HTMLElement>(`[data-index="${i}"]`);
  }

  /** Rebuilds the boxes and the list (when regions are added or removed). */
  private render(): void {
    this.layer.replaceChildren(
      ...this.regions.map((_, i) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'ri-box';
        b.dataset.index = String(i);
        b.setAttribute('aria-describedby', 'ri-keys');
        const num = document.createElement('span');
        num.className = 'ri-num';
        num.setAttribute('aria-hidden', 'true');
        num.textContent = String(i + 1);
        b.append(num);
        for (const h of ['nw', 'ne', 'sw', 'se'] as const) {
          const s = document.createElement('span');
          s.className = 'ri-handle';
          s.dataset.handle = h;
          s.setAttribute('aria-hidden', 'true');
          b.append(s);
        }
        return b;
      }),
    );
    this.list.replaceChildren(...this.regions.map((_, i) => this.row(i)));
    this.empty.hidden = this.regions.length > 0;
    this.count.textContent =
      this.regions.length === 1 ? '1 region' : `${this.regions.length} regions`;
    for (let i = 0; i < this.regions.length; i++) this.place(i);
  }

  private row(i: number): HTMLLIElement {
    const li = document.createElement('li');
    li.className = 'ri-row';
    li.dataset.row = String(i);
    const head = document.createElement('p');
    head.className = 'ri-row-h';
    head.textContent = `Region ${i + 1}`;
    head.id = `ri-row-${i}`;
    li.append(head);
    const grid = document.createElement('div');
    grid.className = 'ri-fields';
    for (const f of FIELDS) {
      const label = document.createElement('label');
      label.textContent = f === 'width' ? 'Width' : f === 'height' ? 'Height' : f;
      const input = document.createElement('input');
      input.type = 'number';
      input.inputMode = 'numeric';
      input.step = '1';
      input.min = f === 'width' || f === 'height' ? '1' : '0';
      input.name = `region-${i}-${f}`;
      input.dataset.field = f;
      input.setAttribute(
        'aria-label',
        `Region ${i + 1} ${f === 'x' || f === 'y' ? `${f} position` : f} in pixels`,
      );
      input.addEventListener('change', () => this.fromInputs(i));
      label.append(input);
      grid.append(label);
    }
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'btn-quiet ri-del';
    del.textContent = 'Remove';
    del.setAttribute('aria-label', `Remove region ${i + 1}`);
    del.addEventListener('click', () => this.remove(i));
    li.append(grid, del);
    return li;
  }

  private fromInputs(i: number): void {
    const li = this.list.querySelector(`[data-row="${i}"]`)!;
    const v = (f: string) =>
      Number(li.querySelector<HTMLInputElement>(`[data-field="${f}"]`)!.value);
    this.update(
      i,
      clampRegion({ x: v('x'), y: v('y'), width: v('width'), height: v('height') }, this.size),
      true,
    );
  }

  /** Positions box i and writes its numbers into the list. */
  private place(i: number): void {
    const r = this.regions[i];
    const b = this.box(i);
    if (!r || !b) return;
    const pct = (v: number, of: number) => `${(v / of) * 100}%`;
    b.style.left = pct(r.x, this.size.width);
    b.style.top = pct(r.y, this.size.height);
    b.style.width = pct(r.width, this.size.width);
    b.style.height = pct(r.height, this.size.height);
    b.setAttribute('aria-label', `Region ${i + 1}: ${describeRegion(r)}`);
    const li = this.list.querySelector(`[data-row="${i}"]`);
    for (const f of FIELDS) {
      const input = li?.querySelector<HTMLInputElement>(`[data-field="${f}"]`);
      if (!input) continue;
      input.value = String(r[f]);
      input.max = String(
        f === 'x' || f === 'width'
          ? this.size.width - (f === 'x' ? 1 : 0)
          : this.size.height - (f === 'y' ? 1 : 0),
      );
    }
  }

  // ---------------------------------------------------------------- keyboard

  private keyDown(e: KeyboardEvent): void {
    const target = (e.target as HTMLElement).closest<HTMLElement>('.ri-box');
    if (!target) return;
    const i = Number(target.dataset.index);
    const r = this.regions[i]!;
    if (e.key === 'Delete' || e.key === 'Backspace') {
      e.preventDefault();
      this.remove(i);
      return;
    }
    const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[
      e.key
    ];
    if (!dir) return;
    e.preventDefault();
    const step = e.altKey ? 1 : keyStep(this.zoom);
    const [dx, dy] = [dir[0]! * step, dir[1]! * step];
    this.update(
      i,
      e.shiftKey ? resizeRegion(r, dx, dy, this.size) : moveRegion(r, dx, dy, this.size),
      true,
    );
  }

  // ---------------------------------------------------------------- pointer

  private point(e: PointerEvent): [number, number] {
    const rect = this.wrap.getBoundingClientRect();
    return [
      ((e.clientX - rect.left) / rect.width) * this.size.width,
      ((e.clientY - rect.top) / rect.height) * this.size.height,
    ];
  }

  private pointerDown(e: PointerEvent): void {
    if (e.button !== 0 || this.drag) return;
    const [px, py] = this.point(e);
    const target = e.target as HTMLElement;
    const box = target.closest<HTMLElement>('.ri-box');
    e.preventDefault();
    this.wrap.setPointerCapture(e.pointerId);
    if (box) {
      const index = Number(box.dataset.index);
      const handle = target.dataset.handle as Handle | undefined;
      box.focus();
      this.drag = {
        mode: handle ? 'resize' : 'move',
        id: e.pointerId,
        index,
        start: { ...this.regions[index]! },
        px,
        py,
        handle,
      };
    } else {
      this.drag = { mode: 'draw', id: e.pointerId, ax: px, ay: py };
      this.ghost(null);
    }
  }

  private pointerMove(e: PointerEvent): void {
    const d = this.drag;
    if (!d || d.id !== e.pointerId) return;
    const [px, py] = this.point(e);
    if (d.mode === 'draw') {
      this.ghost(rectFromPoints(d.ax, d.ay, px, py, this.size));
      return;
    }
    const dx = px - d.px;
    const dy = py - d.py;
    const r =
      d.mode === 'move'
        ? moveRegion(d.start, dx, dy, this.size)
        : dragHandle(d.start, d.handle!, dx, dy, this.size);
    this.regions[d.index] = r;
    this.place(d.index);
  }

  private pointerUp(e: PointerEvent): void {
    const d = this.drag;
    if (!d || d.id !== e.pointerId) return;
    this.drag = null;
    const [px, py] = this.point(e);
    if (d.mode === 'draw') {
      this.ghost(null, true);
      const r = rectFromPoints(d.ax, d.ay, px, py, this.size);
      // Ignore taps and tiny wobbles: at least 4 screen pixels each way.
      if (r && r.width * this.zoom >= 4 && r.height * this.zoom >= 4) this.add(r);
      return;
    }
    const r = this.regions[d.index]!;
    if (
      r.x !== d.start.x ||
      r.y !== d.start.y ||
      r.width !== d.start.width ||
      r.height !== d.start.height
    )
      this.update(d.index, r, true);
  }

  private cancelDrag(): void {
    const d = this.drag;
    this.drag = null;
    if (!d) return;
    if (d.mode === 'draw') this.ghost(null, true);
    else {
      this.regions[d.index] = d.start;
      this.place(d.index);
    }
  }

  /** The outline shown while drawing a new box. */
  private ghost(r: Region | null, remove = false): void {
    let g = this.layer.querySelector<HTMLElement>('.ri-ghost');
    if (remove) {
      g?.remove();
      return;
    }
    if (!g) {
      g = document.createElement('div');
      g.className = 'ri-ghost';
      g.setAttribute('aria-hidden', 'true');
      this.layer.append(g);
    }
    g.hidden = !r;
    if (!r) return;
    g.style.left = `${(r.x / this.size.width) * 100}%`;
    g.style.top = `${(r.y / this.size.height) * 100}%`;
    g.style.width = `${(r.width / this.size.width) * 100}%`;
    g.style.height = `${(r.height / this.size.height) * 100}%`;
  }

  private say(text: string): void {
    this.status.textContent = text;
  }
}
