import { definePlugin } from "@oxlint/plugins";
import commentCitesWhatExists from "./rules/comment-cites-what-exists.ts";
import completeEnumerationRestatement from "./rules/complete-enumeration-restatement.ts";
import noUncaughtVoidChain from "./rules/no-uncaught-void-chain.ts";
import noUnsynchronisedReassert from "./rules/no-unsynchronised-reassert.ts";
import preferIsHelpers from "./rules/prefer-is-helpers.ts";
import preferPlural from "./rules/prefer-plural.ts";
import useErrorMessage from "./rules/use-error-message.ts";
import useGotoAppHelper from "./rules/use-goto-app-helper.ts";
import useJsonHelpers from "./rules/use-json-helpers.ts";
import useJsonSnippet from "./rules/use-json-snippet.ts";
import useLookupAccessors from "./rules/use-lookup-accessors.ts";
import useRuleRef from "./rules/use-rule-ref.ts";
import useSyncedReset from "./rules/use-synced-reset.ts";
import useTransientValue from "./rules/use-transient-value.ts";
import useCustomManagerLabel from "./rules/use-custom-manager-label.ts";
import useTruncate from "./rules/use-truncate.ts";

/**
 * This repo's own lint rules — the "house rules".
 *
 * Every one is derived from something that was ACTUALLY in the tree and had to
 * be fixed by hand. None is a preference. A rule clears ONE of two arms; say
 * which when you add one:
 *
 *   (a) DUPLICATION WITH A HOME. At least two sites existed, a shared helper
 *       now exists, and a future third copy would be invisible in review
 *       because each copy is trivially correct on its own.
 *   (b) A PROVABLY WRONG CONSTRUCT. There is no helper to point at, because the
 *       fix is not an import: the construct itself is defective wherever it
 *       appears, it shipped that way, and the diagnostic names the correction.
 *
 * Arm (b) is a holding pen, not a destination. A rule that only says "stop
 * doing X" leaves the reader to research the fix. Prefer building the home the
 * rule lacks, which moves it to (a), over widening a ban.
 *
 * What is deliberately NOT here: a rule is the right tool only when the
 * duplicate cannot be REMOVED. If a phrase or table can be shared (the engine's
 * `contracts.ts` constants, for one), share it; there is then nothing to police.
 *
 * Structure follows renovatebot/renovate's `tools/lint`: one file per rule with
 * a colocated spec, `createOnce` for the fast path, and message ids rather than
 * inline strings so the specs assert on identity instead of prose.
 */
export default definePlugin({
  meta: {
    name: "rcd",
  },
  rules: {
    "comment-cites-what-exists": commentCitesWhatExists,
    "complete-enumeration-restatement": completeEnumerationRestatement,
    "no-uncaught-void-chain": noUncaughtVoidChain,
    "no-unsynchronised-reassert": noUnsynchronisedReassert,
    "prefer-is-helpers": preferIsHelpers,
    "prefer-plural": preferPlural,
    "use-custom-manager-label": useCustomManagerLabel,
    "use-error-message": useErrorMessage,
    "use-goto-app-helper": useGotoAppHelper,
    "use-json-helpers": useJsonHelpers,
    "use-json-snippet": useJsonSnippet,
    "use-lookup-accessors": useLookupAccessors,
    "use-rule-ref": useRuleRef,
    "use-synced-reset": useSyncedReset,
    "use-transient-value": useTransientValue,
    "use-truncate": useTruncate,
  },
});
