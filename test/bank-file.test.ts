// Bank-agnostic execution (v1.7.0): an approved bank_file_payment becomes one SEPA credit transfer file (ISO 20022
// pain.001.001.09) only through the execution guard every rail payout passes: the stored terms re-hashed against the
// approved hash, the CFO's stored passkey signature verified over them, the expiry and the cancel window, and no other
// live payout of the bill. The file is recorded as the payout (transfers row SUBMITTING, then FILED) and is never made
// twice: a second request returns the same bytes. MsgId, PmtInfId and EndToEndId are derived from the terms hash, and the
// full hash is in the remittance, so one approval can only ever yield one file. Valid against the official schema
// (test/fixtures/iso20022/pain.001.001.09.xsd, checked with xmllint).
// Breaks if one cent changed after the signature, an approval row nobody signed, a no_match payee check, an expired
// approval or a bill already paid yields a file; if a second request yields another file or another payout row; or if
// the file stops validating.
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { audit } from "../src/audit/log.js";
import { ibanSha } from "../src/agents/invoice.js";
import { FakeBatchTransfers } from "../src/airwallex/batchTransfers.js";
import { openDb, type DB } from "../src/db/open.js";
import { termsHash, type PayeeCheck, type Terms } from "../src/lib/terms.js";
import { confirmPasskey, fingerprintOf, openEnrolment } from "../src/passkey/ledger.js";
import { processAssertion, processRegistration, type InboxItem } from "../src/passkey/process.js";
import { challengeFor } from "../src/passkey/webauthn.js";
import { BANK_FILE_KIND, bankFileOf, begunWithoutFile, executeBankFile, pain001, proposeBankFilePayment, type BankFileTerms } from "../src/payouts/bankFile.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { execute } from "../src/executors/index.js";
import { resuming } from "../src/policy/approvals.js";
import { resumeInterrupted } from "../src/policy/saga.js";
import type { OutsidePayouts } from "../src/payouts/outside.js";

const XSD = fileURLToPath(new URL("./fixtures/iso20022/pain.001.001.09.xsd", import.meta.url));
const RP = "purser.example";
const ORIGIN = `https://${RP}`;
const NOW = new Date("2026-12-02T10:00:00Z");
// Test IBANs only: the ISO 13616 / ECBS documentation examples, valid by mod-97, belonging to no one's real account here.
const SUPPLIER_IBAN = "DE89370400440532013000";
const COMPANY_IBAN = "NL91ABNA0417164300";
let tickets = 0;
let counter = 0;
const item = (kind: InboxItem["kind"], body: unknown, proposalId: string | null = null): InboxItem =>
  ({ ticket: `t-${++tickets}`, kind, proposal_id: proposalId, body: JSON.stringify(body), received_at: NOW.toISOString() });
const check = (result: PayeeCheck["result"], checked_at = "2026-12-02T09:30:00Z"): PayeeCheck => ({ result, checked_at, provider_ref: "vop-test-0001" });
const thrown = async (f: () => Promise<unknown> | unknown): Promise<string | null> => { try { await f(); return null; } catch (e) { return (e as Error).message; } };

/** A ledger with the supplier on file, its invoice as read, the company's own account for bank files, and a passkey. */
async function ledger(): Promise<{ db: DB; phone: FakeAuthenticator }> {
  const db = openDb(":memory:");
  const set = (k: string, v: string) => db.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, ?)").run(k, v, NOW.toISOString());
  set("bank_file.debtor_name", "Northwind Outdoor B.V.");
  set("bank_file.debtor_iban", COMPANY_IBAN);
  set("bank_file.debtor_bic", "ABNANL2A");
  set("approval.confirmation", "opted_out");
  db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES ('ben-1', 'Bergtex Textil GmbH', '3000', ?, 'COBADEFFXXX', 'EUR', 'LOCAL')").run(ibanSha(SUPPLIER_IBAN));
  const inv = { invoice_no: "BTX-2026-12", vendor: "Bergtex Textil GmbH", amount: "1850.00", currency: "EUR", due_date: "2026-12-10", iban: SUPPLIER_IBAN, bic: "COBADEFFXXX", reference: "RF18 BTX 2026 12" };
  db.prepare("INSERT INTO invoices (invoice_no, vendor, amount, currency, due_date, iban_sha256, bic, beneficiary_id, doc_sha256, extracted_json, status) VALUES (?, ?, ?, ?, ?, ?, ?, 'ben-1', 'd', ?, 'RECEIVED')")
    .run(inv.invoice_no, inv.vendor, inv.amount, inv.currency, inv.due_date, ibanSha(SUPPLIER_IBAN), inv.bic, JSON.stringify(inv));
  const phone = new FakeAuthenticator();
  const { window, code } = openEnrolment(db, { rpId: RP, origin: ORIGIN }, NOW);
  const r = await processRegistration(db, item("registration", { code, credential: phone.register({ challenge: window.challenge, origin: ORIGIN, rpId: RP }) }), { label: "max" }, NOW);
  expect(r.status).toBe("pending");
  confirmPasskey(db, fingerprintOf(phone.spkiSha256), NOW);
  return { db, phone };
}

function propose(db: DB, payeeCheck = check("match")): { id: string; hash: string; terms: BankFileTerms } {
  const out = proposeBankFilePayment(db, { invoiceNo: "BTX-2026-12", payeeCheck }, NOW);
  if (out.kind !== "proposed") throw new Error(out.reason);
  return { id: out.proposal.proposal_id, hash: out.proposal.terms_sha256, terms: out.terms };
}

async function sign(db: DB, phone: FakeAuthenticator, id: string, hash: string): Promise<void> {
  const r = await processAssertion(db, item("assertion", { proposal_id: id, terms_sha256: hash, credential: phone.sign({ challenge: challengeFor(hash), origin: ORIGIN, rpId: RP, counter: ++counter }) }, id), NOW);
  expect(r.status).toBe("approved");
}

const xmllint = (xml: string) => {
  const dir = mkdtempSync(join(tmpdir(), "pain001-"));
  writeFileSync(join(dir, "f.xml"), xml);
  return spawnSync("xmllint", ["--noout", "--schema", XSD, join(dir, "f.xml")], { encoding: "utf8" });
};
const noXmllint = process.platform === "win32" && spawnSync("xmllint", ["--version"]).error !== undefined;
const rows = (db: DB) => db.prepare("SELECT request_id, invoice_no, amount, currency, method, status, transfer_id, approval_sha256 FROM transfers").all() as { request_id: string; status: string; method: string; transfer_id: string | null; approval_sha256: string }[];
const statusOf = (db: DB, id: string) => (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id) as { status: string }).status;

describe("a bill that was found in a batch at Airwallex these records do not hold (src/payouts/openBatches.ts)", () => {
  it("no file is made of it until that batch itself says that it ended unpaid; a bill nobody noted asks no batch", async () => {
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(NOW.getTime() + 600_000)); try {
    const { db, phone } = await ledger(), p = propose(db), batches = new FakeBatchTransfers(), other = await batches.createBatch({ requestId: "older", name: "x", metadata: {} }), run = () => execute(db, p.id, undefined, { fetch: () => Promise.reject(new Error("no network in tests")), log: () => {}, env: {} }, { batches } as never);
    await sign(db, phone, p.id, p.hash);
    const rid = p.terms.transfer_request_id; await batches.addItems(other.id, [{ requestId: rid, beneficiaryId: "ben", amountCents: 100, currency: "EUR", sourceCurrency: "EUR", method: "SWIFT", reference: "r", reason: "goods", metadata: {} }]); await batches.submitBatch(other.id);
    audit(db, "awx-executor", "transfer.in_unknown_batch", rid, { proposal_id: "P-BEFORE", request_id: rid, awx_batch_id: other.id, status: "IN_APPROVAL" }, NOW);
    batches.listBatches = async () => []; batches.batches.get(other.id)!.batch.status = "BOOKED";
    expect(await thrown(run)).toContain(other.id);
    // The command line comes the same way in, and a host that reads no batches sees no end.
    expect(await thrown(() => executeBankFile(db, p.id, new Date()))).toContain(other.id); expect(await thrown(() => executeBankFile(db, p.id, new Date(), null, () => Promise.resolve(batches)))).toContain(other.id); expect(db.prepare("SELECT COUNT(*) AS n FROM bank_files").get()).toEqual({ n: 0 });
    batches.batches.get(other.id)!.batch.status = "CANCELLED"; await run(); batches.calls.length = 0; await run();
    expect([db.prepare("SELECT COUNT(*) AS n FROM bank_files").get(), batches.calls]).toEqual([{ n: 1 }, []]);
    } finally { vi.useRealTimers(); }
  });
});

describe("the bank file: one SEPA credit transfer file, only after the CFO's passkey over the exact terms", () => {
  it("files a signed payment as pain.001.001.09, valid against the official schema, with the terms hash in it", async () => {
    const { db, phone } = await ledger();
    const p = propose(db);
    expect(p.terms.kind).toBe(BANK_FILE_KIND);
    expect(p.terms.schema).toBe("kit11.approval-terms/v3"); // v3 (P08-014) keeps the v2 payee_check
    expect(p.terms.creditor).toEqual({ name: "Bergtex Textil GmbH", iban_last4: "3000", iban_sha256: ibanSha(SUPPLIER_IBAN), bic: "COBADEFFXXX", beneficiary_id: "ben-1" });
    await sign(db, phone, p.id, p.hash);
    const f = await executeBankFile(db, p.id, NOW);
    expect(f.again).toBe(false);
    expect(f.xml).toContain('<Document xmlns="urn:iso:std:iso:20022:tech:xsd:pain.001.001.09">');
    expect(f.xml).toContain(`<IBAN>${SUPPLIER_IBAN}</IBAN>`);
    expect(f.xml).toContain(`<IBAN>${COMPANY_IBAN}</IBAN>`);
    expect(f.xml).toContain('<InstdAmt Ccy="EUR">1850.00</InstdAmt>');
    expect(f.xml).toContain(`<EndToEndId>${p.hash.slice(0, 35)}</EndToEndId>`);
    expect(f.xml).toContain(p.hash); // the whole hash, in the remittance
    expect(f.xml).toContain(`<MsgId>${f.msg_id}</MsgId>`);
    if (!noXmllint) {
      const v = xmllint(f.xml);
      expect(v.stderr).toContain("validates");
      expect(v.status).toBe(0);
    }
    // Recorded as the payout: one row, FILED, under the bill's request id, with the approved hash; nothing at a bank.
    expect(rows(db)).toEqual([expect.objectContaining({ request_id: p.terms.transfer_request_id, status: "FILED", method: "BANK_FILE", transfer_id: null, approval_sha256: p.hash })]);
    expect(statusOf(db, p.id)).toBe("EXECUTED");
    const events = (db.prepare("SELECT event FROM audit_log WHERE subject = ? OR subject = ? ORDER BY seq").all(p.id, p.terms.transfer_request_id) as { event: string }[]).map((e) => e.event);
    expect(events).toEqual(expect.arrayContaining(["proposal.executing", "bank_file.submitting", "bank_file.filed", "proposal.executed"]));
  });

  it("asked twice, returns the same file: the same bytes, one payout row, one file", async () => {
    const { db, phone } = await ledger();
    const p = propose(db);
    await sign(db, phone, p.id, p.hash);
    const a = await executeBankFile(db, p.id, NOW);
    const b = await executeBankFile(db, p.id, new Date(NOW.getTime() + 3_600_000));
    expect(b.again).toBe(true);
    expect(b.xml).toBe(a.xml);
    expect(b.xml_sha256).toBe(a.xml_sha256);
    expect(rows(db)).toHaveLength(1);
    expect((db.prepare("SELECT COUNT(*) AS n FROM bank_files").get() as { n: number }).n).toBe(1);
    expect(bankFileOf(db, p.id)?.xml).toBe(a.xml);
    // And the file itself is a function of the signed terms and the approval: made again from them, it is the same.
    const approvedAt = (db.prepare("SELECT created_at FROM approvals WHERE proposal_id = ?").get(p.id) as { created_at: string }).created_at;
    expect(pain001(p.terms, p.hash, approvedAt, SUPPLIER_IBAN).xml).toBe(a.xml);
  });

  it("refuses one cent changed after the signature: no file, no payout row", async () => {
    const { db, phone } = await ledger();
    const p = propose(db);
    await sign(db, phone, p.id, p.hash);
    const changed = { ...p.terms, amount: "1850.01" } as Terms;
    db.prepare("UPDATE proposals SET terms_json = ?, terms_sha256 = ? WHERE proposal_id = ?").run(JSON.stringify(changed), termsHash(changed), p.id);
    expect(await thrown(() => executeBankFile(db, p.id, NOW))).toBe(`${p.id}: terms do not match the approved hash ${p.hash}`);
    expect(rows(db)).toEqual([]);
    expect(bankFileOf(db, p.id)).toBeNull();
  });

  it("refuses an approval row nobody signed: no stored passkey signature, no file", async () => {
    const { db } = await ledger();
    const p = propose(db);
    db.prepare("INSERT INTO approvals (proposal_id, decision, approved_sha256, approver, method, typed_prefix, created_at) VALUES (?, 'APPROVED', ?, 'max (passkey forged00)', 'passkey', ?, ?)").run(p.id, p.hash, p.hash.slice(0, 8), NOW.toISOString());
    db.prepare("UPDATE proposals SET status = 'APPROVED' WHERE proposal_id = ?").run(p.id);
    audit(db, "human", "proposal.approved", p.id, { terms_sha256: p.hash }, NOW);
    expect(await thrown(() => executeBankFile(db, p.id, NOW))).toMatch(/execution_refused_unsigned: .*no passkey signature is stored for its terms/);
    expect(rows(db)).toEqual([]);
  });

  it("refuses a proposal nobody approved, and one that expired", async () => {
    const { db, phone } = await ledger();
    const p = propose(db);
    expect(await thrown(() => executeBankFile(db, p.id, NOW))).toMatch(/not approved/);
    await sign(db, phone, p.id, p.hash);
    expect(await thrown(() => executeBankFile(db, p.id, new Date(Date.parse(p.terms.expires_at) + 1000)))).toMatch(/expired|older than the 24 hours/);
    expect(rows(db)).toEqual([]);
  });

  it("refuses a signed payee check that says no_match, and plans nothing for it without a person's knowledge", async () => {
    const { db, phone } = await ledger();
    const p = propose(db, check("no_match"));
    await sign(db, phone, p.id, p.hash);
    expect(await thrown(() => executeBankFile(db, p.id, NOW))).toMatch(/no_match/);
    expect(rows(db)).toEqual([]);
  });

  it("refuses a bill that already has a live payout on another rail: never paid twice", async () => {
    const { db, phone } = await ledger();
    const p = propose(db);
    await sign(db, phone, p.id, p.hash);
    db.prepare("INSERT INTO transfers (transfer_id, request_id, invoice_no, amount, currency, method, fee_estimate, status, approval_sha256, updated_at) VALUES ('t-1', 'other-request', 'BTX-2026-12', '1850.00', 'EUR', 'SWIFT', '20.00', 'PAID', ?, ?)").run("e".repeat(64), NOW.toISOString());
    expect(await thrown(() => executeBankFile(db, p.id, NOW))).toMatch(/already (is paid|has a payout)/);
    expect(rows(db)).toHaveLength(1);
  });

  it("does not plan a file for an IBAN that is not the one on file, nor without the company's own account", async () => {
    const { db } = await ledger();
    db.prepare("UPDATE invoices SET extracted_json = json_set(extracted_json, '$.iban', 'DE02120300000000202051')").run();
    const out = proposeBankFilePayment(db, { invoiceNo: "BTX-2026-12", payeeCheck: check("match") }, NOW);
    expect(out.kind === "refused" && out.reason).toMatch(/IBAN .* is not the account on file/);
    const { db: db2 } = await ledger();
    db2.prepare("DELETE FROM settings WHERE key = 'bank_file.debtor_iban'").run();
    const out2 = proposeBankFilePayment(db2, { invoiceNo: "BTX-2026-12", payeeCheck: check("match") }, NOW);
    expect(out2.kind === "refused" && out2.reason).toMatch(/bank_file.debtor_iban/);
  });

  it("resumes after a crash: an EXECUTING proposal with its payout row SUBMITTING is filed once, under the same request id", async () => {
    const { db, phone } = await ledger();
    const p = propose(db);
    await sign(db, phone, p.id, p.hash);
    // The crash: the guard ran (EXECUTING) and the row was written, but the file's transaction never committed.
    db.prepare("UPDATE proposals SET status = 'EXECUTING' WHERE proposal_id = ?").run(p.id);
    db.prepare("INSERT INTO transfers (transfer_id, request_id, invoice_no, amount, currency, method, fee_estimate, status, approval_sha256, updated_at) VALUES (NULL, ?, 'BTX-2026-12', '1850.00', 'EUR', 'BANK_FILE', '0.00', 'SUBMITTING', ?, ?)").run(p.terms.transfer_request_id, p.hash, NOW.toISOString());
    // Without a restart's resume, an EXECUTING proposal does not begin again.
    expect(await thrown(() => executeBankFile(db, p.id, NOW))).toMatch(/is EXECUTING, not approved/);
    resuming.add(db, p.id);
    try {
      const f = await executeBankFile(db, p.id, NOW);
      expect(f.again).toBe(false);
      expect(rows(db)).toEqual([expect.objectContaining({ request_id: p.terms.transfer_request_id, status: "FILED" })]);
      expect(statusOf(db, p.id)).toBe("EXECUTED");
      expect((await executeBankFile(db, p.id, NOW)).xml).toBe(f.xml);
    } finally { resuming.clear(); }
  });

  /** What Purser Cloud keeps outside the ledger, in memory, with a pilot's last day (cloud/src/pilotWindow.ts pilotOver). */
  const register = () => {
    const rows = new Map<string, { terms: string; made: boolean }>(), ENDED = "Your pilot ended on 2026-12-01: no payment was filed or sent";
    const o = { ended: false, asked: 0, onKeep: () => {}, rows, ENDED };
    const outside: OutsidePayouts = {
      payeeAtAirwallex: () => false, atAirwallex: (fn) => fn(), findAtAirwallex: async () => undefined, sentToAirwallex: async () => [],
      filed: async (ids) => ids.filter((i) => rows.has(i)).map((i) => ({ request_id: i, terms_sha256: rows.get(i)!.terms, bill_id: "", filed_at: "", made_at: rows.get(i)!.made ? "x" : null })),
      keep: async (f) => { o.onKeep(); if (rows.has(f.requestId)) return false; rows.set(f.requestId, { terms: f.termsSha256, made: false }); return true; },
      made: async (f) => { rows.set(f.requestId, { terms: f.termsSha256, made: true }); },
      drop: async (f) => { if (!rows.get(f.requestId)?.made) rows.delete(f.requestId); },
      over: async () => { o.asked++; return o.ended ? ENDED : null; },
    };
    return Object.assign(o, { outside });
  };

  it("begun before the pilot's last day and resumed after it: no file; with more days exactly one, the same bytes each time", async () => {
    const { db, phone } = await ledger(), r = register();
    const p = propose(db);
    await sign(db, phone, p.id, p.hash);
    db.prepare("UPDATE proposals SET status = 'EXECUTING' WHERE proposal_id = ?").run(p.id);
    r.ended = true;
    vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(NOW.getTime() + 600_000));
    try {
      const rail = { rail: { outside: r.outside } } as unknown as Parameters<typeof execute>[4];
      const resume = () => resumeInterrupted(db, (d, id) => execute(d, id, undefined, undefined, rail), new Date());
      for (let n = 0; n < 2; n++) expect(await resume()).toEqual([{ id: p.id, outcome: `error: ${r.ENDED}` }]);
      expect([rows(db), bankFileOf(db, p.id), statusOf(db, p.id), r.rows.size]).toEqual([[], null, "EXECUTING", 0]);
      r.ended = false;
      expect(await resume()).toEqual([{ id: p.id, outcome: "EXECUTED" }]);
      const f = bankFileOf(db, p.id)!;
      expect(rows(db)).toEqual([expect.objectContaining({ request_id: p.terms.transfer_request_id, status: "FILED" })]);
      expect(await resume()).toEqual([]);
      expect((await executeBankFile(db, p.id, new Date(), r.outside)).xml).toBe(f.xml);
      expect(db.prepare("SELECT COUNT(*) AS n FROM bank_files").get()).toEqual({ n: 1 });
    } finally { vi.useRealTimers(); }
  });

  /** Begun, and the process died before the file: what a restart finds. */
  const begun = async () => { const { db, phone } = await ledger(), r = register(), p = propose(db); await sign(db, phone, p.id, p.hash); db.prepare("UPDATE proposals SET status = 'EXECUTING' WHERE proposal_id = ?").run(p.id); r.rows.set(p.terms.transfer_request_id, { terms: p.hash, made: false }); return { db, phone, r, p }; };
  const resumeAt = (db: DB, r: ReturnType<typeof register>, at: Date, notYet?: (id: string) => boolean) => {
    const rail = { rail: { outside: r.outside } } as unknown as Parameters<typeof execute>[4];
    vi.useFakeTimers({ toFake: ["Date"], now: at });
    return resumeInterrupted(db, (d, id) => execute(d, id, undefined, undefined, rail), at, undefined, notYet).finally(() => { vi.useRealTimers(); });
  };
  const last = (db: DB, event: string) => db.prepare("SELECT payload_json AS p FROM audit_log WHERE event = ? ORDER BY seq DESC LIMIT 1").get(event) as { p: string } | undefined;

  it("begun, and more days only weeks after the signed time: no file, closed for a new signature, and the bill can be planned again", async () => {
    const { db, r, p } = await begun(), late = new Date(Date.parse(String((p.terms as unknown as { expires_at: string }).expires_at)) + 21 * 86_400_000);
    // Also while the pilot is over: closed all the same, so nothing is asked about it again.
    for (const ended of [true, false]) { r.ended = ended; const out = await resumeAt(db, r, late); if (ended) expect(out).toEqual([{ id: p.id, outcome: expect.stringMatching(/expired at .*needs a new signature/) }]); else expect(out).toEqual([]); }
    expect([rows(db), bankFileOf(db, p.id), statusOf(db, p.id), r.rows.size]).toEqual([[], null, "NEEDS_REAPPROVAL", 0]);
    expect(last(db, "proposal.needs_reapproval")!.p).toMatch(/expired at/);
    expect(proposeBankFilePayment(db, { invoiceNo: "BTX-2026-12", payeeCheck: check("match", late.toISOString()) }, late).kind).toBe("proposed");
  });

  it("begun, and the key that signed stopped before the file: no file, closed for a new signature", async () => {
    const { db, r, p } = await begun();
    db.prepare("UPDATE passkeys SET status = 'REVOKED'").run();
    expect(await resumeAt(db, r, new Date(NOW.getTime() + 600_000))).toEqual([{ id: p.id, outcome: expect.stringMatching(/revoked.*needs a new signature/) }]);
    expect([rows(db), bankFileOf(db, p.id), statusOf(db, p.id), r.rows.size]).toEqual([[], null, "NEEDS_REAPPROVAL", 0]);
  });

  it("a file that stands is finished, whatever the time or the key: only one not made yet is closed", async () => {
    const { db, phone } = await ledger(), r = register(), p = propose(db);
    await sign(db, phone, p.id, p.hash);
    const f = await executeBankFile(db, p.id, NOW, r.outside);
    db.prepare("UPDATE proposals SET status = 'EXECUTING' WHERE proposal_id = ?").run(p.id); db.prepare("UPDATE passkeys SET status = 'REVOKED'").run();
    expect(begunWithoutFile(db, p.id, NOW)).toBeNull();
    expect(await resumeAt(db, r, new Date(NOW.getTime() + 60 * 86_400_000))).toEqual([{ id: p.id, outcome: "EXECUTED" }]);
    expect(bankFileOf(db, p.id)!.xml).toBe(f.xml);
  });

  it("the last day passes while the note outside the ledger is written: no file and no note, and it is not failed", async () => {
    const { db, phone } = await ledger(), r = register();
    const p = propose(db);
    await sign(db, phone, p.id, p.hash);
    r.onKeep = () => { r.ended = true; };
    expect(await thrown(() => executeBankFile(db, p.id, NOW, r.outside))).toBe(r.ENDED);
    expect([rows(db), bankFileOf(db, p.id), statusOf(db, p.id), r.rows.size]).toEqual([[], null, "EXECUTING", 0]);
  });

  it("a file that already stands is finished in the record after the last day, and no other is made", async () => {
    const { db, phone } = await ledger(), r = register();
    const p = propose(db);
    await sign(db, phone, p.id, p.hash);
    const f = await executeBankFile(db, p.id, NOW, r.outside);
    // The crash: the file stands, the proposal's last step was never written.
    db.prepare("UPDATE proposals SET status = 'EXECUTING' WHERE proposal_id = ?").run(p.id);
    r.ended = true;
    expect(await executeBankFile(db, p.id, NOW, r.outside)).toMatchObject({ again: true, xml: f.xml });
    expect(statusOf(db, p.id)).toBe("EXECUTED");
    expect(db.prepare("SELECT COUNT(*) AS n FROM bank_files").get()).toEqual({ n: 1 });
  });

  it("is the engine's bank file rail: execute() files it without any Airwallex rail", async () => {
    const { db, phone } = await ledger();
    const p = propose(db);
    await sign(db, phone, p.id, p.hash);
    // execute() reads the clock itself: the test's clock, ten minutes after the approval.
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(NOW.getTime() + 600_000));
    try {
      await execute(db, p.id, undefined, { fetch: () => Promise.reject(new Error("no network in tests")), log: () => {}, env: {} });
    } finally { vi.useRealTimers(); }
    expect(statusOf(db, p.id)).toBe("EXECUTED");
    expect(rows(db)[0]?.status).toBe("FILED");
    expect(bankFileOf(db, p.id)?.msg_id).toMatch(/^PURSER-[0-9a-f]{28}$/);
  });
});
