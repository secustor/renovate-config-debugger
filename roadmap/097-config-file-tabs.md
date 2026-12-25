# 097 — Config file tabs: global and inherited config in the editor

- Milestone: M21 · Status: done
- Design: Claude Design project "Renovate Config Debugger", artboard
  `Config File Tabs Options.dc.html` (variant 1a)

## The ask

A self-hosted user's rules often live in the bot's global config, with nothing
in the repository. The app could take one (008), but only on a pipeline stage
card (076), which does not exist before the first run.

## Ruling

The editor holds up to three documents. The file-name select stays the repo
config's; each layer in use gets a tab beside it, and a `+` picker adds one. A
layer in use always has a visible tab, which is why this is not simply more
entries in the file-name select.

- **One place to edit.** The stage cards lost their text boxes. They link to the
  tab, and the inherited one still says what the last probe did (045).
- **Copy, Format** act on the document on screen; **Run** always uses all of
  them. Loading a repo config shows it.
- **Removing a tab** turns the layer off. Its text comes back if the tab is
  reopened in the same session.
- **Comments and trailing commas** are accepted in both layers. Other JSON5
  syntax is not.
- The repo editor stays mounted behind a layer's, so its caret and undo history
  survive a switch, and a problem's "jump to rule" switches back to it.

## One row beside the results

The tabs share the title bar with the actions, and next to the results the bar
wrapped, leaving Run alone on a second row. Format, Copy and Revert are now in a
`⋯` menu. As the column narrows, "Load repo or log…" joins them, then the tabs
become one picker. The untrusted-host and loaded-log notes have rows of their own.

## Credentials

A bot's config is where its credentials live, and share links carry both layers.
`lib/share-secrets.ts` drops Renovate's own `redactedFields` from them at any depth,
and every option whose values can hold a credential, such as `secrets`, `env` and
host rule `headers`. The same encoding carries the session across the GitHub
sign-in, so a token typed into a layer has to be entered again after it.

## Completion, hover and validation

Renovate ships one schema, for repositories, and it rejects every global-only
option. The engine's `layerSchema` derives one per layer from the option table: a
global config may use all options, an inherited config only the global ones that
declare `inheritConfigSupport`. The table is imported on its own
(`renovate-options.ts`, about 30 kB gzipped into the editor's schema chunk), so
a layer's editor never waits for the engine chunk.
