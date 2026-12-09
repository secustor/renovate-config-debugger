import { describe, expect, it } from "vitest";
import { customManagerLabel, isCustomManagerLabel } from "./custom-manager-label";

describe("custom manager label", () => {
  it("builds the custom.<type> label", () => {
    expect(customManagerLabel("regex")).toBe("custom.regex");
  });

  it("recognises only custom labels", () => {
    expect(isCustomManagerLabel(customManagerLabel("jsonata"))).toBe(true);
    expect(isCustomManagerLabel("npm")).toBe(false);
    expect(isCustomManagerLabel("custom")).toBe(false);
  });
});
