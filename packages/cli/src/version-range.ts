/** No imports, so the generator script can load it in plain Node. */

const VERSION = /^v?(\d+)\.(\d+)\.(\d+)(?=$|[-+])/;

/** `44.186.3` from `44.186.3`, `v44.186.3` or a docker tag such as `44.186.3-full`. */
export function plainVersion(text: string): string | undefined {
  const match = VERSION.exec(text.trim());
  return match ? match.slice(1, 4).map(Number).join(".") : undefined;
}

export function compareVersions(a: string, b: string): number {
  const right = b.split(".").map(Number);
  for (const [index, part] of a.split(".").map(Number).entries()) {
    const difference = part - (right[index] ?? 0);
    if (difference !== 0) {
      return difference;
    }
  }
  return 0;
}

/** Reads only what the generator writes: `>=1.2.3` and `<1.2.3`, joined by a space or ` || `. */
export function inRange(version: string, range: string): boolean {
  return range.split(" || ").some((part) =>
    part.split(" ").every((bound) => {
      const lower = bound.startsWith(">=");
      const difference = compareVersions(version, bound.slice(lower ? 2 : 1));
      return lower ? difference >= 0 : difference < 0;
    }),
  );
}
