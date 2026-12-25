// A second, independently written verifier of the proof bundle (P14-015, P18-016; docs/proof/README.md#a-second-verifier).
// The first is the plain JavaScript /verify and `npm run verify-bundle` run (PROOF_VERIFY_JS in ./bundle.ts): browser
// primitives (WebCrypto ECDSA, RSA, Ed25519, SHA-256; atob; a hand-written CBOR reader; promises). This one is written
// from the format (./bundle.ts ProofBundle) and the checks as docs/proof/README.md states them, with other code under
// each step, so a bug in one is not the same bug in the other:
//
//   shape        zod, not hand-written type tests
//   SHA-256      node:crypto, not crypto.subtle
//   base64url    Buffer, not atob
//   COSE / CBOR  @simplewebauthn's CBOR decoder, not pvCbor
//   ES256        @noble/curves p256 over the DER signature, not WebCrypto over a hand-converted r||s
//   RS256        node:crypto's verify with a JWK, not WebCrypto
//   Ed25519      @noble/curves ed25519, not WebCrypto
//   ML-DSA       @noble/post-quantum directly (FIPS 204, the passkey's empty context; Purser's, "purser.proof-bundle/v2")
//   control      one synchronous pass, not a promise chain
//
// test/proof-verifier-differential.test.ts runs both over the committed samples, freshly signed bundles (ES256, RS256,
// ML-DSA-65 passkeys; Purser's Ed25519 + ML-DSA-65 and -87 countersignature) and thousands of changed copies of each,
// and holds them to the same verdict. Where they could not agree the test says which is right.
//
// Not covered here: the STARK proof, the AP2 mandate chain and the AI provenance a bundle may carry (each has its own
// verifier: src/proof/starkNode.ts, src/ap2/mandates.ts, npm run verify-ai-provenance). Nothing here pays or approves.

import { createHash, createPublicKey, verify as nodeVerify } from "node:crypto";
import { ed25519 } from "@noble/curves/ed25519.js";
import { p256 } from "@noble/curves/nist.js";
import { ml_dsa44, ml_dsa65, ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import { z } from "zod";

const FORMAT = "purser.proof-bundle/v1";
const APPROVE_TAG = "purser/approve/v1";
const V1_SINCE = Date.parse("2026-12-01T00:00:00.000Z");
const SIG_V = "purser.proof-bundle/v2";
const MAX_BYTES = 262_144;
const B64 = /^[A-Za-z0-9_-]+$/;
const HEX64 = /^[0-9a-f]{64}$/;
const HEX16 = /^[0-9a-f]{16}$/;
const enc = new TextEncoder();

/** One check's verdict, named as the first verifier names it. */
export interface IndependentCheck { check: string; ok: boolean; unchecked?: true }
export interface IndependentResult { ok: boolean; checks: IndependentCheck[]; purser: "verified" | "unpinned" | "unchecked" | "failed" | "none" }
export interface IndependentOptions {
  /** The crypto-agility switch (policy, not verification): why a suite of Purser's signature is refused, or null. */
  suiteRefusal?: (sigScheme: string) => string | null;
  /** Public keys (base64url, raw) Purser's signature must be made with. */
  trusted?: string[];
}

// --- primitives ---------------------------------------------------------------------------------------------------

const sha = (data: Uint8Array | string): Buffer => createHash("sha256").update(data).digest();
const shaHex = (data: Uint8Array | string): string => sha(data).toString("hex");
/** base64url to bytes; null for a length that cannot be base64 (4n+1) or a character outside the alphabet. */
const unb64 = (s: string): Buffer | null => (B64.test(s) && s.length % 4 !== 1 ? Buffer.from(s, "base64url") : null);
const isPlainObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
/** Client data read strictly, as Purser's own checks read it (src/lib/clientData.ts): throws on a byte-order mark and on bytes that are not UTF-8. */
const clientJson = (bytes: Uint8Array): unknown => JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes));
/** Not made inside a frame on another site: crossOrigin absent or false, nothing else (WebAuthn's client data). */
const unframed = (cd: Record<string, unknown>): boolean => cd.crossOrigin === undefined || cd.crossOrigin === false;

/** RFC 8785 for JSON values whose numbers are whole: throws on anything else. */
function canonical(v: unknown): string {
  switch (typeof v) {
    case "string": case "boolean": return JSON.stringify(v);
    case "number":
      if (!Number.isInteger(v)) throw new Error("a number that is not whole");
      return JSON.stringify(v);
    case "object": {
      if (v === null) return "null";
      if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
      const o = v as Record<string, unknown>;
      const keys = Object.keys(o).filter((k) => o[k] !== undefined).sort();
      return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(o[k])}`).join(",")}}`;
    }
    default: throw new Error("not a JSON value");
  }
}
const canonicalOrNull = (v: unknown): string | null => { try { return canonical(v); } catch { return null; } };
/** Signed terms carry no JSON numbers anywhere (money is a decimal string). */
const hasNumber = (v: unknown): boolean => typeof v === "number" || (Array.isArray(v) ? v.some(hasNumber) : isPlainObject(v) ? Object.values(v).some(hasNumber) : false);
const termsCanonical = (t: unknown): string | null => (hasNumber(t) ? null : canonicalOrNull(t));
const centsOf = (s: unknown): number | null => { const m = /^(\d+)\.(\d{2})$/.exec(String(s)); return m ? Number(m[1]) * 100 + Number(m[2]) : null; };

const ML_DSA: Record<number, { lib: typeof ml_dsa65; pub: number; sig: number }> = {
  [-48]: { lib: ml_dsa44, pub: 1312, sig: 2420 },
  [-49]: { lib: ml_dsa65, pub: 1952, sig: 3309 },
  [-50]: { lib: ml_dsa87, pub: 2592, sig: 4627 },
};

/** The passkey's signature over authenticatorData || SHA-256(clientDataJSON) with its COSE key. Never throws. */
function passkeySignatureOk(coseBytes: Uint8Array, sig: Uint8Array, data: Uint8Array): boolean {
  let key: unknown;
  try { key = isoCBOR.decodeFirst(new Uint8Array(coseBytes)); } catch { return false; }
  if (!(key instanceof Map)) return false;
  const kty = key.get(1), alg = key.get(3);
  try {
    if (kty === 7) { // AKP (RFC 9964): ML-DSA, the empty context
      const p = typeof alg === "number" ? ML_DSA[alg] : undefined;
      const pub = key.get(-1);
      if (!p || key.has(-2) || !(pub instanceof Uint8Array) || pub.length !== p.pub || sig.length !== p.sig) return false;
      return p.lib.verify(sig, data, pub);
    }
    if (kty === 2 && key.get(-1) === 1 && (alg === -7 || alg === undefined)) { // EC2 P-256, ES256 (DER)
      const x = key.get(-2), y = key.get(-3);
      if (!(x instanceof Uint8Array) || !(y instanceof Uint8Array) || x.length !== 32 || y.length !== 32) return false;
      return p256.verify(sig, data, Buffer.concat([Buffer.from([4]), x, y]), { format: "der", prehash: true, lowS: false });
    }
    if (kty === 3 && (alg === -257 || alg === undefined)) { // RSA, RS256
      const n = key.get(-1), e = key.get(-2);
      if (!(n instanceof Uint8Array) || !(e instanceof Uint8Array)) return false;
      const pk = createPublicKey({ key: { kty: "RSA", n: Buffer.from(n).toString("base64url"), e: Buffer.from(e).toString("base64url") }, format: "jwk" });
      return nodeVerify("sha256", data, pk, sig);
    }
  } catch { return false; }
  return false;
}

// --- the file -----------------------------------------------------------------------------------------------------

const B64Str = z.string().regex(B64);
const Shape = z.object({
  format: z.literal(FORMAT),
  terms: z.record(z.string(), z.unknown()),
  terms_sha256: z.string().regex(HEX64),
  rp_id: z.string().min(1),
  origin: z.string(),
  assertion: z.object({ authenticatorData: B64Str, clientDataJSON: B64Str, signature: B64Str }),
  public_key: z.object({ cose: B64Str }),
  decision: z.record(z.string(), z.unknown()),
  ledger: z.object({ entries: z.array(z.unknown()) }),
});

// Shape only: an entry is used as it is in the file (every field hashed), never as parsed.
const Entry = z.looseObject({ lines: z.array(z.unknown()) });
type EntryT = Record<string, unknown> & { lines: unknown[] };
/** A line's field; undefined for a line that is not an object. */
const field = (l: unknown, k: string): unknown => (l !== null && typeof l === "object" ? (l as Record<string, unknown>)[k] : undefined);

/** One whole cent amount for a ledger line: a safe non-negative integer (anything else does not balance). */
const amount = (v: unknown): number | null => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : null);

/** Whether every entry has at least two lines and debits equal credits in each currency. */
function balances(entries: EntryT[]): boolean {
  return entries.every((e) => {
    if (e.lines.length < 2) return false;
    const net = new Map<unknown, number>();
    for (const l of e.lines) {
      const d = amount(field(l, "debit_cents")), c = amount(field(l, "credit_cents"));
      if (d === null || c === null) return false;
      net.set(field(l, "currency"), (net.get(field(l, "currency")) ?? 0) + d - c);
    }
    return [...net.values()].every((v) => v === 0);
  });
}

/** The ledger chain: numbers rise, the head is entry #count's hash, every entry hashes as posted over the one before. */
function chainHolds(entries: EntryT[], head: unknown, count: unknown): boolean {
  if (!Number.isInteger(count) || (count as number) < 1 || typeof head !== "string" || !HEX64.test(head)) return false;
  const ids = entries.map((e) => e.entry_id);
  for (let k = 0; k < ids.length; k++) {
    const n = ids[k];
    if (!Number.isInteger(n) || (n as number) < 1) return false;
    if (k > 0 && (n as number) <= (ids[k - 1] as number)) return false;
  }
  if ((ids[ids.length - 1] as number) > (count as number)) return false;
  for (const e of entries) {
    if (e.entry_id === count && e.entry_hash !== head) return false;
    if (e.entry_hash === head && e.entry_id !== count) return false;
  }
  for (let k = 0; k < entries.length; k++) {
    const e = entries[k]!;
    const { entry_hash: _h, prev_hash: _p, ...body } = e;
    const text = canonicalOrNull(body);
    if (text === null || shaHex(String(e.prev_hash) + text) !== e.entry_hash) return false;
    const before = entries[k - 1];
    if (before && (before.entry_id as number) + 1 === e.entry_id && e.prev_hash !== before.entry_hash) return false;
  }
  return true;
}

/** A payment's own entries: the signed transfer, the invoice, and a conversion's two legs, by the signed terms. */
function paymentBooked(entries: EntryT[], t: Record<string, unknown>): boolean {
  const amt = centsOf(t.amount);
  const sk = (e: EntryT) => (typeof e.source_key === "string" ? e.source_key : "");
  const line = (e: EntryT, cur: unknown, side: "debit_cents" | "credit_cents", c: number | null) => c !== null && e.lines.some((l) => field(l, "currency") === cur && field(l, side) === c);
  const transfer = typeof t.transfer_request_id === "string" && entries.some((e) => sk(e).startsWith(`transfer|${t.transfer_request_id as string}|`) && line(e, t.currency, "debit_cents", amt));
  const invoice = entries.some((e) => sk(e).startsWith("ap-") && e.doc_ref === t.invoice_no && line(e, t.currency, "credit_cents", amt));
  if (!transfer || !invoice) return false;
  if (!isPlainObject(t.conversion)) return true;
  const cv = t.conversion;
  const sell = entries.find((e) => sk(e).startsWith("fx|") && line(e, cv.sell_currency, "credit_cents", centsOf(cv.sell_amount)));
  if (!sell) return false;
  const pair = sk(sell).split("|")[1];
  return entries.some((e) => sk(e).startsWith("fx|") && sk(e).split("|")[1] === pair && line(e, cv.buy_currency, "debit_cents", centsOf(cv.buy_amount)));
}

/** The fields a changed list must name: the terms' keys whose JSON differs between the signed and the asked terms. */
const differing = (signed: Record<string, unknown>, asked: Record<string, unknown>): string[] => Object.keys(signed).filter((k) => JSON.stringify(signed[k]) !== JSON.stringify(asked[k]));
const sameSet = (a: unknown, want: string[]): boolean => Array.isArray(a) && JSON.stringify([...a].sort()) === JSON.stringify([...want].sort());

/** The decision's fields against what they must equal (a bundle is made only for paid and refused). */
function decisionHolds(b: Record<string, unknown>, h: string | null, askedHash: string | null, askedTerms: Record<string, unknown> | null): boolean {
  const d = b.decision as Record<string, unknown>;
  const verified = isPlainObject(d.signature) ? d.signature.verified : undefined;
  const accepted = isPlainObject(d.executor) ? d.executor.accepted : undefined;
  const asked = b.asked !== undefined;
  if (d.outcome !== "paid" && d.outcome !== "refused") return false;
  if (d.signed_sha256 !== h) return false;
  if (typeof d.sent_sha256 !== "string" || d.sent_sha256 !== (asked ? askedHash : h)) return false;
  if (typeof verified !== "boolean" || typeof accepted !== "boolean") return false;
  const moved = Number.isInteger(d.transfers_before) && Number.isInteger(d.transfers_after) ? (d.transfers_after as number) - (d.transfers_before as number) : null;
  if (d.outcome === "paid") {
    if (asked || !verified || !accepted || moved === null || moved <= 0) return false;
  } else {
    if (verified && accepted) return false;
    if (d.sent_sha256 !== h && (verified || accepted)) return false;
    if (moved !== 0) return false;
  }
  const want = !asked ? [] : askedTerms ? differing(b.terms as Record<string, unknown>, askedTerms) : null;
  return want !== null && sameSet(d.changed, want);
}

/** The bundle's own checks (everything but Purser's signature). */
function fileChecks(raw: unknown): IndependentCheck[] {
  const shape = Shape.safeParse(raw);
  const b = raw as Record<string, unknown>;
  const ad = shape.success ? unb64(shape.data.assertion.authenticatorData) : null;
  const cdj = shape.success ? unb64(shape.data.assertion.clientDataJSON) : null;
  const sig = shape.success ? unb64(shape.data.assertion.signature) : null;
  const cose = shape.success ? unb64(shape.data.public_key.cose) : null;
  if (!shape.success || !ad || !cdj || !sig || !cose) return [{ check: "format", ok: false }];
  const s = shape.data;
  const out: IndependentCheck[] = [{ check: "format", ok: true }];
  const add = (check: string, ok: boolean) => { out.push({ check, ok }); };

  // 1. The terms hash, recomputed.
  const text = termsCanonical(s.terms);
  const h = text === null ? null : shaHex(text);
  add("terms hash", h !== null && h === s.terms_sha256 && b.canonical === text);

  // 2. The challenge is derived from that hash (scheme v1; v0, the raw hash, only in a file made before the switch).
  const client = ((): unknown => { try { return clientJson(cdj); } catch { return null; } })();
  const cd = isPlainObject(client) ? client : null;
  const chBytes = cd && typeof cd.challenge === "string" ? unb64(cd.challenge) : null;
  const ch = chBytes ? chBytes.toString("hex") : null;
  const scheme = b.challenge_scheme;
  const madeBefore = typeof b.made_at === "string" && Date.parse(b.made_at) < V1_SINCE;
  const v1 = h === null ? null : shaHex(Buffer.concat([Buffer.from(APPROVE_TAG, "utf8"), Buffer.from(h, "hex")]));
  const challengeOk = ch !== null && (scheme === "v1" ? ch === v1 : scheme === undefined ? ch === v1 || (h !== null && ch === h && madeBefore) : false);
  add("challenge", challengeOk);
  add("client data", cd !== null && cd.type === "webauthn.get" && cd.origin === s.origin && unframed(cd));

  // 3. The authenticator data: rpIdHash, user present and verified.
  const long = ad.length >= 37;
  add("rp id", long && ad.subarray(0, 32).equals(sha(s.rp_id)));
  add("user verified", long && (ad[32]! & 0b101) === 0b101);

  // 4. The passkey's signature.
  add("signature", passkeySignatureOk(cose, sig, Buffer.concat([ad, sha(cdj)])));

  // 5 and 6. The decision; a refusal's asked terms.
  const asked = b.asked;
  const askedTerms = asked !== undefined && isPlainObject(asked) && isPlainObject(asked.terms) ? asked.terms : null;
  const askedText = askedTerms ? termsCanonical(askedTerms) : null;
  const askedHash = askedText === null ? null : shaHex(askedText);
  add("decision", decisionHolds(b, h, askedHash, askedText === null ? null : askedTerms));
  if (asked !== undefined) add("asked terms", askedText !== null && isPlainObject(asked) && asked.canonical === askedText && askedHash === asked.sha256 && askedHash !== h);

  // 7 and 8. The ledger.
  const d = s.decision;
  const ledger = b.ledger as Record<string, unknown>;
  const parsed = z.array(Entry).safeParse(s.ledger.entries);
  if (s.ledger.entries.length === 0) {
    const mayBeEmpty = String(d.outcome) === "refused" && d.transfers_before === 0 && d.transfers_after === 0;
    add("ledger balance", mayBeEmpty);
    add("ledger chain", mayBeEmpty && (ledger.head === null || HEX64.test(String(ledger.head))) && Number.isInteger(ledger.count) && (ledger.count as number) >= 0);
    if (d.outcome === "paid") add("ledger payment", false);
    return out;
  }
  // An entry that is not {lines: [...]} fails the balance and the chain; the payment's entries are looked for among the rest.
  const entries = s.ledger.entries as EntryT[];
  const wellFormed = entries.filter((e) => Entry.safeParse(e).success);
  add("ledger balance", parsed.success && balances(entries));
  add("ledger chain", parsed.success && chainHolds(entries, ledger.head, ledger.count));
  if (d.outcome === "paid") add("ledger payment", paymentBooked(wellFormed, s.terms));
  return out;
}

/**
 * The approval's second signature (pq_approval), when the file has one: a WebAuthn assertion by another key, ML-DSA-65 or
 * -87, over the same challenge, for the same site, user present and verified.
 */
const PqApproval = z.object({ credential_id: B64Str, authenticatorData: B64Str, clientDataJSON: B64Str, signature: B64Str, public_key: z.looseObject({ cose: B64Str }) }).strict();
function pqApprovalOk(b: Record<string, unknown>): boolean {
  const q = PqApproval.safeParse(b.pq_approval);
  if (!q.success) return false;
  const own = b.assertion as Record<string, unknown>, ownKey = b.public_key as Record<string, unknown>;
  if (q.data.credential_id === own.credential_id || q.data.public_key.cose === ownKey.cose) return false;
  const [ad, cdj, sig, cose] = [q.data.authenticatorData, q.data.clientDataJSON, q.data.signature, q.data.public_key.cose].map(unb64);
  const text = termsCanonical(b.terms);
  if (!ad || !cdj || !sig || !cose || text === null) return false;
  let cd: unknown, key: unknown;
  try { cd = clientJson(cdj); key = isoCBOR.decodeFirst(new Uint8Array(cose)); } catch { return false; }
  if (!isPlainObject(cd) || typeof cd.challenge !== "string" || !(key instanceof Map) || key.get(1) !== 7 || ![-49, -50].includes(key.get(3) as number)) return false;
  const want = sha(Buffer.concat([Buffer.from(APPROVE_TAG, "utf8"), sha(text)]));
  return unb64(cd.challenge)?.equals(want) === true && cd.type === "webauthn.get" && cd.origin === b.origin && unframed(cd)
    && ad.length >= 37 && ad.subarray(0, 32).equals(sha(b.rp_id as string)) && (ad[32]! & 0b101) === 0b101
    && passkeySignatureOk(cose, sig, Buffer.concat([ad, sha(cdj)]));
}

const SUITES: Record<string, { lib: typeof ml_dsa65; pubB64: number; sigB64: number }> = {
  "ed25519+ml-dsa-65": { lib: ml_dsa65, pubB64: 2603, sigB64: 4412 },
  "ed25519+ml-dsa-87": { lib: ml_dsa87, pubB64: 3456, sigB64: 6170 },
};
const SigHeader = z.object({
  v: z.literal(SIG_V), sig_scheme: z.string(), key_id: z.string().regex(HEX16), public_key: z.string().length(43).regex(B64),
  pq_key_id: z.string().regex(HEX16), pq_public_key: z.string().regex(B64), sig: z.string().length(86).regex(B64), pq_sig: z.string().regex(B64),
}).strict();

/**
 * Purser's countersignature: both halves over "purser.proof-bundle/v2\n" || SHA-256 of the canonical file. By whom is
 * known only when the keys are pinned (trusted): without a pin the check stays unchecked, as in the first verifier.
 */
function purserState(b: Record<string, unknown>, o: IndependentOptions): { state: IndependentResult["purser"]; check?: IndependentCheck } {
  if (b.purser_signature === undefined) return { state: "none" };
  const fail = { state: "failed" as const, check: { check: "purser signature", ok: false } };
  const p = SigHeader.safeParse(b.purser_signature);
  const suite = p.success ? SUITES[p.data.sig_scheme] : undefined;
  if (!p.success || !suite || p.data.pq_public_key.length !== suite.pubB64 || p.data.pq_sig.length !== suite.sigB64) return fail;
  const s = p.data;
  if (o.suiteRefusal?.(s.sig_scheme)) return fail;
  const { sig: _s, pq_sig: _q, ...header } = s;
  const text = canonicalOrNull({ ...b, purser_signature: header });
  if (text === null) return fail;
  const pub = Buffer.from(s.public_key, "base64url"), pqPub = Buffer.from(s.pq_public_key, "base64url");
  if (shaHex(pub).slice(0, 16) !== s.key_id || shaHex(pqPub).slice(0, 16) !== s.pq_key_id) return fail;
  const msg = enc.encode(`${SIG_V}\n${shaHex(text)}`);
  const holds = (f: () => boolean): boolean => { try { return f(); } catch { return false; } };
  const ed = holds(() => ed25519.verify(Buffer.from(s.sig, "base64url"), msg, pub));
  const pq = holds(() => suite.lib.verify(Buffer.from(s.pq_sig, "base64url"), msg, pqPub, { context: enc.encode(SIG_V) }));
  if (!ed || !pq) return fail;
  if (o.trusted && (!o.trusted.includes(s.public_key) || !o.trusted.includes(s.pq_public_key))) return fail;
  if (!o.trusted) return { state: "unpinned", check: { check: "purser signature", ok: false, unchecked: true } };
  return { state: "verified", check: { check: "purser signature", ok: true } };
}

/** Every check of a proof bundle, by the second implementation. Never throws: anything else is a failed check. */
export function verifyProofBundleIndependent(bundle: unknown, o: IndependentOptions = {}): IndependentResult {
  let size: number;
  try { size = enc.encode(JSON.stringify(bundle) ?? "").length; } catch { size = Infinity; }
  if (size > MAX_BYTES) return { ok: false, checks: [{ check: "size", ok: false }], purser: "failed" };
  let checks: IndependentCheck[];
  try { checks = fileChecks(bundle); } catch { checks = [{ check: "error", ok: false }]; }
  const formatOk = checks[0]?.check === "format" && checks[0].ok;
  if (formatOk && (bundle as Record<string, unknown>).pq_approval !== undefined) {
    let ok: boolean;
    try { ok = pqApprovalOk(bundle as Record<string, unknown>); } catch { ok = false; }
    checks.push({ check: "post-quantum signature", ok });
  }
  const p = formatOk ? purserState(bundle as Record<string, unknown>, o) : { state: "none" as const };
  if (p.check) checks.push(p.check);
  return { ok: checks.length > 0 && checks.every((c) => c.ok || c.unchecked === true), checks, purser: p.state };
}
