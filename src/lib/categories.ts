import type { categories } from '../content.config';

export type Category = (typeof categories)[number];

export const categoryMeta: Record<Category, { label: string; blurb: string }> = {
  organize: { label: 'Organize', blurb: 'Merge, split, reorder and rotate pages' },
  optimize: { label: 'Optimize', blurb: 'Make files smaller and check what is inside' },
  convert: { label: 'Convert', blurb: 'Move between PDF, images and text' },
  edit: { label: 'Edit', blurb: 'Number, sign, watermark and compare' },
  security: { label: 'Security', blurb: 'Passwords, redaction and metadata' },
  verify: { label: 'Check & verify', blurb: 'Checks that show their evidence: redaction, edits, signatures, accessibility' },
  portal: { label: 'Portal & ID', blurb: 'Hit upload limits and document specs for forms, visas and applications' },
  research: { label: 'Research Lab', blurb: 'References, citations and manuscript checks' },
  methods: { label: 'Research methods', blurb: 'Calculators that show their working' },
  ai: { label: 'AI tools', blurb: 'Opt-in, page-cited extraction' },
};

export const pdfToolCategories: Category[] = ['organize', 'optimize', 'convert', 'edit', 'security', 'verify'];
export const labCategories: Category[] = ['research', 'methods', 'ai'];
