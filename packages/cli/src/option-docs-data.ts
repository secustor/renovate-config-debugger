import { renovateVersion } from "@renovate-config-debugger/engine";

/** The generated option documentation — see `scripts/generate-option-docs.ts`. */

const FILE = "packages/cli/src/data/option-docs.generated.json";

interface OptionDocsFile {
  renovateVersion: string;
  /** Keyed by heading: `automerge`, or `packageRules.matchDepNames` for a nested option. */
  sections: Readonly<Record<string, string>>;
}

export type OptionDocsData =
  | { ok: true; sections: Readonly<Record<string, string>> }
  | { ok: false; problem: string };

const importFile = async (): Promise<OptionDocsFile> =>
  (await import("./data/option-docs.generated.json")).default;

/** Only a checkout can lack the data or hold another version's: the build checks both. */
export async function loadOptionDocs(load = importFile): Promise<OptionDocsData> {
  let found = "is missing or unreadable";
  try {
    const file = await load();
    if (file.renovateVersion === renovateVersion) {
      return { ok: true, sections: file.sections };
    }
    found = `is for Renovate ${file.renovateVersion}, not the pinned ${renovateVersion}`;
  } catch {
    // Reported below: the option table still answers without the text.
  }
  return {
    ok: false,
    problem:
      `Renovate's documentation text is not available: ${FILE} ${found}. ` +
      "Run `pnpm --filter @renovate-config-debugger/cli generate:option-docs`.",
  };
}
