/**
 * Checks on the structure tree: role mapping, headings, figures and formulas, tables, lists, and
 * the reading-order evidence for the human review.
 */
import type { PageContentFacts } from './content.ts';
import { roleProblems, type StructNode, type StructureFacts } from './structure.ts';
import type { CheckResult, ReadingOrderEntry } from './types.ts';

const LIST_MAX = 50;
const blank = (s: string | null) => s === null || s.trim() === '';

function result(
  bad: { page: number | null; label: string }[],
  outcome: 'failed' | 'review',
  detail: string,
): CheckResult {
  const pages = [...new Set(bad.map((b) => b.page).filter((p): p is number => p !== null))].sort(
    (a, b) => a - b,
  );
  return {
    result: outcome,
    detail,
    pages,
    count: bad.length,
    items: bad
      .slice(0, LIST_MAX)
      .map((b) => (b.page !== null ? `Page ${b.page}: ${b.label}` : b.label)),
  };
}
const ok = (detail: string): CheckResult => ({
  result: 'passed',
  detail,
  pages: [],
  count: 0,
  items: [],
});
const na = (detail: string): CheckResult => ({
  result: 'na',
  detail,
  pages: [],
  count: 0,
  items: [],
});
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Text of an element and its descendants, from the marked content they own. */
export function elementText(
  nodes: readonly StructNode[],
  n: StructNode,
  content: ReadonlyMap<number, PageContentFacts>,
  max = 120,
): string {
  let out = '';
  const visit = (x: StructNode) => {
    if (out.length >= max) return;
    for (const m of x.mcids) out += content.get(m.page)?.mcText[m.mcid] ?? '';
    for (const c of x.children) {
      const child = nodes[c];
      if (child) visit(child);
    }
  };
  visit(n);
  return out.replace(/\s+/g, ' ').trim().slice(0, max);
}

const quote = (s: string, max = 60) =>
  s === '' ? '' : ` “${s.length > max ? `${s.slice(0, max - 1)}…` : s}”`;

/** Alternate text that is a file name or a generic word: it exists but doesn't describe anything. */
export function weakAlt(alt: string): boolean {
  const t = alt.trim();
  if (/\.(jpe?g|png|gif|bmp|tiff?|svg|webp|emf|wmf|heic|pdf)$/i.test(t)) return true;
  if (/^(img|dsc|dscn|image|pic|photo|screenshot|screen shot|scan)[\s_-]?\d+$/i.test(t))
    return true;
  return /^(image|img|picture|pic|photo|photograph|graphic|figure|fig|logo|icon|chart|diagram|untitled|alt|alt text|alternate text|placeholder|spacer|decorative|blank|\d+)\s*\d*\.?$/i.test(
    t,
  );
}

export function checkStructure(
  s: StructureFacts,
  content: ReadonlyMap<number, PageContentFacts>,
): Record<string, CheckResult> {
  const out: Record<string, CheckResult> = {};
  const { nodes } = s;
  const noTags = 'No tags to check.';
  if (!s.hasRoot || nodes.length === 0) {
    for (const id of [
      'role-map',
      'heading-first',
      'heading-skip',
      'figure-alt',
      'alt-quality',
      'formula-alt',
      'table-structure',
      'table-headers',
      'table-scope',
      'table-regular',
      'list-structure',
    ])
      out[id] = na(noTags);
    const pagesWithText = [...content.values()].filter((p) => p.chars > 0).length;
    out['headings-present'] =
      pagesWithText > 1
        ? result(
            [],
            'review',
            'With no tags there are no headings for a screen reader to jump between. Check that the headings are tagged once the document is tagged.',
          )
        : na(noTags);
    out['reading-order'] = result(
      [],
      'review',
      'With no tags, screen readers guess the reading order from the page layout. Tag the document, then check the order.',
    );
    return out;
  }
  const txt = (n: StructNode) => elementText(nodes, n, content);

  // Role map
  const problems = roleProblems(s.roleMap, new Set(nodes.map((n) => n.type)));
  out['role-map'] =
    problems.length === 0
      ? ok(
          s.roleMap.size > 0
            ? `${plural(s.roleMap.size, 'custom tag')} map to standard tags.`
            : 'Only standard tags are used.',
        )
      : result(
          problems.map((p) => ({
            page: null,
            label:
              p.kind === 'unmapped'
                ? `“${p.type}” doesn’t map to a standard tag (${p.chain.join(' → ')})`
                : p.kind === 'circular'
                  ? `“${p.type}” maps in a loop (${p.chain.join(' → ')})`
                  : `standard tag “${p.type}” is remapped`,
          })),
          'failed',
          `${plural(problems.length, 'tag type')} ${problems.length === 1 ? 'has' : 'have'} a role-map problem, so assistive technology can’t tell what ${problems.length === 1 ? 'it is' : 'they are'}.`,
        );

  // Headings
  const headings = nodes.filter((n) => n.role !== null && /^H[1-6]?$/.test(n.role));
  const numbered = headings.filter((n) => n.role !== 'H');
  const pagesWithText = [...content.values()].filter((p) => p.chars > 0).length;
  out['headings-present'] =
    headings.length > 0
      ? ok(`${plural(headings.length, 'heading')} tagged.`)
      : pagesWithText > 1
        ? result(
            [],
            'review',
            `No headings are tagged in ${pagesWithText} pages of text. If the document has headings, tag them so screen reader users can jump between sections.`,
          )
        : na('One page of text or less: headings are checked on longer documents.');
  const level = (n: StructNode) => Number(n.role?.slice(1));
  const first = numbered[0];
  out['heading-first'] = !first
    ? na('No numbered headings (H1–H6).')
    : first.role === 'H1'
      ? ok(`The first heading is H1${quote(txt(first))}.`)
      : result(
          [{ page: first.page, label: `first heading is ${first.role}${quote(txt(first))}` }],
          'failed',
          `The first numbered heading is ${first.role}, not H1.`,
        );
  const skips: { page: number | null; label: string }[] = [];
  for (let i = 1; i < numbered.length; i++) {
    const a = numbered[i - 1] as StructNode;
    const b = numbered[i] as StructNode;
    if (level(b) > level(a) + 1)
      skips.push({
        page: b.page,
        label: `${a.role}${quote(txt(a), 40)} is followed by ${b.role}${quote(txt(b), 40)}`,
      });
  }
  out['heading-skip'] =
    numbered.length < 2
      ? na('Fewer than two numbered headings.')
      : skips.length === 0
        ? ok('Heading levels go down one step at a time.')
        : result(
            skips,
            'failed',
            `Heading levels are skipped in ${plural(skips.length, 'place')}.`,
          );

  // Figures and formulas
  const figures = nodes.filter((n) => n.role === 'Figure');
  const noAlt = figures.filter((n) => blank(n.alt) && blank(n.actualText));
  out['figure-alt'] =
    figures.length === 0
      ? na('No Figure tags.')
      : noAlt.length === 0
        ? ok(
            figures.length === 1
              ? 'The one figure has alternate text.'
              : `All ${figures.length} figures have alternate text.`,
          )
        : result(
            noAlt.map((n) => ({
              page: n.page,
              label: `${n.type === 'Figure' ? 'Figure' : `${n.type} (Figure)`} with no alternate text`,
            })),
            'failed',
            `${noAlt.length} of ${plural(figures.length, 'figure')} ${noAlt.length === 1 ? 'has' : 'have'} no alternate text, so a screen reader can only say “graphic”.`,
          );
  const withAlt = figures.filter((n) => !blank(n.alt));
  const weak = withAlt.filter((n) => weakAlt(n.alt ?? ''));
  out['alt-quality'] =
    withAlt.length === 0
      ? na('No alternate text to look at.')
      : result(
          weak.map((n) => ({
            page: n.page,
            label: `alternate text “${(n.alt ?? '').trim()}” looks like a file name or a generic word`,
          })),
          'review',
          weak.length > 0
            ? `${weak.length} of ${plural(withAlt.length, 'figure')} with alternate text ${weak.length === 1 ? 'has' : 'have'} text that looks like a file name or a placeholder. Every description still needs a person to check it says what the image shows.`
            : `${plural(withAlt.length, 'figure')} ${withAlt.length === 1 ? 'has' : 'have'} alternate text. Software can’t tell whether it describes the image; a person needs to read it.`,
        );
  if (out['alt-quality'].result === 'review' && weak.length === 0)
    out['alt-quality'].count = withAlt.length;
  const formulas = nodes.filter((n) => n.role === 'Formula');
  const formulaNoAlt = formulas.filter((n) => blank(n.alt));
  out['formula-alt'] =
    formulas.length === 0
      ? na('No Formula tags.')
      : formulaNoAlt.length === 0
        ? ok(
            formulas.length === 1
              ? 'The one formula has alternate text.'
              : `All ${formulas.length} formulas have alternate text.`,
          )
        : result(
            formulaNoAlt.map((n) => ({ page: n.page, label: 'Formula with no alternate text' })),
            'failed',
            `${formulaNoAlt.length} of ${plural(formulas.length, 'formula')} ${formulaNoAlt.length === 1 ? 'has' : 'have'} no alternate text.`,
          );

  // Tables
  const tables = nodes.filter((n) => n.role === 'Table');
  const kids = (n: StructNode) =>
    n.children.map((c) => nodes[c]).filter((x): x is StructNode => !!x);
  const rowsOf = (t: StructNode): StructNode[] =>
    kids(t).flatMap((k) =>
      k.role === 'TR'
        ? [k]
        : k.role === 'THead' || k.role === 'TBody' || k.role === 'TFoot'
          ? kids(k).filter((r) => r.role === 'TR')
          : [],
    );
  const badStructure: { page: number | null; label: string }[] = [];
  const noHeaders: { page: number | null; label: string }[] = [];
  const noScope: { page: number | null; label: string }[] = [];
  const irregular: { page: number | null; label: string }[] = [];
  tables.forEach((t, ti) => {
    const name = `table ${ti + 1}`;
    const rows = rowsOf(t);
    const stray = kids(t).filter(
      (k) => !['TR', 'THead', 'TBody', 'TFoot', 'Caption'].includes(k.role ?? ''),
    );
    const cellsOutside = rows.flatMap(kids).filter((c) => c.role !== 'TH' && c.role !== 'TD');
    const orphanCells = nodes.filter(
      (n) => (n.role === 'TH' || n.role === 'TD') && nodes[n.parent ?? -1]?.role !== 'TR',
    );
    if (rows.length === 0) badStructure.push({ page: t.page, label: `${name} has no rows (TR)` });
    else if (stray.length > 0 || cellsOutside.length > 0)
      badStructure.push({
        page: t.page,
        label: `${name} has ${[...stray, ...cellsOutside]
          .map((x) => x.type)
          .slice(0, 3)
          .join(', ')} where rows and cells belong`,
      });
    if (ti === 0 && orphanCells.length > 0)
      badStructure.push({
        page: orphanCells[0]?.page ?? null,
        label: `${plural(orphanCells.length, 'cell')} (TH/TD) not inside a row`,
      });
    const cells = rows.flatMap(kids).filter((c) => c.role === 'TH' || c.role === 'TD');
    const ths = cells.filter((c) => c.role === 'TH');
    if (rows.length > 0 && ths.length === 0)
      noHeaders.push({ page: t.page, label: `${name} has no header cells (TH)` });
    const usesHeaders = cells.some((c) => c.headers);
    if (!usesHeaders) {
      const missing = ths.filter((c) => c.scope === null);
      if (missing.length > 0)
        noScope.push({
          page: t.page,
          label: `${name}: ${missing.length} of ${plural(ths.length, 'header cell')} without Scope`,
        });
    }
    const widths = rows.map((r) => kids(r).reduce((w, c) => w + Math.max(1, c.colSpan), 0));
    const spans = cells.some((c) => c.rowSpan > 1 || c.colSpan > 1);
    if (spans || new Set(widths).size > 1)
      irregular.push({
        page: t.page,
        label: `${name} has ${spans ? 'merged cells' : 'rows of different lengths'}`,
      });
  });
  const tablesNa = na('No Table tags.');
  out['table-structure'] =
    tables.length === 0
      ? tablesNa
      : badStructure.length === 0
        ? ok(`${plural(tables.length, 'table')} built from rows and cells.`)
        : result(
            badStructure,
            'failed',
            `${plural(badStructure.length, 'table problem')}: tables must be Table > TR > TH or TD (optionally inside THead, TBody, TFoot).`,
          );
  out['table-headers'] =
    tables.length === 0
      ? tablesNa
      : noHeaders.length === 0
        ? ok(`Every table has header cells.`)
        : result(
            noHeaders,
            'failed',
            `${noHeaders.length} of ${plural(tables.length, 'table')} ${noHeaders.length === 1 ? 'has' : 'have'} no header cells, so a screen reader can’t say which column or row a value belongs to.`,
          );
  out['table-scope'] =
    tables.length === 0
      ? tablesNa
      : noScope.length === 0
        ? ok('Header cells have a Scope, or the tables use Headers and IDs.')
        : result(
            noScope,
            'failed',
            `${plural(noScope.length, 'table')} ${noScope.length === 1 ? 'has' : 'have'} header cells without a Scope (Row, Column or Both).`,
          );
  out['table-regular'] =
    tables.length === 0
      ? tablesNa
      : irregular.length === 0
        ? ok('Every table is a simple grid.')
        : result(
            irregular,
            'review',
            `${plural(irregular.length, 'table')} ${irregular.length === 1 ? 'is' : 'are'} not a simple grid. Check that each cell's headers can be worked out, or add Headers to the cells.`,
          );

  // Lists
  const listBad: { page: number | null; label: string }[] = [];
  const lists = nodes.filter((n) => n.role === 'L');
  for (const n of nodes) {
    const parent = nodes[n.parent ?? -1];
    if (n.role === 'L') {
      const wrong = kids(n).filter((k) => !['LI', 'L', 'Caption'].includes(k.role ?? ''));
      if (wrong.length > 0)
        listBad.push({
          page: n.page,
          label: `list contains ${wrong
            .map((w) => w.type)
            .slice(0, 3)
            .join(', ')} instead of LI`,
        });
    } else if (n.role === 'LI') {
      if (parent?.role !== 'L')
        listBad.push({ page: n.page, label: `list item (LI) outside a list (L)` });
      const wrong = kids(n).filter((k) => k.role !== 'Lbl' && k.role !== 'LBody');
      if (wrong.length > 0)
        listBad.push({
          page: n.page,
          label: `list item contains ${wrong
            .map((w) => w.type)
            .slice(0, 3)
            .join(', ')} instead of Lbl or LBody`,
        });
    } else if (
      (n.role === 'Lbl' || n.role === 'LBody') &&
      parent?.role !== 'LI' &&
      !(n.role === 'Lbl' && parent?.role === 'TOCI')
    ) {
      listBad.push({ page: n.page, label: `${n.role} outside a list item (LI)` });
    }
  }
  out['list-structure'] =
    lists.length === 0 && listBad.length === 0
      ? na('No List tags.')
      : listBad.length === 0
        ? ok(`${plural(lists.length, 'list')} built from list items.`)
        : result(
            listBad,
            'failed',
            `${plural(listBad.length, 'list problem')}: lists must be L > LI > Lbl (optional) and LBody.`,
          );

  out['reading-order'] = result(
    [],
    'review',
    'Software can’t tell whether the order makes sense. Compare the structure order below with the page: it is the order a screen reader reads in.',
  );
  return out;
}

export const READING_ORDER_MAX = 20;

/** The first elements that hold content, in structure order. */
export function readingOrder(
  s: StructureFacts,
  content: ReadonlyMap<number, PageContentFacts>,
): ReadingOrderEntry[] {
  const out: ReadingOrderEntry[] = [];
  for (const n of s.nodes) {
    if (out.length >= READING_ORDER_MAX) break;
    const isFigure = n.role === 'Figure' || n.role === 'Formula';
    if (n.mcids.length === 0 && !isFigure) continue;
    // Skip elements whose parent already showed the same content (e.g. a Span inside a P).
    const parent = s.nodes[n.parent ?? -1];
    if (parent && parent.mcids.length > 0 && !isFigure) continue;
    const own = n.mcids.map((m) => content.get(m.page)?.mcText[m.mcid] ?? '').join('');
    const text = isFigure
      ? n.alt
        ? `[alternate text] ${n.alt}`
        : '[no alternate text]'
      : (own || elementText(s.nodes, n, content)).replace(/\s+/g, ' ').trim();
    out.push({
      n: out.length + 1,
      type: n.role && n.role !== n.type ? `${n.type} (${n.role})` : n.type,
      page: n.page,
      text: text.length > 70 ? `${text.slice(0, 69)}…` : text,
    });
  }
  return out;
}
