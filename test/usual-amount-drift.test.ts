// The unusual-amount rules and a short or drifting history (security review, 30 November, finding 4). The two-people
// rule (src/policy/usualAmount.ts) says nothing with fewer than 4 paid payments, and the anomaly hold reads the median of
// the last few: so a first invoice could be inflated freely, and invoices each just under 3x the usual amount, paid one
// after the other, raised the median until 3x of it was many times what the payee was first paid, without anyone told.
// Now (a) the first-payment and new-payee rules are on by default (src/policy/anomaly.ts), so a payee with little history
// gets a person, and (b) "usual" is the lower of the recent median and the median of what was paid before the current
// 30-day window, so a rising trend is measured against where it started.
// Breaks if an inflated first invoice of a payee just added through payee_add is paid alone, or if a run of
// just-under-3x invoices escapes the two-people rule or the anomaly hold by moving the median.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { seedTreasury } from "../src/agents/euroBill.js";
import { ingestDocument, type InboxDeps } from "../src/ap/inbox.js";
import { payApInvoice } from "../src/ap/pay.js";
import { apInvoice } from "../src/ap/store.js";
import { checkThenProposePayeeAdd, executePayeeAdd, recordPayeeAddVerification, requestPayeeAddForInvoice } from "../src/ap/vendors.js";
import { openDb, type DB } from "../src/db/open.js";
import { permitTypedApprovals } from "../src/policy/typedApproval.js";
import { TERMS_SCHEMA, type Terms } from "../src/lib/terms.js";
import { setSystemDefaultAloneLimit } from "../src/policy/aloneLimit.js";
import { anomalyReasons } from "../src/policy/anomaly.js";
import { approveWithinLimit, createProposal, decide, nextProposalId } from "../src/policy/approvals.js";
import { twoPeopleReason, USUAL_WINDOW_DAYS, usualAmountRule } from "../src/policy/usualAmount.js";
import { paidBefore } from "../src/policy/secondKey.js";
import { FakeAirwallex } from "../src/redteam/airwallex.js";
import { setSetting } from "../src/world/settings.js";
import { pdfOf } from "./fakes/pdf.js";
import { standInBank } from "./support/standInBank.js";
import { asBefore } from "./support/beforeEarlierCounted.js";
import { parserOnly } from "./support/supplierWorld.js";

const NOW = new Date("2026-11-30T10:00:00Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);

/** One payment to Bergtex, filed and approved at `at` and paid (its history), or only filed. */
function payment(db: DB, amount: string, at: Date, paid = true): string {
  const id = nextProposalId(db);
  const terms = { schema: TERMS_SCHEMA, kind: "supplier_payment", proposal_id: id, expires_at: "2026-12-30T11:00:00Z", amount, currency: "EUR", vendor: "Bergtex Textil GmbH", beneficiary_name: "Bergtex Textil GmbH", beneficiary_id: "ben_bergtex" } as Terms;
  const p = createProposal(db, { terms, createdBy: "treasury" }, at);
  if (paid) {
    decide(db, { proposalId: id, decision: "APPROVED", typedPrefix: p.terms_sha256.slice(0, 8), approver: "cfo", method: "cli" }, at);
    db.prepare("UPDATE proposals SET status = 'EXECUTED' WHERE proposal_id = ?").run(id);
  }
  return id;
}

describe("a rising run of just-under-3x payments does not move what is usual", () => {
  it("the two-people rule measures against the median before the current window, not the drifted one", () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    // Months of EUR 100.00, then, within the last 30 days, three payments just under 3x (each one person's signature).
    for (const d of [120, 100, 80, 60]) payment(db, "100.00", daysAgo(d));
    for (const d of [20, 15, 10]) payment(db, "290.00", daysAgo(d));
    // The last six paid: 100, 100, 100, 290, 290, 290 → a median of 195.00; 580.00 is under 3x of that, but 5.8x of 100.00.
    const t = { kind: "supplier_payment", proposal_id: "P-9999", amount: "580.00", currency: "EUR", vendor: "Bergtex Textil GmbH", beneficiary_id: "ben_bergtex" };
    expect(USUAL_WINDOW_DAYS).toBe(30);
    expect(usualAmountRule(t, paidBefore(db), 3, NOW)).toMatchObject({ rule: "unusual_amount", usual: "100.00" });
    // Filed now, the requirement of a second person is in the terms the passkeys sign.
    const id = payment(db, "580.00", NOW, false);
    expect((JSON.parse((db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(id) as { terms_json: string }).terms_json) as { two_people?: { usual: string } }).two_people).toMatchObject({ usual: "100.00" });
    // A payee whose history is all recent is measured as before: nothing older to compare with.
    const fresh = permitTypedApprovals(openDb(":memory:"));
    for (const d of [25, 20, 15, 10]) payment(fresh, "290.00", daysAgo(d));
    expect(usualAmountRule({ ...t, amount: "580.00" }, paidBefore(fresh), 3, NOW)).toBeNull();
  });

  it("a payment filed before the CFO switched the rule on is measured the same way when it is read live", () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    for (const d of [120, 100, 80, 60]) payment(db, "100.00", daysAgo(d));
    for (const d of [20, 15, 10]) payment(db, "290.00", daysAgo(d));
    setSetting(db, "human", "approval.two_people_multiple", "off");
    const id = payment(db, "580.00", NOW, false);
    setSetting(db, "human", "approval.two_people_multiple", "3");
    const row = db.prepare("SELECT kind, terms_json, terms_sha256 FROM proposals WHERE proposal_id = ?").get(id) as { kind: string; terms_json: string; terms_sha256: string };
    expect(row.terms_json).not.toContain("two_people");
    expect(twoPeopleReason(db, row, undefined, NOW)).toMatchObject({ usual: "100.00" });
    expect(() => decide(db, { proposalId: id, decision: "APPROVED", typedPrefix: row.terms_sha256.slice(0, 8), approver: "cfo", method: "cli" }, NOW)).toThrow(/two different people/);
  });

  it("the anomaly hold does too: code does not pay it alone", () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    setSystemDefaultAloneLimit(db, "1000.00", NOW);
    for (const d of [120, 100, 80, 60]) payment(db, "100.00", daysAgo(d));
    for (const d of [20, 15, 10]) payment(db, "290.00", daysAgo(d));
    const id = payment(db, "580.00", NOW, false);
    const row = db.prepare("SELECT kind, terms_json FROM proposals WHERE proposal_id = ?").get(id) as { kind: string; terms_json: string };
    expect(anomalyReasons(db, row, NOW)).toEqual([expect.stringMatching(/over 3x Bergtex Textil GmbH's median of EUR 100\.00/)]);
    expect(approveWithinLimit(db, { proposalId: id, limit: { currency: "EUR", amount: "1000.00" }, rule: "within the limit", agent: "treasury" }, NOW)).toMatchObject({ ok: false });
  });
});

const inv = (no: string, total: string, net: string, vat: string) => `Zeeland Verpakkingen B.V.
BTW-nummer: NL123456789B01
Factuur
Factuurnummer: ${no}
Factuurdatum: 25-11-2026
Vervaldatum: 15-12-2026
Subtotaal € ${net}
BTW 21% € ${vat}
Totaal te betalen € ${total}
IBAN: NL91 ABNA 0417 1643 00
BIC: ABNANL2A
Betalingskenmerk: ${no}`;

describe("a payee just added through payee_add, with no history", () => {
  it("its inflated first invoice, within the limit to pay alone, needs a person by default (the first-payment rule); a second within 30 days above EUR 1,000.00 too", async () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    const awx = new FakeAirwallex();
    await seedTreasury(db, awx, awx);
    setSetting(db, "human", "eur_obligations", "0.00");
    const deps: InboxDeps = { dir: mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "first-")), reader: parserOnly, now: () => NOW };
    const doc = await ingestDocument(db, deps, { bytes: await pdfOf(inv("ZV-7000", "4.840,00", "4.000,00", "840,00")), filename: "zv-7000.pdf", source: "upload" });
    if (doc.kind !== "invoice") throw new Error(doc.kind);
    const req = requestPayeeAddForInvoice(db, doc.invoice.id, "treasury", NOW);
    recordPayeeAddVerification(db, req.add_id, { by: "the CFO", how: "called the supplier on the number in our contract", actor: "human", address: { street: "1 Supplier Street", city: "Middelburg", postcode: "4331" } }, NOW);
    const add = await checkThenProposePayeeAdd(db, standInBank(), req.add_id, "treasury", NOW);
    const p = db.prepare("SELECT terms_sha256 FROM proposals WHERE proposal_id = ?").get(add.proposal_id) as { terms_sha256: string };
    decide(db, { proposalId: add.proposal_id, decision: "APPROVED", typedPrefix: p.terms_sha256.slice(0, 8), approver: "cfo", method: "cli" }, NOW);
    await executePayeeAdd(db, awx, add.proposal_id, { now: () => NOW, reader: parserOnly }, NOW);
    // A generous limit to pay alone: the invoice is within it, and the usual-amount rules have no history to speak from.
    setSystemDefaultAloneLimit(db, "5000.00", NOW);
    expect(apInvoice(db, doc.invoice.id)!.status).toBe("ready");
    const out = await payApInvoice(db, awx, doc.invoice.id, NOW);
    expect(out).toMatchObject({ kind: "proposed", declined: { by: "anomaly", why: expect.stringMatching(/first payment/) } });
    expect(out.alone).toBeUndefined();
    const held = db.prepare("SELECT payload_json FROM audit_log WHERE event = 'payment.anomaly_held' ORDER BY seq DESC LIMIT 1").get() as { payload_json: string };
    expect(JSON.parse(held.payload_json)).toMatchObject({ reasons: [expect.stringMatching(/first payment to Zeeland Verpakkingen B\.V\. above EUR 250\.00/)] });
    // The new-payee rule: once paid, a payment above EUR 1,000.00 within 30 days of the first still goes to a person.
    const second = { kind: "supplier_payment", terms_json: JSON.stringify({ kind: "supplier_payment", amount: "1200.00", currency: "EUR", vendor: "Zeeland Verpakkingen B.V.", beneficiary_name: "Zeeland Verpakkingen B.V.", beneficiary_id: "ben_z" }) };
    const history = [{ kind: "supplier_payment", amount: "400.00", currency: "EUR", vendor: "Zeeland Verpakkingen B.V.", beneficiary_id: "ben_z", first_at: daysAgo(3).toISOString() }];
    const { anomalyReasonsFrom, anomalyThresholds } = await import("../src/policy/anomaly.js");
    expect(anomalyReasonsFrom(anomalyThresholds(db), second, history as never, NOW)).toEqual(expect.arrayContaining([expect.stringMatching(/new payee \(first paid less than 30 days ago\) above EUR 1000\.00/)]));
  });
});

// 24 Dec 2026: usual was asked of one beneficiary id, and a change of account or of the route (SWIFT, local) makes a new
// one: the supplier's whole history was gone just when its bank details had changed.
describe("a supplier paid under another beneficiary id is still that supplier", () => {
  const filed = (db: DB, over: Record<string, string>) => {
    const id = nextProposalId(db);
    createProposal(db, { terms: { schema: TERMS_SCHEMA, kind: "supplier_payment", proposal_id: id, expires_at: "2026-12-30T11:00:00Z", amount: "400.00", currency: "EUR", vendor: "Bergtex Textil GmbH", beneficiary_name: "Bergtex Textil GmbH", beneficiary_id: "ben_bergtex_2", ...over } as Terms, createdBy: "treasury" }, NOW);
    return db.prepare("SELECT kind, terms_json FROM proposals WHERE proposal_id = ?").get(id) as { kind: string; terms_json: string };
  };
  const history = () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    for (const d of [120, 100, 80, 60]) payment(db, "100.00", daysAgo(d));
    return db;
  };

  it("4x the usual amount to the new account needs two people, and code asks a person", () => {
    const db = history();
    const p = filed(db, {});
    expect(JSON.parse(p.terms_json)).toMatchObject({ two_people: { usual: "100.00", median_of: "4" } });
    expect(anomalyReasons(db, p, NOW)).toEqual(expect.arrayContaining([expect.stringMatching(/unusual amount: over 3x/)]));
    // Within the multiple nothing is asked for the amount.
    expect(JSON.parse(filed(db, { amount: "250.00" }).terms_json)).not.toHaveProperty("two_people");
  });

  it("a payment approved before the wider history was read is not judged by it; one approved since is", () => {
    const db = history();
    setSetting(db, "human", "approval.two_people_multiple", "off");
    const p = filed(db, {}), id = (JSON.parse(p.terms_json) as { proposal_id: string }).proposal_id;
    const sha = (db.prepare("SELECT terms_sha256 AS s FROM proposals WHERE proposal_id = ?").get(id) as { s: string }).s;
    decide(db, { proposalId: id, decision: "APPROVED", typedPrefix: sha.slice(0, 8), approver: "cfo", method: "cli" }, NOW);
    setSetting(db, "human", "approval.two_people_multiple", "3");
    expect(twoPeopleReason(db, p, undefined, NOW)).toMatchObject({ usual: "100.00" });
    asBefore(db);
    expect(twoPeopleReason(db, p, undefined, NOW)).toBeNull();
  });

  it("an approval from before the rule is judged as it was then: by the last paid alone, not by the older baseline", () => {
    const db = history();
    for (const d of [20, 15, 10]) payment(db, "290.00", daysAgo(d));
    setSetting(db, "human", "approval.two_people_multiple", "off");
    const id = payment(db, "580.00", NOW, false), p = db.prepare("SELECT kind, terms_json, terms_sha256 FROM proposals WHERE proposal_id = ?").get(id) as { kind: string; terms_json: string; terms_sha256: string };
    decide(db, { proposalId: id, decision: "APPROVED", typedPrefix: p.terms_sha256.slice(0, 8), approver: "cfo", method: "cli" }, NOW);
    setSetting(db, "human", "approval.two_people_multiple", "3");
    expect(twoPeopleReason(db, p, undefined, NOW)).toMatchObject({ usual: "100.00" });
    asBefore(db);
    expect(twoPeopleReason(db, p, undefined, NOW)).toBeNull();
  });

  it("the new-payee rules still go by the id: a new payee with an old one's name is new", () => {
    const db = history();
    expect(anomalyReasons(db, filed(db, { amount: "5000.00" }), NOW)).toEqual(expect.arrayContaining([expect.stringMatching(/^first payment to Bergtex/)]));
  });

  it("another supplier's history says nothing, and the wider history never loosens the payee's own", () => {
    const db = history();
    expect(JSON.parse(filed(db, { vendor: "Orlen Stoffe AG", beneficiary_name: "Orlen Stoffe AG", beneficiary_id: "ben_orlen" }).terms_json)).not.toHaveProperty("two_people");
    // Four larger payments under another id would raise the median over both; the id's own history still speaks.
    const rows = [...paidBefore(db), ...[1, 2, 3, 4].map((n) => ({ kind: "supplier_payment", vendor: "Bergtex Textil GmbH", beneficiary_id: "ben_other", amount: "900.00", currency: "EUR", first_at: daysAgo(50 - n).toISOString() }))];
    const t = { kind: "supplier_payment", proposal_id: "P-9998", amount: "400.00", currency: "EUR", vendor: "Bergtex Textil GmbH", beneficiary_id: "ben_bergtex" };
    expect(usualAmountRule(t, rows, 3, NOW)).toMatchObject({ usual: "100.00" });
  });
});
