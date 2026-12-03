/**
 * State for the statistical test selector: answers keyed by question kind,
 * kept in step with the path through the decision tree and stored in the URL
 * hash so a result can be reopened.
 */
import { type PathEntry, type QuestionId, resolveTest } from '../methods';

export type Answers = Partial<Record<QuestionId, string>>;

const KEYS: QuestionId[] = [
  'goal',
  'outcome',
  'groups',
  'design',
  'assumptions',
  'variables',
  'predictors',
];

/** Answers that lie on the path, in order (drops anything stale). */
export function answersFromPath(path: PathEntry[]): Answers {
  const a: Answers = {};
  for (const p of path) a[p.asks] = p.answerId;
  return a;
}

/** Answer the current question: keeps the earlier answers on the path and adds this one. */
export function answer(path: PathEntry[], asks: QuestionId, answerId: string): Answers {
  return { ...answersFromPath(path), [asks]: answerId };
}

/** Go back one question: drop the last answer on the path. */
export function back(path: PathEntry[]): Answers {
  return answersFromPath(path.slice(0, -1));
}

/** Read answers from a hash like "#goal=compare&outcome=continuous". Invalid answers are dropped. */
export function answersFromHash(hash: string): Answers {
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  const raw: Answers = {};
  for (const k of KEYS) {
    const v = params.get(k);
    if (v) raw[k] = v;
  }
  // Keep only the answers that form a valid path from the root.
  const res = resolveTest(raw);
  return answersFromPath(res.path);
}

export function answersToHash(path: PathEntry[]): string {
  const params = new URLSearchParams();
  for (const p of path) params.set(p.asks, p.answerId);
  const s = params.toString();
  return s ? `#${s}` : '';
}
