import { useCallback, useRef, useState } from "react";
import { useSyncedReset } from "@/hooks/use-synced-reset";
import { type ConfigFileId, LAYER_FILE_IDS, type LayerFileId } from "@/lib/config-files";

/** One self-hosted layer's text and its writer; the text stays with the hook
 *  that derives the run context from it. */
interface LayerText {
  text: string;
  setText: (text: string) => void;
}

export interface ConfigFiles {
  /** The document on screen. */
  active: ConfigFileId;
  /** The layers that have a tab: those with text, or opened by hand. */
  openLayers: LayerFileId[];
  /** Shows a document, opening its tab when it has none. */
  open: (id: ConfigFileId) => void;
  /** Shows a layer whose text was just written, so no closed text comes back
   *  over it. Identity-stable: the writer's `layers` may be a render behind. */
  show: (id: LayerFileId) => void;
  /** Turns a layer off. Its text comes back if the tab is reopened. */
  close: (id: LayerFileId) => void;
}

/**
 * Which of the editor's documents is on screen, and which layers have a tab.
 * `editorKey` moves on every wholesale load of the repo config, and a load
 * shows what it loaded.
 */
export function useConfigFiles(
  editorKey: number,
  layers: Record<LayerFileId, LayerText>,
): ConfigFiles {
  const [selected, setSelected] = useState<ConfigFileId>("repo");
  const [opened, setOpened] = useState<readonly LayerFileId[]>([]);
  const closedText = useRef<Partial<Record<LayerFileId, string>>>({});
  useSyncedReset(editorKey, () => setSelected("repo"));

  const openLayers = LAYER_FILE_IDS.filter(
    (id) => opened.includes(id) || layers[id].text.trim() !== "",
  );
  const active = selected === "repo" || openLayers.includes(selected) ? selected : "repo";

  const show = useCallback((id: LayerFileId) => {
    delete closedText.current[id];
    setSelected(id);
    setOpened((ids) => (ids.includes(id) ? ids : [...ids, id]));
  }, []);

  const open = useCallback(
    (id: ConfigFileId) => {
      if (id === "repo") {
        setSelected(id);
        return;
      }
      const previous = closedText.current[id];
      show(id);
      if (previous !== undefined && layers[id].text === "") {
        layers[id].setText(previous);
      }
    },
    [layers, show],
  );

  const close = useCallback(
    (id: LayerFileId) => {
      closedText.current[id] = layers[id].text;
      layers[id].setText("");
      setOpened((ids) => ids.filter((other) => other !== id));
      setSelected((current) => (current === id ? "repo" : current));
    },
    [layers],
  );

  return { active, openLayers, open, show, close };
}
