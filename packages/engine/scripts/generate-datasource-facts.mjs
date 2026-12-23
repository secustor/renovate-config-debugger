#!/usr/bin/env node
/**
 * Writes `packages/cli/src/data/datasource-facts.generated.json`: what each datasource of the
 * pinned Renovate can deliver, read from its instance, so inherited members count too. With
 * `--check` it only compares; the CLI build and `test/datasource-facts.node.test.ts` run that.
 *
 * Plain Node for the reason `generate-registry-names.mjs` gives; the data is for the CLI only.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import datasources from "renovate/dist/modules/datasource/api.js";
import { defaultVersioning } from "renovate/dist/modules/versioning/index.js";
import {
  datasourceToOsvEcosystem,
  githubEcosystemToDatasource,
} from "renovate/dist/util/vulnerability/ecosystem.js";
import pkg from "renovate/package.json" with { type: "json" };

const outPath = fileURLToPath(
  new URL("../../cli/src/data/datasource-facts.generated.json", import.meta.url),
);

const UNDECLARED =
  "Renovate's metadata does not declare this, but the datasource's code returns it.";

/**
 * Where `releaseTimestampSupport` / `sourceUrlSupport` understate what the code returns.
 * `test/datasource-facts.node.test.ts` finds the datasources that belong here.
 */
const CORRECTIONS = {
  custom: {
    releaseTimestamps: "depends",
    releaseTimestampsNote: "Only if your transform returns `releaseTimestamp` per release.",
    sourceUrl: "depends",
    sourceUrlNote: "Only if your transform returns `sourceUrl`.",
  },
  "git-tags": {
    releaseTimestamps: "depends",
    releaseTimestampsNote:
      "Only for repositories on a git platform Renovate recognizes (not Azure DevOps or Bitbucket " +
      "Server), whose tags it reads through the platform's API. Plain git gives none.",
  },
  "glasskube-packages": { sourceUrl: "package", sourceUrlNote: UNDECLARED },
  "java-version": {
    sourceUrl: "depends",
    sourceUrlNote: "Only for `oracle-graalvm` packages.",
  },
  nextcloud: {
    releaseTimestamps: "yes",
    releaseTimestampsNote: UNDECLARED,
    sourceUrl: "depends",
    sourceUrlNote: "Only when the app's website is a repository URL.",
  },
  "python-version": {
    releaseTimestamps: "yes",
    releaseTimestampsNote: UNDECLARED,
    sourceUrl: "package",
    sourceUrlNote: UNDECLARED,
  },
  typst: {
    releaseTimestamps: "yes",
    releaseTimestampsNote: UNDECLARED,
    sourceUrl: "package",
    sourceUrlNote: UNDECLARED,
  },
  "unity3d-packages": {
    releaseTimestamps: "yes",
    releaseTimestampsNote: UNDECLARED,
    sourceUrl: "package",
    sourceUrlNote: UNDECLARED,
  },
  unpkg: {
    releaseTimestamps: "yes",
    releaseTimestampsNote: `${UNDECLARED} It reads the releases of the same package on npmjs.org.`,
  },
};

const REGISTRY_NOTES = {
  go:
    "Uses the GOPROXY environment variable (default `https://proxy.golang.org,direct`); " +
    "`registryUrls` are ignored.",
  "java-version":
    "Depends on the package name: `oracle-graalvm` packages use https://mise-java.jdx.dev/ and " +
    "accept `registryUrls`, all others use Adoptium only.",
  npm: "Without `registryUrls`, a registry set in `.npmrc` for the package replaces this default.",
};

function factsOf(name, datasource) {
  const github = Object.entries(githubEcosystemToDatasource).find(([, ids]) => ids.includes(name));
  return {
    releaseTimestamps: datasource.releaseTimestampSupport ? "yes" : "no",
    releaseTimestampsNote: datasource.releaseTimestampNote,
    sourceUrl: datasource.sourceUrlSupport,
    sourceUrlNote: datasource.sourceUrlNote,
    ...CORRECTIONS[name],
    defaultRegistryUrls: datasource.getDefaultRegistryUrls("some/package") ?? null,
    registryNote: REGISTRY_NOTES[name],
    customRegistryUrls: datasource.supportsCustomRegistry("some/package"),
    registryStrategy: datasource.registryStrategy,
    defaultVersioning: datasource.defaultVersioning ?? defaultVersioning.id,
    digests: "getDigest" in datasource,
    osvEcosystem: datasourceToOsvEcosystem[name] ?? null,
    githubAlertEcosystem: github?.[0] ?? null,
  };
}

const facts = Object.fromEntries(
  [...datasources].map(([name, datasource]) => [name, factsOf(name, datasource)]),
);
const contents = `${JSON.stringify({ renovateVersion: pkg.version, datasources: facts }, null, 2)}\n`;

if (process.argv.includes("--check")) {
  if (!existsSync(outPath) || readFileSync(outPath, "utf8") !== contents) {
    throw new Error(
      `${outPath} does not describe Renovate ${pkg.version}.\n` +
        "Run `pnpm --filter @renovate-config-debugger/engine generate:registries`.",
    );
  }
} else {
  writeFileSync(outPath, contents);
  console.log(`Wrote facts on ${datasources.size} datasources to ${outPath}`);
}
