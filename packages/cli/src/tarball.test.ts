import { expect, test } from "vitest";
import { tarball } from "../test/tarball";
import { readTarball } from "./tarball";

test("reads kept files, long paths included, and nothing that is not a file", () => {
  const long = `package/dist/${"a/".repeat(80)}b.js`;
  const { data } = tarball([
    { path: "package/dist/a.js", text: "a\n".repeat(400) },
    { path: "package/dist/a.js.map", text: "{}" },
    { path: "pax", type: "x", text: `${long.length + 10} path=${long}\n` },
    { path: "package/dist/short.js", text: "long" },
    { path: "package/dist/link.js", type: "2", text: "" },
  ]);
  const files = readTarball(data, (path) => path.endsWith(".js"));
  expect([...files.keys()]).toEqual(["dist/a.js", long.replace("package/", "")]);
  expect(files.get("dist/a.js")).toBe("a\n".repeat(400));
});
