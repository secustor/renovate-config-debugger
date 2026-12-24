import CodeMirror, {
  Compartment,
  EditorView,
  type ReactCodeMirrorRef,
} from "@uiw/react-codemirror";
import { json } from "@codemirror/lang-json";
import { useMemo, useRef } from "react";
import { jsonFile } from "@renovate-config-debugger/engine/json";
import { Term } from "@/components/glossary";
import { useLatestRef } from "@/hooks/use-latest-ref";
import { LAYER_FILE_LABELS, type LayerFileId } from "@/lib/config-files";
import type { PresetHoverContext } from "@/lib/preset-hover";
import { oneDarkAccessible } from "./one-dark-accessible";
import { runKeymap } from "./run-keymap";
import { useEffectiveScheme } from "./use-effective-scheme";
import { useSchemaExtensions } from "./use-schema-extensions";

const PLACEHOLDERS: Record<LayerFileId, string> = {
  global: '{ "globalExtends": ["local>my-org/renovate-config"], "platform": "gitlab" }',
  inherit: '{ "extends": ["github>my-org/renovate-config"], "automerge": false }',
};

const EXAMPLES: Record<LayerFileId, string> = {
  global: jsonFile({
    onboarding: false,
    requireConfig: "optional",
    globalExtends: ["config:recommended"],
  }),
  inherit: jsonFile({ extends: ["config:recommended"], automerge: false }),
};

function GlobalNote() {
  return (
    <>
      Your bot&apos;s <Term id="globalConfig">global config</Term> as JSON, applied before the repo
      config. Share links include it, without its credentials.
    </>
  );
}

function InheritedNote() {
  return (
    <>
      Org-wide defaults the bot applies through <Term id="inheritedConfig">inheritConfig</Term>,
      between the global and the repo config. Share links include it.
    </>
  );
}

export interface LayerFileEditorProps {
  id: LayerFileId;
  value: string;
  onChange: (value: string) => void;
  /** Why the text does not parse; the run is refused until it does. */
  error: string | undefined;
  onRun: () => void;
  presetHover: PresetHoverContext | null;
}

/** A self-hosted layer (008) as a document of the config editor. */
export function LayerFileEditor({
  id,
  value,
  onChange,
  error,
  onRun,
  presetHover,
}: LayerFileEditorProps) {
  const onRunRef = useLatestRef(onRun);
  const compartment = useMemo(() => new Compartment(), []);
  // JSON5 rather than JSON: a layer may carry comments and trailing commas.
  const cmRef = useRef<ReactCodeMirrorRef>(null);
  useSchemaExtensions({ cmRef, compartment, json5: true, layer: id, presetHover });
  const extensions = useMemo(
    () => [
      runKeymap(onRunRef),
      compartment.of(json()),
      EditorView.lineWrapping,
      EditorView.contentAttributes.of({ "aria-label": LAYER_FILE_LABELS[id] }),
    ],
    [compartment, id, onRunRef],
  );
  const scheme = useEffectiveScheme();
  return (
    <div className="layer-file">
      <p className="layer-file-note">{id === "global" ? <GlobalNote /> : <InheritedNote />}</p>
      {error === undefined ? null : (
        <p className="layer-editor-error">Not valid JSON: {error}. Fix or remove it to run.</p>
      )}
      {value.trim() === "" ? (
        <p className="layer-file-note">
          <button type="button" className="digest-link" onClick={() => onChange(EXAMPLES[id])}>
            Use an example
          </button>
        </p>
      ) : null}
      <CodeMirror
        ref={cmRef}
        value={value}
        onChange={onChange}
        extensions={extensions}
        placeholder={PLACEHOLDERS[id]}
        theme={scheme === "dark" ? oneDarkAccessible : scheme}
        indentWithTab={false}
        minHeight="14rem"
        maxHeight="28rem"
      />
    </div>
  );
}
