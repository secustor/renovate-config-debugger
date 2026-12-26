import { type RefObject, useImperativeHandle, useRef } from "react";
import { CopyButton } from "@/components/CopyButton";
import { useAnchoredPopover } from "@/hooks/use-anchored-popover";
import { ESCAPE_PRIORITY } from "@/lib/escape-stack";
import { focusFirst } from "@/lib/focus-first";
import { RunButton } from "./RunButton";
import { FileTabs, type FileTabsProps } from "./FileTabs";
import { type ToolbarActions, ToolbarMenu } from "./ToolbarMenu";

/**
 * Roadmap 040 — the config column's action row: file name (and its copy), the
 * standing untrusted-host reminder, revert and Run. Lifted out of App.tsx
 * by the JSX-depth ratchet; it owns no state, and every prop is a plain value
 * or a callback App already had.
 *
 * Roadmap 066 took the GitHub session chip out of this row: an account control
 * belongs in the header's top-right corner, not between the file-name select
 * and the Run button, and the signed-out state was a labelled button competing
 * with Run two controls away.
 *
 * Roadmap 075 (v2, iteration 2) made it the editor card's TITLE BAR rather than
 * a row under the card. The strip now carries everything about the document —
 * which file it is, where to fetch one from, how to reformat it, and how to run
 * it — so the card has one chrome row instead of a title bar naming the file
 * and a separate toolbar acting on it. "Load repo or log…" came up from the title
 * bar with the same move (its form is now an overlay over the editor, so it no
 * longer has a row to open into).
 *
 * Roadmap 075 (the landing transition) split it in two by `inShell`. Before the
 * first run the bar carries only the DOCUMENT — which file this is, its copy,
 * and where to fetch one from — because Format re-indents a config the reader
 * has not looked at yet and Run is already on the landing as its one large
 * primary. They arrive together with the result, in the shell. (Copy link
 * became the header's Share in 077 — the link carries the session, not the
 * document.)
 *
 * In the shell the bar is ONE row at every width (097): the rarer actions are in
 * `ToolbarMenu`, and what else gives way is decided by width in
 * styles/06-share-auth.css.
 */

interface Props extends ToolbarActions {
  /** The editor's documents. The actions work on the one on screen. */
  tabs: FileTabsProps;
  /** Roadmap 075: the repo-load overlay's trigger — where focus comes back to
   *  when the overlay closes (`use-repo-load.ts`): the button, or the menu
   *  that holds the action while the button does not fit. */
  repoFormOpen: boolean;
  repoToggleRef: RefObject<Pick<HTMLElement, "focus"> | null>;
  /** Roadmap 095: the loaded log's label (null while none is loaded) and its
   *  clear action — the one way back to the repository's dependencies. */
  logSource: string | null;
  onClearLog: () => void;
  /** Security 2026-07-25: the host a share link chose, while its guard stands. */
  untrustedHost: string | null;
  onTrustUntrustedHost: () => void;
  /** Roadmap 075: a result exists, so this is the shell's title bar and not the
   *  landing's. It gates the controls that only make sense once there is a run
   *  to act on — the menu and Run (which the landing owns as one large, centered
   *  primary). Share moved to the header (077). */
  inShell: boolean;
  running: boolean;
  onRun: () => void;
  /** Roadmap 031: hover/focus signal Run intent — start the engine download. */
  onRunIntent: () => void;
  /** Roadmap 075: why Run is refusing, or null when it is not — today only the
   *  repo-load overlay, which covers the document Run would act on. */
  blockedReason: string | null;
}

/** What qualifies the next run, each on a row of its own below the actions. */
function ToolbarNotes({
  untrustedHost,
  onTrustUntrustedHost,
  logSource,
  onClearLog,
}: Pick<Props, "untrustedHost" | "onTrustUntrustedHost" | "logSource" | "onClearLog">) {
  return (
    <>
      {/* Security 2026-07-25: the standing reminder. Small, but right where the
          risk materializes, and it never goes away on its own, because the
          suppression it describes never does either. The opt-in stays reachable
          from here so a user who acknowledged the banner is not stuck. */}
      {untrustedHost === null ? null : (
        <span className="toolbar-note">
          <span
            className="pill pill-warn untrusted-endpoint-chip"
            title="You have not used your tokens with this host yet. Runs leave your sign-in and tokens behind until you allow it."
          >
            runs against {untrustedHost} without tokens
            <button
              type="button"
              className="untrusted-endpoint-allow"
              onClick={onTrustUntrustedHost}
            >
              use my tokens
            </button>
          </span>
        </span>
      )}
      {logSource === null ? null : (
        <span className="toolbar-note">
          <span
            className="pill pill-muted log-source-chip"
            title="The Dependencies, Tests and Pipeline tabs read this log"
          >
            deps from {logSource}
            <button type="button" className="log-source-clear" onClick={onClearLog}>
              clear log
            </button>
          </span>
        </span>
      )}
    </>
  );
}

export function ConfigToolbar({
  tabs,
  documentName,
  repoFormOpen,
  repoToggleRef,
  onToggleRepoForm,
  logSource,
  onClearLog,
  canRevert,
  onRevert,
  onFormat,
  untrustedHost,
  onTrustUntrustedHost,
  getConfigText,
  inShell,
  running,
  onRun,
  onRunIntent,
  blockedReason,
}: Props) {
  const popover = useAnchoredPopover(ESCAPE_PRIORITY.menu);
  const { triggerRef } = popover;
  const loadRef = useRef<HTMLButtonElement>(null);
  useImperativeHandle(
    repoToggleRef,
    () => ({ focus: () => focusFirst([loadRef.current, triggerRef.current]) }),
    [triggerRef],
  );
  return (
    <div className={`toolbar${inShell ? " in-shell" : ""}`} data-layers={tabs.openLayers.length}>
      <FileTabs {...tabs} />
      {/* Roadmap 077: before the first run there is no menu, and the document's
          copy sits beside its name. Icon-only: the name is already printed. */}
      {inShell ? null : (
        <CopyButton iconOnly getText={getConfigText} label={`Copy ${documentName}`} />
      )}
      <span className="toolbar-spacer" />
      <button
        ref={loadRef}
        type="button"
        className="btn-secondary toolbar-load"
        aria-expanded={repoFormOpen}
        onClick={onToggleRepoForm}
        title="Fetch a config from a repository, or read dependencies from a Renovate log"
      >
        Load repo or log…
      </button>
      {!inShell && canRevert ? (
        <button
          type="button"
          className="btn-secondary"
          onClick={onRevert}
          title="Discard the edits made since this config was last loaded"
        >
          Revert to loaded config
        </button>
      ) : null}
      {inShell ? (
        <>
          <ToolbarMenu
            popover={popover}
            documentName={documentName}
            getConfigText={getConfigText}
            onFormat={onFormat}
            canRevert={canRevert}
            onRevert={onRevert}
            onToggleRepoForm={onToggleRepoForm}
          />
          <RunButton
            label="Run"
            running={running}
            onRun={onRun}
            onRunIntent={onRunIntent}
            blockedReason={blockedReason}
          />
        </>
      ) : null}
      <ToolbarNotes
        untrustedHost={untrustedHost}
        onTrustUntrustedHost={onTrustUntrustedHost}
        logSource={logSource}
        onClearLog={onClearLog}
      />
    </div>
  );
}
