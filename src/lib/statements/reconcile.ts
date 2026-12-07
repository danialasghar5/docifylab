/**
 * Running-balance check. Each printed balance must equal the previous balance plus money in
 * minus money out (bank accounts), or plus charges minus payments (credit cards, where the
 * balance is what you owe). All values are integer minor units.
 */

/**
 * bank: credits (money in) raise the balance.
 * card: debits (charges) raise the balance, as on a credit-card statement.
 */
export type BalanceConvention = 'bank' | 'card';

export interface Movement {
  /** Money out / charge, ≥ 0. */
  debit: number | null;
  /** Money in / payment or refund, ≥ 0. */
  credit: number | null;
  /** Balance printed on this row, if any. */
  balance: number | null;
}

export type CheckStatus =
  /** Printed balance matches. */
  | 'ok'
  /** Printed balance differs from previous + movement. */
  | 'flagged'
  /** First printed balance with no opening balance: it becomes the starting point. */
  | 'start'
  /** No printed balance on this row. */
  | 'none';

export interface RowCheck {
  status: CheckStatus;
  /** What the balance should be, when it could be worked out. */
  expected: number | null;
  printed: number | null;
}

export interface Reconciliation {
  /** False when no row printed a balance, so there was nothing to check against. */
  ran: boolean;
  checks: RowCheck[];
  /** Rows compared with a printed balance (ok + flagged). */
  checked: number;
  reconciled: number;
  flagged: number;
  opening: number | null;
  /** 'statement' when printed; 'derived' when worked back from the first row's balance. */
  openingSource: 'statement' | 'derived' | null;
  /** Last running balance (printed when available). */
  closing: number | null;
  totalIn: number;
  totalOut: number;
  /** Printed closing balance compared with the running balance, when the statement prints one. */
  closingCheck: { printed: number; expected: number; ok: boolean } | null;
}

function delta(m: Movement, convention: BalanceConvention): number {
  const inn = m.credit ?? 0;
  const out = m.debit ?? 0;
  return convention === 'bank' ? inn - out : out - inn;
}

export function reconcile(
  rows: Movement[],
  opts: { opening?: number | null; closing?: number | null; convention: BalanceConvention },
): Reconciliation {
  const { convention } = opts;
  let opening = opts.opening ?? null;
  let openingSource: Reconciliation['openingSource'] = opening === null ? null : 'statement';
  let prev = opening;
  const checks: RowCheck[] = [];
  let totalIn = 0;
  let totalOut = 0;
  for (const row of rows) {
    totalIn += row.credit ?? 0;
    totalOut += row.debit ?? 0;
    const change = delta(row, convention);
    if (prev === null) {
      if (row.balance !== null) {
        opening = row.balance - change;
        openingSource = 'derived';
        checks.push({ status: 'start', expected: null, printed: row.balance });
        prev = row.balance;
      } else {
        checks.push({ status: 'none', expected: null, printed: null });
      }
      continue;
    }
    const expected = prev + change;
    if (row.balance === null) {
      checks.push({ status: 'none', expected, printed: null });
      prev = expected;
    } else {
      checks.push({
        status: row.balance === expected ? 'ok' : 'flagged',
        expected,
        printed: row.balance,
      });
      // Carry on from the printed figure, so one bad row doesn't flag every row after it.
      prev = row.balance;
    }
  }
  const ran = rows.some((r) => r.balance !== null);
  const reconciled = checks.filter((c) => c.status === 'ok').length;
  const flagged = checks.filter((c) => c.status === 'flagged').length;
  let closing = prev;
  let closingCheck: Reconciliation['closingCheck'] = null;
  if (!ran) {
    // No running balance: the best available check is opening + movements = printed closing.
    closing =
      opts.opening != null
        ? opts.opening + rows.reduce((s, r) => s + delta(r, convention), 0)
        : null;
  }
  if (opts.closing != null && closing !== null) {
    closingCheck = { printed: opts.closing, expected: closing, ok: opts.closing === closing };
  }
  return {
    ran,
    checks,
    checked: reconciled + flagged,
    reconciled,
    flagged,
    opening,
    openingSource,
    closing: opts.closing ?? closing,
    totalIn,
    totalOut,
    closingCheck,
  };
}
