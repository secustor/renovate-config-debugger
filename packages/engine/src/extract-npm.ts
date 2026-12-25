import { dirname } from "pathe";
import { errorMessage } from "./errors";
import { isPlainObject } from "./is";
import {
  type ExtractConfig,
  loadNpmFileParsers,
  type PackageFileContent,
} from "./renovate-adapter";

/**
 * npm's three file kinds. Upstream picks the parser by file name in
 * `extractAllPackageFiles`, which also sweeps the lock files of the whole
 * repository; this repeats only the choice, over upstream's own parsers.
 */

/** Renovate reads the file, finds it malformed, logs a warning and goes on without it. */
export class FileSkippedError extends Error {}

export type NpmFileContent = PackageFileContent & {
  /** Top-level keys of the file that the parser does not read. */
  unreadKeys?: string[];
};

interface SchemaIssue {
  path: PropertyKey[];
  message: string;
}

function skipped(packageFile: string, issues: readonly SchemaIssue[]): FileSkippedError {
  const reasons = issues.map(({ path, message }) =>
    path.length === 0 ? message : `${path.join(".")}: ${message}`,
  );
  return new FileSkippedError(
    `Renovate cannot read ${packageFile} and skips the whole file: ${reasons.join("; ")}`,
  );
}

export async function extractNpmFile(
  content: string,
  packageFile: string,
  config: ExtractConfig,
): Promise<NpmFileContent | null> {
  const npm = await loadNpmFileParsers();
  // The schemas drop unknown keys, so what is missing from the parsed data was not read.
  const unreadKeys = (parsed: object): string[] => {
    const raw = npm.parseSingleYaml(content);
    return isPlainObject(raw) ? Object.keys(raw).filter((key) => !(key in parsed)) : [];
  };

  if (packageFile.endsWith("pnpm-workspace.yaml")) {
    const parsed = await npm.PnpmWorkspaceFile.safeParseAsync(content);
    if (!parsed.success) {
      throw skipped(packageFile, parsed.error.issues);
    }
    try {
      const result = await npm.extractPnpmWorkspaceFile(parsed.data, packageFile);
      return { ...result, unreadKeys: unreadKeys(parsed.data) };
    } catch (err) {
      throw new Error(
        `${errorMessage(err)} — Renovate does not catch this error: it aborts the run for the ` +
          "whole repository",
        { cause: err },
      );
    }
  }
  if (packageFile.endsWith("json")) {
    return npm.extractPackageFile(content, packageFile, config);
  }
  const parsed = npm.YarnConfig.safeParse(content);
  if (!parsed.success) {
    throw skipped(packageFile, parsed.error.issues);
  }
  const { catalog, catalogs } = parsed.data;
  const result =
    catalog || catalogs
      ? await npm.extractYarnCatalogs(
          { catalog, catalogs },
          packageFile,
          await npm.hasPackageManager(dirname(packageFile)),
        )
      : { deps: [] };
  return { ...result, unreadKeys: unreadKeys(parsed.data) };
}
