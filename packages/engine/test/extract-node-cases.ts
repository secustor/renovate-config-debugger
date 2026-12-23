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
    support: [{ fixture: "flux/repository.yaml", fileName: "sources/repository.yaml" }],
    expectDeps: ["podinfo", "tools"],
  },
  {
    // The versions are in two of the other files, so two rows are listed there.
    fixture: "gradle/build.gradle",
    fileName: "build.gradle",
    manager: "gradle",
    support: [
      { fixture: "gradle/settings.gradle", fileName: "settings.gradle" },
      { fixture: "gradle/gradle.properties", fileName: "gradle.properties" },
      { fixture: "gradle/libs.versions.toml", fileName: "gradle/libs.versions.toml" },
    ],
    expectDeps: ["org.slf4j:slf4j-api"],
  },
  {
    // `maven.json` is the snapshot of the browser's single-file maven.
    fixture: "maven/child-pom.xml",
    fileName: "app/pom.xml",
    manager: "maven",
    snapshot: "maven-repository",
    support: [
      { fixture: "maven/parent-pom.xml", fileName: "pom.xml" },
      { fixture: "maven/settings.xml", fileName: "settings.xml" },
    ],
    expectDeps: ["com.google.guava:guava"],
  },
];

export function caseRequest(c: NodeExtractCase, read: (fixture: string) => string) {
  const supportFiles: ExtractFile[] = (c.support ?? []).map(({ fixture, fileName }) => ({
    fileName,
    content: read(fixture),
  }));
  return { fileName: c.fileName, content: read(c.fixture), manager: c.manager, supportFiles };
}
