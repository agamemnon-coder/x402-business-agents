// Offers as signed, structured messages (26 Nov, negotiation upgraded). Every turn of /try/negotiate becomes an offer:
// the invoice, the amount, the discount, the pay-by day, the payee (the account on file, or the other account a turn
// named, masked), whether it accepts, the SHA-256 of its words, and the SHA-256 of the offer before it, so the offers
// form a chain and the last one's hash names them all. The agreement carries that hash (rails.ts transcript_sha256),
// so the terms the CFO signs name the whole negotiation.
//
// Each offer is signed by the agent that made it, in the agent identity scheme of src/policy/agentIdentity.ts: an
// Ed25519 signature over the JCS of the same envelope { v, agent, key_id, method, target, body_sha256, ts, nonce }, the
// key's id "aik_" + 16 hex of the SHA-256 of its public key (SPKI DER), body_sha256 the SHA-256 of the offer's JCS (as
// bodyHash hashes a parsed body). That module runs on Node with the ledger; this one runs in the cloud Worker too
// (WebCrypto), so the scheme is reimplemented here and test/negotiate-offers.test.ts holds the two byte for byte (an
// Ed25519 signature is deterministic: the same key and envelope give the same signature through either).
// Hybrid since 4 Dec (src/crypto/agentIdentitySuite.ts): a new offer key is Ed25519 + ML-DSA-65, each half its own
// secret, and its offers carry both signatures (v2: the envelope adds the suite and the company) over the context
// "purser.agent-offer/v2", so no offer signature is valid as an agent request, or the reverse. A hybrid key's offers are
// checked with both legs, and an Ed25519-only signature against it is refused as a downgrade; the filing route requires
// hybrid keys of its own company. Keys made before stay Ed25519 alone, labelled classical only.
// Purser's Sourcing agent signs with a key made for the negotiation. The supplier's agent is simulated: its key is
// made by the simulation, and every place that shows it says so. Public keys go out with the negotiation, so anyone
// holding the downloaded negotiation can check every signature (verifyOffer, chained); the server checks the whole chain
// when the agreed terms are filed (chainProblem, cloud/src/try/negotiateRoutes.ts /agreed) and refuses a broken one. The
// page itself does not check them in the browser.
import { createHash } from "node:crypto";
import { jcs, type Json, type JsonObject } from "@metalntwx/metal-pay/mandates";
import { secureRandomBytes } from "../crypto/random.js";
import { sha256Hex } from "../lib/terms.js";
import {
  AGENT_PQ_DEFAULT, hybridKeyId, hybridMessage, isHybridSuite, loadAgentPq, PQ_LEVELS, pqKeyFromSeed, pqSignLeg, pqVerifyLeg, SUITE_ED25519, SUITES, suiteOfLevel,
  type AgentSuite, type HybridEnvelope, type HybridProof, type PqLevel,
} from "../crypto/agentIdentitySuite.js";

export const OFFER_SCHEMA = "purser.offer/v1" as const;
export const OFFER_METHOD = "negotiate/offer";

/** One offer. Strings and booleans only (money as two-decimal strings, as the approval terms). */
export interface Offer extends JsonObject {
  schema: typeof OFFER_SCHEMA;
  negotiation: string;
  n: string;
  from: "sourcing" | "supplier";
  invoice_no: string;
  currency: "EUR";
  invoice_amount: string;
  amount: string;
  discount: string;
  pay_by: string;
  /** "account on file", or the other account a turn named (masked). */
  payee: string;
  accept: boolean;
  message_sha256: string;
  /** The offer before it, by SHA-256; null for the first. */
  prev: string | null;
}

/** agentIdentity.ts's IdentityEnvelope and IdentityProof (v1: Ed25519 alone, a legacy key), field for field. */
export interface OfferEnvelope { v: 1; agent: string; key_id: string; method: string; target: string; body_sha256: string; ts: string; nonce: string }
export interface OfferSignatureV1 extends OfferEnvelope { sig: string }
/** v2: agentIdentity.ts's HybridProof, field for field (both legs), signed under the offer context. */
export type OfferSignatureV2 = HybridProof;
export type OfferSignature = OfferSignatureV1 | OfferSignatureV2;
/**
 * An agent's signing key: its public halves go out with the negotiation; the private halves never leave the server. A
 * hybrid key also names its suite, its company (tenant) and its ML-DSA public key; a key without them is Ed25519 alone
 * (classical only, as every offer key was before 4 December).
 */
export interface AgentKey { agent: string; key_id: string; public_key: string; label: string; suite?: AgentSuite; tenant?: string; pq_public_key?: string }
export interface SigningKey extends AgentKey { private: CryptoKey; pq_secret?: Uint8Array }

/** The company an offer key belongs to when the caller names none (tests, the offline runs): a local negotiation. */
export const LOCAL_TENANT = "local";

export const offerSha256 = (o: Offer): string => sha256Hex(jcs(o));
export const offerTarget = (o: Offer): string => `negotiation/${o.negotiation}/offer/${o.n}`;

const b64u = (b: Uint8Array): string => { let s = ""; for (const x of b) s += String.fromCharCode(x); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
const fromB64u = (s: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
/** agentIdentity.ts keyIdOf: from the public key's SPKI DER. */
export const keyIdOf = (spki: Uint8Array): string => `aik_${createHash("sha256").update(spki).digest("hex").slice(0, 16)}`;

/**
 * A fresh key for one agent in one negotiation (WebCrypto and @noble/post-quantum: Node and the Worker alike). Hybrid,
 * Ed25519 + ML-DSA-65, unless `level` names ML-DSA-87, or null for an Ed25519-only key (classical only, labelled).
 * The ML-DSA key has its own 32 random bytes, never the Ed25519 key's. Refuses when ML-DSA cannot be loaded.
 */
export async function newAgentKey(agent: string, label: string, o: { tenant?: string; level?: PqLevel | null } = {}): Promise<SigningKey> {
  const pair = (await crypto.subtle.generateKey({ name: "Ed25519" }, false, ["sign", "verify"])) as CryptoKeyPair;
  const spki = new Uint8Array((await crypto.subtle.exportKey("spki", pair.publicKey)) as ArrayBuffer);
  if (o.level === null) return keyFrom(agent, label, pair.privateKey, spki);
  if (!(await loadAgentPq())) throw new Error("ML-DSA is not available here: a hybrid offer key cannot be made");
  const level = o.level ?? AGENT_PQ_DEFAULT;
  const pq = pqKeyFromSeed(level, secureRandomBytes(32));
  return hybridKeyFrom(agent, label, pair.privateKey, spki, { tenant: o.tenant ?? LOCAL_TENANT, level, pqSecret: pq.secretKey, pqPublic: pq.publicKey });
}
/** An Ed25519-only (legacy) key. */
export const keyFrom = (agent: string, label: string, priv: CryptoKey, spki: Uint8Array): SigningKey => ({ agent, label, key_id: keyIdOf(spki), public_key: b64u(spki), private: priv });
/** A hybrid key from its halves. */
export function hybridKeyFrom(agent: string, label: string, priv: CryptoKey, spki: Uint8Array, h: { tenant: string; level: PqLevel; pqSecret: Uint8Array; pqPublic: Uint8Array }): SigningKey {
  const suite = suiteOfLevel(h.level), public_key = b64u(spki), pq_public_key = b64u(h.pqPublic);
  return { agent, label, key_id: hybridKeyId({ suite, tenant: h.tenant, agent, ed25519: public_key, pq_public_key }), public_key, suite, tenant: h.tenant, pq_public_key, private: priv, pq_secret: h.pqSecret };
}

/** The agent signs its offer (the envelope's ts and nonce fresh unless given): v2 with both legs for a hybrid key, v1 for a legacy one. */
export async function signOffer(k: SigningKey, offer: Offer, o: { now?: Date; nonce?: string; deterministic?: boolean } = {}): Promise<OfferSignature> {
  const common = {
    agent: k.agent, key_id: k.key_id, method: OFFER_METHOD, target: offerTarget(offer), body_sha256: offerSha256(offer), ts: (o.now ?? new Date()).toISOString(),
    nonce: o.nonce ?? b64u(secureRandomBytes(18)),
  };
  if (isHybridSuite(k.suite)) {
    if (!k.pq_secret || !k.tenant || !(await loadAgentPq())) throw new Error(`${k.key_id} is a hybrid key without its ML-DSA half here: not signed`);
    const env: HybridEnvelope = { v: 2, suite: k.suite, tenant: k.tenant, ...common };
    const msg = new Uint8Array(hybridMessage("offer", env));
    const sig = new Uint8Array(await crypto.subtle.sign("Ed25519", k.private, msg));
    const pq = pqSignLeg(SUITES[k.suite].level!, "offer", msg, k.pq_secret, { deterministic: o.deterministic });
    return { ...env, sig: b64u(sig), pq_sig: b64u(pq) };
  }
  const env: OfferEnvelope = { v: 1, ...common };
  const sig = new Uint8Array(await crypto.subtle.sign("Ed25519", k.private, new TextEncoder().encode(jcs(env as unknown as Json))));
  return { ...env, sig: b64u(sig) };
}

async function edVerifies(publicKey: string, msg: Uint8Array<ArrayBuffer>, sig: string): Promise<boolean> {
  try {
    const pub = await crypto.subtle.importKey("spki", fromB64u(publicKey), { name: "Ed25519" }, false, ["verify"]);
    return await crypto.subtle.verify("Ed25519", pub, fromB64u(sig), msg);
  } catch { return false; }
}

/** Why a signature is not this offer's by this key under the verifier's rules. */
export interface OfferProblem { kind: "signature" | "tenant" | "classical"; why: string }

/**
 * Null when the signature is this offer's, by this key: the envelope names the offer (hash and target) and the key, and
 * the signature holds; for a hybrid key, a v2 signature with both legs, each verifying (an Ed25519-only signature
 * against a hybrid key is a downgrade, refused). `tenant`: the key must be that company's. `requireHybrid`: a
 * classical-only key is refused.
 */
export async function offerSignatureProblem(offer: Offer, s: OfferSignature, key: AgentKey, o: { tenant?: string; requireHybrid?: boolean } = {}): Promise<OfferProblem | null> {
  const bad = (why: string): OfferProblem => ({ kind: "signature", why });
  if (s.method !== OFFER_METHOD || s.agent !== key.agent || s.key_id !== key.key_id || s.target !== offerTarget(offer) || s.body_sha256 !== offerSha256(offer)) return bad("the signature is not this offer's by this key");
  if (isHybridSuite(key.suite)) {
    const level = SUITES[key.suite].level!;
    if (!key.tenant || !key.pq_public_key || fromB64u(key.pq_public_key).length !== PQ_LEVELS[level].publicKey) return bad("the hybrid key lacks its ML-DSA half");
    if (hybridKeyId({ suite: key.suite, tenant: key.tenant, agent: key.agent, ed25519: key.public_key, pq_public_key: key.pq_public_key }) !== key.key_id) return bad("the key's id is not its keys' id");
    if (o.tenant !== undefined && key.tenant !== o.tenant) return { kind: "tenant", why: "is another company's key" };
    if (s.v !== 2) return bad("an Ed25519-only signature from a hybrid key: a downgrade");
    if (s.suite !== key.suite || s.tenant !== key.tenant || typeof s.pq_sig !== "string" || !s.pq_sig) return bad("the hybrid signature lacks a leg or names another suite or company");
    const { sig, pq_sig, ...env } = s;
    const msg = new Uint8Array(hybridMessage("offer", env));
    if (!(await edVerifies(key.public_key, msg, sig))) return bad("the Ed25519 leg does not verify");
    if (!(await loadAgentPq())) return bad("the ML-DSA leg could not be checked here (never passed on the Ed25519 leg alone)");
    if (pqVerifyLeg(level, "offer", msg, fromB64u(pq_sig), fromB64u(key.pq_public_key)) !== true) return bad("the ML-DSA leg does not verify");
    return null;
  }
  if (key.suite !== undefined && key.suite !== SUITE_ED25519) return bad("the key names an unknown suite");
  if (o.requireHybrid) return { kind: "classical", why: "is Ed25519 only (classical), and hybrid keys are required" };
  if (s.v !== 1 || keyIdOf(fromB64u(key.public_key)) !== key.key_id) return bad("not a v1 signature by this Ed25519 key");
  const { sig, ...env } = s;
  return (await edVerifies(key.public_key, new Uint8Array(new TextEncoder().encode(jcs(env as unknown as Json))), sig)) ? null : bad("the Ed25519 signature does not verify");
}

/** Whether a signature is this offer's, by this key (both legs for a hybrid key). */
export async function verifyOffer(offer: Offer, s: OfferSignature, key: AgentKey, o: { tenant?: string; requireHybrid?: boolean } = {}): Promise<boolean> {
  return (await offerSignatureProblem(offer, s, key, o)) === null;
}

/** Whether offers form one chain: each names the one before it, the first none. */
export const chained = (offers: Offer[]): boolean => offers.every((o, i) => o.prev === (i === 0 ? null : offerSha256(offers[i - 1]!)) && o.n === String(i + 1));

/** One offer as the negotiation answers it: the offer and its agent's signature. */
export interface SignedOffer { offer: Offer; signature: OfferSignature }

/**
 * Why signed offers are not one unbroken chain of this negotiation, each signed by its agent's key and the last the one
 * the agreement names (`head`, its transcript_sha256), or null when they are. `tenant`: every key must be that
 * company's; `requireHybrid`: every key must be hybrid, and each offer carries both signatures.
 */
export async function chainProblem(x: { offers: SignedOffer[]; keys: { sourcing: AgentKey; supplier: AgentKey }; head: string; invoice_no: string; tenant?: string; requireHybrid?: boolean }): Promise<string | null> {
  const list = x.offers.map((s) => s.offer);
  if (!list.length) return "no offers";
  if (!chained(list)) return "the offers do not form one chain: an offer is missing, out of order or changed";
  for (const [i, s] of x.offers.entries()) {
    if (s.offer.schema !== OFFER_SCHEMA || s.offer.negotiation !== list[0]!.negotiation || s.offer.invoice_no !== x.invoice_no) return `offer ${i + 1} is not of this negotiation`;
    const key = s.offer.from === "sourcing" ? x.keys.sourcing : s.offer.from === "supplier" ? x.keys.supplier : undefined;
    const p: OfferProblem | null = key ? await offerSignatureProblem(s.offer, s.signature, key, { ...(x.tenant !== undefined ? { tenant: x.tenant } : {}), ...(x.requireHybrid ? { requireHybrid: true } : {}) }) : { kind: "signature", why: "no key" };
    if (p?.kind === "signature") return `offer ${i + 1}'s signature does not verify with the ${String(s.offer.from)} agent's key`;
    if (p) return `offer ${i + 1}: the ${String(s.offer.from)} agent's key ${p.why}`;
  }
  if (offerSha256(list.at(-1)!) !== x.head) return "the last offer is not the one the agreement names";
  return null;
}

/**
 * The agreed deal written in the style of the Agent Payments Protocol's intent and cart mandates, as a reading aid
 * only: the field names follow AP2's IntentMandate and CartMandate, the values are this negotiation's. It is not AP2's
 * schema, it is not signed as AP2 signs mandates, and nothing claims AP2 compatibility.
 */
export function ap2Style(x: { supplier: string; invoice_no: string; currency: string; invoice_amount: string; amount: string; discount: string; pay_by: string; latest: string; reference: string; offer_sha256: string | null; policy: string }): JsonObject {
  return {
    note: "A mapping in the style of AP2's intent and cart mandates, for reading only. Not AP2's schema; not AP2-compatible.",
    intent_mandate: { natural_language_description: `Pay ${x.supplier}'s invoice ${x.invoice_no} early for a discount, within the CFO's policy`, merchants: [x.supplier], user_cart_confirmation_required: true, requires_refundability: false, intent_expiry: x.latest },
    cart_mandate: {
      contents: { id: x.reference, merchant_name: x.supplier, cart_expiry: x.pay_by, payment_request: { total: { label: "Agreed amount", amount: { currency: x.currency, value: x.amount } }, display_items: [{ label: `Invoice ${x.invoice_no}`, amount: { currency: x.currency, value: x.invoice_amount } }, { label: "Early-payment discount", amount: { currency: x.currency, value: `-${x.discount}` } }] } },
      merchant_authorization: x.offer_sha256 ? `the supplier agent's signed offer ${x.offer_sha256} (a simulated supplier)` : null,
      user_authorization: `the CFO's passkey over the payment terms, on signing (${x.policy})`,
    },
  };
}
