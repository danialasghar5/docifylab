/** Shared types for the reference pipeline (PROJECT_PLAN.md §4.1). Framework-free, no DOM. */

export interface PersonName {
  family: string;
  given?: string;
}

/** One reference entry as found in a document or pasted list. */
export interface ExtractedReference {
  /** 0-based position in the list. */
  index: number;
  /** Numbering label as printed, e.g. "1" for "[1]" or "1.". */
  label?: string;
  /** Entry text with line wraps and hyphenation joined, numbering label removed. */
  text: string;
}

export type ReferenceKind =
  | 'article'
  | 'book'
  | 'chapter'
  | 'thesis'
  | 'conference'
  | 'report'
  | 'web'
  | 'unknown';

/** Heuristic field parse of one entry. Every field except raw/authors is optional. */
export interface ParsedReference {
  raw: string;
  doi?: string;
  year?: number;
  title?: string;
  authors: PersonName[];
  /** True when the author list ends with "et al." or similar. */
  etAl?: boolean;
  container?: string;
  volume?: string;
  issue?: string;
  pages?: string;
  url?: string;
  publisher?: string;
  /** Best guess at the kind of work, used for hints and CSL type. */
  kind: ReferenceKind;
}

export type SourceName = 'crossref' | 'openalex';

/** A candidate record from Crossref or OpenAlex, normalized for scoring. */
export interface CandidateRecord {
  source: SourceName;
  doi?: string;
  title?: string;
  year?: number;
  authors: PersonName[];
  container?: string;
  volume?: string;
  issue?: string;
  pages?: string;
  /** Source-specific type, e.g. Crossref "journal-article" or OpenAlex "article". */
  type?: string;
  /** The untouched API record (Crossref `message` or OpenAlex work). */
  raw: unknown;
}

export type DiffField =
  | 'doi'
  | 'title'
  | 'year'
  | 'authors'
  | 'container'
  | 'volume'
  | 'issue'
  | 'pages';

export interface FieldDiff {
  field: DiffField;
  /** Value as written in the reference. */
  cited: string;
  /** Value in the matched record. */
  found: string;
  /** major: changes the verdict to mismatch. minor: shown, still matched (e.g. year off by one). */
  severity: 'major' | 'minor';
  note?: string;
}

export interface MatchScores {
  /** 0–1 token Dice similarity of titles (or title containment in the raw string). */
  title: number;
  /** 1 exact, 0.5 within one year, 0 otherwise; null when either side has no year. */
  year: number | null;
  /** 1 first author matches, 0.5 author appears elsewhere in the list, 0 no match; null when unknown. */
  firstAuthor: number | null;
  /** 0–1 container similarity (abbreviation-aware); null when unknown. */
  container: number | null;
  /** Weighted combination of the available components. */
  overall: number;
}

export type UpdateKind =
  | 'retraction'
  | 'expression-of-concern'
  | 'correction'
  | 'reinstatement'
  | 'other';

export interface UpdateNotice {
  /** updated-by: this work is updated by the notice. update-to: this work IS the notice. relation: from `relation`. openalex: OpenAlex is_retracted flag. */
  direction: 'updated-by' | 'update-to' | 'relation' | 'openalex';
  kind: UpdateKind;
  /** Raw type as given by the source, e.g. "partial_retraction". */
  type: string;
  /** DOI of the notice (updated-by) or of the work being updated (update-to). */
  doi?: string;
  label?: string;
  /** ISO date (YYYY-MM-DD or shorter) of the update. */
  date?: string;
  /** "publisher" or "retraction-watch" when Crossref says so. */
  source?: string;
  recordId?: string;
}

export type RetractionStatus =
  | 'retracted'
  | 'expression-of-concern'
  | 'corrected'
  | 'is-notice'
  | 'none';

export interface RetractionInfo {
  status: RetractionStatus;
  notices: UpdateNotice[];
  /** Plain-language summary for the UI. Empty when status is none. */
  message: string;
}

export type Verdict = 'matched' | 'mismatch' | 'not-found' | 'unchecked';

export interface CheckResult {
  index: number;
  parsed: ParsedReference;
  verdict: Verdict;
  /** 0–1, present for matched and mismatch. */
  confidence?: number;
  scores?: MatchScores;
  /** Best record found (Crossref preferred when both exist). */
  record?: CandidateRecord;
  diffs: FieldDiff[];
  /** One plain sentence for the UI. */
  message: string;
  /** Extra guidance, e.g. books and theses are often not indexed. */
  hints: string[];
  retraction?: RetractionInfo;
  /** Sources that answered (successfully) for this entry. */
  sourcesChecked: SourceName[];
  /** For unchecked: what went wrong. */
  error?: string;
}
