import type { RefObject } from "react";
import { MenuItem } from "@/components/MenuItem";
import { CHECK, COPY } from "@/data/octicons";
import type { useAnchoredPopover } from "@/hooks/use-anchored-popover";
import { useTransientFlag } from "@/hooks/use-transient-flag";

/**
 * The toolbar's rarer actions, so tabs, Load and Run fit on one row. "Load repo
 * or log…" is here too: styles/06-share-auth.css shows it only while its own
 * button does not fit.
 */

const PANEL_ID = "toolbar-menu-panel";

/** Octicons 16px: `kebab-horizontal`, `three-bars`, `download`, `history`. */
const ICONS = {
  more: "M8 9a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3ZM1.5 9a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Zm13 0a1.5 1.5 0 1 0 0-3 1.5 1.5 0 0 0 0 3Z",
  format:
    "M1 2.75A.75.75 0 0 1 1.75 2h12.5a.75.75 0 0 1 0 1.5H1.75A.75.75 0 0 1 1 2.75Zm0 5A.75.75 0 0 1 1.75 7h12.5a.75.75 0 0 1 0 1.5H1.75A.75.75 0 0 1 1 7.75ZM1.75 12h12.5a.75.75 0 0 1 0 1.5H1.75a.75.75 0 0 1 0-1.5Z",
  load: "M2.75 14A1.75 1.75 0 0 1 1 12.25v-2.5a.75.75 0 0 1 1.5 0v2.5c0 .138.112.25.25.25h10.5a.25.25 0 0 0 .25-.25v-2.5a.75.75 0 0 1 1.5 0v2.5A1.75 1.75 0 0 1 13.25 14ZM7.25 7.689V2a.75.75 0 0 1 1.5 0v5.689l1.97-1.969a.749.749 0 1 1 1.06 1.06l-3.25 3.25a.749.749 0 0 1-1.06 0L4.22 6.78a.749.749 0 1 1 1.06-1.06l1.97 1.969Z",
  revert:
    "m.427 1.927 1.215 1.215a8.002 8.002 0 1 1-1.6 5.685.75.75 0 1 1 1.493-.154 6.5 6.5 0 1 0 1.18-4.458l1.358 1.358A.25.25 0 0 1 3.896 6H.25A.25.25 0 0 1 0 5.75V2.104a.25.25 0 0 1 .427-.177ZM7.75 4a.75.75 0 0 1 .75.75v2.992l2.028.812a.75.75 0 0 1-.557 1.392l-2.5-1A.751.751 0 0 1 7 8.25v-3.5A.75.75 0 0 1 7.75 4Z",
} as const;

export interface ToolbarActions {
  /** What the document on screen is called. */
  documentName: string;
  /** Roadmap 077: the editor's text, read on the click. */
  getConfigText: () => string;
  /** Re-indents the document. Never disabled: it is parsed on the click only,
   *  and App reports one it cannot format through the notice bar. */
  onFormat: () => void;
  /** Roadmap 035: there is something to revert TO; the row is absent otherwise. */
  canRevert: boolean;
  onRevert: () => void;
  onToggleRepoForm: () => void;
}

interface PanelProps extends ToolbarActions {
  panelRef: RefObject<HTMLDivElement | null>;
  onDismiss: () => void;
}

function CopyItem({
  documentName,
  getConfigText,
}: Pick<ToolbarActions, "documentName" | "getConfigText">) {
  const [copied, flashCopied] = useTransientFlag(1500);
  async function copy() {
    try {
      await navigator.clipboard.writeText(getConfigText());
      flashCopied();
    } catch {
      // Clipboard can be unavailable (insecure context) — fail quietly.
    }
  }
  // The menu stays open: the row is where the receipt shows.
  return (
    <MenuItem
      icon={copied ? CHECK : COPY}
      label={copied ? "Copied" : `Copy ${documentName}`}
      onSelect={() => void copy()}
    />
  );
}

function ToolbarMenuPanel({
  documentName,
  getConfigText,
  onFormat,
  canRevert,
  onRevert,
  onToggleRepoForm,
  panelRef,
  onDismiss,
}: PanelProps) {
  /** Dismissed first: an action that moves the focus itself has the last word. */
  function closeAnd(action: () => void) {
    return () => {
      onDismiss();
      action();
    };
  }
  return (
    <div className="toolbar-menu-panel" id={PANEL_ID} ref={panelRef}>
      <MenuItem
        icon={ICONS.format}
        label="Format"
        title="Re-indent this config with two-space indentation"
        onSelect={closeAnd(onFormat)}
      />
      <CopyItem documentName={documentName} getConfigText={getConfigText} />
      <MenuItem
        icon={ICONS.load}
        label="Load repo or log…"
        extraClass="toolbar-menu-load"
        onSelect={closeAnd(onToggleRepoForm)}
      />
      {canRevert ? (
        <>
          <hr className="menu-sep" />
          <MenuItem
            icon={ICONS.revert}
            label="Revert to loaded config"
            title="Discard the edits made since this config was last loaded"
            onSelect={closeAnd(onRevert)}
          />
        </>
      ) : null}
    </div>
  );
}

export function ToolbarMenu({
  popover: { open, triggerRef, panelRef, toggle, dismiss },
  ...actions
}: ToolbarActions & { popover: ReturnType<typeof useAnchoredPopover> }) {
  return (
    <span className="toolbar-menu">
      <button
        type="button"
        ref={triggerRef}
        className="btn-secondary icon-only"
        aria-expanded={open}
        aria-controls={open ? PANEL_ID : undefined}
        aria-label="More actions"
        title="More actions"
        onClick={toggle}
      >
        <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
          <path d={ICONS.more} />
        </svg>
      </button>
      {open ? <ToolbarMenuPanel {...actions} panelRef={panelRef} onDismiss={dismiss} /> : null}
    </span>
  );
}
