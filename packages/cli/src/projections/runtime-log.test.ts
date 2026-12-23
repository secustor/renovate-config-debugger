import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { describe, expect, test } from "vitest";
import { findRuntimeLog, RUNTIME_LOG } from "./runtime-log";

// `renovate` is the engine's dependency, so it is resolved from there.
const engine = createRequire(
  createRequire(import.meta.url).resolve("@renovate-config-debugger/engine"),
);
const dist = join(dirname(engine.resolve("renovate/package.json")), "dist");

describe("the runtime log table", () => {
  test.each(RUNTIME_LOG.filter((entry) => entry.source !== "git"))(
    "the pinned Renovate still writes: $text",
    ({ text, source }) => {
      expect(readFileSync(join(dist, source), "utf8")).toContain(text);
    },
  );

  test("every entry can be reached by its own text", () => {
    for (const entry of RUNTIME_LOG) {
      expect(findRuntimeLog(`WARN: ${entry.text} (repository=a/b)`)).toBe(entry);
    }
  });

  test("a lookup failure is recognized with its package name in the middle", () => {
    const line = "Failed to look up docker package acme/app: no-result";
    expect(findRuntimeLog(line)?.meaning).toContain("no releases");
  });

  test("recreateClosed is still derived from recreateWhen the way the text says", () => {
    const generate = readFileSync(join(dist, "workers/repository/updates/generate.js"), "utf8");
    expect(generate).toContain('upg.recreateClosed = upg.recreateWhen === "always"');
    expect(generate).toMatch(/isLockFileMaintenance\) upg\.recreateClosed = .* !== "never"/);
  });
});
