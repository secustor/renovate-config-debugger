/**
 * Loads the plugin versions under test into `<suite>/plugin`, then regenerates the cases.
 *
 * Usage: `pnpm evals:prepare <suite folder> <claude-marketplace checkout> [published rcd version]`
 *
 * The debugger comes from THIS checkout and runs from source, unless a version
 * selects a published release.
 */
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { repoRoot } from "../release/workspace.ts";
import { buildSuite } from "./suite.ts";

const [suite, marketplace, version] = process.argv.slice(2);
if (!suite || !marketplace) {
  throw new Error(
    "usage: pnpm evals:prepare <suite folder> <claude-marketplace checkout> [published rcd version]",
  );
}

const source = join(resolve(marketplace), "plugins", "renovate");
const plugin = join(resolve(suite), "plugin");
// The eval runner refuses a second plugin outside the evaluated one's folder.
const debuggerDir = join(plugin, ".deps", "renovate-config-debugger");

function replaceDirs(from: string, to: string): void {
  mkdirSync(to, { recursive: true });
  for (const dir of ["skills", ".claude-plugin"]) {
    rmSync(join(to, dir), { recursive: true, force: true });
    cpSync(join(from, dir), join(to, dir), { recursive: true });
  }
}

replaceDirs(source, plugin);
replaceDirs(repoRoot, debuggerDir);

const rcd = version
  ? { command: "npx", args: ["-y", `@renovate-config-debugger/cli@${version}`, "mcp"] }
  : { command: "node", args: [join(repoRoot, "packages/cli/bin/rcd-dev.mjs"), "mcp"] };
writeFileSync(
  join(debuggerDir, ".mcp.json"),
  `${JSON.stringify({ mcpServers: { rcd } }, null, 2)}\n`,
);

const counts = buildSuite(suite);
process.stdout.write(
  `debugger: ${version ?? "this checkout"}; ${counts.tune} tune and ${counts.heldout} heldout cases\n`,
);
