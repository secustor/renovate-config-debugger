/**
 * Browser stand-in for the `tar` package, which renovate's apk datasource
 * (modules/datasource/apk/index.js) imports at module scope for its lookup
 * path only. The real one is not inert in the browser: its Minipass classes
 * `extend` the named `EventEmitter` export of `node:events`, which Vite's
 * browser-external facade leaves `undefined`, so merely LOADING it throws
 * "Class extends value undefined is not a constructor or null" and takes every
 * extractor that shares the chunk with it (dockerfile, docker-compose,
 * gitlabci, …) down with it in the production bundle. Extraction never
 * reaches the call; a lookup would be unavailable here anyway.
 */
export function extract(): never {
  throw new Error("tar extraction is not available in the browser engine");
}
