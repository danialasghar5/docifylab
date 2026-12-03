import { getCollection } from 'astro:content';
import { categories } from '../content.config';
import type { Category } from './categories';
import { upcoming } from './upcoming';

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

/** Every tool: content entries (linked) plus roadmap tools without a page yet. */
export async function getCatalog(): Promise<CatalogTool[]> {
  const entries = await getCollection('tools');
  const known = new Set(entries.map((e) => e.id));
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
