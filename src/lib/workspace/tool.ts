/**
 * Client glue shared by every file tool in a workspace page:
 * enables the run button, shows progress, renders results with download
 * buttons, and turns errors into plain language in the tray.
 */
import { formatBytes } from '../bytes';
import { EngineError, type Progress } from './pdf-client';
import { receiptBlock } from './receipt-ui';
import { setupSavedSettings, workspaceTool } from './saved-settings';

export interface OutputFile {
  name: string;
  bytes: Uint8Array;
  type: string;
}

export interface ToolResult {
  /** e.g. "Merged 3 PDFs" */
  title: string;
  /** e.g. "12 pages · 2.4 MB" */
  detail?: string;
  files: OutputFile[];
  /** When there are several files, offer them as one ZIP with this name. */
  zipName?: string;
  /** Extra content (text preview, notes) shown above the downloads. */
  extra?: Node;
  /** Focused once the result shows (give it tabindex="-1"). Default: the primary download. */
  focus?: HTMLElement;
  /**
   * Checking tools: offer a receipt of this result (counts only, never text or found values).
   * The receipt identifies the first input file by SHA-256 and size, or `file` when given.
   */
  receipt?: { result: Record<string, unknown>; file?: { name: string; bytes: Uint8Array } };
}

export interface RunContext {
  progress: Progress;
  /** Values of the options form, by input name. Checkboxes are "on" or absent. */
  options: FormData;
}

interface TrayElement extends HTMLElement {
  files: File[];
  fail(message: string, detail?: unknown): void;
  clear(): void;
}

export interface ToolSetup {
  /** Minimum files before the run button enables (default 1). */
  minFiles?: number;
  run(files: File[], ctx: RunContext): Promise<ToolResult>;
}

const MESSAGES: Record<string, string> = {
  WRONG_PASSWORD: "That password doesn't open this PDF. Check it and try again.",
  PASSWORD_REQUIRED: 'This PDF is password-protected. Enter its password in the options and try again.',
  ENCRYPTED: 'This PDF is password-protected. Remove the password with Unlock PDF first, then try again.',
  NOT_ENCRYPTED: "This PDF isn't password-protected, so there's nothing to unlock.",
  INVALID_PDF: "This file couldn't be opened as a PDF. It may be damaged. Try another file, or re-export it from the app that made it.",
  UNSUPPORTED_IMAGE: "One of the images is in a format this tool can't read. Use JPG, PNG or WebP.",
  EMPTY_INPUT: 'Add at least one file first.',
};

/** Plain-language message for an error from the engine or a tool. */
export function describeError(err: unknown): string {
  if (err instanceof EngineError) {
    if (MESSAGES[err.code]) return MESSAGES[err.code];
    // Range and option errors carry precise, user-facing messages from the engine.
    if (err.code === 'INVALID_RANGE' || err.code === 'INVALID_OPTION') return err.message;
  }
  if (err instanceof ToolInputError) return err.message;
  return "Something went wrong while working on this file. Your file wasn't changed. Try again, or try another file.";
}

/** Throw from a tool's run() for input problems the user can fix; the message is shown as is. */
export class ToolInputError extends Error {}

export function download(file: OutputFile) {
  const url = URL.createObjectURL(new Blob([file.bytes as Uint8Array<ArrayBuffer>], { type: file.type }));
  const a = document.createElement('a');
  a.href = url;
  a.download = file.name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** Replace the extension of a file name, e.g. ("report.pdf", "-merged.pdf"). */
export function rename(name: string, suffix: string): string {
  return name.replace(/\.[^.]+$/, '') + suffix;
}

export function setupTool(setup: ToolSetup) {
  const root = document.querySelector<HTMLElement>('[data-tool-shell]')!;
  const tray = root.querySelector<TrayElement>('specimen-tray')!;
  const runBtn = root.querySelector<HTMLButtonElement>('[data-run]')!;
  const form = root.querySelector<HTMLFormElement>('[data-options]')!;
  const progress = root.querySelector<HTMLElement>('[data-progress]')!;
  const bar = progress.querySelector<HTMLElement>('[data-bar]')!;
  const label = progress.querySelector<HTMLElement>('[data-label]')!;
  const result = root.querySelector<HTMLElement>('[data-result]')!;
  const min = setup.minFiles ?? 1;
  let busy = false;

  const sync = () => {
    runBtn.disabled = busy || tray.files.length < min;
    const hint = root.querySelector<HTMLElement>('[data-hint]');
    if (hint) hint.hidden = tray.files.length >= min;
  };
  tray.addEventListener('tray-change', () => {
    result.hidden = true;
    sync();
  });
  form.addEventListener('submit', (e) => e.preventDefault());
  setupSavedSettings(form);
  sync();

  const setProgress: Progress = (done, total, text) => {
    const pct = total > 0 ? Math.round((done / total) * 100) : 0;
    bar.style.width = `${pct}%`;
    label.textContent = text ? `${text} (${pct}%)` : `${pct}%`;
  };

  runBtn.addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    sync();
    result.hidden = true;
    progress.hidden = false;
    setProgress(0, 1, 'Starting');
    try {
      const files = [...tray.files];
      const out = await setup.run(files, { progress: setProgress, options: new FormData(form) });
      renderResult(result, out);
      if (out.receipt && files[0]) {
        const file = out.receipt.file ?? {
          name: files[0].name,
          bytes: new Uint8Array(await files[0].arrayBuffer()),
        };
        const block = await receiptBlock({
          tool: workspaceTool(),
          toolName: toolName(),
          file,
          result: out.receipt.result,
        });
        if (block) result.append(block);
      }
      result.hidden = false;
      (out.focus ?? result.querySelector<HTMLElement>('[data-download-primary]'))?.focus();
    } catch (err) {
      tray.fail(describeError(err), err);
    } finally {
      busy = false;
      progress.hidden = true;
      sync();
    }
  });
}

/** The tool's display name, from the workspace page. */
function toolName(): string {
  return (
    document.querySelector<HTMLElement>('[data-tool-name]')?.dataset.toolName ??
    document.title.replace(/ workspace$/, '')
  );
}

function renderResult(el: HTMLElement, out: ToolResult) {
  el.replaceChildren();
  const head = document.createElement('div');
  head.className = 'result-head';
  const h = document.createElement('h2');
  h.className = 'result-title';
  h.textContent = out.title;
  head.append(h);
  if (out.detail) {
    const d = document.createElement('p');
    d.className = 'result-detail';
    d.textContent = out.detail;
    head.append(d);
  }
  el.append(head);
  if (out.extra) el.append(out.extra);

  if (out.files.length > 1 && out.zipName) {
    const zipBtn = button(`Download all (${out.files.length} files, ZIP)`, true);
    zipBtn.addEventListener('click', async () => {
      const { zipSync } = await import('fflate');
      const entries = Object.fromEntries(out.files.map((f) => [f.name, f.bytes]));
      download({ name: out.zipName!, bytes: zipSync(entries, { level: 0 }), type: 'application/zip' });
    });
    el.append(zipBtn);
  }
  const list = document.createElement('ul');
  list.className = 'result-files';
  out.files.forEach((f, i) => {
    const li = document.createElement('li');
    const name = document.createElement('span');
    name.className = 'result-name';
    name.textContent = f.name;
    const size = document.createElement('span');
    size.className = 'result-size';
    size.textContent = formatBytes(f.bytes.byteLength);
    const primary = i === 0 && !(out.files.length > 1 && out.zipName);
    const b = button(out.files.length === 1 ? `Download ${f.name}` : 'Download', primary);
    b.setAttribute('aria-label', `Download ${f.name}`);
    b.addEventListener('click', () => download(f));
    li.append(name, size, b);
    list.append(li);
  });
  el.append(list);
}

function button(text: string, primary: boolean) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = primary ? 'btn-action' : 'btn-quiet';
  b.textContent = text;
  if (primary) b.dataset.downloadPrimary = '';
  return b;
}
