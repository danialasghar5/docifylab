import type { Category } from './categories';

/** A pillar hub page: one URL that lists every tool in its categories (variants included). */
export interface Hub {
  slug: 'pdf-tools' | 'research-lab' | 'portal-tools';
  name: string;
  title: string;
  description: string;
  intro: string[];
  groups: { category: Category; heading: string; blurb: string }[];
}

export const hubs: Hub[] = [
  {
    slug: 'pdf-tools',
    name: 'Document tools',
    title: 'Document tools: PDF, scan and image tools that run on your device | DocifyLab',
    description:
      'Merge, split, compress, convert, protect, redact and check PDFs, scans and images in your browser. Files are processed on your device and never uploaded.',
    intro: [
      'Every tool here opens your PDF, scan or image in this browser tab and writes the result back to your device. There is no upload step, so contracts, statements and medical letters never leave your computer.',
      'Where a job can go wrong quietly, the tool checks its own work: the statement converter reconciles running balances, the compressor reports the size it reached, and the redaction checker shows any text still hiding under black boxes.',
    ],
    groups: [
      { category: 'organize', heading: 'Organize pages', blurb: 'Combine files, split them apart and turn pages the right way up.' },
      { category: 'optimize', heading: 'Make files smaller', blurb: 'Shrink PDFs, or aim for an exact upload limit.' },
      { category: 'convert', heading: 'Convert', blurb: 'Move between PDF, images, text and spreadsheets.' },
      { category: 'edit', heading: 'Edit', blurb: 'Number, sign, watermark and compare documents.' },
      { category: 'security', heading: 'Passwords and redaction', blurb: 'Lock and unlock files, and remove what should not be there.' },
      { category: 'verify', heading: 'Check and verify', blurb: 'Checks that show their evidence instead of a verdict.' },
    ],
  },
  {
    slug: 'research-lab',
    name: 'Research Lab',
    title: 'Research Lab: reference checks and research-methods calculators | DocifyLab',
    description:
      'Check references against Crossref and OpenAlex, convert citation styles, and calculate sample size, effect size and Cronbach’s alpha with the working shown.',
    intro: [
      'Tools for the parts of a thesis or paper that reviewers check line by line: the reference list and the numbers in the methods section.',
      'Reference tools look each entry up in Crossref and OpenAlex and say which ones exist, which have wrong details and which were retracted. Only the text of each reference is sent, never your file. The calculators run entirely on your device, show every step of the working, cite their sources and give you a sentence to adapt for your methods chapter.',
    ],
    groups: [
      { category: 'research', heading: 'References and manuscripts', blurb: 'Find, check and reformat the reference list.' },
      { category: 'methods', heading: 'Research-methods calculators', blurb: 'Sample size, reliability, effect sizes and test choice, with the working shown.' },
      { category: 'ai', heading: 'AI tools', blurb: 'Opt-in extraction that cites the page it came from.' },
    ],
  },
  {
    slug: 'portal-tools',
    name: 'Portal & ID tools',
    title: 'Upload-limit and page-size tools for application portals | DocifyLab',
    description:
      'Get PDFs under a portal’s size limit and onto the page size it expects, for job, university, visa and court e-filing uploads. Nothing is uploaded to us.',
    intro: [
      'Application portals reject files for small, specific reasons: a PDF over 200 KB, a scan on a different page size from the rest, a photo the wrong dimensions. These tools fix one rule at a time and tell you whether the result meets it.',
      'Everything runs on your device, which matters when the documents are passports, transcripts and bank statements.',
    ],
    groups: [{ category: 'portal', heading: 'Size limits and page sizes', blurb: 'Hit a stated upload limit or page size.' }],
  },
];

export const hubFor = (category: Category): Hub =>
  hubs.find((h) => h.groups.some((g) => g.category === category)) ?? hubs[0]!;
