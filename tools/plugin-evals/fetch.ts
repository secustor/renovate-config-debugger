/**
 * Downloads renovatebot/renovate discussions the suite has not classified yet. Read-only.
 *
 * Usage: `pnpm evals:fetch <suite folder> [since YYYY-MM-DD]` (default: six months ago)
 * Writes `<suite>/work/discussions/<n>.md` and `<suite>/work/batches/<i>.txt`.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { type Discussion, renderDiscussion, toBatches } from "./discussions.ts";

const [suite, sinceArg] = process.argv.slice(2);
if (!suite || (sinceArg && !/^\d{4}-\d{2}-\d{2}$/.test(sinceArg))) {
  throw new Error("usage: pnpm evals:fetch <suite folder> [since YYYY-MM-DD]");
}

const QUERY = `query($q: String!, $endCursor: String) {
  search(query: $q, type: DISCUSSION, first: 25, after: $endCursor) {
    discussionCount
    pageInfo { hasNextPage endCursor }
    nodes { ... on Discussion {
      number title url createdAt closed isAnswered body
      author { login } category { name } labels(first: 15) { nodes { name } } answer { id }
      comments(first: 50) { totalCount nodes {
        id author { login } authorAssociation createdAt body
        replies(first: 50) { nodes { author { login } authorAssociation createdAt body } }
      } }
    } }
  }
}`;

interface Page {
  data: { search: { discussionCount: number; nodes: Discussion[] } };
}

/** GitHub search returns at most 1000 results per query, hence one query per month. */
const SEARCH_LIMIT = 1000;
const WINDOW_DAYS = 30;

const isoDay = (date: Date): string => date.toISOString().slice(0, 10);
const addDays = (date: Date, days: number): Date => new Date(date.getTime() + days * 86_400_000);

function search(range: string): Discussion[] {
  const out = execFileSync(
    "gh",
    [
      "api",
      "graphql",
      "--paginate",
      "--slurp",
      "-f",
      `query=${QUERY}`,
      "-f",
      `q=repo:renovatebot/renovate created:${range}`,
    ],
    { encoding: "utf8", maxBuffer: 512 * 1024 * 1024 },
  );
  const pages = JSON.parse(out) as Page[];
  if ((pages[0]?.data.search.discussionCount ?? 0) > SEARCH_LIMIT) {
    throw new Error(`${range} has more than ${SEARCH_LIMIT} discussions; shorten WINDOW_DAYS`);
  }
  return pages.flatMap((page) => page.data.search.nodes);
}

const root = resolve(suite);
const triagePath = join(root, "data", "triage.json");
const known = new Set(
  existsSync(triagePath)
    ? (JSON.parse(readFileSync(triagePath, "utf8")) as { n: number }[]).map((item) => item.n)
    : [],
);

const today = new Date();
const fresh = new Map<number, Discussion>();
let start = sinceArg ? new Date(`${sinceArg}T00:00:00Z`) : addDays(today, -183);
while (start <= today) {
  const end = addDays(start, WINDOW_DAYS - 1);
  for (const discussion of search(`${isoDay(start)}..${isoDay(end)}`)) {
    if (!known.has(discussion.number)) {
      fresh.set(discussion.number, discussion);
    }
  }
  start = addDays(end, 1);
}

const discussionsDir = join(root, "work", "discussions");
const batchesDir = join(root, "work", "batches");
rmSync(batchesDir, { recursive: true, force: true });
mkdirSync(discussionsDir, { recursive: true });
mkdirSync(batchesDir, { recursive: true });

const files = [...fresh.values()].map((discussion) => {
  const text = renderDiscussion(discussion);
  const path = join(discussionsDir, `${discussion.number}.md`);
  writeFileSync(path, text);
  return { path, size: text.length, title: `[${discussion.category.name}] ${discussion.title}` };
});
const batches = toBatches(files);
for (const [i, batch] of batches.entries()) {
  const lines = batch.map((file) => `${file.path}\t${file.size} chars\t${file.title}`);
  writeFileSync(join(batchesDir, `${i}.txt`), lines.join("\n"));
}
process.stdout.write(`${JSON.stringify({ total: files.length, batches: batches.length })}\n`);
