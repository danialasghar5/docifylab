import type { Category } from './categories';

/**
 * Tools on the roadmap that have no content file yet. The homepage shows
 * them as unlinked "Coming soon" cards. Once src/content/tools/<slug>.yaml
 * exists, the collection entry takes over and the card links to its page.
 */
export const upcoming: { slug: string; name: string; summary: string; category: Category }[] = [
  { slug: 'organize-pdf', name: 'Organize PDF', summary: 'Reorder, delete and add pages in one view', category: 'organize' },
  { slug: 'scan-to-pdf', name: 'Scan to PDF', summary: 'Turn phone photos of pages into a clean, small PDF', category: 'convert' },
  { slug: 'ocr-pdf', name: 'OCR PDF', summary: 'Make scanned PDFs searchable and selectable', category: 'convert' },
  { slug: 'pdf-to-markdown', name: 'PDF to Markdown', summary: 'Clean Markdown for notes, docs and AI assistants', category: 'convert' },
  { slug: 'pdf-to-pdfa', name: 'PDF to PDF/A', summary: 'Archive-ready PDFs for thesis repositories', category: 'optimize' },
  { slug: 'add-page-numbers', name: 'Add page numbers', summary: 'Number pages with your position, start and format', category: 'edit' },
  { slug: 'watermark-pdf', name: 'Watermark PDF', summary: 'Stamp text or an image on every page', category: 'edit' },
  { slug: 'sign-pdf', name: 'Sign PDF', summary: 'Draw, type or upload your signature and place it', category: 'edit' },
  { slug: 'crop-pdf', name: 'Crop PDF', summary: 'Trim margins on one page or the whole document', category: 'edit' },
  { slug: 'compare-pdf', name: 'Compare PDF', summary: 'See every change between two drafts', category: 'edit' },
  { slug: 'redact-pdf', name: 'Redact PDF', summary: 'Remove sensitive text for good, not just cover it', category: 'security' },
  { slug: 'remove-pdf-metadata', name: 'Remove metadata', summary: 'Strip author, software and hidden details', category: 'security' },
  { slug: 'bank-statement-checker', name: 'Bank statement checker', summary: 'Check running balances line by line and show edit signals', category: 'verify' },
  { slug: 'pdf-ua-checker', name: 'PDF/UA checker', summary: 'PDF/UA-1 tagging checks, each tied to its Matterhorn checkpoint', category: 'verify' },
  { slug: 'manuscript-checker', name: 'Manuscript checker', summary: 'Check margins, fonts and references against a style guide', category: 'research' },
  { slug: 'academic-formatter', name: 'Academic formatter', summary: 'Format a Word manuscript to APA, IEEE or a thesis template', category: 'research' },
  { slug: 'paper-insights', name: 'Paper insights', summary: 'Methods, sample, limitations and gaps, each with its page', category: 'ai' },
  { slug: 'literature-matrix', name: 'Literature matrix', summary: 'Compare many papers side by side in one table', category: 'ai' },
];
