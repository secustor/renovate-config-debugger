import { optionsSourceUrl, renovateVersion } from "@renovate-config-debugger/engine";
import { isString } from "@renovate-config-debugger/engine/is";
import { boolOption, outputFormat } from "../args";
import type { Command } from "../command";
import { CliError, EXIT_OK } from "../io";
import { jsonLiteral } from "@renovate-config-debugger/engine/json";
import { emitJson, emitLines } from "../output";
import { optionDocLines } from "../projections/option-doc";
import { askDatasourceFacts } from "../questions/datasource-facts";
import { askOptionDocs } from "../questions/option-docs";
import { rejectExtraPositionals } from "../run-input";

/**
 * Renovate's own option metadata, for the exact pinned version — so an agent
 * stops guessing what an option means, or whether it still exists.
 */
export const docsCommand: Command = {
  name: "docs",
  summary: "what does this Renovate option mean? (for the pinned version)",
  usage: ["docs <option> [--full]", "docs <text> --search", "docs <name> --datasource"],
  details: [
    `An option's answer is Renovate ${renovateVersion}'s own option table: type, default, allowed`,
    'values, where the option may appear (including "anywhere"), glob/regex and templating',
    "support, and, for a container, the options restricted to it. The text from Renovate's",
    "documentation for that version comes first; a long one is cut unless you pass --full.",
    "With --datasource the name is a datasource, and the answer says what its code supports:",
    "release timestamps, vulnerability alerts, default registries and custom registry URLs.",
    `Source, pinned: ${optionsSourceUrl}`,
    "",
    "Renovate ships no per-option version history, so this cannot tell you when an option was",
    "added, changed or last worked differently — only what it means in the pinned version.",
  ],
  options: ["search", "full", "datasource", "format"],
  async run(args, io) {
    const format = outputFormat(args);
    rejectExtraPositionals(args, "docs", 0);
    const query = args.positionals[0];
    if (!query) {
      throw new CliError("name an option, e.g. `rcd docs packageRules`");
    }
    if (boolOption(args, "datasource")) {
      const unused = (["search", "full"] as const).find((name) => boolOption(args, name));
      if (unused) {
        throw new CliError(`--${unused} is for options, and --datasource reads a datasource`);
      }
      const facts = await askDatasourceFacts(query);
      if (format === "json") {
        emitJson(io, { renovateVersion, ...facts });
      } else {
        emitLines(io, [
          `${query} (datasource) — Renovate ${renovateVersion}`,
          "",
          ...Object.entries(facts)
            .filter(([key]) => key !== "datasource")
            .map(([key, value]) => `${key}: ${isString(value) ? value : jsonLiteral(value)}`),
        ]);
      }
      return EXIT_OK;
    }
    const answer = await askOptionDocs({
      name: query,
      search: boolOption(args, "search"),
      full: boolOption(args, "full"),
      transport: "cli",
    });

    if (answer.kind === "search") {
      const { matches, total, notes } = answer;
      if (format === "json") {
        emitJson(io, {
          renovateVersion,
          optionsSourceUrl,
          query,
          matches,
          ...(notes.length > 0 ? { notes } : {}),
        });
      } else {
        emitLines(io, [
          `${matches.length} of ${total} options in Renovate ${renovateVersion} match "${query}":`,
          ...matches.map((doc) => {
            const where = doc.matchedIn === "name" ? "" : `  (in its ${doc.matchedIn})`;
            return `  ${doc.name.padEnd(32)} ${doc.type}${where}`;
          }),
          ...notes,
        ]);
      }
      return EXIT_OK;
    }

    if (format === "json") {
      emitJson(io, { renovateVersion, optionsSourceUrl, ...answer.doc });
    } else {
      emitLines(io, optionDocLines(answer.doc, renovateVersion));
    }
    return EXIT_OK;
  },
};
