---
name: evaluate-plugins
description: Measures whether the renovate and renovate-config-debugger plugins solve real Renovate discussions better than Claude does without them, reviews the answers and reports what to fix. Can also add new discussions to the test suite.
argument-hint: "[run [tune|heldout|<topic>|<number>] | refresh [YYYY-MM-DD]] [suite=<folder>] [marketplace=<checkout>]"
disable-model-invocation: true
---

# Evaluate the Renovate plugins

Arguments: `$ARGUMENTS`

- `run` (default: `run tune`): test the plugins on the existing cases, review the answers, report.
- `refresh [since]`: turn discussions that are new since the last refresh into cases. Default start: six months ago.

Never post anything in renovatebot/renovate. The discussions are test data only.

## 1. Set up

1. **Suite folder** (`SUITE`): the `suite=` argument, else `$PLUGIN_EVAL_SUITE`, else a location you know from memory. If there is none, ask. It holds the cases (`specs/`), earlier results, `RESULTS.md` and `BACKLOG.md`, and stays outside this public repository because it contains the held-out answers. For `refresh`, a new empty folder is fine.
2. **Marketplace checkout** (`MARKET`): the `marketplace=` argument when local skill changes should be tested. Otherwise clone the current main:
   `gh repo clone secustor/claude-marketplace "$SUITE/work/claude-marketplace" -- --depth 1` (if it exists, `git -C … pull`).
3. `pnpm evals:prepare "$SUITE" "$MARKET"`. This loads both plugins; the debugger runs from this checkout's source. Add a version as third argument to test a published release.

The two workflows are TypeScript in `tools/plugin-evals/workflows/`. The Workflow tool accepts only plain JavaScript, so `pnpm evals:workflow` writes a copy without types to `$SUITE/work/workflows/`. Edit the source, never the copy.

Run all `pnpm` commands from the root of this checkout. Tell the user in one line what will run and the expected cost, then continue.

## 2. `run`

| Selection                 | Flags                                            | Cost at list price, one run per case |
| ------------------------- | ------------------------------------------------ | ------------------------------------ |
| `tune`                    | `--tag tune --max-cost-usd 50`                   | about $38 for 100 cases              |
| `heldout`                 | `--tag heldout --max-cost-usd 45`                | about $35 for 90 cases               |
| topic, such as `grouping` | `--tag tune-grouping --runs 3 --max-cost-usd 25` | about $1 per case                    |
| number                    | `--case '<number>-*' --runs 3 --max-cost-usd 3`  | about $1                             |

**Held-out cases run only when the user asks for `heldout`.** They show whether improvements generalise, which works only while nobody uses them to decide on a change. Do not open `specs/heldout/`, and warn the user if `RESULTS.md` says they were already used. Several `--tag` flags match _any_ tag.

1. Smoke test: `pnpm evals:run "$SUITE" work/smoke.json --case '<any tune number>-*' --runs 1 --ablation none --max-cost-usd 1 --threshold 0`. Continue only if `used-debugger` passed; otherwise the MCP server did not start.
2. Run in the background, with `<name>` = date and selection, such as `2027-01-15-tune`:
   `EVAL_JOBS=8 pnpm evals:run "$SUITE" results/<name>.json <flags> --threshold 0 --keep-temp`
   100 cases take about 20 minutes. If the result says `"partial": true`, report it and do not compare totals.
3. `pnpm evals:compare "$SUITE" results/<name>.json [results/<previous tune or heldout result>.json]`.
4. Review, because the automatic grader has marked correct answers as wrong: run `pnpm evals:transcripts "$SUITE" results/<name>.json` and `pnpm evals:workflow "$SUITE" review`. Call the Workflow tool with the path that the second command prints as `scriptPath` and the JSON that the first prints as `args`, plus `"split": "tune"` or `"heldout"`. It covers the first run of each case.
5. Write up:
   - Add a dated section to `$SUITE/RESULTS.md`: plugin versions, Renovate version, model, runs per case, correct with and without the plugins (automatic and reviewed), fixed and broken cases, grader agreement, cost. State whether the difference could be chance: exact McNemar test on fixed against broken, p < 0.05.
   - For `tune`: merge confirmed proposals into `$SUITE/BACKLOG.md`; strike items whose cases now pass. Correct a spec only where `spec_problem` holds independently of the plugins' result, then `pnpm evals:build "$SUITE"`.
   - For `heldout`: numbers only. Do not turn single held-out cases into backlog items.

Compare the two arms of one run with each other. Totals of different dates also differ through the model, Renovate and corrected cases.

## 3. `refresh`

1. `pnpm evals:fetch "$SUITE" [since]` downloads the discussions that are not in `data/triage.json` and prints `total` and `batches`. Stop if `total` is 0.
2. Run `pnpm evals:workflow "$SUITE" new-cases` and call the Workflow tool with the printed path as `scriptPath` and `args: {"suite": "$SUITE", "repo": "<this checkout>", "total": …, "batches": …}`, with absolute paths. For 573 discussions it used 174 agents, about 14 million tokens and 40 minutes: for more than 200, tell the user the size and ask before starting.
3. Append the returned `triage` to `$SUITE/data/triage.json`, so the next refresh skips these discussions (start with `[]` in a new suite). Do not print the held-out entries.
   `jq -s '.[0] + (.[1] | (.result // .).triage)' "$SUITE/data/triage.json" <workflow output file> > "$SUITE/work/triage.json" && mv "$SUITE/work/triage.json" "$SUITE/data/triage.json"`
4. Delete nothing: specs marked `rejected` stay and are skipped. Resolve every number in `unverified` by running the workflow again for it or marking it `rejected`.
5. `pnpm evals:build "$SUITE"`. Then offer `run tune`: new cases have no baseline yet.

## 4. Report

Lead with whether the plugins help, with the numbers and whether the difference is significant. Then what failed and why, the top fixes, and the limits of this run (runs per case, model, no shell or web). Give the paths of the result file and the updated documents, and the total cost from `costUsd`.
