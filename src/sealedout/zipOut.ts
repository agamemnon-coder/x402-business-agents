// The opened files as one ordinary zip, for a person to save (./openerApp.ts), written in the browser: the bytes
// src/lib/zip.ts zipStore writes for the same files (test/sealed-out.test.ts compares them), without Node.js.
import { concat, SealedOutError, utf8, type Bytes } from "./bytes.js";
import { safePath, type PackFile } from "./pack.js";

const TABLE = Uint32Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
function crc32(b: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < b.byteLength; i++) c = TABLE[(c ^ b[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function zipOut(files: readonly PackFile[], at: string): Bytes {
  const d = new Date(at);
  const time = (d.getUTCHours() << 11) | (d.getUTCMinutes() << 5) | Math.floor(d.getUTCSeconds() / 2);
  const date = ((d.getUTCFullYear() - 1980) << 9) | ((d.getUTCMonth() + 1) << 5) | d.getUTCDate();
  // A zip without its 64-bit extension holds 65,535 files and 4 GB: past that it would be written wrong, so it is not.
  if (files.length > 0xfffe || files.reduce((n, f) => n + f.content.byteLength + 400, 0) > 0xfffffff0) throw new SealedOutError("too_large", "too much for one zip: save the files one by one");
  const locals: Uint8Array[] = [], centrals: Uint8Array[] = [];
  let offset = 0;
  for (const f of files) {
    if (!safePath(f.path)) throw new SealedOutError("bad_pack", "a file has a name that is not safe to save");
    const name = utf8(f.path), n = f.content.byteLength, crc = crc32(f.content);
    const l = new DataView(new ArrayBuffer(30)), c = new DataView(new ArrayBuffer(46));
    l.setUint32(0, 0x04034b50, true); l.setUint16(4, 20, true); l.setUint16(6, 0x0800, true); l.setUint16(10, time, true); l.setUint16(12, date, true);
    l.setUint32(14, crc, true); l.setUint32(18, n, true); l.setUint32(22, n, true); l.setUint16(26, name.byteLength, true);
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(12, time, true); c.setUint16(14, date, true);
    c.setUint32(16, crc, true); c.setUint32(20, n, true); c.setUint32(24, n, true); c.setUint16(28, name.byteLength, true); c.setUint32(42, offset, true);
    locals.push(new Uint8Array(l.buffer), name, f.content);
    centrals.push(new Uint8Array(c.buffer), name);
    offset += 30 + name.byteLength + n;
  }
  const dir = concat(...centrals), end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, dir.byteLength, true); end.setUint32(16, offset, true);
  return concat(...locals, dir, new Uint8Array(end.buffer));
}
