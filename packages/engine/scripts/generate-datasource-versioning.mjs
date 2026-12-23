#!/usr/bin/env node
/**
 * Regenerates `src/datasource-versioning.generated.ts`. A build-time snapshot for
 * the reason given in generate-registry-names.mjs; runs with it in
 * `pnpm --filter @renovate-config-debugger/engine generate:registries`.
 */
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import datasources from "renovate/dist/modules/datasource/api.js";
import pkg from "renovate/package.json" with { type: "json" };

const outPath = fileURLToPath(
  new URL("../src/datasource-versioning.generated.ts", import.meta.url),
);

/** The formatter leaves the quotes off keys that do not need them. */
const key = (name) => (/^[a-z][a-z0-9]*$/.test(name) ? name : `"${name}"`);

const lines = [...datasources]
  .filter(([, datasource]) => datasource.defaultVersioning)
  .toSorted(([a], [b]) => (a < b ? -1 : 1))
  .map(([name, datasource]) => `  ${key(name)}: "${datasource.defaultVersioning}",\n`);

writeFileSync(
  outPath,
  `/**
 * GENERATED FILE — do not hand-edit. Every datasource's own \`defaultVersioning\`
 * in renovate@${pkg.version}; one that is missing here has none. Regenerate with
 * \`pnpm --filter @renovate-config-debugger/engine generate:registries\`.
 */
export const DATASOURCE_VERSIONING: Readonly<Record<string, string | undefined>> = {
${lines.join("")}};
`,
);
console.log(`Wrote ${lines.length} default versionings to ${outPath}`);
