/**
 * Bank statement checker: reads the statement's text with its fonts, parses the transactions and
 * checks the running balance (src/lib/statements), runs the edit check (edit-check.ts) on the same
 * bytes, and merges the edit signals with the statement's own table signals.
 *
 * It reports arithmetic and signals found. It never rules on the document.
 */
import {
  type ConventionOption,
  type FormatOption,
  parseStatement,
  type StatementResult,
} from '../statements/statement.ts';
import { statementSignals } from '../statements/table-fonts.ts';
import { checkEdits, type EditReport } from './edit-check.ts';
import type { EditSignal } from './edit-signals.ts';
import type { ProgressFn } from './errors.ts';
import { extractTextItems } from './text.ts';

export interface StatementCheck {
  statement: StatementResult;
  edits: EditReport;
  /** The edit check's signals (with the table rows they touch) and the table font signals, strongest first. */
  signals: EditSignal[];
}

export interface StatementCheckOptions {
  password?: string;
  format?: FormatOption;
  convention?: ConventionOption;
}

/** Share of the progress bar for reading the text; the edit check takes the rest. */
const TEXT_SHARE = 0.4;

export async function checkStatement(
  bytes: Uint8Array,
  opts: StatementCheckOptions & { onProgress?: ProgressFn } = {},
): Promise<StatementCheck> {
  const report = opts.onProgress;
  const scaled =
    (from: number, share: number): ProgressFn =>
    (done, total, label) =>
      report?.(Math.round((from + share * (total > 0 ? done / total : 0)) * 1000), 1000, label);
  // extractTextItems copies the bytes it hands to pdf.js, so `bytes` is still whole for checkEdits.
  const { pages } = await extractTextItems(bytes, {
    password: opts.password,
    fonts: true,
    onProgress: scaled(0, TEXT_SHARE),
  });
  const statement = parseStatement(pages, { format: opts.format, convention: opts.convention });
  const edits = await checkEdits(bytes, {
    password: opts.password,
    onProgress: scaled(TEXT_SHARE, 1 - TEXT_SHARE),
  });
  const signals = statementSignals(edits.signals, statement.transactions, statement.convention);
  report?.(1000, 1000, 'Done');
  return { statement, edits, signals };
}
