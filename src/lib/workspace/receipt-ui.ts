/**
 * The receipt block under a checking tool's result: the file's SHA-256 and size, an opt-in for the
 * file name, and save (IndexedDB, this device only) or download as JSON or PDF.
 */
import { formatBytes } from '../bytes';
import { buildReceipt, receiptFileName, receiptJson, withFileName } from '../local/receipts';
import { LocalLimitError, type ReceiptRecord } from '../local/records';
import { saveReceipt } from '../local/storage';
import { download } from './tool';

export interface ReceiptSource {
  tool: string;
  toolName: string;
  file: { name: string; bytes: Uint8Array | ArrayBuffer };
  result: Record<string, unknown>;
}

let uid = 0;
const make = <K extends keyof HTMLElementTagNameMap>(tag: K, className = '', text?: string) => {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
};

/**
 * Works out the hash, then builds the block complete (so the result's live region doesn't read
 * the hash out when it arrives). Returns null when a receipt can't be made in this browser.
 */
export async function receiptBlock(src: ReceiptSource): Promise<HTMLElement | null> {
  let base: ReceiptRecord;
  try {
    base = await buildReceipt({
      tool: src.tool,
      bytes: src.file.bytes,
      fileName: src.file.name,
      result: src.result,
    });
  } catch (err) {
    console.error('[DocifyLab] receipt', err);
    return null;
  }
  const id = `rcpt-${++uid}`;
  const box = make('section', 'receipt');
  box.setAttribute('aria-labelledby', `${id}-h`);
  const h = make('h3', 'receipt-title', 'Receipt for this check');
  h.id = `${id}-h`;
  const intro = make(
    'p',
    'receipt-note',
    'A record of what this check reported, tied to the file by its SHA-256 fingerprint. It holds the counts above, never the file’s text or anything found in it.',
  );
  const facts = make('dl', 'receipt-facts');
  const hashDd = make('dd', 'receipt-hash', base.file_sha256);
  facts.append(
    make('dt', '', 'SHA-256'),
    hashDd,
    make('dt', '', 'Size'),
    make('dd', '', formatBytes(src.file.bytes.byteLength)),
  );

  const nameLabel = make('label', 'choice');
  const nameBox = make('input');
  nameBox.type = 'checkbox';
  nameBox.setAttribute('aria-describedby', `${id}-name-help`);
  nameLabel.append(nameBox, 'Include file name');
  const nameHelp = make(
    'p',
    'receipt-note',
    'Off by default: file names can be sensitive, and you may want to share the receipt.',
  );
  nameHelp.id = `${id}-name-help`;

  const actions = make('div', 'receipt-actions');
  const saveBtn = make('button', 'btn-quiet', 'Save receipt');
  const jsonBtn = make('button', 'btn-quiet', 'Download receipt (JSON)');
  const pdfBtn = make('button', 'btn-quiet', 'Download receipt (PDF)');
  for (const b of [saveBtn, jsonBtn, pdfBtn]) b.type = 'button';
  actions.append(saveBtn, jsonBtn, pdfBtn);
  const status = make('p', 'receipt-status');
  status.setAttribute('role', 'status');

  box.append(h, intro, facts, nameLabel, nameHelp, actions, status);

  const current = (): ReceiptRecord => withFileName(base, nameBox.checked ? src.file.name : null);

  nameBox.addEventListener('change', () => {
    if (status.dataset.saved) {
      status.replaceChildren('Save again to update the saved receipt.');
      delete status.dataset.saved;
    }
  });

  saveBtn.addEventListener('click', async () => {
    saveBtn.disabled = true;
    try {
      await saveReceipt(current());
      status.dataset.saved = '';
      const link = make('a', '', 'See saved receipts');
      link.href = '/saved#receipts';
      link.target = '_top';
      status.replaceChildren('Saved on this device. ', link);
    } catch (err) {
      console.error('[DocifyLab]', err);
      status.textContent =
        err instanceof LocalLimitError
          ? err.message
          : 'The receipt couldn’t be saved on this device.';
    } finally {
      saveBtn.disabled = false;
    }
  });

  jsonBtn.addEventListener('click', () => {
    const r = current();
    download({
      name: receiptFileName(r, 'json'),
      bytes: new TextEncoder().encode(receiptJson(r)),
      type: 'application/json',
    });
  });

  pdfBtn.addEventListener('click', async () => {
    pdfBtn.disabled = true;
    try {
      const { receiptPdf } = await import('../local/receipt-pdf');
      const r = current();
      download({
        name: receiptFileName(r, 'pdf'),
        bytes: await receiptPdf(r, src.toolName),
        type: 'application/pdf',
      });
    } catch (err) {
      console.error('[DocifyLab]', err);
      status.textContent = 'The PDF receipt couldn’t be made.';
    } finally {
      pdfBtn.disabled = false;
    }
  });

  return box;
}
