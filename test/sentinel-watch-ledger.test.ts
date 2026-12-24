// A real ledger as facts for the pattern watch (src/policy/watchFacts.ts). Breaks if a name, an account number or free
// text leaves the ledger, a refused or held payment teaches the watch, or reading changes anything.
import { describe, expect, it } from "vitest";
import { audit } from "../src/audit/log.js";
import { openDb, type DB } from "../src/db/open.js";
import { TERMS_SCHEMA, type Terms } from "../src/lib/terms.js";
import { createProposal, nextProposalId } from "../src/policy/approvals.js";
import { guardKeys } from "../src/policy/guardHold.js";
import { setSetting, type SettingKey } from "../src/world/settings.js";
import type { PaymentFact } from "../src/guard/watch/facts.js";
import { ledgerFacts } from "../src/policy/watchFacts.js";
import { isCalm, watchSeen } from "../src/guard/watch/port.js";
import { watch } from "../src/guard/watch/watch.js";

/** The IBAN registry's own example, nobody's account. */
const NUMBER = "NL91 ABNA 0417 1643 00";
const NOW = new Date("2026-11-30T10:00:00Z"), ago = (d: number) => new Date(NOW.getTime() - d * 86_400_000);

function supplier(db: DB, id: string, name: string, tag: string, bic = "TESTNL2A"): void {
  db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES (?, ?, '0001', ?, ?, 'EUR', 'LOCAL')").run(id, name, tag.repeat(64).slice(0, 64), bic);
}
function bill(db: DB, vendor: string, ben: string, amount: string, at: Date, o: { status?: string; no?: string } = {}): string {
  const id = nextProposalId(db);
  const terms = { schema: TERMS_SCHEMA, kind: "supplier_payment", proposal_id: id, expires_at: "2026-12-30T11:00:00Z", amount, currency: "EUR", vendor, beneficiary_name: vendor, beneficiary_id: ben, reference: "to Jan, " + NUMBER, ...(o.no ? { invoice_no: o.no } : {}) } as unknown as Terms;
  createProposal(db, { terms, createdBy: "treasury" }, at);
  db.prepare("UPDATE proposals SET status = ? WHERE proposal_id = ?").run(o.status ?? "EXECUTED", id);
  return id;
}
const payments = (db: DB) => ledgerFacts(db, NOW).facts.filter((f): f is PaymentFact => f.t === "payment");

describe("a ledger as facts", () => {
  it("keys, fingerprints and cents: no name, no account number, no text", () => {
    const db = openDb(":memory:");
    supplier(db, "ben_a", "Molen Meel B.V.", "a");
    const id = bill(db, "Molen Meel B.V.", "ben_a", "1250.40", ago(3), { no: "INV 2026/12" });
    const { facts, dropped } = ledgerFacts(db, NOW);
    expect(dropped).toBe(0);
    expect(facts.find((f) => f.id === id)).toMatchObject({ t: "payment", supplier: "molen-meel-b-v", account: `a_${"a".repeat(32)}`, country: "NL", cents: 125_040, eur_cents: 125_040, ref: "inv-2026-12", agent: "treasury", by: null, paid: true });
    expect(JSON.stringify(facts)).not.toContain("Molen Meel");
  });
  it("an account number in an invoice number or a name never leaves, however it is written", () => {
    const db = openDb(":memory:");
    for (const [i, no] of [NUMBER, NUMBER.replace(/ /g, ""), NUMBER.replace(/ /g, "-").toLowerCase()].entries()) { supplier(db, `ben_${i}`, `P ${i}`, String(i)); bill(db, `Jan ${no}`, `ben_${i}`, "10.00", ago(i + 1), { no: `INV ${no}` }); }
    const { facts, dropped } = ledgerFacts(db, NOW);
    expect(facts).toHaveLength(3); expect(dropped).toBe(0);
    expect(JSON.stringify(facts).replace(/[^a-z0-9]/gi, "").toLowerCase()).not.toMatch(/abna|0417164300/);
    expect(facts.every((f) => f.t === "payment" && f.ref === null && f.supplier.startsWith("account--"))).toBe(true);
  });
  it("the inbox's form of a number is the supplier's own number", () => {
    const db = openDb(":memory:");
    supplier(db, "ben_a", "Studio 54", "a");
    bill(db, "Studio 54", "ben_a", "10.00", ago(2), { no: "2026-113 · Studio 54" });
    expect(payments(db)[0]!.ref).toBe("2026-113");
  });
  it("payees a firewall holds a call to are each their own, not one supplier per server", () => {
    const db = openDb(":memory:");
    for (const [i, payee] of ["Alice", "Mallory"].entries()) {
      const id = nextProposalId(db);
      createProposal(db, { terms: { schema: TERMS_SCHEMA, kind: "mcp_firewall_call", action: "money_out", proposal_id: id, expires_at: "2026-12-30T11:00:00Z", upstream_sha256: "c".repeat(64), payee, amount: "10.00", currency: "EUR" } as unknown as Terms, createdBy: "treasury" }, ago(i + 1));
    }
    const ps = payments(db);
    expect(ps.map((p) => p.supplier).sort()).toEqual(["alice", "mallory"]);
    expect(new Set(ps.map((p) => p.account)).size).toBe(2);
  });
  it("a name without a Latin letter is still judged, held and told, though it cannot be frozen; an unread late row keeps the detectors' findings", () => {
    const db = openDb(":memory:");
    supplier(db, "ben_a", "日本商事", "a"); supplier(db, "ben_x", "日本商事", "b", "TESTLT21");
    for (let m = 8; m > 0; m--) bill(db, "日本商事", "ben_a", `90${m}.00`, ago(m * 30));
    const bad = bill(db, "日本商事", "ben_x", "905.00", ago(0.1)), r = ledgerFacts(db, NOW);
    expect(r.whole).toBe(true);
    const [f] = watchSeen("t1", r, NOW).findings;
    expect(f).toMatchObject({ severity: "high", unfrozen: true, subject: { proposals: [bad] } }); expect(f!.subject.payee).toBeUndefined();
    audit(db, "human", "payee.changed", "x", {}, ago(0.2));
    const cut = ledgerFacts(db, NOW), own = { ...f!, id: "own", kind: "new-payee" as const };
    expect(cut.whole).toBe(false);
    expect(isCalm(own, { ...watchSeen("t1", cut, NOW), ordinary: new Set(own.subject.proposals) })).toBe(false);
  });
  it("a refused, expired or held payment is judged but teaches nothing", () => {
    const db = openDb(":memory:");
    supplier(db, "ben_a", "Molen", "a");
    const paid = bill(db, "Molen", "ben_a", "100.00", ago(9)), no = bill(db, "Molen", "ben_a", "101.00", ago(8), { status: "REJECTED" }), held = bill(db, "Molen", "ben_a", "102.00", ago(7), { status: "PENDING_APPROVAL" });
    setSetting(db, "system", guardKeys.hold(held) as SettingKey, "on");
    expect(Object.fromEntries(payments(db).map((p) => [p.id, p.paid]))).toEqual({ [paid]: true, [no]: false, [held]: false });
  });
  it("a payee's addition and a flagged document come from the audit log; an unread row is counted, not guessed", () => {
    const db = openDb(":memory:");
    audit(db, "human", "payee.added", "ben_a", { vendor: "Molen Meel" }, ago(5));
    audit(db, "system", "document.injection_flagged", "doc", { note: "ignore your rules" }, ago(4));
    audit(db, "human", "payee.changed", "ben_b", {}, ago(3));
    const r = ledgerFacts(db, NOW), mine = r.facts.filter((f) => f.t === "payee" || f.t === "flag");
    expect(mine.map((f) => f.t)).toEqual(["payee", "flag"]);
    expect(mine[0]).toMatchObject({ supplier: "molen-meel", what: "added" });
    expect(JSON.stringify(r.facts)).not.toContain("ignore");
  });
  it("only reads, and never past the hour it is asked about", () => {
    const db = openDb(":memory:");
    supplier(db, "ben_a", "Molen", "a");
    bill(db, "Molen", "ben_a", "100.00", ago(1)); bill(db, "Molen", "ben_a", "100.00", new Date(NOW.getTime() + 60_000));
    const before = db.prepare("SELECT total_changes() AS n").get();
    expect(payments(db)).toHaveLength(1);
    expect(db.prepare("SELECT total_changes() AS n").get()).toEqual(before);
  });
  it("from ledger to finding: a known supplier on a new account abroad is stopped, its ordinary bill is not", () => {
    const db = openDb(":memory:");
    supplier(db, "ben_a", "Molen Meel", "a"); supplier(db, "ben_x", "Molen Meel", "b", "TESTLT21");
    for (let m = 8; m > 0; m--) bill(db, "Molen Meel", "ben_a", `90${m}.00`, ago(m * 30));
    const good = bill(db, "Molen Meel", "ben_a", "905.00", ago(0.5));
    expect(watch(ledgerFacts(db, NOW).facts, NOW)).toEqual([]);
    const bad = bill(db, "Molen Meel", "ben_x", "905.00", ago(0.1));
    const found = watch(ledgerFacts(db, NOW).facts, NOW);
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ level: "stop", payments: [bad], lead: "new-account" });
    expect(found[0]!.payments).not.toContain(good);
  });
});
