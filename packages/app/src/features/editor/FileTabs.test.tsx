import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";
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
});
