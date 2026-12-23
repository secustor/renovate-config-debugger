import { expect, test } from "vitest";
import { splitOptionDocs } from "./option-doc-sections";

const PAGE = `# Configuration Options

## Locations

Not an option.

## \`parent\`

Intro, see [the page](./string-pattern-matching.md) and [it](modules/manager/index.md#names).

<!-- names-begin -->

\`\`\`md
## \`fenced\`
\`\`\`

### An example

Kept.

### \`someValue1.17\`

A value.

### \`parent.child\`

Child text, like [\`last\`](#last).

---

## \`empty\`

## \`last\`

End.
`;

test("one text per option, nested options apart, everything else in its option", () => {
  const sections = splitOptionDocs(PAGE);
  expect([...sections.keys()]).toEqual(["parent", "parent.child", "last"]);
  expect(sections.get("parent.child")).toBe("Child text, like `last`.");
  const parent = sections.get("parent");
  expect(parent).toContain("## `fenced`");
  expect(parent).toContain("### An example\n\nKept.");
  expect(parent).toContain("### `someValue1.17`\n\nA value.");
  expect(parent).not.toContain("Child text");
});

test("links work outside the repository, and a left-out generated list is named", () => {
  const parent = splitOptionDocs(PAGE).get("parent");
  expect(parent).toContain("(https://docs.renovatebot.com/string-pattern-matching/)");
  expect(parent).toContain("(https://docs.renovatebot.com/modules/manager/#names)");
  expect(parent).toContain("(list left out here, see the docs page)");
  expect(parent).not.toContain("<!--");
});

test("leaves no comment behind when removing one joins the halves of another", () => {
  const docs = splitOptionDocs("## `option`\n\nBefore <!<!-- a -->-- b --> after.\n");
  expect(docs.get("option")).toBe("Before  after.");
});
