// Composite signatures for Purser Cloud's own records (12 Dec 2026; docs/security/post-quantum.md, "Purser Cloud's own
// records"): Ed25519 AND ML-DSA-65 (FIPS 204) over the same bytes, and a record counts only when BOTH verify. A forger
// who can make Ed25519 signatures (a large quantum computer running Shor's algorithm, one day) still has to forge
// ML-DSA-65; a flaw in the young ML-DSA (or in this library) still leaves Ed25519 to forge. A record with one of the two
// signatures stripped is refused, never read as "the other one was enough" (no downgrade).
//
// What signs this way (each under its own context, so a signature over one kind of record is never valid as another):
//   exportManifest      the manifest of a company's staged export, its archive (cloud/src/exports.ts)
//   securityCheckpoint  a checkpoint over a company's security events, chained to the one before (cloud/src/securityCheckpoints.ts)
//   webhook             an outbound webhook's body (cloud/src/monitor.ts): its ML-DSA-65 half rides beside the HMAC, so
//                       a customer can check either; Ed25519 is not sent there (the HMAC is the classical check)
//
// The key: one 32-byte seed per company and purpose (cloud/src/pqSigning.ts derives it from a Worker secret); the Ed25519
// and ML-DSA-65 seeds are derived apart from it with HKDF-SHA256, as the sync channel's keys are
// (src/crypto/pqChannelRequest.ts). Ed25519 signs the context's name, a newline and the message (Ed25519 has no context
// of its own); ML-DSA-65 signs the message under the context (FIPS 204's ctx), hedged (randomised), Ed25519 deterministically.
//
// Nothing here throws on a bad input when verifying: a signature, key or record that is not well formed is a refusal
// with a code, which the callers and the verifier CLI print (src/cli/verifyCloudExport.ts).
import { createHash, hkdfSync } from "node:crypto";
import { ed25519 } from "@noble/curves/ed25519.js";
import type * as MlDsa from "@noble/post-quantum/ml-dsa.js";

// ML-DSA-65 is loaded lazily (12 Dec 2026), as the audit's hybrid checkpoints load it (src/audit/pq.ts): a Worker
// evaluates it only when it signs or checks a composite record. The Cloud Worker awaits loadCompositePq() when its
// checkpoint secret is set (cloud/src/worker.ts); in Node it is required synchronously the first time it is needed.
// Without it, signing throws and checking refuses: never a pass (test/passkey-pq.test.ts holds the import dynamic).
type MlDsa65 = typeof MlDsa.ml_dsa65;
let dsaLib: MlDsa65 | null = null;
/** Loads ML-DSA-65 (a dynamic import). True when it is there. */
export async function loadCompositePq(): Promise<boolean> {
  if (dsaLib) return true;
  try { dsaLib = (await import("@noble/post-quantum/ml-dsa.js")).ml_dsa65; } catch { return false; }
  return true;
}
function ml_dsa(): MlDsa65 {
  if (dsaLib) return dsaLib;
  const p = (globalThis as { process?: { getBuiltinModule?: (id: string) => unknown } }).process;
  const mod = p?.getBuiltinModule?.("node:module") as { createRequire?: (from: string) => (id: string) => { ml_dsa65: MlDsa65 } } | undefined;
  if (mod?.createRequire && typeof import.meta.url === "string") dsaLib = mod.createRequire(import.meta.url)("@noble/post-quantum/ml-dsa.js").ml_dsa65;
  if (!dsaLib) throw new Error("ML-DSA-65 is not loaded here: await loadCompositePq() first");
  return dsaLib;
}

/** The scheme every composite record names inside what both keys sign. */
export const COMPOSITE_SCHEME = "ed25519+ml-dsa-65" as const;
/** The FIPS 204 context (and Ed25519's prefix) of each kind of record. */
export const COMPOSITE_CONTEXT = {
  exportManifest: "purser.cloud-export-manifest/v1",
  securityCheckpoint: "purser.cloud-security-checkpoint/v1",
  webhook: "purser.cloud-webhook/v1",
  // 12 Dec 2026, agent passports (src/agentpass/passport.ts): the company's signature on a passport, an agent's on its
  // spend request, the company's on an agent-to-agent receipt and on a Know-Your-Agent card. Each its own context, so
  // no signature made for one is ever taken as another.
  agentPassport: "purser.agent-passport/v1",
  agentSpend: "purser.agent-spend/v1",
  agentReceipt: "purser.agent-receipt/v1",
  agentKya: "purser.agent-kya/v1",
  // 20 Dec 2026 (src/agentpass/delegation.ts, vc.ts): a parent agent's signature on a sub-passport it delegates, an
  // agent's on a non-money action request, the company's on its status list of revoked passports.
  agentDelegation: "purser.agent-delegation/v1",
  agentAction: "purser.agent-action/v1",
  agentStatusList: "purser.agent-status-list/v1",
  // The company's statement that a credential's status sits at this index of this list: the link a holder cannot move.
  agentStatusEntry: "purser.agent-status-entry/v1",
  // The key before names the one after it (cloud/src/pqSigning.ts, 26 Dec 2026).
  keyHandOver: "purser.cloud-key-hand-over/v1",
} as const;
export type CompositePurpose = keyof typeof COMPOSITE_CONTEXT;
const SALT = "purser.cloud-composite/v1";

const enc = new TextEncoder();
const B64U = /^[A-Za-z0-9_-]+$/;
const toB64u = (b: Uint8Array) => Buffer.from(b).toString("base64url");
const fromB64u = (s: string) => new Uint8Array(Buffer.from(s, "base64url"));
/** Raw sizes, and their base64url lengths without padding. */
const SIZES = { edPub: 32, edSig: 64, mlPub: 1952, mlSig: 3309 } as const;
const b64Len = (n: number) => Math.ceil((n * 4) / 3);

/** A composite public key: both halves, base64url, and its id (16 hex of SHA-256 over both raw halves). */
export interface CompositeKey { scheme: typeof COMPOSITE_SCHEME; key_id: string; ed25519: string; ml_dsa_65: string }
/** The two signatures over one message, base64url. */
export interface CompositeSignature { ed25519: string; ml_dsa_65: string }
export interface CompositeSigner extends CompositeKey {
  sign(purpose: CompositePurpose, message: Uint8Array): CompositeSignature;
  /** ML-DSA-65 alone (the webhook's header): never used where a composite record is expected. */
  signMlDsa(purpose: CompositePurpose, message: Uint8Array): string;
  /** The ML-DSA-65 key's own id: 16 hex of SHA-256 over its raw public key. */
  ml_dsa_key_id: string;
  /**
   * The Ed25519 half alone over a W3C Data Integrity hash (20 Dec 2026, src/crypto/dataIntegrity.ts eddsa-jcs-2022):
   * exactly 64 bytes, SHA-256(proof config) ‖ SHA-256(document). Refused for anything else, and for bytes that begin
   * "purser." as every composite message's Ed25519 input does (its context and a newline): the two sets of messages are
   * disjoint by construction, so a standard proof's signature is never a composite record's, nor the other way round.
   */
  signDataIntegrity(hashData: Uint8Array): Uint8Array;
}

const sha256Hex = (...parts: Uint8Array[]) => { const h = createHash("sha256"); for (const p of parts) h.update(p); return h.digest("hex"); };
/** The id of a composite key: the first 16 hex of SHA-256(raw Ed25519 public ‖ raw ML-DSA-65 public). */
export const compositeKeyId = (k: { ed25519: string; ml_dsa_65: string }): string => sha256Hex(fromB64u(k.ed25519), fromB64u(k.ml_dsa_65)).slice(0, 16);
/** The id of an ML-DSA-65 public key alone (base64url): the first 16 hex of SHA-256 over it. */
export const mlDsaKeyId = (publicKey: string): string => sha256Hex(fromB64u(publicKey)).slice(0, 16);

const edMessage = (purpose: CompositePurpose, message: Uint8Array) => {
  const head = enc.encode(`${COMPOSITE_CONTEXT[purpose]}\n`);
  const m = new Uint8Array(head.length + message.length);
  m.set(head);
  m.set(message, head.length);
  return m;
};

/**
 * A composite signer from a 32-byte seed: Ed25519 and ML-DSA-65 seeds derived apart (HKDF-SHA256). `mlSeed`: the ML-DSA
 * half from a seed of its own instead, so that who holds the first seed does not hold both halves.
 */
export function compositeSigner(seed: Uint8Array, mlSeed?: Uint8Array): CompositeSigner {
  if (seed.length !== 32 || (mlSeed && mlSeed.length !== 32)) throw new Error("a composite key's seed is 32 bytes");
  const edSeed = new Uint8Array(hkdfSync("sha256", seed, SALT, "ed25519", 32));
  const ml = ml_dsa().keygen(mlSeed ?? new Uint8Array(hkdfSync("sha256", seed, SALT, "ml-dsa-65", 32)));
  const pub = { ed25519: toB64u(ed25519.getPublicKey(edSeed)), ml_dsa_65: toB64u(ml.publicKey) };
  // Hedged ML-DSA (FIPS 204's default: fresh randomness mixed in), as nothing here needs the same bytes twice; it keeps
  // a fault or side channel on a repeated signing from leaking the key. Ed25519 stays deterministic (RFC 8032).
  const mlSign = (purpose: CompositePurpose, m: Uint8Array) => toB64u(ml_dsa().sign(m, ml.secretKey, { context: enc.encode(COMPOSITE_CONTEXT[purpose]) }));
  return {
    scheme: COMPOSITE_SCHEME, key_id: compositeKeyId(pub), ...pub, ml_dsa_key_id: mlDsaKeyId(pub.ml_dsa_65),
    sign: (purpose, m) => ({ ed25519: toB64u(ed25519.sign(edMessage(purpose, m), edSeed)), ml_dsa_65: mlSign(purpose, m) }),
    signMlDsa: mlSign,
    signDataIntegrity: (hashData) => {
      if (!(hashData instanceof Uint8Array) || hashData.length !== DATA_INTEGRITY_HASH_BYTES || startsWith(hashData, COMPOSITE_PREFIX)) throw new Error("the Ed25519 half signs a Data Integrity hash alone: 64 bytes, never a Purser context");
      return ed25519.sign(hashData, edSeed);
    },
  };
}

/** A W3C Data Integrity hash (eddsa-jcs-2022): two SHA-256 digests. */
const DATA_INTEGRITY_HASH_BYTES = 64;
/** What every composite message's Ed25519 input starts with: each context is "purser.<kind>/v1". */
const COMPOSITE_PREFIX = enc.encode("purser.");
const startsWith = (b: Uint8Array, head: Uint8Array) => head.every((x, i) => b[i] === x);

/** Only the public half of a signer, as it is published and named inside a record. */
export const publicOf = (s: CompositeKey): CompositeKey => ({ scheme: s.scheme, key_id: s.key_id, ed25519: s.ed25519, ml_dsa_65: s.ml_dsa_65 });

export type CompositeRefusal = "bad_key" | "scheme" | "missing_ed25519" | "missing_ml_dsa_65" | "bad_ed25519" | "bad_ml_dsa_65" | "not_pinned";
export type CompositeCheck = { ok: true; key_id: string } | { ok: false; code: CompositeRefusal; why: string };

const isB64 = (v: unknown, raw: number): v is string => typeof v === "string" && v.length === b64Len(raw) && B64U.test(v);

/** Whether a value is a well-formed composite public key (both halves of the right size, its id matching them). */
export function isCompositeKey(k: unknown): k is CompositeKey {
  if (!k || typeof k !== "object") return false;
  const o = k as Record<string, unknown>;
  if (o.scheme !== COMPOSITE_SCHEME || !isB64(o.ed25519, SIZES.edPub) || !isB64(o.ml_dsa_65, SIZES.mlPub)) return false;
  return o.key_id === compositeKeyId({ ed25519: o.ed25519, ml_dsa_65: o.ml_dsa_65 });
}

/**
 * Both signatures over `message` with the key named, and (when `pinned` is given) that key is the pinned one. A missing
 * half is its own refusal (missing_ed25519, missing_ml_dsa_65): one signature is never enough. Never throws.
 */
export function verifyComposite(purpose: CompositePurpose, message: Uint8Array, key: unknown, sig: unknown, pinned?: { ed25519: string; ml_dsa_65: string } | null): CompositeCheck {
  if (!isCompositeKey(key)) {
    const s = key && typeof key === "object" ? (key as { scheme?: unknown }).scheme : undefined;
    return s !== undefined && s !== COMPOSITE_SCHEME
      ? { ok: false, code: "scheme", why: `the record is signed with ${JSON.stringify(s).slice(0, 60)}, not ${COMPOSITE_SCHEME}: refused (no downgrade)` }
      : { ok: false, code: "bad_key", why: "the record names no well-formed Ed25519 + ML-DSA-65 key (a half missing, the wrong size, or its key_id does not match)" };
  }
  if (pinned && (pinned.ed25519 !== key.ed25519 || pinned.ml_dsa_65 !== key.ml_dsa_65)) {
    return { ok: false, code: "not_pinned", why: `signed by key ${key.key_id}, not by the pinned key ${(() => { try { return compositeKeyId(pinned); } catch { return "?"; } })()}` };
  }
  const s = sig && typeof sig === "object" ? sig as Record<string, unknown> : {};
  if (s.ed25519 === undefined || s.ed25519 === null || s.ed25519 === "") return { ok: false, code: "missing_ed25519", why: "the Ed25519 signature is missing: both signatures are required" };
  if (s.ml_dsa_65 === undefined || s.ml_dsa_65 === null || s.ml_dsa_65 === "") return { ok: false, code: "missing_ml_dsa_65", why: "the ML-DSA-65 signature is missing: both signatures are required (a record with its post-quantum half stripped is refused)" };
  let edOk: boolean;
  try { edOk = isB64(s.ed25519, SIZES.edSig) && ed25519.verify(fromB64u(s.ed25519), edMessage(purpose, message), fromB64u(key.ed25519)); } catch { edOk = false; }
  if (!edOk) return { ok: false, code: "bad_ed25519", why: `Ed25519 does not verify with key ${key.key_id}: the record or the signature was changed` };
  let mlOk: boolean;
  try { mlOk = isB64(s.ml_dsa_65, SIZES.mlSig) && ml_dsa().verify(fromB64u(s.ml_dsa_65), message, fromB64u(key.ml_dsa_65), { context: enc.encode(COMPOSITE_CONTEXT[purpose]) }); } catch { mlOk = false; }
  if (!mlOk) return { ok: false, code: "bad_ml_dsa_65", why: `Ed25519 verifies, but ML-DSA-65 does not verify with key ${key.key_id}: the record or a signature was changed` };
  return { ok: true, key_id: key.key_id };
}

// --- The webhook's post-quantum header ----------------------------------------------------------------------------

/** The header an outbound webhook carries beside x-purser-signature (the HMAC). */
export const WEBHOOK_PQ_HEADER = "x-purser-signature-pq";
/** How old a webhook's t may be when a receiver checks it (the HMAC's advice: a few minutes). */
export const WEBHOOK_TOLERANCE_SEC = 300;

/** The header's value: t=<unix seconds>,kid=<16 hex>,ml-dsa-65=<base64url signature over `${t}.${body}`>. */
export function webhookPqHeader(signer: CompositeSigner, t: number, body: string): string {
  return `t=${t},kid=${signer.ml_dsa_key_id},ml-dsa-65=${signer.signMlDsa("webhook", enc.encode(`${t}.${body}`))}`;
}

export type WebhookPqCheck = { ok: true; t: number } | { ok: false; code: "malformed" | "unknown_key" | "stale" | "bad_signature"; why: string };

/**
 * A receiver's check of x-purser-signature-pq: the header well formed, its kid the published key's, t within
 * `toleranceSec` of now, and ML-DSA-65 over `${t}.${raw body}` under the context purser.cloud-webhook/v1. Never throws.
 */
export function verifyWebhookPq(o: { header: string | null | undefined; body: string; publicKey: string; now?: Date; toleranceSec?: number }): WebhookPqCheck {
  const m = /^t=(\d{1,12}),kid=([0-9a-f]{16}),ml-dsa-65=([A-Za-z0-9_-]+)$/.exec(o.header ?? "");
  if (!m) return { ok: false, code: "malformed", why: `no well-formed ${WEBHOOK_PQ_HEADER} header (t=<seconds>,kid=<16 hex>,ml-dsa-65=<base64url>)` };
  const [, ts, kid, sig] = m as unknown as [string, string, string, string];
  if (!isB64(o.publicKey, SIZES.mlPub) || kid !== mlDsaKeyId(o.publicKey)) return { ok: false, code: "unknown_key", why: `signed by key ${kid}, not by the published key you pass` };
  const t = Number(ts);
  const now = Math.floor((o.now ?? new Date()).getTime() / 1000);
  if (Math.abs(now - t) > (o.toleranceSec ?? WEBHOOK_TOLERANCE_SEC)) return { ok: false, code: "stale", why: `t=${t} is more than ${o.toleranceSec ?? WEBHOOK_TOLERANCE_SEC} seconds from now: refused (a replay)` };
  let ok: boolean;
  try { ok = isB64(sig, SIZES.mlSig) && ml_dsa().verify(fromB64u(sig), enc.encode(`${t}.${o.body}`), fromB64u(o.publicKey), { context: enc.encode(COMPOSITE_CONTEXT.webhook) }); } catch { ok = false; }
  return ok ? { ok: true, t } : { ok: false, code: "bad_signature", why: "ML-DSA-65 does not verify over t and the body: the body or the header was changed" };
}
