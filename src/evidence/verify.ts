// Checks a dispute evidence pack (src/evidence/disputePack.ts) offline, from its own text, with Node's own crypto: no
// network, no ledger. npm run verify-evidence -- <file> --trust <public key>. Each check on its own line; ok only when
// every one passes. The pack is parsed with zod first (it is data from outside, never instructions). What a passing
// pack proves and what it does not: EVIDENCE_MEANS.

import { jcs, type Json } from "@metalntwx/metal-pay/mandates";
import { createHash, createPublicKey, verify as edVerify } from "node:crypto";
import { z } from "zod";
import { keyIdOf, normalisePublicKey, splitTrusted } from "../audit/checkpoint.js";
import { isMlDsaPublicKey, levelOfScheme, PQ_LIBRARY, pqKeyIdOf, pqVerify } from "../audit/pq.js";
import { APPROVE_TAG } from "../lib/challengeDomain.js";
import { canonicalTerms, verifyReceipt, type ReceiptCheck } from "../try/receipt.js";
import { DISPUTE_EVIDENCE_FORMAT, evidenceEd25519Message } from "./disputePack.js";
import { INTENT_TAG, intentCommitment, isHex32 } from "./intent.js";

export interface EvidenceCheckResult extends ReceiptCheck { not_checked?: true }
export interface EvidenceResult { ok: boolean; checks: EvidenceCheckResult[] }

export const EVIDENCE_MEANS = [
  "Proves: the company's audit key (the pinned one) signed this pack as it is; the signed terms hash to their SHA-256 and each listed passkey signed SHA-256(\"purser/approve/v1\" || that hash) with user verification; or the amount is within the policy limit the pack names; the checks, their verdicts and row hashes are the ones the company signed; a revealed prompt and salt open the committed intent.",
  "Does not prove on its own: who holds a passkey; that the listed rows are all of the payment's rows or still in the company's whole chain (npm run verify-audit on its ledger or export); that the rail moved the money (look the rail id up there). No card network has adopted this format: it is proposed evidence. Test money only.",
];

const Hex64 = z.string().regex(/^[0-9a-f]{64}$/);
const Id = z.string().min(1).max(400);
const RowRef = z.strictObject({ seq: z.number().int().nonnegative(), row_hash: Hex64 });
const PolicyRef = z.strictObject({ version: z.number().int().positive(), sha256: Hex64 }).nullable();
const Terms = z.record(z.string(), z.unknown());
const Receipt = z.object({ terms_sha256: Hex64, credential_id: Id, assertion: z.object({ clientDataJSON: z.string().max(20_000) }).passthrough() }).passthrough();
const Mandate = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("passkey_signed_terms"), terms: Terms, terms_sha256: Hex64, challenge: z.string().max(100), approved_at: z.string().max(40), policy: PolicyRef, assertions: z.array(Receipt).max(20) }),
  z.strictObject({ kind: z.literal("policy_limit"), terms: Terms, terms_sha256: Hex64, limit: z.strictObject({ amount: z.string().max(40), currency: z.string().max(10) }), source: z.string().max(600).nullable(), policy: PolicyRef, approved_at: z.string().max(40), row: RowRef }),
  z.strictObject({ kind: z.literal("card_policy"), agent: Id, card_last4: z.string().max(4), per_tx: z.string().max(40), monthly: z.string().max(40), currency: z.string().max(10), policy: PolicyRef }),
  z.strictObject({ kind: z.literal("none"), reason: z.string().max(600) }),
]);
const Body = z.strictObject({
  format: z.literal(DISPUTE_EVIDENCE_FORMAT),
  note: z.string().max(1000),
  made_at: z.string().max(40),
  payment: z.strictObject({
    kind: z.enum(["agent_payment", "agent_card_purchase"]), proposal_id: Id.nullable(), transaction_id: Id.nullable(), agent: Id.nullable(), payee: z.string().max(400),
    account_last4: z.string().max(4).nullable(), amount: z.string().max(40), currency: z.string().max(10), at: z.string().max(40), rail: z.string().max(100),
    request_id: Id.nullable(), rail_id: Id.nullable(), status: z.string().max(200),
  }),
  mandate: Mandate,
  checks: z.array(z.strictObject({ seq: z.number().int().positive(), ts: z.string().max(40), actor: z.string().max(200), event: z.string().max(200), verdict: z.string().max(400), row_hash: Hex64 })).max(1000),
  intent: z.array(z.strictObject({ scheme: z.string().max(40), run_id: Id, agent: z.string().max(200), commitment: z.string().max(100), row: RowRef })).max(100),
  audit: z.strictObject({ position: RowRef, head: RowRef, checkpoint: z.strictObject({ n: z.number().int(), entries: z.number().int(), head: Hex64, key_id: z.string().max(40) }).nullable() }),
  signer: z.strictObject({ public_key: z.string().max(100), key_id: z.string().max(40), sig_scheme: z.string().max(40), pq_public_key: z.string().max(4000) }),
});
const Pack = z.strictObject({
  format: z.literal(DISPUTE_EVIDENCE_FORMAT),
  body: Body,
  signature: z.string().max(200),
  pq_signature: z.string().max(7000),
  reveal: z.array(z.strictObject({ run_id: Id, commitment: z.string().max(100), salt: z.string().max(100), prompt: z.string().max(200_000) })).max(100).optional(),
});

/** Money as the terms carry it: a two-decimal string, no sign, no leading zero, no exponent. */
const CANONICAL_AMOUNT = /^(0|[1-9]\d{0,14})\.\d{2}$/;
const CURRENCY = /^[A-Z]{3}$/;
const cents = (a: string) => BigInt(a.replace(".", ""));

/** Checks a pack; `trusted`: the company's audit public keys (Ed25519 raw base64url, and its ML-DSA one) the reader pins. Never throws. */
export function verifyDisputePack(input: unknown, o: { trusted?: string[] } = {}): EvidenceResult {
  const checks: EvidenceCheckResult[] = [];
  const add = (check: string, ok: boolean, detail: string, notChecked = false) => { checks.push({ check, ok, detail, ...(notChecked ? { not_checked: true as const } : {}) }); return ok; };
  const done = (): EvidenceResult => ({ ok: checks.length > 0 && checks.every((c) => c.ok), checks });
  const parsed = Pack.safeParse(input);
  if (!parsed.success) {
    add("format", false, `not a ${DISPUTE_EVIDENCE_FORMAT} pack: ${parsed.error.issues.slice(0, 3).map((i) => `${i.path.join(".") || "(top)"}: ${i.message}`).join("; ")}`);
    return done();
  }
  add("format", true, DISPUTE_EVIDENCE_FORMAT);
  // The body exactly as it came: what was signed is the input's own canonical JSON, not a re-parsed copy.
  const raw = (input as { body: unknown }).body;
  const P = parsed.data;
  const b = P.body;

  // 1. The signature: Ed25519 and ML-DSA over the body's canonical JSON, by the key the body names.
  const bytes = jcs(raw as Json);
  const level = levelOfScheme(b.signer.sig_scheme);
  const idOk = (() => { try { return keyIdOf(b.signer.public_key) === b.signer.key_id; } catch { return false; } })();
  const edOk = (() => {
    try { return edVerify(null, evidenceEd25519Message(bytes), createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: b.signer.public_key }, format: "jwk" }), Buffer.from(P.signature, "base64url")); } catch { return false; }
  })();
  const pq = level === null || !isMlDsaPublicKey(b.signer.pq_public_key, level) ? false : pqVerify("disputeEvidence", bytes, P.pq_signature, b.signer.pq_public_key, level);
  const pqId = level !== null && isMlDsaPublicKey(b.signer.pq_public_key, level) ? pqKeyIdOf(b.signer.pq_public_key) : "?";
  if (!idOk) add("signature", false, `key_id ${b.signer.key_id} is not the id of the public key the pack names`);
  else if (!edOk) add("signature", false, `Ed25519 does not verify over the pack with key ${b.signer.key_id}: the pack or its signature was changed`);
  else if (pq === "unavailable") add("signature", false, `Ed25519 verifies; the ML-DSA signature (key ${pqId}) was NOT checked: ${PQ_LIBRARY} is not installed here`, true);
  else add("signature", pq, pq ? `Ed25519 and ML-DSA-${level} verify over the pack (hybrid, keys ${b.signer.key_id} and ${pqId})` : `Ed25519 verifies, but ML-DSA does not verify over the pack (scheme ${b.signer.sig_scheme}, key ${pqId}): the pack or a signature was changed`);

  // 2. Whose key: the company's, pinned by the reader (from where they got it, never from the pack). None pinned: not valid.
  let trusted: string[] = [];
  try { trusted = (o.trusted ?? []).map(normalisePublicKey); } catch (e) { add("key", false, `a pinned key is not a public key: ${(e as Error).message}`); }
  if (!checks.some((c) => c.check === "key")) {
    const pins = splitTrusted(trusted);
    if (!trusted.length) add("key", false, `UNPINNED: signed by key ${b.signer.key_id}, which no pinned key vouches for: pass --trust <the company's audit public key>`, true);
    else {
      const ok = pins.ed.includes(b.signer.public_key) && (pins.pq.length === 0 || pins.pq.includes(b.signer.pq_public_key));
      add("key", ok, ok ? `key ${b.signer.key_id}${pins.pq.length ? ` and ML-DSA key ${pqId}` : ""} pinned` : `signed by key ${b.signer.key_id}, not by a pinned key (${pins.ed.map(keyIdOf).join(", ") || "none"})`);
    }
  }

  // 3. Amounts: canonical two-decimal strings, a currency code, and the paid amount the mandate's own.
  const m = b.mandate;
  const termsAmount = "terms" in m ? m.terms.amount : undefined, termsCurrency = "terms" in m ? m.terms.currency : undefined;
  const bad: string[] = [];
  if (!CANONICAL_AMOUNT.test(b.payment.amount)) bad.push(`the amount ${JSON.stringify(b.payment.amount)} is not a canonical two-decimal string`);
  if (!CURRENCY.test(b.payment.currency)) bad.push(`the currency ${JSON.stringify(b.payment.currency)} is not a three-letter code`);
  if (termsAmount !== undefined && (typeof termsAmount !== "string" || !CANONICAL_AMOUNT.test(termsAmount))) bad.push(`the signed terms' amount ${JSON.stringify(termsAmount)} is not a canonical two-decimal string`);
  if (termsAmount !== undefined && termsAmount !== b.payment.amount) bad.push(`the agent paid ${b.payment.amount}, the mandate's terms say ${String(termsAmount)}`);
  if (termsCurrency !== undefined && termsCurrency !== b.payment.currency) bad.push(`the agent paid in ${b.payment.currency}, the mandate's terms say ${String(termsCurrency)}`);
  for (const [k, v] of m.kind === "policy_limit" ? [["limit", m.limit.amount]] : m.kind === "card_policy" ? [["per_tx", m.per_tx], ["monthly", m.monthly]] : []) if (!CANONICAL_AMOUNT.test(v!)) bad.push(`the mandate's ${k} ${JSON.stringify(v)} is not a canonical two-decimal string`);
  add("amounts", bad.length === 0, bad.length ? bad.join("; ") : `${b.payment.currency} ${b.payment.amount}, canonical, and the mandate's own`);

  // 4. The mandate: the terms hash to their SHA-256; each passkey signed the challenge derived from it; or the amount is
  // within the limit the CFO's policy set.
  if (m.kind === "passkey_signed_terms" || m.kind === "policy_limit") {
    try {
      const h = createHash("sha256").update(canonicalTerms(m.terms)).digest("hex");
      add("terms hash", h === m.terms_sha256, h === m.terms_sha256 ? `the terms hash to ${h}` : `the terms hash to ${h}, not to ${m.terms_sha256}: the terms were changed`);
    } catch (e) { add("terms hash", false, (e as Error).message); }
  }
  const expected = /^[0-9a-f]{64}$/.test("terms_sha256" in m ? m.terms_sha256 : "") ? createHash("sha256").update(APPROVE_TAG).update(Buffer.from((m as { terms_sha256: string }).terms_sha256, "hex")).digest("base64url") : null;
  if (m.kind === "passkey_signed_terms") {
    add("mandate", m.assertions.length > 0, m.assertions.length ? `the CFO's passkey signature over the exact terms (${m.assertions.length} assertion${m.assertions.length > 1 ? "s" : ""})` : "a passkey mandate without a signed assertion");
    m.assertions.forEach((a, i) => {
      const n = i + 1;
      const r = verifyReceipt({ ...a, terms: m.terms });
      const same = a.terms_sha256 === m.terms_sha256;
      add(`passkey ${n}`, r.ok && same, r.ok && same ? `passkey ${a.credential_id.slice(0, 12)}… signed these terms: ${r.checks.map((c) => c.check).join(", ")} pass` : !same ? "the assertion is over another terms hash" : r.checks.filter((c) => !c.ok).map((c) => `${c.check}: ${c.detail}`).join("; "));
      const challenge = ((): unknown => { try { return (JSON.parse(Buffer.from(a.assertion.clientDataJSON, "base64url").toString("utf8")) as { challenge?: unknown }).challenge; } catch { return null; } })();
      const ok = expected !== null && challenge === expected && m.challenge === expected;
      add(`challenge ${n}`, ok, ok ? `the passkey signed SHA-256("${APPROVE_TAG}" || terms_sha256) = ${expected}` : `the challenge signed (${String(challenge).slice(0, 16)}…) is not SHA-256("${APPROVE_TAG}" || terms_sha256) (${String(expected).slice(0, 16)}…)`);
    });
  } else if (m.kind === "policy_limit") {
    const within = CANONICAL_AMOUNT.test(m.limit.amount) && CANONICAL_AMOUNT.test(b.payment.amount) && m.limit.currency === b.payment.currency && cents(b.payment.amount) <= cents(m.limit.amount);
    add("mandate", within, within ? `within the ${m.limit.currency} ${m.limit.amount} the CFO's policy lets the agent pay alone (row ${m.row.seq})` : `${b.payment.currency} ${b.payment.amount} is not within the ${m.limit.currency} ${m.limit.amount} limit the pack names`);
  } else if (m.kind === "card_policy") {
    const within = CANONICAL_AMOUNT.test(m.per_tx) && CANONICAL_AMOUNT.test(b.payment.amount) && m.currency === b.payment.currency && cents(b.payment.amount) <= cents(m.per_tx);
    add("mandate", within, within ? `within the ${m.currency} ${m.per_tx} per purchase the CFO's policy sets for the ${m.agent} agent's card${m.policy ? ` (policy v${m.policy.version})` : ""}` : `${b.payment.currency} ${b.payment.amount} is not within the card's ${m.currency} ${m.per_tx} per purchase`);
  } else add("mandate", false, `no mandate: ${m.reason}`);

  // 5. The checks: rows in order, each with a row hash; the position is the last of them.
  const seqs = b.checks.map((c) => c.seq);
  const ordered = seqs.every((s, i) => i === 0 || s > seqs[i - 1]!);
  const last = b.checks.at(-1);
  const at = !last || (b.audit.position.seq === last.seq && b.audit.position.row_hash === last.row_hash);
  add("checks", ordered && at && b.checks.length > 0, !b.checks.length ? "no checks" : !ordered ? "the checks are not in the chain's order" : !at ? "the audit position is not the last check's row" : `${b.checks.length} checks, rows ${seqs[0]} to ${seqs.at(-1)}; position row ${b.audit.position.seq}`);

  // 6. The intent: commitments only, each of the one scheme.
  const badIntent = b.intent.filter((i) => i.scheme !== INTENT_TAG || !isHex32(i.commitment));
  add("intent", badIntent.length === 0, badIntent.length ? `${badIntent.length} commitment(s) not SHA-256 hex under ${INTENT_TAG}` : b.intent.length ? `${b.intent.length} committed intent(s) (${INTENT_TAG}); the prompt is not in the pack` : "no agent run behind this payment committed an intent");

  // 7. A reveal: the salt and the prompt open the commitment the company signed.
  (P.reveal ?? []).forEach((r, i) => {
    const c = b.intent.find((x) => x.run_id === r.run_id);
    const ok = ((): boolean => { try { return !!c && c.commitment === r.commitment && intentCommitment(r.salt, r.prompt) === c.commitment; } catch { return false; } })();
    add(`reveal ${i + 1}`, ok, ok ? `the prompt as sent and its salt open run ${r.run_id}'s commitment` : !c ? `no committed intent of run ${r.run_id} in the pack` : "the prompt or the salt does not open the committed intent");
  });
  return done();
}
