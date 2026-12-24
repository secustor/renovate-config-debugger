/** The documents the config editor holds: the repository's own config, plus the
 *  two self-hosted layers (008), which are off while their text is empty. */
export type LayerFileId = "global" | "inherit";
export type ConfigFileId = "repo" | LayerFileId;

export const LAYER_FILE_IDS: readonly LayerFileId[] = ["global", "inherit"];

export const LAYER_FILE_LABELS: Record<LayerFileId, string> = {
  global: "Global config",
  inherit: "Inherited config",
};
