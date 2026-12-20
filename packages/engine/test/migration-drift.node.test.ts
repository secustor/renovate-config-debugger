/**
 * Upstream-drift tripwire for the forked `migrateConfig` and the two transitive
 * deps it vendors.
 *
 * `src/shims/migration.ts` copies `migrateConfig` line-for-line and re-implements
 * `MigrationsService.run`'s dispatch. Only those two function bodies are hashed:
 * new migrations reach the fork through `getMigrations()` and need no port, and
 * bundler reshuffles of the surrounding file are noise. It also pins the
 * versions of the two deps `src/shims/renovate-deps.ts` vendors verbatim.
 */
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { readFileSync } from "node:fs";
import { migrateConfig } from "renovate/dist/config/migration.js";
import { MigrationsService } from "renovate/dist/config/migrations/migrations-service.js";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const renovateRoot = dirname(require.resolve("renovate/package.json"));

function hashOf(fn: (...args: never[]) => unknown): string {
  return createHash("sha256").update(fn.toString()).digest("hex");
}

describe("migrateConfig fork stays in sync with upstream", () => {
  it("upstream migrateConfig is unchanged since the fork was written", () => {
    // If this fails after a renovate bump: re-diff migrateConfig in
    // node_modules/renovate/dist/config/migration.js against
    // src/shims/migration.ts, port any changes, then update this hash.
    expect(hashOf(migrateConfig)).toBe(
      "67b37013c50e28a2486acce9b33ca1ec6f3d83915bab54b8f12bca4b36a18c88",
    );
  });

  it("upstream MigrationsService.run is unchanged since the fork was written", () => {
    // The fork re-implements MigrationsService.run's per-key dispatch. If this
    // fails, re-check runMigrations() in src/shims/migration.ts.
    expect(hashOf(MigrationsService.run)).toBe(
      "a6d288ca5304c681c3c3e755e1d88a64bb571616f98a12017086801dd8a6bfaa",
    );
  });
});

describe("vendored transitive deps are unchanged", () => {
  it("renovate still pins the exact versions src/shims/renovate-deps.ts copied", () => {
    // A failure (bumped version, or an exact pin turned into a range) means
    // re-diffing src/shims/renovate-deps.ts against the new upstream copy.
    const manifest = JSON.parse(readFileSync(join(renovateRoot, "package.json"), "utf8")) as {
      dependencies: Record<string, string>;
    };
    expect(manifest.dependencies.dequal).toBe("2.0.3");
    expect(manifest.dependencies["@sindresorhus/is"]).toBe("8.1.0");
  });
});
