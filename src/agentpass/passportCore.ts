// Agent passports (12 Dec 2026): the CFO's signed spending authority, carried by an AI agent, that whoever the agent
// pays (a shop, a supplier's system, another company's agent) checks before accepting, and Know Your Agent from it.
//
//   Passport   what this agent may spend: per payment, per day and per month (integer cents, one currency), until when,
//              on which payees (by hash) or categories; with the agent's own hybrid key (Ed25519 + ML-DSA-65). Signed
//              twice: by the company's composite key (context purser.agent-passport/v1) and by the CFO's passkey over
//              the passport's SHA-256 under its own tag, SHA-256("purser/agent-passport/v1" ‖ hash): a passport
//              signature is never a payment approval (whose tag is purser/approve/v1) and an approval never a passport.
//   Trust      a verifier is given the company's keys and the CFO's enrolled, active passkeys from a source it trusts
//              (Purser's published keys for that company), never from inside the passport: a passport whose company
//              key or CFO passkey is not among them is refused (money-path review, 12 Dec, findings 1 and 2).
//   Spend      a request the agent signs with its own key (purser.agent-spend/v1). checkSpend is told what the
//              receiver is about to charge (payee, amount, currency), claims the nonce atomically, and takes the day's
//              and month's totals from Purser's spend counter (one count across every receiver): within, or refused;
//              over a limit the refusal is needs_cfo, never ok (findings 3 and 6).
//   Receipt    after a payment, the paying company signs payer passport, payee, amount, terms hash and payout id
//              (purser.agent-receipt/v1), checked against the paying company's published keys.
//   KYA card   who owns the agent, its key, its mandate in brief, its status and its record, signed by the company
//              (purser.agent-kya/v1): Know Your Agent, as Know Your Customer is for a person.
//   Chain      a sub-agent's receipt and KYA card also carry its delegation chain, the CFO's passport down to the
//              sub-passport that spent (ChainView, 20 Dec 2026), inside what the company signs.
//
// The core (this file) loads no passkey checker: src/agentpass/passport.ts adds src/passkey/storedSignature.ts's; Purser
// Cloud gives its own (cloud/src/agentPassRoutes.ts). Pure: no clock, store or network but what the caller passes. Every input from outside is parsed with zod first
// (CLAUDE.md, invariant 6); a verifier never throws: callbacks that throw, an invalid clock, anything unreadable is a
// refusal with a code. A passport grants nothing above itself: over a limit the payment goes through Purser's own
// approval and execution guard (invariants 1 and 2), never around it.

import { createHash } from "node:crypto";
import { z } from "zod";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { canonicalJson } from "../lib/canonicalJson.js";
import { readsAsWritten } from "../lib/unseen.js";
import { COMPOSITE_SCHEME, compositeKeyId, verifyComposite, type CompositeKey, type CompositeSignature, type CompositeSigner } from "../crypto/compositeSig.js";
import { cryptoRefusal } from "../config/cryptoAgility.js";

const enc = new TextEncoder();
const sha256Hex = (s: string) => createHash("sha256").update(s).digest("hex");
export const HEX64 = z.string().regex(/^[0-9a-f]{64}$/);
/** An instant, exactly as Date.prototype.toISOString writes it (milliseconds, Z), and a real calendar time. */
export const ISO = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/).refine((s) => { const t = Date.parse(s); return Number.isFinite(t) && new Date(t).toISOString() === s; }, "not a real time");
export const ms = (s: string) => Date.parse(s);
export const CENTS = z.number().int().min(1).max(100_000_000_000);
export const CUR = z.string().regex(/^[A-Z]{3}$/);
const B64U = z.string().regex(/^[A-Za-z0-9_-]+$/).max(4000);
export const KEY = z.object({ scheme: z.literal(COMPOSITE_SCHEME), key_id: z.string().regex(/^[0-9a-f]{16}$/), ed25519: B64U, ml_dsa_65: B64U }).strict();
export const SIG = z.object({ ed25519: B64U, ml_dsa_65: z.string().regex(/^[A-Za-z0-9_-]*$/).max(5000) }).strict();
/** Who an agent may ask to pay: a name that reads as it is written (src/lib/unseen.ts), since a person approves it by reading it. */
export const PAYEE = z.string().min(1).max(200).refine(readsAsWritten, "the payee holds characters no one sees or an unusual space, or no letter or digit");
export const LABEL = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,40}$/);
/** An agent's id, as a passport names it. */
export const AGENT_ID = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/);
/**
 * Action scopes (20 Dec 2026) are non-money permissions, verb:object: read:invoices, propose:payment. They never approve,
 * pay, sign or move money: above a passport only the CFO's passkey over the exact terms approves (invariant 1), and
 * checkSpend never reads a scope. So the verb is one of SCOPE_VERBS, an allow-list (money-path review, 20 Dec: a deny-list
 * of the word before ':' let approve_payment, approves, pay-out, wire, remit, disburse and move through), and the object,
 * once the nouns that only name money (MONEY_NOUNS: payment, payee, payable) are taken out, contains no stem that
 * approves or moves money anywhere in it (MONEY_WORDS; re-review: paymentapproval, wiretransfer, pay1).
 */
export const SCOPE_VERBS: readonly string[] = ["read", "list", "view", "search", "propose", "draft", "prepare", "annotate", "comment", "classify", "tag", "match", "reconcile", "summarize", "summarise", "notify", "ask"];
/** Stems that approve or move money: refused anywhere inside a scope's object (paymentapproval, wiretransfer, pay1). */
export const MONEY_WORDS: readonly string[] = ["approv", "authori", "pay", "execut", "transfer", "wire", "remit", "disburs", "sign", "spend", "spent", "releas", "withdraw", "send", "settl", "refund", "fund", "charg", "move", "moving", "sweep", "cash", "debit", "collect", "captur"];
/** Nouns that name money without moving it, taken out of the object (as whole tokens) before the stems are looked for: propose:payment, read:payees. */
export const MONEY_NOUNS: readonly string[] = ["payments", "payment", "payables", "payable", "payees", "payee"];
const scopeOk = (s: string): boolean => {
  const [verb, object] = s.split(":") as [string, string];
  // Nouns are taken out only as whole tokens (split on _ . -), then the rest is joined with no separator before the
  // stems are looked for (review, 20 Dec): view:w.i.r.e and read:trapaymentnsfer are refused, read:invoice-payments passes.
  const rest = object.split(/[_.-]/).filter((tok) => !MONEY_NOUNS.includes(tok)).join("");
  return SCOPE_VERBS.includes(verb) && !MONEY_WORDS.some((w) => rest.includes(w));
};
/** A named action scope, verb:object in lowercase (read:invoices, propose:payment): an allowed verb, no money word. */
export const SCOPE = z.string().regex(/^[a-z]{2,20}:[a-z][a-z0-9_.-]{0,60}$/).refine(scopeOk, "a scope's verb is one of read, list, view, search, propose, draft, prepare, annotate, comment, classify, tag, match, reconcile, summarize, notify, ask; and it never names approving, paying, signing or moving money");
export const SCOPES = z.array(SCOPE).min(1).max(50).refine((a) => new Set(a).size === a.length, "a scope is named once");
/** A WebAuthn assertion as the browser sends it, read before anything uses it. */
const Assertion = z.object({
  id: B64U.max(1400), rawId: B64U.max(1400), type: z.literal("public-key"),
  response: z.object({ clientDataJSON: B64U, authenticatorData: B64U, signature: B64U.max(6000), userHandle: B64U.max(200).optional() }).strict(),
  clientExtensionResults: z.record(z.string(), z.unknown()).optional(),
  authenticatorAttachment: z.enum(["platform", "cross-platform"]).optional(),
}).strict();

export const PASSPORT_SCHEMA = "purser.agent-passport/v1" as const;
/** The passport's own passkey tag: never the approval's (purser/approve/v1) nor the sign-in's. */
export const PASSPORT_TAG = "purser/agent-passport/v1";

/** What a passport (or a sub-passport) lets its agent spend: limits in integer cents, payees, categories, its window. */
export const Mandate = z.object({
  currency: CUR,
  per_payment_cents: CENTS,
  per_day_cents: CENTS,
  per_month_cents: CENTS,
  /** SHA-256 (hex) of each payee id the agent may pay; absent: any payee within the limits. */
  payees_sha256: z.array(HEX64).min(1).max(500).optional(),
  /** What the agent may buy (labels the receiver matches); absent: anything within the limits. */
  categories: z.array(LABEL).min(1).max(50).optional(),
  valid_from: ISO,
  valid_until: ISO,
}).strict();
export type Mandate = z.infer<typeof Mandate>;

export const PassportBody = z.object({
  schema: z.literal(PASSPORT_SCHEMA),
  passport_id: z.string().regex(/^ap_[A-Za-z0-9]{8,40}$/),
  company: z.object({ name: z.string().min(1).max(200), key: KEY }).strict(),
  agent: z.object({ id: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/), name: z.string().min(1).max(120), key: KEY }).strict(),
  mandate: Mandate,
  /** Named non-money action scopes (read:invoices, propose:payment); absent: none. No scope ever approves a payment. */
  scopes: SCOPES.optional(),
  /** Where the agent asks when a payment is over a limit: Purser, which notifies the CFO's phone. */
  over_mandate: z.object({ ask: z.literal("cfo"), url: z.string().url().max(300) }).strict(),
  /** Which of the company's CFO passkeys signed (its credential id): the key itself comes from the verifier's trust. */
  cfo: z.object({ name: z.string().min(1).max(120), credential_id: B64U.max(1400) }).strict(),
  issued_at: ISO,
}).strict().superRefine((b, ctx) => {
  const m = b.mandate;
  if (m.per_payment_cents > m.per_day_cents) ctx.addIssue({ code: "custom", message: "per_payment_cents is above per_day_cents" });
  if (m.per_day_cents > m.per_month_cents) ctx.addIssue({ code: "custom", message: "per_day_cents is above per_month_cents" });
  if (!(ms(m.valid_from) < ms(m.valid_until))) ctx.addIssue({ code: "custom", message: "valid_from is not before valid_until" });
  if (b.agent.key.key_id !== compositeKeyId(b.agent.key)) ctx.addIssue({ code: "custom", message: "the agent key's id does not match the key" });
  if (b.company.key.key_id !== compositeKeyId(b.company.key)) ctx.addIssue({ code: "custom", message: "the company key's id does not match the key" });
});
export type PassportBody = z.infer<typeof PassportBody>;

export const Passport = z.object({ body: PassportBody, company_signature: SIG, cfo_signature: Assertion }).strict();
export type Passport = z.infer<typeof Passport>;

/** The passport's hash: SHA-256 of its body in canonical JSON. */
export const passportSha256 = (body: PassportBody): string => sha256Hex(canonicalJson(body));
/** What the CFO's passkey signs: base64url of SHA-256(PASSPORT_TAG ‖ the hash's 32 bytes). */
export function passportChallenge(hashHex: string): string {
  if (!/^[0-9a-f]{64}$/.test(hashHex)) throw new Error("a passport hash is 64 lowercase hex characters");
  return createHash("sha256").update(PASSPORT_TAG).update(Buffer.from(hashHex, "hex")).digest("base64url");
}

export type Refusal = { ok: false; code: string; reason: string };
export const no = (code: string, reason: string): Refusal => ({ ok: false, code, reason });
export const issues = (e: z.ZodError) => e.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ").slice(0, 300);
/** A caller's callback, failing closed: one that throws counts as "yes" for a refusal check (revoked, seen). */
export const safe = <T>(f: () => T, onThrow: T): T => { try { return f(); } catch { return onThrow; } };

/** The company seals a body the CFO approved under the passport tag (Purser's own flow gets that assertion). */
export function sealPassport(body: PassportBody, company: CompositeSigner, cfoAssertion: AuthenticationResponseJSON): Passport {
  const b = PassportBody.parse(body);
  if (b.company.key.key_id !== company.key_id) throw new Error("the passport names another company key");
  return Passport.parse({ body: b, company_signature: company.sign("agentPassport", enc.encode(canonicalJson(b))), cfo_signature: cfoAssertion });
}

/** What a verifier trusts, from Purser's published keys for the company, never from the passport itself. */
export interface Trust {
  /** The company's composite keys (current, and the previous during a rotation). At least one. */
  companyKeys: readonly { ed25519: string; ml_dsa_65: string }[];
  /** The company's CFO passkeys that are enrolled and active now. A revoked one is simply not here. At least one. */
  cfoKeys: readonly PinnedKey[];
}
/** A CFO passkey the verifier trusts: its id, COSE public key (base64url), and the site it is bound to (as src/passkey/storedSignature.ts PinnedKey). */
export interface PinnedKey { credential_id: string; public_key: string; rp_id: string; origin: string }
/**
 * Checks the CFO's passkey assertion over a passport: it must be over exactly `challenge` (the passport tag's), by `key`.
 * The core takes it from the caller so that it loads no passkey checker of its own: src/agentpass/passport.ts gives
 * src/passkey/storedSignature.ts's; Purser Cloud, whose Worker starts without it, checks the assertion when the CFO
 * issues the passport (cloud/src/agentPassRoutes.ts) and keeps the passport in its own database.
 */
export type CfoVerify = (assertion: unknown, sha256: string, key: PinnedKey, challenge: string) => { ok: true } | { ok: false; reason: string };
export interface PassportCheck { now: Date; trust: Trust; revoked?: (passportId: string, sha: string) => boolean; cfoVerify?: CfoVerify }

/** A passport, checked against what the verifier trusts: shape, the company's two signatures, the CFO's passkey, the window, revocation. */
export function verifyPassport(input: unknown, o: PassportCheck): { ok: true; sha256: string; body: PassportBody } | Refusal {
  const now = o.now instanceof Date ? o.now.getTime() : NaN;
  if (!Number.isFinite(now)) return no("clock", "the verifier's clock is not a time");
  if (!o.trust?.companyKeys?.length) return no("no_company_trust", "no trusted company key given: a passport is checked against the company's published keys only");
  if (!o.trust.cfoKeys?.length) return no("no_cfo_trust", "no trusted CFO passkey given: a passport is checked against the company's enrolled CFO passkeys only");
  const p = Passport.safeParse(input);
  if (!p.success) return no("malformed", `the passport cannot be read: ${issues(p.error)}`);
  const b = p.data.body;
  const trusted = o.trust.companyKeys.find((k) => k.ed25519 === b.company.key.ed25519 && k.ml_dsa_65 === b.company.key.ml_dsa_65);
  if (!trusted) return no("company_not_trusted", "the passport's company key is not one of the company's published keys");
  const c = verifyComposite("agentPassport", enc.encode(canonicalJson(b)), b.company.key, p.data.company_signature, trusted);
  if (!c.ok) return no(`company_${c.code}`, `the company's signature: ${c.why}`);
  const cfoKey = o.trust.cfoKeys.find((k) => k.credential_id === b.cfo.credential_id);
  if (!cfoKey) return no("cfo_not_trusted", "the passport names a passkey that is not one of the company's enrolled, active CFO passkeys");
  const sha = passportSha256(b);
  // The passport tag rides the approval challenge's switch: with v1 taken off the crypto-agility list (SHA-256 or the
  // tagged challenge no longer trusted), no passport is honoured either (money-path re-review, 12 Dec).
  const off = cryptoRefusal("challenge-version", "v1");
  if (off) return no("challenge_off", `the CFO's passkey: ${off}`);
  if (!o.cfoVerify) return no("no_cfo_verifier", "no passkey checker given: a passport's CFO signature is always checked");
  const cfo = safe<{ ok: true } | { ok: false; reason: string }>(() => o.cfoVerify!(p.data.cfo_signature, sha, cfoKey, passportChallenge(sha)), { ok: false, reason: "the passkey checker failed" });
  if (!cfo || cfo.ok !== true) return no("cfo_signature", `the CFO's passkey: ${cfo && "reason" in cfo ? cfo.reason : "not checked"}`);
  if (now < ms(b.mandate.valid_from)) return no("not_yet_valid", `the passport is valid from ${b.mandate.valid_from}`);
  if (now >= ms(b.mandate.valid_until)) return no("expired", `the passport expired at ${b.mandate.valid_until}`);
  if (o.revoked && safe(() => o.revoked!(b.passport_id, sha) === true, true)) return no("revoked", "the company revoked this passport, or its revocation list could not be read");
  return { ok: true, sha256: sha, body: b };
}

export const SpendRequest = z.object({
  schema: z.literal("purser.agent-spend/v1"),
  passport_sha256: HEX64,
  nonce: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/),
  payee: PAYEE,
  amount_cents: CENTS,
  currency: CUR,
  category: LABEL.optional(),
  memo: z.string().max(200).optional(),
  /** For a payment through a checkout (ACP): the session this one request is for. Signed, so one reservation is one allowance. */
  checkout_session_id: z.string().min(1).max(200).optional(),
  at: ISO,
}).strict();
export type SpendRequest = z.infer<typeof SpendRequest>;

/** The agent signs a request with its own key (it holds the secret; Purser Cloud never derives an agent's key). */
export function signSpend(req: SpendRequest, agent: CompositeSigner): { request: SpendRequest; signature: CompositeSignature } {
  const r = SpendRequest.parse(req);
  return { request: r, signature: agent.sign("agentSpend", enc.encode(canonicalJson(r))) };
}

/** What Purser's spend counter answers for one reservation (money-path review, 12 Dec, re-review finding 1). */
export type Reservation = { result: "reserved"; left_today_cents: number; left_month_cents: number } | { result: "over_day" | "over_month" | "replayed" | "revoked" };
/**
 * Purser's spend counter: in one atomic step, refuses a nonce seen before for this passport, refuses an amount that
 * would take the passport's UTC day or month over its limit, else records the nonce and adds the amount to both. One
 * count across every receiver and every concurrent request: two requests that each fit but together do not, the
 * second is over. Purser Cloud keeps it in one D1 transaction; memoryReserver is the same rules in one process.
 */
export type Reserve = (r: { passport_sha256: string; nonce: string; amount_cents: number; at: Date; per_day_cents: number; per_month_cents: number; request_sha256?: string; payee?: string; currency?: string }) => Reservation | Promise<Reservation>;

/** Purser's approval tag (src/passkey/storedSignature.ts APPROVE_TAG): what a payment approval's passkey signs, tagged. */
export const APPROVE_TAG = "purser/approve/v1";
/** The approval challenge of a terms hash, SHA-256("purser/approve/v1" ‖ hash) as base64url: as storedSignature's challengeFor. */
export function approvalChallengeOf(hashHex: string): string {
  if (!/^[0-9a-f]{64}$/.test(hashHex)) throw new Error("a terms hash is 64 lowercase hex characters");
  return createHash("sha256").update(APPROVE_TAG).update(Buffer.from(hashHex, "hex")).digest("base64url");
}

/**
 * Above the passport, the CFO's own decision on one exact request (invariant 1): Purser keeps an ask per request and the
 * CFO signs SHA-256("purser/approve/v1" ‖ the request's SHA-256) with the passkey. `approved` says whether the CFO
 * approved exactly this request under this passport; `reserveNonce` reserves its nonce once (the day's and month's totals
 * are not raised by it: the CFO decided above them). Both fail closed.
 */
export interface CfoApproved {
  approved(request_sha256: string, passport_sha256: string): boolean | Promise<boolean>;
  reserveNonce(r: { passport_sha256: string; nonce: string; amount_cents: number; at: Date; request_sha256?: string; payee?: string; currency?: string }): "reserved" | "replayed" | "revoked" | Promise<"reserved" | "replayed" | "revoked">;
}

export interface SpendContext extends PassportCheck {
  /** What this receiver is about to charge: the request must be exactly this. */
  expect: { payee: string; amount_cents: number; currency: string; checkout_session_id?: string };
  /** Purser's spend counter (atomic: nonce, day and month in one step). */
  reserve: Reserve;
  /** How far the request's time may be from now, either side (default five minutes, at most fifteen). A nonce is kept at least twice as long. */
  windowMs?: number;
  /** Over a limit: whether the CFO approved exactly this request with the passkey (absent: never). */
  cfoApproved?: CfoApproved;
}

/** What was checked and reserved: an allowance or a receipt is built from this, never from a request handed in separately. */
export interface CheckedCharge { request_sha256: string; payee: string; amount_cents: number; currency: string; nonce: string; checkout_session_id?: string; passport_valid_until: string }
export type SpendAnswer =
  | { ok: true; decision: "within"; passport_sha256: string; charge: CheckedCharge; left_today_cents: number; left_month_cents: number }
  | { ok: true; decision: "cfo_approved"; passport_sha256: string; charge: CheckedCharge; left_today_cents: null; left_month_cents: null }
  | (Refusal & { ask?: string; request_sha256?: string });

/** Purser's counter in one process (tests, a single receiver): the same rules, atomic because nothing runs between its steps. */
export function memoryReserver(): Reserve {
  const nonces = new Set<string>(), day = new Map<string, number>(), month = new Map<string, number>();
  return (r) => {
    const d = `${r.passport_sha256}|${r.at.toISOString().slice(0, 10)}`, m = `${r.passport_sha256}|${r.at.toISOString().slice(0, 7)}`, n = `${r.passport_sha256}|${r.nonce}`;
    if (nonces.has(n)) return { result: "replayed" };
    const dd = (day.get(d) ?? 0) + r.amount_cents, mm = (month.get(m) ?? 0) + r.amount_cents;
    if (dd > r.per_day_cents) return { result: "over_day" };
    if (mm > r.per_month_cents) return { result: "over_month" };
    nonces.add(n); day.set(d, dd); month.set(m, mm);
    return { result: "reserved", left_today_cents: r.per_day_cents - dd, left_month_cents: r.per_month_cents - mm };
  };
}

/**
 * A spend request against its passport and what the receiver is about to charge. ok only when everything holds; over a
 * limit (one payment, the day, the month) the answer is the refusal needs_cfo with where to ask: the CFO decides, on
 * Purser, with the passkey. Refused before that: a passport that does not verify, a request that cannot be read, is
 * not for this passport or not for this charge, the agent's signature, another currency, a payee or category not
 * allowed, a time out of the window, a nonce already claimed, totals that are not known.
 */
export async function checkSpend(passport: unknown, request: unknown, signature: unknown, o: SpendContext): Promise<SpendAnswer> {
  const v = verifyPassport(passport, o);
  if (!v.ok) return v;
  const r = SpendRequest.safeParse(request);
  if (!r.success) return no("request_malformed", `the request cannot be read: ${issues(r.error)}`);
  const s = SIG.safeParse(signature);
  if (!s.success) return no("request_signature", "the request carries no readable signature");
  const q = r.data, m = v.body.mandate;
  if (q.passport_sha256 !== v.sha256) return no("other_passport", "the request names another passport");
  const sig = verifyComposite("agentSpend", enc.encode(canonicalJson(q)), v.body.agent.key, s.data, { ed25519: v.body.agent.key.ed25519, ml_dsa_65: v.body.agent.key.ml_dsa_65 });
  if (!sig.ok) return no(`request_${sig.code}`, `the agent's signature: ${sig.why}`);
  const e = o.expect;
  if (!e || q.payee !== e.payee || q.amount_cents !== e.amount_cents || q.currency !== e.currency || (q.checkout_session_id ?? null) !== (e.checkout_session_id ?? null)) return no("not_this_charge", "the request is not for what this receiver is charging (payee, amount, currency or checkout session)");
  const win = Math.min(o.windowMs ?? 5 * 60_000, 15 * 60_000);
  if (!(Math.abs(ms(q.at) - o.now.getTime()) <= win)) {
    // A request the CFO approved over its passport may come back later than the window (the CFO took a while), up to a
    // day after it was made, never before it: its nonce is still reserved once. Anything else is stale.
    let approvedLate: boolean;
    const age = o.now.getTime() - ms(q.at);
    if (o.cfoApproved && age > 0 && age <= 24 * 3_600_000) {
      try { approvedLate = (await o.cfoApproved.approved(sha256Hex(canonicalJson(q)), v.sha256)) === true; } catch { approvedLate = false; }
    } else approvedLate = false;
    if (!approvedLate) return no("stale", "the request's time is outside the window");
  }
  if (q.currency !== m.currency) return no("currency", `the passport spends ${m.currency}, not ${q.currency}`);
  if (m.payees_sha256 && !m.payees_sha256.includes(sha256Hex(q.payee))) return no("payee_not_allowed", "the passport does not list this payee");
  if (m.categories && (!q.category || !m.categories.includes(q.category))) return no("category_not_allowed", "the passport does not allow this category");
  const ask = v.body.over_mandate.url;
  const reqSha = sha256Hex(canonicalJson(q));
  const charge: CheckedCharge = { request_sha256: reqSha, payee: q.payee, amount_cents: q.amount_cents, currency: q.currency, nonce: q.nonce, passport_valid_until: m.valid_until, ...(q.checkout_session_id ? { checkout_session_id: q.checkout_session_id } : {}) };
  // Over a limit: needs_cfo, unless the CFO approved exactly this request with the passkey; then its nonce is reserved once.
  const over = async (reason: string): Promise<SpendAnswer> => {
    let yes: boolean;
    try { yes = o.cfoApproved ? (await o.cfoApproved.approved(reqSha, v.sha256)) === true : false; } catch { yes = false; }
    if (!yes) return { ...no("needs_cfo", reason), ask, request_sha256: reqSha };
    let r: unknown;
    try { r = await o.cfoApproved!.reserveNonce({ passport_sha256: v.sha256, nonce: q.nonce, amount_cents: q.amount_cents, at: o.now, request_sha256: reqSha, payee: q.payee, currency: q.currency }); } catch { r = null; }
    if (r === "replayed") return no("replayed", "this request was reserved before");
    if (r === "revoked") return no("revoked", "the company revoked this passport");
    if (r !== "reserved") return no("counter_unavailable", "Purser's spend counter did not answer: nothing is accepted without it");
    return { ok: true, decision: "cfo_approved", passport_sha256: v.sha256, charge, left_today_cents: null, left_month_cents: null };
  };
  if (q.amount_cents > m.per_payment_cents) return over("over the passport's limit for one payment: the CFO signs it on Purser");
  // Reserved last, once every other check has passed, in one atomic step on Purser's counter: the nonce, the day, the month.
  let res: Reservation | null;
  try { res = await o.reserve({ passport_sha256: v.sha256, nonce: q.nonce, amount_cents: q.amount_cents, at: o.now, per_day_cents: m.per_day_cents, per_month_cents: m.per_month_cents, request_sha256: reqSha, payee: q.payee, currency: q.currency }); } catch { res = null; }
  if (!res || typeof res !== "object") return no("counter_unavailable", "Purser's spend counter did not answer: nothing is accepted without it");
  if (res.result === "replayed") return no("replayed", "this request was reserved before");
  if (res.result === "revoked") return no("revoked", "the company revoked this passport");
  if (res.result === "over_day") return over("over the passport's daily limit: the CFO signs it on Purser");
  if (res.result === "over_month") return over("over the passport's monthly limit: the CFO signs it on Purser");
  if (res.result !== "reserved" || !Number.isSafeInteger(res.left_today_cents) || !Number.isSafeInteger(res.left_month_cents) || res.left_today_cents < 0 || res.left_month_cents < 0) return no("counter_unavailable", "Purser's spend counter answered something it cannot mean");
  return { ok: true, decision: "within", passport_sha256: v.sha256, charge, left_today_cents: res.left_today_cents, left_month_cents: res.left_month_cents };
}

/**
 * A spend's delegation chain as a receipt or KYA card shows it (20 Dec 2026, src/agentpass/delegation.ts): the CFO's
 * passport first (depth 0), then each sub-passport down to the agent that spent, by SHA-256 and agent id. Absent for the
 * passport's own agent. Part of what the company signs, so the chain cannot be added, dropped or reordered afterwards.
 */
export const ChainView = z.array(z.object({ depth: z.number().int().min(0).max(3), sha256: HEX64, agent_id: AGENT_ID }).strict()).min(2).max(4)
  .refine((c) => c.every((l, i) => l.depth === i), "a chain runs from the CFO's passport (depth 0) down, one link at a time")
  .refine((c) => new Set(c.map((l) => l.sha256)).size === c.length, "a chain names each passport once");
export type ChainView = z.infer<typeof ChainView>;

export const ReceiptBody = z.object({
  schema: z.literal("purser.agent-receipt/v1"),
  payer_passport_sha256: HEX64,
  payer_agent: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/),
  payee: z.string().min(1).max(200),
  payee_passport_sha256: HEX64.optional(),
  amount_cents: CENTS,
  currency: CUR,
  terms_sha256: HEX64,
  payout_id: z.string().regex(/^[A-Za-z0-9_.:-]{1,120}$/),
  approved_by: z.enum(["passport", "cfo_passkey"]),
  at: ISO,
  /** A sub-agent's spend: the chain from the CFO's passport to the payer's sub-passport (its last link is the payer). */
  chain: ChainView.optional(),
}).strict().refine((b) => !b.chain || (b.chain[b.chain.length - 1]!.sha256 === b.payer_passport_sha256 && b.chain[b.chain.length - 1]!.agent_id === b.payer_agent), "a receipt's chain ends at its payer");
export type ReceiptBody = z.infer<typeof ReceiptBody>;

const pub = (s: CompositeSigner): CompositeKey => ({ scheme: s.scheme, key_id: s.key_id, ed25519: s.ed25519, ml_dsa_65: s.ml_dsa_65 });

/** The paying company's receipt for an agent-to-agent payment: both sides keep it. */
export function issueReceipt(body: ReceiptBody, company: CompositeSigner): { body: ReceiptBody; key: CompositeKey; signature: CompositeSignature } {
  const b = ReceiptBody.parse(body);
  return { body: b, key: pub(company), signature: company.sign("agentReceipt", enc.encode(canonicalJson(b))) };
}

/** A receipt, checked against the paying company's published keys (required: a self-signed receipt proves nothing). */
export function verifyReceipt(input: unknown, payerCompanyKeys: readonly { ed25519: string; ml_dsa_65: string }[]): { ok: true; body: ReceiptBody } | Refusal {
  if (!payerCompanyKeys?.length) return no("no_company_trust", "no trusted company key given");
  const p = z.object({ body: ReceiptBody, key: KEY, signature: SIG }).strict().safeParse(input);
  if (!p.success) return no("malformed", "the receipt cannot be read");
  const trusted = payerCompanyKeys.find((k) => k.ed25519 === p.data.key.ed25519 && k.ml_dsa_65 === p.data.key.ml_dsa_65);
  if (!trusted) return no("company_not_trusted", "the receipt is signed by a key the paying company did not publish");
  const c = verifyComposite("agentReceipt", enc.encode(canonicalJson(p.data.body)), p.data.key, p.data.signature, trusted);
  return c.ok ? { ok: true, body: p.data.body } : no(c.code, c.why);
}

export interface TrackRecord { since: string; payments: number; within_passport: number; cfo_approved: number; refused: number; disputes: number }
const COUNT = z.number().int().min(0).max(1e9);
export const KyaBody = z.object({
  schema: z.literal("purser.agent-kya/v1"),
  agent: z.object({ id: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/), name: z.string().min(1).max(120), key_id: z.string().regex(/^[0-9a-f]{16}$/) }).strict(),
  owner: z.object({ company: z.string().min(1).max(200), company_key_id: z.string().regex(/^[0-9a-f]{16}$/) }).strict(),
  passport: z.object({ sha256: HEX64, status: z.enum(["active", "revoked", "expired"]), currency: CUR, per_payment_cents: CENTS, valid_until: ISO }).strict(),
  record: z.object({ since: ISO, payments: COUNT, within_passport: COUNT, cfo_approved: COUNT, refused: COUNT, disputes: COUNT }).strict()
    .refine((r) => r.within_passport + r.cfo_approved <= r.payments, "more approved payments than payments"),
  approvals: z.literal("above the passport, the CFO signs the exact terms with a passkey"),
  at: ISO,
  /** A sub-agent's card: the chain from the CFO's passport to this sub-passport (its last link is this card's passport). */
  chain: ChainView.optional(),
}).strict().refine((b) => !b.chain || (b.chain[b.chain.length - 1]!.sha256 === b.passport.sha256 && b.chain[b.chain.length - 1]!.agent_id === b.agent.id), "a card's chain ends at its own passport");
export type KyaBody = z.infer<typeof KyaBody>;

/** The company signs a KYA card it built (purser.agent-kya/v1): a passport's (kyaCard) or a sub-passport's (delegation.ts subKyaCard). */
export function signKya(card: KyaBody, company: CompositeSigner): { body: KyaBody; key: CompositeKey; signature: CompositeSignature } {
  const b = KyaBody.parse(card);
  if (b.owner.company_key_id !== company.key_id) throw new Error("the card names another company key");
  return { body: b, key: pub(company), signature: company.sign("agentKya", enc.encode(canonicalJson(b))) };
}

/** Know Your Agent: a card the company signs, from a passport body (its hash recomputed here), its status and its record. */
export function kyaCard(body: PassportBody, status: "active" | "revoked" | "expired", record: TrackRecord, at: string, company: CompositeSigner) {
  const b = PassportBody.parse(body);
  if (b.company.key.key_id !== company.key_id) throw new Error("the passport names another company key");
  const card = KyaBody.parse({ schema: "purser.agent-kya/v1", agent: { id: b.agent.id, name: b.agent.name, key_id: b.agent.key.key_id }, owner: { company: b.company.name, company_key_id: b.company.key.key_id },
    passport: { sha256: passportSha256(b), status, currency: b.mandate.currency, per_payment_cents: b.mandate.per_payment_cents, valid_until: b.mandate.valid_until }, record, approvals: "above the passport, the CFO signs the exact terms with a passkey", at });
  return signKya(card, company);
}

/**
 * A KYA card, checked against the owning company's published keys; the card's owner must be that signing key. Given a
 * clock (24 Dec 2026), a card whose passport has ended since it was signed is refused too: give one whenever the card is
 * relied on now. Without a clock the signature and the owner are checked, and the card's own status is what it says.
 */
export function verifyKya(input: unknown, ownerCompanyKeys: readonly { ed25519: string; ml_dsa_65: string }[], o: { now?: Date } = {}): { ok: true; body: KyaBody } | Refusal {
  if (!ownerCompanyKeys?.length) return no("no_company_trust", "no trusted company key given");
  const p = z.object({ body: KyaBody, key: KEY, signature: SIG }).strict().safeParse(input);
  if (!p.success) return no("malformed", "the KYA card cannot be read");
  if (p.data.body.owner.company_key_id !== p.data.key.key_id || p.data.key.key_id !== compositeKeyId(p.data.key)) return no("owner_key", "the card's owner is not the key that signed it");
  const trusted = ownerCompanyKeys.find((k) => k.ed25519 === p.data.key.ed25519 && k.ml_dsa_65 === p.data.key.ml_dsa_65);
  if (!trusted) return no("company_not_trusted", "the card is signed by a key the owning company did not publish");
  const c = verifyComposite("agentKya", enc.encode(canonicalJson(p.data.body)), p.data.key, p.data.signature, trusted);
  if (!c.ok) return no(c.code, c.why);
  if (o.now !== undefined) {
    const now = o.now instanceof Date ? o.now.getTime() : NaN;
    if (!Number.isFinite(now)) return no("clock", "the verifier's clock is not a time");
    if (now >= ms(p.data.body.passport.valid_until)) return no("expired", `the card's passport ended at ${p.data.body.passport.valid_until}: ask for a new card`);
  }
  return { ok: true, body: p.data.body };
}
