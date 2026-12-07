/**
 * DOM side of the Research Lab reference tools. Pairs with
 * src/components/ReferenceTool.astro. Every piece of text from the user or an
 * API is set with textContent; formatted CSL output goes through
 * tokenizeCslHtml and is rebuilt node by node.
 */
import {
  availableStyles,
  type CheckResult,
  type ExtractedReference,
  type FetchLike,
  type StyleId,
} from '../research';
import { renderCollectionSave } from './collection-ui';
import { callEngine, fileBytes } from './pdf-client';
import {
  authorLine,
  doiUrl,
  entriesFromPages,
  entriesToText,
  FIELD_LABEL,
  type FormattedEntry,
  itemsFor,
  lookUp,
  plural,
  progressText,
  readEntries,
  type Summary,
  summarize,
  tokenizeCslHtml,
  VERDICT_LABEL,
  VERDICT_TONE,
} from './references';
import { describeError, download } from './tool';

/** Most entries checked in one run, to stay polite to the public APIs. */
export const MAX_ENTRIES = 300;

interface TrayElement extends HTMLElement {
  files: File[];
  fail(message: string, detail?: unknown): void;
  clear(): void;
}

export interface OutputContext {
  /** Container for the tool's output; emptied before each call. */
  out: HTMLElement;
  entries: ExtractedReference[];
  /** By entry index. Undefined when lookups were off; holes where a cancel stopped the run. */
  results?: (CheckResult | undefined)[];
  cancelled: boolean;
  /** Name of the PDF the list came from, for download names. */
  source?: string;
  options: FormData;
}

export interface ReferenceToolSetup {
  /** full: record, differences and hints on each row. compact: badge and message only. */
  detail: 'full' | 'compact';
  /** Fill the output area once a run ends. */
  render(ctx: OutputContext): void;
  /** Run straight after a PDF is read when lookups are off (nothing is sent). */
  autoRunLocal?: boolean;
  /** Put the output below the rows (default: above). */
  outputAfterRows?: boolean;
}

// ---------------------------------------------------------------- small DOM helpers

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: { className?: string; text?: string; attrs?: Record<string, string> } = {},
  ...children: (Node | string | null | undefined | false)[]
): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (props.className) node.className = props.className;
  if (props.text !== undefined) node.textContent = props.text;
  for (const [k, v] of Object.entries(props.attrs ?? {})) node.setAttribute(k, v);
  for (const c of children) if (c) node.append(c);
  return node;
}

export function badge(label: string, tone: string): HTMLSpanElement {
  return el('span', { className: 'ref-badge', text: label, attrs: { 'data-tone': tone } });
}

let announcer: HTMLElement | null = null;
/** Say something to screen readers through the polite live region. */
export function announce(text: string) {
  if (!announcer) return;
  announcer.textContent = '';
  // A fresh write makes repeated messages ("Copied") announce again.
  requestAnimationFrame(() => {
    if (announcer) announcer.textContent = text;
  });
}

async function writeClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const ta = el('textarea', { attrs: { readonly: '', 'aria-hidden': 'true' } });
    ta.value = text;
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
}

/** A button that copies text and announces the outcome. */
export function copyButton(
  label: string,
  getText: () => string,
  primary = false,
): HTMLButtonElement {
  const b = el('button', {
    className: primary ? 'btn-action' : 'btn-quiet',
    text: label,
    attrs: { type: 'button' },
  });
  b.addEventListener('click', async () => {
    const ok = await writeClipboard(getText());
    announce(ok ? 'Copied' : "Couldn't copy. Select the text and copy it yourself.");
    if (ok) {
      b.textContent = 'Copied';
      setTimeout(() => {
        b.textContent = label;
      }, 1600);
    }
  });
  return b;
}

/** A button that downloads text as a file. */
export function downloadButton(
  label: string,
  name: () => string,
  type: string,
  getText: () => string,
  primary = false,
): HTMLButtonElement {
  const b = el('button', {
    className: primary ? 'btn-action' : 'btn-quiet',
    text: label,
    attrs: { type: 'button' },
  });
  b.addEventListener('click', () => {
    const file = name();
    download({ name: file, bytes: new TextEncoder().encode(getText()), type });
    announce(`Downloaded ${file}`);
  });
  return b;
}

let selectCount = 0;
/** A labelled style picker. `extra` options come first, e.g. "As written". */
export function styleSelect(
  label: string,
  value: string,
  onChange: (v: string) => void,
  extra: { value: string; label: string }[] = [],
): HTMLLabelElement {
  const id = `ref-style-${++selectCount}`;
  const select = el('select', { attrs: { id, name: id } });
  for (const o of [...extra, ...availableStyles().map((s) => ({ value: s.id, label: s.label }))]) {
    const opt = el('option', { text: o.label, attrs: { value: o.value } });
    if (o.value === value) opt.selected = true;
    select.append(opt);
  }
  select.addEventListener('change', () => onChange(select.value));
  return el('label', { className: 'field ref-field', attrs: { for: id } }, label, select);
}

/** Render formatted entries as a list, rebuilding the CSL HTML with safe nodes. */
export function formattedList(
  entries: FormattedEntry[],
  flag?: (id: string) => string | undefined,
): HTMLOListElement {
  const ol = el('ol', { className: 'ref-formatted', attrs: { role: 'list' } });
  for (const e of entries) {
    const li = el('li');
    const stack: HTMLElement[] = [li];
    for (const t of tokenizeCslHtml(e.html)) {
      const top = stack[stack.length - 1];
      if (t.type === 'text') top.append(document.createTextNode(t.text));
      else if (t.type === 'open') {
        const child = document.createElement(t.tag === 'div' ? 'span' : t.tag);
        if (t.className) child.className = t.className;
        top.append(child);
        stack.push(child);
      } else if (stack.length > 1) stack.pop();
    }
    const note = flag?.(e.id);
    if (note) li.append(badge(note, 'danger'));
    ol.append(li);
  }
  return ol;
}

export const styleLabel = (id: string) => availableStyles().find((s) => s.id === id)?.label ?? id;
export const isStyle = (v: unknown): v is StyleId => availableStyles().some((s) => s.id === v);

// ---------------------------------------------------------------- rows

function row(entry: ExtractedReference, n: number, pending: boolean): HTMLLIElement {
  const li = el('li', { className: 'ref-row' });
  const head = el(
    'div',
    { className: 'ref-row-head' },
    el('span', { className: 'ref-num', text: String(n) }),
  );
  if (pending) head.append(badge('Waiting', 'neutral'));
  li.append(head, el('p', { className: 'ref-original', text: entry.text }));
  return li;
}

function fillRow(li: HTMLLIElement, r: CheckResult, detail: 'full' | 'compact') {
  const tone = VERDICT_TONE[r.verdict];
  li.dataset.tone = tone;
  const head = li.querySelector('.ref-row-head') as HTMLElement;
  head.querySelector('.ref-badge')?.remove();
  head.append(badge(VERDICT_LABEL[r.verdict], tone));
  if (r.confidence !== undefined && detail === 'full') {
    head.append(
      el('span', { className: 'ref-conf', text: `Confidence ${Math.round(r.confidence * 100)}%` }),
    );
  }
  li.append(el('p', { className: 'ref-message', text: r.message }));

  if (r.retraction && r.retraction.status !== 'none') {
    const flagTone = r.retraction.status === 'retracted' ? 'danger' : 'warning';
    const title =
      r.retraction.status === 'retracted'
        ? 'Retraction notice'
        : r.retraction.status === 'expression-of-concern'
          ? 'Expression of concern'
          : r.retraction.status === 'corrected'
            ? 'Correction notice'
            : 'This is a notice';
    li.append(
      el(
        'div',
        { className: 'ref-flag', attrs: { 'data-tone': flagTone } },
        el('strong', { text: `${title}. ` }),
        r.retraction.message,
      ),
    );
  }

  const rec = r.record;
  if (rec && (r.verdict === 'matched' || r.verdict === 'mismatch')) {
    if (detail === 'full') {
      const dl = el('dl', { className: 'ref-record', attrs: { 'aria-label': 'Record found' } });
      const add = (k: string, v: Node | string | undefined) => {
        if (v === undefined || v === '') return;
        dl.append(el('dt', { text: k }), el('dd', {}, v));
      };
      add('Title', rec.title);
      add('Authors', rec.authors.length ? authorLine(rec.authors, 6) : undefined);
      add('Year', rec.year ? String(rec.year) : undefined);
      add('Journal', rec.container);
      add('DOI', rec.doi ? doiLink(rec.doi) : undefined);
      add('Source', rec.source === 'crossref' ? 'Crossref' : 'OpenAlex');
      li.append(dl);
    } else if (rec.doi) {
      li.append(el('p', {}, 'DOI ', doiLink(rec.doi)));
    }
  }

  if (detail === 'full' && r.diffs.length) {
    const table = el('table', { className: 'ref-diffs' });
    table.append(
      el('caption', { text: r.verdict === 'mismatch' ? 'What differs' : 'Small differences' }),
      el(
        'thead',
        {},
        el(
          'tr',
          {},
          ...['Field', 'Your reference', 'Record'].map((h) =>
            el('th', { text: h, attrs: { scope: 'col' } }),
          ),
        ),
      ),
    );
    const body = el('tbody');
    for (const d of r.diffs) {
      body.append(
        el(
          'tr',
          {},
          el('th', { text: FIELD_LABEL[d.field], attrs: { scope: 'row' } }),
          el('td', { text: d.cited || '(none)' }),
          el(
            'td',
            {},
            d.found || '(none)',
            d.note ? el('div', { className: 'ref-note', text: d.note }) : null,
          ),
        ),
      );
    }
    table.append(body);
    li.append(table);
  }

  if (detail === 'full' && r.hints.length) {
    li.append(
      el(
        'ul',
        { className: 'ref-hints', attrs: { 'aria-label': 'Suggestions' } },
        ...r.hints.map((h) => el('li', { text: h })),
      ),
    );
  }
}

function doiLink(doi: string): HTMLAnchorElement {
  return el('a', {
    text: doi,
    attrs: { href: doiUrl(doi), target: '_blank', rel: 'noopener noreferrer' },
  });
}

function markCancelled(li: HTMLLIElement) {
  const head = li.querySelector('.ref-row-head') as HTMLElement;
  head.querySelector('.ref-badge')?.remove();
  head.append(badge('Not checked', 'neutral'));
  li.append(
    el('p', { className: 'ref-message', text: 'Cancelled before this entry was checked.' }),
  );
}

function summaryList(s: Summary, cancelled: boolean): HTMLElement[] {
  const items: HTMLElement[] = [];
  const chip = (n: number, label: string, tone: string) => {
    if (n > 0) items.push(el('li', {}, badge(`${n} ${label}`, tone)));
  };
  chip(s.matched, VERDICT_LABEL.matched.toLowerCase(), 'success');
  chip(s.mismatch, VERDICT_LABEL.mismatch.toLowerCase(), 'warning');
  chip(s.notFound, VERDICT_LABEL['not-found'].toLowerCase(), 'danger');
  chip(s.unchecked, VERDICT_LABEL.unchecked.toLowerCase(), 'neutral');
  chip(
    s.flagged,
    s.flagged === 1 ? 'retraction or correction notice' : 'retraction or correction notices',
    'danger',
  );
  if (cancelled) chip(s.total - s.done, 'not checked', 'neutral');
  return items;
}

export function summarySentence(s: Summary): string {
  const parts = [
    s.matched && `${s.matched} matched`,
    s.mismatch && `${s.mismatch} with details that differ`,
    s.notFound && `${s.notFound} not found`,
    s.unchecked && `${s.unchecked} couldn't be checked`,
    s.flagged && `${plural(s.flagged, 'retraction or correction notice')}`,
  ].filter(Boolean);
  return parts.join(', ');
}

// ---------------------------------------------------------------- controller

export function setupReferenceTool(setup: ReferenceToolSetup) {
  const root = document.querySelector<HTMLElement>('[data-ref-tool]')!;
  const tray = root.querySelector<TrayElement>('specimen-tray');
  const input = root.querySelector<HTMLTextAreaElement>('[data-ref-input]')!;
  const count = root.querySelector<HTMLElement>('[data-ref-count]')!;
  const alertBox = root.querySelector<HTMLElement>('[data-ref-alert]')!;
  const form = root.querySelector<HTMLFormElement>('[data-options]')!;
  const runBtn = root.querySelector<HTMLButtonElement>('[data-run]')!;
  const cancelBtn = root.querySelector<HTMLButtonElement>('[data-cancel]')!;
  const progress = root.querySelector<HTMLElement>('[data-progress]')!;
  const bar = progress.querySelector<HTMLElement>('[data-bar]')!;
  const label = progress.querySelector<HTMLElement>('[data-label]')!;
  const empty = root.querySelector<HTMLElement>('[data-ref-empty]')!;
  const summaryEl = root.querySelector<HTMLElement>('[data-ref-summary]')!;
  const out = root.querySelector<HTMLElement>('[data-ref-output]')!;
  const rows = root.querySelector<HTMLOListElement>('[data-ref-rows]')!;
  const netOn = root.querySelector<HTMLElement>('[data-net-on]')!;
  const netOff = root.querySelector<HTMLElement>('[data-net-off]')!;
  announcer = root.querySelector<HTMLElement>('[data-ref-announce]');
  if (setup.outputAfterRows) rows.after(out);
  // Save to collection sits after the output, outside it, so tools that redraw the output keep it.
  const saveBox = document.createElement('section');
  saveBox.className = 'ref-save';
  saveBox.hidden = true;
  out.after(saveBox);

  const fetchFn = globalThis.fetch.bind(globalThis) as unknown as FetchLike;
  let busy = false;
  let ctrl: AbortController | null = null;
  let source: string | undefined;

  const lookupOn = () =>
    root.dataset.lookup === 'always' || new FormData(form).get('lookup') === 'on';

  const syncNetwork = () => {
    const on = lookupOn();
    netOn.hidden = !on;
    netOff.hidden = on;
  };
  form.addEventListener('change', syncNetwork);
  form.addEventListener('submit', (e) => e.preventDefault());
  syncNetwork();

  const showAlert = (msg: string) => {
    alertBox.textContent = msg;
    alertBox.hidden = false;
  };
  const hideAlert = () => {
    alertBox.hidden = true;
    alertBox.textContent = '';
  };

  let countTimer: ReturnType<typeof setTimeout> | undefined;
  const updateCount = () => {
    const n = readEntries(input.value).length;
    count.textContent = n ? `${plural(n, 'entry', 'entries')} found` : '';
  };
  input.addEventListener('input', () => {
    hideAlert();
    clearTimeout(countTimer);
    countTimer = setTimeout(updateCount, 300);
  });

  const setProgress = (done: number, total: number, text: string) => {
    const pct = total > 0 ? Math.round((done / total) * 100) : 0;
    bar.style.width = `${pct}%`;
    label.textContent = text;
  };

  const setBusy = (b: boolean) => {
    busy = b;
    runBtn.disabled = b;
    input.readOnly = b;
    cancelBtn.hidden = !b || !ctrl;
  };

  cancelBtn.addEventListener('click', () => {
    ctrl?.abort();
    label.textContent = 'Cancelling';
  });

  // A file in the tray fills the box: text files as they are, PDFs via the engine.
  tray?.addEventListener('tray-change', async () => {
    const file = tray.files[0];
    if (!file) return;
    if (busy) ctrl?.abort();
    hideAlert();
    try {
      if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
        input.value = await file.text();
        source = file.name;
        updateCount();
        return;
      }
      progress.hidden = false;
      cancelBtn.hidden = true;
      setProgress(0, 1, 'Reading the PDF on your device');
      const res = await callEngine('extractText', [await fileBytes(file)], (d, t, l) =>
        setProgress(d, t, l ?? 'Reading the PDF on your device'),
      );
      if (res.pages.length > 0 && res.pages.every((p) => !p.hasText)) {
        tray.fail(
          'This PDF has no selectable text, so it may be a scan. Copy the reference list from another copy of the paper and paste it into the box instead.',
        );
        return;
      }
      const entries = entriesFromPages(res.pages.map((p) => p.text));
      if (entries.length === 0) {
        tray.fail(
          "We couldn't find a References or Bibliography heading in this PDF. Copy the reference list from the PDF and paste it into the box instead.",
        );
        return;
      }
      input.value = entriesToText(entries);
      source = file.name;
      updateCount();
      announce(
        `Found ${plural(entries.length, 'entry', 'entries')} in ${file.name}. Check them in the reference list box.`,
      );
      if (setup.autoRunLocal && !lookupOn()) void run();
      else input.focus();
    } catch (err) {
      tray.fail(describeError(err), err);
    } finally {
      if (!busy) progress.hidden = true;
    }
  });

  async function run() {
    if (busy) return;
    hideAlert();
    const text = input.value;
    const entries = readEntries(text);
    if (entries.length === 0) {
      showAlert(
        tray
          ? 'Add references first: paste a reference list into the box, or drop a file above.'
          : 'Add references first: paste a reference list into the box.',
      );
      input.focus();
      return;
    }
    const lookup = lookupOn();
    if (lookup && entries.length > MAX_ENTRIES) {
      showAlert(
        `This list has ${entries.length} entries. Look up at most ${MAX_ENTRIES} at a time: split the list and run each part.`,
      );
      return;
    }

    empty.hidden = true;
    out.hidden = true;
    out.replaceChildren();
    saveBox.hidden = true;
    saveBox.replaceChildren();
    summaryEl.hidden = true;
    rows.replaceChildren(...entries.map((e, i) => row(e, i + 1, lookup)));
    rows.hidden = false;
    const items = rows.children as HTMLCollectionOf<HTMLLIElement>;

    let results: (CheckResult | undefined)[] | undefined;
    let cancelled = false;
    if (lookup) {
      results = new Array(entries.length).fill(undefined);
      ctrl = new AbortController();
      setBusy(true);
      progress.hidden = false;
      setProgress(0, entries.length, progressText(0, entries.length));
      const renderSummary = (final: boolean) => {
        const s = summarize(results ?? [], entries.length);
        const h = el('h3', {
          text: final ? (cancelled ? 'Stopped early' : 'Results') : 'Checking',
        });
        summaryEl.replaceChildren(
          h,
          el('ul', { attrs: { role: 'list' } }, ...summaryList(s, final && cancelled)),
        );
        summaryEl.hidden = false;
        return s;
      };
      renderSummary(false);
      try {
        await lookUp(text, {
          fetch: fetchFn,
          signal: ctrl.signal,
          onResult: (r, done, total) => {
            (results as (CheckResult | undefined)[])[r.index] = r;
            const li = items[r.index];
            if (li) fillRow(li, r, setup.detail);
            setProgress(done, total, progressText(done, total));
            renderSummary(false);
          },
        });
      } catch (err) {
        console.error('[DocifyLab]', err);
        showAlert(
          'The lookup stopped early because Crossref or OpenAlex did not answer. The results so far are below. Try again in a minute.',
        );
      }
      cancelled = ctrl.signal.aborted;
      results.forEach((r, i) => {
        if (!r && items[i]) markCancelled(items[i]);
      });
      const s = renderSummary(true);
      ctrl = null;
      setBusy(false);
      progress.hidden = true;
      announce(
        `${cancelled ? 'Stopped' : 'Finished'}. ${progressText(s.done, s.total)}. ${summarySentence(s)}.`,
      );
    } else {
      announce(`${plural(entries.length, 'entry', 'entries')} ready.`);
    }

    out.replaceChildren();
    setup.render({ out, entries, results, cancelled, source, options: new FormData(form) });
    out.hidden = out.childElementCount === 0;
    renderCollectionSave(saveBox, itemsFor(entries, results));
  }

  runBtn.addEventListener('click', () => void run());
}
