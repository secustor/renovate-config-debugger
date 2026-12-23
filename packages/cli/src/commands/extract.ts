import type { PackageDependency } from "@renovate-config-debugger/engine";
import { outputFormat, stringOption } from "../args";
import type { Command } from "../command";
import { CliError, EXIT_ERROR, EXIT_OK } from "../io";
import { emitJson, emitLines } from "../output";
import type { ExtractSection } from "../projections/extract";
import { anySucceeded, askExtraction, type ExtractReport } from "../questions/extract";
import { readTextFile, rejectExtraPositionals } from "../run-input";

/**
 * Roadmap 078's CLI half: "what would Renovate extract from this file?",
 * headless. The extraction itself — manager matching, the multi-claimant
 * fan-out, the `--manager` door — lives in `questions/extract`, shared with
 * the MCP server's `extract_deps`; this command only reads the file and
 * renders the report.
 */

function depLine(dep: PackageDependency, fileDatasource: string | undefined): string {
  const name = dep.depName ?? dep.packageName ?? "(unnamed)";
  const value = dep.currentValue ?? "(no current value)";
  const datasource = dep.datasource ?? fileDatasource;
  const bits = [name.padEnd(28), value.padEnd(16), datasource ?? "(no datasource)"];
  if (dep.depType) {
    bits.push(dep.depType);
  }
  return `    ${bits.join(" ")}`;
}

function sectionLines(section: ExtractSection, fileName: string): string[] {
  const notes = (section.notes ?? []).map((note) => `  note: ${note}`);
  if (!section.ok) {
    return [`✗ ${section.message}`, ...notes];
  }
  const { manager, deps, datasource, unreadKeys } = section.file;
  const registries = [
    ...(section.file.registryUrls ?? []),
    ...(section.file.additionalRegistryUrls ?? []),
  ];
  const superseded = section.supersededBy ? ` — superseded by ${section.supersededBy}` : "";
  return [
    `${manager} — ${deps.length} dependenc${deps.length === 1 ? "y" : "ies"} in ${fileName}${superseded}`,
    ...deps.map((dep) => depLine(dep, datasource)),
    ...(registries.length > 0 ? [`  registries of this file: ${registries.join(", ")}`] : []),
    ...(unreadKeys ? [`  note: top-level keys it does not read: ${unreadKeys.join(", ")}`] : []),
    ...notes,
  ];
}

/** The sections, one blank line BETWEEN them — a single failing section is
 *  then already the bare `✗ …` line, with no trailing blank and no second
 *  spelling of it at the call site. */
function reportLines(report: ExtractReport): string[] {
  return report.results.flatMap((outcome, index) => [
    ...(index === 0 ? [] : [""]),
    ...sectionLines(outcome, report.fileName),
  ]);
}

export const extractCommand: Command = {
  name: "extract",
  summary: "which dependencies would Renovate extract from this file?",
  usage: ["extract <file> [--manager <name>]"],
  details: [
    "Reads the file locally and runs Renovate's own extraction, the same code",
    "path the app's From-repository tab uses — not a guess at the shape of a",
    "dependency, the real depName/currentValue/datasource/depType.",
    "",
    "With no --manager, every manager whose file patterns match the filename",
    "runs and gets its own section — pyproject.toml is pep621's, pixi's and",
    "poetry's, and all three are reported. Renovate keeps fewer: a section",
    "marked `superseded by` is one whose rows it drops. --manager forces one:",
    "the only door for a pattern-less manager (argocd, kubernetes, tekton,",
    "pep723, …), and how to pick among several claimants.",
    "",
    "Only the curated manager set the browser engine ships runs here; a matched",
    "manager outside it reports an honest 'not supported' rather than a guess.",
  ],
  options: ["manager", "format"],
  async run(args, io) {
    const format = outputFormat(args);
    rejectExtraPositionals(args, "extract", 0);
    const file = args.positionals[0];
    if (!file) {
      throw new CliError("name a file, e.g. `rcd extract package.json`");
    }
    const content = await readTextFile(file, "file");
    const manager = stringOption(args, "manager");
    const report = await askExtraction({ fileName: file, content, manager });
    const ok = anySucceeded(report);

    if (format === "json") {
      emitJson(io, report);
    } else {
      emitLines(io, reportLines(report));
    }
    return ok ? EXIT_OK : EXIT_ERROR;
  },
};
