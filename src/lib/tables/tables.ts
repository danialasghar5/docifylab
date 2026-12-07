/**
 * Finds tables in positioned PDF text (any table, not just statements): rows by baseline and
 * cells by gaps (statements/table.ts), blocks of rows that line up, columns from where the
 * cells sit, multi-line cells merged, an optional header row, and tables continued across
 * pages joined. Pure: takes the engine's extractTextItems() pages, so it is tested without a
 * browser.
 */

import {
  assignCells,
  type Cell,
  type Column,
  columnZones,
  groupRows,
  median,
  type Row,
  type TextItem,
} from '../statements/table.ts';
import { isNumber } from './numbers.ts';

export type HeaderOption = 'auto' | 'yes' | 'no';

export interface TableOptions {
  /** Whether the first row is a header (default auto). */
  header?: HeaderOption;
  /** Join a table that continues on the next page (default true). */
  join?: boolean;
}

export interface TablePage {
  /** 1-based page number. */
  page: number;
  items: TextItem[];
}

export interface Table {
  /** Pages the table is on, ascending. */
  pages: number[];
  /** Column headings, or null when the table has no header row. */
  header: string[] | null;
  /** Body rows; every row has one string per column ('' when empty). */
  rows: string[][];
  /** Per column: true when most body cells are numbers (shown right-aligned). */
  numeric: boolean[];
  /** Horizontal extent of each column on the (first) page, in points. */
  columns: { x0: number; x1: number }[];
}

export interface TablesResult {
  /** ok: at least one table; scanned: no page has text; no-table: text but no table. */
  status: 'ok' | 'scanned' | 'no-table';
  tables: Table[];
  pageCount: number;
  /** Pages with no text layer. */
  emptyPages: number[];
}

// ---------------------------------------------------------------------------------------------
// Rows and blocks

/**
 * Some PDFs lay columns out with runs of spaces inside one text item (reports from older
 * systems, monospaced listings). Splits such items at 2+ spaces, spreading the width evenly.
 */
export function splitSpacedRuns(items: TextItem[]): TextItem[] {
  const out: TextItem[] = [];
  for (const it of items) {
    if (!/\S {2,}\S/.test(it.str) || it.str.length === 0) {
      out.push(it);
      continue;
    }
    const cw = it.width / it.str.length;
    const re = /\S+(?: \S+)*/g;
    for (let m = re.exec(it.str); m; m = re.exec(it.str)) {
      out.push({ ...it, str: m[0], x: it.x + m.index * cw, width: m[0].length * cw });
    }
  }
  return out;
}

/** Typical distance between baselines (lower median of the positive gaps). */
function pitchOf(rows: { y: number }[]): number {
  const gaps: number[] = [];
  for (let i = 1; i < rows.length; i++) {
    const g = (rows[i] as { y: number }).y - (rows[i - 1] as { y: number }).y;
    if (g > 0) gaps.push(g);
  }
  return median(gaps);
}

/**
 * Does a lone cell sit inside one column of `row` without crossing into its neighbours?
 * That is how the second line of a wrapped cell looks; a paragraph or caption usually isn't.
 */
function fitsColumn(cell: Cell, row: Row, size: number): boolean {
  const cells = row.cells;
  const room = 0.3 * size;
  for (let i = 0; i < cells.length; i++) {
    const c = cells[i] as Cell;
    const overlap = Math.min(cell.x1, c.x1) - Math.max(cell.x0, c.x0);
    if (overlap <= 0) continue;
    const prev = cells[i - 1];
    const next = cells[i + 1];
    if (prev && cell.x0 < prev.x1 + room) return false;
    if (next && cell.x1 > next.x0 - room) return false;
    return true;
  }
  return false;
}

/**
 * Splits a page's rows into blocks that could be tables: runs of rows with two or more cells,
 * close together, plus lone cells that continue a column (wrapped lines). Prose lines, captions
 * and large gaps end a block. A block needs at least two multi-cell rows.
 */
export function findBlocks(rows: Row[]): Row[][] {
  const blocks: Row[][] = [];
  let cur: Row[] | null = null;
  let lastMulti: Row | null = null;
  const close = () => {
    if (cur && cur.filter((r) => r.cells.length >= 2).length >= 2) blocks.push(cur);
    cur = null;
    lastMulti = null;
  };
  for (const row of rows) {
    const size = row.size || 10;
    const block = cur as Row[] | null;
    const prev = block?.[block.length - 1];
    const gap = prev ? row.y - prev.y : Number.POSITIVE_INFINITY;
    const settled = !!block && block.length >= 2;
    const pitch = settled ? pitchOf(block as Row[]) : 1.4 * size;
    // Until a block has a rhythm, a line above it (an account line, a key: value pair) needs
    // to sit close to join it.
    const limit = settled ? Math.max(2 * pitch, 2.2 * size) : 2.2 * size;
    if (row.cells.length >= 2) {
      if (block && gap <= limit) block.push(row);
      else {
        close();
        cur = [row];
      }
      lastMulti = row;
    } else if (
      block &&
      lastMulti &&
      gap <= Math.max(1.5 * pitch, 1.6 * size) &&
      fitsColumn(row.cells[0] as Cell, lastMulti, size)
    ) {
      block.push(row);
    } else {
      close();
    }
  }
  close();
  return blocks;
}

// ---------------------------------------------------------------------------------------------
// Columns

interface Span {
  x0: number;
  x1: number;
}
type TaggedCell = Cell & { row: number };

function extent(cells: Span[]): Span {
  return { x0: Math.min(...cells.map((c) => c.x0)), x1: Math.max(...cells.map((c) => c.x1)) };
}

/**
 * Splits one region at the widest stretch that only a few cells cross, when there are cells
 * wholly on each side in at least two rows. A long description that runs under a number
 * column, or a heading spanning two columns, then no longer glues the columns together.
 */
function splitRegion(cells: TaggedCell[], rowCount: number, size: number): Span[] {
  const { x0, x1 } = extent(cells);
  const bridgeMax = Math.max(1, Math.floor(rowCount * 0.2));
  const start = Math.floor(x0);
  const width = Math.ceil(x1) - start;
  const diff = new Array<number>(width + 2).fill(0);
  for (const c of cells) {
    const a = Math.max(0, Math.floor(c.x0) - start);
    const b = Math.max(a + 1, Math.ceil(c.x1) - start);
    diff[a] = (diff[a] as number) + 1;
    diff[b] = (diff[b] as number) - 1;
  }
  let best: { g0: number; g1: number; left: TaggedCell[]; right: TaggedCell[] } | null = null;
  let count = 0;
  let runStart = -1;
  for (let i = 0; i <= width; i++) {
    count += diff[i] as number;
    const low = i < width && count <= bridgeMax;
    if (low && runStart < 0) runStart = i;
    if (!low && runStart >= 0) {
      const g0 = start + runStart;
      const g1 = start + i;
      runStart = -1;
      if (g1 - g0 < 0.6 * size || g0 <= x0 || g1 >= x1) continue;
      const left = cells.filter((c) => c.x1 <= g0 + 0.5);
      const right = cells.filter((c) => c.x0 >= g1 - 0.5);
      const bridging = cells.length - left.length - right.length;
      const rowsOf = (cs: TaggedCell[]) => new Set(cs.map((c) => c.row)).size;
      if (bridging > bridgeMax || rowsOf(left) < 2 || rowsOf(right) < 2) continue;
      if (!best || g1 - g0 > best.g1 - best.g0) best = { g0, g1, left, right };
    }
  }
  if (!best) return [{ x0, x1 }];
  return [...splitRegion(best.left, rowCount, size), ...splitRegion(best.right, rowCount, size)];
}

/**
 * Columns of a block: the stretches of the page that cells cover, with gutters between them,
 * each split further where only a few cells bridge a gap. Only multi-cell rows count.
 */
export function findColumns(rows: Row[]): Span[] {
  const multi = rows.filter((r) => r.cells.length >= 2);
  const cells: TaggedCell[] = multi.flatMap((r, i) => r.cells.map((c) => ({ ...c, row: i })));
  if (cells.length === 0) return [];
  const size = median(multi.map((r) => r.size)) || 10;
  cells.sort((a, b) => a.x0 - b.x0);
  const regions: TaggedCell[][] = [];
  let end = Number.NEGATIVE_INFINITY;
  for (const c of cells) {
    const last = regions[regions.length - 1];
    if (last && c.x0 < end) {
      last.push(c);
      end = Math.max(end, c.x1);
    } else {
      regions.push([c]);
      end = c.x1;
    }
  }
  return regions.flatMap((r) => splitRegion(r, multi.length, size));
}

// ---------------------------------------------------------------------------------------------
// Grid, multi-line cells, header

interface GridRow {
  y: number;
  cells: string[];
}

function toGrid(rows: Row[], columns: Span[]): GridRow[] {
  const zones = columnZones(
    columns.map((c, i): Column => ({ role: String(i), label: '', x0: c.x0, x1: c.x1 })),
  );
  const index = new Map(zones.map((z) => [z.role, Number(z.role)]));
  // Text reads left to right, so a cell that runs across several columns belongs to the first.
  const anchor = (cell: Cell) => {
    const hit = columns.flatMap((c, i) =>
      Math.min(cell.x1, c.x1) > Math.max(cell.x0, c.x0) ? [i] : [],
    );
    return hit.length >= 2 ? (hit[0] as number) : null;
  };
  return rows.map((row) => {
    const cells = columns.map(() => '');
    const allowed = (cell: Cell, zone: { role: string }) => {
      const a = anchor(cell);
      return a === null || index.get(zone.role) === a;
    };
    for (const { zone, cell } of assignCells(row, zones, allowed)) {
      const i = index.get(zone.role) as number;
      cells[i] = cells[i] ? `${cells[i]} ${cell.text}` : cell.text;
    }
    return { y: row.y, cells };
  });
}

const filled = (r: GridRow) => r.cells.filter((c) => c !== '').length;

/**
 * Folds wrapped lines into the row above. A line is a continuation when it holds only text
 * (no numbers), only under cells the row above already has, leaves some column empty, and
 * either its first column is empty or it sits closer to the row above than rows usually do.
 */
export function mergeWrappedLines(grid: GridRow[]): GridRow[] {
  if (grid.length === 0) return [];
  const ncols = (grid[0] as GridRow).cells.length;
  const full = Math.max(2, ncols - 1);
  const rowGaps: number[] = [];
  for (let i = 1; i < grid.length; i++) {
    const r = grid[i] as GridRow;
    if (filled(r) >= Math.min(full, ncols)) rowGaps.push(r.y - (grid[i - 1] as GridRow).y);
  }
  const rowPitch = median(rowGaps.filter((g) => g > 0));
  const out: GridRow[] = [{ ...(grid[0] as GridRow), cells: [...(grid[0] as GridRow).cells] }];
  let lastY = (grid[0] as GridRow).y;
  for (let i = 1; i < grid.length; i++) {
    const row = grid[i] as GridRow;
    const prev = out[out.length - 1] as GridRow;
    const used = row.cells.flatMap((c, j) => (c === '' ? [] : [j]));
    const gap = row.y - lastY;
    const wrapped =
      used.length > 0 &&
      used.length < ncols &&
      used.every((j) => !isNumber(row.cells[j] as string) && prev.cells[j] !== '') &&
      (row.cells[0] === '' || (rowPitch > 0 && gap < 0.85 * rowPitch));
    if (wrapped) {
      for (const j of used) prev.cells[j] = `${prev.cells[j]} ${row.cells[j]}`;
    } else {
      out.push({ ...row, cells: [...row.cells] });
    }
    lastY = row.y;
  }
  return out;
}

const YEAR = /^(1[89]|20|21)\d{2}$/;
/** A heading can be words or a year ("2025"), but not a figure like 1,204 or 12.5. */
const headingLike = (t: string) => t === '' || !isNumber(t) || YEAR.test(t);

function numericColumns(rows: string[][], ncols: number): boolean[] {
  return Array.from({ length: ncols }, (_, j) => {
    const vals = rows.map((r) => r[j] as string).filter((v) => v !== '');
    const nums = vals.filter(isNumber).length;
    return vals.length > 0 && nums / vals.length >= 0.6;
  });
}

/**
 * Picks the header. Auto: the first row is a header when its cells are words (or years), and
 * either some column below it holds numbers or every heading is filled in. A first heading line
 * that only covers some columns is stacked onto the full heading line below it, when it sits
 * closer to that line than the line sits to the body (`ys`: the rows' baselines, if known).
 */
export function splitHeader(
  rows: string[][],
  option: HeaderOption,
  ys?: number[],
): { header: string[] | null; body: string[][] } {
  if (option === 'no' || rows.length < 2) return { header: null, body: rows };
  let rest = rows;
  const ncols = (rows[0] as string[]).length;
  const r0 = rows[0] as string[];
  const r1 = rows[1] as string[];
  if (rows.length >= 3 && r0.every(headingLike) && r1.every(headingLike)) {
    const n0 = r0.filter((c) => c !== '').length;
    const n1 = r1.filter((c) => c !== '').length;
    const subset = r0.every((c, j) => c === '' || r1[j] !== '');
    const body = numericColumns(rows.slice(2), ncols);
    const tight =
      !ys || (ys[1] as number) - (ys[0] as number) < (ys[2] as number) - (ys[1] as number);
    if (n0 < n1 && subset && tight && body.some(Boolean)) {
      rest = [r0.map((c, j) => [c, r1[j]].filter(Boolean).join(' ')), ...rows.slice(2)];
    }
  }
  const first = rest[0] as string[];
  if (option === 'yes') return { header: first, body: rest.slice(1) };
  const body = rest.slice(1);
  const numeric = numericColumns(body, ncols);
  const words = first.every(headingLike) && first.some((c) => c !== '' && !isNumber(c));
  const header = words && (numeric.some(Boolean) || first.every((c) => c !== ''));
  return header ? { header: first, body } : { header: null, body: rest };
}

// ---------------------------------------------------------------------------------------------
// Whole document

const wordCount = (t: string) => (t === '' ? 0 : t.split(' ').length);

/**
 * Two-column page layouts (most journal articles) look like a two-column table line by line.
 * In a real table at least one column holds short entries; in running text every column holds
 * long lines.
 */
export function looksLikeProse(grid: string[][]): boolean {
  const ncols = grid[0]?.length ?? 0;
  for (let j = 0; j < ncols; j++) {
    const counts = grid.map((r) => wordCount(r[j] as string)).filter((n) => n > 0);
    if (counts.length === 0 || median(counts) < 5) return false;
  }
  return true;
}

function blockToTable(block: Row[], page: number, option: HeaderOption): Table | null {
  const columns = findColumns(block);
  if (columns.length < 2) return null;
  const grid = mergeWrappedLines(toGrid(block, columns));
  if (looksLikeProse(grid.map((r) => r.cells))) return null;
  const { header, body } = splitHeader(
    grid.map((r) => r.cells),
    option,
    grid.map((r) => r.y),
  );
  if (body.length === 0) return null;
  return {
    pages: [page],
    header,
    rows: body,
    numeric: numericColumns(body, columns.length),
    columns,
  };
}

const same = (a: string[] | null | undefined, b: string[] | null | undefined) =>
  !!a && !!b && a.length === b.length && a.every((c, i) => norm(c) === norm(b[i] as string));
const norm = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();

/** Columns sit in the same places (within a few points), as on a continued table. */
function sameLayout(a: Span[], b: Span[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((c, i) => {
    const d = b[i] as Span;
    const tol = 6;
    return Math.abs(c.x0 - d.x0) <= tol || Math.abs(c.x1 - d.x1) <= tol;
  });
}

/**
 * Joins a table that carries on at the top of the next page: same number of columns, and
 * either the same header repeated, or no header on the new page and columns in the same place.
 */
function joinAcrossPages(perPage: Table[][]): Table[] {
  const out: Table[] = [];
  let prevPage: Table[] | null = null;
  for (const tables of perPage) {
    tables.forEach((t, i) => {
      const last = out[out.length - 1];
      const lastPage = last?.pages[last.pages.length - 1];
      const firstOnPage = i === 0;
      const lastOnPrev = !!last && prevPage?.[prevPage.length - 1] === last;
      const next = t.pages[0] === (lastPage ?? -2) + 1;
      if (last && firstOnPage && lastOnPrev && next && last.columns.length === t.columns.length) {
        let rows: string[][] | null = null;
        if (same(last.header, t.header)) rows = t.rows;
        else if (last.header && !t.header && same(last.header, t.rows[0])) rows = t.rows.slice(1);
        else if (!t.header && sameLayout(last.columns, t.columns)) rows = t.rows;
        else if (!last.header && same(last.rows[0], t.header)) rows = t.rows;
        if (rows) {
          last.rows.push(...rows);
          last.pages.push(t.pages[0] as number);
          last.numeric = numericColumns(last.rows, last.columns.length);
          return;
        }
      }
      out.push(t);
    });
    // Track the last original table of this page, merged or not.
    prevPage = tables.length ? [out[out.length - 1] as Table] : [];
  }
  return out;
}

export function extractTables(pages: TablePage[], opts: TableOptions = {}): TablesResult {
  const option = opts.header ?? 'auto';
  const emptyPages = pages.filter((p) => p.items.length === 0).map((p) => p.page);
  const perPage = pages.map((p) => {
    const rows = groupRows(splitSpacedRuns(p.items), p.page);
    return findBlocks(rows)
      .map((b) => blockToTable(b, p.page, option))
      .filter((t): t is Table => t !== null);
  });
  const tables = opts.join === false ? perPage.flat() : joinAcrossPages(perPage);
  const status = emptyPages.length === pages.length ? 'scanned' : tables.length ? 'ok' : 'no-table';
  return { status, tables, pageCount: pages.length, emptyPages };
}
