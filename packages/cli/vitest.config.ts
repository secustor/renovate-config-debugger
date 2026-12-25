import { fileURLToPath } from "node:url";
import { RENOVATE_INLINE, renovateShims } from "@renovate-config-debugger/engine/vite-plugin";
import { defineConfig } from "vitest/config";

const srcAlias = { "@": fileURLToPath(new URL("../app/src", import.meta.url)) };

/** The engine surface of the BUILT bundle — see `src/engine-surface.ts`. */
const bundledEngine = fileURLToPath(new URL("./dist/engine-surface.js", import.meta.url));

/**
 * Two projects:
 *
 * - "cli" — the CLI's commands run in-process against the same module graph
 *   the `rcd` bin boots (shim plugin + inlined renovate), so an output shape
 *   or an exit code is asserted against the real engine. Thin by design: the
 *   golden↔shimmed parity suite in `packages/engine` owns the resolution
 *   semantics. A test sits next to the module it covers, so the suites live
 *   under `src/`; the exception is `test/bin.test.ts` (`bin/` is published
 *   payload that carries no tests) next to the `test/fixtures/` both feed in.
 * - "bundle" (roadmap 059) — the parity PROOF for the published artifact. It
 *   runs the engine's own `*.shimmed.test.ts` files, which write and compare
 *   the golden file snapshots, with `../src/index` pointed at
 *   `dist/engine-surface.js`. So "the bundle is the same module graph" is
 *   tested against the thing that ships rather than inferred from both having
 *   been built with the same plugin. Needs `pnpm build` first; CI runs it
 *   right after, and it is NOT part of `pnpm test` for exactly that reason.
 *   `test/bundle/` holds the suites that drive the built artifact directly —
 *   the subdirectory is what keeps them out of the "cli" project's
 *   `test/*.test.ts` glob, so `pnpm test` never fails for a missing `dist/`.
 *   Those cover the bin's own build-only divergences (help, dispatch, the MCP
 *   transport), which the inlining can break with every `src/` suite green.
 */
export default defineConfig({
  test: {
    projects: [
      {
        resolve: { alias: srcAlias },
        plugins: [renovateShims()],
        // The MCP SDK ships sourcemaps whose sources it does not ship; Vite
        // warns once per module and buries the test output. Errors still print.
        logLevel: "error",
        test: {
          name: "cli",
          include: ["src/**/*.test.ts", "scripts/**/*.test.ts", "test/*.test.ts"],
          environment: "node",
          // the first test to resolve a large internal preset pays the lazy
          // transform+import of renovate's preset data modules
          testTimeout: 60_000,
          server: { deps: { inline: [...RENOVATE_INLINE] } },
        },
      },
      {
        resolve: {
          alias: [
            // The specifiers the engine's shimmed tests reach the engine
            // through. Everything else in those files — the fixtures, the
            // `./helpers` import, the `renovate/dist/**` oracle imports they
            // compare AGAINST — resolves exactly as it does in the engine's
            // own run.
            { find: /^\.\.\/src\/index$/, replacement: bundledEngine },
            { find: /^\.\.\/src\/version$/, replacement: bundledEngine },
            { find: /^\.\.\/src\/node-managers$/, replacement: bundledEngine },
            { find: /^\.\.\/src\/check-versions$/, replacement: bundledEngine },
            { find: /^\.\.\/src\/render-branch$/, replacement: bundledEngine },
          ],
        },
        plugins: [renovateShims()],
        test: {
          name: "bundle",
          include: ["../engine/test/*.shimmed.test.ts", "test/bundle/*.test.ts"],
          environment: "node",
          testTimeout: 60_000,
          server: { deps: { inline: [...RENOVATE_INLINE] } },
        },
      },
    ],
  },
});
