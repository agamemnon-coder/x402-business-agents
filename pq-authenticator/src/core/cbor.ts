// The few CBOR items an authenticator writes (RFC 8949): unsigned and negative integers, byte and text strings, maps.
// Maps are written in the order given; every caller gives CTAP2's canonical order (shorter encoded keys first, then
// bytewise), so the bytes are the ones a CTAP2 authenticator would send.

import { concat, utf8 } from "./bytes.js";

export type Cbor = number | string | Uint8Array | Map<number | string, Cbor>;

function head(major: number, n: number): Uint8Array {
  if (!Number.isSafeInteger(n) || n < 0) throw new Error("CBOR: a length or integer out of range");
  if (n < 24) return Uint8Array.of((major << 5) | n);
  if (n < 0x100) return Uint8Array.of((major << 5) | 24, n);
  if (n < 0x10000) return Uint8Array.of((major << 5) | 25, n >> 8, n & 255);
  if (n < 0x100000000) return Uint8Array.of((major << 5) | 26, (n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255);
  throw new Error("CBOR: too large");
}

export function cbor(v: Cbor): Uint8Array {
  if (typeof v === "number") {
    if (!Number.isInteger(v)) throw new Error("CBOR: integers only");
    return v >= 0 ? head(0, v) : head(1, -1 - v);
  }
  if (typeof v === "string") { const b = utf8(v); return concat(head(3, b.length), b); }
  if (v instanceof Uint8Array) return concat(head(2, v.length), v);
  const parts: Uint8Array[] = [head(5, v.size)];
  for (const [k, x] of v) parts.push(cbor(k), cbor(x));
  return concat(...parts);
}
