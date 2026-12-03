/**
 * Statistical test selector: a decision tree as plain data plus a resolver.
 *
 * The tree asks about the research goal, the outcome's measurement level, the
 * number of groups, whether observations are paired, and whether parametric
 * assumptions are reasonable. Each leaf recommends a test, a nonparametric (or
 * robust) alternative, the assumptions to check, and an APA 7 reporting
 * template with {placeholders}.
 *
 * Sources: Field (2018) Discovering statistics using IBM SPSS Statistics (5th ed.);
 * APA (2020) Publication manual, 7th ed., §6.43–6.46 and Table 6.5.
 */

export type QuestionId =
  | 'goal'
  | 'outcome'
  | 'groups'
  | 'design'
  | 'assumptions'
  | 'variables'
  | 'predictors';

export interface Option {
  id: string;
  label: string;
  /** Help text shown under the option. */
  hint?: string;
  /** Next question node id, or a leaf (test) id prefixed with "test:". */
  next: string;
}

export interface QuestionNode {
  id: string;
  /** The answer key this node fills (several nodes can ask the same kind of question). */
  asks: QuestionId;
  question: string;
  help?: string;
  options: Option[];
}

export interface TestRecommendation {
  id: string;
  name: string;
  /** What the test answers, in one sentence. */
  purpose: string;
  alternative: { name: string; when: string };
  assumptions: string[];
  effectSize: string;
  /** APA template with {placeholders}; italics are marked with *asterisks*, subscripts with <sub></sub>. */
  apaTemplate: string;
  notes?: string[];
}

const ASSUME = {
  independence:
    'Observations are independent (each participant contributes one score per condition).',
  normalGroups:
    'The outcome is roughly normal within each group (or each group has n ≥ 30); check with Q–Q plots rather than relying only on Shapiro–Wilk.',
  normalDiffs: 'The paired differences are roughly normal (or n ≥ 30).',
  homogeneity: "Variances are similar across groups (Levene's test, or largest/smallest SD < 2).",
  outliers: 'No extreme outliers that distort the means.',
  sphericity: "Sphericity (Mauchly's test); apply the Greenhouse–Geisser correction if violated.",
  expected: 'Expected counts of at least 5 in at least 80% of cells and none below 1.',
  linearity: 'The relationship is linear (check a scatterplot).',
  residuals: 'Residuals are roughly normal with constant variance (homoscedasticity).',
  multicollinearity: 'Predictors are not highly correlated (VIF below about 5–10).',
  ordinalShape: 'For a comparison of medians, the group distributions have a similar shape.',
} as const;

export const TESTS: Record<string, TestRecommendation> = {
  oneSampleT: {
    id: 'oneSampleT',
    name: 'One-sample t-test',
    purpose: 'Tests whether a sample mean differs from a known or hypothesised value.',
    alternative: {
      name: 'Wilcoxon signed-rank test (one sample)',
      when: 'the outcome is ordinal or clearly non-normal in a small sample',
    },
    assumptions: [
      ASSUME.independence,
      'The outcome is roughly normal (or n ≥ 30).',
      ASSUME.outliers,
    ],
    effectSize: "Cohen's d = (M − μ0) / SD",
    apaTemplate:
      'The sample mean (*M* = {m}, *SD* = {sd}) was {higher/lower than} {mu0}, *t*({df}) = {t}, *p* = {p}, *d* = {d}.',
  },
  wilcoxonOneSample: {
    id: 'wilcoxonOneSample',
    name: 'Wilcoxon signed-rank test (one sample)',
    purpose:
      'Tests whether the median differs from a hypothesised value, without assuming normality.',
    alternative: { name: 'Sign test', when: 'the distribution around the median is not symmetric' },
    assumptions: [
      ASSUME.independence,
      'The outcome is at least ordinal and roughly symmetric around the median.',
    ],
    effectSize: 'r = z / √n',
    apaTemplate: 'The median ({mdn}) differed from {value}, *z* = {z}, *p* = {p}, *r* = {r}.',
  },
  independentT: {
    id: 'independentT',
    name: "Independent-samples t-test (Student's)",
    purpose: 'Compares the means of two independent groups.',
    alternative: {
      name: 'Mann–Whitney U test',
      when: 'the outcome is ordinal or clearly non-normal in small groups',
    },
    assumptions: [ASSUME.independence, ASSUME.normalGroups, ASSUME.homogeneity, ASSUME.outliers],
    effectSize: "Cohen's d or Hedges' g with 95% CI",
    apaTemplate:
      '{Group 1} (*M* = {m1}, *SD* = {sd1}) scored {higher/lower} than {group 2} (*M* = {m2}, *SD* = {sd2}), *t*({df}) = {t}, *p* = {p}, *d* = {d}, 95% CI [{ll}, {ul}].',
    notes: [
      "Many methodologists recommend Welch's t-test by default because it loses little when variances are equal.",
    ],
  },
  welchT: {
    id: 'welchT',
    name: "Welch's t-test",
    purpose: 'Compares the means of two independent groups without assuming equal variances.',
    alternative: {
      name: 'Mann–Whitney U test',
      when: 'the outcome is ordinal or clearly non-normal in small groups',
    },
    assumptions: [ASSUME.independence, ASSUME.normalGroups, ASSUME.outliers],
    effectSize: "Cohen's d (average-SD version) or Hedges' g with 95% CI",
    apaTemplate:
      "{Group 1} (*M* = {m1}, *SD* = {sd1}) scored {higher/lower} than {group 2} (*M* = {m2}, *SD* = {sd2}), Welch's *t*({df}) = {t}, *p* = {p}, *d* = {d}.",
    notes: ['Report the Welch–Satterthwaite df to two decimals.'],
  },
  mannWhitney: {
    id: 'mannWhitney',
    name: 'Mann–Whitney U test',
    purpose: 'Compares two independent groups on an ordinal or non-normal outcome.',
    alternative: {
      name: "Welch's t-test (or a bootstrap CI for the mean difference)",
      when: 'groups are large enough for the means to be trustworthy',
    },
    assumptions: [ASSUME.independence, 'The outcome is at least ordinal.', ASSUME.ordinalShape],
    effectSize: 'r = z / √N, or the rank-biserial correlation',
    apaTemplate:
      '{Group 1} (*Mdn* = {mdn1}) differed from {group 2} (*Mdn* = {mdn2}), *U* = {U}, *z* = {z}, *p* = {p}, *r* = {r}.',
  },
  pairedT: {
    id: 'pairedT',
    name: 'Paired-samples t-test',
    purpose: 'Compares two means from the same participants (before/after, matched pairs).',
    alternative: {
      name: 'Wilcoxon signed-rank test',
      when: 'the differences are ordinal or clearly non-normal in a small sample',
    },
    assumptions: [
      'Pairs are independent of each other.',
      ASSUME.normalDiffs,
      'No extreme outliers in the differences.',
    ],
    effectSize: "Cohen's d_z = M_diff / SD_diff (or d_av; say which)",
    apaTemplate:
      'Scores were {higher/lower} at {time 2} (*M* = {m2}, *SD* = {sd2}) than at {time 1} (*M* = {m1}, *SD* = {sd1}), *t*({df}) = {t}, *p* = {p}, *d* = {d}.',
  },
  wilcoxonSignedRank: {
    id: 'wilcoxonSignedRank',
    name: 'Wilcoxon signed-rank test',
    purpose: 'Compares two related measurements on an ordinal or non-normal outcome.',
    alternative: { name: 'Sign test', when: 'differences are not symmetric around the median' },
    assumptions: [
      'Pairs are independent of each other.',
      'The outcome is at least ordinal; differences are roughly symmetric.',
    ],
    effectSize: 'r = z / √N (N = number of pairs)',
    apaTemplate:
      'Scores at {time 2} (*Mdn* = {mdn2}) were {higher/lower} than at {time 1} (*Mdn* = {mdn1}), *T* = {T}, *z* = {z}, *p* = {p}, *r* = {r}.',
  },
  oneWayAnova: {
    id: 'oneWayAnova',
    name: 'One-way ANOVA',
    purpose: 'Compares the means of three or more independent groups.',
    alternative: {
      name: 'Kruskal–Wallis H test',
      when: 'the outcome is ordinal or clearly non-normal in small groups',
    },
    assumptions: [ASSUME.independence, ASSUME.normalGroups, ASSUME.homogeneity, ASSUME.outliers],
    effectSize: 'η² or ω² (ω² is less biased)',
    apaTemplate:
      'There was a {significant/non-significant} effect of {factor} on {outcome}, *F*({df1}, {df2}) = {F}, *p* = {p}, ω² = {omega2}.',
    notes: [
      'Follow a significant result with planned contrasts or post hoc tests (e.g. Tukey HSD, Games–Howell if variances differ).',
    ],
  },
  welchAnova: {
    id: 'welchAnova',
    name: "Welch's ANOVA",
    purpose: 'Compares three or more independent group means without assuming equal variances.',
    alternative: {
      name: 'Kruskal–Wallis H test',
      when: 'the outcome is ordinal or clearly non-normal in small groups',
    },
    assumptions: [ASSUME.independence, ASSUME.normalGroups, ASSUME.outliers],
    effectSize: 'ω² (adjusted) or η²',
    apaTemplate:
      "There was a {significant/non-significant} effect of {factor} on {outcome}, Welch's *F*({df1}, {df2}) = {F}, *p* = {p}.",
    notes: ['Use Games–Howell for post hoc comparisons.'],
  },
  kruskalWallis: {
    id: 'kruskalWallis',
    name: 'Kruskal–Wallis H test',
    purpose: 'Compares three or more independent groups on an ordinal or non-normal outcome.',
    alternative: {
      name: "Welch's ANOVA",
      when: 'groups are large enough for means to be trustworthy',
    },
    assumptions: [ASSUME.independence, 'The outcome is at least ordinal.', ASSUME.ordinalShape],
    effectSize: 'ε² = H / (N − 1), or η²_H',
    apaTemplate:
      '{Outcome} differed across {factor} groups, *H*({df}) = {H}, *p* = {p}, ε² = {epsilon2}.',
    notes: ["Follow up with Dunn's pairwise tests and a multiple-comparison correction."],
  },
  rmAnova: {
    id: 'rmAnova',
    name: 'Repeated-measures ANOVA',
    purpose: 'Compares three or more related means (same participants measured repeatedly).',
    alternative: { name: 'Friedman test', when: 'the outcome is ordinal or clearly non-normal' },
    assumptions: [ASSUME.normalDiffs, ASSUME.sphericity, ASSUME.outliers],
    effectSize: 'Partial η² or generalized η²',
    apaTemplate:
      '{Outcome} changed across {conditions}, *F*({df1}, {df2}) = {F}, *p* = {p}, η²p = {eta2p}{, Greenhouse–Geisser corrected}.',
  },
  friedman: {
    id: 'friedman',
    name: 'Friedman test',
    purpose: 'Compares three or more related measurements on an ordinal or non-normal outcome.',
    alternative: { name: 'Repeated-measures ANOVA', when: 'differences are roughly normal' },
    assumptions: [
      'Participants are independent of each other.',
      'The outcome is at least ordinal.',
    ],
    effectSize: "Kendall's W = χ² / (N(k − 1))",
    apaTemplate:
      '{Outcome} differed across {conditions}, χ²({df}, *N* = {n}) = {chi2}, *p* = {p}, *W* = {W}.',
  },
  chiSquareGof: {
    id: 'chiSquareGof',
    name: 'Chi-square goodness-of-fit test',
    purpose: 'Tests whether observed category counts match expected proportions.',
    alternative: { name: 'Exact binomial or multinomial test', when: 'expected counts are small' },
    assumptions: [ASSUME.independence, 'Expected count of at least 5 in every category.'],
    effectSize: "Cohen's w",
    apaTemplate:
      'The distribution of {variable} differed from {expected}, χ²({df}, *N* = {n}) = {chi2}, *p* = {p}.',
  },
  chiSquareIndependence: {
    id: 'chiSquareIndependence',
    name: 'Chi-square test of independence',
    purpose:
      'Tests whether two categorical variables are associated (or whether proportions differ between independent groups).',
    alternative: {
      name: "Fisher's exact test",
      when: 'expected counts are small (especially in a 2 × 2 table)',
    },
    assumptions: [ASSUME.independence, ASSUME.expected],
    effectSize: "Cramér's V (or φ for 2 × 2; odds ratio with 95% CI)",
    apaTemplate:
      '{Variable 1} was {significantly/not significantly} associated with {variable 2}, χ²({df}, *N* = {n}) = {chi2}, *p* = {p}, *V* = {V}.',
  },
  mcnemar: {
    id: 'mcnemar',
    name: "McNemar's test",
    purpose: 'Compares two related proportions (same participants, binary outcome).',
    alternative: {
      name: 'Exact binomial (McNemar exact) test',
      when: 'discordant pairs number fewer than about 25',
    },
    assumptions: ['Pairs are independent of each other.', 'The outcome is binary.'],
    effectSize: 'Odds ratio of discordant pairs (b / c)',
    apaTemplate:
      'The proportion {outcome} changed from {p1} to {p2}, χ²(1, *N* = {n}) = {chi2}, *p* = {p}.',
  },
  cochranQ: {
    id: 'cochranQ',
    name: "Cochran's Q test",
    purpose: 'Compares three or more related proportions (binary outcome, repeated measures).',
    alternative: {
      name: 'Mixed-effects logistic regression',
      when: 'there are covariates or missing occasions',
    },
    assumptions: ['Participants are independent of each other.', 'The outcome is binary.'],
    effectSize: 'Serlin et al.’s η²_Q = Q / (N(k − 1))',
    apaTemplate:
      'The proportion {outcome} differed across {conditions}, *Q*({df}) = {Q}, *p* = {p}.',
  },
  pearson: {
    id: 'pearson',
    name: 'Pearson correlation',
    purpose:
      'Measures the strength and direction of a linear relationship between two continuous variables.',
    alternative: {
      name: "Spearman's rank correlation",
      when: 'the relationship is monotonic but not linear, data are ordinal, or there are outliers',
    },
    assumptions: [
      ASSUME.independence,
      ASSUME.linearity,
      'Both variables are roughly normal (for the significance test and CI).',
      ASSUME.outliers,
    ],
    effectSize: 'r itself (r² = shared variance)',
    apaTemplate:
      '{Variable 1} was {positively/negatively} correlated with {variable 2}, *r*({df}) = {r}, *p* = {p}, 95% CI [{ll}, {ul}].',
  },
  spearman: {
    id: 'spearman',
    name: "Spearman's rank correlation",
    purpose: 'Measures the strength of a monotonic relationship using ranks.',
    alternative: {
      name: "Kendall's tau-b",
      when: 'the sample is small or there are many tied ranks',
    },
    assumptions: [
      ASSUME.independence,
      'The relationship is monotonic.',
      'Variables are at least ordinal.',
    ],
    effectSize: 'r_s itself',
    apaTemplate:
      '{Variable 1} was {positively/negatively} correlated with {variable 2}, *r*<sub>s</sub>({df}) = {rs}, *p* = {p}.',
  },
  pointBiserial: {
    id: 'pointBiserial',
    name: 'Point-biserial correlation',
    purpose:
      'Measures the relationship between a binary variable and a continuous variable (equivalent to an independent t-test).',
    alternative: {
      name: 'Rank-biserial correlation (from Mann–Whitney U)',
      when: 'the continuous variable is clearly non-normal or ordinal',
    },
    assumptions: [ASSUME.independence, ASSUME.normalGroups, ASSUME.homogeneity],
    effectSize: 'r_pb itself',
    apaTemplate:
      '{Binary variable} was related to {outcome}, *r*<sub>pb</sub>({df}) = {r}, *p* = {p}.',
  },
  simpleRegression: {
    id: 'simpleRegression',
    name: 'Simple linear regression',
    purpose: 'Predicts a continuous outcome from one predictor.',
    alternative: {
      name: 'Robust regression or bootstrapped CIs',
      when: 'residuals are non-normal or heteroscedastic, or there are influential outliers',
    },
    assumptions: [
      ASSUME.independence,
      ASSUME.linearity,
      ASSUME.residuals,
      'No highly influential cases (Cook’s distance).',
    ],
    effectSize: 'R² and the unstandardized slope b with 95% CI',
    apaTemplate:
      '{Predictor} predicted {outcome}, *b* = {b}, 95% CI [{ll}, {ul}], *t*({df}) = {t}, *p* = {p}, *R*² = {R2}.',
  },
  multipleRegression: {
    id: 'multipleRegression',
    name: 'Multiple linear regression',
    purpose: 'Predicts a continuous outcome from several predictors.',
    alternative: {
      name: 'Robust regression or bootstrapped CIs',
      when: 'residuals are non-normal or heteroscedastic',
    },
    assumptions: [
      ASSUME.independence,
      ASSUME.linearity,
      ASSUME.residuals,
      ASSUME.multicollinearity,
      'At least 10–20 cases per predictor.',
    ],
    effectSize: 'R² (adjusted R²), f² = R² / (1 − R²), and b or β for each predictor',
    apaTemplate:
      'The model explained {R2pct}% of the variance in {outcome}, *F*({df1}, {df2}) = {F}, *p* = {p}, *R*² = {R2}. {Predictor} was a {significant} predictor, *b* = {b}, 95% CI [{ll}, {ul}], *p* = {p}.',
  },
  logisticRegression: {
    id: 'logisticRegression',
    name: 'Binary logistic regression',
    purpose: 'Predicts a binary outcome from one or more predictors.',
    alternative: {
      name: 'Firth (penalized) logistic regression or exact logistic regression',
      when: 'events are rare or there is separation',
    },
    assumptions: [
      ASSUME.independence,
      'Linearity of continuous predictors with the log odds (Box–Tidwell).',
      ASSUME.multicollinearity,
      'Roughly 10 or more events per predictor.',
    ],
    effectSize: 'Odds ratios with 95% CI; Nagelkerke R² as a rough fit index',
    apaTemplate:
      '{Predictor} was associated with higher odds of {outcome}, *OR* = {OR}, 95% CI [{ll}, {ul}], *p* = {p}.',
  },
  ordinalRegression: {
    id: 'ordinalRegression',
    name: 'Ordinal logistic regression (proportional odds)',
    purpose: 'Predicts an ordered categorical outcome (e.g. a single Likert item).',
    alternative: {
      name: 'Multinomial logistic regression',
      when: 'the proportional odds assumption fails',
    },
    assumptions: [
      ASSUME.independence,
      'Proportional odds (test of parallel lines).',
      ASSUME.multicollinearity,
    ],
    effectSize: 'Odds ratios with 95% CI',
    apaTemplate:
      '{Predictor} was associated with higher {outcome} categories, *OR* = {OR}, 95% CI [{ll}, {ul}], *p* = {p}.',
  },
  poissonRegression: {
    id: 'poissonRegression',
    name: 'Poisson regression',
    purpose: 'Predicts a count outcome (number of events).',
    alternative: {
      name: 'Negative binomial regression',
      when: 'the variance is much larger than the mean (overdispersion)',
    },
    assumptions: [
      ASSUME.independence,
      'Mean and variance of the counts are similar (no overdispersion).',
      'Linearity on the log scale.',
    ],
    effectSize: 'Incidence rate ratios (IRR) with 95% CI',
    apaTemplate:
      '{Predictor} was associated with a {x}-fold change in {outcome}, IRR = {IRR}, 95% CI [{ll}, {ul}], *p* = {p}.',
  },
};

/** Decision tree. Root node id: "goal". */
export const NODES: Record<string, QuestionNode> = {
  goal: {
    id: 'goal',
    asks: 'goal',
    question: 'What do you want to do?',
    options: [
      {
        id: 'compare',
        label: 'Compare groups or conditions',
        hint: 'e.g. do men and women differ in stress scores?',
        next: 'compareOutcome',
      },
      {
        id: 'relate',
        label: 'Test a relationship between two variables',
        hint: 'e.g. is study time related to marks?',
        next: 'relateVariables',
      },
      {
        id: 'predict',
        label: 'Predict an outcome from one or more variables',
        hint: 'e.g. which factors predict job satisfaction?',
        next: 'predictOutcome',
      },
    ],
  },
  compareOutcome: {
    id: 'compareOutcome',
    asks: 'outcome',
    question: 'What type is the outcome you are comparing?',
    options: [
      {
        id: 'continuous',
        label: 'Continuous (interval or ratio)',
        hint: 'e.g. test score, income, a scale total',
        next: 'contGroups',
      },
      {
        id: 'ordinal',
        label: 'Ordinal (ranked categories)',
        hint: 'e.g. a single Likert item, class rank',
        next: 'ordGroups',
      },
      {
        id: 'categorical',
        label: 'Categorical (counts in categories)',
        hint: 'e.g. yes/no, pass/fail, preferred brand',
        next: 'catGroups',
      },
    ],
  },
  contGroups: {
    id: 'contGroups',
    asks: 'groups',
    question: 'How many groups or conditions?',
    options: [
      { id: 'one', label: 'One group compared with a known value', next: 'contOneAssumptions' },
      { id: 'two', label: 'Two', next: 'contTwoDesign' },
      { id: 'threePlus', label: 'Three or more', next: 'contManyDesign' },
    ],
  },
  contOneAssumptions: {
    id: 'contOneAssumptions',
    asks: 'assumptions',
    question: 'Is the outcome roughly normal (or n ≥ 30) with no extreme outliers?',
    options: [
      { id: 'met', label: 'Yes', next: 'test:oneSampleT' },
      {
        id: 'notMet',
        label: 'No, or not sure with a small sample',
        next: 'test:wilcoxonOneSample',
      },
    ],
  },
  contTwoDesign: {
    id: 'contTwoDesign',
    asks: 'design',
    question: 'Are the two sets of scores from different people or the same people?',
    options: [
      {
        id: 'independent',
        label: 'Different people (independent groups)',
        next: 'contTwoIndAssumptions',
      },
      {
        id: 'paired',
        label: 'Same people or matched pairs (paired)',
        next: 'contTwoPairedAssumptions',
      },
    ],
  },
  contTwoIndAssumptions: {
    id: 'contTwoIndAssumptions',
    asks: 'assumptions',
    question: 'Are the scores roughly normal in each group?',
    help: 'With 30 or more per group, the t-test is fairly robust to non-normality.',
    options: [
      { id: 'met', label: 'Yes, and the group variances are similar', next: 'test:independentT' },
      {
        id: 'unequalVariance',
        label: 'Yes, but the variances (or group sizes) differ a lot',
        next: 'test:welchT',
      },
      { id: 'notMet', label: 'No, or not sure with small groups', next: 'test:mannWhitney' },
    ],
  },
  contTwoPairedAssumptions: {
    id: 'contTwoPairedAssumptions',
    asks: 'assumptions',
    question: 'Are the differences between paired scores roughly normal?',
    options: [
      { id: 'met', label: 'Yes (or 30+ pairs)', next: 'test:pairedT' },
      { id: 'notMet', label: 'No, or not sure with few pairs', next: 'test:wilcoxonSignedRank' },
    ],
  },
  contManyDesign: {
    id: 'contManyDesign',
    asks: 'design',
    question: 'Are the groups different people or the same people measured repeatedly?',
    options: [
      { id: 'independent', label: 'Different people', next: 'contManyIndAssumptions' },
      { id: 'paired', label: 'Same people (repeated measures)', next: 'contManyPairedAssumptions' },
    ],
  },
  contManyIndAssumptions: {
    id: 'contManyIndAssumptions',
    asks: 'assumptions',
    question: 'Are the scores roughly normal in each group?',
    options: [
      { id: 'met', label: 'Yes, and the group variances are similar', next: 'test:oneWayAnova' },
      {
        id: 'unequalVariance',
        label: 'Yes, but the variances differ a lot',
        next: 'test:welchAnova',
      },
      { id: 'notMet', label: 'No, or not sure with small groups', next: 'test:kruskalWallis' },
    ],
  },
  contManyPairedAssumptions: {
    id: 'contManyPairedAssumptions',
    asks: 'assumptions',
    question: 'Are the scores roughly normal at each time point?',
    options: [
      { id: 'met', label: 'Yes', next: 'test:rmAnova' },
      { id: 'notMet', label: 'No, or not sure', next: 'test:friedman' },
    ],
  },
  ordGroups: {
    id: 'ordGroups',
    asks: 'groups',
    question: 'How many groups or conditions?',
    options: [
      { id: 'one', label: 'One group compared with a known value', next: 'test:wilcoxonOneSample' },
      { id: 'two', label: 'Two', next: 'ordTwoDesign' },
      { id: 'threePlus', label: 'Three or more', next: 'ordManyDesign' },
    ],
  },
  ordTwoDesign: {
    id: 'ordTwoDesign',
    asks: 'design',
    question: 'Different people or the same people?',
    options: [
      { id: 'independent', label: 'Different people', next: 'test:mannWhitney' },
      { id: 'paired', label: 'Same people or matched pairs', next: 'test:wilcoxonSignedRank' },
    ],
  },
  ordManyDesign: {
    id: 'ordManyDesign',
    asks: 'design',
    question: 'Different people or the same people?',
    options: [
      { id: 'independent', label: 'Different people', next: 'test:kruskalWallis' },
      { id: 'paired', label: 'Same people (repeated measures)', next: 'test:friedman' },
    ],
  },
  catGroups: {
    id: 'catGroups',
    asks: 'groups',
    question: 'How many groups or conditions?',
    options: [
      {
        id: 'one',
        label: 'One group compared with expected proportions',
        next: 'test:chiSquareGof',
      },
      { id: 'two', label: 'Two', next: 'catTwoDesign' },
      { id: 'threePlus', label: 'Three or more', next: 'catManyDesign' },
    ],
  },
  catTwoDesign: {
    id: 'catTwoDesign',
    asks: 'design',
    question: 'Different people or the same people?',
    options: [
      { id: 'independent', label: 'Different people', next: 'test:chiSquareIndependence' },
      { id: 'paired', label: 'Same people (before/after, yes/no outcome)', next: 'test:mcnemar' },
    ],
  },
  catManyDesign: {
    id: 'catManyDesign',
    asks: 'design',
    question: 'Different people or the same people?',
    options: [
      { id: 'independent', label: 'Different people', next: 'test:chiSquareIndependence' },
      { id: 'paired', label: 'Same people (yes/no outcome, repeated)', next: 'test:cochranQ' },
    ],
  },
  relateVariables: {
    id: 'relateVariables',
    asks: 'variables',
    question: 'What types are the two variables?',
    options: [
      { id: 'bothContinuous', label: 'Both continuous', next: 'relateAssumptions' },
      { id: 'ordinal', label: 'At least one is ordinal', next: 'test:spearman' },
      { id: 'binaryContinuous', label: 'One binary, one continuous', next: 'test:pointBiserial' },
      { id: 'bothCategorical', label: 'Both categorical', next: 'test:chiSquareIndependence' },
    ],
  },
  relateAssumptions: {
    id: 'relateAssumptions',
    asks: 'assumptions',
    question: 'Does a scatterplot show a roughly linear pattern without extreme outliers?',
    options: [
      { id: 'met', label: 'Yes', next: 'test:pearson' },
      {
        id: 'notMet',
        label: 'No: curved but consistently up or down, or outliers',
        next: 'test:spearman',
      },
    ],
  },
  predictOutcome: {
    id: 'predictOutcome',
    asks: 'outcome',
    question: 'What type is the outcome you want to predict?',
    options: [
      { id: 'continuous', label: 'Continuous', next: 'predictPredictors' },
      { id: 'binary', label: 'Binary (two categories)', next: 'test:logisticRegression' },
      { id: 'ordinal', label: 'Ordinal (ordered categories)', next: 'test:ordinalRegression' },
      { id: 'count', label: 'Count (number of events)', next: 'test:poissonRegression' },
    ],
  },
  predictPredictors: {
    id: 'predictPredictors',
    asks: 'predictors',
    question: 'How many predictors?',
    options: [
      { id: 'one', label: 'One', next: 'test:simpleRegression' },
      { id: 'several', label: 'Two or more', next: 'test:multipleRegression' },
    ],
  },
};

export const ROOT_NODE = 'goal';

export interface PathEntry {
  nodeId: string;
  asks: QuestionId;
  question: string;
  answerId: string;
  answerLabel: string;
}

export type Resolution =
  | { status: 'complete'; recommendation: TestRecommendation; path: PathEntry[] }
  | { status: 'incomplete'; next: QuestionNode; path: PathEntry[] }
  | { status: 'invalid'; nodeId: string; answer: string; path: PathEntry[] };

/**
 * Walk the tree with the given answers (keyed by question kind, e.g.
 * { goal: 'compare', outcome: 'continuous', groups: 'two', design: 'independent', assumptions: 'met' }).
 * Returns the recommendation, or the next unanswered question, or "invalid" if an answer does not match an option.
 */
export function resolveTest(answers: Partial<Record<QuestionId, string>>): Resolution {
  const path: PathEntry[] = [];
  let nodeId = ROOT_NODE;
  for (let guard = 0; guard < 50; guard++) {
    const node = NODES[nodeId];
    const answer = answers[node.asks];
    if (answer === undefined) return { status: 'incomplete', next: node, path };
    const opt = node.options.find((o) => o.id === answer);
    if (!opt) return { status: 'invalid', nodeId, answer, path };
    path.push({
      nodeId,
      asks: node.asks,
      question: node.question,
      answerId: opt.id,
      answerLabel: opt.label,
    });
    if (opt.next.startsWith('test:')) {
      const rec = TESTS[opt.next.slice(5)];
      return { status: 'complete', recommendation: rec, path };
    }
    nodeId = opt.next;
  }
  throw new Error('Decision tree did not terminate.');
}

/** All leaf test ids reachable from the root (used to check the tree in tests). */
export function reachableTests(): Set<string> {
  const seen = new Set<string>();
  const visit = (id: string) => {
    for (const o of NODES[id].options) {
      if (o.next.startsWith('test:')) seen.add(o.next.slice(5));
      else visit(o.next);
    }
  };
  visit(ROOT_NODE);
  return seen;
}
