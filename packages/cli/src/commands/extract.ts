import { type PackageDependency, runPipeline } from "@renovate-config-debugger/engine";
import { listOption, outputFormat, type ParsedArgs, stringOption } from "../args";
import type { Command } from "../command";
import { CliError, type CliIo, EXIT_ERROR, EXIT_OK, EXIT_REFUSED } from "../io";
import { emitJson, emitLines, writeNotes } from "../output";
import type { ExtractSection } from "../projections/extract";
import {
  anySucceeded,
  askExtraction,
  type ExtractionRun,
  type ExtractReport,
} from "../questions/extract";
import { loadPipelineInput, readTextFile, rejectExtraPositionals, wouldRefuse } from "../run-input";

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
  const block = section.customManager;
  const name =
    block === undefined ? section.manager : `${section.manager} (customManagers[${block}])`;
  const notes = [
    ...(section.otherFiles ?? []).flatMap((file) => [
      `  in ${file.fileName}:`,
      ...file.deps.map((dep) => depLine(dep, file.datasource)),
    ]),
    ...(section.notes ?? []).map((note) => `  note: ${note}`),
  ];
  if (!section.ok) {
    return [`✗ ${block === undefined ? "" : `${name}: `}${section.message}`, ...notes];
  }
  const { deps, datasource, unreadKeys } = section.file;
  const registries = [
    ...(section.file.registryUrls ?? []),
    ...(section.file.additionalRegistryUrls ?? []),
  ];
  const superseded = section.supersededBy ? ` — superseded by ${section.supersededBy}` : "";
  return [
    `${name} — ${deps.length} dependenc${deps.length === 1 ? "y" : "ies"} in ${fileName}${superseded}`,
    ...deps.map((dep) => depLine(dep, datasource)),
    ...(registries.length > 0 ? [`  registries of this file: ${registries.join(", ")}`] : []),
    ...(unreadKeys ? [`  note: top-level keys it does not read: ${unreadKeys.join(", ")}`] : []),
    ...notes,
  ];
}

function reportLines(report: ExtractReport): string[] {
  return [
    ...report.results.flatMap((outcome, index) => [
      ...(index === 0 ? [] : [""]),
      ...sectionLines(outcome, report.fileName),
    ]),
    "",
    ...report.notes.map((note) => `note: ${note}`),
  ];
}

/** The path from the current directory, the way Renovate spells one: it matches
 *  paths relative to the repository root. By hand, because the bundle has no
 *  `node:path`: the browser graph aliases it. */
function repositoryPath(file: string): string {
  const slashed = file.replaceAll("\\", "/");
  const root = `${process.cwd().replaceAll("\\", "/")}/`;
  return slashed.startsWith(root) ? slashed.slice(root.length) : slashed;
}

function isOutside(path: string): boolean {
  return /^(?:\/|[a-z]:|(?:\.\/)*\.\.\/)/i.test(path);
}

async function loadRun(
  args: ParsedArgs,
  io: CliIo,
  configFile: string | undefined,
): Promise<ExtractionRun | undefined> {
  if (configFile === undefined) {
    return undefined;
  }
  const { input, notes } = await loadPipelineInput(args, io, configFile);
  const result = await runPipeline(input);
  writeNotes(io, notes);
  if (!result.finalConfig) {
    throw new CliError(`--config "${configFile}" could not be resolved: see \`rcd validate\``);
  }
  return { finalConfig: result.finalConfig, refused: wouldRefuse(result) };
}

export const extractCommand: Command = {
  name: "extract",
  summary: "which dependencies would Renovate extract from this file?",
  usage: ["extract <file> [--file <path>]… [--config <renovate.json>] [--manager <name>]"],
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
    "--config runs the managers of that Renovate config instead: its",
    "managerFilePatterns, enabledManagers, ignorePaths, includePaths and",
    "customManagers decide, one section per claiming block, and `claims` in",
    "--format json says why a manager does not run. Name the file relative to the",
    "repository root and run from there: that is what the paths are matched to.",
    "",
    "--file adds another file of the repository, at its real path: a lock file",
    "(it can decide which manager keeps its rows, and give `lockedVersion`) or one",
    "that sets registries (.npmrc, .cargo/config.toml, NuGet.config). gradle, maven",
    "and flux read many files together: pass the version catalog, the parent pom or",
    "the HelmRepository too, and see which file Renovate lists each dependency under.",
    "",
    "Not every manager of Renovate runs here; a matched one that does not reports",
    "an honest 'not supported' rather than a guess.",
  ],
  options: ["file", "config", "manager", "format"],
  async run(args, io) {
    const format = outputFormat(args);
    rejectExtraPositionals(args, "extract", 0);
    const file = args.positionals[0];
    if (!file) {
      throw new CliError("name a file, e.g. `rcd extract package.json`");
    }
    const content = await readTextFile(file, "file");
    const manager = stringOption(args, "manager");
    const run = await loadRun(args, io, stringOption(args, "config"));
    const fileName = repositoryPath(file);
    if (run && isOutside(fileName)) {
      writeNotes(io, [
        `${file} is outside the current directory, so ignorePaths and includePaths are matched ` +
          "against the path as given, not against its path in the repository",
      ]);
    }
    const files = await Promise.all(
      listOption(args, "file").map(async (path) => ({
        fileName: repositoryPath(path),
        content: await readTextFile(path, "--file"),
      })),
    );
    const report = await askExtraction({ fileName, content, files, manager, run });
    const ok = anySucceeded(report);

    if (format === "json") {
      emitJson(io, report);
    } else {
      emitLines(io, reportLines(report));
    }
    if (run?.refused) {
      return EXIT_REFUSED;
    }
    return ok ? EXIT_OK : EXIT_ERROR;
  },
};
