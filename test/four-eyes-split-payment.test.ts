// A bill cut into parts to one payee (24 Dec 2026). Four eyes weighed each payment alone, so EUR 28,000.00 as three
// payments under the EUR 10,000.00 threshold ran on one person's Face ID. A payment is now weighed with the payments to
// the same payee approved within the split window (ap.split_days, else 27 days, on Purser's clock) that did not have what
// the rule asks: two people for four eyes, two keys for the second key, a confirmation for the second channel.
// Breaks if a part runs on one signature, at decide() or at the execution guard; if a batch's line or another account
// name hides a part; or if parts two people signed count again. Test money only, no network.
import { describe, expect, it } from "vitest";
import { openDb, type DB } from "../src/db/open.js";
import { TERMS_SCHEMA, type Terms } from "../src/lib/terms.js";
import { setSystemDefaultAloneLimit } from "../src/policy/aloneLimit.js";
import { approveWithinLimit, beginExecution, createProposal, finishExecution, nextProposalId } from "../src/policy/approvals.js";
import { earlierRead, fourEyes, splitWarning } from "../src/policy/fourEyes.js";
import { ensureSecondChannelTables, secondChannelNeeded } from "../src/policy/secondChannel.js";
import { secondKeyReasons, type Paid } from "../src/policy/secondKey.js";
import { approvalSignatureRefusal } from "../src/policy/signedApproval.js";
import { twoPeopleWhy } from "../src/policy/usualAmount.js";
import { approveSigned, testPasskey } from "./support/signedApproval.js";

const NOW = new Date("2026-12-24T10:00:00Z");
const DAY = 86_400_000;
const set = (db: DB, key: string, value: string) => db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value, NOW.toISOString());
interface To { vendor?: string; ben?: string; last4?: string; kind?: string; currency?: string; at?: Date; action?: boolean; payout?: string }

function world(settings: Record<string, string> = { "approval.four_eyes_eur": "10000.00" }) {
  const db = openDb(":memory:");
  for (const [k, v] of Object.entries(settings)) set(db, k, v);
  testPasskey(db, "carla", new Date(NOW.getTime() - 60 * DAY));
  testPasskey(db, "tom", new Date(NOW.getTime() - 60 * DAY));
  const terms = (amount: string, o: To = {}) => {
    const at = o.at ?? NOW, vendor = o.vendor ?? "Kiel GmbH", id = nextProposalId(db);
    return { schema: TERMS_SCHEMA, kind: o.kind ?? "invoice_payment", proposal_id: id, expires_at: new Date(at.getTime() + 7_200_000).toISOString().replace(/\.\d{3}Z$/, "Z"), amount, currency: o.currency ?? "EUR",
      ...(o.action ? {} : { vendor, beneficiary_name: vendor, beneficiary_id: o.ben ?? "ben_kiel", iban_last4: o.last4 ?? "3000", bic: "COBADEFFXXX" }), invoice_no: `INV-${id}`, transfer_request_id: o.payout ?? `rq-${id}`, ...(o.action ? { action: "money_out", payee: vendor, upstream_sha256: "a".repeat(64) } : {}) } as unknown as Terms;
  };
  const pay = (amount: string, o: To = {}) => createProposal(db, { terms: terms(amount, o), createdBy: "treasury" }, o.at ?? NOW).proposal_id;
  const batch = (ids: string[]) => {
    const id = nextProposalId(db);
    const lines = ids.map((x) => { const r = row(db, x); return { proposal_id: x, kind: r.kind, terms_sha256: r.terms_sha256, terms: JSON.parse(r.terms_json) as unknown }; });
    createProposal(db, { terms: { schema: TERMS_SCHEMA, kind: "payment_batch", proposal_id: id, expires_at: "2026-12-24T12:00:00Z", count: String(ids.length), lines } as unknown as Terms, createdBy: "treasury" }, NOW);
    ids.forEach((x, i) => db.prepare("INSERT INTO batch_lines (batch_id, position, proposal_id, terms_sha256) VALUES (?, ?, ?, ?)").run(id, i, x, row(db, x).terms_sha256));
    return id;
  };
  return { db, pay, batch, sign: (id: string, who = "carla", at = NOW) => approveSigned(db, id, at, who) };
}
const row = (db: DB, id: string) => db.prepare("SELECT kind, terms_json, terms_sha256, status FROM proposals WHERE proposal_id = ?").get(id) as { kind: string; terms_json: string; terms_sha256: string; status: string };
const run = (db: DB, id: string) => { try { beginExecution(db, id, () => {}, NOW); return "runs"; } catch (e) { return (e as Error).message; } };

describe("four eyes and one bill cut into parts", () => {
  it("the third of three parts needs two people, at decide() and at the execution guard", () => {
    const { db, pay, sign } = world();
    const a = pay("4000.00"), b = pay("4000.00"), c = pay("4000.00");
    expect(sign(a)).toBe("APPROVED");
    expect(sign(b)).toBe("APPROVED");
    expect(sign(c)).toBe("PENDING_APPROVAL");
    expect(() => sign(c)).toThrow(/carla already approved/);
    expect(row(db, c).status).toBe("PENDING_APPROVAL");
    expect(twoPeopleWhy(db, row(db, c), undefined, NOW)).toBe("with 2 earlier payments to Kiel GmbH in the last 27 days (INV-P-0001 EUR 4,000.00, INV-P-0002 EUR 4,000.00) it comes to EUR 12,000.00, above the EUR 10,000.00 one person may approve");
    // The guard, over an approval written past decide(): one verifying signature is not two people.
    const sha = row(db, c).terms_sha256;
    db.prepare("INSERT INTO approvals (proposal_id, decision, approved_sha256, approver, method, typed_prefix, created_at) VALUES (?, 'APPROVED', ?, 'carla', 'passkey', ?, ?)").run(c, sha, sha.slice(0, 8), NOW.toISOString());
    db.prepare("UPDATE proposals SET status = 'APPROVED' WHERE proposal_id = ?").run(c);
    expect(approvalSignatureRefusal(db, c)).toMatch(/needs the passkey signatures of 2 different people/);
    expect(run(db, c)).toMatch(/needs the passkey signatures of 2 different people/);
    // The parts before it were within the threshold when they were signed, and stay so.
    expect(run(db, a)).toBe("runs");
    expect(run(db, b)).toBe("runs");
  });

  it("a list of what had been paid by the approval, as a later dossier gives it, takes nothing away: the third part still needs two people", () => {
    const { db, pay, sign } = world();
    const a = pay("4000.00"), b = pay("4000.00"), c = pay("4000.00");
    sign(a); sign(b);
    const paid = [{ ...JSON.parse(row(db, a).terms_json) as Paid, first_at: NOW.toISOString() }];
    for (const list of [[], paid]) expect(fourEyes(db, row(db, c), undefined, NOW, { paid: list })).toBe(true);
    // Only one that ran, or whose payout may be out, is not weighed with the others again.
    expect(fourEyes(db, row(db, c), undefined, NOW, { paid, ran: true })).toBe(false);
  });

  it("with a second person's signature the third part runs, and parts two people signed do not count again", () => {
    const { db, pay, sign } = world();
    const a = pay("9000.00"), b = pay("9000.00");
    expect(sign(a)).toBe("APPROVED");
    expect(sign(b)).toBe("PENDING_APPROVAL");
    expect(sign(b, "tom")).toBe("APPROVED");
    expect(run(db, b)).toBe("runs");
    // 9,000 by one person counts; the 9,000 two people signed does not.
    expect(sign(pay("900.00"))).toBe("APPROVED");
    expect(sign(pay("200.00"))).toBe("PENDING_APPROVAL");
  });

  it("a batch's line and a single payment to the same payee count together, both ways round", () => {
    const w = world();
    expect(w.sign(w.batch([w.pay("6000.00"), w.pay("1000.00", { vendor: "Other BV", ben: "ben_other", last4: "4444" })]))).toBe("APPROVED");
    expect(w.sign(w.pay("5000.00"))).toBe("PENDING_APPROVAL");
    const x = world();
    expect(x.sign(x.pay("6000.00"))).toBe("APPROVED");
    expect(x.sign(x.batch([x.pay("5000.00"), x.pay("10.00", { vendor: "Other BV", ben: "ben_other", last4: "4444" })]))).toBe("PENDING_APPROVAL");
  });

  it("a batch's line filed again for less counts at the larger first filing, which can still be tried again", () => {
    const bank = { vendor: "Other BV", ben: "ben_other", last4: "4444" };
    const first = (amount: string, o: To = {}) => {
      const w = world(), id = w.pay(amount, o);
      expect(w.sign(id)).toBe("APPROVED");
      beginExecution(w.db, id, () => {}, NOW);
      finishExecution(w.db, id, "FAILED", { error: "the balance could not be read" }, NOW);
      return { ...w, again: (a: string, x: To = o) => w.pay(a, { ...x, payout: `rq-${id}` }) };
    };
    // EUR 9,000.00, then the same payout for EUR 1,000.00 beside another bill of EUR 5,000.00: up to EUR 14,000.00 can go out.
    const w = first("9000.00"), over = w.batch([w.again("1000.00"), w.pay("5000.00")]);
    expect(splitWarning(w.db, row(w.db, over), "en", NOW)).toMatch(/^With 1 earlier payment to Kiel GmbH in the last 27 days \(INV-P-0001 EUR 9,000\.00\) it comes to EUR 14,000\.00, above/);
    expect(w.sign(over)).toBe("PENDING_APPROVAL");
    expect(w.sign(over, "tom")).toBe("APPROVED");
    // The same when the line now names another payee: the first filing would still pay the first one.
    const x = first("9000.00");
    expect(x.sign(x.batch([x.again("1000.00", bank), x.pay("5000.00")]))).toBe("PENDING_APPROVAL");
    // And for the second key and the second channel, which count the same way.
    const y = first("9000.00"), z = y.batch([y.again("1000.00"), y.pay("5000.00")]);
    ensureSecondChannelTables(y.db);
    set(y.db, "approval.second_channel_eur", "10000.00");
    expect(secondChannelNeeded(y.db, row(y.db, z), NOW)).toBe(true);
    // Honest: filed again for the same or more, a bill is one bill; and a smaller first filing adds nothing.
    for (const [one, two, other] of [["6000.00", "6000.00", "4000.00"], ["3000.00", "6000.00", "4000.00"], ["6000.00", "1000.00", "4000.00"]] as const) {
      const h = first(one);
      expect(h.sign(h.batch([h.again(two), h.pay(other)]))).toBe("APPROVED");
    }
  });

  it("the batch's own lines are never counted twice once it is signed", () => {
    const { db, pay, batch, sign } = world();
    const id = batch([pay("4000.00"), pay("5000.00")]);
    expect(sign(id)).toBe("APPROVED");
    expect(approvalSignatureRefusal(db, id)).toBeNull();
    expect(fourEyes(db, row(db, id), undefined, NOW)).toBe(false);
  });

  it("the same account under another name counts, and so does the same name with another account", () => {
    const { pay, sign } = world();
    expect(sign(pay("6000.00"))).toBe("APPROVED");
    expect(sign(pay("6000.00", { vendor: "Holding X BV", ben: "ben_2" }))).toBe("PENDING_APPROVAL");
    expect(sign(pay("6000.00", { vendor: "KIEL G.m.b.H.", ben: "ben_3", last4: "9999" }))).toBe("PENDING_APPROVAL");
    // Another payee is another payee.
    expect(sign(pay("6000.00", { vendor: "Bakker BV", ben: "ben_4", last4: "1111" }))).toBe("APPROVED");
  });

  it("a small bill in dollars holds nothing: an invoice without a euro value counts by its own number, as one alone does", () => {
    const { db, pay, sign } = world(), us = { vendor: "US Inc", ben: "ben_us", last4: "7777" };
    expect(sign(pay("20.00", { currency: "USD", ...us }))).toBe("APPROVED");
    expect(sign(pay("20.00", us))).toBe("APPROVED");
    expect(sign(pay("35.00", { currency: "USD", ...us }))).toBe("APPROVED");
    // Its number still counts: the parts of a large one need two people, in the words of their own currency.
    const big = pay("9950.00", { currency: "USD", ...us });
    expect(splitWarning(db, row(db, big), "en", NOW)).toBe("With 3 earlier payments to US Inc in the last 27 days (INV-P-0001 USD 20.00, INV-P-0002 EUR 20.00, INV-P-0003 USD 35.00) it comes to 10,025.00, other currencies counted as euros, above the EUR 10,000.00 one person may approve. Two people must sign.");
    expect(splitWarning(db, row(db, big), "nl", NOW)).toBe("Samen met 3 eerdere betalingen aan US Inc in de laatste 27 dagen (INV-P-0001 USD 20,00, INV-P-0002 EUR 20,00, INV-P-0003 USD 35,00) is dit 10.025,00, andere valuta geteld als euro, meer dan de EUR 10.000,00 die één persoon mag goedkeuren. Twee mensen moeten tekenen.");
    expect(sign(big)).toBe("PENDING_APPROVAL");
  });

  it("a payment on another rail that states no euro value still counts as over", () => {
    const w = world({}), us = { vendor: "US Inc", ben: "ben_us", last4: "7777" };
    expect(w.sign(w.pay("20.00", { currency: "USD", kind: "supplier_payment", ...us }))).toBe("APPROVED");
    set(w.db, "approval.four_eyes_eur", "10000.00");
    expect(w.sign(w.pay("20.00", us))).toBe("PENDING_APPROVAL");
  });

  it("a part whose time ran out counts while its payout may be out, and no longer once nothing of it is out", () => {
    const { db, pay, sign } = world();
    const a = pay("6000.00"), late = new Date(NOW.getTime() + 7_300_000);
    expect(sign(a)).toBe("APPROVED");
    beginExecution(db, a, () => {}, NOW);
    db.prepare("INSERT INTO invoices (invoice_no, vendor, amount, currency, due_date, iban_sha256, bic, doc_sha256, status) VALUES (?, 'Kiel GmbH', '6000.00', 'EUR', '2026-12-31', 'i', 'b', 'd', 'x')").run(`INV-${a}`);
    db.prepare("INSERT INTO transfers (request_id, invoice_no, amount, currency, method, fee_estimate, status, approval_sha256, updated_at) VALUES (?, ?, '6000.00', 'EUR', 'SWIFT', '0.00', 'SUBMITTING', ?, ?)").run(`rq-${a}`, `INV-${a}`, row(db, a).terms_sha256, NOW.toISOString());
    finishExecution(db, a, "FAILED", { error: "the answer was lost" }, NOW);
    expect(() => beginExecution(db, a, () => {}, late)).toThrow(/expired/);
    expect(row(db, a).status).toBe("EXPIRED");
    const b = pay("6000.00", { at: late });
    expect(sign(b, "carla", late)).toBe("PENDING_APPROVAL");
    expect(sign(b, "tom", late)).toBe("APPROVED");
    db.prepare("UPDATE transfers SET status = 'CANCELLED'").run();
    expect(sign(pay("6000.00", { at: late }), "carla", late)).toBe("APPROVED");
  });

  it("on every rail; only within the window", () => {
    const { db, pay, sign } = world();
    const old = new Date(NOW.getTime() - 28 * DAY);
    expect(sign(pay("9000.00", { at: old }), "carla", old)).toBe("APPROVED");
    expect(sign(pay("9000.00"))).toBe("APPROVED");
    expect(sign(pay("2000.00", { kind: "bank_file_payment" }))).toBe("PENDING_APPROVAL");
    set(db, "ap.split_days", "30");
    expect(fourEyes(db, row(db, pay("1.00", { vendor: "Kiel GmbH" })), undefined, NOW)).toBe(true);
  });

  it("code never approves alone what makes the parts too much for one person", () => {
    const { db, pay, sign } = world({ "approval.four_eyes_eur": "10000.00", "approval.anomaly_first_eur": "off", "approval.anomaly_new_payee_eur": "off", "approval.anomaly_multiple": "off" });
    setSystemDefaultAloneLimit(db, "500.00", NOW);
    expect(sign(pay("9800.00"))).toBe("APPROVED");
    const out = approveWithinLimit(db, { proposalId: pay("300.00"), limit: { currency: "EUR", amount: "500.00" }, rule: "test", agent: "payer" }, NOW);
    expect(out).toMatchObject({ ok: false, reason: expect.stringMatching(/needs two people's approval \(four eyes: with 1 earlier payment to Kiel GmbH/) });
  });

  it("one reading of the ledger answers for every payment that waits as a reading for each does", () => {
    const { db, pay, sign } = world(), other = { vendor: "Bakker BV", ben: "ben_4", last4: "1111" };
    sign(pay("6000.00"));
    const wait = [pay("5000.00"), pay("3000.00"), pay("9000.00", other), pay("100.00", { currency: "USD" })], seen = earlierRead();
    expect(wait.map((id) => fourEyes(db, row(db, id), undefined, NOW, { seen }))).toEqual(wait.map((id) => fourEyes(db, row(db, id), undefined, NOW)));
    expect(wait.map((id) => fourEyes(db, row(db, id), undefined, NOW, { seen }))).toEqual([true, false, false, false]);
  });

  it("with the threshold off nothing changes, and a single payment under it needs one person", () => {
    const off = world({});
    for (let i = 0; i < 3; i++) expect(off.sign(off.pay("9000.00"))).toBe("APPROVED");
    const on = world();
    expect(on.sign(on.pay("9999.99"))).toBe("APPROVED");
  });
});

describe("the second key and the second channel weigh the parts too", () => {
  it("the second key: the part that reaches its amount is high-risk; a part signed with both keys does not count", () => {
    const { db, pay, sign } = world({ "approval.second_key_eur": "10000.00" });
    const a = pay("6000.00");
    expect(secondKeyReasons(db, row(db, a), NOW)).toEqual([]);
    sign(a);
    const b = pay("6000.00");
    expect(secondKeyReasons(db, row(db, b), NOW)).toEqual(["amount at or above EUR 10000.00 together with earlier payments to this payee"]);
    expect(secondKeyReasons(db, row(db, a), NOW)).toEqual([]);
    db.prepare("UPDATE approvals SET approver = 'carla (passkey and security key)' WHERE proposal_id = ?").run(a);
    expect(secondKeyReasons(db, row(db, b), NOW)).toEqual([]);
  });

  it("the second channel: the part that reaches its amount needs the confirmation; a confirmed part does not count", () => {
    const { db, pay, sign } = world({ "approval.second_channel_eur": "10000.00" });
    const a = pay("6000.00");
    sign(a);
    expect(secondChannelNeeded(db, row(db, a))).toBe(false);
    const b = pay("6000.00");
    sign(b);
    expect(secondChannelNeeded(db, row(db, b))).toBe(true);
    expect(run(db, b)).toMatch(/second channel: .*needs|second channel: .*has none/);
    ensureSecondChannelTables(db);
    db.prepare("INSERT INTO second_channel_confirmations (nonce, proposal_id, terms_sha256, channel, credential_id, person, assertion_sha256, assertion_json, verified_at) VALUES ('n', ?, ?, 'person', 'c', 'tom', 's', '{}', 'x')").run(a, row(db, a).terms_sha256);
    expect(secondChannelNeeded(db, row(db, b))).toBe(false);
  });
});

describe("what the screen says before Face ID", () => {
  it("the earlier parts and the total, in English and Dutch; nothing when there is no earlier part", () => {
    const { db, pay, sign } = world();
    const a = pay("4000.00"), b = pay("7000.00");
    expect(splitWarning(db, row(db, a), "en", NOW)).toBeNull();
    sign(a);
    expect(splitWarning(db, row(db, b), "en", NOW)).toBe("With 1 earlier payment to Kiel GmbH in the last 27 days (INV-P-0001 EUR 4,000.00) it comes to EUR 11,000.00, above the EUR 10,000.00 one person may approve. Two people must sign.");
    expect(splitWarning(db, row(db, b), "nl", NOW)).toBe("Samen met 1 eerdere betaling aan Kiel GmbH in de laatste 27 dagen (INV-P-0001 EUR 4.000,00) is dit EUR 11.000,00, meer dan de EUR 10.000,00 die één persoon mag goedkeuren. Twee mensen moeten tekenen.");
  });

  it("a call the MCP firewall holds is shown by its payee's own name", () => {
    const { db, pay, sign } = world(), call = { kind: "mcp_firewall_call", action: true, vendor: "Acme Office Supplies BV" };
    sign(pay("6000.00", call));
    expect(splitWarning(db, row(db, pay("6000.00", call)), "en", NOW)).toMatch(/^With 1 earlier payment to Acme Office Supplies BV in the last 27 days/);
  });
});
