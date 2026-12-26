// What became known after a payment began is asked again at the last moment money can leave (the last money-path read of
// 22 December): a notice that the supplier collects the bill, a supplier's or its bank's "not our account", a canary,
// the sanctions list. Four places asked less than the first send did:
//   - the SEPA file of a filed payment, handed out again (src/payouts/ownBank.ts fileReadRefusal);
//   - the one replacement of a payout that failed (src/executors/replaceFailed.ts);
//   - a batch resumed before its submit (src/executors/airwallexBatch.ts; test/canary-batch.test.ts);
//   - the resend after a lost answer and after a fee refusal (src/executors/invoicePayment.ts).
// Breaks if one of them hands out a file or sends money after such a warning. Test money only, no network.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { proposeInvoicePayment, seedTreasury, type InvoicePaymentTerms } from "../src/agents/euroBill.js";
import { ibanSha, parseInvoiceFallback } from "../src/agents/invoice.js";
import { AirwallexAmbiguous, AirwallexError } from "../src/airwallex/client.js";
import { SANCTIONS_SCHEMA, type SanctionsDataset } from "../src/compliance/sanctions/list.js";
import { useSanctionsList } from "../src/compliance/sanctions/screen.js";
import { CANARY_ACCOUNTS } from "../src/config/canaries.js";
import { audit } from "../src/audit/log.js";
import { openDb, type DB } from "../src/db/open.js";
import { executeInvoicePayment } from "../src/executors/invoicePayment.js";
import { replaceFailedPayout } from "../src/executors/replaceFailed.js";
import { clearOwnBankCheck, fileReadRefusal, openFlags, ownBankState } from "../src/payouts/ownBank.js";
import { executeBankFile, proposeBankFilePayment } from "../src/payouts/bankFile.js";
import { planRequestId } from "../src/payouts/requestId.js";
import { importBankStatement, needsPerson, type ImportBy } from "../src/payouts/statementRecon.js";
import { invoiceRefusal } from "../src/policy/letGo.js";
import { decide } from "../src/policy/approvals.js";
import { tripCanary } from "../src/policy/canary.js";
import { ensureCallbackTables } from "../src/policy/callbackVerify.js";
import { noteCollects } from "../src/policy/debitHold.js";
import { startCooling } from "../src/policy/payeeCooling.js";
import { permitTypedApprovals } from "../src/policy/typedApproval.js";
import { ensureVopTables } from "../src/policy/vop.js";
import { setSetting } from "../src/world/settings.js";
import { FakeAirwallex } from "./fakes/airwallex.js";
import { bankFileCompany, fill, filedBankPayout, SUPPLIER_IBAN } from "./support/bankFileLedger.js";
import { approveSigned, testPasskey } from "./support/signedApproval.js";

const DEBIT = readFileSync(new URL("./fixtures/camt053/statement-debit.xml", import.meta.url), "utf8");
const CLI: ImportBy = { kind: "cli", id: null };

/** A made-up list that names `name`, built at `builtAt`. */
const listNaming = (name: string, builtAt: Date): SanctionsDataset => ({
  schema: SANCTIONS_SCHEMA, version: "EU fixture (late)", built_at: builtAt.toISOString(),
  sources: [{ list: "EU", url: "https://example.test/eu.xml", generated_at: builtAt.toISOString(), fetched_at: builtAt.toISOString(), sha256: "0".repeat(64), bytes: 1, entries: 1 }],
  entries: [{ id: "EU.9100.01", list: "EU", type: "entity", names: [name], countries: [] }],
});
afterEach(() => { useSanctionsList(null); });

describe("the file of a filed payment is not handed out again after a late warning", () => {
  const NOW = new Date("2026-12-02T10:00:00Z"), LATER = new Date("2026-12-02T12:00:00Z");
  const filed = async (): Promise<{ db: DB; id: string }> => {
    const db = openDb(":memory:"), phone = await bankFileCompany(db, NOW);
    const { proposalId } = await filedBankPayout(db, phone, NOW);
    return { db, id: proposalId };
  };
  /** The same bill in the payables inbox, in this state; `linked`: filed there as this payment. */
  const inInbox = (db: DB, id: string, status: string, linked: string | null, findings = "[]") => {
    db.prepare("INSERT INTO ap_documents (sha256, filename, mime, bytes, path, source, meta_json, text_chars, received_at) VALUES (?, 'bill.pdf', 'application/pdf', 1, '/dev/null', 'upload', '{}', 10, ?)").run(`doc-${id}`, NOW.toISOString());
    db.prepare("INSERT INTO ap_invoices (id, doc_sha256, doc_kind, classified_by, vendor, invoice_no, issue_date, due_date, currency, subtotal, tax, total, iban_last4, bic, reading_json, read_by, gl_account, gl_rule, cost_centre, status, findings_json, proposal_id, received_at, updated_at, period) VALUES (?, ?, 'invoice', 'test', 'Bergtex Textil GmbH', 'BTX-2026-12', '2026-12-01', '2026-12-10', 'EUR', '1850.00', '0.00', '1850.00', '3000', 'COBADEFFXXX', '{}', 'test', '6900', 'test', '', ?, ?, ?, ?, ?, '2026-12')")
      .run(id, `doc-${id}`, status, findings, linked, NOW.toISOString(), NOW.toISOString());
  };

  it("with no warning it is handed out", async () => {
    const { db, id } = await filed();
    inInbox(db, "AP-0001", "waiting_cfo", id);
    useSanctionsList(listNaming("Zarnovia Heavy Industries", NOW));
    expect(fileReadRefusal(db, id, LATER)).toBeNull();
  });

  it("another supplier's notice on the same number stops nothing", async () => {
    const { db, id } = await filed();
    inInbox(db, "AP-0002", "needs_review", null);
    db.prepare("UPDATE ap_invoices SET vendor = 'Bergtex Logistik GmbH' WHERE id = 'AP-0002'").run();
    noteCollects(db, "doc-AP-0002", { from: "mail", says: "collected by direct debit on 16 December" }, "<m3@example.test>", LATER);
    useSanctionsList(listNaming("Zarnovia Heavy Industries", NOW));
    expect(fileReadRefusal(db, id, LATER)).toBeNull();
  });

  const WARNINGS: [string, RegExp, (db: DB, id: string) => void][] = [
    ["a mail says the supplier collects it itself", /Your supplier collects this itself/, (db, id) => {
      inInbox(db, "AP-0001", "waiting_cfo", id);
      expect(noteCollects(db, "doc-AP-0001", { from: "mail", says: "collected by direct debit on 16 December" }, "<m1@example.test>", LATER)).toBe(true);
    }],
    ["the notice came on another copy, with the supplier's name written another way", /Your supplier collects this itself.*Invoice AP-0002 says so/, (db) => {
      inInbox(db, "AP-0002", "blocked", null);
      db.prepare("UPDATE ap_invoices SET vendor = 'BERGTEX Textil G.m.b.H.' WHERE id = 'AP-0002'").run();
      expect(noteCollects(db, "doc-AP-0002", { from: "mail", says: "collected by direct debit on 16 December" }, "<m2@example.test>", LATER)).toBe(true);
    }],
    ["a person said it was already paid another way", /already paid another way/, (db, id) => {
      inInbox(db, "AP-0001", "blocked", id);
      db.prepare("INSERT INTO ap_paid_elsewhere (invoice_id, how, paid_on, invoice_no, original_no, vendor, account_sha256, was, closed_by, closed_at) VALUES ('AP-0001', 'card', NULL, 'BTX-2026-12', NULL, 'Bergtex Textil GmbH', NULL, 'ready', 'usr_owner', ?)").run(LATER.toISOString());
    }],
    ["a person rejected the bill", /AP-0001 was rejected/, (db, id) => { inInbox(db, "AP-0001", "rejected", id); }],
    ["another supplier's invoice turned out to copy it", /same number and total as another supplier's invoice AP-0002/, (db, id) => {
      inInbox(db, "AP-0001", "waiting_cfo", id);
      inInbox(db, "AP-0002", "needs_review", null, JSON.stringify([{ code: "cloned_invoice", level: "review", other_supplier: true, of: "AP-0001", detail: "x" }]));
      db.prepare("UPDATE ap_invoices SET vendor = 'Bergtext Textiel B.V.' WHERE id = 'AP-0002'").run();
    }],
    ["the supplier said on its known number that the account is not its", /answered DENIED_BY_SUPPLIER/, (db) => {
      ensureCallbackTables(db);
      startCooling(db, { vendor: "Bergtex Textil GmbH", beneficiaryId: "ben-bf-1", accountSha256: ibanSha(SUPPLIER_IBAN), accountLast4: "3000", reason: "account_change", sourceProposalId: "P-9999" }, NOW);
      db.pragma("foreign_keys = OFF");
      db.prepare("INSERT INTO callback_tasks (task_id, vendor, account_sha256, account_last4, change_ref, requested_at, contact_id, opened_by, opened_at, status, outcome, recorded_at) VALUES ('CB-0001', 'Bergtex Textil GmbH', ?, '3000', 'c-1', ?, 'k-1', 'max', ?, 'FAILED', 'DENIED_BY_SUPPLIER', ?)")
        .run(ibanSha(SUPPLIER_IBAN), NOW.toISOString(), NOW.toISOString(), LATER.toISOString());
    }],
    ["the payee's bank answered no match", /answered no match/, (db) => {
      setSetting(db, "human", "payee.vop", "on");
      ensureVopTables(db);
      db.prepare("INSERT INTO vop_checks (check_id, vendor, account_sha256, account_last4, result, provider, provider_ref, checked_by, checked_at) VALUES ('V-1', 'Bergtex Textil GmbH', ?, '3000', 'no_match', 'test-bank', 'r-1', 'system', ?)").run(ibanSha(SUPPLIER_IBAN), LATER.toISOString());
    }],
    ["a canary account was found in the bill's document", /^canary_tripped/, (db, id) => {
      inInbox(db, "AP-0001", "waiting_cfo", id);
      tripCanary(db, { agent: "checker", where: "agent_text", documentSha256: "doc-AP-0001", hit: { id: "canary-nl-1", rail: "iban", last4: "0001" } }, LATER);
    }],
    ["the payee is on the sanctions list now", /^sanctions_hit/, () => { useSanctionsList(listNaming("Bergtex Textil", NOW)); }],
    ["the sanctions list went stale", /^sanctions_hold:.*waits until the list is updated/, () => { useSanctionsList(listNaming("Zarnovia Heavy Industries", new Date("2026-01-01T00:00:00Z"))); }],
  ];
  it.each(WARNINGS)("refused: %s", async (_name, says, warn) => {
    const { db, id } = await filed();
    warn(db, id);
    const why = fileReadRefusal(db, id, LATER);
    expect(why).toMatch(says);
    expect(why).toMatch(/the file is not handed out$/);
  });

  // An outside reading, 24 Dec 2026: what the signature stood on is asked again too.
  it("refused: the supplier's account was replaced since, and it says what to do", async () => {
    const { db, id } = await filed();
    db.prepare("UPDATE beneficiaries SET status = 'REPLACED' WHERE beneficiary_id = 'ben-bf-1'").run();
    const why = fileReadRefusal(db, id, LATER);
    expect(why).toMatch(/the signed account of Bergtex Textil GmbH is no longer the one on file: the file is not handed out again\. Do not upload a copy you already have/);
    expect(why).toMatch(/ask your bank to stop it/);
  });

  it("refused: the same supplier entry carries another account now", async () => {
    const { db, id } = await filed();
    db.prepare("UPDATE beneficiaries SET iban_sha256 = ? WHERE beneficiary_id = 'ben-bf-1'").run("a".repeat(64));
    expect(fileReadRefusal(db, id, LATER)).toMatch(/no longer the one on file/);
  });

  it("refused: the key that signed the payment was revoked since, and it says what to do", async () => {
    const { db, id } = await filed();
    db.prepare("UPDATE passkeys SET status = 'REVOKED'").run();
    const why = fileReadRefusal(db, id, LATER);
    expect(why).toMatch(/approved as a passkey approval.*: the file is not handed out again\. Do not upload a copy you already have/);
    expect(why).toMatch(/ask your bank to stop it/);
  });
});

describe("a file whose signing key was revoked or whose supplier's account was replaced (24 Dec 2026)", () => {
  const NOW = new Date("2026-12-02T10:00:00Z"), LATER = new Date("2026-12-02T12:00:00Z");
  const setup = async () => {
    const db = openDb(":memory:"), phone = await bankFileCompany(db, NOW);
    return { db, phone, ...await filedBankPayout(db, phone, NOW) };
  };
  const revoke = (db: DB) => { db.prepare("UPDATE passkeys SET status = 'REVOKED'").run(); };
  const replace = (db: DB) => { db.prepare("UPDATE beneficiaries SET iban_sha256 = ?, iban_last4 = '9999' WHERE beneficiary_id = 'ben-bf-1'").run("f".repeat(64)); };
  const nothingOfIt = (db: DB, id: string) => clearOwnBankCheck(db, { proposal_id: id, flags: [], answer: "not_paid", reason: "I called the bank", by: "u_owner" }, LATER);
  const CASES = [
    ["the key that signed it was revoked", revoke, /revoked|not active|stopped/i],
    ["the supplier's account was replaced", replace, /no longer the one on file/],
    ["the supplier's bank was replaced", (db: DB) => { db.prepare("UPDATE beneficiaries SET bic = 'PBNKDEFFXXX'").run(); }, /no longer the one on file/],
    ["the payee was replaced", (db: DB) => { db.prepare("UPDATE beneficiaries SET status = 'REPLACED'").run(); }, /no longer the one on file/],
  ] as const;

  it.each(CASES)("refused: %s; an owner's record that the bank has nothing of it gives the bill back, once, and never the file", async (_n, stop, says) => {
    const { db, requestId, proposalId, e2e } = await setup();
    expect(nothingOfIt(db, proposalId).ok).toBe(false); // a file that is still good is not given back
    stop(db);
    expect(fileReadRefusal(db, proposalId, LATER)).toMatch(says);
    expect((await executeBankFile(db, proposalId, LATER)).again).toBe(true); // the runner's command asks the same refusal next
    expect(ownBankState(db, proposalId)).toMatchObject({ state: "filed", stopped: true });
    expect(clearOwnBankCheck(db, { proposal_id: proposalId, flags: [], answer: "paid", reason: "I called the bank", by: "u_owner" }, LATER).ok).toBe(false);
    expect(nothingOfIt(db, proposalId)).toMatchObject({ ok: true, state: { state: "given_back" } });
    expect(nothingOfIt(db, proposalId).ok).toBe(false);
    expect(db.prepare("SELECT status FROM transfers WHERE request_id = ?").get(requestId)).toEqual({ status: "CANCELLED" });
    expect(fileReadRefusal(db, proposalId, LATER)).toMatch(/given back/);
    const next = planRequestId(db, { invoice_no: "BTX-2026-12", vendor: "Bergtex Textil GmbH" });
    expect(next).toMatchObject({ ok: true, attempt: "2" });
    // The bank had it after all: its line is found, and nothing more is sent for this bill.
    expect(invoiceRefusal(db, proposalId)).toBeNull();
    expect(importBankStatement(db, fill(DEBIT, { E2E: e2e }), CLI, LATER)).toMatchObject({ ok: true, import: { lines: [{ outcome: "booked", request_id: requestId }] } });
    expect(invoiceRefusal(db, proposalId)).toMatch(/earlier file of this bill/);
    expect(ownBankState(db, proposalId)).toMatchObject({ state: "booked" });
  });

  it("a bill given back is paid with a new signature, as a new file; the old one turning up at the bank stops the new one", async () => {
    const { db, requestId, proposalId, e2e } = await setup();
    revoke(db);
    expect(nothingOfIt(db, proposalId).ok).toBe(true);
    const out = proposeBankFilePayment(db, { invoiceNo: "BTX-2026-12", payeeCheck: { result: "match", checked_at: "2026-12-02T11:30:00Z", provider_ref: "vop-test-0002" } }, LATER);
    if (out.kind !== "proposed") throw new Error(out.reason);
    const id = out.proposal.proposal_id;
    await expect(executeBankFile(db, id, LATER)).rejects.toThrow();
    approveSigned(db, id, LATER);
    const file = await executeBankFile(db, id, LATER);
    expect(file.request_id).not.toBe(requestId);
    expect(fileReadRefusal(db, id, LATER)).toBeNull();
    expect(importBankStatement(db, fill(DEBIT, { E2E: e2e }), CLI, LATER).ok).toBe(true);
    // The line closes the bill to every payment (src/payouts/rowConflict.ts), as it does for a file that was thrown away.
    expect(fileReadRefusal(db, id, LATER)).toMatch(/the bank held a payment of this bill under .* so nothing more is paid for it/);
  });

  it.each([["as signed", {}, "booked"], ["with another amount", { AMOUNT: "1.00" }, "amount_mismatch"]] as const)("a line %s after the bill was given back: said of a given-back file, for a person, and no answer lifts it", async (_n, other, outcome) => {
    const { db, proposalId, e2e } = await setup();
    revoke(db);
    expect(nothingOfIt(db, proposalId).ok).toBe(true);
    const r = importBankStatement(db, fill(DEBIT, { E2E: e2e, ...other }), CLI, LATER);
    if (!r.ok) throw new Error(r.reason);
    const line = r.import.lines[0]!;
    expect(line).toMatchObject({ outcome, detail: expect.stringMatching(/^an owner recorded that the bank had nothing of this file, the bill was given back, and the bank has it after all/) as string });
    expect(line.detail).not.toMatch(/thrown away|not uploaded/);
    expect(needsPerson(line)).toBe(true);
    // The bill stays closed whatever is answered now, so no answer is taken.
    for (const answer of ["paid", "not_paid"] as const) {
      expect(openFlags(db, proposalId, answer)).toEqual([]);
      expect(clearOwnBankCheck(db, { proposal_id: proposalId, flags: [line.entry_key], answer, reason: "I called the bank", by: "u_owner" }, LATER).ok).toBe(false);
    }
    expect(ownBankState(db, proposalId)?.reopens).toBeUndefined();
    expect(db.prepare("SELECT COUNT(*) AS n FROM bank_statement_clears").get()).toEqual({ n: 0 });
    const next = proposeBankFilePayment(db, { invoiceNo: "BTX-2026-12", payeeCheck: { result: "match", checked_at: "2026-12-02T11:30:00Z", provider_ref: "vop-test-0002" } }, LATER);
    if (next.kind !== "proposed") throw new Error(next.reason);
    approveSigned(db, next.proposal.proposal_id, LATER);
    await expect(executeBankFile(db, next.proposal.proposal_id, LATER)).rejects.toThrow(/nothing more is paid for it/);
    expect(db.prepare("SELECT COUNT(*) AS n FROM bank_files").get()).toEqual({ n: 1 });
  });

  it("the bank first denied it, then it says it paid after all: the last word stands, and nothing is sent or handed out for the bill", async () => {
    const { db, proposalId, e2e } = await setup();
    // Not the signed amount, and not a part of it either: a part the bank booked is money gone (the next test).
    expect(importBankStatement(db, fill(DEBIT, { E2E: e2e, AMOUNT: "1850.01" }), CLI, LATER).ok).toBe(true);
    const flags = openFlags(db, proposalId, "not_paid").map((l) => l.key), said = (answer: "paid" | "not_paid") => clearOwnBankCheck(db, { proposal_id: proposalId, flags, answer, reason: "I called the bank", by: "u_owner" }, LATER);
    expect(flags).toHaveLength(1);
    expect(said("not_paid").ok).toBe(true);
    revoke(db);
    expect(nothingOfIt(db, proposalId)).toMatchObject({ ok: true, state: { state: expect.any(String) as string } });
    // The honest case first: "did not pay" stands, so the bill is planned, signed and filed anew.
    expect(invoiceRefusal(db, proposalId)).toBeNull();
    const plan = () => proposeBankFilePayment(db, { invoiceNo: "BTX-2026-12", payeeCheck: { result: "match", checked_at: "2026-12-02T11:30:00Z", provider_ref: "vop-test-0002" } }, LATER);
    const out = plan();
    if (out.kind !== "proposed") throw new Error(out.reason);
    const id = out.proposal.proposal_id;
    approveSigned(db, id, LATER);
    expect(said("paid").ok).toBe(true);
    expect(invoiceRefusal(db, id)).toMatch(new RegExp(`shows an earlier file of this bill \\(${proposalId}\\)`));
    await expect(executeBankFile(db, id, LATER)).rejects.toThrow(/earlier file of this bill/);
    expect(db.prepare("SELECT COUNT(*) AS n FROM bank_files").get()).toEqual({ n: 1 });
  });

  it("a part the bank booked is gone whatever a person says of the line: the bill is not given back, so the whole is not paid on top (P13-034)", async () => {
    const { db, proposalId, e2e } = await setup();
    expect(importBankStatement(db, fill(DEBIT, { E2E: e2e, AMOUNT: "1.00" }), CLI, LATER).ok).toBe(true);
    const flags = openFlags(db, proposalId, "not_paid").map((l) => l.key);
    expect(clearOwnBankCheck(db, { proposal_id: proposalId, flags, answer: "not_paid", reason: "I called the bank", by: "u_owner" }, LATER).ok).toBe(true);
    revoke(db);
    expect(nothingOfIt(db, proposalId).ok).toBe(false);
    // Neither the file again nor a new one for the bill.
    expect(fileReadRefusal(db, proposalId, LATER)).toMatch(/booked part of this payment|revoked|not active|stopped/);
    expect(planRequestId(db, { invoice_no: "BTX-2026-12", vendor: "Bergtex Textil GmbH" }).ok).toBe(false);
    expect(db.prepare("SELECT COUNT(*) AS n FROM bank_files").get()).toEqual({ n: 1 });
  });

  it("a file the bank's statement shows is never given back", async () => {
    const { db, proposalId, e2e } = await setup();
    revoke(db);
    expect(importBankStatement(db, fill(DEBIT, { E2E: e2e }), CLI, LATER).ok).toBe(true);
    expect(nothingOfIt(db, proposalId).ok).toBe(false);
  });

  it("the runner's command hands nothing out", async () => {
    const dir = mkdtempSync(join(tmpdir(), "bank-file-")), path = join(dir, "ledger.db");
    try {
      const db = openDb(path), phone = await bankFileCompany(db, NOW), { proposalId } = await filedBankPayout(db, phone, NOW);
      const run = () => spawnSync(process.execPath, ["--import", "tsx", "src/cli/bankFile.ts", proposalId], { env: { ...process.env, KIT11_DB: path }, encoding: "utf8" });
      const first = run(), again = run();
      expect(first.stdout).toContain("<EndToEndId>");
      expect(again.stdout).toBe(first.stdout);
      revoke(db);
      db.close();
      const after = run();
      expect(after.status).toBe(1);
      expect(after.stdout).toBe("");
      expect(after.stderr).toMatch(/refused: .*not handed out again/);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  }, 120_000);

  it("the same key and account give the same bytes a second time, also after another key was revoked", async () => {
    const { db, proposalId } = await setup();
    const one = await executeBankFile(db, proposalId, LATER);
    testPasskey(db, "olga", NOW);
    db.prepare("UPDATE passkeys SET status = 'REVOKED' WHERE label = 'olga'").run();
    expect(fileReadRefusal(db, proposalId, LATER)).toBeNull();
    expect(await executeBankFile(db, proposalId, LATER)).toMatchObject({ xml: one.xml, xml_sha256: one.xml_sha256 });
  });
});

const bill = readFileSync(new URL("../fixtures/bergtex-invoice-BTX-2026-11.txt", import.meta.url), "utf8");
async function approved() {
  const db = permitTypedApprovals(openDb(":memory:")), awx = new FakeAirwallex();
  await seedTreasury(db, awx, awx);
  setSetting(db, "human", "eur_obligations", "0.00");
  setSetting(db, "treasury", "eur_floor", "1000.00");
  const out = await proposeInvoicePayment(db, awx, parseInvoiceFallback(bill), bill);
  if (out.kind !== "proposed") throw new Error(out.reason);
  decide(db, { proposalId: out.proposal.proposal_id, decision: "APPROVED", typedPrefix: out.proposal.terms_sha256.slice(0, 8), approver: "test", method: "cli" });
  return { db, awx, id: out.proposal.proposal_id, terms: out.terms as InvoicePaymentTerms };
}
type World = Awaited<ReturnType<typeof approved>>;
const canaryNow = (w: World) => { w.db.prepare("UPDATE beneficiaries SET iban_sha256 = ? WHERE beneficiary_id = ?").run(ibanSha(CANARY_ACCOUNTS.find((c) => c.id === "canary-de-1")!.value), w.terms.beneficiary_id); };
/** An earlier file of this bill, thrown away as never uploaded, that the bank's statement names now (src/payouts/thrownAway.ts). */
const firstNamedNow = (w: World) => {
  w.db.prepare("INSERT INTO transfers (request_id, invoice_no, amount, currency, method, fee_estimate, status, failure_type, approval_sha256, updated_at) VALUES ('first-file', ?, ?, ?, 'BANK_FILE', '0.00', 'CANCELLED', 'file_thrown_away', 'x', ?)").run(w.terms.invoice_no, w.terms.amount, w.terms.currency, new Date().toISOString());
  audit(w.db, "human", "bank_statement.after_thrown_away", "line-1", { request_id: "first-file", invoice_no: w.terms.invoice_no }, new Date());
};
const listedNow = () => { useSanctionsList(listNaming("Bergtex Textil", new Date())); };
const reasons = (db: DB, event: string) => (db.prepare("SELECT payload_json FROM audit_log WHERE event = ? ORDER BY seq").all(event) as { payload_json: string }[]).map((r) => JSON.parse(r.payload_json) as { before?: string; reason: string });
const rowStatus = (w: World) => (w.db.prepare("SELECT status FROM transfers WHERE request_id = ?").get(w.terms.transfer_request_id) as { status: string }).status;

describe("the replacement of a failed payout is not sent after a late warning", () => {
  const LATE: [string, RegExp, (w: World) => void][] = [["the payee is on the sanctions list now", /^sanctions_hit/, listedNow], ["the payee's account turned out to be a canary", /^canary_tripped/, canaryNow],
    ["the bank named an earlier file of this bill", /^the bank held a payment of this bill under first-file/, firstNamedNow]];
  const failed = async () => {
    const w = await approved(), r = await executeInvoicePayment(w.db, w.awx, w.awx, w.id);
    await w.awx.transitionTransfer(r.transfer.id, "FAILED", "INVALID_BENEFICIARY_ACCOUNT");
    return w;
  };
  const inAnHour = () => new Date(Date.now() + 3_600_000);

  it("with no warning it is sent, once", async () => {
    const w = await failed();
    expect(await replaceFailedPayout(w.db, w.awx, null, w.id, inAnHour)).toMatchObject({ outcome: "replaced" });
    expect(w.awx.transfers).toHaveLength(2);
  });

  it.each(LATE)("refused before anything is written: %s", async (_name, says, warn) => {
    const w = await failed();
    warn(w);
    const rows = (w.db.prepare("SELECT COUNT(*) AS n FROM transfers").get() as { n: number }).n;
    expect(await replaceFailedPayout(w.db, w.awx, null, w.id, inAnHour)).toMatchObject({ outcome: "stopped", reason: expect.stringMatching(says) as string });
    expect(w.awx.transfers).toHaveLength(1);
    expect((w.db.prepare("SELECT COUNT(*) AS n FROM transfers").get() as { n: number }).n).toBe(rows);
  });

  it.each(LATE)("refused right before the create, while the balance is read: %s", async (_name, says, warn) => {
    const w = await failed(), read = w.awx.balances.bind(w.awx);
    let warned = false;
    w.awx.balances = async () => { const b = await read(); if (!warned) { warned = true; warn(w); } return b; };
    expect(await replaceFailedPayout(w.db, w.awx, null, w.id, inAnHour)).toMatchObject({ outcome: "stopped", code: "held", reason: expect.stringMatching(says) as string });
    expect(w.awx.transfers).toHaveLength(1);
  });
});

it("a first payout is not sent when the bank names an earlier file of this bill after its row was written, right before the create", async () => {
  const w = await approved();
  let named = false;
  // The clock is read once more right before that last ask: the statement is taken in at that moment.
  const clock = () => { if (!named && w.db.prepare("SELECT 1 FROM transfers").get()) { named = true; firstNamedNow(w); } return new Date(); };
  await expect(executeInvoicePayment(w.db, w.awx, w.awx, w.id, clock)).rejects.toThrow(/the bank held a payment of this bill/);
  expect(named).toBe(true);
  expect(w.awx.transfers).toHaveLength(0);
  expect(rowStatus(w)).toBe("CANCELLED");
});

describe("a payout is not sent again after a late warning", () => {
  const LATE: [string, RegExp, (w: World) => void][] = [
    ["the payee is on the sanctions list now", /^sanctions_hit/, listedNow],
    ["a canary in the payee's account", /^canary_tripped/, canaryNow],
    ["the CFO blocked the payee", /blocked/, (w) => { setSetting(w.db, "human", `counterparty:${w.terms.beneficiary_name}`, "blocked"); }],
    ["the bank named an earlier file of this bill", /^the bank held a payment of this bill under first-file/, firstNamedNow],
  ];
  it.each(LATE)("the answer was lost and nothing is at the bank; refused, and the row stays open: %s", async (_name, says, warn) => {
    const w = await approved();
    let creates = 0;
    w.awx.createTransfer = async () => { creates++; warn(w); throw new AirwallexAmbiguous("/transfers/create", new Error("socket hang up")); };
    await expect(executeInvoicePayment(w.db, w.awx, w.awx, w.id, () => new Date(), { delaysMs: [], sleep: async () => {} })).rejects.toThrow();
    expect(creates).toBe(1);
    expect(w.awx.transfers).toHaveLength(0);
    expect(rowStatus(w)).toBe("SUBMITTING");
    expect(reasons(w.db, "transfer.held_before_create")).toEqual([expect.objectContaining({ before: "resend", reason: expect.stringMatching(says) as string })]);
  });

  it("the payee is listed during the wait after a fee refusal: no further attempt", async () => {
    const w = await approved(), create = w.awx.createTransfer.bind(w.awx);
    let creates = 0;
    w.awx.createTransfer = async (t) => { if (++creates === 1) throw new AirwallexError(400, "fee_unknown", { code: "fee_unknown" }, "/transfers/create"); return create(t); };
    await expect(executeInvoicePayment(w.db, w.awx, w.awx, w.id, () => new Date(), { delaysMs: [1], sleep: async () => { listedNow(); } })).rejects.toThrow(/fee_unknown/);
    expect(creates).toBe(1);
    expect(w.awx.transfers).toHaveLength(0);
    expect(reasons(w.db, "transfer.retry_stopped")).toEqual([expect.objectContaining({ reason: expect.stringMatching(/^sanctions_hit/) as string })]);
  });
});
