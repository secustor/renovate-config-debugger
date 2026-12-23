import { describe, expect, test } from "vitest";
import type { VersionCheck } from "@renovate-config-debugger/engine/check-versions";
import { fixture, runCli, runJson } from "../../test/harness";

const NUGET = '{"depName":"A","manager":"nuget","datasource":"nuget","currentValue":"17.*"}';
const COMMAND = ["versions", fixture("clean.json"), "--dep", NUGET];

describe("versions", () => {
  test("answers per version, with the options of the resolved config", async () => {
    const { code, payload } = await runJson<VersionCheck>([
      ...COMMAND,
      "--candidates",
      "17.0.0, 17.14.1,x",
      "--format",
      "json",
    ]);
    expect(code).toBe(0);
    expect(payload).toMatchObject({
      versioning: "nuget",
      // From the nuget block of Renovate's defaults.
      rangeStrategy: { configured: "bump" },
      currentVersion: "17.0.0",
      candidates: [
        { version: "17.0.0", droppedBy: "not-newer" },
        { version: "17.14.1", outcome: "update", updateType: "minor", newValue: "17.1*" },
        { version: "x", droppedBy: "versioning" },
      ],
    });
    expect(payload.notModelled).toContain("minimumReleaseAge");
  });

  test("pretty output names the filter, the new value and what is not modelled", async () => {
    const run = await runCli([...COMMAND, "--candidates", "17.0.0,17.14.1"]);
    expect(run.code).toBe(0);
    expect(run.stdout).toContain("17.0.0 — dropped by not-newer");
    expect(run.stdout).toContain('17.14.1 — update: minor, new value "17.1*"');
    expect(run.stdout).toContain("Not modelled: the registry");
  });

  test("says why there was no lookup", async () => {
    const dep = '{"depName":"a","manager":"npm","datasource":"npm","currentValue":"^17.0.0"}';
    const args = ["versions", fixture("clean.json"), "--dep", dep, "--candidates", "18.0.0"];
    const run = await runCli(args);
    expect(run.stdout).toContain('The lookup stops: no known version satisfies "^17.0.0"');
  });

  test("needs candidates", async () => {
    const run = await runCli(COMMAND);
    expect(run.code).toBe(1);
    expect(run.stderr).toContain("--candidates is required");
  });
});
