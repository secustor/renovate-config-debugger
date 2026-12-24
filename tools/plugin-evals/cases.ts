/** Renders one case spec into the files `claude plugin eval` reads. Pure: no disk access. */

export const SPLITS = ["tune", "heldout"] as const;
export type Split = (typeof SPLITS)[number];

interface FileCheck {
  path: string;
  pattern: string;
  match: "contains" | "not_contains";
}

export interface CaseSpec {
  n: number;
  url: string;
  title: string;
  topic: string;
  scope: "yes" | "partial" | "boundary";
  mode: "edit" | "diagnose" | "review" | "explain";
  slug: string;
  skill: string;
  split?: Split;
  tags?: string[];
  prompt: string;
  files: Record<string, string>;
  truth: { answer: string };
  must: string[];
  must_not?: string[];
  file_checks?: FileCheck[];
  /** Why a reviewer discarded the case; it stays on disk but is not generated. */
  rejected?: string;
}

/** A spec that `requireSplit` accepted. */
export type SplitSpec = CaseSpec & { split: Split };

/** A new spec has to choose its split explicitly, so the existing one never shifts. */
export function requireSplit(spec: CaseSpec): SplitSpec {
  const { split } = spec;
  if (split === undefined || !SPLITS.includes(split)) {
    throw new Error(`spec ${spec.n}: "split" must be one of ${SPLITS.join(", ")}`);
  }
  return { ...spec, split };
}

export function caseName(spec: CaseSpec): string {
  return `${spec.n}-${spec.slug}`;
}

/** `--tag` matches ANY tag, so every tag carries the split: a topic filter
 *  can never pull in held-out cases. */
export function caseTags(spec: SplitSpec): string[] {
  const facets = [spec.scope, spec.mode, spec.topic, ...(spec.tags ?? [])];
  return [spec.split, ...facets.map((facet) => `${spec.split}-${facet}`)];
}

function bullets(items: string[]): string {
  return items.length === 0 ? "- (none)" : items.map((item) => `- ${item}`).join("\n");
}

function configPath(spec: CaseSpec): string {
  const files = Object.keys(spec.files);
  const path =
    spec.file_checks?.[0]?.path ??
    files.find((file) => file.toLowerCase().includes("renovate")) ??
    files[0];
  if (path === undefined) {
    throw new Error(`spec ${spec.n}: an edit case needs at least one file`);
  }
  return path;
}

/** JSON scalars and flow collections are valid YAML, which spares us a YAML writer. */
const yaml = (value: unknown): string => JSON.stringify(value);

function llmGrader(name: string, focus: unknown, criteria: string): string {
  const body = criteria
    .split(/\r?\n/)
    .map((line) => `      ${line}`)
    .join("\n");
  return `  - name: ${name}\n    type: llm\n    focus: ${yaml(focus)}\n    criteria: |\n${body}\n`;
}

function answerGrader(spec: CaseSpec): string {
  return llmGrader(
    "answer",
    "last_message",
    `Judge the final reply to this request against the reference. Equivalent solutions pass; wording does not matter.
Reference answer: ${spec.truth.answer}
PASS only if the reply satisfies every one of these:
${bullets(spec.must)}
FAIL if the reply does any of these:
${bullets(spec.must_not ?? [])}`,
  );
}

function endStateGraders(spec: CaseSpec): string {
  const path = configPath(spec);
  const judge = llmGrader(
    "end-state",
    { source: "file", path },
    `This is ${path} after the work. Judge only what this file can show; ignore requirements about the explanation given to the user.
Reference answer: ${spec.truth.answer}
PASS if the file is syntactically valid and meets the requirements that concern its content, by any equivalent solution:
${bullets(spec.must)}
FAIL if it does any of these:
${bullets(spec.must_not ?? [])}`,
  );
  const checks = (spec.file_checks ?? []).map(
    (check, i) => `  - name: file-check-${i + 1}
    type: regex
    target: ${yaml({ source: "file", path: check.path })}
    pattern: ${yaml(check.pattern)}
    match: ${check.match}
`,
  );
  return judge + checks.join("");
}

/** Reported next to the score, but not part of it when both arms run. */
function usageGrader(name: string, tool: string, inputMatch?: string): string {
  const match = inputMatch === undefined ? "" : `    input_match: ${yaml(inputMatch)}\n`;
  return `  - name: ${name}\n    type: tool_used\n    tool: ${tool}\n    arm: with-only\n${match}`;
}

export const RCD_TOOL_PREFIX = "mcp__plugin_renovate-config-debugger_rcd__";

export function renderCase(spec: SplitSpec): string {
  const graders = [
    answerGrader(spec),
    spec.mode === "edit" ? endStateGraders(spec) : "",
    usageGrader("any-renovate-skill", "Skill", "edit-config|best-practices|debug-renovate-config"),
    spec.skill === "none" ? "" : usageGrader("expected-skill", "Skill", spec.skill),
    usageGrader("used-debugger", `${RCD_TOOL_PREFIX}run_config`),
  ];
  return `schema_version: "1.1"
name: ${yaml(caseName(spec))}
description: ${yaml(`${spec.title} | ${spec.url}`)}
tags: ${yaml(caseTags(spec))}
plugins: ["../../..", "../../../.deps/renovate-config-debugger"]
runs: 1
context:
  scaffold_script: scaffold.sh
execution:
  max_turns: 40
  timeout_seconds: 900
  allowed_tools: [Read, Glob, Grep, Skill]
  prompt: ${yaml(spec.prompt)}
graders:
${graders.join("")}`;
}

/** One entry of the skill-creator skill's `evals.json`. */
export function skillCreatorEval(spec: CaseSpec, files: string[]): Record<string, unknown> {
  return {
    id: spec.n,
    prompt: spec.prompt,
    expected_output: spec.truth.answer,
    files,
    expectations: [
      ...spec.must,
      ...(spec.must_not ?? []).map((item) => `The answer does not do this: ${item}`),
    ],
  };
}
