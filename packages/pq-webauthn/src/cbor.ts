// A small CBOR decoder (RFC 8949) for what WebAuthn carries: COSE keys and attestation objects. Definite lengths only
// (CTAP2's canonical form), integers within JavaScript's safe range, maps keyed by integers or text, no duplicate
// keys, a bounded depth, and tags read through to their content. Floats, indefinite lengths and anything longer than
// the input are refused rather than guessed. Decoding never evaluates anything: the result is plain data.

import { PqWebAuthnError } from "./errors.js";

export type CborValue = number | bigint | string | boolean | null | undefined | Uint8Array | CborValue[] | Map<number | string, CborValue>;

const MAX_DEPTH = 16;

class Reader {
  pos = 0;
  constructor(readonly b: Uint8Array) {}
  need(n: number): void {
    if (n < 0 || this.pos + n > this.b.length) throw new PqWebAuthnError("bad-cbor", "CBOR runs past the end of its input");
  }
  u8(): number {
    this.need(1);
    return this.b[this.pos++]!;
  }
  take(n: number): Uint8Array {
    this.need(n);
    const out = this.b.subarray(this.pos, this.pos + n);
    this.pos += n;
    return out;
  }
  /** The argument of a head: the length or the value. */
  arg(info: number): number {
    if (info < 24) return info;
    if (info === 24) return this.u8();
    if (info === 25) { const v = this.take(2); return (v[0]! << 8) | v[1]!; }
    if (info === 26) { const v = this.take(4); return ((v[0]! << 24) >>> 0) + (v[1]! << 16) + (v[2]! << 8) + v[3]!; }
    if (info === 27) {
      const v = this.take(8);
      let n = 0n;
      for (const x of v) n = (n << 8n) | BigInt(x);
      if (n > BigInt(Number.MAX_SAFE_INTEGER)) throw new PqWebAuthnError("bad-cbor", "a CBOR integer or length is larger than this decoder reads");
      return Number(n);
    }
    throw new PqWebAuthnError("bad-cbor", info === 31 ? "indefinite-length CBOR is not accepted" : `reserved CBOR additional information ${info}`);
  }
}

function item(r: Reader, depth: number): CborValue {
  if (depth > MAX_DEPTH) throw new PqWebAuthnError("bad-cbor", "CBOR nested too deeply");
  const head = r.u8();
  const major = head >> 5, info = head & 0x1f;
  switch (major) {
    case 0: return r.arg(info);
    case 1: return -1 - r.arg(info);
    case 2: return new Uint8Array(r.take(r.arg(info)));
    case 3: {
      const raw = r.take(r.arg(info));
      try {
        return new TextDecoder("utf-8", { fatal: true }).decode(raw);
      } catch {
        throw new PqWebAuthnError("bad-cbor", "a CBOR text string is not UTF-8");
      }
    }
    case 4: {
      const n = r.arg(info);
      r.need(n); // each item is at least one byte
      const out: CborValue[] = [];
      for (let i = 0; i < n; i++) out.push(item(r, depth + 1));
      return out;
    }
    case 5: {
      const n = r.arg(info);
      r.need(n * 2);
      const out = new Map<number | string, CborValue>();
      for (let i = 0; i < n; i++) {
        const k = item(r, depth + 1);
        if (typeof k !== "number" && typeof k !== "string") throw new PqWebAuthnError("bad-cbor", "a CBOR map key is not an integer or text");
        if (out.has(k)) throw new PqWebAuthnError("bad-cbor", `a CBOR map has the key ${String(k)} twice`);
        out.set(k, item(r, depth + 1));
      }
      return out;
    }
    case 6: r.arg(info); return item(r, depth + 1); // a tag: its content
    default: // 7: simple values
      if (info === 20) return false;
      if (info === 21) return true;
      if (info === 22) return null;
      if (info === 23) return undefined;
      throw new PqWebAuthnError("bad-cbor", "CBOR floats and other simple values are not accepted here");
  }
}

/** The first CBOR item in `b`, and where it ends (authenticatorData has more after the credential key). */
export function decodeFirst(b: Uint8Array): { value: CborValue; end: number } {
  const r = new Reader(b);
  const value = item(r, 0);
  return { value, end: r.pos };
}

/** Exactly one CBOR item: trailing bytes are refused. */
export function decodeOne(b: Uint8Array): CborValue {
  const { value, end } = decodeFirst(b);
  if (end !== b.length) throw new PqWebAuthnError("bad-cbor", `${b.length - end} byte(s) after the CBOR item`);
  return value;
}
