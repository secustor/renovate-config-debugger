/**
 * Prints the gzip size of the app's two big downloads and fails when one is over
 * its budget (roadmap 031):
 *   - the entry set: what the browser fetches before first paint — the entry
 *     <script>, every modulepreload'ed chunk and the entry stylesheet;
 *   - the engine: the lazy chunk every run needs, plus the chunks it imports
 *     statically that the entry set has not already loaded.
 *
 * Reads the dist/ the build just produced, so run the build first. Over budget:
 * find what grew before raising the number.
 */
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";

/** gzip kB (1024 bytes), about 5% above the size when last set. */
const BUDGET_KB = { entry: 290, engine: 610 };

const dist = join(dirname(fileURLToPath(import.meta.url)), "..", "dist");

function fail(message) {
  console.error(`report-entry-size: ${message}`);
  process.exit(1);
}

let html;
try {
  html = readFileSync(join(dist, "index.html"), "utf8");
} catch {
  fail("dist/index.html not found — run the build first.");
}

/** `first` plus everything it imports statically, as dist-relative paths. */
function withStaticImports(first) {
  const seen = new Set();
  const queue = [first];
  for (const ref of queue) {
    if (seen.has(ref)) {
      continue;
    }
    seen.add(ref);
    // Minified ESM: `from"./x.js"` or `import"./x.js"`; a dynamic import has a `(`.
    for (const [, name] of readFileSync(join(dist, ref), "utf8").matchAll(
      /\b(?:from|import)\s*"\.\/([\w.-]+\.js)"/g,
    )) {
      queue.push(`assets/${name}`);
    }
  }
  return [...seen];
}

/** The chunk holding the engine's pipeline, found through its source map:
 *  the file name is a hash and a generic `src`. */
function engineChunk() {
  const map = readdirSync(join(dist, "assets")).find(
    (name) =>
      name.endsWith(".js.map") &&
      JSON.parse(readFileSync(join(dist, "assets", name), "utf8")).sources.some((source) =>
        source.endsWith("/engine/src/pipeline.ts"),
      ),
  );
  return map ? `assets/${map.slice(0, -".map".length)}` : fail("no chunk contains the engine.");
}

const kb = (n) => `${(n / 1024).toFixed(2)} kB`;

/** Prints one download, chunk by chunk; returns whether it fits its budget. */
function report(title, refs, budgetKb) {
  let totalRaw = 0;
  let totalGz = 0;
  console.log(`${title}:`);
  for (const ref of refs) {
    const bytes = readFileSync(join(dist, ref));
    const gz = gzipSync(bytes, { level: 9 }).length;
    totalRaw += bytes.length;
    totalGz += gz;
    console.log(`  ${ref.padEnd(44)} ${kb(bytes.length).padStart(12)} │ gzip: ${kb(gz)}`);
  }
  const fits = totalGz <= budgetKb * 1024;
  console.log(
    `  ${"TOTAL".padEnd(44)} ${kb(totalRaw).padStart(12)} │ gzip: ${kb(totalGz)} ` +
      `(budget ${budgetKb} kB${fits ? "" : " — OVER BUDGET"})`,
  );
  return fits;
}

// The base path (GitHub Pages) is stripped so only the asset file name remains.
const entrySet = [
  ...html.matchAll(/<script[^>]*src="[^"]*\/(assets\/[^"]+)"/g),
  ...html.matchAll(/<link rel="modulepreload"[^>]*href="[^"]*\/(assets\/[^"]+)"/g),
  ...html.matchAll(/<link rel="stylesheet"[^>]*href="[^"]*\/(assets\/[^"]+)"/g),
].map((m) => m[1]);
if (entrySet.length === 0) {
  fail("dist/index.html names no assets.");
}

const engineSet = withStaticImports(engineChunk()).filter((ref) => !entrySet.includes(ref));

const fits = [
  report("Entry set (fetched before first paint)", entrySet, BUDGET_KB.entry),
  report("Engine (fetched for the first run)", engineSet, BUDGET_KB.engine),
];
if (fits.includes(false)) {
  fail("over budget — see BUDGET_KB in packages/app/scripts/report-entry-size.mjs.");
}
