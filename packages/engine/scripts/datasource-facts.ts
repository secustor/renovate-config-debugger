/**
 * What each datasource of the installed Renovate can deliver, read from its instance, so inherited
 * members count too. The corrections and notes are ours; `test/datasource-facts.node.test.ts`
 * finds the datasources that need one.
 */
import datasources, { type Datasource } from "renovate/dist/modules/datasource/api.js";
import { defaultVersioning } from "renovate/dist/modules/versioning/index.js";
import {
  datasourceToOsvEcosystem,
  githubEcosystemToDatasource,
} from "renovate/dist/util/vulnerability/ecosystem.js";

const UNDECLARED =
  "Renovate's metadata does not declare this, but the datasource's code returns it.";

/**
 * Where `releaseTimestampSupport` / `sourceUrlSupport` understate what the code returns.
 * `test/datasource-facts.node.test.ts` finds the datasources that belong here.
 */
const CORRECTIONS: Readonly<Record<string, Record<string, string>>> = {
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

const REGISTRY_NOTES: Readonly<Record<string, string>> = {
  go:
    "Uses the GOPROXY environment variable (default `https://proxy.golang.org,direct`); " +
    "`registryUrls` are ignored.",
  "java-version":
    "Depends on the package name: `oracle-graalvm` packages use https://mise-java.jdx.dev/ and " +
    "accept `registryUrls`, all others use Adoptium only.",
  npm: "Without `registryUrls`, a registry set in `.npmrc` for the package replaces this default.",
};

function factsOf(name: string, datasource: Datasource) {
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

export function datasourceFacts(): Record<string, ReturnType<typeof factsOf>> {
  return Object.fromEntries(
    [...datasources].map(([name, datasource]) => [name, factsOf(name, datasource)]),
  );
}
