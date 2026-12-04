// The company's own anomaly model (src/fraudmodel/): a small statistical model fitted per tenant on its paid history, not
// a language model. Fitted on SYNTHETIC history from a seed (src/fraudmodel/synthetic.ts). Refusals: known anomalies (10x
// the amount, a new account at 2 a.m. on a weekend, a payment split just under the limit) are held for the CFO with the
// reasons shown; a tampered model file, a model swapped back to an older version, and another tenant's model are refused
// (and, with the model on, hold, never pass); off again loosens. And: the fit is deterministic, and normal payments pass.
import { createHash, generateKeyPairSync } from "node:crypto";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { openDb, type DB } from "../src/db/open.js";
import { TERMS_SCHEMA, type Terms } from "../src/lib/terms.js";
import { fromCents } from "../src/lib/money.js";
import { approveWithinLimit, createProposal, nextProposalId } from "../src/policy/approvals.js";
import { setSystemDefaultAloneLimit } from "../src/policy/aloneLimit.js";
import { ANOMALY_MODEL_KEY } from "../src/policy/fraudDefenseRule.js";
import { loosens } from "../src/policy/loosens.js";
import { fileBytes, readModelFile, signModel, verifyModelFile, writeModelFile } from "../src/fraudmodel/file.js";
import { activeModel, anomalyModelHold, fitAndActivate, historyOf, ledgerTenant } from "../src/fraudmodel/gate.js";
import { fitModel, MIN_THRESHOLD_BITS, scorePayment, type PaymentEvent } from "../src/fraudmodel/model.js";
import { normalPayment, plantAnomaly, syntheticHistory } from "../src/fraudmodel/synthetic.js";
import { testCompanyDefaults } from "./support/testDefaults.js";

const SEED = 20261204;
const TENANT = "0123456789abcdef0123456789abcdef";
const FIT_AT = "2026-12-01T00:00:00.000Z";
const key = () => generateKeyPairSync("ed25519").privateKey;
const recentOf = (events: PaymentEvent[], at: string) => events.filter((e) => Date.parse(e.at) <= Date.parse(at) && Date.parse(e.at) > Date.parse(at) - 7 * 86_400_000);

describe("fitting on synthetic history", () => {
  const { suppliers, events } = syntheticHistory(SEED);
  const model = fitModel(events, { tenant: TENANT, version: 1, seed: SEED, fittedAt: FIT_AT });

  it("is deterministic: the same history, seed and time fit to the same bytes; the history's order does not matter", () => {
    const again = fitModel([...events].reverse(), { tenant: TENANT, version: 1, seed: SEED, fittedAt: FIT_AT });
    expect(JSON.stringify(again)).toBe(JSON.stringify(model));
    expect(model.training.used).toBe(events.length);
    expect(model.threshold_bits).toBeGreaterThanOrEqual(MIN_THRESHOLD_BITS);
    // The file names no supplier and no account: only their hashes.
    expect(JSON.stringify(model)).not.toContain("Synthetic Supplier");
    expect(JSON.stringify(model)).not.toContain("ben_syn_");
  });

  it("a longer history than the sample size is drawn with the seed: the same seed, the same sample", () => {
    const long = Array.from({ length: 3 }, (_, k) => events.map((e) => ({ ...e, at: new Date(Date.parse(e.at) - k * 400 * 86_400_000).toISOString() }))).flat();
    const many = Array.from({ length: 6 }, () => long).flat();
    const a = fitModel(many, { tenant: TENANT, version: 1, seed: 7, fittedAt: FIT_AT });
    expect(a.training.used).toBe(5000);
    expect(fitModel(many, { tenant: TENANT, version: 1, seed: 7, fittedAt: FIT_AT }).training.history_sha256).toBe(a.training.history_sha256);
    expect(fitModel(many, { tenant: TENANT, version: 1, seed: 8, fittedAt: FIT_AT }).training.history_sha256).not.toBe(a.training.history_sha256);
  }, 120_000);

  it("holds the known anomalies, with the reasons in words", () => {
    const at = "2026-12-02T10:30:00.000Z"; // a Wednesday
    const eur = suppliers.find((s) => s.currency === "EUR" && s.typical_cents < 200_000)!;
    const ten = plantAnomaly("ten_times_amount", eur, at, 1);
    const s1 = scorePayment(model, ten.event, recentOf(events, at));
    expect(s1.above).toBe(true);
    expect(s1.reasons[0]).toMatch(/robust deviations above this supplier's median/);

    const night = plantAnomaly("new_account_night_weekend", eur, at, 2);
    const s2 = scorePayment(model, night.event, recentOf(events, night.event.at));
    expect(s2.above).toBe(true);
    expect(s2.contributions.map((c) => c.feature)).toEqual(expect.arrayContaining(["new_account", "hour_of_day", "day_of_week"]));
    expect(s2.reasons.join(" ")).toMatch(/02:00 company time/);

    // Split: the first half paid two hours earlier, the second now; each just under the EUR 5,000.00 limit.
    const split = plantAnomaly("split_under_limit", eur, at, 3);
    const s3 = scorePayment(model, split.event, [...recentOf(events, at), ...split.prior]);
    expect(s3.above).toBe(true);
    expect(s3.contributions.map((c) => c.feature)).toContain("split_near_limit");
  });

  it("lets normal payments pass: a known supplier, its usual amount, on a weekday in business hours", () => {
    const passed = suppliers.map((s, i) => scorePayment(model, normalPayment(s, `2026-12-0${2 + (i % 3)}T1${i % 6}:15:00.000Z`, 0.9 + (i % 5) * 0.05), recentOf(events, "2026-12-02T10:00:00.000Z")));
    expect(passed.filter((s) => s.above)).toEqual([]);
  });
});

describe("the signed model file", () => {
  const { events } = syntheticHistory(SEED);
  const model = fitModel(events, { tenant: TENANT, version: 3, seed: SEED, fittedAt: FIT_AT });
  const k = key();
  const file = signModel(model, k);
  const keys = { ed25519: file.model.public_key, ml_dsa_65: file.model.pq_public_key };
  const expect3 = { tenant: TENANT, version: 3, keys };

  it("verifies with the pinned keys, for its tenant and version", () => {
    const v = verifyModelFile(fileBytes(file), expect3);
    expect(v.ok).toBe(true);
    expect(file.model.sig_scheme).toBe("ed25519+ml-dsa-65");
  });

  it("is written owner-only and read back byte for byte: the same file verifies, with the hash writeModelFile returned", () => {
    const dir = mkdtempSync(join(tmpdir(), "purser-model-"));
    try {
      const path = join(dir, "anomaly-model.v3.json");
      const sha = writeModelFile(path, file);
      expect(statSync(path).mode & 0o777).toBe(0o600);
      const text = readModelFile(path);
      expect(text).toBe(fileBytes(file));
      expect(verifyModelFile(text, expect3)).toMatchObject({ ok: true, sha256: sha });
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  it("a tampered file is refused: a higher threshold, one supplier's median, or a signature from another key", () => {
    const raised = { ...file, model: { ...file.model, threshold_bits: 999 } };
    expect(verifyModelFile(fileBytes(raised), expect3)).toMatchObject({ ok: false, reason: expect.stringMatching(/signature does not stand: Ed25519 does not verify/) });
    const sup = Object.keys(file.model.suppliers)[0]!;
    const cur = Object.keys(file.model.suppliers[sup]!.currencies)[0]!;
    const widened = JSON.parse(fileBytes(file)) as typeof file;
    widened.model.suppliers[sup]!.currencies[cur]!.mad_cents *= 100;
    expect(verifyModelFile(fileBytes(widened), expect3).ok).toBe(false);
    const other = signModel(model, key());
    expect(verifyModelFile(fileBytes(other), expect3)).toMatchObject({ ok: false, reason: expect.stringMatching(/not by the pinned pair|not a pinned key/) });
    expect(verifyModelFile("{ not json", expect3).ok).toBe(false);
  });

  it("another tenant's model, or another version, is refused", () => {
    expect(verifyModelFile(fileBytes(file), { ...expect3, tenant: "f".repeat(32) })).toMatchObject({ ok: false, reason: expect.stringMatching(/one company's model is never used for another/) });
    expect(verifyModelFile(fileBytes(file), { ...expect3, version: 4 })).toMatchObject({ ok: false, reason: expect.stringMatching(/not the version 4 this tenant activated/) });
  });
});

// --- on a ledger -----------------------------------------------------------------------------------------------------

const LIMIT = { currency: "EUR", amount: "5000.00" };
function ledger(events: PaymentEvent[]): DB {
  const db = openDb(":memory:");
  setSystemDefaultAloneLimit(db, LIMIT.amount, new Date(FIT_AT));
  testCompanyDefaults(db);
  for (const e of events) db.prepare("UPDATE proposals SET status = 'EXECUTED' WHERE proposal_id = ?").run(file(db, e));
  return db;
}
function file(db: DB, e: PaymentEvent): string {
  const id = nextProposalId(db);
  const terms = { schema: TERMS_SCHEMA, kind: "supplier_payment", proposal_id: id, expires_at: "2027-12-20T11:00:00Z", amount: fromCents(e.amount_cents), currency: e.currency, vendor: e.supplier, beneficiary_name: e.supplier, beneficiary_id: e.account } as Terms;
  createProposal(db, { terms, createdBy: "treasury" }, new Date(e.at));
  return id;
}
const row = (db: DB, id: string) => db.prepare("SELECT kind, terms_json FROM proposals WHERE proposal_id = ?").get(id) as { kind: string; terms_json: string };

describe("the hold on a company's ledger", { timeout: 120_000 }, () => {
  const { suppliers, events } = syntheticHistory(SEED, { suppliers: 10, days: 150 });
  const eur = suppliers.find((s) => s.currency === "EUR" && s.typical_cents < 200_000)!;
  const NOW = new Date("2026-12-02T10:30:00.000Z");

  it("fits on the company's own paid history, signs and activates it; a 10x payment goes to the CFO with the reasons, a usual one does not", () => {
    const db = ledger(events);
    expect(historyOf(db)).toHaveLength(events.length);
    const fitted = fitAndActivate(db, key(), { seed: SEED, by: "human", now: NOW });
    expect(fitted.version).toBe(1);
    expect(fitted.model.tenant).toBe(ledgerTenant(db));
    db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, 'on', ?)").run(ANOMALY_MODEL_KEY, NOW.toISOString());
    const odd = file(db, { ...normalPayment(eur, NOW.toISOString()), amount_cents: eur.typical_cents * 10 > 500_000 ? 499_000 : eur.typical_cents * 10 });
    const r = approveWithinLimit(db, { proposalId: odd, limit: LIMIT, rule: "within the limit", agent: "payer" }, NOW);
    expect(r).toMatchObject({ ok: false, code: "anomaly_model" });
    expect((r as { reason: string }).reason).toMatch(/anomaly model: this payment scores [\d.]+ bits, at or above the company's threshold of [\d.]+: amount [\d.]+ robust deviations above this supplier's median/);
    expect(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'payment.anomaly_model_held'").get()).toEqual({ n: 1 });
    const usual = file(db, normalPayment(eur, NOW.toISOString()));
    expect(anomalyModelHold(db, row(db, usual), NOW)).toBeNull();
  });

  it("with the model on, a tampered stored file, an older version swapped back, or no model at all holds (never passes)", () => {
    const db = ledger(events);
    db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, 'on', ?)").run(ANOMALY_MODEL_KEY, NOW.toISOString());
    const usual = row(db, file(db, normalPayment(eur, NOW.toISOString())));
    expect(anomalyModelHold(db, usual, NOW)).toMatch(/no anomaly model is fitted and active for this company; with the model on, the CFO signs it/);
    const k = key();
    fitAndActivate(db, k, { seed: SEED, by: "human", now: NOW });
    expect(anomalyModelHold(db, usual, NOW)).toBeNull();
    // Version 1's file put back under version 2's row (hash and all): the version inside the signed file is 1.
    fitAndActivate(db, k, { seed: SEED, by: "human", now: NOW });
    const v1 = db.prepare("SELECT file_text, file_sha256 FROM anomaly_models WHERE version = 1").get() as { file_text: string; file_sha256: string };
    const v2 = db.prepare("SELECT file_text, file_sha256 FROM anomaly_models WHERE version = 2").get() as { file_text: string; file_sha256: string };
    db.prepare("UPDATE anomaly_models SET file_text = ?, file_sha256 = ? WHERE version = 2").run(v1.file_text, v1.file_sha256);
    expect(activeModel(db)).toMatchObject({ ok: false, reason: expect.stringMatching(/the model is version 1, not the version 2/) });
    // Version 2's file edited in the ledger (a threshold no payment reaches): the hash, then the signature, refuse it.
    const edited = v2.file_text.replace(/"threshold_bits":[\d.]+/, '"threshold_bits":999');
    expect(edited).not.toBe(v2.file_text);
    db.prepare("UPDATE anomaly_models SET file_text = ?, file_sha256 = ? WHERE version = 2").run(edited, v2.file_sha256);
    expect(activeModel(db)).toMatchObject({ ok: false, reason: expect.stringMatching(/hash changed/) });
    db.prepare("UPDATE anomaly_models SET file_sha256 = ? WHERE version = 2").run(createHash("sha256").update(edited).digest("hex"));
    expect(activeModel(db)).toMatchObject({ ok: false, reason: expect.stringMatching(/signature does not stand/) });
    expect(anomalyModelHold(db, usual, NOW)).toMatch(/anomaly model: the model file's signature does not stand/);
  });

  it("another company's model, copied into this ledger with its keys, is refused", () => {
    const a = ledger(events);
    const b = ledger(events.slice(0, 40));
    fitAndActivate(a, key(), { seed: SEED, by: "human", now: NOW });
    const ra = a.prepare("SELECT * FROM anomaly_models").get() as Record<string, unknown>;
    b.exec("CREATE TABLE IF NOT EXISTS anomaly_models (tenant TEXT NOT NULL, version INTEGER NOT NULL, file_text TEXT NOT NULL, file_sha256 TEXT NOT NULL, ed25519_public_key TEXT NOT NULL, ml_dsa_65_public_key TEXT NOT NULL, fitted_by TEXT NOT NULL, created_at TEXT NOT NULL, status TEXT NOT NULL, PRIMARY KEY (tenant, version))");
    // Filed under B's tenant, so the lookup finds it: the tenant inside the signed file is A's.
    b.prepare("INSERT INTO anomaly_models VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE')").run(ledgerTenant(b), ra.version, ra.file_text, ra.file_sha256, ra.ed25519_public_key, ra.ml_dsa_65_public_key, ra.fitted_by, ra.created_at);
    expect(ledgerTenant(a)).not.toBe(ledgerTenant(b));
    expect(activeModel(b)).toMatchObject({ ok: false, reason: expect.stringMatching(/one company's model is never used for another/) });
    b.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, 'on', ?)").run(ANOMALY_MODEL_KEY, NOW.toISOString());
    expect(anomalyModelHold(b, row(b, file(b, normalPayment(eur, NOW.toISOString()))), NOW)).toMatch(/never used for another/);
  });

  it("off (the default) holds nothing; turning it off loosens (Face ID)", () => {
    const db = ledger(events.slice(0, 20));
    expect(anomalyModelHold(db, row(db, file(db, { ...normalPayment(eur, NOW.toISOString()), amount_cents: 499_000 })), NOW)).toBeNull();
    expect(loosens({ key: ANOMALY_MODEL_KEY, from: "on", to: "off" })).toBe(true);
    expect(loosens({ key: ANOMALY_MODEL_KEY, from: "off", to: "on" })).toBe(false);
  });
});
