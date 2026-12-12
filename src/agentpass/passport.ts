// Agent passports (12 Dec 2026): the CFO's signed spending authority, carried by an AI agent, that anyone the agent
// pays (a shop, a supplier's system, another company's agent) can check offline, and Know Your Agent from it.
//
//   Passport   what this agent may spend: per payment, per day and per month (integer cents, one currency), until when,
//              on which payees (by hash) or categories; with the agent's own hybrid key (Ed25519 + ML-DSA-65). Signed
//              twice: by the company's composite key (context purser.agent-passport/v1) and by the CFO's passkey over
//              the passport's SHA-256 with Purser's one decision challenge, SHA-256("purser/approve/v1" ‖ hash), the
//              same check every CFO decision passes (src/passkey/storedSignature.ts). The passport's bytes name their
//              schema, so its hash is never a payment's terms hash.
//   Spend      a request the agent signs with its key (purser.agent-spend/v1): this passport, this payee, this amount,
//              a fresh nonce, now. checkSpend answers within (the receiver may accept), needs_cfo (over a limit: the
//              agent asks Purser, the CFO gets a notification and signs the exact terms with Face ID), or a refusal.
//   Receipt    after a payment, the company signs payer passport, payee, amount, terms hash and payout id
//              (purser.agent-receipt/v1): both sides keep one they can verify later.
//   KYA card   who owns the agent, its key, its mandate in brief, its status and its track record, signed by the
//              company (purser.agent-kya/v1): Know Your Agent, as Know Your Customer is for a person.
//
// Everything here is pure and offline: no clock, store or network but what the caller passes. Every input from outside
// (a passport, a request, a signature) is parsed with zod first (CLAUDE.md, invariant 6); a verifier never throws, it
// refuses with a code and a reason. A passport grants nothing above itself: over a limit the answer is needs_cfo, and
// the payment then goes through Purser's own approval and execution guard (invariant 1 and 2), never around it.

import { createHash } from "node:crypto";
import { z } from "zod";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { canonicalJson } from "../lib/canonicalJson.js";
import { COMPOSITE_SCHEME, compositeKeyId, isCompositeKey, verifyComposite, type CompositeKey, type CompositeSignature, type CompositeSigner } from "../crypto/compositeSig.js";
import { verifyStoredSignature, type PinnedKey } from "../passkey/storedSignature.js";

const enc = new TextEncoder();
const sha256Hex = (s: string) => createHash("sha256").update(s).digest("hex");
const HEX64 = z.string().regex(/^[0-9a-f]{64}$/);
const ISO = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/);
const CENTS = z.number().int().min(1).max(100_000_000_000);
const CUR = z.string().regex(/^[A-Z]{3}$/);
const B64U = z.string().regex(/^[A-Za-z0-9_-]+$/).max(4000);
const KEY = z.object({ scheme: z.literal(COMPOSITE_SCHEME), key_id: z.string().regex(/^[0-9a-f]{16}$/), ed25519: B64U, ml_dsa_65: B64U }).strict();
const SIG = z.object({ ed25519: B64U, ml_dsa_65: z.string().regex(/^[A-Za-z0-9_-]*$/).max(5000) }).strict();

export const PASSPORT_SCHEMA = "purser.agent-passport/v1" as const;

export const PassportBody = z.object({
  schema: z.literal(PASSPORT_SCHEMA),
  passport_id: z.string().regex(/^ap_[A-Za-z0-9]{8,40}$/),
  company: z.object({ name: z.string().min(1).max(200), key: KEY }).strict(),
  agent: z.object({ id: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/), name: z.string().min(1).max(120), key: KEY }).strict(),
  mandate: z.object({
    currency: CUR,
    per_payment_cents: CENTS,
    per_day_cents: CENTS,
    per_month_cents: CENTS,
    /** SHA-256 (hex) of each payee id the agent may pay without asking; absent: any payee within the limits. */
    payees_sha256: z.array(HEX64).max(500).optional(),
    /** What the agent may buy (free labels the receiver matches); absent: anything within the limits. */
    categories: z.array(z.string().regex(/^[a-z0-9][a-z0-9_-]{0,40}$/)).max(50).optional(),
    valid_from: ISO,
    valid_until: ISO,
  }).strict(),
  /** Where the agent asks when a payment is over a limit: Purser, which notifies the CFO's phone. */
  over_mandate: z.object({ ask: z.literal("cfo"), url: z.string().url().max(300) }).strict(),
  /** The CFO's passkey: the key the CFO signature below must verify with (COSE, base64url) and the site it is bound to. */
  cfo: z.object({ name: z.string().min(1).max(120), credential_id: B64U.max(1400), public_key: B64U, rp_id: z.string().min(1).max(253), origin: z.string().url().max(300) }).strict(),
  issued_at: ISO,
}).strict().superRefine((b, ctx) => {
  const m = b.mandate;
  if (m.per_payment_cents > m.per_day_cents) ctx.addIssue({ code: "custom", message: "per_payment_cents is above per_day_cents" });
  if (m.per_day_cents > m.per_month_cents) ctx.addIssue({ code: "custom", message: "per_day_cents is above per_month_cents" });
  if (!(m.valid_from < m.valid_until)) ctx.addIssue({ code: "custom", message: "valid_from is not before valid_until" });
  if (b.agent.key.key_id !== compositeKeyId(b.agent.key)) ctx.addIssue({ code: "custom", message: "the agent key's id does not match the key" });
  if (b.company.key.key_id !== compositeKeyId(b.company.key)) ctx.addIssue({ code: "custom", message: "the company key's id does not match the key" });
});
export type PassportBody = z.infer<typeof PassportBody>;

export const Passport = z.object({
  body: PassportBody,
  company_signature: SIG,
  /** The CFO's WebAuthn assertion over SHA-256("purser/approve/v1" ‖ passport_sha256). */
  cfo_signature: z.unknown(),
}).strict();
export type Passport = z.infer<typeof Passport>;

/** The passport's hash: SHA-256 of its body in canonical JSON. What the CFO signs and what every request names. */
export const passportSha256 = (body: PassportBody): string => sha256Hex(canonicalJson(body));

export type Refusal = { ok: false; code: string; reason: string };
const no = (code: string, reason: string): Refusal => ({ ok: false, code, reason });

/** The company signs a body the CFO approved (the CFO's assertion comes from Purser's approval flow). */
export function sealPassport(body: PassportBody, company: CompositeSigner, cfoAssertion: AuthenticationResponseJSON): Passport {
  const b = PassportBody.parse(body);
  if (b.company.key.key_id !== company.key_id) throw new Error("the passport names another company key");
  return { body: b, company_signature: company.sign("agentPassport", enc.encode(canonicalJson(b))), cfo_signature: cfoAssertion };
}

export interface PassportCheck { now: Date; pinnedCompanyKey?: { ed25519: string; ml_dsa_65: string } | null; revoked?: (passportId: string, sha: string) => boolean }

/** A passport, checked: its shape, the company's two signatures, the CFO's passkey, the window, revocation. */
export function verifyPassport(input: unknown, o: PassportCheck): { ok: true; sha256: string; body: PassportBody } | Refusal {
  const p = Passport.safeParse(input);
  if (!p.success) return no("malformed", `the passport cannot be read: ${p.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ").slice(0, 300)}`);
  const b = p.data.body;
  const sha = passportSha256(b);
  const c = verifyComposite("agentPassport", enc.encode(canonicalJson(b)), b.company.key, p.data.company_signature, o.pinnedCompanyKey ?? null);
  if (!c.ok) return no(`company_${c.code}`, `the company's signature: ${c.why}`);
  const key: PinnedKey = { credential_id: b.cfo.credential_id, public_key: b.cfo.public_key, rp_id: b.cfo.rp_id, origin: b.cfo.origin };
  const cfo = verifyStoredSignature(p.data.cfo_signature as AuthenticationResponseJSON, sha, key);
  if (!cfo.ok) return no("cfo_signature", `the CFO's passkey: ${cfo.reason}`);
  const now = o.now.toISOString();
  if (now < b.mandate.valid_from) return no("not_yet_valid", `the passport is valid from ${b.mandate.valid_from}`);
  if (now >= b.mandate.valid_until) return no("expired", `the passport expired at ${b.mandate.valid_until}`);
  if (o.revoked?.(b.passport_id, sha)) return no("revoked", "the company revoked this passport");
  return { ok: true, sha256: sha, body: b };
}

export const SpendRequest = z.object({
  schema: z.literal("purser.agent-spend/v1"),
  passport_sha256: HEX64,
  nonce: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/),
  payee: z.string().min(1).max(200),
  amount_cents: CENTS,
  currency: CUR,
  category: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,40}$/).optional(),
  memo: z.string().max(200).optional(),
  at: ISO,
}).strict();
export type SpendRequest = z.infer<typeof SpendRequest>;

/** The agent signs a request with its own key (it holds the secret; Purser never does). */
export function signSpend(req: SpendRequest, agent: CompositeSigner): { request: SpendRequest; signature: CompositeSignature } {
  const r = SpendRequest.parse(req);
  return { request: r, signature: agent.sign("agentSpend", enc.encode(canonicalJson(r))) };
}

export interface SpendContext extends PassportCheck {
  /** What this passport already spent today and this month (UTC), in its currency, integer cents: the receiver's count or Purser's. */
  spentTodayCents: number;
  spentMonthCents: number;
  /** True when this nonce was seen before for this passport (the receiver keeps them at least as long as the window). */
  seen: (nonce: string) => boolean;
  /** How far the request's time may be from now (default five minutes). */
  windowMs?: number;
}

export type SpendAnswer =
  | { ok: true; decision: "within"; passport_sha256: string; left_today_cents: number; left_month_cents: number }
  | { ok: true; decision: "needs_cfo"; passport_sha256: string; why: string; ask: string }
  | Refusal;

/**
 * A spend request against its passport. Refused: a passport that does not verify, a request that cannot be read or is
 * not for this passport, the agent's signature, another currency, a payee or category the passport does not allow, a
 * time out of the window, a nonce seen before. Over a limit (one payment, the day, the month) the answer is needs_cfo,
 * never within: the CFO decides, on Purser, with the passkey.
 */
export function checkSpend(passport: unknown, request: unknown, signature: unknown, o: SpendContext): SpendAnswer {
  const v = verifyPassport(passport, o);
  if (!v.ok) return v;
  const r = SpendRequest.safeParse(request);
  if (!r.success) return no("request_malformed", `the request cannot be read: ${r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ").slice(0, 300)}`);
  const s = SIG.safeParse(signature);
  if (!s.success) return no("request_signature", "the request carries no readable signature");
  const q = r.data, m = v.body.mandate;
  if (q.passport_sha256 !== v.sha256) return no("other_passport", "the request names another passport");
  const sig = verifyComposite("agentSpend", enc.encode(canonicalJson(q)), v.body.agent.key, s.data, { ed25519: v.body.agent.key.ed25519, ml_dsa_65: v.body.agent.key.ml_dsa_65 });
  if (!sig.ok) return no(`request_${sig.code}`, `the agent's signature: ${sig.why}`);
  const win = o.windowMs ?? 5 * 60_000, dt = Math.abs(Date.parse(q.at) - o.now.getTime());
  if (!(dt <= win)) return no("stale", "the request's time is outside the window");
  if (o.seen(q.nonce)) return no("replayed", "this request was seen before");
  if (q.currency !== m.currency) return no("currency", `the passport spends ${m.currency}, not ${q.currency}`);
  if (m.payees_sha256 && !m.payees_sha256.includes(sha256Hex(q.payee))) return no("payee_not_allowed", "the passport does not list this payee");
  if (m.categories && (!q.category || !m.categories.includes(q.category))) return no("category_not_allowed", "the passport does not allow this category");
  if (!Number.isSafeInteger(o.spentTodayCents) || !Number.isSafeInteger(o.spentMonthCents) || o.spentTodayCents < 0 || o.spentMonthCents < 0) return no("spent_unknown", "what the passport already spent is not known");
  const ask = v.body.over_mandate.url;
  if (q.amount_cents > m.per_payment_cents) return { ok: true, decision: "needs_cfo", passport_sha256: v.sha256, why: "over the passport's limit for one payment", ask };
  if (o.spentTodayCents + q.amount_cents > m.per_day_cents) return { ok: true, decision: "needs_cfo", passport_sha256: v.sha256, why: "over the passport's daily limit", ask };
  if (o.spentMonthCents + q.amount_cents > m.per_month_cents) return { ok: true, decision: "needs_cfo", passport_sha256: v.sha256, why: "over the passport's monthly limit", ask };
  return { ok: true, decision: "within", passport_sha256: v.sha256, left_today_cents: m.per_day_cents - o.spentTodayCents - q.amount_cents, left_month_cents: m.per_month_cents - o.spentMonthCents - q.amount_cents };
}

export const ReceiptBody = z.object({
  schema: z.literal("purser.agent-receipt/v1"),
  payer_passport_sha256: HEX64,
  payer_agent: z.string().min(1).max(64),
  payee: z.string().min(1).max(200),
  payee_passport_sha256: HEX64.optional(),
  amount_cents: CENTS,
  currency: CUR,
  terms_sha256: HEX64,
  payout_id: z.string().min(1).max(120),
  approved_by: z.enum(["passport", "cfo_passkey"]),
  at: ISO,
}).strict();
export type ReceiptBody = z.infer<typeof ReceiptBody>;

/** The company's receipt for an agent-to-agent payment: both sides keep it, either can verify it later. */
export function issueReceipt(body: ReceiptBody, company: CompositeSigner): { body: ReceiptBody; key: CompositeKey; signature: CompositeSignature } {
  const b = ReceiptBody.parse(body);
  return { body: b, key: { scheme: company.scheme, key_id: company.key_id, ed25519: company.ed25519, ml_dsa_65: company.ml_dsa_65 }, signature: company.sign("agentReceipt", enc.encode(canonicalJson(b))) };
}

export function verifyReceipt(input: unknown, pinned?: { ed25519: string; ml_dsa_65: string } | null): { ok: true; body: ReceiptBody } | Refusal {
  const p = z.object({ body: ReceiptBody, key: KEY, signature: SIG }).strict().safeParse(input);
  if (!p.success) return no("malformed", "the receipt cannot be read");
  if (!isCompositeKey(p.data.key)) return no("bad_key", "the receipt names no well-formed key");
  const c = verifyComposite("agentReceipt", enc.encode(canonicalJson(p.data.body)), p.data.key, p.data.signature, pinned ?? null);
  return c.ok ? { ok: true, body: p.data.body } : no(c.code, c.why);
}

export interface TrackRecord { since: string; payments: number; within_passport: number; cfo_approved: number; refused: number; disputes: number }
export const KyaBody = z.object({
  schema: z.literal("purser.agent-kya/v1"),
  agent: z.object({ id: z.string(), name: z.string(), key_id: z.string() }).strict(),
  owner: z.object({ company: z.string(), company_key_id: z.string() }).strict(),
  passport: z.object({ sha256: HEX64, status: z.enum(["active", "revoked", "expired"]), currency: CUR, per_payment_cents: CENTS, valid_until: ISO }).strict(),
  record: z.object({ since: ISO, payments: z.number().int().min(0), within_passport: z.number().int().min(0), cfo_approved: z.number().int().min(0), refused: z.number().int().min(0), disputes: z.number().int().min(0) }).strict(),
  approvals: z.literal("above the passport, the CFO signs the exact terms with a passkey"),
  at: ISO,
}).strict();
export type KyaBody = z.infer<typeof KyaBody>;

/** Know Your Agent: a card the company signs, from a passport that verifies, its status and its record. */
export function kyaCard(passport: { body: PassportBody; sha256: string }, status: "active" | "revoked" | "expired", record: TrackRecord, at: string, company: CompositeSigner) {
  const b = passport.body;
  if (b.company.key.key_id !== company.key_id) throw new Error("the passport names another company key");
  if (record.within_passport + record.cfo_approved > record.payments) throw new Error("the record counts more approved payments than payments");
  const body = KyaBody.parse({ schema: "purser.agent-kya/v1", agent: { id: b.agent.id, name: b.agent.name, key_id: b.agent.key.key_id }, owner: { company: b.company.name, company_key_id: b.company.key.key_id },
    passport: { sha256: passport.sha256, status, currency: b.mandate.currency, per_payment_cents: b.mandate.per_payment_cents, valid_until: b.mandate.valid_until }, record, approvals: "above the passport, the CFO signs the exact terms with a passkey", at });
  return { body, key: { scheme: company.scheme, key_id: company.key_id, ed25519: company.ed25519, ml_dsa_65: company.ml_dsa_65 } as CompositeKey, signature: company.sign("agentKya", enc.encode(canonicalJson(body))) };
}

export function verifyKya(input: unknown, pinned?: { ed25519: string; ml_dsa_65: string } | null): { ok: true; body: KyaBody } | Refusal {
  const p = z.object({ body: KyaBody, key: KEY, signature: SIG }).strict().safeParse(input);
  if (!p.success) return no("malformed", "the KYA card cannot be read");
  const c = verifyComposite("agentKya", enc.encode(canonicalJson(p.data.body)), p.data.key, p.data.signature, pinned ?? null);
  return c.ok ? { ok: true, body: p.data.body } : no(c.code, c.why);
}
