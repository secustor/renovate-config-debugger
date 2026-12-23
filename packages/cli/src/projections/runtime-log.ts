/**
 * Hand-written meanings for lines Renovate writes to its LOG while it runs. Validator messages
 * are the engine's `error-translations.ts`; the two never overlap.
 * `runtime-log.test.ts` checks every `text` against its `source` in the pinned `renovate/dist`.
 */
export interface RuntimeLogEntry {
  /** The constant part of the line, matched case-insensitively. */
  text: string;
  /** The `renovate/dist` file that writes it, or `git` for git's own output. */
  source: string;
  meaning: string;
  /** Whether an edit to the user's Renovate config can change the outcome. */
  configCanFix: "yes" | "no" | "sometimes" | "global config only";
  workaround: string;
}

const NOT_ALLOWED = {
  source: "workers/repository/update/branch/execute-post-upgrade-commands.js",
  meaning:
    "A `postUpgradeTasks` command was skipped because no `allowedCommands` entry matches it. The " +
    "update itself still happens, with an artifact error on the PR.",
  configCanFix: "global config only",
  workaround:
    "Whoever runs Renovate adds a regex for the compiled command to `allowedCommands`. It is raw " +
    "regex source, without surrounding slashes. A repository config cannot set it.",
} as const;

/** First match wins, so a line's special case stands before its general one. */
export const RUNTIME_LOG: readonly RuntimeLogEntry[] = [
  {
    text: "External host error causing abort",
    source: "workers/repository/error.js",
    meaning:
      "A registry or API failed in a way Renovate treats as an outage (often HTTP 5xx or 429), so " +
      "it stopped this repository's run instead of acting on incomplete data. The `Host error` " +
      "warning just before it names the host type, the package and the error.",
    configCanFix: "sometimes",
    workaround:
      "Usually temporary: run again. If the host keeps failing, disable the package named in " +
      "`Host error` with a packageRule (`enabled: false`), or the host with a hostRule " +
      "(`matchHost` plus `enabled: false`). Also check for a hostRule with `abortOnError: true`.",
  },
  {
    text: "Renovate is exiting with a non-zero code",
    source: "workers/global/index.js",
    meaning:
      "At least one line was logged at level error or fatal during the run. It is a summary, not a " +
      "cause: updates may still have been made.",
    configCanFix: "no",
    workaround: "Read `loggerErrors` on this line and look up the messages listed there.",
  },
  {
    text: "Error updating branch: update failure",
    source: "workers/repository/update/branch/errors.js",
    meaning:
      "Renovate could not write the new value into the package file, so this branch got no update. " +
      "Other branches continue. An earlier line names the file and dependency, for example " +
      "`Could not autoReplace`.",
    configCanFix: "sometimes",
    workaround:
      "For a custom manager, check that `matchStrings` still matches the file after the edit and " +
      "that `autoReplaceStringTemplate` writes the original format. For a built-in manager it is " +
      "usually an unsupported file layout.",
  },
  {
    text: "Error updating branch",
    source: "workers/repository/update/branch/errors.js",
    meaning:
      "An unexpected error stopped this one branch; the other branches continue. The cause is in " +
      "`err` on the same line.",
    configCanFix: "no",
    workaround: "Look at `err`: this line alone does not say what went wrong.",
  },
  {
    text: "update-failure",
    source: "constants/error-messages.js",
    meaning:
      "Renovate's internal code for not being able to write the new value into a package file. It " +
      "is logged as `Error updating branch: update failure`.",
    configCanFix: "sometimes",
    workaround: "Find the earlier line that names the file and the dependency.",
  },
  {
    text: "could not read Username",
    source: "git",
    meaning:
      "This is git's message: a git command needed credentials for an https host and had none. " +
      "Typical causes are a private git dependency or submodule.",
    configCanFix: "sometimes",
    workaround:
      "Add a hostRule with `matchHost` for the host in the message and a token that can read the " +
      "repository. Leave `hostType` out: git ignores rules for most registry host types.",
  },
  {
    text: "recreateClosed is true",
    source: "workers/repository/update/branch/check-existing.js",
    meaning:
      "Renovate did not look for a closed PR, so closing the PR does not stop the update. " +
      "`recreateClosed` is internal. It comes from `recreateWhen`: `always` sets it, and the " +
      "default `auto` sets it for lock file maintenance, for a group with a single update, and " +
      "for most branches that hold several versions.",
    configCanFix: "yes",
    workaround:
      'Set `recreateWhen: "never"` for the update, or disable the update instead of closing its PR.',
  },
  {
    text: "Failed to add PR to the merge queue",
    source: "modules/platform/github/index.js",
    meaning:
      "GitHub refused to add the PR to the merge queue after a direct merge had failed too, so the " +
      "PR was not merged. GitHub's reason is in `errors` or `err` on the same line.",
    configCanFix: "no",
    workaround:
      "Check the PR against the branch rules (required checks, reviews) and the permissions of " +
      "Renovate's token.",
  },
  {
    text: "Error 404 getting changelog md",
    source: "workers/repository/update/pr/changelog/release-notes.js",
    meaning:
      "Renovate got a 404 while looking for a changelog file in the package's source repository: " +
      "the repository is gone, or Renovate may not read it. Harmless: the update continues, only " +
      "release notes may be missing.",
    configCanFix: "sometimes",
    workaround:
      "Nothing is needed. For a private source repository, add a hostRule with a token that can " +
      'read it; `fetchChangeLogs: "off"` stops the lookup.',
  },
  {
    text: "no-result",
    source: "modules/datasource/index.js",
    meaning:
      "The registry gave no releases for this package, so it gets no updates. The name or the " +
      "registry is wrong, the registry refused access, or a hostRule disables the host.",
    configCanFix: "sometimes",
    workaround:
      "Check the package name and `registryUrls`, and add a hostRule with credentials for a " +
      "private registry. If the package is not meant to be looked up, set `enabled: false` for it.",
  },
  {
    text: "No docker auth found",
    source: "modules/datasource/docker/index.js",
    meaning:
      "Renovate got no usable login for this container registry, so the image or tag was not looked " +
      "up. It also appears when the registry rejects the credentials or gives an unexpected answer.",
    configCanFix: "sometimes",
    workaround:
      'Add a hostRule with `hostType: "docker"`, `matchHost` for the registry, and `username` plus ' +
      "`password`. If there is one, check that it may read this image.",
  },
  {
    text: "Excess registryUrls found for datasource lookup",
    source: "modules/datasource/index.js",
    meaning:
      "Several registry URLs apply to this package, but its datasource uses only one: the first in " +
      "`registryUrls` on this line. The others are ignored.",
    configCanFix: "yes",
    workaround: "Set exactly one URL in `registryUrls`, in a packageRule for the package.",
  },
  {
    text: "Unknown datasource",
    source: "modules/datasource/index.js",
    meaning:
      "The datasource name does not exist in this Renovate version, so nothing is looked up.",
    configCanFix: "yes",
    workaround:
      "Correct the name in `datasourceTemplate`, `overrideDatasource` or the `# renovate:` comment. " +
      "A self-defined datasource needs the `custom.` prefix.",
  },
  { text: "has not been added to the allowed list in allowedCommands", ...NOT_ALLOWED },
  { text: "Post-upgrade task did not match any on allowedCommands list", ...NOT_ALLOWED },
];

export function findRuntimeLog(message: string): RuntimeLogEntry | undefined {
  const line = message.toLowerCase();
  return RUNTIME_LOG.find((entry) => line.includes(entry.text.toLowerCase()));
}
