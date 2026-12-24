import { describe, expect, test } from "vitest";
import { stripJsonc } from "./strip-jsonc";

const parse = (text: string): unknown => JSON.parse(stripJsonc(text));

describe("stripJsonc", () => {
  test("removes comments and trailing commas", () => {
    expect(parse('{\n  // why\n  "a": [1, 2, /* last */ ],\n  "b": true, // end\n}')).toEqual({
      a: [1, 2],
      b: true,
    });
  });

  test("leaves strings alone", () => {
    const value = { endpoint: "https://gitlab.example/api/v4", note: 'a ",} /* b */' };
    expect(parse(JSON.stringify(value))).toEqual(value);
  });

  test("does not repair a document that is broken some other way", () => {
    expect(() => parse('{"a": 1,, "b": 2}')).toThrow(SyntaxError);
  });
});
