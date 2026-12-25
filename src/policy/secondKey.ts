// A second key for high-risk payments (13 Nov, Max's decision: "MFA should be deactivated but be there as an option for
// high risk transfers in combination with passkey or yubikey"). Off until the CFO switches on a trigger in the policy:
//   approval.second_key_eur           an amount (in euros) at or above which a payment is high-risk; empty: off
//   approval.second_key_new_payee     on: a payee first paid less than 30 days ago (or never) is high-risk
//   approval.second_key_bank_changed  on: a payee whose bank details changed since its last payment is high-risk
//   approval.second_key_new_country   on: a payee in a country no earlier payment went to is high-risk
// A high-risk payment is approved only when the same approver has signed its exact terms hash with two DIFFERENT
// WebAuthn credentials: their platform passkey (Face ID or Touch ID) and a security key they registered as
// cross-platform (USB or NFC, such as a YubiKey; src/passkey/securityKey.ts). With either alone it keeps waiting. Both
// assertions sign the same challenge, derived from the terms hash (src/passkey/webauthn.ts challengeFor): nothing new.
// A security key never approves on its own, and never anything that is not high-risk.
//
// These are policy keys like any other: switching one on or tightening it may come from the phone; switching one off
// loosens the policy, which is proposed on the runner and approved with Face ID (src/policy/loosens.ts).

import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { toCents } from "../lib/money.js";
import { fxConversionEur, fxPartsEurCents, payeeTotals, supplierPaymentEur, totalCents } from "./fourEyes.js";
import { legalName } from "./fraudCore.js";
import { paymentOf, PAYMENT_KINDS } from "./paymentOf.js";
import { accountOf, holderByName, passkeyRevokedAt, sameHolder, type Signer } from "./samePeople.js";

export { paymentOf, PAYMENT_KINDS };

export const SECOND_KEY_EUR = "approval.second_key_eur";
export const SECOND_KEY_NEW_PAYEE = "approval.second_key_new_payee";
export const SECOND_KEY_BANK_CHANGED = "approval.second_key_bank_changed";
export const SECOND_KEY_NEW_COUNTRY = "approval.second_key_new_country";
export const SECOND_KEY_KEYS = [SECOND_KEY_EUR, SECOND_KEY_NEW_PAYEE, SECOND_KEY_BANK_CHANGED, SECOND_KEY_NEW_COUNTRY] as const;
/** A payee is new for this long after its first payment. */
export const NEW_PAYEE_DAYS = 30;

/** The tables, made where they are first needed (the runner's ledger and an engine's Durable Object alike). */
export const SECOND_KEY_TABLES = `
CREATE TABLE IF NOT EXISTS security_keys (
  credential_id TEXT PRIMARY KEY,
  public_key TEXT NOT NULL,
  counter INTEGER NOT NULL CHECK (counter >= 0),
  transports TEXT,
  rp_id TEXT NOT NULL,
  origin TEXT NOT NULL,
  label TEXT NOT NULL,
  aaguid TEXT,
  registration_json TEXT NOT NULL,
  enrolled_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('ACTIVE', 'REVOKED')),
  person TEXT
);
CREATE TABLE IF NOT EXISTS security_key_windows (
  window_id TEXT PRIMARY KEY,
  challenge TEXT NOT NULL,
  user_id TEXT NOT NULL,
  label TEXT NOT NULL,
  rp_id TEXT NOT NULL,
  origin TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('OPEN', 'USED', 'CLOSED')),
  person TEXT
);
CREATE TABLE IF NOT EXISTS second_factors (
  proposal_id TEXT NOT NULL,
  credential_id TEXT NOT NULL,
  person TEXT NOT NULL,
  factor TEXT NOT NULL CHECK (factor IN ('passkey', 'security_key')),
  terms_sha256 TEXT NOT NULL,
  assertion_sha256 TEXT NOT NULL,
  created_at TEXT NOT NULL,
  PRIMARY KEY (proposal_id, credential_id, terms_sha256)
);
-- A security key's verified signature over a proposal's terms (passkey_assertions holds passkeys' own), kept for verify.
CREATE TABLE IF NOT EXISTS security_key_assertions (
  assertion_sha256 TEXT PRIMARY KEY,
  proposal_id TEXT NOT NULL,
  credential_id TEXT NOT NULL,
  terms_sha256 TEXT NOT NULL,
  assertion_json TEXT NOT NULL,
  counter INTEGER NOT NULL,
  verified_at TEXT NOT NULL
);`;
/**
 * Makes them, and once gives the security keys of a ledger from before 22 Dec 2026 their person (./samePeople.ts
 * holderByName). Answers the keys that stopped with that, so the engine sends back what they signed that has not run
 * (src/engine/host.ts, when it opens): one whose person cannot be told, which would complete nobody's two keys and which
 * nobody could remove, and one from before its person's deactivation or recovery, which then stopped only their passkeys.
 * Their person registers a new one (src/passkey/securityKey.ts). A ledger with no person ids (a runner) keeps its keys.
 */
export function ensureSecondKeyTables(db: DB, now = new Date()): string[] {
  db.exec(SECOND_KEY_TABLES);
  const has = (table: string) => (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).some((c) => c.name === "person");
  if (has("security_keys") && has("security_key_windows")) return [];
  return db.transaction((): string[] => {
    if (!has("security_key_windows")) db.exec("ALTER TABLE security_key_windows ADD COLUMN person TEXT");
    if (has("security_keys")) return [];
    db.exec("ALTER TABLE security_keys ADD COLUMN person TEXT");
    let accounts = false;
    try { accounts = !!db.prepare("SELECT 1 FROM engine_passkey_people LIMIT 1").get(); } catch { /* a runner: no accounts */ }
    if (!accounts) return [];
    const stopped: string[] = [];
    for (const s of db.prepare("SELECT credential_id, label, enrolled_at, status FROM security_keys").all() as { credential_id: string; label: string; enrolled_at: string; status: string }[]) {
      const { person, erased } = holderByName(db, s);
      if (person !== null) db.prepare("UPDATE security_keys SET person = ? WHERE credential_id = ?").run(person, s.credential_id);
      // It may be an erased person's: their name goes from it, as an erasure takes it now.
      else if (erased) {
        db.prepare("UPDATE security_keys SET label = '[erased]' WHERE credential_id = ?").run(s.credential_id);
        db.prepare("UPDATE security_key_windows SET label = '[erased]' WHERE label = ?").run(s.label);
      }
      const why = person === null ? "registered before keys were kept by person, and whose it is cannot be told" : accessEndedSince(db, person, s.enrolled_at) ? "registered before its person was deactivated, or their account recovered" : null;
      if (why === null || s.status !== "ACTIVE") continue;
      db.prepare("UPDATE security_keys SET status = 'REVOKED' WHERE credential_id = ?").run(s.credential_id);
      audit(db, "system", "security_key.revoked", s.credential_id, { reason: why }, now);
      stopped.push(s.credential_id);
    }
    return stopped;
  })();
}

/** Whether a deactivation or an owner recovery revoked a passkey of this person at or after `at` (src/engine/host.ts forgetPasskey names it on the label). */
function accessEndedSince(db: DB, person: string, at: string): boolean {
  const ended = db.prepare(`SELECT k.credential_id FROM engine_passkey_people p JOIN passkeys k ON k.credential_id = p.credential_id
    WHERE p.person = ? AND (k.label LIKE '%(revoked: access removed)' OR k.label LIKE '%(revoked: owner recovery)')`).all(person) as { credential_id: string }[];
  return ended.some((k) => {
    const stopped = passkeyRevokedAt(db, k.credential_id);
    return stopped === null || Date.parse(stopped) >= Date.parse(at);
  });
}

const setting = (db: DB, key: string): string => (db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined)?.value ?? "";

/** Whether any trigger is on: the rule as a whole. */
export function secondKeyOn(db: DB): boolean {
  return /^\d+\.\d{2}$/.test(setting(db, SECOND_KEY_EUR)) || [SECOND_KEY_NEW_PAYEE, SECOND_KEY_BANK_CHANGED, SECOND_KEY_NEW_COUNTRY].some((k) => setting(db, k) === "on");
}

export interface PaymentTerms { kind?: string; vendor?: string; amount?: string; currency?: string; beneficiary_id?: string; iban_last4?: string; bic?: string; account?: string; clearing?: string | null }
export type Paid = PaymentTerms & { first_at: string };

/** The bank details a payment names, as one comparable string. */
const bankOf = (t: PaymentTerms) => (t.kind === "invoice_payment" || t.kind === "bank_file_payment" ? `${t.iban_last4 ?? ""}|${t.bic ?? ""}` : t.kind === "mcp_firewall_call" ? "" : `${t.account ?? ""}|${t.clearing ?? ""}`);
/** The payee's country: from the BIC (letters 5 and 6) or the beneficiary's recorded details. */
function countryOf(db: DB, t: PaymentTerms): string | null {
  if (t.bic && /^[A-Z]{4}[A-Z]{2}/.test(t.bic)) return t.bic.slice(4, 6);
  if (!t.beneficiary_id) return null;
  try {
    const row = db.prepare("SELECT details_json FROM beneficiaries WHERE beneficiary_id = ?").get(t.beneficiary_id) as { details_json?: string | null } | undefined;
    const c = row?.details_json ? (JSON.parse(row.details_json) as { country?: unknown }).country : null;
    return typeof c === "string" && /^[A-Z]{2}$/.test(c) ? c : null;
  } catch { return null; }
}
export const samePayee = (a: PaymentTerms, b: PaymentTerms) => (a.beneficiary_id && b.beneficiary_id ? a.beneficiary_id === b.beneficiary_id : !!a.vendor && a.vendor === b.vendor);

/**
 * The same payee, or a supplier of the same name under another beneficiary id: a changed account and another route (SWIFT,
 * local) each make a new id (24 Dec 2026). A name proves nothing, so only where the wider history makes a rule stricter:
 * what is usual (./usualAmount.ts, ./anomaly.ts), never whether a payee is new or known.
 */
export function sameSupplierAs(t: PaymentTerms): (x: PaymentTerms) => boolean {
  const read = new Map<string, string>();
  const namesOf = (p: PaymentTerms & { beneficiary_name?: unknown; creditor?: unknown }): string[] =>
    [p.vendor?.startsWith("mcp:") ? null : p.vendor, p.beneficiary_name, (p.creditor as { name?: unknown } | undefined)?.name].flatMap((n) => {
      if (typeof n !== "string") return [];
      if (!read.has(n)) read.set(n, legalName(n));
      return read.get(n) || [];
    });
  const mine = new Set(namesOf(t));
  return (x) => samePayee(x, t) || namesOf(x).some((n) => mine.has(n));
}

/**
 * Every payment that was paid (EXECUTED), with when it was approved, oldest first: on every rail (PAYMENT_KINDS), each
 * read as one payment (paymentOf), so a payee paid by invoice payment and by bank file has one history. A file that was
 * thrown away or given back paid nobody (src/payouts/thrownAway.ts, ownBank.ts givesBack).
 */
export function paidBefore(db: DB): Paid[] {
  const kinds = [...PAYMENT_KINDS];
  const rows = db.prepare(`SELECT p.kind, p.terms_json, COALESCE(MIN(a.created_at), p.created_at) AS first_at FROM proposals p LEFT JOIN approvals a ON a.proposal_id = p.proposal_id AND a.decision = 'APPROVED'
    WHERE p.status = 'EXECUTED' AND p.kind IN (${kinds.map(() => "?").join(", ")})
      AND NOT EXISTS (SELECT 1 FROM transfers t WHERE t.request_id = json_extract(p.terms_json, '$.transfer_request_id') AND t.status = 'CANCELLED' AND t.failure_type IN ('file_thrown_away', 'bank_file_given_back')) GROUP BY p.proposal_id ORDER BY first_at`).all(...kinds) as { kind: string; terms_json: string; first_at: string }[];
  return rows.flatMap((r) => {
    const t = paymentOf(r.kind, JSON.parse(r.terms_json) as Record<string, unknown>);
    return t ? [{ ...t, first_at: r.first_at }] : [];
  });
}

/** Why one payment is high-risk, in words for the approval page; empty when it is not (or the rule is off). */
function reasonsOfPayment(db: DB, t: PaymentTerms, now: Date, paid: Paid[], value: (key: string) => string = (key) => setting(db, key)): string[] {
  const out: string[] = [];
  const eur = value(SECOND_KEY_EUR);
  if (/^\d+\.\d{2}$/.test(eur)) {
    const v = supplierPaymentEur(JSON.stringify(t));
    // No euro value in the terms counts as over, as four eyes does.
    if (v === null || toCents(v) >= toCents(eur)) out.push(`amount at or above EUR ${eur}`);
  }
  const mine = paid.filter((x) => samePayee(x, t));
  if (value(SECOND_KEY_NEW_PAYEE) === "on") {
    const first = mine[0]?.first_at;
    if (!first || now.getTime() - Date.parse(first) < NEW_PAYEE_DAYS * 86_400_000) out.push(first ? `new payee (first paid less than ${NEW_PAYEE_DAYS} days ago)` : "new payee (never paid before)");
  }
  if (value(SECOND_KEY_BANK_CHANGED) === "on") {
    const last = mine[mine.length - 1];
    let changed = !!last && bankOf(last) !== bankOf(t);
    // A change of bank details applied for this supplier since its last payment (E3) counts too.
    if (!changed && t.vendor) {
      try {
        changed = !!db.prepare("SELECT 1 FROM payee_changes WHERE vendor = ? AND status = 'APPLIED' AND created_at > ?").get(t.vendor, last?.first_at ?? "");
      } catch { /* no payee changes table: nothing changed */ }
    }
    if (changed) out.push("bank details changed");
  }
  if (value(SECOND_KEY_NEW_COUNTRY) === "on") {
    const c = countryOf(db, t);
    if (!c || !paid.some((x) => countryOf(db, x) === c)) out.push(c ? `new country (${c})` : "new country (unknown)");
  }
  return out;
}

/**
 * Why one payment (an invoice or supplier payment's terms) would be high-risk under a given policy lookup and a given
 * history of paid payments; reads the ledger only (the payee's country, an applied change of bank details). The policy
 * simulator replays past payments with it (src/policy/simulate.ts).
 */
export function paymentSecondKeyReasons(db: DB, t: PaymentTerms, now: Date, paid: Paid[], value: (key: string) => string): string[] {
  return reasonsOfPayment(db, t, now, paid, value);
}

const BOTH_KEYS = (approver: string) => /\(passkey and security key\)/.test(approver);

/**
 * A payment under the amount that reaches it with the earlier payments to the same payee within the split window that
 * were not signed with both keys, or with a batch's other lines to that payee (24 Dec 2026: a bill cut into parts).
 */
function partsReason(db: DB, p: { kind: string; terms_json: string }, eur: string, now: Date): string[] {
  if (!/^\d+\.\d{2}$/.test(eur)) return [];
  const over = payeeTotals(db, p, now, (r) => BOTH_KEYS(r.approver)).some((x) => { const sum = totalCents(x); return sum === null || sum >= toCents(eur); });
  return over ? [`amount at or above EUR ${eur} together with ${p.kind === "payment_batch" ? "other" : "earlier"} payments to this payee`] : [];
}
/** The reasons, with the parts' own only where the amount is not already one. */
const withParts = (reasons: string[], parts: () => string[]) => (reasons.some((r) => r.startsWith("amount at or above")) ? reasons : [...parts(), ...reasons]);

/** Why a proposal is high-risk; empty when it is not. A batch is high-risk when any of its lines is. */
export function secondKeyReasons(db: DB, p: { kind: string; terms_json: string }, now = new Date()): string[] {
  if (!secondKeyOn(db)) return [];
  const parts = () => partsReason(db, p, setting(db, SECOND_KEY_EUR), now);
  const paid = paidBefore(db);
  // A payment on any rail (PAYMENT_KINDS: an invoice or supplier payment, a bank file, a firewall call that pays) gets
  // the reasons an invoice payment gets, read from its own terms (paymentOf).
  if (PAYMENT_KINDS.has(p.kind)) {
    const t = paymentOf(p.kind, JSON.parse(p.terms_json) as Record<string, unknown>);
    return t ? withParts(reasonsOfPayment(db, t, now, paid), parts) : [];
  }
  // An FX conversion (27 Nov, red team, runner finding 3): its value in euros (fxConversionEur); a pair without EUR
  // states none and counts as over, as a payment does. It has no payee, so only the amount applies.
  if (p.kind === "fx_conversion") {
    const eur = setting(db, SECOND_KEY_EUR);
    if (!/^\d+\.\d{2}$/.test(eur)) return [];
    const v = fxConversionEur(p.terms_json);
    // With the parts to its currency approved within the split window without the second key (red team round 2, FX split).
    const parts = v === null ? null : fxPartsEurCents(db, p.terms_json, now, BOTH_KEYS);
    return v === null || parts === null || toCents(v) + parts >= toCents(eur) ? [`amount at or above EUR ${eur}`] : [];
  }
  if (p.kind === "payment_batch") {
    const lines = (JSON.parse(p.terms_json) as { lines?: { kind: string; terms: PaymentTerms }[] }).lines ?? [];
    return withParts([...new Set(lines.flatMap((l) => {
      const t = PAYMENT_KINDS.has(l.kind) ? paymentOf(l.kind, l.terms as Record<string, unknown>) : null;
      return t ? reasonsOfPayment(db, t, now, paid) : [];
    }))], parts);
  }
  return [];
}

/** The approval page's sentence: why, and what to touch next. */
export function secondKeyMessage(reasons: string[], has: { passkey: boolean; securityKey: boolean }): string {
  const why = `High-risk: ${reasons.join("; ")}.`;
  if (has.passkey && has.securityKey) return `${why} Your Face ID and your security key are both in.`;
  if (has.passkey && !has.securityKey) return `${why} Touch your security key.`;
  if (has.securityKey && !has.passkey) return `${why} Approve with Face ID too.`;
  return `${why} It needs your Face ID and your security key.`;
}

/**
 * A second_factors row (aliased f) whose key is still ACTIVE (2 Dec, approver continuity): a passkey in passkeys, a
 * security key in security_keys. A factor given by a key revoked, replaced or erased since then no longer counts; the
 * row stays on record (src/engine/host.ts voidSignedBy also sends such a payment back).
 */
export const ACTIVE_FACTOR = `((f.factor = 'passkey' AND EXISTS (SELECT 1 FROM passkeys k WHERE k.credential_id = f.credential_id AND k.status = 'ACTIVE'))
  OR (f.factor = 'security_key' AND EXISTS (SELECT 1 FROM security_keys s WHERE s.credential_id = f.credential_id AND s.status = 'ACTIVE')))`;

/** Whether this key is an ACTIVE key of its kind (a passkey, or a security key). */
function keyActive(db: DB, credentialId: string, factor: "passkey" | "security_key"): boolean {
  return !!db.prepare(`SELECT 1 FROM ${factor === "passkey" ? "passkeys" : "security_keys"} WHERE credential_id = ? AND status = 'ACTIVE'`).get(credentialId);
}

/**
 * What each person has signed so far for these exact terms, with keys that are still active, in the order they came. Whose
 * key it is: the key's account as it stands now; the name it signed under only where it has none (./samePeople.ts).
 */
export function factorsByPerson(db: DB, proposalId: string, termsSha256: string): { who: Signer; keys: { credential_id: string; factor: string; assertion_sha256: string }[] }[] {
  ensureSecondKeyTables(db);
  const out: ReturnType<typeof factorsByPerson> = [];
  for (const f of db.prepare(`SELECT f.credential_id, f.factor, f.assertion_sha256, f.person FROM second_factors f WHERE f.proposal_id = ? AND f.terms_sha256 = ? AND ${ACTIVE_FACTOR} ORDER BY f.created_at, f.rowid`).all(proposalId, termsSha256) as { credential_id: string; factor: string; assertion_sha256: string; person: string }[]) {
    const who = { name: f.person, account: accountOf(db, f.credential_id) };
    let mine = out.find((x) => sameHolder(x.who, who));
    if (!mine) out.push(mine = { who, keys: [] });
    mine.keys.push({ credential_id: f.credential_id, factor: f.factor, assertion_sha256: f.assertion_sha256 });
  }
  return out;
}

/** What one person has signed so far for these exact terms: by their account, or by name for a key that has none (a runner). */
export function factorsOf(db: DB, proposalId: string, termsSha256: string, person: string, account: string | null = null): { passkey: string | null; securityKey: string | null } {
  const rows = factorsByPerson(db, proposalId, termsSha256).find((x) => sameHolder(x.who, { name: person, account }))?.keys ?? [];
  return { passkey: rows.find((r) => r.factor === "passkey")?.credential_id ?? null, securityKey: rows.find((r) => r.factor === "security_key")?.credential_id ?? null };
}

/**
 * One factor of a high-risk approval, inside decide()'s transaction: refused when this credential already counted for
 * these terms (one key never counts twice) or is not an active key; the person's passkey and its signature once they have
 * both, each from a different credential whose key is still active (factorsOf), else null.
 */
export function recordFactor(db: DB, a: { proposalId: string; termsSha256: string; person: string; credentialId: string; factor: "passkey" | "security_key"; assertionSha256: string }, now: Date): { credential_id: string; assertion_sha256: string } | null {
  ensureSecondKeyTables(db);
  if (!keyActive(db, a.credentialId, a.factor)) throw new Error(`this ${a.factor === "passkey" ? "passkey" : "security key"} is not an active key: it signs nothing for ${a.proposalId}`);
  if (db.prepare("SELECT 1 FROM second_factors WHERE proposal_id = ? AND terms_sha256 = ? AND credential_id = ?").get(a.proposalId, a.termsSha256, a.credentialId)) {
    throw new Error(`this key already signed ${a.proposalId}; a high-risk payment needs your other key (Face ID and a security key, two different keys)`);
  }
  db.prepare("INSERT INTO second_factors (proposal_id, credential_id, person, factor, terms_sha256, assertion_sha256, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .run(a.proposalId, a.credentialId, a.person, a.factor, a.termsSha256, a.assertionSha256, now.toISOString());
  const f = factorsOf(db, a.proposalId, a.termsSha256, a.person, accountOf(db, a.credentialId));
  if (!f.passkey || !f.securityKey || f.passkey === f.securityKey) return null;
  return db.prepare("SELECT credential_id, assertion_sha256 FROM second_factors WHERE proposal_id = ? AND terms_sha256 = ? AND credential_id = ?").get(a.proposalId, a.termsSha256, f.passkey) as { credential_id: string; assertion_sha256: string };
}
