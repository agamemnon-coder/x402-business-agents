// "Verify it yourself" (15 Nov): the proof bundle of one /try payment, and the checks anyone can run on it without
// trusting our server. One JSON file holds the canonical signed terms and their SHA-256, the WebAuthn assertion
// (authenticatorData, clientDataJSON, signature), the passkey's public key (COSE) and the rpId, the engine's decision,
// the ledger entries the payment touched with the chain head, and, for a refusal, the terms that were asked and their
// hash. Nothing secret: a public key, a signature, a test company's terms (test money only), no name or e-mail.
//
// The checks are one piece of plain JavaScript (PROOF_VERIFY_JS) that uses only WebCrypto, TextEncoder and atob/btoa,
// which a browser and Node 22 both have. The /verify page places that text in its script; `npm run verify-bundle`
// runs the very same text in Node (verifyProofBundle below). So the page and the command line are one code path.
// One primitive differs (4 Dec): a post-quantum passkey's ML-DSA signature (COSE AKP, RFC 9964) is checked with
// WebCrypto ML-DSA where the browser has it, and in Node with @noble/post-quantum, handed to the same text as
// pvMlDsaVerify (src/proof/bundleNode.ts, from src/passkey/mlDsa.ts). Where neither is there, the signature check fails and says why: never passes.
//
// Purser's signature (4 Dec; docs/security/post-quantum.md): a bundle made since carries purser_signature, the engine's
// countersignature over the whole file (src/proof/bundleSignature.ts signs it), with Ed25519 and ML-DSA-65 (FIPS 204)
// under the company's audit checkpoint keys, both of which must verify. The plain JavaScript checks Ed25519 with WebCrypto;
// ML-DSA-65 is not in WebCrypto, so it is checked only where the caller hands in a verifier (npm run verify-bundle does,
// with the pinned library; since 21 Dec 2026 /verify too, with the site's ML-DSA worker). Without one, the ML-DSA-65 half is said NOT checked: never a pass. A bundle without the
// field is labelled "no Purser signature (before hybrid bundles)" and checked as before. The keys travel in the file, so
// without the company's keys pinned (o.trusted) both halves say only that somebody signed it: that check is then said NOT
// checked, "whose keys these are" (24 Dec), and never "Purser's signature verifies".

// The per-payment STARK (4 Dec; docs/security/stark-proofs.md): a bundle may carry `stark`, a proof that the payment met
// its tenant's committed policy, with the terms commitment's salt. It is checked by the pinned WebAssembly verifier the
// caller hands in (o.starkVerify: npm run verify-bundle does, src/proof/starkNode.ts); without one it is said NOT
// checked, never a pass, and a proof that does not hold, or is about other terms, fails the bundle.

import type { StarkProofFile } from "./stark.js";
import type { AiProvenanceBundle } from "../provenance/aiRecords.js";

/** The bundle's format name. */
export const PROOF_FORMAT = "purser.proof-bundle/v1";

/**
 * The two committed samples (docs/proof/, from the deployed /try), served byte for byte as downloads under
 * PROOF_SAMPLE_DIR on the site, so a visitor without a file of their own has one to drop on /verify.
 */
export const PROOF_SAMPLES = { paid: "try-paid.json", refused: "try-refused.json" } as const;
export const PROOF_SAMPLE_DIR = "/verify/samples/";
export const proofSamplePath = (which: keyof typeof PROOF_SAMPLES): string => `${PROOF_SAMPLE_DIR}${PROOF_SAMPLES[which]}`;

/** What a valid bundle proves, and what it does not, word for word on /verify and in the command line. */
export const PROOF_MEANS = [
  "Proves: the holder of this public key signed exactly these terms, with user verification, for this site (its rpId).",
  "A refusal: the terms that were asked hash differently, so this signature cannot cover them.",
  "Does not prove: who holds the key, or that it was Face ID (no attestation is checked). A test company: test money only.",
  "The decision and the ledger entries are the engine's record beside the signature: checked against the signed terms and their own hashes, not signed.",
] as const;
/**
 * What Purser's signature adds, for a bundle that carries one (4 Dec): word for word on /verify and in the command line.
 * It says who made the file only to a reader who pins the company's keys, and never that the engine decided well.
 */
export const PROOF_SIGNED_MEANS = "Purser's signature (Ed25519 and ML-DSA, over the whole file) counts only when its keys are pinned, the company's audit checkpoint keys: then the decision and the ledger entries are as Purser's engine made them, not changed since. It then proves who made the file, not that the decision was right. Without pinned keys, by whom is not known: anyone can sign a file with keys of their own.";
/** The line of PROOF_MEANS that only a refusal's bundle (one with asked terms) bears out. */
export const PROOF_REFUSAL_MEANS = PROOF_MEANS[1];
/** What a valid bundle proves, for this bundle: the refusal line only when it carries the asked terms. */
export function proofMeans(bundle: unknown): string[] {
  const refusal = typeof bundle === "object" && bundle !== null && (bundle as { asked?: unknown }).asked !== undefined;
  const signed = typeof bundle === "object" && bundle !== null && (bundle as { purser_signature?: unknown }).purser_signature !== undefined;
  return [...PROOF_MEANS.filter((l) => refusal || l !== PROOF_REFUSAL_MEANS), ...(signed ? [PROOF_SIGNED_MEANS] : [])];
}

/** The context of Purser's countersignature on a bundle: its FIPS 204 context and the prefix of what Ed25519 signs. */
export const PROOF_SIGNATURE_V = "purser.proof-bundle/v2";
/** Bundles made from this moment on are signed by the engine when its checkpoint key is on (made_at; the label only). */
export const PROOF_SIGNED_SINCE = "2026-12-04T00:00:00.000Z";
/** The labels of a bundle without Purser's signature, word for word. */
export const PROOF_UNSIGNED = {
  before: "no Purser signature (before hybrid bundles)",
  after: "no Purser signature: the engine that made this file signed none (its checkpoint key was off), or the signature was taken off; it proves only what the passkey signed",
} as const;

/**
 * Purser's countersignature (4 Dec): the engine's Ed25519 and ML-DSA-65 (or, a chain made since 4 Dec, ML-DSA-87) signatures over
 * PROOF_SIGNATURE_V + "\n" + SHA-256 (hex) of the bundle's canonical JSON (RFC 8785), this field included without sig and
 * pq_sig. The keys are the company's audit checkpoint keys (GET /v1/audit/checkpoint-keys).
 */
export interface ProofSignature {
  v: typeof PROOF_SIGNATURE_V;
  sig_scheme: "ed25519+ml-dsa-65" | "ed25519+ml-dsa-87";
  key_id: string; public_key: string;
  pq_key_id: string; pq_public_key: string;
  sig: string; pq_sig: string;
}

/** One WebAuthn assertion, base64url, as a browser hands it over. */
export interface ProofAssertion { credential_id: string; authenticatorData: string; clientDataJSON: string; signature: string }

/** A ledger entry as the engine hashes it (src/ledger/core.ts): its hash covers the one before. */
export interface ProofLedgerEntry {
  entry_id: number; posting_date: string; doc_date: string; description: string; source_key: string | null; doc_ref: string | null;
  doc_sha256: string | null; created_by: string; reverses: number | null; created_at: string; prev_hash: string; entry_hash: string;
  approval_sha256?: string; rail_ref?: string;
  lines: { line_no: number; account: string; debit_cents: number; credit_cents: number; currency: string; cost_centre: string | null; vat_code: string | null; vat_cents: number | null; party: string | null; due_date: string | null; doc_ref: string | null; memo: string | null }[];
}

export interface ProofBundle {
  format: typeof PROOF_FORMAT;
  note: string;
  made_at: string;
  proposal_id: string;
  /**
   * How the challenge follows from the terms hash (30 Nov): "v1" is SHA-256("purser/approve/v1" ‖ hash), every bundle
   * made since; absent is v0, the raw hash, accepted only in a bundle made before CHALLENGE_V1_SINCE.
   */
  challenge_scheme?: "v1";
  /** The terms the passkey signed, their canonical JSON (RFC 8785) and its SHA-256: the signature's challenge is derived from it. */
  terms: Record<string, unknown>;
  canonical: string;
  terms_sha256: string;
  rp_id: string;
  origin: string;
  assertion: ProofAssertion;
  /**
   * The passkey's public key as stored at enrolment: COSE, base64url. alg -7 is ES256 (P-256), -257 is RS256; -48, -49
   * and -50 are ML-DSA-44, -65 and -87 (a post-quantum passkey, COSE key type AKP, RFC 9964).
   */
  public_key: { format: "cose"; cose: string; alg: number | null };
  /**
   * Since 21 Dec 2026, an approval with two signatures (docs/security/post-quantum.md): the assertion of the post-quantum
   * key bound to this passkey (ML-DSA-87 or -65, a WebAuthn assertion), over the same terms, and that key. Its signature
   * is checked like the passkey's own. That the key is bound to this passkey is the engine's record. A file without it
   * was signed by the passkey alone, or the field was taken off: the checks say so (ProofResult.approval).
   */
  pq_approval?: ProofAssertion & { public_key: { format: "cose"; cose: string; alg: number | null } };
  /** What the engine decided, in its own words. */
  decision: {
    outcome: string;
    signature: { verified: boolean | null; reason: string };
    executor: { accepted: boolean | null; said: string | null };
    signed_sha256: string; sent_sha256: string; changed: string[]; transfers_before: number; transfers_after: number;
  };
  /** A refusal only: the terms that were asked, and their hash. */
  asked?: { terms: Record<string, unknown>; canonical: string; sha256: string };
  /**
   * A negotiated payment only (15 Nov): what the agents agreed, as the engine recorded it when the agreed invoice was
   * filed. Context beside the signed terms, not part of them: the signed terms carry the agreed amount and the agreement's
   * reference (its SHA-256's first 8 characters), which is how they name it.
   */
  negotiation?: {
    original_invoice_id: string | null; original_invoice_no: string; original_amount: string; agreed_amount: string; discount: string; currency: string; agreement_sha256: string; turns: number; superseded: boolean;
    /** Since 26 Nov: the agreement's canonical JSON (SHA-256 = agreement_sha256), each signed offer's SHA-256 in order (the last is the agreement's transcript_sha256), the agents' key ids. */
    agreement?: string; offers?: string[]; keys?: { sourcing: string; supplier: string };
  };
  /** The ledger entries of this payment's invoice, and the whole ledger's head (the last entry's hash) and length. */
  ledger: { entries: ProofLedgerEntry[]; head: string | null; count: number };
  /**
   * Since 4 Dec (AP2, docs/security/agent-attestation.md): the payment's mandate chain, when the company filed one
   * (src/ap2/store.ts): the agent's capability statement and intent, the checkout and payment mandates, the CFO's
   * passkey. Covered by Purser's signature like every field; checked by npm run verify-bundle and npm run ap2 -- verify
   * (src/proof/bundleNode.ts), not by the /verify page (its ML-DSA legs need the pinned library).
   */
  ap2?: Record<string, unknown>;
  /**
   * Since 4 Dec (docs/security/ai-provenance.md): the AI provenance of the invoice this payment pays, its records signed by
   * each agent's hybrid key, the keys, and the AI steps the ledger shows. Checked by npm run verify-ai-provenance; covered
   * by Purser's countersignature like the rest of the file. Context beside the signed terms, never part of them.
   */
  ai_provenance?: AiProvenanceBundle;
  /** Since 4 Dec: the engine's countersignature over the whole file, Ed25519 + ML-DSA-65 (src/proof/bundleSignature.ts). */
  purser_signature?: ProofSignature;
  /**
   * Optional, since 4 Dec: the payment's STARK proof (src/proof/stark.ts) and the salt of its terms commitment, so the
   * commitment is re-derived from these terms. Inside what Purser's signature covers when the engine signs the file.
   */
  stark?: { proof: StarkProofFile; opening?: { terms_salt: string } };
}

/** A check; `unchecked`: it could not be made here (ML-DSA-65 in a browser), never a pass (ok is false). */
export interface ProofCheck { check: string; ok: boolean; detail: string; unchecked?: true }
export interface ProofResult {
  /** Every check passed, an unchecked one aside (complete says whether there was one). */
  ok: boolean;
  checks: ProofCheck[];
  /** False when a check could not be made here: the result is then not a full verification. */
  complete: boolean;
  /**
   * Purser's signature: verified (both halves, by the pinned keys), unpinned (both halves, by keys nobody pinned: whose is
   * not known), unchecked (a half not checked here), failed, or none (labelled). `ml_dsa_only`, of an unchecked one: Ed25519
   * verifies, and the ML-DSA half alone was not checked.
   */
  purser: { state: "verified" | "unpinned" | "unchecked" | "failed" | "none"; words: string; ml_dsa_only?: true };
  /** Who signed these terms: the passkey and its post-quantum key, or the passkey alone. Absent when the file is no bundle. */
  approval?: { state: "hybrid" | "unchecked" | "failed" | "passkey-alone"; words: string };
}

/** What the caller can add to the checks: an ML-DSA verifier (npm run verify-bundle's), and keys it pins. */
export interface ProofVerifyOptions {
  /** ML-DSA (FIPS 204) of the signature's suite (sig_scheme) under the context, over the message (UTF-8): true, false, or "unavailable". */
  pqVerify?: (context: string, message: string, signature: string, publicKey: string, sigScheme: string) => boolean | "unavailable" | Promise<boolean | "unavailable">;
  /** The crypto-agility switch (src/config/cryptoAgility.ts), handed in by Node: why a suite is refused, or null. */
  suiteRefusal?: (sigScheme: string) => string | null;
  /** Public keys (base64url, raw) Purser's signature must be made with: the Ed25519 one and the ML-DSA-65 one. */
  trusted?: string[];
  /** AP2 (Node only, src/proof/bundleNode.ts): the company's issuer key ids the bundle's mandate chain may be signed by. */
  ap2Issuers?: string[];
  /**
   * A post-quantum passkey's ML-DSA signature check (pvMlDsaVerify): the page uses WebCrypto ML-DSA where the browser
   * has it; Node hands in @noble/post-quantum's through src/proof/bundleNode.ts, so this file imports nothing.
   */
  mlDsaVerify?: (name: string, pub: Uint8Array, sig: Uint8Array, data: Uint8Array) => Promise<boolean>;
  /**
   * The STARK proof's check (src/proof/starkNode.ts starkBundleVerify): the proof holds, is about the bundle's terms and,
   * with the salt, its terms commitment is re-derived from them; "unavailable" where the verifier cannot be loaded.
   */
  starkVerify?: (proof: unknown, bundle: { terms_sha256: string; canonical: string; terms_salt: string | null }) => Promise<{ ok: boolean; detail: string } | "unavailable"> | { ok: boolean; detail: string } | "unavailable";
}

/**
 * The checks, in plain JavaScript (no backticks, no "${"): it defines verifyProofBundle(bundle) → Promise<{ ok, checks:
 * [{ check, ok, detail }] }>. Each detail names the actual values, so a reader sees what was compared.
 */
export const PROOF_VERIFY_JS = String.raw`
var PROOF_FORMAT = "purser.proof-bundle/v1";
function pvIsObj(v) { return typeof v === "object" && v !== null && !Array.isArray(v); }
${/* Base64url to bytes, or null when it cannot be decoded (a length of 4n+1 has no bytes): never throws. */""}
function pvB64u(s) { var t = String(s), b; if (t.length % 4 === 1) return null; try { b = atob(t.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((t.length + 3) % 4)); } catch (e) { return null; } var u = new Uint8Array(b.length); for (var i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; }
function pvToB64u(u) { var s = ""; for (var i = 0; i < u.length; i++) s += String.fromCharCode(u[i]); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); }
function pvHex(u) { var s = ""; for (var i = 0; i < u.length; i++) s += (u[i] < 16 ? "0" : "") + u[i].toString(16); return s; }
${/* Client data as JSON, read strictly (src/lib/clientData.ts): throws on a byte-order mark and on bytes that are not UTF-8. */""}
function pvClient(u) { return JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(u)); }
function pvUtf8(s) { return new TextEncoder().encode(s); }
function pvSha(u) { return crypto.subtle.digest("SHA-256", u).then(function (d) { return new Uint8Array(d); }); }
function pvShaHex(s) { return pvSha(pvUtf8(s)).then(pvHex); }
${/* Domain separation (30 Nov): the tag of an approval's challenge, and the moment from which every approval is v1. */""}
var PV_APPROVE_TAG = "purser/approve/v1", PV_V1_SINCE = "2026-12-01T00:00:00.000Z";
function pvFromHex(h) { var u = new Uint8Array(h.length / 2); for (var i = 0; i < u.length; i++) u[i] = parseInt(h.substr(2 * i, 2), 16); return u; }
function pvConcat(a, b) { var u = new Uint8Array(a.length + b.length); u.set(a, 0); u.set(b, a.length); return u; }
function pvShort(h) { return typeof h === "string" && h.length > 16 ? h.slice(0, 12) + "…" + h.slice(-4) : String(h); }
${/* RFC 8785 (JCS) for what the terms and the ledger hold: strings, whole numbers, booleans, null, arrays, objects. */""}
function pvJcs(v) {
  if (v === null || typeof v === "boolean" || typeof v === "string") return JSON.stringify(v);
  if (typeof v === "number") { if (!Number.isInteger(v)) throw new Error("a number that is not whole: " + v); return JSON.stringify(v); }
  if (Array.isArray(v)) return "[" + v.map(pvJcs).join(",") + "]";
  if (pvIsObj(v)) return "{" + Object.keys(v).filter(function (k) { return v[k] !== undefined; }).sort().map(function (k) { return JSON.stringify(k) + ":" + pvJcs(v[k]); }).join(",") + "}";
  throw new Error("a value JSON does not have");
}
${/* The signed terms carry no numbers at all (money is a decimal string), as src/lib/terms.ts insists. */""}
function pvNoNumbers(v) { if (typeof v === "number") return false; if (Array.isArray(v)) return v.every(pvNoNumbers); if (pvIsObj(v)) return Object.keys(v).every(function (k) { return pvNoNumbers(v[k]); }); return true; }
${/* A small CBOR reader for a COSE key (a map of small integers to integers and byte strings). */""}
function pvCbor(u) {
  var i = 0;
  function len(ai) { if (ai < 24) return ai; if (ai === 24) return u[i++]; if (ai === 25) { var a = (u[i] << 8) | u[i + 1]; i += 2; return a; } if (ai === 26) { var b = ((u[i] << 24) >>> 0) + ((u[i + 1] << 16) | (u[i + 2] << 8) | u[i + 3]); i += 4; return b; } throw new Error("CBOR length"); }
  function item() {
    if (i >= u.length) throw new Error("CBOR ends early");
    var b = u[i++], major = b >> 5, n = len(b & 31);
    if (major === 0) return n;
    if (major === 1) return -1 - n;
    if (major === 2) { var bytes = u.slice(i, i + n); i += n; return bytes; }
    if (major === 3) { var t = new TextDecoder().decode(u.slice(i, i + n)); i += n; return t; }
    if (major === 4) { var arr = []; for (var k = 0; k < n; k++) arr.push(item()); return arr; }
    if (major === 5) { var m = new Map(); for (var j = 0; j < n; j++) { var key = item(); m.set(key, item()); } return m; }
    throw new Error("CBOR type " + major);
  }
  return item();
}
${/* COSE AKP (kty 7, RFC 9964): ML-DSA-44 (alg -48), ML-DSA-65 (-49), ML-DSA-87 (-50): name, public key and signature bytes. */""}
var PV_ML_DSA = { "-48": ["ML-DSA-44", 1312, 2420], "-49": ["ML-DSA-65", 1952, 3309], "-50": ["ML-DSA-87", 2592, 4627] };
${/* An ML-DSA signature (pure ML-DSA, the empty context): true or false; null when nothing here can check ML-DSA. */""}
${/* pvMlDsaVerify(name, publicKey, signature, data) is what the command line hands in; a browser uses WebCrypto ML-DSA. */""}
function pvMlDsa(k, sig, data) {
  if (sig.length !== k.sigLen) return Promise.resolve(false);
  var given = typeof pvMlDsaVerify === "function" ? pvMlDsaVerify : null;
  if (given) return Promise.resolve().then(function () { return given(k.name, k.pub, sig, data); }).then(function (ok) { return ok === true; }, function () { return null; });
  try {
    return crypto.subtle.importKey("raw-public", k.pub, { name: k.name }, false, ["verify"])
      .then(function (key) { return crypto.subtle.verify({ name: k.name }, key, sig, data); })
      .then(function (ok) { return ok === true; }, function () { return null; });
  } catch (e) { return Promise.resolve(null); }
}
${/* COSE to WebCrypto: EC2 P-256 (alg -7) or RSA (alg -257); or an ML-DSA key (AKP, kty 7), checked by pvMlDsa. */""}
function pvKey(cose) {
  var m = pvCbor(cose);
  if (!(m instanceof Map)) return Promise.reject(new Error("the public key is not a COSE map"));
  var kty = m.get(1), alg = m.get(3);
  if (kty === 7) {
    var p = typeof alg === "number" ? PV_ML_DSA[String(alg)] : undefined, pub = m.get(-1);
    if (!p) return Promise.reject(new Error("an AKP key whose algorithm " + alg + " is not ML-DSA-44 (-48), ML-DSA-65 (-49) or ML-DSA-87 (-50)"));
    if (m.has(-2)) return Promise.reject(new Error("the public key carries a private key (AKP priv)"));
    if (!(pub instanceof Uint8Array) || pub.length !== p[1]) return Promise.reject(new Error("an " + p[0] + " public key is " + p[1] + " bytes, not " + (pub instanceof Uint8Array ? pub.length : "missing")));
    return Promise.resolve({ alg: p[0], mlDsa: { name: p[0], pub: pub, sigLen: p[2] } });
  }
  if (kty === 2 && m.get(-1) === 1 && (alg === -7 || alg === undefined)) {
    var jwk = { kty: "EC", crv: "P-256", x: pvToB64u(m.get(-2)), y: pvToB64u(m.get(-3)), ext: true };
    return crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]).then(function (k) { return { key: k, alg: "ES256", params: { name: "ECDSA", hash: "SHA-256" } }; });
  }
  if (kty === 3 && (alg === -257 || alg === undefined)) {
    var rj = { kty: "RSA", n: pvToB64u(m.get(-1)), e: pvToB64u(m.get(-2)), alg: "RS256", ext: true };
    return crypto.subtle.importKey("jwk", rj, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]).then(function (k) { return { key: k, alg: "RS256", params: { name: "RSASSA-PKCS1-v1_5" } }; });
  }
  return Promise.reject(new Error("a key type this check does not know (kty " + kty + ", alg " + alg + "); ES256 and RS256 are known"));
}
${/* A WebAuthn ES256 signature is DER (a SEQUENCE of two INTEGERs); WebCrypto takes r and s, 32 bytes each. */""}
function pvDerToRaw(d) {
  if (d.length < 8 || d[0] !== 0x30 || d[1] !== d.length - 2 || d[2] !== 0x02) return null;
  var rl = d[3], r = d.subarray(4, 4 + rl);
  if (d[4 + rl] !== 0x02) return null;
  var sl = d[5 + rl], s = d.subarray(6 + rl, 6 + rl + sl);
  if (6 + rl + sl !== d.length) return null;
  var out = new Uint8Array(64), ok = true;
  [r, s].forEach(function (x, k) { while (x.length > 32 && x[0] === 0) x = x.subarray(1); if (x.length > 32) ok = false; else out.set(x, k * 32 + 32 - x.length); });
  return ok ? out : null;
}
${/* "1850.00" as cents, or null for anything else. */""}
function pvCents(s) { var m = /^(\d+)\.(\d{2})$/.exec(String(s)); return m ? Number(m[1]) * 100 + Number(m[2]) : null; }
${/* A ledger line's amount: whole, non-negative cents as a JSON number, else NaN, so the entry does not balance (the second */""}
${/* verifier, src/proof/verifyIndependent.ts, found "| 0" counting 413.5 cents as 413 and 2^32 as 0). */""}
function pvCent(v) { return typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : NaN; }
function pvMoney(c) { var n = Math.abs(c); return (c < 0 ? "-" : "") + Math.floor(n / 100) + "." + String(n % 100).padStart(2, "0"); }

${/* Anything at all is answered with checks, never a throw: a failure while reading the file is a failed check. */""}
function verifyProofBundle(b, o) {
  var r;
  try { r = pvVerify(b); } catch (e) { r = Promise.resolve({ ok: false, checks: [{ check: "error", ok: false, detail: e && typeof e.message === "string" ? e.message : "the file could not be read" }] }); }
  return r.then(function (x) { return pvPqApproval(b, x); }).then(function (x) { return pvStark(b, pvIsObj(o) ? o : {}, x); }).then(function (x) { return pvPurser(b, pvIsObj(o) ? o : {}, x); }).catch(function (e) {
    return { ok: false, complete: true, purser: { state: "failed", words: "not checked" }, checks: [{ check: "error", ok: false, detail: e && e.message ? e.message : String(e) }] };
  });
}
${/* The approval's second signature (21 Dec 2026), when the bundle carries one: the post-quantum key bound to the passkey */""}
${/* signed the same terms, for the same site, with its user verified. Checked like the passkey's: the challenge from the */""}
${/* terms' own hash, never from the file. ML-DSA that nothing here can check is NOT checked: never a pass. */""}
var PV_ALONE = "signed by the passkey alone: this file carries no post-quantum signature";
function pvPqApproval(b, r) {
  if (!(r.checks.length > 0 && r.checks[0].check === "format" && r.checks[0].ok)) return r;
  if (b.pq_approval === undefined) { r.approval = { state: "passkey-alone", words: PV_ALONE }; return r; }
  function add(ok, detail, unchecked) {
    r.checks.push(unchecked ? { check: "post-quantum signature", ok: false, detail: detail, unchecked: true } : { check: "post-quantum signature", ok: !!ok, detail: detail });
    r.ok = r.checks.every(function (c) { return c.ok || c.unchecked === true; });
    r.approval = { state: unchecked ? "unchecked" : ok ? "hybrid" : "failed", words: detail };
    return r;
  }
  var q = b.pq_approval, S = ["credential_id", "authenticatorData", "clientDataJSON", "signature"], pk = pvIsObj(q) ? q.public_key : null;
  var shaped = pvIsObj(q) && Object.keys(q).every(function (k) { return k === "public_key" || S.indexOf(k) >= 0; }) && S.every(function (k) { return typeof q[k] === "string" && /^[A-Za-z0-9_-]+$/.test(q[k]); })
    && pvIsObj(pk) && typeof pk.cose === "string" && /^[A-Za-z0-9_-]+$/.test(pk.cose);
  var ad = shaped ? pvB64u(q.authenticatorData) : null, cdj = shaped ? pvB64u(q.clientDataJSON) : null, sig = shaped ? pvB64u(q.signature) : null, cose = shaped ? pvB64u(pk.cose) : null;
  if (!ad || !cdj || !sig || !cose) return add(false, "pq_approval is not a WebAuthn assertion with its public key: a field is missing, unknown or not base64url");
  if (q.credential_id === b.assertion.credential_id || pk.cose === b.public_key.cose) return add(false, "the second signature is by the passkey itself, not by a second key");
  var cd, text;
  try { cd = pvClient(cdj); } catch (e) { cd = null; }
  try { text = pvNoNumbers(b.terms) ? pvJcs(b.terms) : null; } catch (e) { text = null; }
  if (text === null) return add(false, "the terms have no canonical form to check it over");
  return pvShaHex(text).then(function (h) {
    return Promise.all([pvSha(pvConcat(pvUtf8(PV_APPROVE_TAG), pvFromHex(h))).then(pvHex), pvShaHex(b.rp_id), pvSha(cdj), pvKey(cose)]).then(function (x) {
      var ch = pvIsObj(cd) && typeof cd.challenge === "string" && /^[A-Za-z0-9_-]+$/.test(cd.challenge) ? pvB64u(cd.challenge) : null, k = x[3];
      if (!k.mlDsa || k.alg === "ML-DSA-44") return add(false, "the second key is " + k.alg + ", not ML-DSA-65 or ML-DSA-87: no post-quantum signature");
      if (!ch || pvHex(ch) !== x[0]) return add(false, k.alg + " signed other terms: its challenge is not derived from the terms hash " + pvShort(h));
      if (cd.type !== "webauthn.get" || cd.origin !== b.origin || (cd.crossOrigin !== undefined && cd.crossOrigin !== false)) return add(false, "its client data is not an approval for " + b.origin);
      if (ad.length < 37 || pvHex(ad.slice(0, 32)) !== x[1]) return add(false, "it was made for another site than " + b.rp_id);
      if ((ad[32] & 5) !== 5) return add(false, "its flags do not say the user was present and verified");
      return pvMlDsa(k.mlDsa, sig, pvConcat(ad, x[2])).then(function (ok) {
        if (ok === null) return add(false, k.alg + " NOT checked here: nothing on this page can check " + k.alg + "; npm run verify-bundle checks it", true);
        return add(ok, k.alg + (ok ? " verifies over the same terms (" + pvShort(h) + "), beside the passkey; that this key is bound to this passkey is the engine's record" : " does not verify over these terms with its public key"));
      });
    });
  }).catch(function (e) { return add(false, e && e.message ? e.message : String(e)); });
}
${/* The STARK proof (4 Dec; docs/security/stark-proofs.md), when the bundle carries one: checked only by the verifier the */""}
${/* caller hands in (o.starkVerify, the pinned WebAssembly build), else NOT checked: never a pass. A proof about other terms, */""}
${/* one that does not hold, or a salt that does not re-derive its terms commitment fails the bundle. */""}
function pvStark(b, o, r) {
  if (!pvIsObj(b) || b.stark === undefined) return r;
  function add(ok, detail, unchecked) {
    r.checks.push(unchecked ? { check: "stark proof", ok: false, detail: detail, unchecked: true } : { check: "stark proof", ok: !!ok, detail: detail });
    r.ok = r.checks.every(function (c) { return c.ok || c.unchecked === true; });
    return r;
  }
  var st = b.stark, HEX = /^[0-9a-f]{64}$/;
  var shaped = pvIsObj(st) && pvIsObj(st.proof) && pvIsObj(st.proof.public) && Object.keys(st).every(function (k) { return k === "proof" || k === "opening"; })
    && (st.opening === undefined || (pvIsObj(st.opening) && Object.keys(st.opening).length === 1 && typeof st.opening.terms_salt === "string" && HEX.test(st.opening.terms_salt)));
  if (!shaped) return add(false, "stark is not {proof, opening?: {terms_salt}}");
  if (st.proof.public.terms_sha256 !== b.terms_sha256) return add(false, "the STARK proof is about terms " + pvShort(String(st.proof.public.terms_sha256)) + ", not this bundle's (" + pvShort(b.terms_sha256) + ")");
  if (typeof o.starkVerify !== "function") return add(false, "NOT checked here: the STARK verifier (WebAssembly) is not loaded on this page; npm run verify-bundle checks it", true);
  return Promise.resolve().then(function () { return o.starkVerify(st.proof, { terms_sha256: b.terms_sha256, canonical: typeof b.canonical === "string" ? b.canonical : "", terms_salt: st.opening ? st.opening.terms_salt : null }); })
    .then(function (v) {
      if (v === "unavailable") return add(false, "NOT checked here: the STARK verifier could not be loaded", true);
      return add(pvIsObj(v) && v.ok === true, pvIsObj(v) && typeof v.detail === "string" ? v.detail : "the STARK verifier gave no answer");
    }, function (e) { return add(false, "the STARK verifier failed: " + (e && e.message ? e.message : String(e))); });
}
${/* Purser's signature (4 Dec; src/proof/bundleSignature.ts signs it): Ed25519 and ML-DSA-65 (or ML-DSA-87, the suite */""}
${/* "ed25519+ml-dsa-87") over the context, a line break and SHA-256 of the whole file in canonical form, this field */""}
${/* without its two signatures. Ed25519 is checked with WebCrypto; ML-DSA only with the verifier the caller hands in */""}
${/* (o.pqVerify), else it is NOT checked: never a pass. Each suite: its ML-DSA name, key and signature lengths (base64url). */""}
var PV_SIG_V = "purser.proof-bundle/v2", PV_SIGNED_SINCE = "2026-12-04T00:00:00.000Z";
var PV_HYBRIDS = { "ed25519+ml-dsa-65": ["ML-DSA-65", 2603, 4412], "ed25519+ml-dsa-87": ["ML-DSA-87", 3456, 6170] };
var PV_UNSIGNED_BEFORE = "no Purser signature (before hybrid bundles)";
var PV_UNSIGNED_AFTER = "no Purser signature: the engine that made this file signed none (its checkpoint key was off), or the signature was taken off; it proves only what the passkey signed";
var PV_SIG_FIELDS = ["v", "sig_scheme", "key_id", "public_key", "pq_key_id", "pq_public_key", "sig", "pq_sig"];
function pvEd(pub, sig, msg) {
  return Promise.resolve().then(function () { return crypto.subtle.importKey("raw", pub, { name: "Ed25519" }, false, ["verify"]); })
    .then(function (k) { return crypto.subtle.verify({ name: "Ed25519" }, k, sig, msg).then(function (ok) { return ok; }, function () { return false; }); }, function () { return "unavailable"; });
}
function pvPurser(b, o, r) {
  var formatOk = r.checks.length > 0 && r.checks[0].check === "format" && r.checks[0].ok;
  function finish(state, words) {
    r.ok = r.checks.length > 0 && r.checks.every(function (c) { return c.ok || c.unchecked === true; });
    r.complete = !r.checks.some(function (c) { return c.unchecked === true; });
    r.purser = { state: state, words: words };
    return r;
  }
  var s = formatOk ? b.purser_signature : undefined;
  if (!formatOk) return finish("none", "not checked: the file is not a proof bundle");
  if (s === undefined) return finish("none", typeof b.made_at === "string" && Date.parse(b.made_at) < Date.parse(PV_SIGNED_SINCE) ? PV_UNSIGNED_BEFORE : PV_UNSIGNED_AFTER);
  function add(ok, detail, unchecked) {
    r.checks.push(unchecked ? { check: "purser signature", ok: false, detail: detail, unchecked: true } : { check: "purser signature", ok: !!ok, detail: detail });
    return finish(unchecked || (ok ? "verified" : "failed"), detail);
  }
  var B = /^[A-Za-z0-9_-]+$/, H16 = /^[0-9a-f]{16}$/;
  var suite = pvIsObj(s) && typeof s.sig_scheme === "string" && Object.prototype.hasOwnProperty.call(PV_HYBRIDS, s.sig_scheme) ? PV_HYBRIDS[s.sig_scheme] : null;
  var shaped = suite !== null && Object.keys(s).every(function (k) { return PV_SIG_FIELDS.indexOf(k) >= 0; }) && s.v === PV_SIG_V
    && typeof s.public_key === "string" && s.public_key.length === 43 && B.test(s.public_key) && typeof s.pq_public_key === "string" && s.pq_public_key.length === suite[1] && B.test(s.pq_public_key)
    && typeof s.sig === "string" && s.sig.length === 86 && B.test(s.sig) && typeof s.pq_sig === "string" && s.pq_sig.length === suite[2] && B.test(s.pq_sig)
    && H16.test(String(s.key_id)) && H16.test(String(s.pq_key_id));
  if (!shaped) return Promise.resolve(add(false, "purser_signature is not Purser's Ed25519 + ML-DSA-65 or ML-DSA-87 signature (" + PV_SIG_V + "): a field is missing, unknown or of the wrong size for its suite"));
  var off = typeof o.suiteRefusal === "function" ? o.suiteRefusal(s.sig_scheme) : null;
  if (off) return Promise.resolve(add(false, "Purser's signature is " + s.sig_scheme + ": " + off));
  var PQ = suite[0];
  var body = {}, head = {}, text;
  Object.keys(b).forEach(function (k) { body[k] = b[k]; });
  Object.keys(s).forEach(function (k) { if (k !== "sig" && k !== "pq_sig") head[k] = s[k]; });
  body.purser_signature = head;
  try { text = pvJcs(body); } catch (e) { return Promise.resolve(add(false, "the file has no canonical form to check the signature over: " + e.message)); }
  var pub = pvB64u(s.public_key), pqPub = pvB64u(s.pq_public_key), sig = pvB64u(s.sig);
  return Promise.all([pvShaHex(text), pvSha(pub).then(pvHex), pvSha(pqPub).then(pvHex)]).then(function (x) {
    var h = x[0], msg = PV_SIG_V + "\n" + h, keys = "Ed25519 key " + s.key_id + " and " + PQ + " key " + s.pq_key_id;
    if (x[1].slice(0, 16) !== s.key_id || x[2].slice(0, 16) !== s.pq_key_id) return add(false, "the key ids do not match the keys (" + keys + ")");
    return pvEd(pub, sig, pvUtf8(msg)).then(function (ed) {
      return Promise.resolve().then(function () { return typeof o.pqVerify === "function" ? o.pqVerify(PV_SIG_V, msg, s.pq_sig, s.pq_public_key, s.sig_scheme) : "unavailable"; }).then(function (v) { return v; }, function () { return false; }).then(function (pq) {
      var over = " over SHA-256 " + pvShort(h) + " of the whole file";
      if (ed === false) return add(false, "Ed25519 (key " + s.key_id + ") does not verify" + over + ": the file was changed after Purser signed it, or another key signed it");
      if (pq === false) return add(false, PQ + " (key " + s.pq_key_id + ") does not verify" + over + ": the file was changed after Purser signed it (a forger of Ed25519 alone cannot make this half)");
      var pins = Array.isArray(o.trusted) ? o.trusted : null;
      var whose = "; whose keys these are is NOT checked, because none is pinned: compare the key ids with the company's audit checkpoint keys (GET /v1/audit/checkpoint-keys), or pin those with npm run verify-bundle -- <file> --trust";
      if (pins && (pins.indexOf(s.public_key) < 0 || pins.indexOf(s.pq_public_key) < 0)) return add(false, "signed by " + keys + ", which " + (pins.indexOf(s.public_key) < 0 && pins.indexOf(s.pq_public_key) < 0 ? "are" : "is") + " not the pinned key" + (pins.indexOf(s.public_key) < 0 && pins.indexOf(s.pq_public_key) < 0 ? "s" : ""));
      if (ed !== true || pq !== true) {
        add(false, (ed === true ? "Ed25519 (key " + s.key_id + ") verifies" + over : "Ed25519 (key " + s.key_id + ") NOT checked: this browser has no Ed25519 in WebCrypto")
          + "; " + PQ + " (key " + s.pq_key_id + ") " + (pq === true ? "verifies" : "NOT checked here: there is no " + PQ + " in WebCrypto; npm run verify-bundle checks both halves") + (pins ? "" : whose), "unchecked");
        if (ed === true) r.purser.ml_dsa_only = true;
        return r;
      }
      if (!pins) return add(false, "both halves verify, Ed25519 (key " + s.key_id + ") and " + PQ + " (key " + s.pq_key_id + ")," + over + ", so it was not changed since it was signed" + whose, "unpinned");
      return add(true, "Purser's signature verifies, both halves, Ed25519 (key " + s.key_id + ") and " + PQ + " (key " + s.pq_key_id + ")," + over + ": the decision and the ledger entries are as the engine made them"
        + "; both keys pinned");
      });
    });
  });
}
function pvVerify(b) {
  var checks = [];
  function add(check, ok, detail) { checks.push({ check: check, ok: !!ok, detail: detail }); return !!ok; }
  function done() { return { ok: checks.length > 0 && checks.every(function (c) { return c.ok; }), checks: checks }; }
  var B64 = /^[A-Za-z0-9_-]+$/, HEX = /^[0-9a-f]{64}$/;
  var a = pvIsObj(b) ? b.assertion : null, pk = pvIsObj(b) ? b.public_key : null;
  var shaped = pvIsObj(b) && b.format === PROOF_FORMAT && pvIsObj(b.terms) && typeof b.terms_sha256 === "string" && HEX.test(b.terms_sha256)
    && typeof b.rp_id === "string" && b.rp_id.length > 0 && typeof b.origin === "string" && pvIsObj(a)
    && [a.authenticatorData, a.clientDataJSON, a.signature].every(function (x) { return typeof x === "string" && B64.test(x); })
    && pvIsObj(pk) && typeof pk.cose === "string" && B64.test(pk.cose) && pvIsObj(b.decision) && pvIsObj(b.ledger) && Array.isArray(b.ledger.entries);
  ${/* Each base64url field decoded once, here: one that cannot be decoded fails the format check, naming it. */""}
  var ad = shaped ? pvB64u(a.authenticatorData) : null, cdj = shaped ? pvB64u(a.clientDataJSON) : null, sig = shaped ? pvB64u(a.signature) : null, cose = shaped ? pvB64u(pk.cose) : null;
  var undecoded = shaped ? [["assertion.authenticatorData", ad], ["assertion.clientDataJSON", cdj], ["assertion.signature", sig], ["public_key.cose", cose]].filter(function (f) { return f[1] === null; }).map(function (f) { return f[0]; }) : [];
  if (!add("format", shaped && undecoded.length === 0, !shaped ? "not a " + PROOF_FORMAT + " file (a field is missing or of the wrong type)"
    : undecoded.length ? undecoded.join(", ") + (undecoded.length > 1 ? " are" : " is") + " not base64url" : PROOF_FORMAT + ", proposal " + String(b.proposal_id))) return Promise.resolve(done());

  var canonical, cd;
  try { canonical = pvNoNumbers(b.terms) ? pvJcs(b.terms) : null; } catch (e) { canonical = null; }
  try { cd = pvClient(cdj); } catch (e) { cd = null; }

  return Promise.resolve().then(function () {
    ${/* 1. The terms hash: recomputed here from the terms, never taken from the file. */""}
    if (canonical === null) { add("terms hash", false, "the terms carry a number or another value signed terms never have"); return null; }
    return pvShaHex(canonical).then(function (h) {
      var same = b.canonical === canonical;
      add("terms hash", h === b.terms_sha256 && same, h === b.terms_sha256
        ? (same ? "SHA-256 of the canonical terms is " + h + ", as the file says" : "the file's canonical text is not the terms' canonical JSON")
        : "SHA-256 of the canonical terms is " + h + ", the file says " + b.terms_sha256);
      return h;
    });
  }).then(function (h) {
    ${/* 2. The challenge the passkey signed is derived from that hash, in an assertion for this origin. Scheme v1 (the */""}
    ${/* file says challenge_scheme "v1"): SHA-256("purser/approve/v1" followed by the hash's 32 bytes), so no sign-in */""}
    ${/* can be one. A file without it is v0, made before the switch: the hash's 32 raw bytes, and only when made before it. */""}
    var chb = pvIsObj(cd) && typeof cd.challenge === "string" && B64.test(cd.challenge) ? pvB64u(cd.challenge) : null, ch = chb ? pvHex(chb) : null;
    var v1 = b.challenge_scheme === "v1", early = typeof b.made_at === "string" && Date.parse(b.made_at) < Date.parse(PV_V1_SINCE);
    return (h === null ? Promise.resolve(null) : pvSha(pvConcat(pvUtf8(PV_APPROVE_TAG), pvFromHex(h))).then(pvHex)).then(function (want1) {
    var isV1 = ch !== null && want1 !== null && ch === want1, isV0 = ch !== null && h !== null && ch === h, known = b.challenge_scheme === undefined || v1;
    add("challenge", known && (isV1 || (isV0 && !v1 && early)), !known ? "challenge scheme " + JSON.stringify(b.challenge_scheme) + " is not one this check knows (v1, or none for v0)"
      : ch === null ? "the client data carries no challenge"
      : isV1 ? "clientDataJSON.challenge is " + ch + ", SHA-256(\"" + PV_APPROVE_TAG + "\" + the terms hash " + h + ") (scheme v1)"
      : isV0 ? (v1 ? "clientDataJSON.challenge is the raw terms hash (scheme v0), but the file says scheme v1"
        : early ? "clientDataJSON.challenge is " + ch + ", the terms hash (scheme v0, made before " + PV_V1_SINCE.slice(0, 10) + ")"
        : "clientDataJSON.challenge is the raw terms hash (scheme v0), but the file was made on or after " + PV_V1_SINCE.slice(0, 10) + ", when every approval is v1")
      : "clientDataJSON.challenge is " + ch + ", not derived from the terms hash " + String(h));
    var typeOk = pvIsObj(cd) && cd.type === "webauthn.get", originOk = pvIsObj(cd) && cd.origin === b.origin, framed = pvIsObj(cd) && cd.crossOrigin !== undefined && cd.crossOrigin !== false;
    add("client data", typeOk && originOk && !framed, pvIsObj(cd) ? "type " + String(cd.type) + ", origin " + String(cd.origin) + (originOk ? "" : " (the file says " + b.origin + ")") + (framed ? ", inside a frame on another site" : "") : "clientDataJSON is not JSON");
    ${/* 3. The authenticator data: its first 32 bytes are SHA-256 of the rpId; the flags say user present and verified. */""}
    return pvShaHex(b.rp_id).then(function (rph) {
      var got = ad.length >= 37 ? pvHex(ad.slice(0, 32)) : null;
      add("rp id", got === rph, got === null ? "the authenticator data is too short" : "rpIdHash " + pvShort(got) + (got === rph ? " = SHA-256(\"" + b.rp_id + "\")" : ", SHA-256(\"" + b.rp_id + "\") is " + pvShort(rph)));
      var flags = ad.length >= 37 ? ad[32] : 0, up = (flags & 1) === 1, uv = (flags & 4) === 4;
      add("user verified", up && uv, "flags 0x" + (flags < 16 ? "0" : "") + flags.toString(16) + ": user present " + (up ? "yes" : "no") + ", user verified " + (uv ? "yes" : "no"));
      return h;
    });
    });
  }).then(function (h) {
    ${/* 4. The signature over authenticatorData followed by SHA-256(clientDataJSON), with the public key. */""}
    return pvSha(cdj).then(function (cdh) {
      var signed = new Uint8Array(ad.length + 32); signed.set(ad, 0); signed.set(cdh, ad.length);
      return pvKey(cose).then(function (k) {
        if (k.mlDsa) {
          return pvMlDsa(k.mlDsa, sig, signed).then(function (ok) {
            add("signature", ok === true, ok === null ? k.alg + " cannot be checked here: this browser has no ML-DSA (WebCrypto); npm run verify-bundle checks it"
              : k.alg + " " + (ok ? "verifies" : "does not verify") + " over authenticatorData + SHA-256(clientDataJSON) (" + pvShort(pvHex(cdh)) + ") with the public key");
            return h;
          });
        }
        var s = k.alg === "ES256" ? pvDerToRaw(sig) : sig;
        if (!s) { add("signature", false, "the " + k.alg + " signature is not DER"); return h; }
        return crypto.subtle.verify(k.params, k.key, s, signed).then(function (ok) {
          add("signature", ok, k.alg + " " + (ok ? "verifies" : "does not verify") + " over authenticatorData + SHA-256(clientDataJSON) (" + pvShort(pvHex(cdh)) + ") with the public key");
          return h;
        });
      }, function (e) { add("signature", false, e.message); return h; });
    });
  }).then(function (h) {
    ${/* 5. The engine's decision, each field against what it must equal (fuzzing, 19 Nov: an edited copy showed it */""}
    ${/* passing). The engine makes a bundle only for a payment (paid) or a refusal (refused). It names the signed hash. */""}
    ${/* What was sent is the signed terms, or for a refusal the asked terms (hashed here). A signature over other terms is */""}
    ${/* never verified, and the executor never accepts them (it checks the approved hash). A payment made a transfer, a */""}
    ${/* refusal none, and "changed" lists the fields where the asked terms differ. */""}
    var x = b.asked, xc = null;
    if (x !== undefined) { try { xc = pvIsObj(x) && pvIsObj(x.terms) && pvNoNumbers(x.terms) ? pvJcs(x.terms) : null; } catch (e) { xc = null; } }
    return (xc === null ? Promise.resolve(null) : pvShaHex(xc)).then(function (xh) {
      var d = b.decision, o = d.outcome, v = pvIsObj(d.signature) ? d.signature.verified : undefined, acc = pvIsObj(d.executor) ? d.executor.accepted : undefined;
      var named = d.signed_sha256 === h, paid = o === "paid";
      var sentWant = x === undefined ? h : xh, sentOk = typeof d.sent_sha256 === "string" && d.sent_sha256 === sentWant, other = d.sent_sha256 !== h;
      var moved = Number.isInteger(d.transfers_before) && Number.isInteger(d.transfers_after) ? d.transfers_after - d.transfers_before : null;
      var want = x === undefined ? [] : xc !== null ? Object.keys(b.terms).filter(function (k) { return JSON.stringify(b.terms[k]) !== JSON.stringify(x.terms[k]); }) : null;
      var changedOk = Array.isArray(d.changed) && want !== null && JSON.stringify(d.changed.slice().sort()) === JSON.stringify(want.slice().sort());
      var why = o !== "paid" && o !== "refused" ? "an outcome a bundle never has (the engine makes one only for paid and refused)"
        : !named ? "it does not name the signed hash"
        : !sentOk ? "what was sent is not " + (x === undefined ? "the signed terms" : "the asked terms") + " (" + pvShort(sentWant) + ")"
        : typeof v !== "boolean" || typeof acc !== "boolean" ? "the signature's and the executor's answers are not true or false"
        : paid ? (x !== undefined ? "a payment with asked terms" : !(v === true && acc === true) ? "a payment needs a verified signature the executor accepted" : !(moved !== null && moved > 0) ? "a payment that made no transfer" : null)
        : v && acc ? "a refusal both checks passed" : other && (v || acc) ? "terms other than the signed ones verified or accepted" : moved !== 0 ? "a refusal that moved money" : null;
      if (!why && !changedOk) why = "the changed fields are not the ones that differ";
      add("decision", !why, String(o) + "; signed " + pvShort(d.signed_sha256) + ", sent " + pvShort(d.sent_sha256) + "; signature " + String(v) + ", executor " + String(acc) + "; transfers " + d.transfers_before + " → " + d.transfers_after + (why ? ": " + why : ""));
      ${/* 6. A refusal: the asked terms hash differently, so the signature (whose challenge is the signed hash) cannot cover them. */""}
      if (x === undefined) return h;
      if (xc === null) { add("asked terms", false, "the asked terms are missing or not terms"); return h; }
      if (x.canonical !== xc) { add("asked terms", false, "the file's canonical text of the asked terms is not their canonical JSON"); return h; }
      var diff = Object.keys(x.terms).concat(Object.keys(b.terms)).filter(function (k, i, all) { return all.indexOf(k) === i && JSON.stringify(x.terms[k]) !== JSON.stringify(b.terms[k]); });
      var shown = diff.map(function (k) { return k + " " + JSON.stringify(b.terms[k]) + " → " + JSON.stringify(x.terms[k]); }).join(", ");
      add("asked terms", xh === x.sha256 && xh !== h, (xh === x.sha256 ? "SHA-256 " + xh : "SHA-256 is " + xh + ", the file says " + String(x.sha256)) + (xh !== h ? ", not the signed " + pvShort(h) + (shown ? " (" + shown + ")" : "") + ": this signature cannot cover them" : ": the same as the signed terms"));
      return h;
    });
  }).then(function (h) {
    ${/* 7. The ledger: every entry's lines balance per currency, its hash covers its body and the one before. */""}
    var es = b.ledger.entries, bad = null, i = 0, sums = [];
    es.forEach(function (e) {
      var by = {};
      (Array.isArray(e.lines) ? e.lines : []).forEach(function (l) { by[l.currency] = (by[l.currency] || 0) + pvCent(l.debit_cents) - pvCent(l.credit_cents); });
      var off = Object.keys(by).filter(function (c) { return by[c] !== 0; });
      var dr = (e.lines || []).reduce(function (s, l) { return s + (l.debit_cents | 0); }, 0);
      sums.push("entry " + e.entry_id + " " + pvMoney(dr) + " = " + pvMoney(dr - off.reduce(function (s, c) { return s + by[c]; }, 0)));
      if (!bad && ((e.lines || []).length < 2 || off.length)) bad = "entry " + e.entry_id + " does not balance (" + off.map(function (c) { return c + " " + (by[c] === by[c] ? pvMoney(by[c]) : "an amount that is not whole cents"); }).join(", ") + ")";
    });
    ${/* A refusal books nothing: no entry of this invoice may be the true answer then; a payment must have its entries. */""}
    ${/* Only for an invoice never paid: when the decision says it had a transfer before the refusal (nightly fuzz, */""}
    ${/* 28 Nov), that payment's entries are in the ledger and the file must show them, or they were taken out. */""}
    var before = b.decision.transfers_before, paidBefore = !(before === 0 && b.decision.transfers_after === 0);
    var none = es.length === 0, mayBeNone = String(b.decision.outcome) === "refused" && !paidBefore;
    if (none) {
      add("ledger balance", mayBeNone, mayBeNone ? "nothing was booked for this invoice: the refusal moved no money"
        : String(b.decision.outcome) === "refused" ? "no ledger entry, though the decision says this invoice had " + String(before) + " transfer" + (before === 1 ? "" : "s") + " before the refusal"
        : "a payment with no ledger entry");
      add("ledger chain", mayBeNone && (b.ledger.head === null || HEX.test(String(b.ledger.head))) && Number.isInteger(b.ledger.count) && b.ledger.count >= 0, "ledger head " + pvShort(b.ledger.head) + " of " + b.ledger.count + " entries; none is this invoice's");
      if (b.decision.outcome === "paid") add("ledger payment", false, "a payment with no ledger entry");
      return done();
    }
    add("ledger balance", !bad, bad || es.length + " entries, debits equal credits: " + sums.join("; "));
    ${/* The numbers, the count and the head (fuzzing, 19 Nov: an edited head or count, or a dropped entry, still passed). */""}
    ${/* Entry numbers rise and none is past the count; the head is the hash of entry #count when the file holds it, and of */""}
    ${/* no other entry here. The file holds the entries the engine chose: one it leaves out cannot be seen, and is said. */""}
    var L = b.ledger, ids = es.map(function (e) { return e.entry_id; }), last = ids[ids.length - 1];
    var shape = !Number.isInteger(L.count) || L.count < 1 ? "the ledger's count " + String(L.count) + " is not a number of entries"
      : !HEX.test(String(L.head)) ? "the ledger's head is not a SHA-256"
      : ids.some(function (n, k) { return !Number.isInteger(n) || n < 1 || (k > 0 && n <= ids[k - 1]); }) ? "the entry numbers do not rise"
      : last > L.count ? "entry #" + last + " is past the ledger's count, " + L.count : null;
    var atCount = es.filter(function (e) { return e.entry_id === L.count; })[0], atHead = es.filter(function (e) { return e.entry_hash === L.head; })[0];
    if (!shape && atCount && atCount.entry_hash !== L.head) shape = "the head " + pvShort(L.head) + " is not the hash of entry #" + L.count + ", the last of " + L.count;
    if (!shape && atHead && atHead.entry_id !== L.count) shape = "the head is the hash of entry #" + atHead.entry_id + ", not of the last, #" + L.count;
    function next() {
      if (i >= es.length) return Promise.resolve(null);
      var e = es[i++], body = {};
      Object.keys(e).forEach(function (k) { if (k !== "entry_hash" && k !== "prev_hash") body[k] = e[k]; });
      var text;
      try { text = String(e.prev_hash) + pvJcs(body); } catch (err) { return Promise.resolve("entry " + e.entry_id + ": " + err.message); }
      return pvShaHex(text).then(function (got) {
        if (got !== e.entry_hash) return "entry " + e.entry_id + " hashes to " + pvShort(got) + ", it says " + pvShort(e.entry_hash);
        var prev = es[i - 2];
        if (prev && prev.entry_id + 1 === e.entry_id && e.prev_hash !== prev.entry_hash) return "entry " + e.entry_id + " does not cover entry " + prev.entry_id;
        return next();
      });
    }
    return next().then(function (why) {
      why = why || shape;
      var gaps = [], from = 1;
      ids.concat([L.count + 1]).forEach(function (n) { if (n > from) gaps.push(n - 1 > from ? "#" + from + "–#" + (n - 1) : "#" + from); from = n + 1; });
      add("ledger chain", !why, why || es.length + " entries (" + ids.map(function (n) { return "#" + n; }).join(", ") + ") hash as posted, each covering the one before where they follow on; the head " + pvShort(L.head)
        + (atCount ? " is entry #" + L.count + " of " + L.count : " of " + L.count + " entries is not among these")
        + (gaps.length ? "; not in this file: " + gaps.join(", ") + " (that it holds all of this payment's entries is the engine's record, not checked here)" : ""));
      ${/* 8. A payment: its own entries, as the signed terms name them, are in the file: the transfer of the signed amount */""}
      ${/* under the signed transfer_request_id, the invoice by its signed number, and a conversion's two legs. */""}
      if (b.decision.outcome !== "paid") return done();
      var t = b.terms, amt = pvCents(t.amount), conv = pvIsObj(t.conversion) ? t.conversion : null;
      var key = function (e) { return typeof e.source_key === "string" ? e.source_key : ""; };
      var has = function (e, cur, side, c) { return c !== null && (Array.isArray(e.lines) ? e.lines : []).some(function (l) { return l.currency === cur && l[side] === c; }); };
      var tr = es.filter(function (e) { return typeof t.transfer_request_id === "string" && key(e).indexOf("transfer|" + t.transfer_request_id + "|") === 0 && has(e, t.currency, "debit_cents", amt); })[0];
      var inv = es.filter(function (e) { return key(e).indexOf("ap-") === 0 && e.doc_ref === t.invoice_no && has(e, t.currency, "credit_cents", amt); })[0];
      var sell = conv ? es.filter(function (e) { return key(e).indexOf("fx|") === 0 && has(e, conv.sell_currency, "credit_cents", pvCents(conv.sell_amount)); })[0] : null;
      var buy = sell ? es.filter(function (e) { return key(e).split("|")[1] === key(sell).split("|")[1] && key(e).indexOf("fx|") === 0 && has(e, conv.buy_currency, "debit_cents", pvCents(conv.buy_amount)); })[0] : null;
      var lacks = (tr ? [] : ["the signed transfer"]).concat(inv ? [] : ["the invoice"]).concat(!conv || buy ? [] : ["the conversion"]);
      add("ledger payment", lacks.length === 0, lacks.length ? lacks.join(", ") + (lacks.length > 1 ? " are" : " is") + " not booked in these entries"
        : "the signed transfer of " + t.currency + " " + t.amount + " (" + pvShort(t.transfer_request_id) + ") in #" + tr.entry_id + "; the invoice " + t.invoice_no + " in #" + inv.entry_id
          + (conv ? "; the conversion " + conv.sell_currency + " " + conv.sell_amount + " → " + conv.buy_currency + " " + conv.buy_amount + " in #" + sell.entry_id + " and #" + buy.entry_id : ""));
      return done();
    });
  }).catch(function (e) { add("error", false, e && e.message ? e.message : String(e)); return done(); });
}
`;

/**
 * The same text as /verify runs, run here: Node 22 has WebCrypto, TextEncoder and atob as a browser does. Without
 * o.mlDsaVerify a post-quantum passkey's ML-DSA signature is not checked (it fails and says why), and without
 * o.pqVerify the ML-DSA-65 half of Purser's signature is NOT checked (complete false), as in a browser: npm run
 * verify-bundle hands in both (src/proof/bundleNode.ts).
 */
/** The largest bundle the verifier reads (P14-014): a real one is a few kilobytes; anything past this is refused unread. */
export const PROOF_BUNDLE_MAX_BYTES = 262_144;
/** The serialised size of an untrusted value, or Infinity when it cannot be serialised (a cycle, a BigInt): never throws. */
function sizeOf(v: unknown): number {
  try { const t = JSON.stringify(v); return typeof t === "string" ? new TextEncoder().encode(t).length : 0; } catch { return Infinity; }
}
export function verifyProofBundle(bundle: unknown, o: ProofVerifyOptions = {}): Promise<ProofResult> {
  if (sizeOf(bundle) > PROOF_BUNDLE_MAX_BYTES) {
    return Promise.resolve({ ok: false, complete: true, purser: { state: "failed", words: "not checked" }, checks: [{ check: "size", ok: false, detail: `larger than ${PROOF_BUNDLE_MAX_BYTES} bytes: not a proof bundle` }] } as unknown as ProofResult);
  }
  const fn = new Function("pvMlDsaVerify", `${PROOF_VERIFY_JS}\nreturn verifyProofBundle;`)(o.mlDsaVerify ?? null) as (b: unknown, o: ProofVerifyOptions) => Promise<ProofResult>;
  return fn(bundle, o);
}
