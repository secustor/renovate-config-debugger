import type { Compartment, ReactCodeMirrorRef } from "@uiw/react-codemirror";
import { type RefObject, useEffect } from "react";
import { useLatestRef } from "@/hooks/use-latest-ref";
import type { LayerFileId } from "@/lib/config-files";
import type { PresetHoverContext } from "@/lib/preset-hover";

/**
 * Roadmap 031: an editor mounts with plain JSON support only — the ~160 kB gz
 * schema layer (codemirror-json-schema + Renovate's own schema JSON + its
 * markdown/yaml stack) is `import()`ed after mount and swapped in through
 * `compartment`, so first paint and typing never wait on it; schema lint/hover
 * appears a beat later.
 *
 * The preset hover is read through a ref by the hover source, so a run's new
 * context applies without rebuilding the extensions.
 */
export function useSchemaExtensions({
  cmRef,
  compartment,
  json5,
  layer,
  presetHover,
}: {
  cmRef: RefObject<ReactCodeMirrorRef | null>;
  compartment: Compartment;
  json5: boolean;
  /** The self-hosted layer this document is, or null for the repo config. */
  layer: LayerFileId | null;
  presetHover: PresetHoverContext | null;
}): void {
  const presetHoverRef = useLatestRef(presetHover);
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const { buildSchemaExtensions, warmSchemaCaches } =
          await import("@/platform/editor-schema");
        const schemaExtensions = await buildSchemaExtensions(json5, layer, presetHoverRef);
        if (cancelled) {
          return;
        }
        // The view exists by now: CodeMirror (a child) creates it in its own
        // mount effect, and child effects flush before this one — and the
        // awaits above put this a macrotask later regardless.
        const view = cmRef.current?.view;
        view?.dispatch({ effects: compartment.reconfigure(schemaExtensions) });
        // Only once the extensions are installed: the first schema query walks
        // Renovate's whole $ref graph (~1.1s), and whichever one goes first
        // pays for it. Do it at idle so it is never a keystroke.
        if (view) {
          warmSchemaCaches(view);
        }
      } catch {
        // Schema layer failed to load (e.g. offline after first paint) — the
        // plain JSON editor keeps working; lint/hover just never appears.
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [json5, layer, cmRef, compartment, presetHoverRef]);
}
