import CodeMirror, {
  Compartment,
  EditorView,
  type ReactCodeMirrorRef,
} from "@uiw/react-codemirror";
import { json } from "@codemirror/lang-json";
import { forwardRef, type ReactNode, useImperativeHandle, useMemo, useRef } from "react";
import { useLatestRef } from "@/hooks/use-latest-ref";
import type { PresetHoverContext } from "@/lib/preset-hover";
import { flashTarget, motionScrollOptions } from "@/lib/motion";
import { useEffectiveScheme } from "./use-effective-scheme";
import { oneDarkAccessible } from "./one-dark-accessible";
import { runKeymap } from "./run-keymap";
import { useSchemaExtensions } from "./use-schema-extensions";

interface Props {
  /** Moves on every wholesale load: the text box starts afresh, while the toolbar
   *  above it keeps its focus. */
  documentKey: number;
  fileName: string;
  value: string;
  onChange: (value: string) => void;
  /** Roadmap 068: ⌘⏎ from inside the editor. Bound here rather than left to
   *  the page listener because CodeMirror's own `Mod-Enter` would otherwise
   *  insert a blank line alongside the run — see `run-keymap.ts`. */
  onRun: () => void;
  /** Roadmap 023: current run's preset-string hover data + jump callback, read
   *  from a ref at hover time so a fresh run's tree updates without a remount. */
  presetHover: PresetHoverContext | null;
  /** Roadmap 075: the card's title bar — the config toolbar, which names the
   *  file itself. */
  titleBar: ReactNode;
  /** Roadmap 075: a layer over the editor's document — the repo-load panel,
   *  which is about to replace it. `null` when nothing is covering it. */
  overlay: ReactNode;
  /** The self-hosted layer on screen instead of the repo config, or null. The
   *  repo editor stays mounted behind it, keeping its caret and undo history. */
  layer: ReactNode;
}

/**
 * Roadmap 013: imperative cross-link target. A validation error naming a
 * repo-config `packageRules[i]` index resolves to a character offset (via
 * `rule-locate.ts`) and calls `highlightOffset` to jump the editor there.
 */
export interface ConfigEditorHandle {
  /** Scrolls the line at `offset` into view, selects it, and flashes it briefly. */
  highlightOffset(offset: number): void;
  /** Roadmap 068: scrolls the editor into view and puts the caret in it — what
   *  the "Skip to the config editor" link means by "the config editor". */
  focus(): void;
}

export const ConfigEditor = forwardRef<ConfigEditorHandle, Props>(function ConfigEditor(
  { documentKey, fileName, value, onChange, onRun, presetHover, titleBar, layer, overlay },
  ref,
) {
  // Same idiom, same reason: the run keymap is built once, and reads whatever
  // `onRun` is current when the chord is actually pressed.
  const onRunRef = useLatestRef(onRun);
  // Filled in by `useSchemaExtensions` once the schema layer has loaded.
  const compartment = useMemo(() => new Compartment(), []);
  const extensions = useMemo(
    () => [
      runKeymap(onRunRef),
      compartment.of(json()),
      // Design review: this box receives PASTED configs more than typed ones,
      // and a minified one arrives as a single line whose start scrolls out of
      // view the moment the caret moves. Wrapping keeps the whole document
      // reachable without a horizontal scrollbar; the Format button next to it
      // (ConfigToolbar) is the other half of that answer.
      EditorView.lineWrapping,
      // PageSpeed a11y: CodeMirror's contenteditable is a role="textbox" with
      // no accessible name of its own.
      EditorView.contentAttributes.of({ "aria-label": "Renovate config" }),
    ],
    // `onRunRef` is a ref object: its identity never changes, so the extension
    // list is still built exactly once for the editor's lifetime.
    [compartment, onRunRef],
  );
  const cmRef = useRef<ReactCodeMirrorRef>(null);

  useSchemaExtensions({
    cmRef,
    compartment,
    json5: fileName.endsWith(".json5"),
    layer: null,
    presetHover,
  });

  useImperativeHandle(
    ref,
    () => ({
      highlightOffset(offset: number) {
        const view = cmRef.current?.view;
        if (!view) {
          return;
        }
        const pos = Math.max(0, Math.min(offset, view.state.doc.length));
        const line = view.state.doc.lineAt(pos);
        view.dispatch({
          selection: { anchor: line.from, head: line.to },
          effects: EditorView.scrollIntoView(line.from, { y: "center" }),
        });
        view.focus();
        const dom = view.domAtPos(line.from).node;
        const lineEl = (
          dom.nodeType === Node.TEXT_NODE ? dom.parentElement : (dom as Element)
        )?.closest(".cm-line");
        if (lineEl) {
          flashTarget(lineEl);
        }
      },
      focus() {
        const view = cmRef.current?.view;
        if (!view) {
          return;
        }
        // Scroll the CARD, not the editor's own scroller: the card carries the
        // file-name title bar, and landing with that off-screen would put the
        // reader in a text box with no label above it.
        const card = view.dom.closest(".card");
        (card ?? view.dom).scrollIntoView(motionScrollOptions("start"));
        // While a layer is on screen, "the editor" is the layer's.
        const layerContent = card?.querySelector<HTMLElement>(".layer-file .cm-content");
        if (layerContent) {
          layerContent.focus();
        } else {
          view.focus();
        }
      },
    }),
    [],
  );

  // Roadmap 039: CodeMirror is the one surface that cannot resolve its colors
  // from `color-scheme` — it needs this as a prop. Subscribed, and reading the
  // app's EFFECTIVE scheme (the 037 override, else the live OS preference), so
  // the editor repaints with the rest of the page instead of staying on
  // whatever the OS said at mount.
  const scheme = useEffectiveScheme();

  return (
    <div className="card">
      <div className="card-title editor-card-title">{titleBar}</div>
      {/* Roadmap 075: the positioning context for `overlay` — the repo-load
          panel covers the DOCUMENT it is about to replace, and nothing else:
          the toolbar above it stays visible and usable (its Run says why it is
          refusing rather than disappearing). */}
      <div className="editor-body">
        <CodeMirror
          key={documentKey}
          ref={cmRef}
          hidden={layer !== null}
          value={value}
          onChange={onChange}
          extensions={extensions}
          theme={scheme === "dark" ? oneDarkAccessible : scheme}
          // Roadmap 068: Tab moves focus, it does not indent. `@uiw/react-
          // codemirror` defaults this to true, which made the editor a keyboard
          // TRAP — CodeMirror 6 ships no way back out, so a keyboard-only user
          // who entered this box could not leave it without a pointer (WCAG
          // 2.1.2). Indentation keeps `Mod-]` / `Mod-[` from `basicSetup`, and
          // this box receives pasted and fetched configs far more often than
          // hand-indented ones.
          indentWithTab={false}
          minHeight="14rem"
          maxHeight="28rem"
        />
        {layer}
        {overlay}
      </div>
    </div>
  );
});
