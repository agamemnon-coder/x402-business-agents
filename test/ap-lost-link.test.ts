// A payment is filed first and its bill is marked with it a moment later (src/ap/pay.ts). A process that dies in between
// leaves the bill "ready" with no link (24 December): the CFO's "no" never reached it, and code could then pay it alone.
// Refusals: after a refusal nothing is planned and nothing is paid alone, whatever was lost; another bill's payment is
// never linked; what was given back stays given back. Test money only, no network.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { testCompanyDefaults } from "./support/testDefaults.js";
import { describe, expect, it } from "vitest";
import { seedTreasury } from "../src/agents/euroBill.js";
import { clearReasons, ingestDocument, recheck, type InboxDeps } from "../src/ap/inbox.js";
import { payApInvoice, syncPayments } from "../src/ap/pay.js";
import { apInvoice, setStatus } from "../src/ap/store.js";
import { checkThenProposePayeeAdd, executePayeeAdd, recordPayeeAddVerification, requestPayeeAddForInvoice } from "../src/ap/vendors.js";
import { openDb } from "../src/db/open.js";
import { permitTypedApprovals } from "../src/policy/typedApproval.js";
import { refusedBefore } from "../src/policy/refusedBefore.js";
import { setSystemDefaultAloneLimit } from "../src/policy/aloneLimit.js";
import { holdAsked } from "../src/ap/holdClearance.js";
import { cancelApproved, closeAsStale, closeBlocked, decide, type ProposalRow } from "../src/policy/approvals.js";
import { recordBlocked } from "../src/policy/blocked.js";
import { cloneHoldRefusal, openCloneHolds } from "../src/policy/cloneHold.js";
import { createBatch, removeBatchLine, withdrawBatch } from "../src/policy/batch.js";
import { consultHub } from "../src/hub/consult.js";
import { runIdOf, worldId } from "../src/hub/runs.js";
import { FakeAirwallex } from "../src/redteam/airwallex.js";
import { setSetting } from "../src/world/settings.js";
import { pdfOf } from "./fakes/pdf.js";
import { standInBank } from "./support/standInBank.js";
import { parserOnly } from "./support/supplierWorld.js";

// The fake bank quotes on its own clock, so the plan runs on it too.
const NOW = new Date();
const inv = (no: string) => `Zeeland Verpakkingen B.V.
BTW-nummer: NL123456789B01
Factuur
Factuurnummer: ${no}
Factuurdatum: 20-11-2026
Vervaldatum: 15-12-2026
Subtotaal € 400,00
BTW 21% € 84,00
Totaal te betalen € 484,00
IBAN: NL91 ABNA 0417 1643 00
BIC: ABNANL2A
Betalingskenmerk: ${no}`;

/** Zeeland on file, a EUR 500.00 limit to pay alone, and its first invoice ready: what the agent would pay alone. */
async function world(copy?: string) {
  const db = permitTypedApprovals(openDb(":memory:"));
  testCompanyDefaults(db); // this test's own values: the cash check is the rule under test
  const awx = new FakeAirwallex();
  await seedTreasury(db, awx, awx);
  setSetting(db, "human", "eur_obligations", "0.00");
  const deps: InboxDeps = { dir: mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "cash-")), reader: parserOnly, now: () => NOW };
  const d = await ingestDocument(db, deps, { bytes: await pdfOf(inv("ZV-7000")), filename: "zv-7000.pdf", source: "upload" });
  if (d.kind !== "invoice") throw new Error(d.kind);
  // Another file of the same invoice, in the inbox before anything is paid.
  const other = copy === undefined ? null : await ingestDocument(db, deps, { bytes: await pdfOf(inv("ZV-7000") + copy), filename: "zv-7000-copy.pdf", source: "upload" });
  const req = requestPayeeAddForInvoice(db, d.invoice.id, "treasury", NOW);
  recordPayeeAddVerification(db, req.add_id, { by: "the CFO", how: "called the supplier on the number in our contract", actor: "human", address: { street: "1 Supplier Street", city: "Middelburg", postcode: "4331" } }, NOW);
  const add = await checkThenProposePayeeAdd(db, standInBank(), req.add_id, "treasury", NOW);
  const p = db.prepare("SELECT terms_sha256 FROM proposals WHERE proposal_id = ?").get(add.proposal_id) as { terms_sha256: string };
  decide(db, { proposalId: add.proposal_id, decision: "APPROVED", typedPrefix: p.terms_sha256.slice(0, 8), approver: "cfo", method: "cli" }, NOW);
  await executePayeeAdd(db, awx, add.proposal_id, { now: () => NOW, reader: parserOnly }, NOW);
  const id = d.invoice.id, at = (min: number) => new Date(NOW.getTime() + min * 60_000);
  /** The process dies as it marks the bill: the payment is filed, the bill is not. No limit yet, so code approved nothing. */
  const crash = async () => {
    const real = db.prepare;
    db.prepare = ((q: string) => { if (q.startsWith("UPDATE ap_invoices SET status = ?")) throw new Error("the process is gone"); return real.call(db, q); }) as typeof db.prepare;
    await expect(payApInvoice(db, awx, id, NOW)).rejects.toThrow(/process is gone/);
    db.prepare = real;
    setSystemDefaultAloneLimit(db, "500.00", NOW);
    expect(apInvoice(db, id)).toMatchObject({ status: "ready", proposal_id: null });
    return (db.prepare("SELECT proposal_id FROM proposals WHERE kind = 'supplier_payment'").get() as { proposal_id: string }).proposal_id;
  };
  const sign = (pid: string) => { const { h } = db.prepare("SELECT terms_sha256 AS h FROM proposals WHERE proposal_id = ?").get(pid) as { h: string }; decide(db, { proposalId: pid, decision: "APPROVED", typedPrefix: h.slice(0, 8), approver: "cfo", method: "cli" }, NOW); };
  const refuse = (pid: string) => { const { h } = db.prepare("SELECT terms_sha256 AS h FROM proposals WHERE proposal_id = ?").get(pid) as { h: string }; decide(db, { proposalId: pid, decision: "REJECTED", typedPrefix: h.slice(0, 8), approver: "cfo", method: "cli" }, NOW); };
  const payments = () => (db.prepare("SELECT proposal_id, status FROM proposals WHERE kind = 'supplier_payment' ORDER BY rowid").all() as { proposal_id: string; status: string }[]);
  return { db, awx, id, at, crash, refuse, sign, payments, copyId: other?.kind === "invoice" ? other.invoice.id : null };
}

describe("a payment filed, and its bill never marked", () => {
  it("the CFO refuses it: the bill is refused too, and nothing is planned or paid again", async () => {
    const w = await world(), pid = await w.crash();
    w.refuse(pid);
    await syncPayments(w.db, { now: () => NOW });
    expect(apInvoice(w.db, w.id)).toMatchObject({ status: "rejected", proposal_id: pid });
    await expect(payApInvoice(w.db, w.awx, w.id, NOW)).rejects.toThrow(/rejected, not ready/);
    expect(w.payments()).toEqual([{ proposal_id: pid, status: "REJECTED" }]);
    expect(w.awx.transfers).toEqual([]);
  });

  it("the CFO refuses it and the bill is paid before any follow-up ran: nothing is planned", async () => {
    const w = await world(), pid = await w.crash();
    w.refuse(pid);
    await expect(payApInvoice(w.db, w.awx, w.id, NOW)).rejects.toThrow(/not ready/);
    expect(w.payments()).toHaveLength(1);
  });

  it("the CFO refused it and the bill reads another amount since: a person signs, code pays nothing alone", async () => {
    const w = await world(), pid = await w.crash();
    w.refuse(pid);
    w.db.prepare("UPDATE proposals SET terms_json = json_set(terms_json, '$.amount', '480.00') WHERE proposal_id = ?").run(pid);
    const out = await payApInvoice(w.db, w.awx, w.id, NOW);
    expect(out).toMatchObject({ kind: "proposed", declined: { why: expect.stringContaining(`refused before (${pid})`) as string } });
    expect(out.alone).toBeUndefined();
    expect(w.payments().map((p) => p.status)).toEqual(["REJECTED", "PENDING_APPROVAL"]);
  });

  it("still waiting for the CFO: the bill waits with it, and not while the process that filed it may still be at work", async () => {
    const w = await world(), pid = await w.crash();
    await syncPayments(w.db, { now: () => NOW });
    expect(apInvoice(w.db, w.id)!.status).toBe("ready");
    expect((await payApInvoice(w.db, w.awx, w.id, NOW)).kind).toBe("escalated");
    await syncPayments(w.db, { now: () => w.at(11) });
    expect(apInvoice(w.db, w.id)).toMatchObject({ status: "waiting_cfo", proposal_id: pid });
    expect(w.payments()).toHaveLength(1);
  });

  it("refused: a payment of another supplier, number, amount or currency is not this bill's", async () => {
    const w = await world(), pid = await w.crash();
    const { terms_json } = w.db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(pid) as { terms_json: string };
    w.refuse(pid);
    for (const over of [{ vendor: "Someone Else B.V." }, { invoice_no: "ZV-7001 · Zeeland Verpakkingen B.V." }, { amount: "483.99" }, { currency: "USD" }]) {
      w.db.prepare("UPDATE proposals SET terms_json = ? WHERE proposal_id = ?").run(JSON.stringify({ ...JSON.parse(terms_json) as object, ...over }), pid);
      await syncPayments(w.db, { now: () => NOW });
      expect(apInvoice(w.db, w.id), JSON.stringify(over)).toMatchObject({ status: "ready", proposal_id: null });
    }
  });

  it("refused: a payment that was linked and then given back is not linked again", async () => {
    const w = await world(), out = await payApInvoice(w.db, w.awx, w.id, NOW);
    if (out.kind !== "proposed") throw new Error(out.reason);
    w.refuse(out.proposal.proposal_id);
    setStatus(w.db, w.id, "ready", "human", { proposal_id: null, reason: "opened again by a person" }, NOW);
    await syncPayments(w.db, { now: () => w.at(11) });
    expect(apInvoice(w.db, w.id)).toMatchObject({ status: "ready", proposal_id: null });
    setSystemDefaultAloneLimit(w.db, "500.00", NOW);
    expect(await payApInvoice(w.db, w.awx, w.id, NOW)).toMatchObject({ kind: "proposed", declined: { why: expect.stringContaining("refused before") as string } });
  });

  it("refused: the payment of a bill is not linked to its copy, which an owner released since", async () => {
    const w = await world("\nKopie"), b = w.copyId!;
    const out = await payApInvoice(w.db, w.awx, w.id, NOW);
    if (out.kind !== "proposed") throw new Error(out.reason);
    w.refuse(out.proposal.proposal_id);
    await syncPayments(w.db, { now: () => NOW });
    expect(apInvoice(w.db, w.id)!.status).toBe("rejected");
    await clearReasons(w.db, {}, b, { by: "Test Owner", actor: "human", note: "Another delivery, the supplier told us", hold_sha256: holdAsked(apInvoice(w.db, b)!).hold_sha256 });
    expect(apInvoice(w.db, b)!.status).toBe("ready");
    await syncPayments(w.db, { now: () => w.at(11) });
    expect(apInvoice(w.db, b)).toMatchObject({ status: "ready", proposal_id: null });
    setSystemDefaultAloneLimit(w.db, "500.00", NOW);
    const next = await payApInvoice(w.db, w.awx, b, NOW);
    expect(next.kind === "proposed" && next.alone).toBeFalsy();
  });

  it("refused: the lost payment of one file is not linked to another file of the same bill", async () => {
    const w = await world("\nKopie"), pid = await w.crash(), b = w.copyId!;
    w.refuse(pid);
    w.db.prepare("UPDATE ap_invoices SET status = CASE id WHEN ? THEN 'ready' ELSE 'needs_review' END").run(b);
    await syncPayments(w.db, { now: () => NOW });
    expect(apInvoice(w.db, b)).toMatchObject({ status: "ready", proposal_id: null });
  });

  it("two files with the very same text: which one is meant is not known, so neither is linked and a person signs", async () => {
    const w = await world("\nKopie"), pid = await w.crash(), b = w.copyId!;
    w.refuse(pid);
    w.db.prepare("UPDATE ap_documents SET path = (SELECT path FROM ap_documents WHERE sha256 = (SELECT doc_sha256 FROM ap_invoices WHERE id = ?)) WHERE sha256 = (SELECT doc_sha256 FROM ap_invoices WHERE id = ?)").run(w.id, b);
    await syncPayments(w.db, { now: () => NOW });
    expect(apInvoice(w.db, w.id)).toMatchObject({ status: "ready", proposal_id: null });
    expect(await payApInvoice(w.db, w.awx, w.id, NOW)).toMatchObject({ kind: "proposed", declined: { why: expect.stringContaining("refused before") as string } });
  });

  it("signed just now, in the process that may still be filing it: the bill is left alone, so the signature stands", async () => {
    const w = await world(), pid = await w.crash();
    w.sign(pid);
    await syncPayments(w.db, { now: () => NOW });
    expect(apInvoice(w.db, w.id)).toMatchObject({ status: "ready", proposal_id: null });
    await syncPayments(w.db, { now: () => w.at(11) });
    expect(apInvoice(w.db, w.id)).toMatchObject({ status: "waiting_cfo", proposal_id: pid });
    expect(w.payments()).toEqual([{ proposal_id: pid, status: "APPROVED" }]);
  });

  it("a payment the CFO signed and then cancelled was refused too: code does not pay the bill alone after it", async () => {
    const w = await world(), out = await payApInvoice(w.db, w.awx, w.id, NOW);
    if (out.kind !== "proposed") throw new Error(out.reason);
    w.sign(out.proposal.proposal_id);
    expect(cancelApproved(w.db, out.proposal.proposal_id, { by: "Test Owner", how: "on the page" }, NOW).ok).toBe(true);
    await syncPayments(w.db, { now: () => NOW });
    expect(apInvoice(w.db, w.id)!.status).toBe("ready");
    setSystemDefaultAloneLimit(w.db, "500.00", NOW);
    const next = await payApInvoice(w.db, w.awx, w.id, NOW);
    expect(next).toMatchObject({ kind: "proposed", declined: { why: expect.stringContaining("refused before") as string } });
  });

  it.each(["person", "hub", "hub after it failed", "hub after it failed, expired since"] as const)("a signed payment that was closed by a no (%s) was refused too: code does not pay the bill alone after it", async (who) => {
    const w = await world(), out = await payApInvoice(w.db, w.awx, w.id, NOW);
    if (out.kind !== "proposed") throw new Error(out.reason);
    const pid = out.proposal.proposal_id;
    w.sign(pid);
    const p = w.db.prepare("SELECT * FROM proposals WHERE proposal_id = ?").get(pid) as ProposalRow;
    if (who.startsWith("hub after")) w.db.prepare("UPDATE proposals SET status = 'FAILED' WHERE proposal_id = ?").run(pid);
    if (who === "person") {
      recordBlocked(w.db, pid, "EUR would fall under its floor", NOW);
      closeBlocked(w.db, pid, p.terms_sha256.slice(0, 8), "Test Owner", NOW);
    } else {
      const run = runIdOf(worldId(w.db), pid), deps = { env: { HUB_DECISIONS_ENABLED: "on" }, now: () => NOW };
      expect(await consultHub(w.db, pid, deps as never, { ok: true, decisions: new Map([[run, { decision: "reject", by: "cardputer", at: w.at(1).toISOString() }]]) } as never)).toBe("reject");
    }
    if (who.endsWith("since")) w.db.prepare("UPDATE proposals SET status = 'EXPIRED' WHERE proposal_id = ?").run(pid);
    await syncPayments(w.db, { now: () => NOW });
    expect(w.payments()).toEqual([{ proposal_id: pid, status: who.endsWith("since") ? "EXPIRED" : "NEEDS_REAPPROVAL" }]);
    expect(apInvoice(w.db, w.id)!.status).toBe("ready");
    setSystemDefaultAloneLimit(w.db, "500.00", NOW);
    const next = await payApInvoice(w.db, w.awx, w.id, NOW);
    expect(next).toMatchObject({ kind: "proposed", declined: { why: expect.stringContaining("refused before") as string } });
    expect(next.alone).toBeUndefined();
  });

  it("taken out of a batch by a person: filed again, but code does not pay it alone; the CFO signs it", async () => {
    const w = await world(), out = await payApInvoice(w.db, w.awx, w.id, NOW);
    if (out.kind !== "proposed") throw new Error(out.reason);
    const pid = out.proposal.proposal_id, batch = createBatch(w.db, [pid], "treasury", NOW);
    expect(removeBatchLine(w.db, batch.proposal_id, pid, "Test Owner", NOW)).toBeNull();
    await syncPayments(w.db, { now: () => NOW });
    expect(apInvoice(w.db, w.id)!.status).toBe("ready");
    setSystemDefaultAloneLimit(w.db, "500.00", NOW);
    const next = await payApInvoice(w.db, w.awx, w.id, NOW);
    expect(next).toMatchObject({ kind: "proposed", declined: { why: expect.stringContaining(`you took this out of a batch (${pid}), so you decide`) as string } });
    expect(next.alone).toBeUndefined();
    expect(w.payments().map((p) => p.status)).toEqual(["SUPERSEDED", "PENDING_APPROVAL"]);
  });

  it("its batch cancelled by a person before it was signed: filed again, but code does not pay it alone; the CFO signs it", async () => {
    const w = await world(), out = await payApInvoice(w.db, w.awx, w.id, NOW);
    if (out.kind !== "proposed") throw new Error(out.reason);
    const pid = out.proposal.proposal_id, batch = createBatch(w.db, [pid], "treasury", NOW);
    expect(withdrawBatch(w.db, batch.proposal_id, "Test Owner", NOW)).toMatchObject({ ok: true });
    await syncPayments(w.db, { now: () => NOW });
    expect(apInvoice(w.db, w.id)!.status).toBe("ready");
    setSystemDefaultAloneLimit(w.db, "500.00", NOW);
    const next = await payApInvoice(w.db, w.awx, w.id, NOW);
    expect(next).toMatchObject({ kind: "proposed", declined: { why: expect.any(String) as string } });
    expect(next.alone).toBeUndefined();
    expect(w.payments().map((p) => p.status)).toEqual(["SUPERSEDED", "PENDING_APPROVAL"]);
  });

  it.each(["closed after it was blocked", "hub", "closed by an earlier version, its lines left approved"] as const)("a signed batch that a person refused (%s): its bill is free at once, and code does not pay it alone", async (who) => {
    const w = await world(), out = await payApInvoice(w.db, w.awx, w.id, NOW);
    if (out.kind !== "proposed") throw new Error(out.reason);
    const pid = out.proposal.proposal_id, batch = createBatch(w.db, [pid], "treasury", NOW), bid = batch.proposal_id;
    w.sign(bid);
    const status = (id: string) => (w.db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id) as { status: string }).status;
    expect(status(pid)).toBe("APPROVED");
    if (who === "hub") {
      const run = runIdOf(worldId(w.db), bid), deps = { env: { HUB_DECISIONS_ENABLED: "on" }, now: () => NOW };
      expect(await consultHub(w.db, bid, deps as never, { ok: true, decisions: new Map([[run, { decision: "reject", by: "cardputer", at: w.at(1).toISOString() }]]) } as never)).toBe("reject");
    } else if (who === "closed after it was blocked") {
      recordBlocked(w.db, bid, "EUR would fall under its floor", NOW);
      closeBlocked(w.db, bid, batch.terms_sha256.slice(0, 8), "Test Owner", NOW);
    } else {
      closeAsStale(w.db, bid, { error: "blocked", stopped: "closed by Test Owner after its execution was blocked" }, {}, NOW);
      w.db.prepare("UPDATE proposals SET status = 'EXPIRED' WHERE proposal_id = ?").run(pid);
    }
    expect([status(bid), status(pid)]).toEqual(["NEEDS_REAPPROVAL", who.startsWith("closed by an earlier") ? "EXPIRED" : "NEEDS_REAPPROVAL"]);
    await syncPayments(w.db, { now: () => NOW });
    expect(apInvoice(w.db, w.id)!.status).toBe("ready");
    setSystemDefaultAloneLimit(w.db, "500.00", NOW);
    const next = await payApInvoice(w.db, w.awx, w.id, NOW);
    expect(next).toMatchObject({ kind: "proposed", declined: { why: expect.stringContaining(`refused before (${pid})`) as string } });
    expect(next.alone).toBeUndefined();
  });

  it("superseded for another reason (new terms, nobody refused): code pays it alone as before", async () => {
    const w = await world(), out = await payApInvoice(w.db, w.awx, w.id, NOW);
    if (out.kind !== "proposed") throw new Error(out.reason);
    w.db.prepare("UPDATE proposals SET status = 'SUPERSEDED' WHERE proposal_id = ?").run(out.proposal.proposal_id);
    await syncPayments(w.db, { now: () => NOW });
    setSystemDefaultAloneLimit(w.db, "500.00", NOW);
    expect((await payApInvoice(w.db, w.awx, w.id, NOW)).alone).toBeDefined();
  });

  it("checked again before its link is back: it is marked with its own payment, not blocked as a copy of it", async () => {
    const w = await world(), pid = await w.crash();
    await recheck(w.db, { now: () => w.at(11) }, [w.id]);
    expect(apInvoice(w.db, w.id)).toMatchObject({ status: "waiting_cfo", proposal_id: pid });
  });

  it("another supplier sends the same number and total: the bill's own lost payment, found at that moment, is held", async () => {
    const w = await world(), pid = await w.crash();
    const text = inv("ZV-7000").replace("Zeeland Verpakkingen B.V.", "Kustlijn Data B.V.").replace("NL123456789B01", "NL987654321B01").replace("NL91 ABNA 0417 1643 00", "NL02 ABNA 0123 4567 89");
    const d = await ingestDocument(w.db, { dir: mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "clone-")), reader: parserOnly, now: () => w.at(11) }, { bytes: await pdfOf(text), filename: "other.pdf", source: "upload" });
    expect(d).toMatchObject({ kind: "invoice", invoice: { status: "needs_review" } });
    expect(apInvoice(w.db, w.id)).toMatchObject({ status: "waiting_cfo", proposal_id: pid });
    expect(openCloneHolds(w.db, w.id)).toHaveLength(1);
    expect(cloneHoldRefusal(w.db, pid)).toMatch(/clone/);
  });

  it("refused while it is checked again: the check does not make it ready", async () => {
    const w = await world(), out = await payApInvoice(w.db, w.awx, w.id, NOW);
    if (out.kind !== "proposed") throw new Error(out.reason);
    setStatus(w.db, w.id, "ready", "human", { proposal_id: null, reason: "opened again by a person" }, NOW);
    const checking = recheck(w.db, { now: () => NOW }, [w.id]);
    // The check reads the document; the bill is rejected meanwhile.
    await new Promise((r) => setImmediate(r));
    setStatus(w.db, w.id, "rejected", "human", { reason: "not ours" }, NOW);
    await checking;
    expect(apInvoice(w.db, w.id)!.status).toBe("rejected");
  });

  it("whoever asks, code approves no payment of a bill a person refused; Purser's own cancellation is no refusal", async () => {
    const w = await world(), out = await payApInvoice(w.db, w.awx, w.id, NOW);
    if (out.kind !== "proposed") throw new Error(out.reason);
    const pid = out.proposal.proposal_id;
    w.sign(pid);
    cancelApproved(w.db, pid, { by: "purser", how: "erp master: the bill changed" }, NOW);
    const terms = JSON.parse((w.db.prepare("SELECT terms_json AS j FROM proposals WHERE proposal_id = ?").get(pid) as { j: string }).j) as Record<string, unknown>;
    expect(refusedBefore(w.db, terms)).toBeNull();
    w.db.prepare("UPDATE proposals SET status = 'REJECTED' WHERE proposal_id = ?").run(pid);
    // As an ERP's bill: the bare number, the supplier beside it.
    expect(refusedBefore(w.db, { invoice_no: "zv 7000", vendor: "Zeeland Verpakkingen B.V." })?.proposal_id).toBe(pid);
    expect(refusedBefore(w.db, { invoice_no: "ZV-7001", vendor: "Zeeland Verpakkingen B.V." })).toBeNull();
  });

  it("nothing was refused: within the limit it is still paid alone", async () => {
    const w = await world();
    setSystemDefaultAloneLimit(w.db, "500.00", NOW);
    expect((await payApInvoice(w.db, w.awx, w.id, NOW) as { alone?: unknown }).alone).toBeTruthy();
  });
});
