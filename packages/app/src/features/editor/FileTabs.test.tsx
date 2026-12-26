import { fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { describe, expect, test, vi } from "vitest";
import type { ConfigFileId, LayerFileId } from "@/lib/config-files";
import { FileTabs, type FileTabsProps } from "./FileTabs";

function mount(overrides: Partial<FileTabsProps> = {}) {
  const props: FileTabsProps = {
    fileName: "renovate.json",
    onFileNameChange: vi.fn(),
    active: "repo",
    openLayers: [],
    onOpen: vi.fn(),
    onClose: vi.fn(),
    ...overrides,
  };
  render(<FileTabs {...props} />);
  return props;
}

/** The tabs with real state behind them, so a click swaps the controls. */
function LiveTabs({ initial }: { initial: LayerFileId[] }) {
  const [active, setActive] = useState<ConfigFileId>(initial[0] ?? "repo");
  const [openLayers, setOpenLayers] = useState(initial);
  return (
    <FileTabs
      fileName="renovate.json"
      onFileNameChange={() => {}}
      active={active}
      openLayers={openLayers}
      onOpen={(id) => {
        setActive(id);
        if (id !== "repo") {
          setOpenLayers((ids) => (ids.includes(id) ? ids : [...ids, id]));
        }
      }}
      onClose={(id) => {
        setActive("repo");
        setOpenLayers((ids) => ids.filter((open) => open !== id));
      }}
    />
  );
}

/** Focuses the control first, as a keyboard user's press does. */
function press(name: string) {
  const button = screen.getByRole("button", { name });
  button.focus();
  fireEvent.click(button);
}

describe("FileTabs focus", () => {
  test("stays on the tabs when the pressed control goes away", () => {
    render(<LiveTabs initial={["global"]} />);
    press("renovate.json");
    expect(document.activeElement).toBe(screen.getByLabelText("Config file name"));
    press("Remove global config");
    expect(document.activeElement).toBe(screen.getByLabelText("Config file name"));
  });

  test("goes to the added layer when the picker had nothing left to offer", () => {
    render(<LiveTabs initial={["global"]} />);
    const add = screen.getByRole("combobox", { name: "Add a bot config" });
    add.focus();
    fireEvent.change(add, { target: { value: "inherit" } });
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Inherited config" }));
  });
});

describe("FileTabs", () => {
  test("adds a layer from the picker, which offers only the ones not open", () => {
    const { onOpen } = mount({ openLayers: ["global"] });
    const add = screen.getByRole("combobox", { name: "Add a bot config" });
    expect(add.textContent).not.toContain("Global config");
    fireEvent.change(add, { target: { value: "inherit" } });
    expect(onOpen).toHaveBeenCalledWith("inherit");
  });

  test("drops the picker once both layers are open", () => {
    mount({ openLayers: ["global", "inherit"] });
    expect(screen.queryByRole("combobox", { name: "Add a bot config" })).toBeNull();
  });

  test("switches back to the repo config, and removes a layer", () => {
    const { onOpen, onClose } = mount({ active: "global", openLayers: ["global"] });
    fireEvent.click(screen.getByRole("button", { name: "renovate.json" }));
    expect(onOpen).toHaveBeenCalledWith("repo");
    fireEvent.click(screen.getByRole("button", { name: "Remove global config" }));
    expect(onClose).toHaveBeenCalledWith("global");
  });

  test("the narrow picker holds every document, and adds a layer", () => {
    const { onOpen, onFileNameChange } = mount({ active: "global", openLayers: ["global"] });
    const picker = screen.getByRole("combobox", { name: "Config file" });
    expect(picker).toHaveProperty("value", "global");
    fireEvent.change(picker, { target: { value: "inherit" } });
    expect(onOpen).toHaveBeenCalledWith("inherit");
    fireEvent.change(picker, { target: { value: "renovate.json5" } });
    expect(onFileNameChange).toHaveBeenCalledWith("renovate.json5");
    expect(onOpen).toHaveBeenLastCalledWith("repo");
  });
});
