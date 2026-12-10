// The one canonical JSON encoder for what Purser hashes or signs on the server side: RFC 8785 (JCS). Keys sort by UTF-16
// code units (JCS 3.2.3, what Array.prototype.sort compares), strings and numbers serialise as ECMAScript's
// JSON.stringify does (JCS 3.2.2.2, 3.2.2.3), no whitespace. formal/dafny/Jcs.dfy proves the encoder's properties
// (one text per value, keys in order) for the model this follows.
//
// A profile narrows what may be encoded, so the bytes signed are never ambiguous for the document at hand:
//   "json"        every finite number, as RFC 8785 writes it;
//   "integers"    safe integers only (the key log, the code-transparency manifest): no float can drift a hash;
//   "no-numbers"  no number at all (the approval terms, bank-key documents, receipts): money is a decimal string.
// An object member whose value is undefined is left out, as JSON.stringify leaves it out; anything else that is not
// JSON (undefined elsewhere, a function, a bigint, a Date, a Map, a typed array, NaN or an infinity) is refused.
//
// Separately built copies that cannot import this module (the phone's approval page src/approve/client.ts, the receipt
// page's inline scripts in src/try/, the Worker's worker/src/trySign.ts) and the approval notary's own, written
// independently on purpose (notary/src/canonical.ts), are held to this one by test/canonical-json.test.ts.

export type CanonicalProfile = "json" | "integers" | "no-numbers";

const isPlainObject = (v: object): boolean => {
  const proto = Object.getPrototypeOf(v) as unknown;
  return proto === Object.prototype || proto === null;
};

function encode(v: unknown, profile: CanonicalProfile, path: string): string {
  if (v === null) return "null";
  if (typeof v === "boolean") return v ? "true" : "false";
  if (typeof v === "string") return JSON.stringify(v);
  if (typeof v === "number") {
    if (profile === "no-numbers") throw new Error(`canonical JSON here holds no numbers (at ${path}); use a decimal string`);
    if (!Number.isFinite(v)) throw new Error(`canonical JSON cannot hold a non-finite number (at ${path})`);
    if (profile === "integers" && !Number.isSafeInteger(v)) throw new Error(`canonical JSON here holds safe integers only, not ${v} (at ${path})`);
    return JSON.stringify(v);
  }
  if (Array.isArray(v)) return `[${v.map((x, i) => encode(x, profile, `${path}[${i}]`)).join(",")}]`;
  if (typeof v === "object" && isPlainObject(v)) {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${encode(o[k], profile, `${path}.${k}`)}`).join(",")}}`;
  }
  throw new Error(`canonical JSON cannot hold ${v === undefined ? "undefined" : typeof v === "object" ? "a non-plain object" : `a ${typeof v}`} (at ${path})`);
}

/** RFC 8785 canonical JSON of `v` under `profile` (see the header); throws on anything the profile does not hold. */
export function canonicalJson(v: unknown, profile: CanonicalProfile = "json"): string {
  return encode(v, profile, "$");
}
