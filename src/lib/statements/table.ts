/**
 * Generic table reconstruction from positioned PDF text: runs → rows (by baseline) → cells
 * (by horizontal gaps) → columns (by header cells or position). Nothing here knows about bank
 * statements, so a general PDF-table-to-CSV tool can reuse it.
 */

/** A positioned run of text, top-down page space (y grows downward), in points. */
export interface TextItem {
  str: string;
  x: number;
  y: number;
  width: number;
  size: number;
  /** Font of the run, when the extractor was asked for fonts (e.g. "ABCDEF+Arial#3"). */
  font?: string;
}

export interface Cell {
  text: string;
  x0: number;
  x1: number;
  /** Fonts of the runs in the cell, when known. */
  fonts?: string[];
}

export interface Row {
  /** 1-based page number. */
  page: number;
  /** Baseline, top-down. */
  y: number;
  /** Largest font size on the row. */
  size: number;
  cells: Cell[];
}

/** A column located on the page, e.g. from its header cell. */
export interface Column<R extends string = string> {
  role: R;
  /** The header's own text, when the column came from a header row. */
  label: string;
  x0: number;
  x1: number;
}

/** A column's horizontal reach: halfway to its neighbours. */
export interface Zone<R extends string = string> extends Column<R> {
  from: number;
  to: number;
}

/**
 * Groups runs into rows by baseline (within half the font size), then joins runs on a row
 * into cells where the gap between them is less than `gap` × font size.
 */
export function groupRows(items: TextItem[], page: number, opts: { gap?: number } = {}): Row[] {
  const gapFactor = opts.gap ?? 0.8;
  const runs = items.filter((i) => i.str.trim() !== '').sort((a, b) => a.y - b.y || a.x - b.x);
  const lines: { y: number; size: number; runs: TextItem[] }[] = [];
  for (const run of runs) {
    const last = lines[lines.length - 1];
    const tolerance = Math.max(1, 0.5 * Math.min(run.size || 1, last?.size || run.size || 1));
    if (last && Math.abs(run.y - last.y) <= tolerance) {
      last.runs.push(run);
      last.size = Math.max(last.size, run.size);
    } else {
      lines.push({ y: run.y, size: run.size, runs: [run] });
    }
  }
  return lines.map((line) => {
    line.runs.sort((a, b) => a.x - b.x);
    const cells: Cell[] = [];
    for (const run of line.runs) {
      const last = cells[cells.length - 1];
      const gap = last ? run.x - last.x1 : Number.POSITIVE_INFINITY;
      if (last && gap < gapFactor * (run.size || line.size || 1)) {
        const space =
          gap > 0.15 * (run.size || 1) && !last.text.endsWith(' ') && !run.str.startsWith(' ');
        last.text += (space ? ' ' : '') + run.str;
        last.x1 = Math.max(last.x1, run.x + run.width);
        if (run.font && !last.fonts?.includes(run.font))
          last.fonts = [...(last.fonts ?? []), run.font];
      } else {
        cells.push({
          text: run.str,
          x0: run.x,
          x1: run.x + run.width,
          ...(run.font ? { fonts: [run.font] } : {}),
        });
      }
    }
    for (const c of cells) c.text = c.text.replace(/\s+/g, ' ').trim();
    return { page, y: line.y, size: line.size, cells };
  });
}

/** Plain text of a row, cells separated by spaces. */
export function rowText(row: Row): string {
  return row.cells.map((c) => c.text).join(' ');
}

/**
 * Finds the first row whose cells name enough columns. `classify` maps a header cell's text to
 * a role (or null); `accept` decides whether the roles found make a header.
 */
export function findHeader<R extends string>(
  rows: Row[],
  classify: (text: string) => R | null,
  accept: (roles: R[]) => boolean,
  from = 0,
): { index: number; columns: Column<R>[] } | null {
  for (let i = from; i < rows.length; i++) {
    const row = rows[i] as Row;
    const columns: Column<R>[] = [];
    let unknown = 0;
    for (const cell of row.cells) {
      const role = classify(cell.text);
      if (role === null) unknown++;
      else columns.push({ role, label: cell.text, x0: cell.x0, x1: cell.x1 });
    }
    // A header row is mostly headings; a transaction that mentions "balance" is not.
    if (unknown <= columns.length && accept(columns.map((c) => c.role)))
      return { index: i, columns };
  }
  return null;
}

/** Splits the page width between columns at the midpoints of the gaps between them. */
export function columnZones<R extends string>(columns: Column<R>[]): Zone<R>[] {
  const sorted = [...columns].sort((a, b) => a.x0 - b.x0);
  return sorted.map((c, i) => {
    const prev = sorted[i - 1];
    const next = sorted[i + 1];
    return {
      ...c,
      from: prev ? (prev.x1 + c.x0) / 2 : Number.NEGATIVE_INFINITY,
      to: next ? (c.x1 + next.x0) / 2 : Number.POSITIVE_INFINITY,
    };
  });
}

/**
 * Puts each cell in the zone it overlaps most. `allowed` can rule zones out for a cell (e.g. text
 * never goes into a numeric column); a cell with no allowed zone is dropped.
 */
export function assignCells<R extends string>(
  row: Row,
  zones: Zone<R>[],
  allowed: (cell: Cell, zone: Zone<R>) => boolean = () => true,
): { zone: Zone<R>; cell: Cell }[] {
  const out: { zone: Zone<R>; cell: Cell }[] = [];
  for (const cell of row.cells) {
    let best: Zone<R> | null = null;
    let bestScore = Number.NEGATIVE_INFINITY;
    for (const zone of zones) {
      if (!allowed(cell, zone)) continue;
      const overlap = Math.min(cell.x1, zone.to) - Math.max(cell.x0, zone.from);
      // Ties (and cells outside every zone) go to the nearest column body.
      const centre = (cell.x0 + cell.x1) / 2;
      const distance = Math.min(
        Math.abs(centre - zone.x0),
        Math.abs(centre - zone.x1),
        Math.abs(cell.x1 - zone.x1),
      );
      const score = overlap * 1000 - distance;
      if (score > bestScore) {
        best = zone;
        bestScore = score;
      }
    }
    if (best) out.push({ zone: best, cell });
  }
  return out;
}

/**
 * Groups x positions that lie within `tolerance` of each other; returns the clusters by
 * position. Used to find right-aligned number columns when a table has no header row.
 */
export function clusterPositions(values: number[], tolerance: number): number[][] {
  const sorted = [...values].sort((a, b) => a - b);
  const clusters: number[][] = [];
  for (const v of sorted) {
    const last = clusters[clusters.length - 1];
    if (last && v - (last[last.length - 1] as number) <= tolerance) last.push(v);
    else clusters.push([v]);
  }
  return clusters;
}

/** Lower median; 0 for an empty list. */
export function median(values: number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  return s[Math.floor((s.length - 1) / 2)] as number;
}
