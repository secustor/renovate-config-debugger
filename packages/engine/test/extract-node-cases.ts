import type { ExtractFile } from "../src/index";
import type { ExtractCase } from "./extract-cases";

/** The golden/shimmed fixture table of `NODE_MANAGERS`; see extract-cases.ts. */
export interface NodeExtractCase extends ExtractCase {
  /** Other files of the repository, by fixture. */
  support?: { fixture: string; fileName: string }[];
}

export const NODE_EXTRACT_CASES: NodeExtractCase[] = [
  {
    fixture: "gleam/gleam.toml",
    fileName: "gleam.toml",
    manager: "gleam",
    support: [{ fixture: "gleam/manifest.toml", fileName: "manifest.toml" }],
    expectDeps: ["gleam_stdlib", "lustre", "local", "gleeunit"],
  },
  {
    fixture: "kustomize/kustomization.yaml",
    fileName: "deploy/kustomization.yaml",
    manager: "kustomize",
    expectDeps: ["acme/base", "nginx", "redis"],
  },
  {
    fixture: "flux/release.yaml",
    fileName: "apps/release.yaml",
    manager: "flux",
    expectDeps: ["podinfo", "tools"],
  },
];

export function caseRequest(c: NodeExtractCase, read: (fixture: string) => string) {
  const supportFiles: ExtractFile[] = (c.support ?? []).map(({ fixture, fileName }) => ({
    fileName,
    content: read(fixture),
  }));
  return { fileName: c.fileName, content: read(c.fixture), manager: c.manager, supportFiles };
}
