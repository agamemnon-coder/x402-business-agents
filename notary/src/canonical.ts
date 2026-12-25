// The approval notary's own canonical JSON and hash, written independently of Purser's (src/lib/terms.ts): the notary
// recomputes terms_sha256 from the terms it is sent and never takes the hash on trust. RFC 8785 (JCS) for JSON with no
// numbers: Purser's terms carry money as decimal strings and refuse JSON numbers outright, so the notary refuses them
// too and never has to canonicalise one. Keys sort by UTF-16 code units (JCS 3.2.3, what Array.prototype.sort does);
// strings serialise as ECMAScript's JSON.stringify serialises them (JCS 3.2.2.2).

import { createHash } from "node:crypto";

/** A JSON value without numbers, as the terms and the enrolment documents are. */
export type Plain = string | boolean | null | Plain[] | { [k: string]: Plain };

/** The canonical form of `v`; throws on a number or anything that is not JSON. */
export function canonical(v: unknown, path = "$"): string {
  if (v === null) return "null";
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "string") return JSON.stringify(v);
  if (typeof v === "number") throw new Error(`no JSON numbers here (at ${path}); money and counts are decimal strings`);
  if (Array.isArray(v)) return `[${v.map((x, i) => canonical(x, `${path}[${i}]`)).join(",")}]`;
  if (typeof v === "object" && Object.getPrototypeOf(v) === Object.prototype) {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canonical(o[k], `${path}.${k}`)}`).join(",")}}`;
  }
  throw new Error(`not JSON (at ${path})`);
}

/** SHA-256 of a UTF-8 string, lowercase hex. */
export const sha256Hex = (text: string | Uint8Array): string => createHash("sha256").update(text).digest("hex");

/**
 * The object `text` holds, only when `text` is already exactly its canonical form (no other spacing, order, escape or
 * duplicate key): what was signed is these bytes and no others. Throws otherwise.
 */
export function parseCanonical(text: string, what: string): Record<string, Plain> {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    throw new Error(`${what} is not JSON`);
  }
  if (v === null || typeof v !== "object" || Array.isArray(v)) throw new Error(`${what} is not a JSON object`);
  let form: string;
  // Nested past the stack: refused in these words, not the engine's.
  try { form = canonical(v); } catch (e) { throw e instanceof RangeError ? new Error(`${what} is nested too deeply`) : e; }
  if (form !== text) throw new Error(`${what} is not in canonical form (RFC 8785): the notary signs exact bytes only`);
  return v as Record<string, Plain>;
}

export const HEX64 = /^[0-9a-f]{64}$/;
export const ISO_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/;
export const B64URL = /^[A-Za-z0-9_-]+$/;
/** A request id as Purser derives it (a UUID) or any short token without separators the co-signature relies on. */
export const REQUEST_ID = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
/** Money as the terms carry it: a decimal string with exactly two decimals. */
export const MONEY = /^(0|[1-9]\d{0,14})\.\d{2}$/;

/** Integer cents of a two-decimal money string (exact: no floating point). */
export function cents(amount: string): bigint {
  if (!MONEY.test(amount)) throw new Error(`not a two-decimal amount: ${amount.slice(0, 40)}`);
  const [whole, frac] = amount.split(".") as [string, string];
  return BigInt(whole) * 100n + BigInt(frac);
}
