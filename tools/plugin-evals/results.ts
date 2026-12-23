/** Scores `claude plugin eval` result files. */

interface EvalRun {
  error: string | null;
  tracePath?: string;
  graders: { passed: boolean; scored: boolean }[];
}

export interface EvalResult {
  cases: { name: string; arms: Partial<Record<Arm, EvalRun[] | null>> }[];
}

export const ARMS = ["with", "without"] as const;
export type Arm = (typeof ARMS)[number];

type CaseScores = Partial<Record<Arm, number>>;

/** A run passes only if every scored grader passes. */
export function runPassed(run: EvalRun): boolean {
  return !run.error && run.graders.every((grader) => grader.passed || !grader.scored);
}

/** A case scores the share of its passing runs. */
export function scoreCases(result: EvalResult): Map<string, CaseScores> {
  const scores = new Map<string, CaseScores>();
  for (const { name, arms } of result.cases) {
    const score: CaseScores = {};
    for (const arm of ARMS) {
      const runs = arms[arm] ?? [];
      if (runs.length > 0) {
        score[arm] = runs.filter(runPassed).length / runs.length;
      }
    }
    scores.set(name, score);
  }
  return scores;
}

export function armTotal(
  scores: Map<string, CaseScores>,
  arm: Arm,
): { passed: number; cases: number } {
  const values = [...scores.values()].flatMap((score) => score[arm] ?? []);
  return { passed: values.reduce((sum, value) => sum + value, 0), cases: values.length };
}

/** Cases the plugins made worse. A case that ran only one arm says nothing about that. */
export function hurtCases(scores: Map<string, CaseScores>): string[] {
  return [...scores]
    .filter(
      ([, score]) =>
        score.with !== undefined && score.without !== undefined && score.with < score.without,
    )
    .map(([name]) => name);
}

/** Changes of the plugin arm between two results, for the cases both contain. */
export function changedCases(
  before: Map<string, CaseScores>,
  after: Map<string, CaseScores>,
): { improved: string[]; regressed: string[] } {
  const improved: string[] = [];
  const regressed: string[] = [];
  for (const [name, { with: now }] of after) {
    const old = before.get(name)?.with;
    if (now === undefined || old === undefined || now === old) {
      continue;
    }
    (now > old ? improved : regressed).push(name);
  }
  return { improved, regressed };
}
