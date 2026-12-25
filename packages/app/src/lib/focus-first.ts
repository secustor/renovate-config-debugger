/** Focuses the first of `candidates` that takes the focus — an element hidden by
 *  CSS does not, which is how a caller finds the one its layout shows. */
export function focusFirst(candidates: Iterable<HTMLElement | null>): void {
  for (const candidate of candidates) {
    candidate?.focus();
    if (candidate !== null && document.activeElement === candidate) {
      return;
    }
  }
}
