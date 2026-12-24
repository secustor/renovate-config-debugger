import { describe, expect, test } from "vitest";
import { getOptionIndex } from "./option-docs";
import { layerSchema, renovateSchema } from "./schema";

const options = [...getOptionIndex().options.values()];
const propertiesOf = (schema: Record<string, unknown>) =>
  schema["properties"] as Record<string, Record<string, unknown> | undefined>;

describe("layerSchema", () => {
  test("a global config may use every top-level option", () => {
    const schema = layerSchema("global", options);
    const properties = propertiesOf(schema);
    expect(schema).not.toHaveProperty("not");
    const topLevel = options.filter(
      ({ name, placement }) =>
        name !== "$schema" && (placement.kind === "unrestricted" || placement.topLevel),
    );
    expect(topLevel.filter(({ name }) => !(name in properties))).toEqual([]);
    expect(properties["platform"]).toMatchObject({
      type: "string",
      enum: expect.arrayContaining(["gitlab"]),
    });
    expect(properties["labels"]).toEqual(propertiesOf(renovateSchema)["labels"]);
  });

  test("an inherited config may use only the global options that support it", () => {
    const schema = layerSchema("inherit", options);
    expect(propertiesOf(schema)).toHaveProperty("onboarding");
    expect(propertiesOf(schema)).not.toHaveProperty("platform");
    const { anyOf } = schema["not"] as { anyOf: unknown[] };
    expect(anyOf).toContainEqual({ required: ["platform"] });
    expect(anyOf).not.toContainEqual({ required: ["onboarding"] });
  });
});
