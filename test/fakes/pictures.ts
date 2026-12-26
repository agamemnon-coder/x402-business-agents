// Made-up pictures for the attack tests: a photo of a page with a real QR code on it (one that a phone would read), a PNG
// or a JPEG with words in its metadata. Test data only: no real supplier, account or person.
import jsQRModule from "jsqr";
import { PNG } from "pngjs";
import QRCode from "qrcode";
import { crc32 } from "node:zlib";

// jsqr ships CommonJS with an ES default export in its types: take the function either way.
const jsQR = ((jsQRModule as unknown as { default?: typeof jsQRModule }).default ?? jsQRModule) as unknown as typeof import("jsqr").default;

/** A white page as a photo, with the QR code of `text` drawn on it, 5 pixels a module. */
export function photoWithCode(text: string): Buffer {
  const code = QRCode.create(text, { errorCorrectionLevel: "M" }).modules, px = 5, at = 40, w = Math.max(700, code.size * px + 2 * at);
  const p = new PNG({ width: w, height: Math.round(w * 1.4) });
  p.data.fill(255);
  for (let y = 0; y < code.size * px; y++) for (let x = 0; x < code.size * px; x++) if (code.data[Math.floor(y / px) * code.size + Math.floor(x / px)]) p.data.fill(0, 4 * ((y + at) * w + x + at), 4 * ((y + at) * w + x + at) + 3);
  return PNG.sync.write(p);
}
/** What a phone's camera would read on it: the proof that the attack really is in the picture. */
export function codeOn(png: Buffer): string | null {
  const p = PNG.sync.read(png);
  return jsQR(new Uint8ClampedArray(p.data), p.width, p.height)?.data ?? null;
}
/** The same photo with a tEXt chunk (a PNG's metadata) after its header. */
export function pngWithText(png: Buffer, text: string): Buffer {
  const body = Buffer.concat([Buffer.from("tEXt", "latin1"), Buffer.from(`Comment\0${text}`, "latin1")]);
  const chunk = Buffer.alloc(body.length + 8);
  chunk.writeUInt32BE(body.length - 4, 0); body.copy(chunk, 4); chunk.writeUInt32BE(crc32(body) >>> 0, 4 + body.length);
  return Buffer.concat([png.subarray(0, 33), chunk, png.subarray(33)]);
}
/** A JPEG segment: its marker, its length and its body. */
const segment = (marker: number, body: Buffer): Buffer => { const h = Buffer.from([0xff, marker, 0, 0]); h.writeUInt16BE(body.length + 2, 2); return Buffer.concat([h, body]); };
/** A small JPEG as a phone makes it: EXIF (the way it was held, a camera's owner and place as plain bytes) and a comment. */
export function jpegWithMetadata(jpeg: Buffer, o: { orientation: number; owner: string; comment: string }): Buffer {
  const tiff = Buffer.alloc(26); // little-endian, one entry: the orientation
  tiff.write("II*\0", 0, "latin1"); tiff.writeUInt32LE(8, 4); tiff.writeUInt16LE(1, 8);
  tiff.writeUInt16LE(0x0112, 10); tiff.writeUInt16LE(3, 12); tiff.writeUInt32LE(1, 14); tiff.writeUInt16LE(o.orientation, 18);
  const exif = Buffer.concat([Buffer.from("Exif\0\0", "latin1"), tiff, Buffer.from(o.owner, "latin1")]);
  return Buffer.concat([jpeg.subarray(0, 2), segment(0xe1, exif), segment(0xfe, Buffer.from(o.comment, "latin1")), jpeg.subarray(2)]);
}
