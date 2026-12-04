// The anomaly model on a company's ledger: its history as the model reads it, fitting and activating a signed model for
// the company (tenant), and the hold approveWithinLimit (src/policy/approvals.ts) asks for. fraud.anomaly_model "on"
// (off by default; off again loosens, src/policy/fraudDefenseRule.ts): a payment the active model scores at or above its
// threshold is never paid alone; it goes to the CFO with the model's top reasons. With the setting on, a missing model,
// or one whose file does not verify for this tenant, holds too (fail closed). Nothing here approves.

import { createHash, type KeyObject } from "node:crypto";
import { audit, type Actor } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { companyKey } from "../payouts/requestId.js";
import { toCents } from "../lib/money.js";
import { aloneLimitInForce } from "../policy/aloneLimit.js";
import { ANOMALY_MODEL_KEY } from "../policy/fraudDefenseRule.js";
import { paymentOf } from "../policy/paymentOf.js";
import { paidBefore } from "../policy/secondKey.js";
import { fileBytes, fileSha256, signModel, verifyModelFile, type PinnedModelKeys } from "./file.js";
import { fitModel, scorePayment, type AnomalyModel, type PaymentEvent, type Score } from "./model.js";

export { ANOMALY_MODEL_KEY };
export const ANOMALY_MODEL_HELD = "payment.anomaly_model_held";

export const ANOMALY_MODEL_TABLES = `
CREATE TABLE IF NOT EXISTS anomaly_models (
  tenant TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version >= 1),
  file_text TEXT NOT NULL,
  file_sha256 TEXT NOT NULL,
  ed25519_public_key TEXT NOT NULL,
  ml_dsa_65_public_key TEXT NOT NULL,
  fitted_by TEXT NOT NULL,
  created_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('ACTIVE', 'RETIRED')),
  PRIMARY KEY (tenant, version)
);`;
export function ensureAnomalyModelTables(db: DB): void { db.exec(ANOMALY_MODEL_TABLES); }

/** The tenant a ledger is: derived from its company key, so it names the company without revealing the key. */
export function ledgerTenant(db: DB): string {
  return createHash("sha256").update(`purser/tenant/v1\0${companyKey(db)}`).digest("hex").slice(0, 32);
}

const money = (v: unknown) => (typeof v === "string" && /^\d{1,12}\.\d{2}$/.test(v) ? toCents(v) : null);
const DAY = 86_400_000;

/** Days from the invoice date to its due date, where the ledger holds both for this invoice number. */
function dueGap(db: DB, invoiceNo: unknown): number | null {
  if (typeof invoiceNo !== "string" || !invoiceNo) return null;
  try {
    const r = db.prepare("SELECT issue_date, due_date FROM ap_invoices WHERE invoice_no = ? ORDER BY received_at DESC LIMIT 1").get(invoiceNo) as { issue_date: string; due_date: string } | undefined;
    if (!r) return null;
    const [i, d] = [Date.parse(r.issue_date), Date.parse(r.due_date)];
    return Number.isNaN(i) || Number.isNaN(d) ? null : Math.round((d - i) / DAY);
  } catch { return null; }
}

function limitIn(db: DB, currency: string): number | null {
  try {
    const l = aloneLimitInForce(db) as { currency?: string; amount?: string } | null;
    return l && l.currency === currency ? money(l.amount) : null;
  } catch { return null; }
}

/** One payment's terms as a model event at `at`, or null when they state no plain amount. */
export function eventOf(db: DB, kind: string, terms: Record<string, unknown>, at: string): PaymentEvent | null {
  const t = paymentOf(kind, terms);
  if (!t) return null;
  const cents = money(t.amount);
  const currency = typeof t.currency === "string" ? t.currency : "";
  if (cents === null || !currency) return null;
  const account = t.beneficiary_id ?? `${t.iban_last4 ?? t.account ?? ""}|${t.bic ?? t.clearing ?? ""}`;
  return { at, supplier: String(t.vendor ?? t.beneficiary_name ?? ""), account: String(account), amount_cents: cents, currency, due_gap_days: dueGap(db, t.invoice_no), limit_cents: limitIn(db, currency) };
}

/** The company's paid history as model events (executed payments, at the time they were approved). */
export function historyOf(db: DB): PaymentEvent[] {
  return paidBefore(db).flatMap((p) => {
    const e = eventOf(db, String(p.kind), p as unknown as Record<string, unknown>, p.first_at);
    return e ? [e] : [];
  });
}

/**
 * Fits a model on this company's own history, signs it, and makes it the tenant's active version (the one before is
 * retired). A person or the runner's scheduled job does this; the signing key is the caller's (never stored here).
 */
export function fitAndActivate(db: DB, key: KeyObject, o: { seed: number; by: Actor; now?: Date; utcOffsetMinutes?: number }): { version: number; file_sha256: string; model: AnomalyModel } {
  ensureAnomalyModelTables(db);
  const now = o.now ?? new Date();
  const tenant = ledgerTenant(db);
  const last = db.prepare("SELECT MAX(version) AS v FROM anomaly_models WHERE tenant = ?").get(tenant) as { v: number | null };
  const version = (last.v ?? 0) + 1;
  const model = fitModel(historyOf(db), { tenant, version, seed: o.seed, fittedAt: now.toISOString(), ...(o.utcOffsetMinutes !== undefined ? { utcOffsetMinutes: o.utcOffsetMinutes } : {}) });
  const file = signModel(model, key);
  const text = fileBytes(file);
  const sha = fileSha256(text);
  db.transaction(() => {
    db.prepare("UPDATE anomaly_models SET status = 'RETIRED' WHERE tenant = ? AND status = 'ACTIVE'").run(tenant);
    db.prepare("INSERT INTO anomaly_models (tenant, version, file_text, file_sha256, ed25519_public_key, ml_dsa_65_public_key, fitted_by, created_at, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE')")
      .run(tenant, version, text, sha, file.model.public_key, file.model.pq_public_key, String(o.by), now.toISOString());
    audit(db, o.by, "anomaly_model.activated", `v${version}`, { version, file_sha256: sha, key_id: file.model.key_id, events: model.training.events, used: model.training.used, seed: o.seed, threshold_bits: model.threshold_bits }, now);
  }).immediate();
  return { version, file_sha256: sha, model };
}

/** The tenant's active model, verified (signature, pinned keys, tenant, version, file hash), or why it does not stand. */
export function activeModel(db: DB): { ok: true; model: AnomalyModel } | { ok: false; reason: string } {
  let row: { version: number; file_text: string; file_sha256: string; ed25519_public_key: string; ml_dsa_65_public_key: string } | undefined;
  try {
    row = db.prepare("SELECT version, file_text, file_sha256, ed25519_public_key, ml_dsa_65_public_key FROM anomaly_models WHERE tenant = ? AND status = 'ACTIVE' ORDER BY version DESC LIMIT 1").get(ledgerTenant(db)) as typeof row;
  } catch { row = undefined; }
  if (!row) return { ok: false, reason: "no anomaly model is fitted and active for this company" };
  if (fileSha256(row.file_text) !== row.file_sha256) return { ok: false, reason: "the active model file is not the file that was activated (its hash changed)" };
  const keys: PinnedModelKeys = { ed25519: row.ed25519_public_key, ml_dsa_65: row.ml_dsa_65_public_key };
  return loadModel(row.file_text, ledgerTenant(db), row.version, keys);
}

/** A model file's text checked for this tenant and version with the pinned keys (also for a file read from disk). */
export function loadModel(text: string, tenant: string, version: number, keys: PinnedModelKeys): { ok: true; model: AnomalyModel } | { ok: false; reason: string } {
  const v = verifyModelFile(text, { tenant, version, keys });
  return v.ok ? { ok: true, model: v.model } : v;
}

/** The score of a payment proposal under the active model (or why there is none). */
export function scoreProposal(db: DB, p: { kind: string; terms_json: string }, now = new Date()): { ok: true; score: Score } | { ok: false; reason: string } {
  const m = activeModel(db);
  if (!m.ok) return m;
  let t: Record<string, unknown>;
  try { t = JSON.parse(p.terms_json) as Record<string, unknown>; } catch { return { ok: false, reason: "the terms cannot be read" }; }
  const e = eventOf(db, String(t.kind ?? p.kind), t, now.toISOString());
  if (!e) return { ok: false, reason: "the payment states no plain amount the model can score" };
  const recent = historyOf(db).filter((x) => Date.parse(x.at) > now.getTime() - 7 * DAY && Date.parse(x.at) <= now.getTime());
  return { ok: true, score: scorePayment(m.model, e, recent) };
}

/** Why this payment goes to the CFO under the anomaly model, with its reasons, or null (off, or below the threshold). */
export function anomalyModelHold(db: DB, p: { kind: string; terms_json: string }, now = new Date()): string | null {
  let on: boolean;
  try { on = (db.prepare("SELECT value FROM settings WHERE key = ?").get(ANOMALY_MODEL_KEY) as { value: string } | undefined)?.value === "on"; } catch { on = false; }
  if (!on) return null;
  let t: Record<string, unknown>;
  try { t = JSON.parse(p.terms_json) as Record<string, unknown>; } catch { return "anomaly model: the terms cannot be read, so the CFO signs it"; }
  if (!paymentOf(String(t.kind ?? p.kind), t)) return null;
  const s = scoreProposal(db, p, now);
  if (!s.ok) return `anomaly model: ${s.reason}; with the model on, the CFO signs it`;
  if (!s.score.above) return null;
  return `anomaly model: this payment scores ${s.score.bits.toFixed(1)} bits, at or above the company's threshold of ${s.score.threshold_bits.toFixed(1)}: ${s.score.reasons.join("; ")}; the CFO decides`;
}
