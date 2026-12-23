import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { BUMP_VERSION_MANAGERS } from "./manager-capabilities";
import { getOptionIndex, runtimeNotesFor } from "./option-docs";
import {
  CONSTRAINTS_DATASOURCES,
  RUNTIME_NOTES,
  UNLISTED_REGISTRY_ALIASES_MANAGERS,
} from "./runtime-notes";

const require = createRequire(import.meta.url);
const modules = join(dirname(require.resolve("renovate/package.json")), "dist/modules");

/** The subdirectories of `dist/modules/<kind>` with a `.js` file matching `pattern`. */
function modulesMatching(kind: string, pattern: RegExp): string[] {
  const root = join(modules, kind);
  return readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .filter(({ name }) =>
      readdirSync(join(root, name), { recursive: true, encoding: "utf8" })
        .filter((file) => file.endsWith(".js"))
        .some((file) => pattern.test(readFileSync(join(root, name, file), "utf8"))),
    )
    .map(({ name }) => name)
    .toSorted();
}

describe("runtime notes stay true of the pinned Renovate", () => {
  it("bumpVersion: the managers that implement bumpPackageVersion", () => {
    expect(modulesMatching("manager", /\bbumpPackageVersion\b/)).toEqual([
      ...BUMP_VERSION_MANAGERS,
    ]);
  });

  it("registryAliases: the managers that read it but are not in supportedManagers", () => {
    const listed = getOptionIndex().options.get("registryAliases")?.supportedManagers ?? [];
    const unlisted = modulesMatching("manager", /\bregistryAliases\b/).filter(
      // `custom` holds `regex` and `jsonata`, which are listed under their own names.
      (manager) => manager !== "custom" && !listed.includes(manager),
    );
    expect(unlisted).toEqual([...UNLISTED_REGISTRY_ALIASES_MANAGERS]);
  });

  it("constraintsFiltering: the datasources that put constraints on releases", () => {
    expect(modulesMatching("datasource", /\bconstraints\b/)).toEqual([...CONSTRAINTS_DATASOURCES]);
  });

  it("every note belongs to an option", () => {
    const { options } = getOptionIndex();
    for (const name of Object.keys(RUNTIME_NOTES)) {
      expect(options.get(name)?.runtimeNotes, name).toBe(RUNTIME_NOTES[name]);
    }
  });
});

describe("runtimeNotesFor", () => {
  it("says nothing about defaults and empty containers", () => {
    const untouched = {
      minimumGroupSize: 1,
      bumpVersions: [],
      registryAliases: {},
      constraintsFiltering: "none",
      bumpVersion: null,
    };
    expect(runtimeNotesFor(untouched)).toBeUndefined();
  });

  it("notes the options any of the configs moved off their default", () => {
    const notes = runtimeNotesFor({ minimumGroupSize: 3 }, { bumpVersion: "patch" });
    expect(Object.keys(notes ?? {})).toEqual(["minimumGroupSize", "bumpVersion"]);
  });
});
