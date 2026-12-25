import { useId, useRef } from "react";
import { flushSync } from "react-dom";
import {
  type ConfigFileId,
  LAYER_FILE_IDS,
  LAYER_FILE_LABELS,
  type LayerFileId,
} from "@/lib/config-files";
import { focusFirst } from "@/lib/focus-first";
import { openPickerOnEnter } from "@/lib/select-picker";

/**
 * The editor's documents, in its title bar: the repo config, one tab per
 * self-hosted layer in use, and a picker that adds one. With no layer open this
 * is the file-name select it has always been, plus the picker.
 */

export interface FileTabsProps {
  fileName: string;
  onFileNameChange: (value: string) => void;
  active: ConfigFileId;
  openLayers: readonly LayerFileId[];
  onOpen: (id: ConfigFileId) => void;
  onClose: (id: LayerFileId) => void;
}

/** The repo document: its name picks the format while it is on screen, and
 *  brings it back while it is not. The select stays in the layout behind the
 *  button, so switching documents moves nothing. */
function RepoTab({
  fileName,
  onFileNameChange,
  active,
  onOpen,
}: Pick<FileTabsProps, "fileName" | "onFileNameChange" | "active" | "onOpen">) {
  const isActive = active === "repo";
  return (
    <span className={`file-tab-repo${isActive ? "" : " inactive"}`}>
      <select
        className="ctl"
        data-active-file={isActive ? true : undefined}
        aria-label="Config file name"
        value={fileName}
        onChange={(e) => onFileNameChange(e.target.value)}
        onKeyDown={openPickerOnEnter}
      >
        <option value="renovate.json">renovate.json</option>
        <option value="renovate.json5">renovate.json5</option>
      </select>
      {isActive ? null : (
        <button
          type="button"
          className="file-tab"
          aria-pressed={false}
          onClick={() => onOpen("repo")}
        >
          {fileName}
        </button>
      )}
    </span>
  );
}

function LayerTab({
  id,
  active,
  onOpen,
  onClose,
}: { id: LayerFileId } & Pick<FileTabsProps, "active" | "onOpen" | "onClose">) {
  const label = LAYER_FILE_LABELS[id];
  return (
    <span className={`file-tab-group${active === id ? " active" : ""}`}>
      <button
        type="button"
        className="file-tab"
        data-active-file={active === id ? true : undefined}
        aria-pressed={active === id}
        onClick={() => onOpen(id)}
      >
        {label}
      </button>
      <button
        type="button"
        className="file-tab-close"
        aria-label={`Remove ${label.toLowerCase()}`}
        title="Run without this config"
        onClick={() => onClose(id)}
      >
        ×
      </button>
    </span>
  );
}

function AddLayer({ openLayers, onOpen }: Pick<FileTabsProps, "openLayers" | "onOpen">) {
  const missing = LAYER_FILE_IDS.filter((id) => !openLayers.includes(id));
  if (missing.length === 0) {
    return null;
  }
  return (
    <select
      className="ctl file-tab-add"
      aria-label="Add a bot config"
      title="Self-hosted bot? Add its global or inherited config"
      value=""
      onChange={(e) => {
        const id = missing.find((layer) => layer === e.target.value);
        if (id !== undefined) {
          onOpen(id);
        }
      }}
      onKeyDown={openPickerOnEnter}
    >
      <option value="" hidden>
        +
      </option>
      {missing.map((id) => (
        <option key={id} value={id}>
          {LAYER_FILE_LABELS[id]}
        </option>
      ))}
    </select>
  );
}

/** All documents in one select: the tabs' stand-in where the column is too
 *  narrow for them (styles/06-share-auth.css shows one or the other). The
 *  active layer's `×` stays beside it. */
function FilePicker({
  fileName,
  onFileNameChange,
  active,
  openLayers,
  onOpen,
}: Omit<FileTabsProps, "onClose">) {
  const countId = useId();
  const position = active === "repo" ? 1 : openLayers.indexOf(active) + 2;
  return (
    <span className="file-picker">
      <select
        className="ctl"
        aria-label="Config file"
        aria-describedby={countId}
        value={active === "repo" ? fileName : active}
        onChange={(e) => {
          const layer = LAYER_FILE_IDS.find((id) => id === e.target.value);
          if (layer !== undefined) {
            onOpen(layer);
            return;
          }
          onFileNameChange(e.target.value);
          onOpen("repo");
        }}
        onKeyDown={openPickerOnEnter}
      >
        <option value="renovate.json">renovate.json</option>
        <option value="renovate.json5">renovate.json5</option>
        {LAYER_FILE_IDS.map((id) => (
          <option key={id} value={id}>
            {openLayers.includes(id)
              ? LAYER_FILE_LABELS[id]
              : `Add ${LAYER_FILE_LABELS[id].toLowerCase()}`}
          </option>
        ))}
      </select>
      <span className="file-picker-count" id={countId}>
        {position} of {openLayers.length + 1}
      </span>
    </span>
  );
}

export function FileTabs({
  fileName,
  onFileNameChange,
  active,
  openLayers,
  onOpen,
  onClose,
}: FileTabsProps) {
  const rootRef = useRef<HTMLSpanElement>(null);
  /** Applies `change`; if it took the focused control away, the tab on screen
   *  gets the focus, so a keyboard user keeps their place. */
  function keepFocus(change: () => void) {
    flushSync(change);
    const root = rootRef.current;
    if (root !== null && !root.contains(document.activeElement)) {
      focusFirst([
        root.querySelector<HTMLElement>("[data-active-file]"),
        root.querySelector<HTMLElement>(".file-picker > select"),
      ]);
    }
  }
  const openFile = (id: ConfigFileId) => keepFocus(() => onOpen(id));
  const closeFile = (id: LayerFileId) => keepFocus(() => onClose(id));
  return (
    <span className="file-tabs" ref={rootRef}>
      {openLayers.length === 0 ? null : (
        <FilePicker
          fileName={fileName}
          onFileNameChange={onFileNameChange}
          active={active}
          openLayers={openLayers}
          onOpen={openFile}
        />
      )}
      <RepoTab
        fileName={fileName}
        onFileNameChange={onFileNameChange}
        active={active}
        onOpen={openFile}
      />
      {openLayers.map((id) => (
        <LayerTab key={id} id={id} active={active} onOpen={openFile} onClose={closeFile} />
      ))}
      <AddLayer openLayers={openLayers} onOpen={openFile} />
    </span>
  );
}
