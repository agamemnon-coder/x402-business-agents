// The edges of four guards that decide who must sign (24 Dec 2026): each case was found by breaking the guard on purpose
// and seeing no test fail. Four eyes (src/policy/fourEyes.ts): amounts that cannot be read, a batch line that needs two
// on its own, exactly at the threshold, FX conversions and their parts, bank files, the MCP firewall's calls. Segregation
// of duties (src/policy/policySod.ts): what a loosening is weighed against. The invoice clone hold (src/policy/cloneHold.ts):
// which proposals a hold stops, and which it does not. Refusals first; test money, no network.
import { beforeEach, describe, expect, it } from "vitest";
import { openDb, type DB } from "../src/db/open.js";
import { cloneHoldRefusal, cloneHoldWarnings, ensureCloneHoldTables, holdsNaming, openCloneHolds, placeCloneHold, releaseCloneHolds } from "../src/policy/cloneHold.js";
import { fourEyes, FOUR_EYES_KEY, fxPartsEurCents } from "../src/policy/fourEyes.js";
import { POLICY_SOD_KEY, proposerOf, SOD_FLOOR_WINDOW_DAYS, sodChanges } from "../src/policy/policySod.js";

const NOW = new Date("2026-11-27T10:00:00Z");
const daysAgo = (n: number) => new Date(NOW.getTime() - n * 86_400_000);
let db: DB;
let n = 0;
beforeEach(() => { db = openDb(":memory:"); n = 0; });

const set = (key: string, value: string) => db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value, NOW.toISOString());
/** A proposal as the ledger keeps it, approved at `at` by `approver` (none: not approved), cosigned by `people`. */
function onLedger(p: { kind: string; terms: object; status?: string; at?: Date; approver?: string; people?: string[] }): string {
  const id = `P-${String(++n).padStart(4, "0")}`, sha = String(n).padStart(64, "0"), at = (p.at ?? NOW).toISOString();
  db.prepare("INSERT INTO proposals (proposal_id, kind, terms_json, terms_sha256, created_by, status, expires_at, created_at) VALUES (?, ?, ?, ?, 'human', ?, ?, ?)")
    .run(id, p.kind, JSON.stringify(p.terms), sha, p.status ?? "EXECUTED", at, at);
  if (p.approver) db.prepare("INSERT INTO approvals (proposal_id, decision, approved_sha256, approver, method, typed_prefix, created_at) VALUES (?, 'APPROVED', ?, ?, 'passkey', '', ?)").run(id, sha, p.approver, at);
  for (const person of p.people ?? []) db.prepare("INSERT INTO cosignatures (proposal_id, credential_id, person, approver, terms_sha256, assertion_sha256, created_at) VALUES (?, ?, ?, ?, ?, 'a', ?)").run(id, `cred-${person}`, person, person, sha, at);
  return id;
}

describe("four eyes: what cannot be read counts as over, and the threshold itself is still one person's", () => {
  const needs = (kind: string, terms: object) => fourEyes(db, { kind, terms_json: JSON.stringify(terms) }, undefined, NOW);
  beforeEach(() => { set(FOUR_EYES_KEY, "1000.00"); });

  it("a fee, or either side of a conversion, that is not an amount needs two people", () => {
    expect(needs("supplier_payment", { amount: "10.00", currency: "EUR", platform_fee: { amount: "a little", currency: "EUR" } })).toBe(true);
    const conversion = { sell_currency: "EUR", sell_amount: "9.00", buy_amount: "10.00" };
    expect(needs("supplier_payment", { amount: "10.00", currency: "USD", conversion })).toBe(false);
    expect(needs("supplier_payment", { amount: "10.00", currency: "USD", conversion: { ...conversion, sell_amount: "nine" } })).toBe(true);
    expect(needs("supplier_payment", { amount: "10.00", currency: "USD", conversion: { ...conversion, buy_amount: "ten" } })).toBe(true);
  });

  it("a batch with one small line that needs two people on its own needs two people", () => {
    const small = { amount: "10.00", currency: "EUR" };
    expect(needs("payment_batch", { lines: [{ kind: "supplier_payment", terms: small }] })).toBe(false);
    // The line's own signed terms ask for two (src/policy/usualAmount.ts), whatever the sum.
    expect(needs("payment_batch", { lines: [{ kind: "supplier_payment", terms: small }, { kind: "supplier_payment", terms: { ...small, two_people: { rule: "unusual_amount", usual: "1.00", currency: "EUR", multiple: "3", median_of: "4" } } }] })).toBe(true);
    // Also with no threshold set: what needs both owners on its own needs them in a batch.
    set(FOUR_EYES_KEY, "");
    expect(needs("payment_batch", { lines: [{ kind: "owners_execute", terms: {} }] })).toBe(true);
  });

  it("a batch whose lines are together exactly the threshold is one person's; one cent more needs two", () => {
    const lines = (last: string) => ({ lines: [{ kind: "supplier_payment", terms: { amount: "600.00", currency: "EUR" } }, { kind: "supplier_payment", terms: { amount: last, currency: "EUR" } }] });
    expect(needs("payment_batch", lines("400.00"))).toBe(false);
    expect(needs("payment_batch", lines("400.01"))).toBe(true);
  });

  const fx = (buy: string, currency = "EUR") => ({ sell_currency: "USD", sell_max: "9999.00", buy_currency: currency, buy_amount: buy });
  it("an FX conversion over the threshold needs two people, also when its amount cannot be read", () => {
    expect(needs("fx_conversion", fx("1000.00"))).toBe(false);
    expect(needs("fx_conversion", fx("1000.01"))).toBe(true);
    expect(needs("fx_conversion", fx("many"))).toBe(true);
  });

  it("the parts of a conversion one person approved count together: exactly the threshold passes, one cent over needs two", () => {
    onLedger({ kind: "fx_conversion", terms: fx("400.00"), at: daysAgo(1), approver: "max" });
    expect(needs("fx_conversion", fx("600.00"))).toBe(false);
    expect(needs("fx_conversion", fx("600.01"))).toBe(true);
  });

  it("an earlier part whose euro value is unknown: two people, however small this one is", () => {
    onLedger({ kind: "fx_conversion", terms: fx("unreadable"), at: daysAgo(1), approver: "max" });
    expect(fxPartsEurCents(db, JSON.stringify(fx("1.00")), NOW, () => false)).toBeNull();
    expect(needs("fx_conversion", fx("1.00"))).toBe(true);
    // Another currency's part is no part of this one.
    expect(needs("fx_conversion", { sell_currency: "EUR", sell_max: "1.00", buy_currency: "GBP", buy_amount: "1.00" })).toBe(false);
  });

  it("a payment by bank file, by its amount", () => {
    expect(needs("bank_file_payment", { amount: "1000.01", currency: "EUR" })).toBe(true);
    expect(needs("bank_file_payment", { amount: "1000.00", currency: "EUR" })).toBe(false);
  });

  it("a call the MCP firewall holds: a payee change at any amount, another currency, or an amount that cannot be read", () => {
    const call = (over: object) => needs("mcp_firewall_call", { action: "money_out", currency: "EUR", amount: "10.00", ...over });
    expect(call({})).toBe(false);
    expect(call({ action: "payee_change" })).toBe(true);
    expect(call({ currency: "USD" })).toBe(true);
    expect(call({ amount: "1000.01" })).toBe(true);
    expect(call({ amount: "ten" })).toBe(true);
    expect(call({ amount: undefined })).toBe(true);
  });

  it("only a pause that ends asks for two people: one that stands, or was never on, does not", () => {
    const pause = (from: string, to: string) => needs("policy_change", { changes: [{ key: "pause.sourcing", from, to }] });
    expect(pause("on", "off")).toBe(true);
    expect(pause("on", "")).toBe(true);
    expect(pause("on", "on")).toBe(false);
    expect(pause("off", "off")).toBe(false);
  });
});

describe("segregation of duties: what a loosening is weighed against", () => {
  const why = (key: string, from: string, to: string) => sodChanges(db, JSON.stringify({ changes: [{ key, from, to }] }), NOW).map((c) => c.why);
  const floorWas = (from: string, to: string, at: Date, people: string[] = ["max"]) => onLedger({ kind: "policy_change", terms: { changes: [{ key: "eur_floor", from, to }] }, at, approver: people.join(" + "), people: people.length > 1 ? people : [] });
  beforeEach(() => { set(POLICY_SOD_KEY, "1000.00"); });

  it("a limit raised: above the threshold needs a second person, at or below it does not", () => {
    expect(why("ap.alone_eur", "1200.00", "1500.00")).toEqual(["raised to 1500.00 EUR, above 1000.00 EUR"]);
    expect(why("ap.alone_eur", "", "1000.01")).toEqual(["raised to 1000.01 EUR, above 1000.00 EUR"]);
    expect(why("ap.alone_eur", "", "1000.00")).toEqual([]);
    expect(why("ap.alone_eur", "100.00", "400.00")).toEqual([]);
  });

  it("an amount in another currency is never weighed against the euro threshold: it counts as above", () => {
    expect(why("cap.sourcing", "10.00", "20.00")).toEqual(["no euro amount to weigh, so it counts as above the threshold"]);
    expect(why("usd_floor", "5000.00", "4900.00")).toEqual(["no euro amount to weigh, so it counts as above the threshold"]);
    expect(why("cap.sourcing", "10.00", "")).toEqual(["no euro amount to weigh, so it counts as above the threshold"]);
  });

  it("a tightening is nobody's second signature, however large", () => {
    expect(why("approval.four_eyes_eur", "9000.00", "2000.00")).toEqual([]);
    expect(why("eur_floor", "1000.00", "9000.00")).toEqual([]);
  });

  it("a floor raised since two people last approved it is weighed from where it stands now", () => {
    floorWas("0.00", "2000.00", daysAgo(120), ["max", "anna"]);
    expect(why("eur_floor", "5000.00", "3500.00")).toEqual(["lowered by 1500.00 EUR, more than 1000.00 EUR"]);
    expect(why("eur_floor", "5000.00", "4000.00")).toEqual([]);
  });

  it("two people's change that names no readable amount sets no reference: the value before it still counts", () => {
    floorWas("5000.00", "none", daysAgo(3), ["max", "anna"]);
    expect(why("eur_floor", "4000.00", "3500.00")).toEqual([`lowered to 3500.00 EUR, 1500.00 EUR below 5000.00 EUR, its highest in the last ${SOD_FLOOR_WINDOW_DAYS} days, more than 1000.00 EUR`]);
  });

  it("a value from exactly the window's first moment still counts; one from before it does not", () => {
    floorWas("5000.00", "4000.00", daysAgo(SOD_FLOOR_WINDOW_DAYS));
    expect(why("eur_floor", "4000.00", "3500.00")).toHaveLength(1);
    db = openDb(":memory:");
    set(POLICY_SOD_KEY, "1000.00");
    floorWas("5000.00", "4000.00", new Date(daysAgo(SOD_FLOOR_WINDOW_DAYS).getTime() - 1));
    expect(why("eur_floor", "4000.00", "3500.00")).toEqual([]);
  });

  it("the proposer is the signed name only on a policy change, and only when it is a name", () => {
    const by = (kind: string, terms: object) => proposerOf({ kind, terms_json: JSON.stringify(terms), created_by: "treasury" });
    expect(by("policy_change", { proposed_by: "anna" })).toBe("anna");
    expect(by("supplier_payment", { proposed_by: "anna" })).toBe("treasury");
    expect(by("policy_change", { proposed_by: 7 })).toBe("treasury");
    expect(by("policy_change", { proposed_by: "" })).toBe("treasury");
    expect(proposerOf({ kind: "policy_change", terms_json: "{", created_by: "treasury" })).toBe("treasury");
  });
});

describe("a clone hold stops the payment of the held invoice, whichever way they are linked, and no other", () => {
  /** An inbox invoice as the ledger keeps it; the columns the hold does not read are filled in plainly. */
  function inbox(id: string, a: { invoice_no: string; vendor: string; proposal_id: string | null }) {
    db.pragma("foreign_keys = OFF");
    db.prepare(`INSERT INTO ap_invoices (id, doc_sha256, doc_kind, classified_by, vendor, invoice_no, issue_date, due_date, currency, subtotal, tax, total, iban_last4, bic, reading_json, read_by, gl_account, gl_rule, cost_centre, status, findings_json, proposal_id, received_at, updated_at)
      VALUES (?, ?, 'invoice', 'test', ?, ?, '2026-11-01', '2026-12-01', 'EUR', '10.00', '0.00', '10.00', '3000', '', '{}', 'test', '', '', '', 'waiting_cfo', '[]', ?, 'x', 'x')`).run(id, `doc-${id}`, a.vendor, a.invoice_no, a.proposal_id);
  }
  const pays = (vendor: string, invoice_no: string) => onLedger({ kind: "supplier_payment", status: "APPROVED", terms: { vendor, invoice_no, amount: "10.00", currency: "EUR" } });

  it("linked by the inbox alone, by the hold alone, or by the name and number in the signed terms", () => {
    const byInbox = pays("Someone Else B.V.", "Z-1"), byHold = pays("Someone Else B.V.", "Z-2"), byName = pays("Bergtex Textil GmbH", "BTX-3"), other = pays("Dyeworks Ltd", "DW-9");
    inbox("AP-0001", { invoice_no: "BTX-1", vendor: "Bergtex Textil GmbH", proposal_id: byInbox });
    inbox("AP-0002", { invoice_no: "BTX-2", vendor: "Bergtex Textil GmbH", proposal_id: null });
    inbox("AP-0003", { invoice_no: "BTX-3", vendor: "Bergtex Textil GmbH", proposal_id: null });
    expect(placeCloneHold(db, { invoiceId: "AP-0001", otherInvoiceId: "AP-0091", proposalId: null }, NOW)).toBe("held");
    expect(placeCloneHold(db, { invoiceId: "AP-0002", otherInvoiceId: "AP-0092", proposalId: byHold }, NOW)).toBe("held");
    expect(placeCloneHold(db, { invoiceId: "AP-0003", otherInvoiceId: "AP-0093", proposalId: null }, NOW)).toBe("held");
    expect(cloneHoldRefusal(db, byInbox)).toMatch(/CH-0001\): invoice AP-0001 /);
    expect(cloneHoldRefusal(db, byHold)).toMatch(/CH-0002\): invoice AP-0002 /);
    expect(cloneHoldRefusal(db, byName)).toMatch(/CH-0003\): invoice AP-0003 /);
    expect(cloneHoldWarnings(db, byHold)).toEqual([expect.stringContaining("(AP-0002, AP-0092)")]);
    // A payment of another bill goes on: a hold is on its own invoice only.
    expect(cloneHoldRefusal(db, other)).toBeNull();
    expect(cloneHoldWarnings(db, other)).toEqual([]);
  });

  it("a ledger without the holds' table holds nothing, and says nothing false", () => {
    ensureCloneHoldTables(db);
    db.exec("DROP TABLE ap_clone_holds");
    const p = pays("Bergtex Textil GmbH", "BTX-1");
    expect(cloneHoldRefusal(db, p)).toBeNull();
    expect(cloneHoldWarnings(db, p)).toEqual([]);
    expect(openCloneHolds(db, "AP-0001")).toEqual([]);
    expect(holdsNaming(db, "AP-0001")).toEqual([]);
    expect(releaseCloneHolds(db, { invoiceId: "AP-0001", by: "max", how: "test" }, NOW)).toEqual([]);
  });
});
