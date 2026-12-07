import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'astro/zod';

/**
 * One YAML file per tool in src/content/tools/<slug>.yaml.
 * The filename is the URL slug. Pages, hubs, homepage index, sitemap,
 * related-tool grids and JSON-LD are all generated from this collection.
 */
export const categories = [
  'organize',
  'optimize',
  'convert',
  'edit',
  'security',
  'verify',
  'portal',
  'research',
  'methods',
  'ai',
] as const;

const tools = defineCollection({
  loader: glob({ pattern: '*.yaml', base: './src/content/tools' }),
  schema: z.object({
    /** Short tool name used in lists and breadcrumbs, e.g. "Compress PDF". */
    name: z.string(),
    /** <title>, ≤ 60 chars. */
    title: z.string().max(60),
    /** Meta description, ≤ 160 chars. */
    description: z.string().max(160),
    /** One-line value prop under the H1. */
    lede: z.string(),
    /** One-line description for tool index rows. */
    summary: z.string().max(90),
    category: z.enum(categories),
    phase: z.number().int().min(1).max(3),
    status: z.enum(['live', 'beta', 'planned']).default('planned'),
    /**
     * sealed: files processed in the network-blocked workspace.
     * public-apis: sends non-file data (e.g. reference strings) to named public APIs.
     * ai: sends extracted text to an AI service (opt-in).
     * no-files: calculator, no file input.
     */
    network: z.enum(['sealed', 'public-apis', 'ai', 'no-files']),
    /** Named services contacted when network is public-apis or ai. */
    services: z.array(z.string()).default([]),
    /** Accepted input, as an <input accept> string. */
    accept: z.string().optional(),
    /** Numbered how-to steps (a real sequence). */
    steps: z.array(z.string()).min(2),
    /** Below-fold explanatory sections. Body is plain text; blank lines split paragraphs. */
    sections: z
      .array(
        z.object({
          heading: z.string(),
          body: z.string(),
          /** Optional display lines shown after the body: formulas or a worked calculation, one step per line. */
          formula: z.array(z.string()).optional(),
          /** Optional text after the formula block (e.g. what the result means). Blank lines split paragraphs. */
          after: z.string().optional(),
        }),
      )
      .default([]),
    /** Visible FAQ; also emitted as FAQPage JSON-LD with identical text. */
    faq: z.array(z.object({ q: z.string(), a: z.string() })).default([]),
    /** Slugs of related tools (missing slugs are ignored at render time). */
    related: z.array(z.string()).default([]),
    /**
     * Landing pages only: embed this tool's workspace (src/tools/<workspace>.astro) instead of one
     * of their own, with `preset` passed to it as option values. See src/lib/workspace/preset.ts.
     */
    workspace: z.string().optional(),
    /** Option values for the embedded workspace's form, by field name, e.g. { target: '1' }. */
    preset: z.record(z.string(), z.string()).default({}),
    /**
     * On a tool with landing pages: a compact list of them under the workspace, also shown on each
     * landing page (minus itself). Every page listed must set `workspace:` to this tool.
     */
    /** label heads the row on the base tool; otherLabel heads it on landing pages, where the first chip links back to the base tool (baseLabel, default its name). */
    variants: z.object({ label: z.string(), otherLabel: z.string().optional(), baseLabel: z.string().optional(), pages: z.array(z.string()).min(1) }).optional(),
    /** Search aliases for the ⌘K filter, e.g. ["shrink", "reduce size"]. */
    aliases: z.array(z.string()).default([]),
  }),
});

export const collections = { tools };
