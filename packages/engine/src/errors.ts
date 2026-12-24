import { isNumber, isString } from "./is";

/**
 * Turning a caught `unknown` into something a person can read. Reachable from
 * the app, the CLI and the engine through the `./errors` subpath; its only
 * import is `./is`, which is itself import-free (guarded by
 * `test/import-free-subpaths.node.test.ts`). `rcd/use-error-message` keeps the
 * tree pointed here.
 */

/**
 * The message a caught value carries. `String(err)` is the fallback for a
 * thrown non-Error (a string, an object, `undefined` from a rejected promise
 * with no reason): better a useless-looking message than a crash inside the
 * error path itself.
 */
export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * The same, but preferring a nested cause when there is one. Renovate's
 * fetchers reject with a wrapper whose real detail sits at `err.err.message`;
 * the wrapper's own message is generic ("Request failed"). Falls back to
 * {@link errorMessage}, also when the nested `message` is not a string.
 */
export function causedErrorMessage(err: unknown): string {
  const cause = (err as { err?: { message?: unknown } } | null)?.err?.message;
  return isString(cause) ? cause : errorMessage(err);
}

/** The HTTP status on the same nested cause, when the fetcher recorded one. */
export function causedStatusCode(err: unknown): number | undefined {
  const status = (err as { err?: { statusCode?: unknown } } | null)?.err?.statusCode;
  return isNumber(status) ? status : undefined;
}
