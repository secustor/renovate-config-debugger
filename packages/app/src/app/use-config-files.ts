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

  const open = useCallback(
    (id: ConfigFileId) => {
      setSelected(id);
      if (id === "repo") {
        return;
      }
      setOpened((ids) => (ids.includes(id) ? ids : [...ids, id]));
      const previous = closedText.current[id];
      delete closedText.current[id];
      if (previous !== undefined && layers[id].text === "") {
        layers[id].setText(previous);
      }
    },
    [layers],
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

  return { active, openLayers, open, close };
}
