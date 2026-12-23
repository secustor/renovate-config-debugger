import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";

export interface Entry {
  path: string;
  text: string;
  /** `0` is a file, `2` a symbolic link, `x` a pax header. */
  type?: string;
}

function block({ path, text, type = "0" }: Entry): Buffer {
  const header = Buffer.alloc(512);
  header.write(path, 0, 100);
  header.write(Buffer.byteLength(text).toString(8).padStart(11, "0"), 124);
  header.write(type, 156);
  const body = Buffer.from(text);
  return Buffer.concat([header, body, Buffer.alloc((512 - (body.length % 512)) % 512)]);
}

/** A package tarball and its integrity, without the parts `readTarball` ignores. */
export function tarball(entries: Entry[]): { data: Buffer<ArrayBuffer>; integrity: string } {
  const data = Buffer.from(gzipSync(Buffer.concat([...entries.map(block), Buffer.alloc(1024)])));
  return { data, integrity: `sha512-${createHash("sha512").update(data).digest("base64")}` };
}
