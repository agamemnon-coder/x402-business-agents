// Bytes, base64url and SHA-256 with the platform only (WebCrypto, atob/btoa, TextEncoder): the same code in Node 22+,
// Deno, Bun, Cloudflare Workers and browsers. Nothing here needs node:crypto or Buffer.

import { PqWebAuthnError } from "./errors.js";

/** WebAuthn sends binary as base64url strings (JSON) or as bytes; either is accepted where bytes are read. */
export type BytesLike = Uint8Array | ArrayBuffer | string;

const B64URL = /^[A-Za-z0-9_-]*$/;

export function fromBase64url(s: string): Uint8Array {
  if (!B64URL.test(s) || s.length % 4 === 1) throw new PqWebAuthnError("bad-input", "not base64url");
  const pad = s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4);
  const bin = atob(pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function toBase64url(b: Uint8Array): string {
  let bin = "";
  for (let i = 0; i < b.length; i += 0x8000) bin += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Bytes from bytes, an ArrayBuffer or a base64url string. */
export function bytes(v: BytesLike, what: string): Uint8Array {
  if (v instanceof Uint8Array) return v;
  if (v instanceof ArrayBuffer) return new Uint8Array(v);
  if (typeof v === "string") {
    try {
      return fromBase64url(v);
    } catch {
      throw new PqWebAuthnError("bad-input", `${what} is not base64url`);
    }
  }
  throw new PqWebAuthnError("bad-input", `${what} is not bytes or a base64url string`);
}

export function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i]! ^ b[i]!;
  return d === 0;
}

export const hex = (b: Uint8Array): string => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");

/** A copy in its own ArrayBuffer, as WebCrypto's BufferSource types want. */
const own = (b: Uint8Array): Uint8Array<ArrayBuffer> => new Uint8Array(b);

export async function sha256(data: Uint8Array | string): Promise<Uint8Array> {
  const input = typeof data === "string" ? new TextEncoder().encode(data) : data;
  return new Uint8Array(await crypto.subtle.digest("SHA-256", own(input)));
}

export { own };
