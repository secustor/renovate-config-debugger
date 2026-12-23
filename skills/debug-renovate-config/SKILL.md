---
name: debug-renovate-config
description: Answers questions about a Renovate configuration by resolving it with Renovate's own code — what `extends` expanded into, which layer set an option, whether Renovate would accept the config, and whether a proposed edit changes which packageRules fire. Use when reading, writing, reviewing or troubleshooting renovate.json / .renovaterc / a `renovate` block, when a Renovate PR grouped or ignored something unexpectedly, or before proposing a config change. Also use when the user pastes a Renovate debug log, a failed lock file or artifact update, or a Dependency Dashboard warning ("Failed to look up … no-result", "external-host-error", a 429 or 403 from a registry), or asks why release notes are missing or why no update is offered for an outdated package.
---

# Debugging a Renovate config

Renovate configs are hard to reason about by reading them: one `extends` entry
can pull in a thousand presets, several layers merge into every option, and
`packageRules` are order-dependent. Do not guess, and do not answer from
memory of Renovate's defaults — they change between releases. Resolve the
config and read the answer.

The tools below (MCP server `rcd`) run **Renovate's own config code** against a
pinned Renovate version, so what they report is what the bot would do.

## Before the loop: what can these tools answer?

1. **Classify the question.**
   - _Which rule, preset or value applies?_ → `run_config`, `get_provenance`,
     `simulate`.
   - _Is the file or dependency found at all?_ → `extract_deps` on the real
     file first.
   - _Lookup results, `lockedVersion`, release notes, lock file or artifact
     errors, branch or PR creation, platform behaviour?_ → these tools run none
     of it. Use `run_config` once to rule out config causes (`enabled`,
     `schedule`, limits, `recreateWhen`, `rangeStrategy`, `versioning`,
     `constraints`, `registryUrls`), then reason from the user's log, lock file
     and `get_option_docs`.
2. **Compare versions.** Pass the user's version as `targetVersion`:
   `versionGaps` lists the names in the config (options, values, presets,
   managers) that it lacks. Behaviour is not compared. If it is older than
   `renovateVersion` and an error, warning or extraction result does not
   reproduce here, it was probably fixed later: say so first, recommend the
   upgrade, keep the config, and label it an inference. This does not hold for
   the third class above, which never reproduces here. If it worked before a
   Renovate update, call it a likely regression; pinning the last working
   version is the temporary alternative. Do not swap a rejected value for one
   that means something else.
3. **Do not use what the user's version lacks.** Check your edit with
   `targetVersion` too; if its `gaps` is null, assume that newer names are
   missing. Copy a missing preset's rule body (`get_preset_node`) into
   `packageRules`, name the preset that replaces it after an upgrade, and state
   the risk in the first paragraph. Never say when something was added without
   evidence.
4. **"This is not your config" is a valid answer.** So are: no option exists;
   this looks like a Renovate or platform defect; a newer version fixes it; only
   the operator of the runner (Mend, for the hosted app) can change it, because
   the option is `globalOnly`. Say it in the first sentence. Then still look for
   a config workaround (a scoped rule, a custom manager, another datasource) and
   name its side effect. Never invent an option.
5. **Name a cause.** Give the most specific cause the user's files support,
   marked as an inference. Do not stop at "I could not determine this".
6. **Search Renovate's source last, with `search_renovate_source`, not on disk.**
   Use it only for runtime behaviour that the symptom table below and the other
   tools do not answer. Set `context` on the first call, stop when you have the
   deciding lines, and cite version and file.
   The user's version may differ. Mark claims you cannot support as unverified.

### Symptoms these tools cannot show

Checked in Renovate's source (45.44). State the cause as known, then use the loop
to prove the config part of the fix.

| symptom                                         | cause                                                                                                                                                                                                                                                                                                                  | what helps, and what does not                                                                                                                                                                                                                                                                                                                                       |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No release notes in the PR                      | Either no `sourceUrl` (docker takes it from the image's source label), or no release tag matches. A tag matches as `<packageName or depName>` + `@`, `_`, `-` or `/` + version, or as the bare version. So `name/1.7.0` does not match version `1.7`, and for a Go module `…/name/v2` Renovate tries `v2`, not `name`. | `sourceUrl` in a rule, and for a tag mismatch also `extractVersion`. It must yield exactly the version, and it filters registry versions too, so keep the prefix optional: `^(?:name/)?(?<version>v?\d+\.\d+\.\d+.*)$`, or `^(?:name/)?(?<version>\d+\.\d+)(?:\.0)?$` for two-part versions. Not `sourceDirectory`, and not `sourceUrl` alone when the tags differ. |
| Lock file maintenance gets its own PR           | Its branch name is always prefixed with `lock-file-maintenance-`, whatever `groupName` or `groupSlug` say                                                                                                                                                                                                              | No group option puts it into another branch, and a shared literal `branchName` is unsupported. Accept two PRs, or turn `lockFileMaintenance` off: normal updates still update the lock file.                                                                                                                                                                        |
| One `groupName` gives several PRs               | Majors are split off (`separateMajorMinor`), and replacements ignore the group                                                                                                                                                                                                                                         | `separateMajorMinor: false`; nothing for replacements                                                                                                                                                                                                                                                                                                               |
| `lockedVersion` is null in an npm workspace     | The dependency is hoisted to the root `node_modules/<dep>`, but Renovate looks only for `<workspace>/node_modules/<dep>`                                                                                                                                                                                               | A Renovate defect that no option fixes. Workarounds: `lockFileMaintenance`, or `rangeStrategy: "bump"` for the workspace files.                                                                                                                                                                                                                                     |
| An in-range release gives no PR                 | `rangeStrategy: "auto"` means `replace` for this manager; `simulate` shows the effective value                                                                                                                                                                                                                         | `bump`, or `update-lockfile` where the manager supports it                                                                                                                                                                                                                                                                                                          |
| "Value is not updated", then "update failure"   | After the edit the manager reads the value again and finds the old one, for example from a lock file                                                                                                                                                                                                                   | No option fixes the manager. Disable that dependency for it and add a custom manager on the edited file; the lock file then needs its own refresh.                                                                                                                                                                                                                  |
| A grouped PR opens before all members are ready | A group does not wait by default                                                                                                                                                                                                                                                                                       | `minimumGroupSize` on the group rule                                                                                                                                                                                                                                                                                                                                |
| A release stays pending forever                 | It has no release timestamp, and `minimumReleaseAgeBehaviour` requires one                                                                                                                                                                                                                                             | `timestamp-optional` for those packages only; they then do not wait at all                                                                                                                                                                                                                                                                                          |
| Lock file maintenance stays pending             | `minimumReleaseAge` applies to it too, but it has no release timestamp. The exemption in the presets has `matchDatasources` and does not match it.                                                                                                                                                                     | `"lockFileMaintenance": {"minimumReleaseAge": null}`; it then takes releases of any age. To keep an age limit, `minimumReleaseAgePackageManagerSync: true` lets npm, pnpm or Yarn enforce it (experimental, needs a recent package manager and Renovate).                                                                                                           |
| A security PR ignores the group or schedule     | Each alert adds a rule with `force` after yours                                                                                                                                                                                                                                                                        | Set the option inside `vulnerabilityAlerts`                                                                                                                                                                                                                                                                                                                         |

GitLab, Gitea, Azure DevOps or `platform=local`: see also
[platform-issues.md](reference/platform-issues.md). When the user asks why a preset or default behaves as it does, also say what it
is for, for example what a commit type changes for release tooling.

## The loop

### 1. `run_config` — always first

Pass the config file's name and contents. You get back a **runId**, a
plain-English digest, the stage statuses, the errors and warnings, and a
summary of the preset expansion.

Everything else takes that `runId` and queries the run that is being held. Two
reasons this matters: drill-down costs milliseconds instead of a fresh
resolution (and a fresh round of preset API calls), and every answer describes
the **same** run — a config that extends a remote preset can resolve
differently five minutes later.

Add `globalConfig` / `inheritedConfig` only if the repository actually has
self-hosted config layers; most do not.

### 2. Read the digest, and check `accepted`

`accepted: false` means **a real Renovate run would refuse this config**.
Everything else the run reports is then what Renovate _would_ have done —
say so, and fix the errors before reasoning about anything downstream.

The digest is one paragraph covering the whole run. Very often it already
contains the answer. Use it to decide what to look at next instead of pulling
the whole trace.

### 3. Drill down — one question, one tool

| question                                                                 | tool                            |
| ------------------------------------------------------------------------ | ------------------------------- |
| "what did `extends` pull in?"                                            | `get_preset_tree`               |
| "what did preset X actually contribute?"                                 | `get_preset_node`               |
| "who set this option / who overrode whom?"                               | `get_provenance` (with a `key`) |
| "what does this option even mean?"                                       | `get_option_docs`               |
| "what does this validator message or log line mean?"                     | `explain_message`               |
| "which of these versions would Renovate offer, and what would it write?" | `check_versions`                |
| "does this datasource have release timestamps, alerts, …?"               | `get_datasource_facts`          |
| "what would I write without the presets?"                                | `get_resolved_config`           |
| "what's the whole effective config, defaults included?"                  | `get_final_config`              |
| "would this dependency update match the rules?"                          | `simulate`                      |
| "would these updates land in one PR together?"                           | `simulate_group`                |
| "did my edit change behavior?"                                           | `compare_simulations`           |
| "what dependencies would Renovate find in this file?"                    | `extract_deps`                  |

**Preset-node bodies are large — query one node at a time.** `get_preset_tree`
deliberately returns structure and contribution stats without bodies, and it is
depth-limited; use its `query` argument to find a preset by name across the
whole expansion, then ask `get_preset_node` for that one node. Pulling bodies
for a whole `config:recommended` expansion wastes the context you need for the
actual answer.

`get_provenance` is the tool most debugging questions actually want. "Why is
`minimumReleaseAge` 3 days when I never set it" is a provenance question, not a
preset-tree question. `get_final_config` is the whole merged document,
Renovate's defaults included — it is large, and on a `config:recommended` run
almost never what you actually want; reach for `get_provenance` with a `key`
instead, and keep `get_final_config` for when you genuinely need the entire
document.

A `config:best-practices` config resolves to hundreds of rules — scope
`simulate` to your own rules first rather than reading the whole list.
`source: "repo"` limits it to the rules your config itself wrote (the answer
to "my rule is index 713 of 713"); `source: "presets"` is what `extends`
pulled in. `verdict` narrows by outcome — `matched`, `no-input`, `no-match`,
or `notable` (matched + unresolved, everything but a plain non-match).
Reach for `all`/`all` only once you know you need the whole list.

`simulate` takes one dependency, so "does this group form?" is a question for
`simulate_group`. It takes at least two updates in `deps` and counts them by the
branch name Renovate would create, so `separateMajorMinor`, replacements and
lock file maintenance come out as separate branches; `splits` gives the reason.
`ungrouped` holds updates that are alone in their branch, `notRaised` the
disabled ones. Set `manager`, `datasource`, `currentValue`, `newValue` and
`updateType` on every update; their defaults count. The tally covers only the
updates YOU supply, so `wouldForm: false` means "these updates alone do not reach
`minimumGroupSize`", never "this group can never form".

Two more fields work here and in `simulate` and `compare_simulations` where they
apply: `pending: true` (`simulate_group` only) is an update that
`minimumReleaseAge` still holds back, and `vulnerability: {fixedVersion, source}`
simulates the security update with the rule Renovate adds for an alert.

Quote PR titles and commit messages from `rendered.titles`, not from the template
options; a `{field}` in them is a value you must set on `dep`. Two titles mean
`semanticCommits` is `auto`, so ask whether the repository uses semantic commits.
For a replacement, simulate with `updateType: "replacement"` and read
`replacement`: `error` means that the dependency gets no update at all.

`extract_deps` takes a manifest's filename and its contents and returns the rows
Renovate's own managers extract. The filename drives manager matching, and
several managers can claim one name (`pyproject.toml`); read `supersededBy`,
because Renovate drops the rows of a superseded section. Pass a row's `dep`
object to `simulate` or `simulate_group`. `runId` is optional: with it, the
config of that run decides which managers read the file (`enabledManagers`,
`managerFilePatterns`, `ignorePaths`, `customManagers`), and `claims` says why a
manager did not run. Use it to prove a custom manager or a changed file pattern;
`customManager` tries one inline block without a run. Every answer covers
extraction only, not the lookup or the write-back to the file. Pass lock files
and registry settings in `files`; a supplied lock file also decides which of two
managers wins.

`explain_message` says so plainly when it has no translation for a message —
`translationKnown: false` plus a note — instead of quietly echoing the raw
text back at you; treat that as "go read the message yourself", not as an
answer. When it does know a message, including warnings like the
`group:`-preset one, it increasingly ships a concrete fix alongside the
explanation, not just prose.

### When Renovate never proposes a dependency

Run `extract_deps` on the real file before looking at rules, then say which
stage fails:

- **No manager matches the path, or the manager is off.** azure-pipelines,
  git-submodules, nix and pre-commit are disabled by default: set
  `enabled: true` in that manager's block. argocd, cdnurl, crossplane,
  glasskube, helmsman, kubernetes, ocb, pep723, pip-compile, sveltos and tekton
  match no file until you set `managerFilePatterns` (appended to the defaults).
- **The manager reads the file but the entry is missing.** That is a manager
  gap. `packageRules`, `rangeStrategy`, `constraints` and `ignoreDeps` act
  after extraction and cannot create a dependency. Start with "Renovate's
  <manager> manager does not extract <X>; no config option enables it", then
  offer a workaround with its cost.
- **The row has a `skipReason`.** Name it. `unknown-registry` can be fixed with
  `registryUrls` or `registryAliases`, `unversioned-reference` by adding a
  version.
- **The row is clean.** `simulate` it, then suspect the lookup (next section).

If the tool answers `unsupported-manager`, call the cause unverified; a refused
result is not evidence. `unreadKeys` names the top-level keys of a file that
Renovate does not read at all.

### When a newer release exists but no update, or the new value is wrong

No tool here queries a registry, but `check_versions` runs Renovate's own filter
and new-value code on versions you name:

1. Call `check_versions({runId, dep, candidates})` with the `dep` from
   `extract_deps` and the versions exactly as the registry spells them. For a
   range, include releases it covers, or set `lockedVersion`.
2. `droppedBy` is the first filter that dropped a version. `newValueError` means
   that the versioning module threw and Renovate keeps the current value. Read
   `notes`: options set for one update type only (`major: {…}`,
   `matchUpdateTypes`) have no effect on the lookup. If the answer is `update` but
   the user has none, the cause is something the tool does not model: the
   registry, its `latest` tag (`respectLatest`), deprecated releases,
   `constraintsFiltering` or `minimumReleaseAge`. Say so and ask for the log.
3. In a log, `updates: []` next to a `currentVersion` means the lookup worked,
   but every release was filtered or the new value equals the current one. A
   right `newVersion` with a wrong `newValue` comes from the versioning module,
   as does "Unexpected downgrade detected: skipping".
4. If the options are sensible and the module still misreads or miswrites the
   version, say first: "This is a Renovate defect in the <name> versioning, not
   a mistake in your config." Then offer a scoped workaround and name what it
   gives up. Known cases: [versioning-defects.md](reference/versioning-defects.md).

### 4. Proposing an edit: prove it

Never hand over a config change on the strength of reading it. The oracle:

1. `run_config` the current config → `runIdBefore`.
2. Write the edit with your own file-editing tools.
3. Read the file back and `run_config` exactly that text → `runIdAfter`. If
   `accepted` is false, the edit is wrong; fix it before going further. After
   any later edit, read and run it again: a lost space in a template or regex
   is still valid config, so nothing else reports it.
4. `compare_simulations({runId: runIdBefore, runIdB: runIdAfter, dep})` with a
   dependency that represents the case you care about.

`noChange: true` means the edit is behaviorally inert for that dependency —
which is either the point (a cleanup) or a bug (you meant to change
something). Say which one it is. `compare_simulations` also carries a
plain-language net-effect summary — quote that one-liner rather than
paraphrasing the arrays yourself; when you need to go further,
`behaviorOnlyInA` / `behaviorOnlyInB` and `configDelta` are the evidence
underneath it.

**A changed value does not prove that Renovate uses the option.** The comparison
shows that a value is set, nothing more. Before writing the edit:

- If the option's `supportedManagers` does not list the manager, do not assume
  that it works. The list can be incomplete, so read the docs text and look for
  a sibling option (`search: true` matches names only; also try the plural and
  related words). If the manager is listed, still check that the option does
  this for it.
- If the config already uses an option for this purpose, extend it. Do not
  replace it with `postUpgradeTasks`, or anything else that needs self-hosted
  config, unless nothing else works.
- If no option is known to work, say so instead of writing a speculative edit.

For `simulate` and `compare_simulations`, set the dependency fields the rules
actually match on (`depName`, `packageName`, `datasource`, `manager`,
`depType`, `currentValue`, `newValue`, …). A matcher whose fields you left
unset reports `no-input` — it did not pass, it had nothing to read. If a rule
you expected to fire did not, look at its clause evidence before concluding
the rule is wrong; usually the simulated dependency is underspecified.

## No MCP server? Use the CLI

The same answers, same engine, from a shell — every subcommand takes
`--format json`:

```bash
npx -y @renovate-config-debugger/cli digest renovate.json
npx -y @renovate-config-debugger/cli validate renovate.json --format json
npx -y @renovate-config-debugger/cli tree renovate.json --node "config:best-practices" --body resolved
npx -y @renovate-config-debugger/cli provenance renovate.json minimumReleaseAge --format json
npx -y @renovate-config-debugger/cli simulate renovate.json --dep '{"depName":"react","currentValue":"17.0.0","newValue":"18.0.0"}' --format json
npx -y @renovate-config-debugger/cli compare before.json after.json --dep '{"depName":"react"}'
npx -y @renovate-config-debugger/cli group renovate.json --dep '{"depName":"react","updateType":"minor"}' --dep '{"depName":"react-dom","updateType":"minor"}'
npx -y @renovate-config-debugger/cli docs minimumReleaseAge
npx -y @renovate-config-debugger/cli extract package.json
```

`group` is `simulate_group`'s answer (`--dep` repeated, or `--deps-file` with a
JSON array of the same objects — inline descriptors are parsed as JSON5, a
`--deps-file` batch as strict JSON). `docs` is `get_option_docs`: Renovate's own
option table for the pinned version — type, default, allowed values,
deprecation, where the option may appear, and whether it is mergeable,
inheritable or templated. It answers only for the version pinned; use
`validate --target-version <version>` for what another version has.
`docs <substring> --search` lists the options whose name matches, for when you
have the concept and not the spelling. `docs <name> --datasource` is
`get_datasource_facts`. `extract` is `extract_deps`'s answer:
point it at a manifest and it prints the rows Renovate's managers extract; add
`--config renovate.json` to run that config's own managers.

`validate` exits **2** when Renovate would refuse the config and **1** on an
infrastructure error, so it works as a check in CI or a hook without a wrapper.
The other pipeline subcommands use the same codes, with two exceptions:
`compare` exits **0** whenever the comparison itself ran, even over a config
Renovate would refuse — the refusal is reported on the output instead — and
`extract` exits **1** when no manager section produced dependencies, which is
its verdict rather than a failure.

## Things worth not re-learning

- **Credentials come from the environment only** — `RCD_GITHUB_TOKEN` or
  `GITHUB_TOKEN`/`GH_TOKEN`, `RCD_GITLAB_TOKEN`/`GITLAB_TOKEN`,
  `RCD_GITEA_TOKEN`, `RCD_FORGEJO_TOKEN`. Private preset repositories need one.
  Never put a token on a command line.
- If a config's global layer chooses the API endpoint, tokens are withheld and
  the tool says so — that is a deliberate guard, not a bug. It is bypassed
  explicitly (`trustEndpoints` / `--trust-endpoints`), and only for a config
  the user actually trusts.
- A preset that cannot be fetched shows up as a failed node, and everything
  under it is missing from the effective config. Check for that before
  concluding an option "is not set".
- **An oversized answer is elided, not silently cut.** A tool result too big
  to return whole rewrites its largest array in place as
  `{truncated: true, shown, omitted, omittedFrom, items: […]}` — the gap sits
  at index `omittedFrom` in `items` — and the whole document gets a top-level
  `truncated: true` plus a `hint` naming the parameter that narrows the
  question. Index `rules[0]` on an elided answer and you get `undefined` — the
  array moved to `.items` inside the wrapper. Follow the hint (fewer rules,
  one preset node, a smaller depth) rather than re-reading the raw shape;
  elision keeps both ends of a shrunk array, so a rule your own config
  appended last is not the one that vanished.
- **`simulate` answers the question by default.** Its default `detail:
  "verdict"` payload is the matched rules, `flattened` and
  `finalDependencyConfig`; the ~1 MB step-by-step merge trace (`mergeSteps`,
  `rawFinalConfig`) only comes with `detail: "full"`, which is over budget by
  construction and arrives elided. Reach for it only when the per-step merge
  order itself is the question.
- This tooling is **experimental**: tool names, flags and output shapes may
  change. If a call fails with an unknown-argument error, list the tools (or
  run `--help`) rather than guessing a variant.
