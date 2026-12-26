import { CHECK, COPY } from "@/data/octicons";
import { useTransientFlag } from "@/hooks/use-transient-flag";

/**
 * Roadmap 036 — THE copy affordance. Before it, four unrelated implementations
 * (CopyMarkdownButton, MigrationSteps' inline handler, two plain toolbar
 * buttons) each hand-rolled their own "Copied!" timeout at three different
 * sizes. One component, one size (roadmap 039: the shared button base, with
 * `.copy-btn` in index.css left holding only the accent look), one copied
 * state: clipboard icon + label, flipping to a check + "Copied" for 1.5 s.
 */

/**
 * Exactly one of the two is given. `getText` covers the common case — the
 * payload is built LAZILY on click, so a long results list never serializes
 * every block up front (the rule roadmap 018 established). `onCopy` covers the
 * copies the caller performs itself, i.e. the share link, which also mirrors
 * the URL into the address bar (use-share-link.ts).
 */
type CopySource =
  | { getText: () => string; onCopy?: never }
  | { onCopy: () => void | Promise<void>; getText?: never };

type Props = CopySource & {
  label: string;
  title?: string;
  className?: string;
  /**
   * Set on buttons rendered inside a `<summary>`: without swallowing the click
   * there, copying would also toggle the surrounding `<details>` open/closed.
   */
  inSummary?: boolean;
  /** Roadmap 077: icon-only in tight chrome (the toolbar's file-name copy).
   *  The label becomes the accessible name; the icon still flips to the
   *  check, which is the whole feedback there is. */
  iconOnly?: boolean;
};

export function CopyButton({
  getText,
  onCopy,
  label,
  title,
  className,
  inSummary,
  iconOnly,
}: Props) {
  const [copied, flashCopied] = useTransientFlag(1500);

  async function copy() {
    try {
      if (getText) {
        await navigator.clipboard.writeText(getText());
      } else {
        await onCopy?.();
      }
      flashCopied();
    } catch {
      // Clipboard can be unavailable (insecure context) — fail quietly.
    }
  }

  // An icon-only button has no visible text, so pointer users get the
  // accessible name as the hover tooltip too (the design's `title`).
  const hoverTitle = title ?? (iconOnly ? label : undefined);

  return (
    <button
      type="button"
      className={`btn-secondary copy-btn${copied ? " copied" : ""}${iconOnly ? " icon-only" : ""}${className ? ` ${className}` : ""}`}
      title={hoverTitle}
      aria-label={iconOnly ? label : undefined}
      onClick={(e) => {
        if (inSummary) {
          e.preventDefault();
          e.stopPropagation();
        }
        void copy();
      }}
    >
      <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
        <path d={copied ? CHECK : COPY} />
      </svg>
      {iconOnly ? null : <span>{copied ? "Copied" : label}</span>}
    </button>
  );
}
