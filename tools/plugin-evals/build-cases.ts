/**
 * Generates the `claude plugin eval` cases and the skill-creator evals from
 * `<suite>/specs/**\/*.json`. Edit a spec and regenerate; never edit a generated case.
 *
 * Usage: `pnpm evals:build <suite folder>`
 */
import { buildSuite } from "./suite.ts";

const suite = process.argv[2];
if (!suite) {
  throw new Error("usage: pnpm evals:build <suite folder>");
}

const counts = buildSuite(suite);
process.stdout.write(`generated ${counts.tune} tune and ${counts.heldout} heldout cases\n`);
