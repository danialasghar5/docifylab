/**
 * Small DOM helpers shared by the PDF tools: conditional option fields, the tray's page count,
 * and engine calls whose "not supported in this browser" errors are shown as written.
 */

import type { PdfEngine } from '../pdf';
import { callEngine, EngineError, fileBytes, type Progress } from './pdf-client';
import { pagesWord } from './pdf-options';
import { ToolInputError } from './tool';

export function optionsForm(): HTMLFormElement {
  return document.querySelector<HTMLFormElement>('[data-tool-shell] [data-options]')!;
}

export function tray(): HTMLElement & { files: File[]; setTarget(bytes: number | null): void } {
  return document.querySelector('[data-tool-shell] specimen-tray')!;
}

/**
 * Shows each `[data-show-when="name=value"]` block only while that radio value is checked,
 * so the options panel holds just the field that applies.
 */
export function bindReveal(form = optionsForm()): void {
  const blocks = [...form.querySelectorAll<HTMLElement>('[data-show-when]')];
  const sync = () => {
    const data = new FormData(form);
    for (const el of blocks) {
      const [name, value] = (el.dataset.showWhen ?? '').split('=');
      el.hidden = data.get(name ?? '') !== value;
    }
  };
  form.addEventListener('change', sync);
  sync();
}

/**
 * Counts the pages of the tray's first file whenever the tray changes (fresh bytes every time),
 * writes "This PDF has N pages." into `out`, and reports the count (null when unknown, e.g. a
 * password-protected file). Returns a getter for the latest count.
 */
export function watchPageCount(
  out: HTMLElement | null,
  onCount?: (count: number | null) => void,
): () => number | null {
  let count: number | null = null;
  let token = 0;
  const set = (n: number | null, message: string) => {
    count = n;
    if (out) out.textContent = message;
    onCount?.(n);
  };
  tray().addEventListener('tray-change', async () => {
    const mine = ++token;
    const file = tray().files[0];
    if (!file) return set(null, '');
    count = null;
    if (out) out.textContent = 'Counting pages…';
    try {
      const n = await callEngine('pageCount', [await fileBytes(file)]);
      if (mine === token) set(n, `This PDF has ${pagesWord(n)}.`);
    } catch (err) {
      if (mine !== token) return;
      const locked = err instanceof EngineError && /ENCRYPTED|PASSWORD/.test(err.code);
      set(null, locked ? 'This PDF is password-protected, so its pages can’t be counted yet.' : '');
    }
  });
  return () => count;
}

/** callEngine, but NOT_CONFIGURED (e.g. no OffscreenCanvas) shows the engine's own message. */
export async function callPlain<M extends keyof PdfEngine>(
  method: M,
  args: Parameters<typeof callEngine<M>>[1],
  onProgress?: Progress,
): Promise<Awaited<ReturnType<PdfEngine[M]>>> {
  try {
    return await callEngine(method, args, onProgress);
  } catch (err) {
    if (err instanceof EngineError && err.code === 'NOT_CONFIGURED')
      throw new ToolInputError(err.message);
    throw err;
  }
}

/** A note paragraph for a result's `extra` area. */
export function note(textContent: string, className = 'result-note'): HTMLParagraphElement {
  const p = document.createElement('p');
  p.className = className;
  p.textContent = textContent;
  return p;
}
