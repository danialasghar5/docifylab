import { getCollection } from 'astro:content';
import { categories } from '../content.config';
import type { Category } from './categories';
import { upcoming } from './upcoming';
import { isVariant } from './workspace/preset';

export interface CatalogTool {
  slug: string;
  name: string;
  summary: string;
  category: Category;
  /** Has a page to link to. */
  linked: boolean;
  /** Processing is wired up and usable. */
  live: boolean;
  aliases: string[];
  phase: number;
}

/**
 * Every tool: content entries (linked) plus roadmap tools without a page yet. Landing pages that
 * reuse another tool's workspace (e.g. /compress-pdf-to-500kb) are left out: they are reached from
 * their tool's page and search, not from grids and menus.
 */
export async function getCatalog(): Promise<CatalogTool[]> {
  const all = await getCollection('tools');
  const entries = all.filter((e) => !isVariant(e.id, e.data));
  const known = new Set(all.map((e) => e.id));
  return [
    ...entries.map((e) => ({
      slug: e.id,
      name: e.data.name,
      summary: e.data.summary,
      category: e.data.category,
      linked: true,
      live: e.data.status !== 'planned',
      aliases: e.data.aliases,
      phase: e.data.phase,
    })),
    ...upcoming
      .filter((u) => !known.has(u.slug))
      .map((u) => ({ ...u, linked: false, live: false, aliases: [], phase: 9 })),
  ].sort(
    (a, b) =>
      categories.indexOf(a.category) - categories.indexOf(b.category) ||
      Number(b.linked) - Number(a.linked) ||
      a.phase - b.phase ||
      a.name.localeCompare(b.name),
  );
}
