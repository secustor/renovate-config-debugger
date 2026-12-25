import { gunzipSync } from "node:zlib";

const BLOCK = 512;
/** Renovate unpacks to about 16 MB. */
const MAX_UNPACKED_BYTES = 200 * 1024 * 1024;

function field(block: Buffer, start: number, length: number): string {
  const raw = block.toString("utf8", start, start + length);
  const end = raw.indexOf("\0");
  return end === -1 ? raw : raw.slice(0, end);
}

/** The `path` of a pax header, whose records read `<length> <key>=<value>\n`. */
function paxPath(records: string): string | undefined {
  return /(?:^|\n)\d+ path=([^\n]*)\n/.exec(records)?.[1];
}

/**
 * The files of a package tarball that `keep` accepts, by path below `package/`. They stay in
 * memory: nothing is unpacked, so no entry can write or link outside a folder.
 */
export function readTarball(
  tarball: Uint8Array,
  keep: (path: string) => boolean,
): Map<string, string> {
  const data = gunzipSync(tarball, { maxOutputLength: MAX_UNPACKED_BYTES });
  const files = new Map<string, string>();
  let longPath: string | undefined;
  let offset = 0;
  while (offset + BLOCK <= data.length && data[offset] !== 0) {
    const header = data.subarray(offset, offset + BLOCK);
    const size = Number.parseInt(field(header, 124, 12).trim() || "0", 8);
    const type = field(header, 156, 1) || "0";
    const start = offset + BLOCK;
    if (!Number.isSafeInteger(size) || size < 0 || start + size > data.length) {
      throw new Error("the archive is damaged");
    }
    if (type === "x") {
      longPath = paxPath(data.toString("utf8", start, start + size));
    } else {
      const prefix = field(header, 345, 155);
      const name = field(header, 0, 100);
      const path = (longPath ?? (prefix ? `${prefix}/${name}` : name)).replace(/^[^/]*\//, "");
      longPath = undefined;
      if (type === "0" && keep(path)) {
        files.set(path, data.toString("utf8", start, start + size));
      }
    }
    offset = start + Math.ceil(size / BLOCK) * BLOCK;
  }
  return files;
}
