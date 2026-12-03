import { describe, expect, it } from 'vitest';
import { NODES, ROOT_NODE, reachableTests, resolveTest, TESTS } from './test-selector';

// Expected recommendations follow the standard decision charts in Field (2018), Discovering Statistics
// Using IBM SPSS Statistics (5th ed.), and the parametric/nonparametric pairings in common use.

function rec(answers: Parameters<typeof resolveTest>[0]): string {
  const r = resolveTest(answers);
  if (r.status !== 'complete') throw new Error(`expected complete, got ${r.status}`);
  return r.recommendation.id;
}

describe('resolveTest key paths', () => {
  it.each([
    [
      {
        goal: 'compare',
        outcome: 'continuous',
        groups: 'two',
        design: 'independent',
        assumptions: 'met',
      },
      'independentT',
    ],
    [
      {
        goal: 'compare',
        outcome: 'continuous',
        groups: 'two',
        design: 'independent',
        assumptions: 'unequalVariance',
      },
      'welchT',
    ],
    [
      {
        goal: 'compare',
        outcome: 'continuous',
        groups: 'two',
        design: 'independent',
        assumptions: 'notMet',
      },
      'mannWhitney',
    ],
    [
      {
        goal: 'compare',
        outcome: 'continuous',
        groups: 'two',
        design: 'paired',
        assumptions: 'met',
      },
      'pairedT',
    ],
    [
      {
        goal: 'compare',
        outcome: 'continuous',
        groups: 'two',
        design: 'paired',
        assumptions: 'notMet',
      },
      'wilcoxonSignedRank',
    ],
    [
      {
        goal: 'compare',
        outcome: 'continuous',
        groups: 'threePlus',
        design: 'independent',
        assumptions: 'met',
      },
      'oneWayAnova',
    ],
    [
      {
        goal: 'compare',
        outcome: 'continuous',
        groups: 'threePlus',
        design: 'independent',
        assumptions: 'notMet',
      },
      'kruskalWallis',
    ],
    [
      {
        goal: 'compare',
        outcome: 'continuous',
        groups: 'threePlus',
        design: 'paired',
        assumptions: 'met',
      },
      'rmAnova',
    ],
    [
      {
        goal: 'compare',
        outcome: 'continuous',
        groups: 'threePlus',
        design: 'paired',
        assumptions: 'notMet',
      },
      'friedman',
    ],
    [{ goal: 'compare', outcome: 'continuous', groups: 'one', assumptions: 'met' }, 'oneSampleT'],
    [
      { goal: 'compare', outcome: 'categorical', groups: 'two', design: 'independent' },
      'chiSquareIndependence',
    ],
    [{ goal: 'compare', outcome: 'categorical', groups: 'two', design: 'paired' }, 'mcnemar'],
    [{ goal: 'compare', outcome: 'categorical', groups: 'one' }, 'chiSquareGof'],
    [{ goal: 'compare', outcome: 'ordinal', groups: 'two', design: 'independent' }, 'mannWhitney'],
    [{ goal: 'relate', variables: 'bothContinuous', assumptions: 'met' }, 'pearson'],
    [{ goal: 'relate', variables: 'bothContinuous', assumptions: 'notMet' }, 'spearman'],
    [{ goal: 'relate', variables: 'bothCategorical' }, 'chiSquareIndependence'],
    [{ goal: 'predict', outcome: 'continuous', predictors: 'several' }, 'multipleRegression'],
    [{ goal: 'predict', outcome: 'binary' }, 'logisticRegression'],
  ] as const)('%o → %s', (answers, expected) => {
    expect(rec(answers)).toBe(expected);
  });
});

describe('resolveTest behaviour', () => {
  it('returns the next question when answers are missing', () => {
    const r = resolveTest({ goal: 'compare', outcome: 'continuous' });
    expect(r.status).toBe('incomplete');
    if (r.status === 'incomplete') {
      expect(r.next.id).toBe('contGroups');
      expect(r.path.map((p) => p.answerId)).toEqual(['compare', 'continuous']);
    }
  });

  it('starts at the root with no answers', () => {
    const r = resolveTest({});
    expect(r.status === 'incomplete' && r.next.id).toBe(ROOT_NODE);
  });

  it('reports an invalid answer', () => {
    const r = resolveTest({ goal: 'compare', outcome: 'banana' });
    expect(r.status).toBe('invalid');
  });

  it('every recommendation has an alternative, assumptions and an APA template', () => {
    for (const t of Object.values(TESTS)) {
      expect(t.alternative.name.length).toBeGreaterThan(0);
      expect(t.assumptions.length).toBeGreaterThan(0);
      expect(t.apaTemplate).toMatch(/\*p\* = \{p\}/);
    }
  });

  it('the tree is well formed: every link resolves and every test is reachable', () => {
    for (const node of Object.values(NODES)) {
      for (const o of node.options) {
        if (o.next.startsWith('test:')) expect(TESTS[o.next.slice(5)]).toBeDefined();
        else expect(NODES[o.next]).toBeDefined();
      }
    }
    expect(reachableTests()).toEqual(new Set(Object.keys(TESTS)));
  });
});
