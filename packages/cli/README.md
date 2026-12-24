# @renovate-config-debugger/cli

> [!WARNING]
> This package is experimental

`rcd` answers questions about a Renovate config: which presets it expands into,
where each resolved option came from, which `packageRules` would match a given
dependency, and whether Renovate would accept the file at all.

## Install

Needs Node 24 or newer. There is nothing to install:

```console
$ npx -y @renovate-config-debugger/cli digest renovate.json
$ npx -y @renovate-config-debugger/cli mcp
```

The examples below write `rcd`, which is what a global install puts on your PATH.

## Usage

> [!NOTE]
> It is recommended to use the MCP server as it cuts down the overhead if multiple calls are done for the same config

```console
$ rcd digest renovate.json
✓ Renovate accepted this config. Your `config:recommended` entry expanded into
1,076 presets — only 7 of which set options, the rest are package-grouping
rules. Everything merged into 34 effective options, 6 of them overridden along
the way.
```

| command      | question it answers                                   |
| ------------ | ----------------------------------------------------- |
| `digest`     | what happened in this run, in one paragraph           |
| `validate`   | would Renovate refuse this config? (exit `2` if so)   |
| `tree`       | which presets did the config pull in                  |
| `provenance` | which preset set this option                          |
| `resolved`   | the merged config Renovate would run with             |
| `simulate`   | which `packageRules` match a hypothetical dependency  |
| `compare`    | did an edit change behavior                           |
| `group`      | which groups form from several updates                |
| `versions`   | which of these versions would Renovate offer          |
| `run`        | the whole trace                                       |
| `docs`       | what an option means, and where it may go             |
| `extract`    | which dependencies Renovate would extract from a file |
| `mcp`        | all of the above over MCP stdio                       |

```console
$ rcd validate renovate.json
$ rcd tree renovate.json --node "config:best-practices" --body resolved
$ rcd provenance renovate.json labels
$ rcd resolved renovate.json --mode full
$ rcd simulate renovate.json --dep '{"depName":"react","currentValue":"17.0.0","newValue":"18.0.0"}'
$ rcd compare before.json after.json --dep '{"depName":"react"}'
$ rcd group renovate.json --dep '{"depName":"react","updateType":"minor"}' --dep '{"depName":"react-dom","updateType":"minor"}'
$ rcd docs minimumReleaseAge
$ rcd extract package.json
$ rcd extract build/versions.txt --config renovate.json
$ rcd extract pyproject.toml --file uv.lock
$ echo '{"extends":["config:recommended"]}' | rcd run --stdin --format json --select status
```

## Flags

Run `rcd --help` lists the commands and `rcd <command> --help` their flags. Every
command except `mcp` takes `--format <pretty|json>`.

Every command that reads a config takes the same input flags. The config itself
is a positional file path unless one of these replaces it.

| flag                       | effect                                                                     |
| -------------------------- | -------------------------------------------------------------------------- |
| `--stdin`                  | read the config from stdin                                                 |
| `--file-name <name>`       | config file name, drives format detection (default `renovate.json`)        |
| `--repo <owner/repo>`      | load the config from a repository instead of a file                        |
| `--ref <ref>`              | git ref for `--repo`                                                       |
| `--platform <name>`        | platform context for `local>` presets (default `github`)                   |
| `--endpoint <url>`         | API endpoint for the platform                                              |
| `--platform-override`      | let `--platform`/`--endpoint` win over the global config (precedence only) |
| `--global-config <file>`   | self-hosted global config layer (JSON)                                     |
| `--inherited <file>`       | inherited config layer (JSON)                                              |
| `--inject <preset>=<file>` | supply content for a preset no fetcher can reach (repeatable)              |
| `--trust-endpoints`        | send host tokens even to an endpoint the config chose                      |

The rest belong to one command each.

| command      | flag                         | effect                                                                  |
| ------------ | ---------------------------- | ----------------------------------------------------------------------- |
| `validate`   | `--target-version <version>` | also list the names that this Renovate version does not have            |
| `provenance` | `--rule <n>`                 | one merged `packageRule`: its body, its layer, its index in that layer  |
|              | `--source <which>`           | scope the `packageRules` ranges: `repo\|presets\|all`                   |
| `tree`       | `--node <name>`              | one preset node, by name or identity                                    |
|              | `--body <which>`             | `fetched\|afterParams\|input\|resolved` (needs `--node`)                |
|              | `--depth <n\|all>`           | levels to print below the root, or below `--node` (default `2`)         |
| `resolved`   | `--mode <m>`                 | `full\|keep-internal` (default `keep-internal`)                         |
|              | `--include-defaults`         | write out Renovate's defaults too (`--mode full` only)                  |
| `simulate`   | `--dep <json>`, `--dep-file` | the dependency update to simulate                                       |
|              | `--verdict <which>`          | `notable` (default) \|`all`\|`matched`\|`no-input`\|`no-match`\|`error` |
|              | `--source <which>`           | which config level contributed the rule: `repo\|presets\|all`           |
|              | `--rule <n>`                 | one merged rule's whole row, whatever the facets hide                   |
|              | `--detail <which>`           | `verdict` (default) \| `full` — `full` adds the merge trace             |
|              | `--keys <a,b,…>`             | only these options of `finalDependencyConfig`                           |
|              | `--config-scope <which>`     | `package-rules` (default) \| `full`                                     |
| `compare`    | `--dep`/`--dep-file`         | the A-side dependency                                                   |
|              | `--dep-b`/`--dep-b-file`     | the B-side dependency                                                   |
|              | `--detail <which>`           | `verdict` (default) \| `rules` \| `full`                                |
|              | `--keys <a,b,…>`             | only these options of the config delta                                  |
|              | `--config-scope <which>`     | `package-rules` (default) \| `full`                                     |
| `group`      | `--dep <json>` (repeatable)  | one pending update per occurrence, at least two                         |
|              | `--deps-file <file>`         | a JSON array of the same objects (strict JSON — see below)              |
| `versions`   | `--dep`/`--dep-file`         | the dependency, with its manager, datasource and current value          |
|              | `--candidates <a,b,…>`       | the versions to check, as the registry spells them                      |
| `run`        | `--select <a,b,…>`           | `status\|errors\|warnings\|final\|events\|tree\|layers\|platform\|all`  |
|              | `--keys <a,b,…>`             | only these options of `--select final`                                  |
|              | `--config-scope <which>`     | `full` (default) \| `package-rules`                                     |
| `docs`       | `--search`                   | list options whose name, description or documentation matches           |
|              | `--datasource`               | what a datasource delivers: timestamps, registries, alert coverage      |
|              | `--full`                     | the whole documentation text (cut after 4000 characters otherwise)      |
| `extract`    | `--config <file>`            | run this Renovate config's own managers on the file                     |
|              | `--file <path>` (repeatable) | add another file of the repository, such as a lock file                 |
|              | `--manager <name>`           | force this manager — the only door for a pattern-less manager           |

### What `docs` answers

The text of Renovate's official documentation, then Renovate's own option table,
both for the pinned version. An option without a text there says so. Besides
type, default, allowed values and deprecation, the table gives:

| line          | says                                                                           |
| ------------- | ------------------------------------------------------------------------------ |
| `placement`   | where the option may appear — including `no restriction`, which is a statement |
| `container`   | the options RESTRICTED to it; any unrestricted option may appear there too     |
| `patterns`    | how entries are matched: globs or `/…/` regexes, or the option's own rule      |
| `runtime`     | a hand-checked runtime fact the option's description leaves out                |
| `templating`  | the value may carry `{{…}}` template expressions                               |
| `stage`       | Renovate drops the option once the run passes this stage                       |
| `mergeable`   | preset and repo values merge rather than replace                               |
| `inheritable` | may be set in the inherited config layer                                       |

`placement: no restriction` comes from upstream's own code, not a guess:
Renovate's validator enforces nesting only for options that declare `parents`
or `scopes`, so an option with neither is legal at the top level and inside any
container.

Renovate ships no per-option version history — no `since`, no changelog in the
package — so neither `rcd docs` nor `get_option_docs` can tell you when an
option appeared or last changed. They answer only for the version pinned, which
every header names.

To ask about another version, use `rcd validate --target-version 44.186.3`, or
`targetVersion` on `run_config`. `versionGaps` then lists the options, allowed
values, presets, managers, datasources and versionings in the config (and in the
presets it fetches) that do not exist in that version, with the range that has
them. It knows every release from 43.0.0 to the pinned one, and compares names
only: not behaviour, defaults or what a preset contains.

`rcd docs java-version --datasource` (`get_datasource_facts` over MCP) says what a
datasource can deliver: release timestamps, `sourceUrl`, default registries,
versioning, digests, and whether OSV or GitHub alerts cover it. `simulate` adds a
note where a config relies on something the datasource cannot give, such as
`minimumReleaseAge` without timestamps.

The documentation text (from the renovate git tag of the pinned version), the
datasource facts and the version ranges (from all release tags; a new pin adds only
the tags since the last one) and the package's hash are committed under
`packages/engine/src/data/`. After changing the pin by hand,
run `pnpm --filter @renovate-config-debugger/engine generate:registries`;
the build fails when they are for another version.

`simulate`, `compare` and `group` repeat the `runtime` fact under `runtimeNotes` for each
such option the config moved off its default.

With a global config (`--global-config`, or `run_config`'s `globalConfig`), a
`postUpgradeTasks` command that no `allowedCommands` entry matches is reported
as a warning (on stderr, or in `run_config`'s `notes`). Commands containing a
template are not checked.

A datasource name that does not exist in `datasourceTemplate`,
`overrideDatasource` or `matchDatasources` is reported the same way, with the
closest real name; Renovate's own validation accepts it. `simulate` does the same
for the dependency's `datasource`.

### Narrowing a config answer

Three commands answer with a config document, and two flags project it. Both
only ever narrow, so any answer is a subset of the one you would have got
without them, and every projected payload carries a `configView` saying which
view produced it.

`--config-scope package-rules` drops the ~110 `globalOnly` options — the ones
read from a self-hosted global config, which no `packageRule` can read or
write. That is the default where the document is a PER-DEPENDENCY config
(`simulate`, `compare`), because the class is provably inert there. It is not
the default for `rcd run --select final`, which is the run's whole effective
config: when you are debugging a global or inherited layer, those options are
the answer.

`--keys a,b` selects top-level options by name, out of what the scope left.
`rcd simulate --detail full` is the one exception: that level answers with the
unprojected result and says so in its `notes`. A name the scope removed is not
resurrected — it comes back in `configView.withheld` with the reason:
`global-only` (the scope, and `--config-scope full` is the way to it), `absent`
(the document does not carry that option), or — on `compare`, whose delta only
lists keys that differ — `identical` (both sides carry it and nothing changed):

```console
$ rcd simulate renovate.json --dep '{"depName":"react"}' --format json --keys groupName,onboardingConfig
{
  "finalDependencyConfig": { "groupName": "react monorepo" },
  "configView": {
    "scope": "package-rules",
    "keys": 1,
    "droppedGlobalOnly": 110,
    "withheld": [{ "key": "onboardingConfig", "reason": "global-only" }]
  }
}
```

On the fixture measured for this feature that call is 2.9 kB, against 24.5 kB
for the default answer and 106 kB for `simulate --detail full` — which is
unprojected by contract, so `--keys` does not shrink it and the answer's `notes`
say so.

### Which layer wrote which rule

`packageRules` is the one key Renovate CONCATENATES: every layer appends its own
rules and none overrides another, so "who won" is the wrong question for it.
`rcd provenance <file> packageRules` answers with one contiguous merged-index
range per contributing layer, plus a one-line digest of each rule:

```console
$ rcd provenance renovate.json packageRules
packageRules [appended] — 714 merged rules, concatenated: every layer appends, none overrides

  preset config:recommended — merged packageRules[0]–[712] (its own packageRules[0]–[712])
    0 matchPackageNames: ["*"] → semanticCommitType
    …
  repo — merged packageRules[713]–[713] (your packageRules[0]–[0])
    713 matchPackageNames: ["react"] → groupName
```

That is the arithmetic the other commands' indexes need: a rule's index inside
its own layer is `index - from`, and for the `repo` range that is the
`packageRules[N]` you wrote. `--source repo` keeps just your own ranges (the
indexes do not move), and `--rule <n>` prints one merged rule's body with the
layer that wrote it.

Two vocabularies name layers here, on purpose. A layer is printed by its own
name — `defaults`, `global`, `inherited`, `repo`, `preset <name>` — wherever an
answer says who wrote a value. `--source` (and the MCP `source` parameter)
takes `repo | presets | all`, which is a CLASS of layer: `presets` is plural
because it scopes to every preset at once, and it is never printed as the
writer of anything. `repo` is the one word both use, and it means the same
thing in both. To scope to ONE preset, drill down instead — `--rule <n>` names
the layer that wrote a rule, and `rcd tree --node` reads that preset's own
contribution.

The same numbers travel with the answers that quote an index:

- `rcd simulate --format json` carries `ruleSources` (the same ranges) and, on
  every rule that MATCHED, an inline `origin: {layer, sourceIndex}`; pretty
  output appends ` [repo packageRules[0]]` to the matched lines.
- `rcd validate` adds a line under any message whose `packageRules[N]` it can
  cross-link — the validator cites the config as WRITTEN, the simulator the
  merged array, and for a config with presets those are different numbers.
  Nothing is annotated when the run cannot be attributed, or when the message
  came from a global/inherited layer's own validation.

## A debugging session

`@types/react` is not getting the `minimumReleaseAge` you thought you set:

```json
{
  "packageRules": [
    { "matchPackageNames": ["react", "react-dom"], "minimumReleaseAge": "7 days" },
    { "matchUpdateTypes": ["major"], "dependencyDashboardApproval": true }
  ]
}
```

<details>
<summary>Debugging flow</summary>

First rule out a config Renovate would throw away entirely:

```console
$ rcd validate renovate.json
✓ Renovate accepted this config.
```

Had it not, the exit code would be `2` and the output would quote Renovate's own
message (`Configuration Error: packageRules[0]: Each packageRule must contain at
least one match* or exclude* selector`). It passes, so ask what the rules
actually do for the dependency in question:

```console
$ rcd simulate renovate.json --dep '{"depName":"@types/react","updateType":"major"}'
Your matched rules set dependencyDashboardApproval for this major update.

1 of 2 packageRules matched — rule numbers are merged packageRules[N] indexes, and `--rule <n>` takes them verbatim.

  #1 matched (matchUpdateTypes=matched)
      sets dependencyDashboardApproval = true
1 of 2 rules hidden by --verdict notable — `--verdict all --source all` shows every rule.
```

Rule #0 is the missing one. `--verdict no-match` prints the clause that rejected
it, and `--rule 0` returns that one row whatever the facets hide:

```console
$ rcd simulate renovate.json --dep '{"depName":"@types/react","updateType":"major"}' --verdict no-match
  #0 no-match (matchPackageNames=no-match)
```

So `matchPackageNames` is the culprit, not the update type.

Now suppose rule #0 had selected on something your `--dep` never mentioned —
`"matchSourceUrls": ["https://github.com/facebook/react"]` instead of
`matchPackageNames`. From the outside the run looks the same: a rule that reads
a field you left unset fails CLOSED, which Renovate reports as an ordinary
`no-match`, and every scoped view hides it. The missing-input line is what says
so, and it is printed whatever `--verdict` you asked for:

```console
$ rcd simulate sourceurl.json --dep '{"depName":"@types/react","updateType":"major"}'
Your matched rules set dependencyDashboardApproval for this major update.

1 of 2 packageRules matched — rule numbers are merged packageRules[N] indexes, and `--rule <n>` takes them verbatim.

  #1 matched (matchUpdateTypes=matched)
      sets dependencyDashboardApproval = true
1 of 2 rules hidden by --verdict notable — `--verdict all --source all` shows every rule.
1 of 2 rules could not match because the simulated dependency has no sourceUrl — Renovate treats a missing value as a non-match. Set sourceUrl on the dependency if you expected these rules to fire. `--verdict no-input` lists them.
```

`--format json` carries the same fact as `missingInputs` (`rules`, and one group
per unset field set with its `selectors`, its rule count and up to five
`sampleRuleIndexes`) plus the sentence in `notes`. It survives
`--verdict`/`--source` and the MCP answer's size elision, because the rules it
counts are exactly the rows a filter removes — and `--rule <n>` takes one of
those `sampleRuleIndexes` and returns that row. Its sibling `evaluationErrors`
counts the rules whose matcher THREW (the `conda` versioning scheme is the
documented case: its ~3 MB WASM parser is excluded from the browser build, so
`matchCurrentVersion` cannot be evaluated). Those rules also report a plain
`no-match`, so they are kept in the default view on purpose — an answer the tool
could not compute is not a verdict about your config.

Back to the real config: add `@types/react` to rule #0's `matchPackageNames` and
save that as `after.json`, keep the original as `before.json`, and use `compare`
as the oracle for the edit. On the dependency you were fixing it should report
exactly the change you wanted:

```console
$ rcd compare before.json after.json --dep '{"depName":"@types/react","updateType":"major"}'
Behavior differs between A and B — minimumReleaseAge (A=null by default, B="7 days"); 1 rule started matching.

Matched only in B:
  matchPackageNames

Config delta:
  minimumReleaseAge: null (default in A) → "7 days"
```

And on a dependency that already worked, nothing:

```console
$ rcd compare before.json after.json --dep '{"depName":"react","updateType":"major"}'
✓ No behavioral change — the same effective config results (a rule's matchPackageNames list changed), which is expected when the edit touched the very selectors that rule matches on.

Selector text changed, same effect (rule identity, not behavior):
  matchPackageNames  #0 → #0  (clause-values-changed)
```

That second run is the point of the two axes. Behavior is the citable claim: the
per-dependency config is identical and no rule started or stopped doing
something. Rule identity goes true on edits that provably change nothing, because
adding an entry to the array a rule matches on rewrites that rule's selector
text — and the parenthetical says WHICH kind of rewrite it was, so
`clause-added` never reads as a pattern replacement.

</details>

### Reading the comparison JSON

`--format json` and the MCP `compare_simulations` answer carry the same object.
It is ordered so the answer comes first:

| field                                     | what it says                                                                                                                                                                                                 |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `summary`                                 | the whole verdict in one line — `${verdict}: ${netEffect}`                                                                                                                                                   |
| `verdict`                                 | `identical`, `documentation-only` (only prose such as `description` moved), or `differs`                                                                                                                     |
| `netEffect`                               | the words after the colon, so no consumer slices the string                                                                                                                                                  |
| `mode`                                    | which axis the caller varied: `config`, `dependency`, or `unspecified`                                                                                                                                       |
| `stoppedMatching` / `startedMatching`     | BEHAVIOR: effects one side produced and the other did not                                                                                                                                                    |
| `matchedInBoth`                           | rules paired by selector signature — `--detail rules` and up only                                                                                                                                            |
| `configDelta[]`                           | changed keys, behavioral first; `kind` is `behavioral` or `documentation`, `a`/`b` are the two sides, `inA`/`inB` say which side has the key                                                                 |
| `configDelta[].aInherited` / `bInherited` | that side's value reached the final config with NO merge step writing it — a Renovate default, not a setting the config carries                                                                              |
| `identity.*`                              | bookkeeping about selector TEXT, **not** a behavior claim: `changed` always, `counts` at `--detail verdict`, `signatureChanges[]` (each with `kind` and `keys`) plus `onlyInA/onlyInB` from `--detail rules` |
| `notes[]`                                 | every pointer about the answer: what the detail level withheld, and each side's own missing-input / evaluation-error line                                                                                    |

`summary`, `verdict` and `netEffect` always describe the WHOLE delta, so
`--keys`/`--config-scope` narrow the view without ever moving the verdict; what
the view withheld is in `configView`.

A few things to know when you write your own `--dep`. The two name
fields are cross-defaulted the way Renovate's fetch worker does before
`packageRules` run (`dep.packageName ??= dep.depName`), so
`--dep '{"depName":"react"}'` matches a `matchPackageNames` rule instead of
falling through, and the run's notes say when a field was defaulted. A clause
reads `no-input` when the field it matches on was absent from your `--dep`, which
is a different failure from `no-match` — and a rule that lost only to unset
input is counted in `missingInputs` on both commands, per side on `compare`
(`a.missingInputs`/`b.missingInputs`, and an `A — …` / `B — …` line in pretty
output). Two sides that both went blind on the same rule agree perfectly, so
`identical:` over them says nothing about your edit. If the input config would
be refused by Renovate, `simulate` exits `2` and says so on its own output
(`exitNote` in JSON, a trailing `note:` line in pretty). `compare` exits `0`
whenever the comparison ran — its exit code reflects the comparison, not the
inputs' validity, so a proven "no behavioral change" over a config that
`validate` rejects is still a `0`; the refusal stays a named fact on the output
(`wouldRefuse` per side, the same `note:`/`exitNote`).

### Group-level answers: `rcd group`

`simulate` is one dependency at a time by construction, so "would this group
actually reach its `minimumGroupSize`" is not a question it can answer. `group`
takes SEVERAL updates — `--dep` repeatedly, or `--deps-file` with a JSON array
of the same objects — runs the same evaluation for each, and tallies them by
the branch Renovate would put them in, because one branch is one PR:

```console
$ rcd group renovate.json \
    --dep '{"depName":"react","currentValue":"19.0.0","newValue":"19.1.0"}' \
    --dep '{"depName":"react-dom","currentValue":"19.0.0","newValue":"19.1.0"}' \
    --dep '{"depName":"lodash","currentValue":"4.17.20","newValue":"4.17.21"}'
1 group over 3 simulated updates (1 update ungrouped).

  "react monorepo" would WAIT: 2 updates of the 3 its minimumGroupSize requires.
    branch renovate/react-monorepo
    PR title (semantic commits disabled): Update react monorepo to v19.1.0
    PR title (semantic commits enabled): chore(deps): update react monorepo to v19.1.0
      react (minor)
      react-dom (minor)

  Ungrouped — each update gets its own PR:
      lodash (patch) → renovate/lodash-4.x
```

One `groupName` can give several branches: major updates get their own
(`separateMajorMinor`), a replacement ignores `groupName`, and lock file
maintenance never shares the default group branch. The first line then starts
with that fact, and `splits` in the JSON lists the branches and the reasons.
Each branch has its own `minimumGroupSize` count.

Set `newValue` on every update, or `newMajor`/`newMinor` where it is a range
such as `>=1 <3`: branch names contain the new version, and the answer names the
updates that lack it. `notRaised` lists the updates the config turns off.

To ask whether updates wait for each other, mark the one that
`minimumReleaseAge` still holds back with `"pending":true`. Renovate leaves
pending updates out of the branch and out of the count, unless every update of
the branch is pending: then it creates no branch. This assumes
`internalChecksFilter: strict`, the default.

```console
$ rcd group renovate.json \
    --dep '{"depName":"ruby","currentValue":"3.3.0","newValue":"3.4.0","pending":true}' \
    --dep '{"depName":"ruby-version","currentValue":"3.3.0","newValue":"3.4.0"}'
1 group over 2 simulated updates.

  "ruby" would open with ruby-version only; ruby is pending under minimumReleaseAge. Set minimumGroupSize: 2 to wait.
```

Give an update a `vulnerability` (see below) to count it as a security update:
Renovate takes it out of its group.

One caveat travels on every answer. The tally is over the updates YOU
supplied — Renovate evaluates `minimumGroupSize` against the repository's real
pending updates at run time, so "would wait" here means "these updates alone
don't reach it", never "this group can never form". The MCP `simulate_group`
tool is the same answer over a held run.

### Commit message and PR title

`simulate` ends with the title Renovate would give the PR, and `group` prints
one per branch. The JSON has them as `rendered`:

```console
$ rcd simulate renovate.json --dep '{"depName":"react","manager":"npm","datasource":"npm",
    "currentValue":"^18.0.0","newValue":"^19.0.0"}'
...
Branch: renovate/react-19.x.
PR title (semantic commits disabled): Update dependency react to v19
PR title (semantic commits enabled): chore(deps): update dependency react to v19
```

- `titles` has one entry, or two when `semanticCommits` is `auto`: Renovate then
  decides from the commits of the repository, which `rcd` does not see.
- `prTable` is the table of updates in the PR body, without the links Renovate
  adds to package names. A `Type` column needs `depType`.
- A value that only a lookup knows is shown as `{newVersion}` or similar, and
  `missing` names the ones the titles read. Set the field in `--dep`.
- `notRendered` says why there is no text, for example because `newValue` is unset.

`replacement` is the name and value the `replacement*` options give the
dependency, or the reason there is none (`skipped`, `error`). Give the update
`"updateType":"replacement"` to see the title of that PR. A replacement that
comes from the registry needs `newName` and `newValue`. Whether the manager can
write the new name into the file is not checked.

### Version answers: `rcd versions`

When a newer release exists but there is no update, or the new value is wrong,
no `packageRule` may be involved. `versions` runs Renovate's own version filters
and new-value code on the versions you name, with the options the config gives
the dependency:

```console
$ rcd versions renovate.json \
    --dep '{"depName":"a","manager":"dockerfile","datasource":"docker","currentValue":"21.0.1-jre"}' \
    --candidates 21.0.2-jre,21.0.3-jdk
versioning docker (from the datasource's default)
rangeStrategy auto, which means replace here
options ignoreUnstable=true, maxMajorIncrement=500, respectLatest=true, …
current version 21.0.1-jre

  21.0.2-jre — update: patch, new value "21.0.2-jre"
      passed every filter
  21.0.3-jdk — dropped by compatibility
      not compatible with "21.0.1-jre" for the docker versioning
```

A version that Renovate drops is listed with the first filter that dropped it, in
Renovate's order: `extractVersion`, `versionCompatibility`, `versioning` (not a
version for that scheme), `duplicate`, `in-range-only`, `not-newer`,
`maxMajorIncrement`, `allowedVersions`, `ignoreUnstable`, `compatibility`. The
others are an `update`, `superseded` by a higher version in the same update, a
`no-change` (the value in the file stays the same, or the versioning threw), or a
`downgrade` that Renovate skips.

- Write the versions as the registry spells them, prefix and suffix included.
- Set `manager`, `datasource` and `currentValue`. For a range also set
  `lockedVersion`, or `currentVersion` for the release in use: Renovate needs a
  known release that satisfies the range.
- Options set for one update type only (`major: { … }`, `matchUpdateTypes`) have
  no effect on this stage, and the answer names them.
- Nothing is looked up in a registry. Missing or deprecated releases, dist-tags,
  `constraintsFiltering`, `minimumReleaseAge` and digests are not modelled, and
  `conda` versions cannot be checked.

The MCP `check_versions` tool gives the same answer over a held run.

One punctuation note, since the two spellings otherwise read as the same input:
an inline descriptor (`--dep`, `--dep-file`, `--dep-b`, `--dep-b-file`) is
parsed as JSON5 — the superset Renovate accepts for a preset file, so unquoted
keys, comments and trailing commas are fine — while a `--deps-file` batch is
parsed as strict JSON. The entries themselves are finished identically either
way, `updateType` derivation included.

### Security updates

Add `vulnerability` to an update in `simulate`, `compare` or `group` to see what
your rules do to it when it fixes a known vulnerability:

```console
$ rcd simulate renovate.json --dep '{"depName":"lodash","manager":"npm","datasource":"npm",
    "currentValue":"4.17.20","newValue":"4.17.21",
    "vulnerability":{"fixedVersion":"4.17.21","source":"osv"}}'
```

`source` is `osv` for Renovate's own lookup (`osvVulnerabilityAlerts`) and
`github` for a Dependabot alert. The simulator appends the rule Renovate builds
from the alert, marked `synthetic` in the JSON, and the notes list the options
of your config that `vulnerabilityAlerts` replaced. When Renovate would build no
rule, for example because the datasource has no advisories, a note gives the
reason and the update is simulated as an ordinary one. Which version Renovate
selects for the fix is not simulated.

### Reading the `simulate` and `compare` output

On a `config:best-practices` run the rule list runs to several hundred, so BOTH
output formats answer with the rules that ACTED — `--verdict notable`: matched,
not-simulated, and the rows the tool could not evaluate. Measured on a
`config:recommended` config plus a react major, that is 2,550 bytes of rule rows
against 340,843 for the whole array, which no MCP answer can carry anyway (the
transport would elide it into a first/last window chosen by byte arithmetic).
Nothing is withheld silently:

- `--format json` and the MCP answer always carry `ruleFilter` with
  `verdict`/`source`/`total`/`shown`/`hidden`, and a `notes` entry naming the
  parameters that widen the view;
- pretty output ends a narrowed list with how many rules it hid;
- `--verdict all` returns every row, `--verdict matched|no-input|no-match|error`
  one class, and `--rule <n>` one merged rule's whole row (its clauses, what it
  merged, and the `origin` the list carries only on matched rows) whatever the
  facets hide. `ruleSources` is the legend for those indexes.

`matched` is a subset of `notable`, so
`rcd simulate --format json | jq '.rules[] | select(.verdict=="matched")'`
returns exactly what it always did.

Both output formats lead with the outcome in one sentence — `verdict.text` in
JSON, the first line of pretty output. It is the same string the web app's
verdict card renders, so a terminal and a screenshot cannot disagree about what
a config does; `verdict.changedKeys` are the options the rules changed, and
`verdict.caveat` appears when one of YOUR rules failed only because `--dep` left
a field unset.

Before the first rule runs, the manager's block (`"npm": {"automerge": true}`)
and Renovate's defaults for that manager and datasource are merged, in that
order, as Renovate does it. `packageRules` inside a manager block come after all
other rules. A note names what your block set, so give `--dep` a `manager` and a
`datasource`: without them these layers are missing from the answer.

`flattened` says what the update-type flattening did. `blocks` are the
`major`/`minor`/`patch`/`pin`/`digest`/`lockFileMaintenance`/`replacement`
blocks the config carried before flattening — Renovate's defaults declare all
seven, so presence alone means nothing — and `authoredBlocks` are the ones a
human wrote. `appliedBlock` is `null` when there was no block for this update
type at all, and carries `changed: []` when the block was there and contributed
nothing; `consumedBlocks` are the authored blocks dropped WITHOUT applying,
which is why an option you set may be missing from the result. `note` states
which of those four happened, in one sentence.

`simulate --format json` answers at `--detail verdict`: `mergeSteps` and
`rawFinalConfig` describe how the merge proceeded — ~1 MB on a
`config:recommended` run — and are opt-in through `--detail full`, which returns
the whole simulation result unprojected, exactly as it comes out of the engine.
The one thing `--detail full` does not widen is the rule LIST: which rows you
asked for is `--verdict`'s question, at every detail level. The same flag exists
as `detail` on the MCP `simulate` tool; the two transports are one
implementation.

`compare` has its own `--detail`, same vocabulary on both transports. At the
default `verdict` it answers with the claim and its evidence and states the
identity axis as counts (`identity.counts.onlyInA/onlyInB/signatureChanges`); it
omits `matchedInBoth` — every rule that behaved the same on both sides, in a diff
— and the per-rule `signature` strings, each a whole selector array
re-serialized next to the `label` that already names the rule. `--detail rules`
restores the arrays, `--detail full` the comparison exactly as the engine
computes it. Every level carries the same `summary`/`verdict`/`netEffect`.

One note-shaped field, not five: each aggregate keeps its own `note` inside its
object (`missingInputs.note`, `evaluationErrors.note`, `flattened.note`), and
every pointer about the answer itself — the detail level, the rule filter, the
`ruleSources` legend, the per-side input gaps on `compare` — is an entry in the
single top-level `notes` array.

One more shape both commands share: `description` is a mergeable array, so
Renovate concatenates it on nearly every merge, and a merged diff used to
re-embed all of it on both sides. An append is now stated as what it appended
(`{"collapsed": "append", "beforeLength": 22, "afterLength": 24, "added": […]}`)
— a replacement still shows both sides, and the full array is one
`rcd provenance renovate.json description` away.

### What `extract` answers

One section per manager that claims the file name, each with the rows Renovate's
own extractor returns: `depName`, `currentValue`, `datasource`, `depType`, ….

With `--config`, that config picks the managers as Renovate would: its
`enabledManagers`, `managerFilePatterns`, `ignorePaths`, `includePaths` and
`customManagers`, with one section per claiming block. Run it from the repository
root and name the file relative to it. In `--format json`:

| field           | says                                                                    |
| --------------- | ----------------------------------------------------------------------- |
| `fileSelection` | whether the path options let the file through, and which entries match  |
| `claims`        | the managers whose patterns match, every custom block, and why each one |
|                 | that does not run is left out                                           |
| `explanation`   | per section of a custom manager: how often each `matchStrings` entry    |
|                 | matched, and why a match was discarded                                  |

A row's `dep` is the object `simulate --dep` takes. Extraction is all this shows:
neither the version lookup nor the write-back to the file is proven. Patterns are
compiled with JavaScript's RegExp, where Renovate uses RE2, so a lookahead,
lookbehind or backreference, which RE2 refuses, is reported in the notes. The other
commands that read a config print that note on stderr.

Renovate does not keep every section. `supersededBy` marks one whose rows it
drops for this file: poetry wins over pep621, unless the repository has a
`pdm.lock`, `uv.lock` or `pixi.lock`. A `package.json` carries a note about bun
and deno, which can take it over from npm but cannot run here.

`--file` (repeatable) adds another file of the repository, as Renovate would find
it: by its path from the repository root. What a file can change:

| file                                           | effect                                 |
| ---------------------------------------------- | -------------------------------------- |
| `pdm.lock`, `uv.lock`, `pixi.lock`             | pep621's rows win over poetry's        |
| `bun.lock`, `bun.lockb`, `deno.lock`           | npm's rows are dropped, unless an npm, |
|                                                | yarn or pnpm lock file is there too    |
| a lock file of cargo, composer, poetry, …      | the rows get their `lockedVersion`     |
| `.npmrc`, `.cargo/config.toml`, `NuGet.config` | the rows get the registries it sets    |

gradle, maven and flux read many files together, so pass what the file depends on:

| manager | files that can matter                                                        |
| ------- | ---------------------------------------------------------------------------- |
| gradle  | `gradle.properties`, `gradle/*.versions.toml`, `settings.gradle`, `buildSrc` |
| maven   | the parent `pom.xml`, `settings.xml`                                         |
| flux    | the file with the `HelmRepository` that a `HelmRelease` names                |

Renovate lists a dependency under the file that holds its version. A row whose
version is in another of these files is therefore in the section's `otherFiles`.
The manager gets the files that its patterns select. When `--manager` forces it on
a file they do not select, it gets all of them.

Rows of npm get no `lockedVersion`. The notes name every file that no manager
looked at, which usually means that its path is wrong.

Besides `package.json`, the npm manager reads two more files:

| file                  | `depType`                                                 |
| --------------------- | --------------------------------------------------------- |
| `pnpm-workspace.yaml` | `pnpm.catalog.<name>` (the unnamed catalog is `default`)  |
|                       | `pnpm-workspace.overrides` — `depName` is the literal key |
| `.yarnrc.yml`         | `yarn.catalog.<name>`                                     |

What the file sets for all its rows is reported next to them: `registryUrls`,
`additionalRegistryUrls`, `extractedConstraints`, `constraintsVersioning`,
`lockFiles`, `skipInstalls`, and `npmrc: "present"` when npm settings apply. A
row without registries of its own gets the file's, as in a real run, and says so
with `registryUrlsFrom: "file"`. Credentials are removed from every URL.

`unreadKeys` lists the file's top-level keys the extractor ignores, such as
`configDependencies`. A section without rows says why in `reason`: `no-deps`,
`file-skipped` (malformed, so Renovate goes on without the file),
`extract-error`, `unsupported-manager` or `no-manager`. For a manager that
cannot run here, such as terraform or bun, `notes` name the command that lists
the real dependency names on a clone.

## Exit codes

| code | meaning                                                             |
| ---- | ------------------------------------------------------------------- |
| `0`  | clean, Renovate accepted the config                                 |
| `2`  | Renovate would refuse this config (validation or parse failure)     |
| `1`  | infrastructure error: bad flag, unreadable file, unfetchable preset |

`2` is deliberate. Claude Code hooks read exit 2 as the blocking "feed stderr
back to the model and fix it" signal, so `rcd validate` drops into a
Stop/PreToolUse hook with no wrapper around it.

Two exceptions: `compare` exits `0` whenever the comparison itself ran, even
over an input config Renovate would refuse — its verdict is the answer, and a
`2` there read as "the comparison failed" (replay-04). The refusal is still
reported on the output. And `extract` exits `1` when no manager section produced
dependencies — a section that ran cleanly and simply found nothing counts —
which is its verdict rather than anything failing to load. With `--config`, `2`
still means that Renovate would refuse that config.

## Credentials

Tokens come from the environment only, never from a flag, where they would land
in shell history and in every process listing:

| variable                                       | host    |
| ---------------------------------------------- | ------- |
| `RCD_GITHUB_TOKEN`, `GITHUB_TOKEN`, `GH_TOKEN` | GitHub  |
| `RCD_GITLAB_TOKEN`, `GITLAB_TOKEN`             | GitLab  |
| `RCD_GITEA_TOKEN`                              | Gitea   |
| `RCD_FORGEJO_TOKEN`                            | Forgejo |

The `npm` and `http` preset fetchers have no auth at all, the same coverage and
the same gaps as the web app.

A preset fetcher sends a host's token to whatever endpoint the platform context
resolves to, and a `--global-config` sets that context. So when the config under
inspection chooses the endpoint, the CLI withholds tokens and says so on stderr.
`--trust-endpoints` is the way out; `--platform-override` only changes which of
the two endpoints wins, so it releases the tokens only when you named an
`--endpoint` of your own (or the global config sets just a `platform`).

## Compile cache

To start faster, `rcd` lets Node cache its compiled code on disk. The cache goes
to `node-compile-cache` in the system's temp directory.

| Variable                       | Effect                      |
| ------------------------------ | --------------------------- |
| `NODE_DISABLE_COMPILE_CACHE=1` | Turns the cache off         |
| `NODE_COMPILE_CACHE=<dir>`     | Stores the cache in `<dir>` |

Both are Node's own variables. Answers are the same with or without the cache.

## MCP server

`rcd mcp` speaks MCP over stdio — the same answers as the subcommands, better
economics for a session. It takes no arguments and writes nothing but the
protocol to stdout, so point any MCP-capable client at it as a stdio server.
`extract` is `extract_deps` there: a file name plus the file's contents in, the
dependencies Renovate would extract out, each with a `dep` object for `simulate`.
Its `runId` is optional and stands for `--config`, `files` for `--file`;
`customManager` tries one block that is not in a config yet.
`explain_message` has no subcommand: it explains a validator message, or a known
line from Renovate's runtime log.
`search_renovate_source` has none either: it searches the compiled code of the
pinned Renovate with a regular expression. Its first call downloads that one
package (about 3 MB) from your registry: `npm_config_registry`, the `registry` in
your home folder's `.npmrc`, or the public one. No credentials are sent and
redirects are refused. The download must match the hash this CLI was built with. It
is cached, still packed, in `renovate-config-debugger` under `XDG_CACHE_HOME` or
`~/.cache`, and never run. The other tools work without it.
It speaks the 2026-07-28 protocol and the legacy 2025-era `initialize`
handshake, chosen per connection.

### Adding it to an agent

The command is `npx -y @renovate-config-debugger/cli mcp` everywhere, or `rcd
mcp` if the package is installed globally. Claude Code and Codex write the
config for you:

```console
$ claude mcp add rcd -- npx -y @renovate-config-debugger/cli mcp
$ codex mcp add rcd -- npx -y @renovate-config-debugger/cli mcp
```

Everywhere else it is a config file. Most of them take the same JSON:

```json
{
  "mcpServers": {
    "rcd": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "@renovate-config-debugger/cli", "mcp"]
    }
  }
}
```

| harness              | file                                                 | key           |
| -------------------- | ---------------------------------------------------- | ------------- |
| Claude Code          | `.mcp.json`, or `~/.claude.json` for user scope      | `mcpServers`  |
| Cursor               | `.cursor/mcp.json` or `~/.cursor/mcp.json`           | `mcpServers`  |
| Gemini CLI           | `.gemini/settings.json` or `~/.gemini/settings.json` | `mcpServers`  |
| VS Code with Copilot | `.vscode/mcp.json`                                   | `servers`     |
| Codex                | `.codex/config.toml` or `~/.codex/config.toml`       | `mcp_servers` |

In Claude Code, the plugin — hosted at the root of this repository
(`.claude-plugin/plugin.json` plus `skills/debug-renovate-config`) — registers
this server and adds the skill that knows the call sequence. Until the
[`secustor/claude-marketplace`](https://github.com/secustor/claude-marketplace)
catalog lists it, run it from a checkout of this repository instead:

```console
$ claude --plugin-dir .
```

Once listed:

```console
$ /plugin marketplace add secustor/claude-marketplace
$ /plugin install renovate-config-debugger@secustor
```

The server holds a small number of recent runs (an LRU), so an agent can
compare the run before an edit with the run after it. A `runId` that has been
evicted says so, and lists the ones still held.

### Working on the CLI itself

Every config above runs the **published** bundle. In a checkout of this
repository that is the wrong one: it answers from the last release while your
`src/` differs. `bin/rcd-dev.mjs` is the same module graph served straight from
`src/` — no build step between an edit and the next answer — but the repo's
`.mcp.json` cannot name it, because that file doubles as the published plugin's
server config.

Claude Code takes server definitions only from `.mcp.json` (project scope) and
`~/.claude.json` (local and user scope), never from `settings.json`, so the
override is a one-time command rather than a file in the repo. A local-scope
entry shadows the project one for this project alone:

```console
$ claude mcp add -s local rcd -- node packages/cli/bin/rcd-dev.mjs mcp
$ claude mcp remove -s local rcd   # back to the published bundle
```

Other harnesses take the same swap in their own config file: replace `npx -y
@renovate-config-debugger/cli mcp` with `node <repo>/packages/cli/bin/rcd-dev.mjs
mcp`. For one-off questions, `pnpm --filter @renovate-config-debugger/cli rcd
<subcommand>` already runs the dev bin and needs no configuration at all.

## Compatibility

Every release states the Renovate it carries. The engine and its `renovate`
graph are inlined at build time, so a given CLI version always answers with
exactly this Renovate and nothing resolves at install time. `rcd --version`
prints both, and every published version states the same facts in a
`renovateCompatibility` manifest field, keyed by full package name:

```console
$ pnpm view @renovate-config-debugger/cli renovateCompatibility
```

<!-- compat-table -->

<!-- _The table is rendered into this spot when a release is published — the README
on [npm](https://www.npmjs.com/package/@renovate-config-debugger/cli) carries
it. Its rows are read back from the registry's own record of published
versions, so it cannot disagree with what npm actually has._ -->

<!-- /compat-table -->

A new row is not a promise that the previous row's flags still work.
`scripts/stamp-compat.ts` writes the field and the table while publishing, and
`scripts/check-compat.ts` fails the build when a stamped claim stops describing
it — no hand writes either, and nothing is committed, so nothing can go stale.

## License

[AGPL-3.0-only](https://github.com/secustor/renovate-config-debugger/blob/main/LICENSE),
like the rest of this project.
