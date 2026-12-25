import type { ExtraManagers } from "./extract";

/**
 * Managers that run under Node only: their module graphs need Node builtins or
 * would add too much to the browser bundle. The CLI passes them to
 * `extractDeps`; the app must never import this file. Like the adapter, it is a
 * place to fix when a Renovate release moves a file.
 */
export const NODE_MANAGERS: ExtraManagers = {
  file: {
    // node:crypto and node:zlib, through the hex datasource
    gleam: async () =>
      (await import("renovate/dist/modules/manager/gleam/extract.js")).extractPackageFile,
    // node:querystring
    kustomize: async () =>
      (await import("renovate/dist/modules/manager/kustomize/extract.js")).extractPackageFile,
  },
  repository: {
    // imports kustomize
    flux: async () =>
      (await import("renovate/dist/modules/manager/flux/extract.js")).extractAllPackageFiles,
    gradle: async () =>
      (await import("renovate/dist/modules/manager/gradle/extract.js")).extractAllPackageFiles,
    maven: async () =>
      (await import("renovate/dist/modules/manager/maven/extract.js")).extractAllPackageFiles,
  },
};
