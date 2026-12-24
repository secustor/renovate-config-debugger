import { describe, expect, it } from "vitest";
import { getOptionIndex, runtimeNotesFor } from "./option-docs";
import { RUNTIME_NOTES } from "./runtime-notes";

describe("RUNTIME_NOTES", () => {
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
