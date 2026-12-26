// The notary's decision. It co-signs a payment only when it has checked, itself, from what it holds:
//   1. the terms are exact canonical JSON and hash to the terms_sha256 it is sent (recomputed, never taken);
//   2. they are a payment the notary understands (invoice_payment, supplier_payment) whose signed request id is the one
//      the co-signature will name;
//   3. the approval window: the terms have not expired and do not run longer than the policy allows;
//   4. the policy snapshot the CFO enrolled: the currency, the most for one payment, the payee on the allow-list; and
//      its quorum: this notary is pinned in it, and the amount falls in a tier that counts this notary;
//   5. every passkey leg verifies against the keys IT pinned for the company (challenge SHA-256("purser/approve/v1" ‖
//      terms_sha256)), with as many people as the policy needs; a passkey with a pinned post-quantum leg counts only
//      with that leg's ML-DSA signature over the same challenge, and, where the company requires hybrid (the
//      enrolment's policy.hybrid, or the request's hybrid_required), a passkey with no pinned leg counts for nothing;
//   6. it never co-signed these terms or this request id before (the replay store); the same terms under the same
//      request id asked again get the same co-signature back (a lost answer), never a new one.
// Only then: the hybrid co-signature over ("purser.notary/v1" ‖ terms_sha256 ‖ policy_sha256 ‖ request id ‖ time), with
// policy_sha256 the hash of the enrolment in force here, recorded on disk before it is returned. Every refusal says why,
// without the terms' content. Recording an enrolment returns the notary's signed receipt of it (policyReceipt).

import { z } from "zod";
import { cents, HEX64, ISO_UTC, parseCanonical, REQUEST_ID, sha256Hex } from "./canonical.js";
import { cosign, policyReceipt, type Cosignature, type PolicyReceipt } from "./cosign.js";
import { approvedBy, assertionSchema, readEnrolment, TERMS_SCHEMAS, tierFor } from "./enrolment.js";
import type { NotaryKeys } from "./keys.js";
import type { NotaryStore } from "./store.js";

/** The payments the notary co-signs: a transfer to one beneficiary under one request id. */
export const PAYMENT_KINDS = ["invoice_payment", "supplier_payment"] as const;
const MAX_TERMS = 64 * 1024;

/**
 * The notarize request's wire version (PAP-1 section 9.3). v2 carries, for each CFO signature, the bound post-quantum
 * leg's signature too, and the company's hybrid requirement. A request without it (v1) is refused, and a notary that
 * predates v2 refuses a v2 request (its strict schema has no `v`): neither side misreads the other.
 */
export const NOTARIZE_V = "purser.notarize/v2";

export const notarizeSchema = z.object({
  v: z.literal(NOTARIZE_V),
  company: z.string().min(1).max(64),
  /** The payment terms, exactly as their canonical JSON (RFC 8785). */
  terms: z.string().min(2).max(MAX_TERMS),
  terms_sha256: z.string().regex(HEX64),
  request_id: z.string().regex(REQUEST_ID),
  /** Every CFO signature (ES256) and its bound post-quantum leg (ML-DSA), over the same challenge. */
  assertions: z.array(assertionSchema).min(1).max(12),
  /** Purser's hybrid requirement (the guard's own signal): true can only add to what the enrolment requires. */
  hybrid_required: z.boolean(),
}).strict();

export const enrolSchema = z.object({
  terms: z.string().min(2).max(MAX_TERMS),
  /** Optional: when sent, it must be the hash the notary recomputes. */
  terms_sha256: z.string().regex(HEX64).optional(),
  assertions: z.array(assertionSchema).min(1).max(10),
}).strict();

export interface NotaryDeps {
  keys: NotaryKeys; store: NotaryStore; now: () => Date; enrolDelayMs: number;
  /** Why this notary may not work now (./trustList.ts), or null; not set: it was not asked to keep a trust list. */
  trust?: () => string | null;
}

export type Refusal = { ok: false; status: 400 | 403 | 409; code: string; reason: string };
export type NotarizeResult = { ok: true; cosignature: Cosignature; again: boolean; company: string } | Refusal;

const refuse = (status: Refusal["status"], code: string, reason: string): Refusal => ({ ok: false, status, code, reason });
const issues = (e: z.ZodError) => e.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; ").slice(0, 300);

export function notarize(d: NotaryDeps, body: unknown): NotarizeResult {
  const parsed = notarizeSchema.safeParse(body);
  if (!parsed.success) return refuse(400, "bad_request", issues(parsed.error));
  const req = parsed.data;
  const now = d.now();
  const c = paymentChecks(d, req, now);
  if (!c.ok) return c;
  const { enrolled, sha, rid, tier, me } = c;
  const e = enrolled.enrolment;
  if (!tier) return refuse(403, "below_tiers", `${c.currency} ${c.amount} is at or below the lowest notary tier (${e.policy.currency} ${e.quorum.tiers[0]!.above}): no notary co-signs it`);
  if (!tier.from.includes(me.name)) return refuse(403, "not_for_this_tier", `${me.name} is not one of the notaries that count above ${e.policy.currency} ${tier.above} (${tier.from.join(", ")})`);

  // 5. Every passkey leg, against the notary's own pinned keys.
  const signed = approvedBy(e, sha, req.assertions, req.hybrid_required);
  if (!signed.ok) return refuse(403, "not_approved", signed.reason);

  // 6. Never twice.
  const before = d.store.given(req.company, sha, rid);
  if (before.byTerms || before.byRequest) {
    const same = before.byTerms && before.byTerms === before.byRequest && before.byTerms.company === req.company;
    if (same) return { ok: true, cosignature: before.byTerms!.cosignature, again: true, company: req.company };
    return refuse(409, "replay", before.byTerms ? "these terms were already notarized under another request id: the notary co-signs one payout per terms" : "this request id was already notarized for other terms");
  }
  const cs = cosign(d.keys, sha, enrolled.terms_sha256, rid, now.toISOString());
  d.store.recordNotarized(req.company, cs);
  return { ok: true, cosignature: cs, again: false, company: req.company };
}

/** What checks 1 to 4 leave the notary knowing about a payment: its enrolment, its fields, its tier (null: below them) and itself. */
export interface PaymentFacts {
  ok: true;
  enrolled: NonNullable<ReturnType<NotaryStore["active"]>>;
  sha: string; rid: string; amount: string; currency: string; payee: string; expires: string; amountCents: bigint;
  tier: ReturnType<typeof tierFor>; me: { name: string };
}

/**
 * Checks 1 to 4 above, from what the notary holds: the enrolment in force, the canonical terms and their recomputed hash,
 * a payment kind it reads, the signed request id, the window, the policy snapshot, and that this notary is in the
 * company's quorum. The bank-key release (./bankKey.ts) runs exactly these before it decides anything else.
 */
export function paymentChecks(d: NotaryDeps, req: { company: string; terms: string; terms_sha256: string; request_id: string }, now: Date): PaymentFacts | Refusal {
  const old = d.trust?.() ?? null;
  if (old) return refuse(403, "trust_list", old);
  const enrolled = d.store.active(req.company, now);
  if (!enrolled) return refuse(403, "not_enrolled", "this company has no enrolment in force with the notary");
  const e = enrolled.enrolment;

  let terms: Record<string, unknown>;
  try { terms = parseCanonical(req.terms, "the terms"); } catch (err) { return refuse(400, "not_canonical", (err as Error).message); }
  const sha = sha256Hex(req.terms);
  if (sha !== req.terms_sha256) return refuse(409, "hash_mismatch", `the terms hash to ${sha}, not to the terms_sha256 sent`);
  if (!(TERMS_SCHEMAS as readonly unknown[]).includes(terms.schema)) return refuse(403, "unknown_schema", "the terms' schema is not one the notary reads");
  if (!(PAYMENT_KINDS as readonly unknown[]).includes(terms.kind)) return refuse(403, "not_a_payment", `the notary co-signs ${PAYMENT_KINDS.join(" and ")} only`);
  const { amount, currency, beneficiary_id: payee, transfer_request_id: rid, expires_at: expires } = terms;
  if (typeof amount !== "string" || typeof currency !== "string" || typeof payee !== "string" || typeof rid !== "string" || typeof expires !== "string") return refuse(403, "malformed_terms", "the terms lack amount, currency, beneficiary_id, transfer_request_id or expires_at");
  if (rid !== req.request_id) return refuse(409, "request_id_mismatch", "the request id is not the one the signed terms name");

  // 3. The window.
  if (!ISO_UTC.test(expires)) return refuse(403, "outside_window", "the terms' expiry is not a UTC time");
  const left = Date.parse(expires) - now.getTime();
  if (!(left > 0)) return refuse(403, "outside_window", `the terms expired at ${expires}`);
  if (left > Number(e.policy.max_window_hours) * 3_600_000) return refuse(403, "outside_window", `the terms run until ${expires}, longer than the ${e.policy.max_window_hours} hours the policy allows`);

  // 4. The policy snapshot the CFO enrolled.
  if (currency !== e.policy.currency) return refuse(403, "policy_currency", `the notary co-signs ${e.policy.currency} payments only for this company`);
  let amountCents: bigint;
  try { amountCents = cents(amount); } catch { return refuse(403, "malformed_terms", "the amount is not a two-decimal string"); }
  if (amountCents > cents(e.policy.max_amount)) return refuse(403, "policy_amount", `${currency} ${amount} is above the ${e.policy.currency} ${e.policy.max_amount} the policy allows for one payment`);
  if (!e.policy.payees.includes(payee)) return refuse(403, "policy_payee", `the payee is not on the allow-list the CFO enrolled (payees_sha256 ${e.policy.payees_sha256.slice(0, 16)}…)`);
  // The quorum: this notary is one of the company's; the tier this amount falls in (null: at or below the lowest).
  const me = e.quorum.notaries.find((n) => n.key_id === d.keys.keyId);
  if (!me) return refuse(403, "not_in_quorum", `this notary (key ${d.keys.keyId}) is not pinned in the company's notary policy`);
  return { ok: true, enrolled, sha, rid, amount, currency, payee, expires, amountCents, tier: tierFor(e, amountCents), me };
}

export type EnrolResult = { ok: true; company: string; version: string; terms_sha256: string; active_from: string; receipt: PolicyReceipt } | Refusal;

/**
 * A later version of a company's enrolment, over HTTP: signed by the keys the notary already trusts for it, under their
 * rule; counts after the delay. The first enrolment is refused here (only the console makes one).
 */
export function enrolUpdate(d: NotaryDeps, body: unknown): EnrolResult {
  const parsed = enrolSchema.safeParse(body);
  if (!parsed.success) return refuse(400, "bad_request", issues(parsed.error));
  let doc: ReturnType<typeof readEnrolment>;
  try { doc = readEnrolment(parsed.data.terms); } catch (err) { return refuse(400, "bad_enrolment", (err as Error).message); }
  if (parsed.data.terms_sha256 !== undefined && parsed.data.terms_sha256 !== doc.sha256) return refuse(409, "hash_mismatch", `the enrolment hashes to ${doc.sha256}, not to the terms_sha256 sent`);
  const now = d.now();
  const current = d.store.active(doc.enrolment.company, now);
  if (!current) return refuse(403, "first_enrolment_on_console", "a company's first enrolment is accepted on the notary's own console only, never over the network");
  const latest = d.store.latest(doc.enrolment.company)!;
  if (Number(doc.enrolment.version) <= Number(latest.version)) return refuse(409, "stale_version", `version ${doc.enrolment.version} is not above version ${latest.version} on record`);
  if (Date.parse(doc.enrolment.expires_at) <= now.getTime()) return refuse(403, "outside_window", "the enrolment's proposal expired");
  const signed = approvedBy(current.enrolment, doc.sha256, parsed.data.assertions);
  if (!signed.ok) return refuse(403, "not_approved", `an enrolment change must be signed by the keys the notary already trusts: ${signed.reason}`);
  const activeFrom = new Date(now.getTime() + d.enrolDelayMs).toISOString();
  d.store.addEnrolment({ company: doc.enrolment.company, version: doc.enrolment.version, terms: parsed.data.terms, terms_sha256: doc.sha256, accepted_at: now.toISOString(), active_from: activeFrom, via: "signed-update" });
  return { ok: true, company: doc.enrolment.company, version: doc.enrolment.version, terms_sha256: doc.sha256, active_from: activeFrom, receipt: policyReceipt(d.keys, doc.enrolment.company, doc.sha256, activeFrom) };
}

/**
 * An enrolment on the notary's console (the owner, on the VPS): signed by the document's OWN keys (the keys it pins
 * exist and signed this), effective at once. A company already enrolled is replaced only with `replace` (a lost phone)
 * and a higher version.
 */
export function enrolOnConsole(d: NotaryDeps, body: unknown, o: { replace: boolean }): EnrolResult {
  const parsed = enrolSchema.safeParse(body);
  if (!parsed.success) return refuse(400, "bad_request", issues(parsed.error));
  let doc: ReturnType<typeof readEnrolment>;
  try { doc = readEnrolment(parsed.data.terms); } catch (err) { return refuse(400, "bad_enrolment", (err as Error).message); }
  if (parsed.data.terms_sha256 !== undefined && parsed.data.terms_sha256 !== doc.sha256) return refuse(409, "hash_mismatch", `the enrolment hashes to ${doc.sha256}, not to the terms_sha256 sent`);
  const now = d.now();
  const latest = d.store.latest(doc.enrolment.company);
  if (latest && !o.replace) return refuse(409, "already_enrolled", "this company is enrolled: a change goes through a signed update, or --replace on the console");
  if (latest && Number(doc.enrolment.version) <= Number(latest.version)) return refuse(409, "stale_version", `version ${doc.enrolment.version} is not above version ${latest.version} on record`);
  if (Date.parse(doc.enrolment.expires_at) <= now.getTime()) return refuse(403, "outside_window", "the enrolment's proposal expired");
  const signed = approvedBy(doc.enrolment, doc.sha256, parsed.data.assertions);
  if (!signed.ok) return refuse(403, "not_approved", `the enrolment must be signed by the keys it pins: ${signed.reason}`);
  const at = now.toISOString();
  d.store.addEnrolment({ company: doc.enrolment.company, version: doc.enrolment.version, terms: parsed.data.terms, terms_sha256: doc.sha256, accepted_at: at, active_from: at, via: "console" });
  return { ok: true, company: doc.enrolment.company, version: doc.enrolment.version, terms_sha256: doc.sha256, active_from: at, receipt: policyReceipt(d.keys, doc.enrolment.company, doc.sha256, at) };
}
