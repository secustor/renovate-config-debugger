import type {
  RenderOutcome,
  ReplacementOutcome,
} from "@renovate-config-debugger/engine/render-branch";

function replacementLine(replacement: ReplacementOutcome): string {
  if ("error" in replacement) {
    return `Replacement: the lookup fails with "${replacement.error}", so Renovate raises no update for this dependency.`;
  }
  if ("skipped" in replacement) {
    return `No replacement: ${replacement.skipped}.`;
  }
  const { newName, newValue } = replacement;
  return `Replacement: ${newName}${newValue === undefined ? "" : ` ${newValue}`}, in a PR of its own.`;
}

/** Pretty output's lines for both; nothing to say means no lines. */
export function renderedLines(
  rendered: RenderOutcome | undefined,
  replacement?: ReplacementOutcome,
): string[] {
  const lines = replacement ? [replacementLine(replacement)] : [];
  if (!rendered) {
    return lines;
  }
  if ("notRendered" in rendered) {
    return [...lines, `No commit message or PR title: ${rendered.notRendered}.`];
  }
  const { titles, missing, notes } = rendered;
  return [
    ...lines,
    ...titles.flatMap(({ semanticCommits, commitMessage, prTitle }) => [
      `PR title${titles.length > 1 ? ` (semantic commits ${semanticCommits})` : ""}: ${prTitle}`,
      ...(commitMessage === prTitle
        ? []
        : ["  commit message:", ...commitMessage.split("\n").map((line) => `    ${line}`)]),
    ]),
    ...(missing.length > 0 ? [`  this update leaves ${missing.join(", ")} unset`] : []),
    ...notes.filter((note) => !note.includes("`prTable`")).map((note) => `  ${note}`),
  ];
}
