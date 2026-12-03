/**
 * Client glue shared by the Research Methods calculators (form + results
 * layout from CalcShell.astro and CalcReport.astro): reading and validating
 * form values, showing inline errors, recalculating on input, rendering the
 * working, and copying with an announcement.
 *
 * Everything user-supplied is written with textContent or text nodes, never
 * innerHTML.
 */
import { type Formatted, type Step, toHtml } from '../methods';
import { BAD_INPUT, type FieldErrors, type Raw } from './calc-input';

export function debounce<A extends unknown[]>(fn: (...args: A) => void, ms: number) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const wrapped = (...args: A) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
  wrapped.cancel = () => clearTimeout(timer);
  return wrapped;
}

type Child = Node | string | null | undefined | false;

/** Create an element with attributes and children (strings become text nodes). */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Record<string, string | boolean | undefined> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === false) continue;
    if (k === 'class') el.className = String(v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children) if (c) el.append(c);
  return el;
}

/** APA segments as DOM nodes: <i> for italics, <sub> for subscripts. */
export function renderFormatted(f: Formatted): DocumentFragment {
  const frag = document.createDocumentFragment();
  for (const s of f.segments) {
    let node: Node = document.createTextNode(s.text);
    if (s.sub) {
      const sub = document.createElement('sub');
      sub.append(node);
      node = sub;
    }
    if (s.italic) {
      const i = document.createElement('i');
      i.append(node);
      node = i;
    }
    frag.append(node);
  }
  return frag;
}

// ---------------------------------------------------------------- copying

export interface CopyPayload {
  text: string;
  /** When given, copied as rich text alongside the plain text. */
  html?: string;
}

function legacyCopy(text: string): boolean {
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.position = 'fixed';
  ta.style.opacity = '0';
  document.body.append(ta);
  ta.select();
  let ok = false;
  try {
    ok = document.execCommand('copy');
  } catch {
    ok = false;
  }
  ta.remove();
  return ok;
}

/** Copy text (and optionally HTML) to the clipboard, falling back to plain text. */
export async function copyToClipboard({ text, html }: CopyPayload): Promise<boolean> {
  if (html && typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
    try {
      await navigator.clipboard.write([
        new ClipboardItem({
          'text/html': new Blob([html], { type: 'text/html' }),
          'text/plain': new Blob([text], { type: 'text/plain' }),
        }),
      ]);
      return true;
    } catch {
      // Fall through to plain text.
    }
  }
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to the legacy path.
    }
  }
  return legacyCopy(text);
}

/** Polite status region used to announce "Copied" (CalcShell renders one). */
function statusRegion(): HTMLElement | null {
  return document.querySelector<HTMLElement>('[data-copy-status]');
}

export function announce(message: string) {
  const region = statusRegion();
  if (!region) return;
  region.textContent = '';
  // A fresh text change makes screen readers announce the same message twice in a row.
  requestAnimationFrame(() => {
    region.textContent = message;
  });
}

/** Wire a Copy button. The label switches to "Copied" briefly and the status region announces it. */
export function bindCopy(button: HTMLButtonElement, get: () => CopyPayload | string | null) {
  const original = button.textContent ?? 'Copy';
  let timer: ReturnType<typeof setTimeout> | undefined;
  button.addEventListener('click', async () => {
    const payload = get();
    if (!payload) return;
    const ok = await copyToClipboard(typeof payload === 'string' ? { text: payload } : payload);
    clearTimeout(timer);
    button.textContent = ok ? 'Copied' : 'Copy failed';
    announce(ok ? 'Copied' : 'Copy failed. Select the text and copy it yourself.');
    timer = setTimeout(() => {
      button.textContent = original;
    }, 2000);
  });
}

export function formattedPayload(f: Formatted): CopyPayload {
  return { text: f.text, html: toHtml(f) };
}

// ------------------------------------------------------------------ forms

type FieldEl = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

function fields(form: HTMLFormElement): FieldEl[] {
  return Array.from(form.elements).filter(
    (el): el is FieldEl =>
      (el instanceof HTMLInputElement ||
        el instanceof HTMLSelectElement ||
        el instanceof HTMLTextAreaElement) &&
      el.name !== '',
  );
}

/** Values of the enabled fields, by name. Unchecked boxes are left out; unparseable numbers are BAD_INPUT. */
export function readForm(form: HTMLFormElement): Raw {
  const raw: Raw = {};
  for (const el of fields(form)) {
    if (el.disabled) continue;
    if (el instanceof HTMLInputElement) {
      if ((el.type === 'radio' || el.type === 'checkbox') && !el.checked) continue;
      if (el.type === 'number' && el.validity.badInput) {
        raw[el.name] = BAD_INPUT;
        continue;
      }
      if (el.type === 'file') continue;
    }
    raw[el.name] = el.value;
  }
  return raw;
}

/**
 * Show only the groups marked `data-for` that list `key` (space-separated),
 * and disable the fields inside hidden groups so they are not read.
 */
export function showGroups(root: ParentNode, key: string) {
  for (const group of root.querySelectorAll<HTMLElement>('[data-for]')) {
    const show = (group.dataset.for ?? '').split(/\s+/).includes(key);
    group.hidden = !show;
    for (const el of group.querySelectorAll<FieldEl>('input, select, textarea'))
      el.disabled = !show;
  }
}

function errorEl(el: FieldEl): HTMLElement | null {
  return el.id ? document.getElementById(`${el.id}-error`) : null;
}

/**
 * Show inline errors next to fields. While typing (`submitted` false) empty
 * required fields stay quiet; on submit every error shows, errors get
 * role="alert" and focus moves to the first invalid field.
 */
export function showErrors(
  form: HTMLFormElement,
  errors: FieldErrors,
  { submitted, missing = [] }: { submitted: boolean; missing?: string[] },
) {
  let first: FieldEl | null = null;
  for (const el of fields(form)) {
    const box = errorEl(el);
    if (!box) continue;
    const msg = errors[el.name];
    const quiet = !submitted && missing.includes(el.name);
    const visible = !el.disabled && !!msg && !quiet;
    box.textContent = visible ? (msg as string) : '';
    box.hidden = !visible;
    if (submitted && visible) box.setAttribute('role', 'alert');
    else box.removeAttribute('role');
    if (visible) el.setAttribute('aria-invalid', 'true');
    else el.removeAttribute('aria-invalid');
    if (visible && !first) first = el;
  }
  const formBox = form.querySelector<HTMLElement>('[data-form-error]');
  if (formBox) {
    const msg = errors._form;
    formBox.textContent = msg ?? '';
    formBox.hidden = !msg;
    if (submitted && msg) formBox.setAttribute('role', 'alert');
    else formBox.removeAttribute('role');
  }
  if (submitted && first) (first as FieldEl).focus();
}

/** Recalculate on input (debounced) and on submit. Runs once at start. */
export function bindCalc(form: HTMLFormElement, run: (submitted: boolean) => void, delay = 250) {
  const live = debounce(() => run(false), delay);
  form.addEventListener('input', live);
  form.addEventListener('change', live);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    live.cancel();
    run(true);
  });
  run(false);
}

// -------------------------------------------------------------- reporting

/** The working as an ordered list: label, formula, substitution and result (mono), note. */
export function renderSteps(list: HTMLOListElement, steps: Step[]) {
  list.replaceChildren(
    ...steps.map((s) =>
      h(
        'li',
        { class: 'calc-step' },
        h('p', { class: 'calc-step-label' }, s.label),
        h(
          'dl',
          { class: 'calc-step-math' },
          h('dt', {}, 'Formula'),
          h('dd', {}, s.formula),
          s.substituted !== s.formula && h('dt', {}, 'With your values'),
          s.substituted !== s.formula && h('dd', {}, s.substituted),
          h('dt', {}, 'Result'),
          h('dd', {}, s.result),
        ),
        s.note && h('p', { class: 'calc-step-note' }, s.note),
      ),
    ),
  );
}

export function renderList(list: HTMLElement, items: string[]) {
  list.replaceChildren(...items.map((t) => h('li', {}, t)));
}

export interface Report {
  steps: Step[];
  methodsSentence: string;
  citations: string[];
  warnings: string[];
}

/** Fill the containers rendered by CalcReport.astro inside `root`. */
export function renderReport(root: ParentNode, report: Report) {
  const q = <T extends HTMLElement>(sel: string) => root.querySelector<T>(sel);
  const methods = q<HTMLElement>('[data-methods]');
  if (methods) methods.textContent = report.methodsSentence;
  const steps = q<HTMLOListElement>('[data-steps]');
  if (steps) renderSteps(steps, report.steps);
  const cites = q<HTMLElement>('[data-citations]');
  if (cites) renderList(cites, report.citations);
  const warnBox = q<HTMLElement>('[data-warnings-box]');
  const warns = q<HTMLElement>('[data-warnings]');
  if (warns) renderList(warns, report.warnings);
  if (warnBox) warnBox.hidden = report.warnings.length === 0;
}

/** Wire the Copy button next to the methods sentence. */
export function bindMethodsCopy(root: ParentNode) {
  const btn = root.querySelector<HTMLButtonElement>('[data-copy-methods]');
  const methods = root.querySelector<HTMLElement>('[data-methods]');
  if (btn && methods) bindCopy(btn, () => methods.textContent || null);
}

/**
 * Show the results, or the placeholder when the form has errors.
 * `[data-results]` holds the output; `[data-empty]` the message shown instead.
 */
export function setResultsVisible(root: ParentNode, visible: boolean) {
  const body = root.querySelector<HTMLElement>('[data-results]');
  const empty = root.querySelector<HTMLElement>('[data-empty]');
  if (body) body.hidden = !visible;
  if (empty) empty.hidden = visible;
}
