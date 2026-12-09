/**
 * Shimmed-project twin of version.node.test.ts: the same assertions for
 * roadmap 015's `deriveUpdateType`, but through the exact module graph the
 * browser bundle uses (shim plugin + renovate inlined via the Vite pipeline)
 * — proves the conda WASM-parser shim swap doesn't change behavior for the
 * versioning schemes this simulator field actually exercises.
 */
import { registerDeriveUpdateTypeTests } from "./version-cases";

registerDeriveUpdateTypeTests("shimmed");
