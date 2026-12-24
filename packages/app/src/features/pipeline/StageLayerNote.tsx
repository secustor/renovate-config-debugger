import type { InheritLayerState } from "@/lib/inherit-probe";
import { LAYER_FILE_LABELS, type LayerFileId } from "@/lib/config-files";

/**
 * What a `global` / `inherit` stage card says about its layer (008): where the
 * text is edited — a tab of the config editor (097) — and, for the inherited
 * one, what the last probe did.
 */

/**
 * Roadmap 045: what the last inherited-config probe did, in the three states
 * the approved mockup defines. An auto-filled layer says where it came from and
 * that editing it makes it the user's own (which is literally true: any edit
 * clears this line, and the layer is a pasted one from then on).
 */
function InheritStateNote({ state }: { state: InheritLayerState }) {
  const target = (
    <>
      <code>{state.target.repo}</code> · <code>{state.target.file}</code>
    </>
  );
  if (state.kind === "auto-loaded") {
    return (
      <>
        <p className="layer-origin">
          <span className="badge auto">auto-loaded</span>
          from {target}
          {state.disabledByGlobal ? null : " — editing makes it yours, like a pasted layer."}
        </p>
        {state.disabledByGlobal ? (
          <p className="layer-hint">
            Your global config sets <code>inheritConfig: false</code> — a run under that global
            config would not apply this layer.
          </p>
        ) : null}
      </>
    );
  }
  if (state.kind === "missing") {
    // Absent file, `inheritConfigStrict` off (the default): a real run carries
    // on without the layer, so the app does too — quietly.
    return state.strict ? (
      <p className="layer-editor-error">
        Your global config sets <code>inheritConfigStrict: true</code> and{" "}
        <code>{state.target.repo}</code> has no <code>{state.target.file}</code> (404) — a real run
        would abort here instead of continuing without the layer.
      </p>
    ) : (
      <p className="advanced-note">
        No org inherited config: <code>{state.target.repo}</code> has no{" "}
        <code>{state.target.file}</code> (404). A real run tolerates this too (
        <code>inheritConfigStrict</code> is off by default).
      </p>
    );
  }
  // A refused request is not an absent file: say which it was.
  return (
    <p className={state.strict ? "layer-editor-error" : "advanced-note"}>
      Couldn&apos;t look for an inherited config in {target}: {state.detail}
      {state.strict ? (
        <>
          {" "}
          Your global config sets <code>inheritConfigStrict: true</code>, so a real run would abort
          on this.
        </>
      ) : (
        // The engine's own detail already names the cause (CORS, a missing
        // token, a rate limit), so this only says what the user can do next.
        " You can add the config by hand."
      )}
    </p>
  );
}

export function StageLayerNote({
  id,
  present,
  onOpen,
  inheritState,
}: {
  id: LayerFileId;
  /** The layer has text, so the link edits it rather than adding it. */
  present: boolean;
  onOpen: (id: LayerFileId) => void;
  /** Roadmap 045: null = no probe has run, or the layer was edited since. */
  inheritState: InheritLayerState | null;
}) {
  const name = LAYER_FILE_LABELS[id].toLowerCase();
  return (
    <div className="stage-layer-note">
      {id === "inherit" && inheritState !== null ? <InheritStateNote state={inheritState} /> : null}
      <button type="button" className="digest-link" onClick={() => onOpen(id)}>
        {present ? `Edit the ${name}` : `Add ${id === "global" ? "a" : "an"} ${name}`}
      </button>
    </div>
  );
}
