/**
 * The /saved page: lists what this browser keeps (presets, receipts, collections), with download,
 * rename and delete, plus backup, restore, reference import and "delete everything". Everything is
 * read from and written to this device only; nothing here makes a network request.
 */
import { formatBytes } from '../bytes';
import {
  collectionBibtex,
  collectionFileName,
  collectionJson,
  newCollection,
  parseReferenceFile,
  renameCollection,
} from './collections';
import { mergeCollections, mergePresets, mergeReceipts, outcomeLine } from './merge';
import { receiptFileName, receiptJson, resultLines, toolName, utcLabel } from './receipts';
import {
  CAPS,
  type CollectionRecord,
  LocalLimitError,
  type PresetRecord,
  type ReceiptRecord,
} from './records';
import {
  idbClear,
  idbDelete,
  idbPut,
  listCollections,
  listReceipts,
  loadPresets,
  PRESETS_KEY,
  saveCollection,
  storePresets,
} from './storage';
import { makeBundle, parseBundle } from './validate';

const MAX_IMPORT_BYTES = 50 * 1024 * 1024;
const RECEIPTS_PAGE = 100;

const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text?: string) => {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
};

function button(text: string, label?: string, className = 'btn-quiet'): HTMLButtonElement {
  const b = make('button', className, text);
  b.type = 'button';
  if (label) b.setAttribute('aria-label', label);
  return b;
}

function saveFile(name: string, data: Uint8Array | string, type: string) {
  const blob = new Blob([data as BlobPart], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

const dateLabel = (iso: string) =>
  new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });

const plural = (n: number, one: string, many = `${one}s`) =>
  `${n.toLocaleString('en')} ${n === 1 ? one : many}`;

/** Our own errors (plain Error and LocalLimitError) carry user-facing messages; others get the fallback. */
const message = (err: unknown, fallback: string) =>
  err instanceof LocalLimitError || (err instanceof Error && err.constructor === Error)
    ? err.message
    : fallback;

export function setupSavedPage(root: HTMLElement): void {
  const names: Record<string, string> = JSON.parse(root.dataset.toolNames ?? '{}');
  const nameOf = (slug: string) => names[slug] ?? toolName(slug);
  const q = <T extends HTMLElement>(sel: string) => root.querySelector<T>(sel)!;
  const presetsEl = q('[data-presets]');
  const receiptsEl = q('[data-receipts]');
  const collectionsEl = q('[data-collections]');
  const errorEl = q('[data-saved-error]');
  let receiptsShown = RECEIPTS_PAGE;

  const showError = (text: string) => {
    errorEl.textContent = text;
    errorEl.hidden = false;
  };
  const focusHeading = (id: string) => root.querySelector<HTMLElement>(`#${id}`)?.focus();
  const empty = (text: string) => make('p', 'saved-empty', text);

  // ------------------------------------------------------------ presets

  function renderPresets() {
    const list = loadPresets();
    if (list.length === 0) {
      presetsEl.replaceChildren(
        empty('No saved settings yet. In a tool, use “Save these settings as” under its options.'),
      );
      return;
    }
    const byTool = new Map<string, PresetRecord[]>();
    for (const p of list) byTool.set(p.tool, [...(byTool.get(p.tool) ?? []), p]);
    const groups = [...byTool.entries()].sort(([a], [b]) => nameOf(a).localeCompare(nameOf(b)));
    presetsEl.replaceChildren(
      make('p', 'saved-meta', `${plural(list.length, 'set')} of ${CAPS.presets}`),
      ...groups.map(([tool, items]) => {
        const g = make('div', 'saved-group');
        const h = make('h3');
        const a = make('a', '', nameOf(tool));
        a.href = `/${tool}`;
        h.append(a);
        const ul = make('ul', 'saved-list');
        for (const p of items.sort((x, y) => x.name.localeCompare(y.name))) {
          const li = make('li');
          const head = make('div', 'saved-item-head');
          head.append(
            make('span', 'saved-item-name', p.name),
            make('span', 'saved-meta', `Updated ${dateLabel(p.updated_at)}`),
          );
          const del = button('Delete', `Delete saved settings “${p.name}” for ${nameOf(tool)}`);
          del.addEventListener('click', () => {
            try {
              storePresets(loadPresets().filter((x) => !(x.tool === p.tool && x.name === p.name)));
              renderPresets();
              focusHeading('presets-h');
            } catch (err) {
              showError(message(err, 'These settings couldn’t be deleted.'));
            }
          });
          const actions = make('div', 'saved-actions');
          actions.append(del);
          li.append(head, actions);
          ul.append(li);
        }
        g.append(h, ul);
        return g;
      }),
    );
  }

  // ------------------------------------------------------------ receipts

  async function downloadReceiptPdf(r: ReceiptRecord) {
    const { receiptPdf } = await import('./receipt-pdf');
    saveFile(receiptFileName(r, 'pdf'), await receiptPdf(r, nameOf(r.tool)), 'application/pdf');
  }

  async function renderReceipts() {
    let list: ReceiptRecord[];
    try {
      list = await listReceipts();
    } catch (err) {
      receiptsEl.replaceChildren(
        empty(message(err, 'Saved receipts couldn’t be read in this browser.')),
      );
      return;
    }
    if (list.length === 0) {
      receiptsEl.replaceChildren(
        empty(
          'No saved receipts yet. Checking tools, such as Check PDF redaction, offer “Save receipt” under their result.',
        ),
      );
      return;
    }
    const ul = make('ul', 'saved-list');
    for (const r of list.slice(0, receiptsShown)) {
      const li = make('li');
      const head = make('div', 'saved-item-head');
      head.append(
        make('span', 'saved-item-name', nameOf(r.tool)),
        make('span', 'saved-meta', utcLabel(r.created_at)),
      );
      const meta = make(
        'p',
        'saved-meta',
        [
          formatBytes(r.file_size),
          `SHA-256 ${r.file_sha256.slice(0, 12)}…${r.file_sha256.slice(-4)}`,
          r.file_name ?? '',
        ]
          .filter(Boolean)
          .join(' · '),
      );
      meta.title = r.file_sha256;
      const details = make('details');
      details.append(make('summary', '', 'What the tool reported'));
      const lines = make('ul');
      for (const line of resultLines(r.result)) lines.append(make('li', '', line));
      const full = make('li', '', `SHA-256: ${r.file_sha256}`);
      full.className = 'saved-meta';
      lines.append(full, make('li', 'saved-meta', `Tool version: ${r.tool_version}`));
      details.append(lines);
      const label = `${nameOf(r.tool)} receipt from ${utcLabel(r.created_at)}`;
      const json = button('JSON', `Download ${label} as JSON`);
      json.addEventListener('click', () =>
        saveFile(receiptFileName(r, 'json'), receiptJson(r), 'application/json'),
      );
      const pdf = button('PDF', `Download ${label} as PDF`);
      pdf.addEventListener('click', () => {
        pdf.disabled = true;
        downloadReceiptPdf(r)
          .catch((err) => {
            console.error('[DocifyLab]', err);
            showError('The PDF receipt couldn’t be made.');
          })
          .finally(() => {
            pdf.disabled = false;
          });
      });
      const del = button('Delete', `Delete ${label}`);
      del.addEventListener('click', async () => {
        try {
          await idbDelete('receipts', r.id);
          await renderReceipts();
          focusHeading('receipts-h');
        } catch (err) {
          showError(message(err, 'The receipt couldn’t be deleted.'));
        }
      });
      const actions = make('div', 'saved-actions');
      actions.append(json, pdf, del);
      li.append(head, meta, details, actions);
      ul.append(li);
    }
    const parts: Node[] = [
      make(
        'p',
        'saved-meta',
        `${plural(list.length, 'receipt')} of ${CAPS.receipts.toLocaleString('en')}, newest first`,
      ),
      ul,
    ];
    if (list.length > receiptsShown) {
      const more = button(
        `Show ${Math.min(RECEIPTS_PAGE, list.length - receiptsShown)} more`,
        undefined,
        'btn-quiet saved-more',
      );
      more.addEventListener('click', async () => {
        const first = receiptsShown;
        receiptsShown += RECEIPTS_PAGE;
        await renderReceipts();
        receiptsEl
          .querySelectorAll<HTMLElement>('.saved-list > li')
          [first]?.querySelector<HTMLElement>('summary')
          ?.focus();
      });
      parts.push(more);
    }
    receiptsEl.replaceChildren(...parts);
  }

  // ------------------------------------------------------------ collections

  async function renderCollections() {
    let list: CollectionRecord[];
    try {
      list = await listCollections();
    } catch (err) {
      collectionsEl.replaceChildren(
        empty(message(err, 'Saved collections couldn’t be read in this browser.')),
      );
      return;
    }
    if (list.length === 0) {
      collectionsEl.replaceChildren(
        empty(
          'No collections yet. The reference tools (Check references, PDF to BibTeX and others) offer “Save to collection” under their result, or import a .bib file below.',
        ),
      );
      return;
    }
    const ul = make('ul', 'saved-list');
    for (const c of list) {
      const li = make('li');
      const head = make('div', 'saved-item-head');
      const nameEl = make('span', 'saved-item-name', c.name);
      head.append(
        nameEl,
        make(
          'span',
          'saved-meta',
          `${plural(c.csl_json.length, 'entry', 'entries')} · updated ${dateLabel(c.updated_at)}`,
        ),
      );

      const json = button('Export CSL-JSON', `Export “${c.name}” as CSL-JSON`);
      json.addEventListener('click', () =>
        saveFile(
          collectionFileName(c, 'json'),
          collectionJson(c),
          'application/vnd.citationstyles.csl+json',
        ),
      );
      const bib = button('Export BibTeX', `Export “${c.name}” as BibTeX`);
      bib.addEventListener('click', async () => {
        bib.disabled = true;
        try {
          saveFile(
            collectionFileName(c, 'bib'),
            await collectionBibtex(c),
            'application/x-bibtex;charset=utf-8',
          );
        } catch (err) {
          console.error('[DocifyLab]', err);
          showError('This collection couldn’t be written as BibTeX.');
        } finally {
          bib.disabled = false;
        }
      });
      const rename = button('Rename', `Rename “${c.name}”`);
      const del = button('Delete', `Delete collection “${c.name}”`);
      del.addEventListener('click', async () => {
        try {
          await idbDelete('collections', c.id);
          await renderCollections();
          focusHeading('collections-h');
        } catch (err) {
          showError(message(err, 'The collection couldn’t be deleted.'));
        }
      });
      const actions = make('div', 'saved-actions');
      actions.append(json, bib, rename, del);

      const form = make('div', 'saved-rename');
      form.hidden = true;
      const lab = make('label');
      lab.append('New name');
      const input = make('input');
      input.type = 'text';
      input.maxLength = 80;
      input.value = c.name;
      lab.append(input);
      const ok = button('Save name');
      const cancel = button('Cancel');
      const renameStatus = make('p', 'saved-status');
      renameStatus.setAttribute('role', 'status');
      form.append(lab, ok, cancel);
      rename.addEventListener('click', () => {
        form.hidden = false;
        actions.hidden = true;
        input.focus();
        input.select();
      });
      const close = () => {
        form.hidden = true;
        actions.hidden = false;
        rename.focus();
      };
      cancel.addEventListener('click', close);
      const doRename = async () => {
        try {
          await saveCollection(renameCollection(c, input.value));
          await renderCollections();
          focusHeading('collections-h');
        } catch (err) {
          renameStatus.textContent = message(err, 'The collection couldn’t be renamed.');
        }
      };
      ok.addEventListener('click', () => void doRename());
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') void doRename();
        if (e.key === 'Escape') close();
      });
      li.append(head, actions, form, renameStatus);
      ul.append(li);
    }
    collectionsEl.replaceChildren(
      make('p', 'saved-meta', `${plural(list.length, 'collection')} of ${CAPS.collections}`),
      ul,
    );
  }

  // ------------------------------------------------------------ backup and restore

  const exportBtn = q<HTMLButtonElement>('[data-export]');
  const exportStatus = q('[data-export-status]');
  exportBtn.addEventListener('click', async () => {
    try {
      const [receipts, collections] = await Promise.all([listReceipts(), listCollections()]);
      const bundle = makeBundle({ presets: loadPresets(), receipts, collections });
      saveFile(
        `docifylab-backup-${bundle.exported_at.slice(0, 10)}.json`,
        `${JSON.stringify(bundle, null, 2)}\n`,
        'application/json',
      );
      exportStatus.textContent = `Backup made: ${plural(bundle.presets.length, 'saved setting')}, ${plural(receipts.length, 'receipt')}, ${plural(collections.length, 'collection')}.`;
    } catch (err) {
      exportStatus.textContent = message(err, 'The backup couldn’t be made.');
    }
  });

  const importInput = q<HTMLInputElement>('[data-import]');
  const importStatus = q('[data-import-status]');
  importInput.addEventListener('change', async () => {
    const file = importInput.files?.[0];
    importInput.value = '';
    if (!file) return;
    importStatus.textContent = 'Reading the backup…';
    try {
      if (file.size > MAX_IMPORT_BYTES)
        throw new Error('This file is larger than 50 MB, too large to be a DocifyLab backup.');
      const parsed = parseBundle(await file.text());

      const presetOut = mergePresets(loadPresets(), parsed.presets);
      if (presetOut.added || presetOut.updated) storePresets(presetOut.list);

      const oldReceipts = await listReceipts();
      const receiptOut = mergeReceipts(oldReceipts, parsed.receipts);
      const keepR = new Set(oldReceipts);
      for (const r of receiptOut.list) if (!keepR.has(r)) await idbPut('receipts', r);

      const oldCollections = await listCollections();
      const colOut = mergeCollections(oldCollections, parsed.collections);
      const keepC = new Set(oldCollections);
      for (const c of colOut.list) if (!keepC.has(c)) await idbPut('collections', c);

      const lines = [
        outcomeLine('Saved settings', presetOut, CAPS.presets),
        outcomeLine('Receipts', receiptOut, CAPS.receipts),
        outcomeLine('Collections', colOut, CAPS.collections),
      ];
      importStatus.replaceChildren(`Restored from ${file.name}. ${lines.join(' ')}`);
      if (parsed.rejected.length) {
        importStatus.append(
          ` ${plural(parsed.rejected.length, 'item')} in the file didn’t pass the checks and ${parsed.rejected.length === 1 ? 'was' : 'were'} left out:`,
        );
        const ul = make('ul');
        for (const r of parsed.rejected.slice(0, 5)) ul.append(make('li', '', r));
        if (parsed.rejected.length > 5)
          ul.append(make('li', '', `and ${parsed.rejected.length - 5} more`));
        importStatus.append(ul);
      }
      renderPresets();
      await Promise.all([renderReceipts(), renderCollections()]);
    } catch (err) {
      console.error('[DocifyLab]', err);
      importStatus.textContent = message(err, 'This backup couldn’t be restored.');
    }
  });

  const refName = q<HTMLInputElement>('[data-ref-name]');
  const refInput = q<HTMLInputElement>('[data-ref-import]');
  const refStatus = q('[data-ref-status]');
  refInput.addEventListener('change', async () => {
    const file = refInput.files?.[0];
    refInput.value = '';
    if (!file) return;
    refStatus.textContent = 'Reading the file…';
    try {
      if (file.size > MAX_IMPORT_BYTES) throw new Error('This file is larger than 50 MB.');
      const items = await parseReferenceFile(await file.text(), file.name);
      const existing = await listCollections();
      const name =
        refName.value.trim() || file.name.replace(/\.[^.]+$/, '') || 'Imported references';
      const c = newCollection(name, items, existing.length);
      await saveCollection(c);
      const dup = items.length - c.csl_json.length;
      refStatus.textContent = `Made the collection “${c.name}” with ${plural(c.csl_json.length, 'entry', 'entries')}${dup ? ` (${plural(dup, 'duplicate')} left out)` : ''}.`;
      refName.value = '';
      await renderCollections();
    } catch (err) {
      console.error('[DocifyLab]', err);
      refStatus.textContent = message(err, 'These references couldn’t be imported.');
    }
  });

  const wipe = q<HTMLButtonElement>('[data-wipe]');
  const confirmBox = q('[data-wipe-confirm]');
  const summary = q('[data-wipe-summary]');
  const wipeStatus = q('[data-wipe-status]');
  wipe.addEventListener('click', async () => {
    let r = 0;
    let c = 0;
    try {
      [r, c] = await Promise.all([
        listReceipts().then((x) => x.length),
        listCollections().then((x) => x.length),
      ]);
    } catch {
      // Counts unknown; the confirmation still works.
    }
    const p = loadPresets().length;
    summary.textContent = `Delete ${plural(p, 'saved setting')}, ${plural(r, 'receipt')} and ${plural(c, 'collection')} from this browser? This can’t be undone.`;
    wipeStatus.textContent = '';
    confirmBox.hidden = false;
    wipe.hidden = true;
    summary.focus();
  });
  const closeConfirm = () => {
    confirmBox.hidden = true;
    wipe.hidden = false;
    wipe.focus();
  };
  q('[data-wipe-no]').addEventListener('click', closeConfirm);
  q('[data-wipe-yes]').addEventListener('click', async () => {
    try {
      storePresets([]);
      await idbClear('receipts');
      await idbClear('collections');
      wipeStatus.textContent = 'Everything saved on this device has been deleted.';
    } catch (err) {
      wipeStatus.textContent = message(
        err,
        'Not everything could be deleted. Clear this site’s data in your browser settings instead.',
      );
    }
    closeConfirm();
    renderPresets();
    await Promise.all([renderReceipts(), renderCollections()]);
  });

  // Other tabs (a tool saving settings) change the presets list.
  addEventListener('storage', (e) => {
    if (e.key === null || e.key === PRESETS_KEY) renderPresets();
  });

  renderPresets();
  void renderReceipts();
  void renderCollections();
}
