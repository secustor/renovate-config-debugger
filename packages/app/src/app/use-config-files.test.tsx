import { act, renderHook } from "@testing-library/react";
import { useMemo, useState } from "react";
import { describe, expect, test } from "vitest";
import { useConfigFiles } from "./use-config-files";

function mount() {
  return renderHook(
    ({ editorKey }: { editorKey: number }) => {
      const [global, setGlobal] = useState("");
      const [inherit, setInherit] = useState("");
      const layers = useMemo(
        () => ({
          global: { text: global, setText: setGlobal },
          inherit: { text: inherit, setText: setInherit },
        }),
        [global, inherit],
      );
      return { files: useConfigFiles(editorKey, layers), layers };
    },
    { initialProps: { editorKey: 0 } },
  );
}

describe("useConfigFiles", () => {
  test("starts with the repo config alone", () => {
    const { result } = mount();
    expect(result.current.files).toMatchObject({ active: "repo", openLayers: [] });
  });

  test("a layer filled from elsewhere gets a tab without taking the screen", () => {
    const { result } = mount();
    act(() => result.current.layers.inherit.setText("{}"));
    expect(result.current.files).toMatchObject({ active: "repo", openLayers: ["inherit"] });
  });

  test("an opened layer keeps its tab while its text is empty", () => {
    const { result } = mount();
    act(() => result.current.files.open("global"));
    expect(result.current.files).toMatchObject({ active: "global", openLayers: ["global"] });
  });

  test("closing turns the layer off, and reopening brings its text back", () => {
    const { result } = mount();
    act(() => result.current.files.open("global"));
    act(() => result.current.layers.global.setText('{"platform":"gitlab"}'));
    act(() => result.current.files.close("global"));
    expect(result.current.layers.global.text).toBe("");
    expect(result.current.files).toMatchObject({ active: "repo", openLayers: [] });
    act(() => result.current.files.open("global"));
    expect(result.current.layers.global.text).toBe('{"platform":"gitlab"}');
  });

  test("showing a layer just written keeps that text over a closed one", () => {
    const { result } = mount();
    act(() => result.current.layers.global.setText('{"old":true}'));
    act(() => result.current.files.close("global"));
    act(() => {
      result.current.layers.global.setText('{"new":true}');
      result.current.files.show("global");
    });
    expect(result.current.layers.global.text).toBe('{"new":true}');
    expect(result.current.files.active).toBe("global");
  });

  test("loading a repo config puts it on screen", () => {
    const { result, rerender } = mount();
    act(() => result.current.files.open("global"));
    rerender({ editorKey: 1 });
    expect(result.current.files).toMatchObject({ active: "repo", openLayers: ["global"] });
  });
});
