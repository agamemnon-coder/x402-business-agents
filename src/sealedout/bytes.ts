// Small byte helpers of the sealed export (./seal.ts): WebCrypto only, no Node.js, because the same code runs in the
// console's page, in the offline opener (./openerApp.ts) and in the tests.

export type Bytes = Uint8Array<ArrayBuffer>;

/** A refusal: nothing was sealed, or nothing was opened. `code` is stable; the text is for a person. */
export type SealedOutCode =
  | "not_sealed_export" | "malformed" | "cut_or_longer" | "wrong_secret" | "changed" | "weak_passphrase" | "bad_key" | "wrong_recipient"
  | "wrong_sender" | "bad_statement" | "prf_alone" | "not_this_kind" | "too_large" | "bad_pack";
export class SealedOutError extends Error {
  constructor(readonly code: SealedOutCode, message: string) { super(message); this.name = "SealedOutError"; }
}

export const utf8 = (s: string): Bytes => new TextEncoder().encode(s) as Bytes;

export function concat(...parts: Uint8Array[]): Bytes {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.byteLength, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.byteLength; }
  return out;
}

export function u32(n: number): Bytes {
  const out = new Uint8Array(4);
  new DataView(out.buffer).setUint32(0, n);
  return out;
}
export const readU32 = (b: Uint8Array, at: number): number => new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(at);

export function b64u(b: Uint8Array): string {
  let s = "";
  for (let i = 0; i < b.byteLength; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
/** Exactly the spelling b64u writes, of exactly `length` bytes; null otherwise (two spellings of one value are one too many). */
export function fromB64u(s: string, length: number): Bytes | null {
  if (s.length !== Math.ceil((length * 4) / 3) || !/^[A-Za-z0-9_-]*$/.test(s)) return null;
  const bin = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  const out = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return b64u(out) === s ? out : null;
}

export const hex = (b: Uint8Array): string => [...b].map((x) => x.toString(16).padStart(2, "0")).join("");
export const sha256 = async (b: Uint8Array): Promise<Bytes> => new Uint8Array(await crypto.subtle.digest("SHA-256", b as Bytes));
export const sha256Hex = async (b: Uint8Array): Promise<string> => hex(await sha256(b));

/** Equal, compared without an early exit. */
export function same(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  let d = 0;
  for (let i = 0; i < a.byteLength; i++) d |= a[i]! ^ b[i]!;
  return d === 0;
}

/** JSON of an untrusted text, or undefined. */
export function json(b: Uint8Array): unknown {
  try { return JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(b)); } catch { return undefined; }
}

/** The first 128 bits of a 64-hex fingerprint in eight groups of four, as it is read out on the phone. */
export const spoken = (fingerprint: string): string => fingerprint.slice(0, 32).toUpperCase().match(/.{4}/g)!.join(" ");
/** What a person typed after hearing it (spaces, dashes and case do not matter), or null when it is not 32 hex digits. */
export function heard(typed: string): string | null {
  const s = typed.replace(/[\s-]/g, "").toLowerCase();
  return /^[0-9a-f]{32}$/.test(s) ? s : null;
}
