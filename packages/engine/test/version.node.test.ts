/**
 * Golden twin of version.shimmed.test.ts: roadmap 015's `deriveUpdateType`
 * against real, unshimmed renovate/dist versioning modules — including
 * oracle parity against upstream's own `classifyRelease` + `get`.
 */
import { registerDeriveUpdateTypeTests } from "./version-cases";

registerDeriveUpdateTypeTests("golden");
