// AP2 mandate chains for Purser's payments (docs/security/agent-attestation.md has the design and the field mapping).
//
// Source: Google's Agent Payments Protocol, https://github.com/google-agentic-commerce/AP2, v0.2.0 (tag commit
// b4587ac1d055888a73b4b21750973cffba961793, released 28 April 2026), read at main e1ea56db72a6385bce3e5c1112b3a56ce60acb43:
// docs/ap2/specification.md, agent_authorization.md, payment_mandate.md, checkout_mandate.md,
// security_and_privacy_considerations.md and code/sdk/schemas/ap2/*.json. v0.2 replaced v0.1's Intent, Cart and Payment
// Mandates (W3C-style credentials) with two mandate types, Checkout and Payment, each open (constraints and the agent's
// key, cnf) or closed (bound to one transaction), carried as SD-JWT VCs. Purser follows v0.2's names and fields:
//
//   intent    purser.mandate.intent.1  the agent's proposal: the Mandate Content a Shopping Agent assembles (v0.1's
//             IntentMandate). Signed by the AGENT's own key, under its capability statement. It authorizes nothing.
//   checkout  mandate.checkout.1       Purser's checked proposal: checkout_terms (the canonical terms, RFC 8785, where
//             AP2 has the merchant-signed checkout_jwt) and checkout_hash = base64url(SHA-256(checkout_terms)), the same
//             32 bytes as terms_sha256. Signed by the company's issuer key: Purser's code checked it and produced it.
//   payment   mandate.payment.1        transaction_id = checkout_hash, payee, payment_amount (integer cents), the
//             payment instrument: each field a function of the terms (paymentFields). Signed by the company's key.
//   user_authorizations                the CFO's passkey assertion over SHA-256("purser/approve/v1" ‖ terms_sha256):
//             AP2's user signature on the closed mandates (Human Present, "a directly trusted user key ... such as a
//             passkey", agent_authorization.md). Since checkout_hash IS the terms hash and every payment field follows
//             from the terms, the passkey binds the mandates exactly. No agent's signature ever takes its place.
//
// Not AP2's wire format: the mandates are not SD-JWTs (no ES256, no selective disclosure, no key-binding JWT). They are
// signed with Purser's hybrid agent identity scheme (./sign.ts): no second signature format. An AP2 verifier cannot read
// them as they are; the mapping is written down so that a converter could.

import { jcs, type Json } from "@metalntwx/metal-pay/mandates";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { z } from "zod";
import { toCents } from "../lib/money.js";
import { approvalRule, verifyStoredSignature, type PinnedKey } from "../passkey/storedSignature.js";
import { verifyAttestation, type AttestationCheck, type SignedAttestation } from "./attestation.js";
import { b64uToHex, hexToB64u, LegsSchema, PublicKeySchema, sha256B64u, signAp2, signatureProblem, type PublicKey } from "./sign.js";

export const AP2_SOURCE = {
  repository: "https://github.com/google-agentic-commerce/AP2",
  version: "v0.2.0",
  tag_commit: "b4587ac1d055888a73b4b21750973cffba961793",
  read_at_commit: "e1ea56db72a6385bce3e5c1112b3a56ce60acb43",
} as const;
export const CHAIN_FORMAT = "purser.ap2-chain/v1" as const;
export const VCT = { intent: "purser.mandate.intent.1", checkout: "mandate.checkout.1", payment: "mandate.payment.1" } as const;
export const CHAIN_NOTE = "AP2 v0.2 mandates in Purser's shape (docs/security/agent-attestation.md): AP2's fields, Purser's hybrid signatures (Ed25519 + ML-DSA), not SD-JWT. Test money only.";

const TENANT = z.string().min(1).max(80).regex(/^[A-Za-z0-9:_-]+$/);
const PROPOSAL = z.string().min(1).max(40).regex(/^[A-Za-z0-9_-]+$/);
const HASH = z.string().length(43).regex(/^[A-Za-z0-9_-]+$/);
const EPOCH = z.number().int().nonnegative().max(1e11);
/** AP2 types/merchant.json (id and name required), and types/amount.json (integer minor units, ISO 4217 code). */
const Merchant = z.strictObject({ id: z.string().min(1).max(140), name: z.string().min(1).max(140) });
const Amount = z.strictObject({ amount: z.number().int().nonnegative().max(1e14), currency: z.string().regex(/^[A-Z]{3,4}$/) });
const Instrument = z.strictObject({ id: z.string().min(1).max(80), type: z.string().min(1).max(80), description: z.string().max(140).optional() });

export const IntentSchema = z.strictObject({
  vct: z.literal(VCT.intent), tenant: TENANT, proposal_id: PROPOSAL,
  agent: z.string().max(20), agent_key_id: z.string().max(40), attestation_id: z.string().regex(/^att_[0-9a-f]{32}$/),
  transaction_id: HASH, payee: Merchant, payment_amount: Amount,
  /** The model that decided, from the proposal's origin; null when code decided (the agent's fallback). */
  model: z.string().max(80).nullable(),
  iat: EPOCH, nonce: z.string().min(16).max(64).regex(/^[A-Za-z0-9_-]+$/),
});
export const CheckoutSchema = z.strictObject({
  vct: z.literal(VCT.checkout), tenant: TENANT, proposal_id: PROPOSAL,
  checkout_terms: z.string().min(2).max(64_000), checkout_hash: HASH, intent_hash: HASH, iat: EPOCH, exp: EPOCH,
});
export const PaymentSchema = z.strictObject({
  vct: z.literal(VCT.payment), tenant: TENANT, proposal_id: PROPOSAL,
  transaction_id: HASH, payee: Merchant, payment_amount: Amount, payment_instrument: Instrument, iat: EPOCH, exp: EPOCH,
});
const signed = <T extends z.ZodType>(body: T) => z.strictObject({ body, signer: z.string().max(40), ...LegsSchema });

/** The CFO's passkey assertion as the chain carries it, and the key as enrolment pinned it. */
export const PasskeyAuthSchema = z.strictObject({
  type: z.literal("passkey"),
  challenge_scheme: z.literal("v1"),
  signed_at: z.string().max(40),
  credential_id: z.string().min(1).max(1400).regex(/^[A-Za-z0-9_-]+$/),
  public_key: z.string().min(10).max(4000).regex(/^[A-Za-z0-9_-]+$/),
  rp_id: z.string().min(1).max(253),
  origin: z.string().min(1).max(300),
  assertion: z.object({
    id: z.string().max(1400), rawId: z.string().max(1400), type: z.literal("public-key"),
    response: z.object({ clientDataJSON: z.string().max(16_000), authenticatorData: z.string().max(16_000), signature: z.string().max(8_000), userHandle: z.string().max(200).optional() }),
    clientExtensionResults: z.record(z.string(), z.unknown()).optional(),
    authenticatorAttachment: z.string().max(40).optional(),
  }),
});
export type PasskeyAuth = z.infer<typeof PasskeyAuthSchema>;

const ChainSchema = z.strictObject({
  format: z.literal(CHAIN_FORMAT),
  note: z.string().max(400),
  ap2: z.strictObject({ repository: z.string().max(200), version: z.string().max(20), tag_commit: z.string().max(64), read_at_commit: z.string().max(64) }),
  tenant: TENANT,
  proposal_id: PROPOSAL,
  issuer: PublicKeySchema,
  attestation: z.unknown(),
  intent: signed(IntentSchema),
  checkout: signed(CheckoutSchema),
  payment: signed(PaymentSchema),
  /** Each item is checked on its own (a non-passkey one is refused by name, before any parse of it). */
  user_authorizations: z.array(z.unknown()).max(4),
});
export type MandateChain = z.infer<typeof ChainSchema> & { attestation: SignedAttestation; issuer: PublicKey };
type Signed<T> = { body: T; signer: string; sig: string; pq_sig: string | null };
export type Intent = z.infer<typeof IntentSchema>;
export type Checkout = z.infer<typeof CheckoutSchema>;
export type Payment = z.infer<typeof PaymentSchema>;

// --- The mapping: a payment's AP2 fields as functions of its terms ------------------------------------------------------

/**
 * The payee, the amount (integer cents) and the instrument of a payment's terms, as AP2's Payment Mandate writes them;
 * null for terms that pay no supplier one payment. Purser's terms write every amount with two decimals, so payment_amount
 * is in cents for every currency (for JPY, say, that differs from ISO 4217's minor unit: a stated limit).
 */
export function paymentFields(terms: Record<string, unknown>): { payee: Payment["payee"]; payment_amount: Payment["payment_amount"]; payment_instrument: Payment["payment_instrument"] } | null {
  const str = (v: unknown) => (typeof v === "string" && v.length > 0 ? v : null);
  const kind = str(terms.kind), amount = str(terms.amount), currency = str(terms.currency);
  if (!kind || !amount || !currency) return null;
  let payee: Payment["payee"] | null = null;
  if (kind === "supplier_payment") payee = str(terms.beneficiary_id) && str(terms.beneficiary_name) ? { id: str(terms.beneficiary_id)!, name: str(terms.beneficiary_name)! } : null;
  else if (kind === "invoice_payment") payee = str(terms.vendor) ? { id: str(terms.beneficiary_id) ?? `vendor:${str(terms.vendor)}`, name: str(terms.vendor)! } : null;
  else if (kind === "bank_file_payment") {
    const c = (terms.creditor ?? {}) as Record<string, unknown>;
    payee = str(c.beneficiary_id) && (str(c.name) ?? str(terms.vendor)) ? { id: str(c.beneficiary_id)!, name: (str(c.name) ?? str(terms.vendor))! } : null;
  }
  if (!payee) return null;
  let cents: number;
  try { cents = toCents(amount); } catch { return null; }
  const method = str(terms.method);
  return {
    payee: { id: payee.id.slice(0, 140), name: payee.name.slice(0, 140) },
    payment_amount: { amount: cents, currency },
    payment_instrument: { id: kind, type: "purser.rail_payout", ...(method ? { description: `${method} payout`.slice(0, 140) } : {}) },
  };
}

const epoch = (d: Date | string) => Math.floor((typeof d === "string" ? Date.parse(d) : d.getTime()) / 1000);
const hashOf = (x: object) => sha256B64u(jcs(x as unknown as Json));

/**
 * A payment's chain, without the CFO's authorization (it is attached from the ledger when exported or checked): the
 * agent's intent signed by its own key, then Purser's checkout and payment mandates signed by the company's issuer key.
 * Throws for terms that pay no supplier one payment.
 */
export function buildMandateChain(o: {
  tenant: string; terms: Record<string, unknown>; termsSha256: string; attestation: SignedAttestation; attestationId: string;
  agentKeyText: string; issuerKeyText: string; issuer: PublicKey; model: string | null; now: Date; nonce: string;
}): MandateChain {
  const fields = paymentFields(o.terms);
  if (!fields) throw new Error("these terms pay no supplier one payment: no AP2 payment mandate follows from them");
  const proposal_id = String(o.terms.proposal_id);
  const checkout_hash = hexToB64u(o.termsSha256);
  const s = o.attestation.statement;
  const intentBody: Intent = {
    vct: VCT.intent, tenant: o.tenant, proposal_id, agent: s.agent, agent_key_id: s.agent_key.key_id, attestation_id: o.attestationId,
    transaction_id: checkout_hash, payee: fields.payee, payment_amount: fields.payment_amount, model: o.model, iat: epoch(o.now), nonce: o.nonce,
  };
  const intent: Signed<Intent> = { body: intentBody, signer: s.agent_key.key_id, ...signAp2(o.agentKeyText, "mandate", intentBody) };
  const exp = epoch(String(o.terms.expires_at));
  const checkoutBody: Checkout = {
    vct: VCT.checkout, tenant: o.tenant, proposal_id, checkout_terms: jcs(o.terms as Json), checkout_hash, intent_hash: hashOf(intent), iat: epoch(o.now), exp,
  };
  const paymentBody: Payment = { vct: VCT.payment, tenant: o.tenant, proposal_id, transaction_id: checkout_hash, ...fields, iat: epoch(o.now), exp };
  return {
    format: CHAIN_FORMAT, note: CHAIN_NOTE, ap2: { ...AP2_SOURCE }, tenant: o.tenant, proposal_id, issuer: o.issuer, attestation: o.attestation,
    intent,
    checkout: { body: checkoutBody, signer: o.issuer.key_id, ...signAp2(o.issuerKeyText, "mandate", checkoutBody) },
    payment: { body: paymentBody, signer: o.issuer.key_id, ...signAp2(o.issuerKeyText, "mandate", paymentBody) },
    user_authorizations: [],
  };
}

// --- Verifying ----------------------------------------------------------------------------------------------------------

export type ChainCode =
  | "ap2_malformed" | "ap2_wrong_tenant" | "ap2_untrusted_issuer" | "ap2_classical_only" | "ap2_crypto_switch" | "ap2_bad_signature"
  | "ap2_wrong_proposal" | "capability_not_granted" | "intent_wrong_agent" | "model_not_pinned" | "spend_scope"
  | "checkout_hash_mismatch" | "terms_mismatch" | "intent_mismatch" | "payment_mismatch" | "mandate_expired"
  | "user_authorization_missing" | "user_authorization_not_passkey" | "user_authorization_invalid" | "user_authorization_untrusted"
  | AttestationCheckCode;
type AttestationCheckCode = `attestation_${string}`;

export interface ChainCheck { check: string; ok: boolean; detail: string; unchecked?: true }
export type ChainVerdict =
  | { ok: true; complete: boolean; checks: ChainCheck[]; chain: MandateChain }
  | { ok: false; code: ChainCode; why: string; checks: ChainCheck[] };

export interface ChainContext {
  /** The company whose chain this must be (a chain of another tenant is refused). */
  tenant: string;
  /** The company's issuer key(s); none given (an offline check without --trust-issuer): the issuer is NOT checked. */
  issuers?: PublicKey[];
  /** The CFO's passkeys as enrolment pinned them; none given: each assertion is checked against the key it carries, labelled NOT pinned. */
  passkeys?: PinnedKey[];
  requireHybrid: boolean;
  now: Date;
  /** The proposal and terms hash this chain must be for (the execution guard's: the stored ones). */
  expect?: { proposal_id: string; terms_sha256: string };
  /** Whether the CFO's authorization must be present (the guard: yes; an export before approval: no). */
  requireUserAuthorization: boolean;
  codeDigest?: AttestationCheck["codeDigest"];
}

/** The chain checked in order; the first refusal ends it. What it checks, and each code: docs/security/agent-attestation.md. */
export function verifyMandateChain(raw: unknown, c: ChainContext): ChainVerdict {
  const checks: ChainCheck[] = [];
  const pass = (check: string, detail: string) => { checks.push({ check, ok: true, detail }); };
  const no = (code: ChainCode, check: string, why: string): ChainVerdict => { checks.push({ check, ok: false, detail: why }); return { ok: false, code, why, checks }; };
  const sigCode = (k: string): ChainCode => (k === "classical_only" ? "ap2_classical_only" : k === "crypto_switch" ? "ap2_crypto_switch" : "ap2_bad_signature");

  // Data first (invariant 6): strictly parsed, every unknown field refused.
  const parsed = ChainSchema.safeParse(raw);
  if (!parsed.success) return no("ap2_malformed", "shape", `not a Purser AP2 chain (${CHAIN_FORMAT}): ${parsed.error.issues[0]?.path.join(".") ?? ""} ${parsed.error.issues[0]?.message ?? ""}`.trim());
  const ch = parsed.data as MandateChain;
  const { intent, checkout, payment } = ch;
  pass("shape", `${CHAIN_FORMAT}, AP2 ${ch.ap2.version}`);

  // One company: the chain, every mandate and the issuer's key are this company's.
  const tenants = [ch.tenant, ch.issuer.tenant, intent.body.tenant, checkout.body.tenant, payment.body.tenant];
  if (tenants.some((t) => t !== c.tenant)) return no("ap2_wrong_tenant", "company", `the chain names ${[...new Set(tenants)].join(", ")}, not this company (${c.tenant}): another company's mandates are never checked here, nor acted on`);
  pass("company", c.tenant);
  const ids = [ch.proposal_id, intent.body.proposal_id, checkout.body.proposal_id, payment.body.proposal_id];
  if (ids.some((p) => p !== ch.proposal_id) || (c.expect && c.expect.proposal_id !== ch.proposal_id)) return no("ap2_wrong_proposal", "proposal", `the mandates name ${[...new Set(ids)].join(", ")}${c.expect ? `, the payment is ${c.expect.proposal_id}` : ""}`);
  pass("proposal", ch.proposal_id);

  // The issuer: the company's key, trusted as given.
  let issuers: PublicKey[];
  if (c.issuers) {
    const known = c.issuers.find((k) => k.key_id === ch.issuer.key_id && k.ed25519 === ch.issuer.ed25519 && k.pq_public_key === ch.issuer.pq_public_key);
    if (!known) return no("ap2_untrusted_issuer", "issuer", `the chain's issuer ${ch.issuer.key_id} is not this company's issuer key`);
    issuers = [known];
    pass("issuer", `${ch.issuer.key_id} (${ch.issuer.suite}), the company's issuer key`);
  } else {
    issuers = [ch.issuer];
    checks.push({ check: "issuer", ok: false, unchecked: true, detail: `${ch.issuer.key_id} (${ch.issuer.suite}): NOT pinned; compare it with the company's issuer key (npm run ap2 -- verify <file> --trust-issuer <key id>)` });
  }

  // The agent: its capability statement, issued by that key.
  const att = verifyAttestation(ch.attestation, { tenant: c.tenant, issuers, requireHybrid: c.requireHybrid, now: c.now, ...(c.codeDigest ? { codeDigest: c.codeDigest } : {}) });
  if (!att.ok) return no(att.code, "attestation", att.why);
  const s = att.attestation.statement;
  pass("attestation", `${s.agent}: ${s.capabilities.join(", ")}; model ${s.model}; ${s.agent_key.key_id}; until ${s.expires_at}`);

  // The intent: the attested agent's own signature, and a capability it was granted.
  if (intent.body.agent !== s.agent || intent.body.agent_key_id !== s.agent_key.key_id || intent.signer !== s.agent_key.key_id || intent.body.attestation_id !== att.id) {
    return no("intent_wrong_agent", "intent", `the intent names ${intent.body.agent} (${intent.body.agent_key_id}, signer ${intent.signer}), not the attested ${s.agent} (${s.agent_key.key_id}, ${att.id})`);
  }
  const intentSig = signatureProblem(s.agent_key, "mandate", intent.body, intent, { requireHybrid: c.requireHybrid });
  if (intentSig) return no(sigCode(intentSig.code), "intent", `the intent's signature: ${intentSig.why}`);
  if (!s.capabilities.includes("propose_payment")) return no("capability_not_granted", "intent", `${s.agent} was not granted propose_payment (its statement grants ${s.capabilities.join(", ") || "nothing"}): it may not propose a payment`);
  if (intent.body.model !== null && intent.body.model !== s.model) return no("model_not_pinned", "intent", `the intent was decided by ${intent.body.model}, but ${s.agent} is pinned to ${s.model}`);
  if (intent.body.iat * 1000 < Date.parse(s.issued_at) - 1000 || intent.body.iat * 1000 >= Date.parse(s.expires_at)) return no("attestation_expired", "intent", `the intent was signed outside ${s.agent}'s statement (${s.issued_at} to ${s.expires_at})`);
  if (!s.spend || !s.spend.currencies.includes(intent.body.payment_amount.currency) || intent.body.payment_amount.amount > s.spend.max_cents_per_payment) {
    return no("spend_scope", "intent", `${intent.body.payment_amount.currency} ${intent.body.payment_amount.amount} (cents) is outside ${s.agent}'s spend scope (${s.spend ? `${s.spend.currencies.length} currencies, at most ${s.spend.max_cents_per_payment} cents a payment` : "none"})`);
  }
  pass("intent", `signed by ${s.agent} (${intent.signer}), propose_payment granted`);

  // The checkout: Purser's, over exactly the terms; its hash is the terms hash.
  const coSig = signatureProblem(issuers[0]!, "mandate", checkout.body, checkout, { requireHybrid: c.requireHybrid });
  if (checkout.signer !== issuers[0]!.key_id) return no("ap2_bad_signature", "checkout", `the checkout mandate is signed by ${checkout.signer}, not the company's issuer key`);
  if (coSig) return no(sigCode(coSig.code), "checkout", `the checkout mandate's signature: ${coSig.why}`);
  if (sha256B64u(checkout.body.checkout_terms) !== checkout.body.checkout_hash) return no("checkout_hash_mismatch", "checkout", "checkout_hash is not the SHA-256 of checkout_terms");
  let terms: Record<string, unknown>;
  try { terms = JSON.parse(checkout.body.checkout_terms) as Record<string, unknown>; } catch { return no("ap2_malformed", "checkout", "checkout_terms is not JSON"); }
  if (!terms || typeof terms !== "object" || Array.isArray(terms) || jcs(terms as Json) !== checkout.body.checkout_terms) return no("ap2_malformed", "checkout", "checkout_terms is not canonical JSON (RFC 8785) of one object");
  if (terms.proposal_id !== ch.proposal_id) return no("ap2_wrong_proposal", "checkout", `the checkout's terms are ${String(terms.proposal_id).slice(0, 40)}'s`);
  const termsHex = b64uToHex(checkout.body.checkout_hash);
  if (c.expect && termsHex !== c.expect.terms_sha256) return no("terms_mismatch", "checkout", `the checkout mandate covers terms ${termsHex.slice(0, 12)}…, the payment's terms hash to ${c.expect.terms_sha256.slice(0, 12)}…`);
  if (intent.body.transaction_id !== checkout.body.checkout_hash || checkout.body.intent_hash !== hashOf(intent)) return no("intent_mismatch", "checkout", "the checkout mandate is not this intent's (its transaction id or the intent's hash differ)");
  pass("checkout", `checkout_hash = terms_sha256 ${termsHex.slice(0, 12)}…`);

  // The payment: Purser's, each field the terms' own; one cent changed is refused.
  if (payment.signer !== issuers[0]!.key_id) return no("ap2_bad_signature", "payment", `the payment mandate is signed by ${payment.signer}, not the company's issuer key`);
  const paySig = signatureProblem(issuers[0]!, "mandate", payment.body, payment, { requireHybrid: c.requireHybrid });
  if (paySig) return no(sigCode(paySig.code), "payment", `the payment mandate's signature: ${paySig.why}`);
  if (payment.body.transaction_id !== checkout.body.checkout_hash) return no("payment_mismatch", "payment", "transaction_id is not the checkout's hash");
  const want = paymentFields(terms);
  const got = { payee: payment.body.payee, payment_amount: payment.body.payment_amount, payment_instrument: payment.body.payment_instrument };
  if (!want || jcs(want as unknown as Json) !== jcs(got as unknown as Json)) {
    return no("payment_mismatch", "payment", want ? `the payment mandate says ${got.payment_amount.currency} ${got.payment_amount.amount} to ${got.payee.name}; the signed terms say ${want.payment_amount.currency} ${want.payment_amount.amount} to ${want.payee.name}` : "the terms pay no supplier one payment");
  }
  if (jcs({ p: intent.body.payee, a: intent.body.payment_amount } as unknown as Json) !== jcs({ p: want.payee, a: want.payment_amount } as unknown as Json)) return no("intent_mismatch", "payment", "the agent's intent names another payee or amount than the payment mandate");
  if (payment.body.exp !== checkout.body.exp || payment.body.exp !== epoch(String(terms.expires_at))) return no("payment_mismatch", "payment", "the mandates' expiry is not the terms'");
  if (payment.body.exp * 1000 <= c.now.getTime()) return no("mandate_expired", "payment", `the payment mandate expired at ${new Date(payment.body.exp * 1000).toISOString()}`);
  pass("payment", `${want.payment_amount.currency} ${want.payment_amount.amount} cents to ${want.payee.name}`);

  // The CFO: a passkey over the terms hash. An agent's signature never stands in for it (invariant 1).
  if (ch.user_authorizations.length === 0) {
    if (c.requireUserAuthorization) return no("user_authorization_missing", "cfo", "no passkey authorization over these terms: only the CFO's passkey authorizes the payment mandate");
    checks.push({ check: "cfo", ok: false, unchecked: true, detail: "not yet authorized: the CFO's passkey has not signed these terms" });
  }
  for (const item of ch.user_authorizations) {
    const type = item && typeof item === "object" ? (item as { type?: unknown }).type : undefined;
    if (type !== "passkey") return no("user_authorization_not_passkey", "cfo", `an authorization of type ${JSON.stringify(type ?? null).slice(0, 40)}: the payment mandate is authorized by the CFO's passkey only, never by an agent's or any other signature`);
    const pk = PasskeyAuthSchema.safeParse(item);
    if (!pk.success) return no("ap2_malformed", "cfo", `the passkey authorization is malformed: ${pk.error.issues[0]?.path.join(".") ?? ""}`);
    const a = pk.data;
    const pinned = c.passkeys?.find((k) => k.credential_id === a.credential_id);
    if (c.passkeys && (!pinned || pinned.public_key !== a.public_key || pinned.rp_id !== a.rp_id || pinned.origin !== a.origin)) {
      return no("user_authorization_untrusted", "cfo", `the authorization is signed by ${a.credential_id.slice(0, 12)}…, which is not one of the company's approval passkeys as enrolled`);
    }
    const key: PinnedKey = pinned ?? { credential_id: a.credential_id, public_key: a.public_key, rp_id: a.rp_id, origin: a.origin };
    const v = verifyStoredSignature(a.assertion as unknown as AuthenticationResponseJSON, termsHex, key, approvalRule(String(terms.kind), a.signed_at, terms));
    if (!v.ok) return no("user_authorization_invalid", "cfo", `the passkey authorization does not verify over these terms: ${v.reason}`);
    if (pinned) pass("cfo", `passkey ${a.credential_id.slice(0, 12)}… signed SHA-256("purser/approve/v1" ‖ ${termsHex.slice(0, 12)}…)`);
    else checks.push({ check: "cfo", ok: false, unchecked: true, detail: `passkey ${a.credential_id.slice(0, 12)}… signed these terms, but it is NOT pinned: compare it with the company's approval passkey (--trust-passkey)` });
  }
  return { ok: true, complete: checks.every((k) => !k.unchecked), checks, chain: ch };
}

