// "Who decided this" (24 Dec 2026, src/decision/record.ts): one plain record per payment, from the audit rows only. The
// refusals first: a word changed in it, a signer added, the limit's row swapped or left out fails the offline check, and a
// fact the rows do not hold is "not recorded", never filled in. Then what it says of a payment a person signed and of one
// code paid within the limit. Test ledgers, no network.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ingestEmail, type InboxDeps } from "../src/ap/inbox.js";
import { payApInvoice, syncPayments } from "../src/ap/pay.js";
import type { Asker } from "../src/ap/read.js";
import { apInvoices } from "../src/ap/store.js";
import { bankAdvice, bankDraft } from "../cloud/src/bankRecall.js";
import { wrongPayment } from "../cloud/src/wrongCases.js";
import { writeCheckpoint } from "../src/audit/checkpointer.js";
import { seedTreasury } from "../src/agents/euroBill.js";
import { openDb, type DB } from "../src/db/open.js";
import { decisionFile, decisionOf, type DecisionFile } from "../src/decision/record.js";
import { MAX_ROWS, paymentDossier } from "../src/dossier/dossier.js";
import { verifyDossier } from "../src/dossier/verify.js";
import { placeCloneHold, releaseCloneHolds } from "../src/policy/cloneHold.js";
import { executeInvoicePayment } from "../src/executors/invoicePayment.js";
import { runningRelease } from "../src/claude/release.js";
import { TRUSTED_AUTHSERV } from "../src/lib/mailAuth.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { EN } from "./fakes/apInvoices.js";
import { FakeAirwallex } from "./fakes/airwallex.js";
import { emlWith, pdfOf } from "./fakes/pdf.js";
import { ORIGIN, RP, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";
import { useCheckpointKey, type CheckpointFixture } from "./support/checkpointKey.js";
import { approveSigned, testPasskey } from "./support/signedApproval.js";

const now = new Date();
const parserOnly: Asker = { ask: async (_a, fallback) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as Asker;
const pass = `ARC-Authentication-Results: i=1; ${TRUSTED_AUTHSERV}; dkim=pass header.d=bergtex.example; spf=pass smtp.mailfrom=billing@bergtex.example; dmarc=pass header.from=bergtex.example\r\n`;
const copy = <T>(d: T): T => JSON.parse(JSON.stringify(d)) as T;
// The newest rows wait at most minutes for the next signed checkpoint: that check is the dossier's own (test/payment-dossier.test.ts).
const failed = (d: unknown) => verifyDossier(d).checks.filter((c) => !c.ok && c.check !== "checkpoint").map((c) => c.check);

let fx: CheckpointFixture, db: DB, signedId = "", signed: DecisionFile;
let c: TestCloud, A: TestTenant, B: TestTenant, alone: DecisionFile, aloneId = "";
beforeAll(async () => {
  fx = useCheckpointKey();
  db = openDb(":memory:");
  const awx = new FakeAirwallex();
  await seedTreasury(db, awx, awx);
  const deps: InboxDeps = { dir: fx.dir, reader: parserOnly, now: () => now };
  await ingestEmail(db, deps, Buffer.concat([Buffer.from(pass), emlWith(await pdfOf(EN), "BTX-2026-21.pdf")]), {}, "email");
  const out = await payApInvoice(db, awx, apInvoices(db)[0]!.id, now);
  if (out.kind !== "proposed") throw new Error("not proposed");
  signedId = out.proposal.proposal_id;
  testPasskey(db, "max", now);
  approveSigned(db, signedId, now, "max");
  await executeInvoicePayment(db, awx, awx, signedId);
  await syncPayments(db, { now: () => now });
  writeCheckpoint(db);
  signed = copy(decisionFile(db, signedId)!);

  c = testCloud({ engine: true, secureDefaults: true }); c.env.retryDelayMs = 0; c.env.outbound = async () => new Response("{}", { status: 200 });
  vi.useFakeTimers({ toFake: ["Date"], now: c.clock.now });
  A = await c.tenant("who-a", { sandbox: true }); B = await c.tenant("who-b", { sandbox: true });
  const phone = new FakeAuthenticator("platform"), s = await c.req("POST", "/v1/engine/passkey/start", { key: A.session });
  await c.req("POST", "/v1/engine/passkey/finish", { key: A.session, body: { code: s.json.code, credential: phone.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP }) } });
  await c.req("POST", "/v1/sandbox/practice-limit", { key: A.session, body: {} });
  await c.req("POST", "/v1/sandbox/generate", { key: A.session, body: { pack: "mixed", n: 10, seed: "tijd" } });
  const bill = ((await c.req("GET", "/v1/engine/invoices", { key: A.session })).json.items as { id: string; status: string; total: string }[]).find((i) => i.status === "ready" && Number(i.total) < 500)!;
  aloneId = bill.id;
  await c.req("POST", `/v1/engine/invoices/${aloneId}/pay`, { key: A.session, body: {} });
  await c.req("POST", "/v1/engine/sync", { key: A.session });
  alone = (await c.req("GET", `/v1/engine/proposals/${aloneId}/decision`, { key: A.session })).json.file as DecisionFile;
}, 120_000);
afterAll(() => { vi.useRealTimers(); c.close(); fx.restore(); });

describe("the refusals", () => {
  it("a changed word, an added signer, a changed amount or date in the record fails the offline check", () => {
    expect(failed(alone)).toEqual([]);
    for (const spoil of [
      (d: DecisionFile) => { d.decision.decided.who = "Nora Veld (cfo)"; d.decision.decided.by = "person"; },
      (d: DecisionFile) => { d.decision.limit.amount = "5000.00"; },
      (d: DecisionFile) => { d.decision.limit.set_by = "Somebody Else"; },
      (d: DecisionFile) => { d.decision.bank = []; },
      (d: DecisionFile) => { d.decision.not_recorded = []; d.decision.checked[0]!.release = "abcdef1"; },
      (d: DecisionFile) => { d.decision.payment.amount = "1.00"; },
    ]) { const d = copy(alone); spoil(d); expect(failed(d)).toEqual(["who decided"]); }
  });

  it("a limit row that was edited, swapped for another one or left out fails too", () => {
    const edited = copy(alone); edited.limit_rows.find((r) => r.event === "practice.limit_on")!.payload.amount = "50.00";
    expect(failed(edited)).toEqual(["who decided"]);
    const gone = copy(alone); gone.limit_rows = [];
    expect(failed(gone)).toEqual(["who decided"]);
    const half = copy(alone) as Partial<DecisionFile>; delete half.limit_rows;
    expect(failed(half)).toEqual(["who decided"]);
    const shape = copy(alone) as unknown as Record<string, unknown>; shape.decision = "all fine";
    expect(failed(shape)).toEqual(["who decided"]);
  });

  it("without the limit's own row it says not recorded: nobody is named and no amount is guessed", () => {
    const d = decisionOf(alone, []);
    expect(d.limit).toEqual({ state: "not_recorded", amount: null, currency: null, how: null, set_by: null, set_at: null, change: null, rows: [] });
    expect(d.not_recorded).toContain("limit");
    // Nor does a row of another amount than the one the payment was held to explain it.
    const other = alone.limit_rows.map((r) => ({ ...r, payload: { ...r.payload, amount: "900.00" } }));
    expect(decisionOf(alone, other).limit.state).toBe("not_recorded");
  });

  it("an empty log answers nothing, and says so for every question", () => {
    const d = decisionOf({ terms: alone.terms, audit: { ...alone.audit, rows: [] } }, []);
    expect(d).toMatchObject({ read: [], proposed: null, checked: [], bank: [], decided: { by: "open", who: null }, limit: { state: "none" } });
    expect(d.not_recorded).toEqual(["reader", "proposer", "checks"]);
  });

  it("a limit nobody signed is not named as somebody's decision", () => {
    const row = { ...alone.limit_rows[0]!, seq: 1, event: "policy.changed", subject: "ap.alone_eur", payload: { to: "500.00", proposal_id: "P-9999" } };
    expect(decisionOf(alone, [row]).limit.state).toBe("not_recorded");
  });

  it("another company's payment is not found; without a sign-in nothing is said", async () => {
    expect((await c.req("GET", `/v1/engine/proposals/${aloneId}/decision`, { key: B.session })).status).toBe(404);
    expect((await c.req("GET", `/v1/engine/proposals/${aloneId}/decision`, {})).status).toBe(401);
  });
});

describe("what people did, and what the bank said", () => {
  const top = () => Math.max(...signed.audit.rows.map((r) => r.seq));
  const plus = (d: DecisionFile, ...more: { event: string; subject: string; payload: Record<string, unknown> }[]) => decisionOf({ terms: d.terms, audit: { ...d.audit, rows: [...d.audit.rows, ...more.map((m, i) => ({ seq: top() + 100 + i, ts: "2026-12-28T10:00:00.000Z", actor: "human", prev_hash: "", row_hash: "", ...m }))] } }, d.limit_rows);

  it("a corrected invoice and a cleared hold name the person; one without a name is not recorded", () => {
    const d = plus(signed, { event: "ap.corrected", subject: "AP-0001", payload: { by: "Nora Veld", fields: [{ field: "total", from: "100.00", to: "1000.00" }] } }, { event: "ap.hold_cleared", subject: "AP-0001", payload: { by: "Nora Veld", note: "Called them" } });
    expect(d.people).toMatchObject([{ what: "ap.corrected", by: "Nora Veld", fields: [{ field: "total", from: "100.00", to: "1000.00" }] }, { what: "ap.hold_cleared", by: "Nora Veld", note: "Called them" }]);
    expect(d.not_recorded).not.toContain("person");
    expect(plus(signed, { event: "ap.withdrawn", subject: "AP-0001", payload: { why: "x" } }).not_recorded).toContain("person");
  });

  it("holds and refusals under every name the ledger gives them are said", () => {
    for (const event of ["ap.clone_held", "ap.direct_debit_held", "hub.gate_refused", "transfer.refused", "transfer.held_before_create", "execution.blocked"])
      expect(plus(signed, { event, subject: signedId, payload: { reason: "why" } }).checked.at(-1), event).toMatchObject({ name: event, result: "held", reason: "why" });
  });

  it("a hold whose end is not in the file is not recorded as ended by nobody; a failure is not called a hold", () => {
    const held = { event: "ap.clone_held", subject: "CH-0001", payload: { proposal_id: signedId } };
    expect(plus(signed, held).not_recorded).toContain("hold_end");
    const d = plus(signed, held, { event: "ap.clone_hold_released", subject: "CH-0001", payload: { by: "u_1", how: "two suppliers", proposal_id: signedId } });
    expect(d.not_recorded).not.toContain("hold_end");
    expect(d.people).toMatchObject([{ what: "ap.clone_hold_released", by: "u_1", note: "two suppliers" }]);
    expect(plus(signed, { event: "transfer.left_open", subject: signedId, payload: {} }).checked.at(-1)).toMatchObject({ result: "failed" });
  });

  it("the end of a copy's hold names the held payment, also when it is ended from the other invoice", () => {
    const l = openDb(":memory:");
    placeCloneHold(l, { invoiceId: "AP-0002", otherInvoiceId: "AP-0001", proposalId: "P-0002" }, now);
    releaseCloneHolds(l, { invoiceId: "AP-0001", otherInvoiceId: "AP-0002", by: "u_1", how: "two suppliers" }, now);
    const row = l.prepare("SELECT payload_json AS p FROM audit_log WHERE event = 'ap.clone_hold_released'").get() as { p: string };
    expect(JSON.parse(row.p)).toMatchObject({ proposal_id: "P-0002", invoice_id: "AP-0002", other_invoice_id: "AP-0001", by: "u_1" });
  });

  it("a payment found at the rail after a lost answer has an answer; a file made for the bank is none", () => {
    const none = { ...signed, audit: { ...signed.audit, rows: signed.audit.rows.filter((r) => !r.event.startsWith("transfer.")) } };
    expect(plus(none).not_recorded).toContain("bank");
    expect(plus(none, { event: "bank_file.filed", subject: "r-1", payload: { proposal_id: signedId } }).not_recorded).toContain("bank");
    expect(plus(none, { event: "transfer.adopted", subject: "tr-1", payload: { status: "SENT" } })).toMatchObject({ bank: [{ from: "rail", status: "SENT" }], not_recorded: [] });
    expect(plus(none, { event: "bank_statement.booked", subject: "r-1", payload: { proposal_id: signedId } })).toMatchObject({ bank: [{ from: "own_bank", status: "booked" }], not_recorded: [] });
  });

  it("the day a payment went out is never a later one: found again, or with no row, the day it was decided counts", () => {
    const at = (f: DecisionFile, ...more: Parameters<typeof plus>[1][]) => { const rows = [...f.audit.rows, ...more.map((m, i) => ({ seq: top() + 100 + i, ts: "2026-12-28T10:00:00.000Z", actor: "x", prev_hash: "", row_hash: "", ...m }))], audit = { ...f.audit, rows }; return wrongPayment({ ...f, audit, decision: decisionOf({ terms: f.terms, audit }, f.limit_rows) }); };
    const bare = { ...signed, audit: { ...signed.audit, rows: signed.audit.rows.filter((r) => !r.event.startsWith("transfer.")) } }, tr = signed.rail.transfers.at(-1)!, day = signed.decision.decided.at!.slice(0, 10);
    expect(at(bare, { event: "transfer.adopted", subject: tr.transfer_id!, payload: { status: "SENT" } })).toMatchObject({ sent_on: null, count_from: day });
    expect(at(bare, { event: "transfer.status", subject: tr.transfer_id!, payload: { status: "PAID" } })).toMatchObject({ sent_on: null, count_from: day });
    expect(at(bare)).toMatchObject({ sent_on: null, count_from: day });
    // The mail never names the day it was decided as the day it went out.
    const adopted = at(bare, { event: "transfer.adopted", subject: tr.transfer_id!, payload: { status: "SENT" } });
    expect(bankDraft("twice", adopted, bankAdvice("twice", adopted), "en", { name: "e.json", sha256: "aa" }).body).toContain("Given to the bank on: not recorded");
    const undecided = { ...bare, audit: { ...bare.audit, rows: bare.audit.rows.filter((r) => r.event !== "proposal.approved") } }, p = at(undecided);
    expect(p.count_from).toBeNull();
    expect(bankAdvice("twice", { ...p, status: "PAID", method: "LOCAL" })).toMatchObject({ route: "recall", until: null });
  });

  it("a history longer than a file holds says that the newest records may be missing", () => {
    const rows = Array.from({ length: MAX_ROWS }, (_, i) => ({ ...signed.audit.rows[0]!, seq: i + 1, event: "x.y" }));
    expect(decisionOf({ terms: signed.terms, audit: { ...signed.audit, rows } }, []).not_recorded).toContain("later_rows");
  });
});

describe("what it says", () => {
  it("a payment a person signed: who read it, the checks, the signer, and the bank's answers in order", () => {
    const d = signed.decision;
    expect(d.payment).toMatchObject({ proposal_id: signedId, payee: "Bergtex Textil GmbH", amount: "1850.00", currency: "EUR" });
    expect(d.read[0]).toMatchObject({ by: "code", reader: "parser", total: "1850.00" });
    expect(d.checked[0]).toMatchObject({ who: "code", name: "invoice_checks", result: "ready", release: runningRelease() });
    expect(d.decided).toMatchObject({ by: "person", method: "passkey" });
    expect(d.decided.who).toMatch(/max/);
    expect(d.bank.map((b) => b.status)).toContain("PAID");
    expect(verifyDossier(signed).checks.filter((x) => !x.ok)).toEqual([]);
    for (const r of [d.read[0]!.row, ...d.decided.rows, ...d.bank.map((b) => b.row)]) expect(signed.audit.rows.some((x) => x.seq === r), String(r)).toBe(true);
  });

  it("a payment code paid within the limit: nobody signed, and the limit names who switched it on and when", () => {
    const d = alone.decision;
    expect(d.decided).toMatchObject({ by: "code", who: null, method: "policy" });
    expect(d.limit).toMatchObject({ state: "set", amount: "500.00", currency: "EUR", how: "practice" });
    expect(d.limit.set_by, JSON.stringify(alone.limit_rows)).toMatch(/owner/i);
    expect(d.limit.set_at).toBe(alone.limit_rows.find((r) => r.event === "practice.limit_on")!.ts);
    expect(d.bank.map((b) => b.status)).toEqual(["PROCESSING", "SENT", "PAID"]);
  });

  it("the file is still the dossier an older reader knows, and carries no full account number", () => {
    const plain = paymentDossier(db, signedId)!;
    expect(signed.terms).toEqual(copy(plain.terms));
    expect(verifyDossier(copy(plain)).checks.map((x) => x.check)).not.toContain("who decided");
    expect(JSON.stringify(signed.decision)).not.toMatch(/[A-Z]{2}\d{2}[A-Z0-9]{11,}/);
  });
});
