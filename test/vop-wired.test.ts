// Verification of Payee wired into the payables flow and the execution guard (round 7, docs/security/fraud-defense.md,
// src/policy/vop.ts vopBeforePaying, vopRefusal, vopProviderFromNames; src/ap/pay.ts payApInvoice). Refusals first:
// with payee.vop on, a payment the CFO signed with the passkey to an account whose payee's bank answered "no match" is
// refused by the execution guard and nothing reaches the bank (a batch line too); the payables flow asks the payee's
// bank before code decides, and an answer it cannot get (a provider that fails, an IBAN that is not the beneficiary's)
// records nothing, so the first payment holds; a stand-in's answer is recorded as a stand-in's. Then the one way
// through: a match, and a newer match after a no match, let the rules that were there before decide. Off (the default)
// changes nothing. Offline: the payee's bank is test/fakes/vop.ts or the in-memory FakePayeeNames.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ibanSha } from "../src/agents/invoice.js";
import { seedTreasury } from "../src/agents/euroBill.js";
import { FakePayeeNames, type PayeeNameVerifier } from "../src/airwallex/payeeName.js";
import { useDocStore } from "../src/ap/docStore.js";
import { ingestDocument, type InboxDeps } from "../src/ap/inbox.js";
import { payApInvoice } from "../src/ap/pay.js";
import type { Asker } from "../src/ap/read.js";
import { apInvoice } from "../src/ap/store.js";
import { openDb, type DB } from "../src/db/open.js";
import { permitTypedApprovals } from "../src/policy/typedApproval.js";
import { EngineHost, parserOnly } from "../src/engine/host.js";
import { standInBank } from "../src/engine/standInBank.js";
import { executeInvoicePayment } from "../src/executors/invoicePayment.js";
import { TERMS_SCHEMA, type Terms } from "../src/lib/terms.js";
import { beginExecution, createProposal, decide, nextProposalId } from "../src/policy/approvals.js";
import { askPayeeBankAgain, runVop, vopBeforePaying, vopFromAirwallex, vopHold, vopProviderFromNames, vopRefusal, VOP_KEY, VOP_NOT_POSSIBLE_KEY, type VopProvider } from "../src/policy/vop.js";
import { EN } from "./fakes/apInvoices.js";
import { FakeAirwallex } from "./fakes/airwallex.js";
import { pdfOf } from "./fakes/pdf.js";
import { FakeVop } from "./fakes/vop.js";
import { approveSigned } from "./support/signedApproval.js";

const set = (db: DB, key: string, value: string, now = new Date()) =>
  db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value, now.toISOString());
const status = (db: DB, id: string) => (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(id) as { status: string }).status;
const checks = (db: DB) => { try { return db.prepare("SELECT result, provider FROM vop_checks ORDER BY check_id").all() as { result: string; provider: string }[]; } catch { return []; } };

// ── The execution guard ──

const T0 = new Date("2026-12-21T09:00:00Z");
const at = (min: number) => new Date(T0.getTime() + min * 60_000);
const VENDOR = "Bergtex Textil GmbH";
const IBAN = "DE02100100100006820101";

function ledger(vop = "on"): DB {
  const db = permitTypedApprovals(openDb(":memory:"));
  if (vop) set(db, VOP_KEY, vop, T0);
  db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES ('ben_btx', ?, ?, ?, 'PBNKDEFFXXX', 'EUR', 'SWIFT')").run(VENDOR, IBAN.slice(-4), ibanSha(IBAN));
  return db;
}
/** A payment to the beneficiary, signed by the CFO's passkey (above any limit: no code approved it). */
function signedPayment(db: DB, amount = "18500.00"): string {
  const id = nextProposalId(db);
  const terms = { schema: TERMS_SCHEMA, kind: "invoice_payment", proposal_id: id, expires_at: at(600).toISOString().replace(/\.\d{3}Z$/, "Z"), amount, currency: "EUR", vendor: VENDOR, invoice_no: `BTX-${id}`, beneficiary_id: "ben_btx", iban_last4: IBAN.slice(-4), bic: "PBNKDEFFXXX" } as Terms;
  createProposal(db, { terms, createdBy: "treasury" }, at(1));
  approveSigned(db, id, at(1));
  return id;
}
const ask = (db: DB, holder: string, now = at(2)) => runVop(db, new FakeVop({ [IBAN]: { holder } }), { vendor: VENDOR, iban: IBAN, beneficiaryId: "ben_btx" }, "treasury", now);

describe("the execution guard, with payee.vop on", () => {
  it("refuses a payment the CFO signed when the payee's bank answered no match for the account, and records the block", async () => {
    const db = ledger();
    const id = signedPayment(db);
    await ask(db, "Jan Kowalski");
    expect(() => beginExecution(db, id, () => {}, at(3))).toThrow(`${id}: Verification of Payee: the payee's bank answered no match (V-0001, ${at(2).toISOString()}) for "${VENDOR}" and the account …0101`);
    expect(status(db, id)).toBe("APPROVED");
    expect(db.prepare("SELECT json_extract(payload_json, '$.check') AS c FROM audit_log WHERE subject = ? AND event = 'execution.blocked'").all(id)).toEqual([{ c: "payee_no_match" }]);
  });

  it("refuses it again after a payment to the account ran before: an account the bank no longer calls the supplier's is not paid", async () => {
    const db = ledger();
    db.prepare("UPDATE proposals SET status = 'EXECUTED' WHERE proposal_id = ?").run(signedPayment(db));
    const id = signedPayment(db, "200.00");
    await ask(db, "Jan Kowalski");
    expect(vopRefusal(db, JSON.parse((db.prepare("SELECT terms_json FROM proposals WHERE proposal_id = ?").get(id) as { terms_json: string }).terms_json) as Record<string, unknown>)).toMatch(/no match \(V-0001/);
    expect(() => beginExecution(db, id, () => {}, at(3))).toThrow(/Verification of Payee: the payee's bank answered no match/);
  });

  it("refuses a batch whose line pays such an account", async () => {
    const db = ledger();
    await ask(db, "Jan Kowalski");
    const line = { kind: "invoice_payment", terms: { vendor: VENDOR, beneficiary_id: "ben_btx", amount: "10.00", currency: "EUR" } };
    const other = { kind: "invoice_payment", terms: { vendor: "Someone Else GmbH", beneficiary_id: "ben_none", amount: "10.00", currency: "EUR" } };
    expect(vopRefusal(db, { kind: "payment_batch", lines: [other, line] })).toMatch(/no match \(V-0001/);
    expect(vopRefusal(db, { kind: "payment_batch", lines: [other] })).toBeNull();
  });

  it("a newer not possible (under hold and under allow), unreadable or close match answer does not lift a no match: only a match does", async () => {
    const db = ledger();
    const id = signedPayment(db);
    await ask(db, "Jan Kowalski");
    const after = (bank: FakeVop, min: number) => runVop(db, bank, { vendor: VENDOR, iban: IBAN, beneficiaryId: "ben_btx" }, "treasury", at(min));
    await after(new FakeVop({ [IBAN]: { holder: VENDOR, reachable: false } }), 3);
    expect(() => beginExecution(db, id, () => {}, at(4))).toThrow(/Verification of Payee: the payee's bank answered no match \(V-0001/);
    set(db, VOP_NOT_POSSIBLE_KEY, "allow", at(4));
    expect(() => beginExecution(db, id, () => {}, at(5))).toThrow(/answered no match \(V-0001/);
    await after(new FakeVop({}, { result: "match", providerRef: "not; readable" }), 6);
    expect(checks(db).at(-1)).toEqual({ result: "not_possible", provider: "fake" });
    expect(() => beginExecution(db, id, () => {}, at(7))).toThrow(/answered no match \(V-0001/);
    await after(new FakeVop({ [IBAN]: { holder: "Bergtex Textil Handels GmbH & Co. KG" } }), 8);
    expect(checks(db).at(-1)).toEqual({ result: "close_match", provider: "fake" });
    expect(() => beginExecution(db, id, () => {}, at(9))).toThrow(/answered no match \(V-0001/);
    expect(status(db, id)).toBe("APPROVED");
    await after(new FakeVop({ [IBAN]: { holder: VENDOR } }), 10);
    beginExecution(db, id, () => {}, at(11));
    expect(status(db, id)).toBe("EXECUTING");
  });

  it("a newer match lifts it; a close match or not possible does not refuse here (they hold code's approval: vopHold)", async () => {
    const db = ledger();
    const id = signedPayment(db);
    await ask(db, "Jan Kowalski");
    await ask(db, VENDOR, at(3));
    beginExecution(db, id, () => {}, at(4));
    expect(status(db, id)).toBe("EXECUTING");
    const close = ledger();
    const cid = signedPayment(close);
    await ask(close, "Bergtex Textil Handels GmbH & Co. KG");
    beginExecution(close, cid, () => {}, at(4));
    expect(status(close, cid)).toBe("EXECUTING");
  });

  it("off (the default), a no match on record refuses nothing here, as before", async () => {
    const db = ledger("");
    const id = signedPayment(db);
    await ask(db, "Jan Kowalski");
    beginExecution(db, id, () => {}, at(3));
    expect(status(db, id)).toBe("EXECUTING");
  });
});

describe("after a no match (second review, B4)", () => {
  it("the hold says a signature will not pay it, and so does the guard's refusal", async () => {
    const db = ledger();
    await ask(db, "Jan Kowalski");
    const id = nextProposalId(db);
    const terms = { schema: TERMS_SCHEMA, kind: "supplier_payment", proposal_id: id, expires_at: at(600).toISOString().replace(/\.\d{3}Z$/, "Z"), amount: "900.00", currency: "EUR", vendor: VENDOR, beneficiary_name: VENDOR, beneficiary_id: "ben_btx" } as Terms;
    createProposal(db, { terms, createdBy: "treasury" }, at(1));
    const p = db.prepare("SELECT kind, terms_json FROM proposals WHERE proposal_id = ?").get(id) as { kind: string; terms_json: string };
    expect(vopHold(db, p, at(3))).toMatch(/no match \(V-0001\).*a signature will not pay it while this answer stands .*a person asks the payee's bank again \(the payables page's "ask the bank again"/);
    expect(vopHold(db, p, at(3))).not.toMatch(/askPayeeBankAgain|[a-z][A-Z]\w+\(/);
    expect(vopHold(db, p, at(3))).not.toMatch(/the CFO decides/);
    const signed = signedPayment(db);
    expect(() => beginExecution(db, signed, () => {}, at(3))).toThrow(/a signature will not pay it while this answer stands/);
  });

  it("only a person asks the payee's bank again: an agent is refused and recorded, and the bank is not asked", async () => {
    const db = ledger();
    await ask(db, "Jan Kowalski");
    const bank = new FakeVop({ [IBAN]: { holder: VENDOR } });
    for (const agent of ["treasury", "payer", "model"] as const) {
      await expect(askPayeeBankAgain(db, bank, { beneficiaryId: "ben_btx", iban: IBAN, person: "max" }, agent as never, at(3))).rejects.toThrow(/only a person asks the payee's bank again/);
    }
    expect(bank.asked).toEqual([]);
    expect(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'vop.ask_again_refused'").get()).toEqual({ n: 3 });
    // Another account than the beneficiary's on file is never asked in its place.
    await expect(askPayeeBankAgain(db, bank, { beneficiaryId: "ben_btx", iban: "DE89370400440532013000", person: "max" }, "human", at(3))).rejects.toThrow(/nothing was asked/);
    expect(bank.asked).toEqual([]);
  });

  it("a person's new question, answered with a match, lets the signed payment run; audited", async () => {
    const db = ledger();
    const id = signedPayment(db);
    await ask(db, "Jan Kowalski");
    expect(() => beginExecution(db, id, () => {}, at(3))).toThrow(/no match/);
    const row = await askPayeeBankAgain(db, new FakeVop({ [IBAN]: { holder: VENDOR } }), { beneficiaryId: "ben_btx", iban: IBAN, person: "max" }, "human", at(4));
    expect(row).toMatchObject({ result: "match", checked_by: "human" });
    expect(db.prepare("SELECT json_extract(payload_json, '$.by') AS by FROM audit_log WHERE event = 'vop.asked_again'").get()).toEqual({ by: "max" });
    beginExecution(db, id, () => {}, at(5));
    expect(status(db, id)).toBe("EXECUTING");
  });
});

// ── Asking before code decides ──

describe("vopBeforePaying", () => {
  const filed = (db: DB) => {
    const id = nextProposalId(db);
    const terms = { schema: TERMS_SCHEMA, kind: "supplier_payment", proposal_id: id, expires_at: at(600).toISOString().replace(/\.\d{3}Z$/, "Z"), amount: "900.00", currency: "EUR", vendor: VENDOR, beneficiary_name: VENDOR, beneficiary_id: "ben_btx" } as Terms;
    createProposal(db, { terms, createdBy: "treasury" }, at(1));
    return id;
  };

  it("refuses an IBAN that is not the beneficiary's on file and asks nothing (the invoice's account is never checked in its place)", async () => {
    const db = ledger();
    const bank = new FakeVop({ DE89370400440532013000: { holder: VENDOR } });
    await expect(vopBeforePaying(db, bank, { proposalId: filed(db), iban: "DE89370400440532013000" }, "treasury", at(2))).rejects.toThrow(/is not Bergtex Textil GmbH's beneficiary ben_btx on file; nothing was asked/);
    expect(bank.asked).toEqual([]);
    expect(checks(db)).toEqual([]);
  });

  it("asks the first payment to an account once, records the answer, and asks no more while it is current", async () => {
    const db = ledger();
    const bank = new FakeVop({ [IBAN]: { holder: VENDOR } });
    const first = filed(db);
    expect(await vopBeforePaying(db, bank, { proposalId: first, iban: "de02 1001 0010 0006 8201 01" }, "treasury", at(2))).toMatchObject({ result: "match", provider: "fake", account_last4: "0101" });
    expect(await vopBeforePaying(db, bank, { proposalId: filed(db), iban: IBAN }, "treasury", at(3))).toBeNull();
    expect(bank.asked).toEqual([{ name: VENDOR, iban: IBAN, bic: null }]);
  });

  it("asks nothing with the policy off, or once the account was paid", async () => {
    const off = ledger("");
    const bank = new FakeVop({ [IBAN]: { holder: VENDOR } });
    expect(await vopBeforePaying(off, bank, { proposalId: filed(off), iban: IBAN }, "treasury", at(2))).toBeNull();
    const paid = ledger();
    markPaid(paid);
    expect(await vopBeforePaying(paid, bank, { proposalId: filed(paid), iban: IBAN }, "treasury", at(2))).toBeNull();
    expect(bank.asked).toEqual([]);
  });
});
/** A payment to the account that ran before. */
function markPaid(db: DB): void {
  const id = nextProposalId(db);
  const terms = { schema: TERMS_SCHEMA, kind: "invoice_payment", proposal_id: id, expires_at: at(600).toISOString().replace(/\.\d{3}Z$/, "Z"), amount: "10.00", currency: "EUR", vendor: VENDOR, invoice_no: "OLD-1", beneficiary_id: "ben_btx", iban_last4: IBAN.slice(-4), bic: "PBNKDEFFXXX" } as Terms;
  createProposal(db, { terms, createdBy: "treasury" }, at(0));
  db.prepare("UPDATE proposals SET status = 'EXECUTED' WHERE proposal_id = ?").run(id);
}

// ── The provider on Airwallex's account verification ──

describe("vopProviderFromNames", () => {
  /** The in-memory bank as if Airwallex answered (its source "airwallex"), for the mapping. */
  const asAirwallex = (names: FakePayeeNames): PayeeNameVerifier => ({ source: "airwallex", verifyAccount: (a) => names.verifyAccount(a) });

  it("a stand-in's answer is never the payee's bank's: recorded as not possible, never a match (fifth review, item 3)", async () => {
    const names = new FakePayeeNames();
    names.accounts.set(IBAN, { name: "Bergtex Textil GmbH", entity: "COMPANY", bank: "Postbank" });
    const p = vopProviderFromNames(names);
    expect(await p.verify({ name: VENDOR, iban: IBAN, bic: null })).toMatchObject({ result: "not_possible", reason: "BANK_NOT_ASKED" });
    expect(p.id).toBe("stand-in");
    // A verifier that falls back to a stand-in after it was asked (the engine's, with no gateway) is read after the call.
    const fallback = { source: "airwallex" as "airwallex" | "stand-in", async verifyAccount(a: Parameters<PayeeNameVerifier["verifyAccount"]>[0]) { this.source = "stand-in"; return names.verifyAccount(a); } };
    const q = vopProviderFromNames(fallback);
    expect(await q.verify({ name: VENDOR, iban: IBAN, bic: null })).toMatchObject({ result: "not_possible" });
    expect(q.id).toBe("stand-in");
    // So a no match on record stands: the stand-in's question lifts nothing.
    const db = ledger();
    const id = signedPayment(db);
    await ask(db, "Jan Kowalski");
    await runVop(db, q, { vendor: VENDOR, iban: IBAN, beneficiaryId: "ben_btx" }, "treasury", at(3));
    expect(() => beginExecution(db, id, () => {}, at(4))).toThrow(/answered no match \(V-0001/);
  });

  it("reads Airwallex's answer as the EPC outcomes", async () => {
    const names = new FakePayeeNames();
    names.accounts.set(IBAN, { name: "Bergtex Textil GmbH", entity: "COMPANY", bank: "Postbank" });
    names.accounts.set("DE89370400440532013000", { name: "Bergtex Textil Handels GmbH", entity: "COMPANY", bank: "Commerzbank" });
    names.accounts.set("DE75512108001245126199", { name: "Jan Kowalski", entity: "PERSONAL", bank: "Bank" });
    const p = vopProviderFromNames(asAirwallex(names));
    expect(p.id).toBe("airwallex");
    expect(await p.verify({ name: VENDOR, iban: IBAN, bic: null })).toMatchObject({ result: "match" });
    expect(await p.verify({ name: "Bergtex Textil", iban: "DE89370400440532013000", bic: null })).toMatchObject({ result: "close_match", matchedName: "Bergtex Textil Handels GmbH" });
    expect(await p.verify({ name: VENDOR, iban: "DE75512108001245126199", bic: null })).toMatchObject({ result: "no_match" });
    expect(await p.verify({ name: VENDOR, iban: "DE44500105175407324931", bic: null })).toMatchObject({ result: "no_match", reason: "ACCOUNT_INVALID" });
    names.nextCode = "EXTERNAL_SERVICE_UNAVAILABLE";
    expect(await p.verify({ name: VENDOR, iban: IBAN, bic: null })).toMatchObject({ result: "not_possible", reason: "EXTERNAL_SERVICE_UNAVAILABLE" });
    // The provider's reference never carries the IBAN or the name.
    const ref = ((await p.verify({ name: VENDOR, iban: IBAN, bic: null })) as { providerRef: string }).providerRef;
    expect(ref).toMatch(/^airwallex:[0-9a-f]{24}$/);
  });
});

describe("a stand-in's not possible is no answer (sixth review, item 1)", () => {
  /** A first payment filed (not signed): what code may approve alone. */
  const filedFirst = (db: DB) => {
    const id = nextProposalId(db);
    const terms = { schema: TERMS_SCHEMA, kind: "supplier_payment", proposal_id: id, expires_at: at(600).toISOString().replace(/\.\d{3}Z$/, "Z"), amount: "900.00", currency: "EUR", vendor: VENDOR, beneficiary_name: VENDOR, beneficiary_id: "ben_btx" } as Terms;
    createProposal(db, { terms, createdBy: "treasury" }, at(1));
    return { id, row: db.prepare("SELECT kind, terms_json FROM proposals WHERE proposal_id = ?").get(id) as { kind: string; terms_json: string } };
  };
  const names = () => { const n = new FakePayeeNames(); n.accounts.set(IBAN, { name: VENDOR, entity: "COMPANY", bank: "Postbank" }); return n; };
  /** Airwallex's verifier as the engine wires it: it answers, or falls back to a stand-in (switched off, missing, an error). */
  const engineVerifier = (n: FakePayeeNames, works: () => boolean) => ({ source: "stand-in" as "airwallex" | "stand-in", async verifyAccount(a: Parameters<PayeeNameVerifier["verifyAccount"]>[0]) { this.source = works() ? "airwallex" : "stand-in"; return n.verifyAccount(a); } });

  for (const why of ["a stand-in (no gateway, Airwallex switched off)", "a failed call that fell back"] as const) {
    it(`${why}: held under "allow" too, and the bank is asked again next time`, async () => {
      const db = ledger();
      set(db, VOP_NOT_POSSIBLE_KEY, "allow", T0);
      const provider = why.startsWith("a stand-in") ? vopProviderFromNames(names()) : vopProviderFromNames(engineVerifier(names(), () => false));
      const { id, row: p } = filedFirst(db);
      expect(await vopBeforePaying(db, provider, { proposalId: id, iban: IBAN }, "treasury", at(2))).toMatchObject({ result: "not_possible", reason: "BANK_NOT_ASKED", provider: "stand-in" });
      expect(vopHold(db, p, at(3))).toMatch(/the payee's bank was not asked/);
      // Next time it is asked again, not taken as answered.
      expect(await vopBeforePaying(db, provider, { proposalId: id, iban: IBAN }, "treasury", at(4))).not.toBeNull();
    });
  }

  it("an older real match, then a row where the bank was not asked: the match stands while current, then the payment holds as not asked (seventh review, item 3)", async () => {
    const db = ledger();
    set(db, VOP_NOT_POSSIBLE_KEY, "allow", T0);
    const { id, row: p } = filedFirst(db);
    await vopBeforePaying(db, new FakeVop({ [IBAN]: { holder: VENDOR } }), { proposalId: id, iban: IBAN }, "treasury", at(2));
    await runVop(db, vopProviderFromNames(names()), { vendor: VENDOR, iban: IBAN, beneficiaryId: "ben_btx" }, "treasury", at(3));
    expect(vopHold(db, p, at(4))).toBeNull();
    const later = new Date(at(2).getTime() + 25 * 3_600_000);
    expect(vopHold(db, p, later)).toMatch(/the payee's bank was not asked \(V-0002/);
    // And it is asked again.
    expect(await vopBeforePaying(db, new FakeVop({ [IBAN]: { holder: VENDOR } }), { proposalId: id, iban: IBAN }, "treasury", later)).toMatchObject({ result: "match" });
  });

  it("the gateway back: Airwallex's own answer counts again", async () => {
    const db = ledger();
    set(db, VOP_NOT_POSSIBLE_KEY, "allow", T0);
    let up = false;
    const provider = vopProviderFromNames(engineVerifier(names(), () => up));
    const { id, row: p } = filedFirst(db);
    await vopBeforePaying(db, provider, { proposalId: id, iban: IBAN }, "treasury", at(2));
    expect(vopHold(db, p, at(3))).toMatch(/not asked/);
    up = true;
    expect(await vopBeforePaying(db, provider, { proposalId: id, iban: IBAN }, "treasury", at(4))).toMatchObject({ result: "match", provider: "airwallex" });
    expect(vopHold(db, p, at(5))).toBeNull();
  });

  it("a real bank's \"cannot verify\" under \"allow\" still passes, as the CFO allowed", async () => {
    const db = ledger();
    set(db, VOP_NOT_POSSIBLE_KEY, "allow", T0);
    const { id, row: p } = filedFirst(db);
    await vopBeforePaying(db, new FakeVop({}, { result: "not_possible", reason: "CANNOT_VERIFY", providerRef: "r-cv" }), { proposalId: id, iban: IBAN }, "treasury", at(2));
    expect(vopHold(db, p, at(3))).toBeNull();
    set(db, VOP_NOT_POSSIBLE_KEY, "hold", T0);
    expect(vopHold(db, p, at(3))).toMatch(/verification check not possible/);
  });
});

describe("\"allow\" passes only the bank's real \"cannot verify\" (seventh review, item 1)", () => {
  const filedFirst = (db: DB) => {
    const id = nextProposalId(db);
    const terms = { schema: TERMS_SCHEMA, kind: "supplier_payment", proposal_id: id, expires_at: at(600).toISOString().replace(/\.\d{3}Z$/, "Z"), amount: "900.00", currency: "EUR", vendor: VENDOR, beneficiary_name: VENDOR, beneficiary_id: "ben_btx" } as Terms;
    createProposal(db, { terms, createdBy: "treasury" }, at(1));
    return { id, row: db.prepare("SELECT kind, terms_json FROM proposals WHERE proposal_id = ?").get(id) as { kind: string; terms_json: string } };
  };
  /** Airwallex answering exactly this, through the gateway (source airwallex). */
  const answering = (c: { code: string; match: string | null; resolvedName: string | null }): VopProvider => vopProviderFromNames({ source: "airwallex", verifyAccount: async () => ({ ...c, resolvedBank: null }) });
  const underAllow = async (provider: VopProvider) => {
    const db = ledger();
    set(db, VOP_NOT_POSSIBLE_KEY, "allow", T0);
    const { id, row: p } = filedFirst(db);
    const rec = await vopBeforePaying(db, provider, { proposalId: id, iban: IBAN }, "treasury", at(2));
    return { db, id, rec, hold: vopHold(db, p, at(3)) };
  };

  for (const c of [
    { code: "VERIFIED", match: "FULL_MATCH_INCORRECT_TYPE", resolvedName: "Bergtex Textil GmbH" },
    { code: "VERIFIED", match: "PARTIAL_MATCH_INCORRECT_TYPE", resolvedName: "Bergtex Textil" },
    { code: "VERIFIED", match: null, resolvedName: null },
    { code: "VERIFIED", match: "PARTIAL_MATCH", resolvedName: null },
    { code: "SOMETHING_NEW", match: null, resolvedName: null },
  ]) {
    it(`${c.code}${c.match ? ` ${c.match}` : ""}${c.resolvedName === null ? " (no name)" : ""}: held for the CFO under "allow" too`, async () => {
      const { hold } = await underAllow(answering(c));
      expect(hold).toMatch(/Verification of Payee/);
    });
  }

  it("an unreadable answer: held under \"allow\" too", async () => {
    const { hold } = await underAllow(new FakeVop({}, { result: "match", providerRef: "not; readable" }));
    expect(hold).toMatch(/Verification of Payee/);
  });

  it("EXTERNAL_SERVICE_UNAVAILABLE is no answer: held under \"allow\", and the bank is asked again", async () => {
    const provider = answering({ code: "EXTERNAL_SERVICE_UNAVAILABLE", match: null, resolvedName: null });
    const { db, id, hold } = await underAllow(provider);
    expect(hold).toMatch(/Verification of Payee/);
    expect(await vopBeforePaying(db, provider, { proposalId: id, iban: IBAN }, "treasury", at(4))).not.toBeNull();
  });

  it("CANNOT_VERIFY, the bank's own \"cannot verify\": passes under \"allow\", held under \"hold\"", async () => {
    const { db, hold, id } = await underAllow(answering({ code: "CANNOT_VERIFY", match: null, resolvedName: null }));
    expect(hold).toBeNull();
    set(db, VOP_NOT_POSSIBLE_KEY, "hold", T0);
    const p = db.prepare("SELECT kind, terms_json FROM proposals WHERE proposal_id = ?").get(id) as { kind: string; terms_json: string };
    expect(vopHold(db, p, at(3))).toMatch(/verification check not possible/);
  });
});

describe("eighth review: odd rows and answers", () => {
  const filedFirst = (db: DB) => {
    const id = nextProposalId(db);
    const terms = { schema: TERMS_SCHEMA, kind: "supplier_payment", proposal_id: id, expires_at: at(600).toISOString().replace(/\.\d{3}Z$/, "Z"), amount: "900.00", currency: "EUR", vendor: VENDOR, beneficiary_name: VENDOR, beneficiary_id: "ben_btx" } as Terms;
    createProposal(db, { terms, createdBy: "treasury" }, at(1));
    return { id, row: db.prepare("SELECT kind, terms_json FROM proposals WHERE proposal_id = ?").get(id) as { kind: string; terms_json: string } };
  };
  const insert = (db: DB, r: { id: string; result: string; reason: string | null; provider?: string; min: number }) => {
    db.exec("CREATE TABLE IF NOT EXISTS vop_checks (check_id TEXT PRIMARY KEY, vendor TEXT NOT NULL, account_sha256 TEXT NOT NULL, account_last4 TEXT NOT NULL, result TEXT NOT NULL, matched_name TEXT, reason TEXT, provider TEXT NOT NULL, provider_ref TEXT NOT NULL, checked_by TEXT NOT NULL, checked_at TEXT NOT NULL)");
    db.prepare("INSERT INTO vop_checks (check_id, vendor, account_sha256, account_last4, result, matched_name, reason, provider, provider_ref, checked_by, checked_at) VALUES (?, ?, ?, '0101', ?, NULL, ?, ?, 'r', 'treasury', ?)")
      .run(r.id, VENDOR, ibanSha(IBAN), r.result, r.reason, r.provider ?? "airwallex", at(r.min).toISOString());
  };

  it("1: a no match with an odd reason is never taken for a row where the bank was not asked: the guard refuses it", () => {
    for (const reason of ["EXTERNAL_SERVICE_UNAVAILABLE", "BANK_NOT_ASKED"]) {
      const db = ledger();
      const id = signedPayment(db);
      insert(db, { id: "V-0001", result: "no_match", reason, min: 2 });
      expect(() => beginExecution(db, id, () => {}, at(3)), reason).toThrow(/answered no match \(V-0001/);
    }
  });

  it("1b: a match (or a close match) that says the bank was not asked is no answer: it holds, and never lifts a no match", () => {
    for (const reason of ["EXTERNAL_SERVICE_UNAVAILABLE", "BANK_NOT_ASKED"]) for (const result of ["match", "close_match"]) {
      const db = ledger();
      const { row: p } = filedFirst(db);
      insert(db, { id: "V-0001", result, reason, min: 2 });
      expect(vopHold(db, p, at(3)), `${result} ${reason}`).toMatch(/so there is no answer|did not answer/);
      const paid = ledger();
      const id = signedPayment(paid);
      insert(paid, { id: "V-0001", result: "no_match", reason: null, min: 2 });
      insert(paid, { id: "V-0002", result, reason, min: 3 });
      expect(() => beginExecution(paid, id, () => {}, at(4)), `${result} ${reason}`).toThrow(/answered no match \(V-0001/);
    }
  });

  it("2: \"cannot verify\" only from the answer's own code, never against a name result", async () => {
    expect(vopFromAirwallex({ code: "VERIFIED", match: "CANNOT_VERIFY", resolvedName: null, resolvedBank: null }, "r")).toMatchObject({ result: "not_possible" });
    expect(vopFromAirwallex({ code: "VERIFIED", match: "CANNOT_VERIFY", resolvedName: null, resolvedBank: null }, "r").reason).not.toBe("CANNOT_VERIFY");
    expect(vopFromAirwallex({ code: "CANNOT_VERIFY", match: "NOT_MATCHED", resolvedName: null, resolvedBank: null }, "r")).toMatchObject({ result: "no_match" });
    expect(vopFromAirwallex({ code: "CANNOT_VERIFY", match: "FULL_MATCH", resolvedName: null, resolvedBank: null }, "r").reason).not.toBe("CANNOT_VERIFY");
    // Both hold under "allow".
    for (const c of [{ code: "VERIFIED", match: "CANNOT_VERIFY" }, { code: "CANNOT_VERIFY", match: "NOT_MATCHED" }]) {
      const db = ledger();
      set(db, VOP_NOT_POSSIBLE_KEY, "allow", T0);
      const { id, row: p } = filedFirst(db);
      await vopBeforePaying(db, vopProviderFromNames({ source: "airwallex", verifyAccount: async () => ({ ...c, resolvedName: null, resolvedBank: null }) }), { proposalId: id, iban: IBAN }, "treasury", at(2));
      expect(vopHold(db, p, at(3)), `${c.code} ${c.match}`).toMatch(/Verification of Payee/);
    }
  });

  it("3: old rows under \"allow\" (reason null, or VERIFIED) are held", () => {
    for (const reason of [null, "VERIFIED"]) {
      const db = ledger();
      set(db, VOP_NOT_POSSIBLE_KEY, "allow", T0);
      const { row: p } = filedFirst(db);
      insert(db, { id: "V-0001", result: "not_possible", reason, min: 2 });
      expect(vopHold(db, p, at(3)), String(reason)).toMatch(/no usable answer from the payee's bank/);
    }
  });

  it("4: EXTERNAL_SERVICE_UNAVAILABLE is said as the payee's bank service not answering: try again later", async () => {
    const db = ledger();
    const { id, row: p } = filedFirst(db);
    await vopBeforePaying(db, vopProviderFromNames({ source: "airwallex", verifyAccount: async () => ({ code: "EXTERNAL_SERVICE_UNAVAILABLE", match: null, resolvedName: null, resolvedBank: null }) }), { proposalId: id, iban: IBAN }, "treasury", at(2));
    expect(vopHold(db, p, at(3))).toMatch(/the payee's bank service did not answer \(V-0001\): try again later/);
  });

  it("4: the ask-again route says the payee's bank service did not answer, try again later; nothing changed", async () => {
    const db = permitTypedApprovals(openDb(":memory:"));
    useDocStore(db, { put: (sha) => `mem:${sha}`, get: () => Buffer.alloc(0) });
    const bank = standInBank({ load: () => null, save: () => {} });
    const host = new EngineHost({ db, reader: parserOnly, rails: { rail: bank, sim: bank }, rp: { rpId: "x.invalid", origin: "https://x.invalid" }, company: { name: "Ask Co", lang: "en" }, vault: null, feed: null,
      payeeVerifier: () => ({ source: "airwallex", verifyAccount: async () => ({ code: "EXTERNAL_SERVICE_UNAVAILABLE", match: null, resolvedName: null, resolvedBank: null }) }) });
    await host.seed();
    const ben = db.prepare("SELECT beneficiary_id FROM beneficiaries WHERE name = 'Bergtex Textil GmbH' AND status = 'ACTIVE'").get() as { beneficiary_id: string };
    const r = await host.askPayeeBank({ person: "Test Owner", beneficiary_id: ben.beneficiary_id, iban: "DE89 3704 0044 0532 0130 00" });
    expect(r).toMatchObject({ ok: false });
    expect(r.ok ? "" : r.reason).toMatch(/the payee's bank service did not answer \(V-\d+\): try again later; nothing changed/);
  });
});

// ── In the payables flow ──

describe("payApInvoice with payee.vop on", () => {
  const now = new Date();
  const parserOnly: Asker = { ask: async (_a, fallback) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as Asker;
  let dir: string;
  let db: DB;
  let awx: FakeAirwallex;
  let deps: InboxDeps;
  beforeEach(async () => {
    dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "vop-wired-"));
    db = permitTypedApprovals(openDb(":memory:"));
    awx = new FakeAirwallex();
    await seedTreasury(db, awx, awx);
    set(db, VOP_KEY, "on");
    deps = { dir, reader: parserOnly, now: () => now };
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));
  const add = async () => {
    const out = await ingestDocument(db, deps, { bytes: await pdfOf(EN), filename: "invoice.pdf", source: "upload" });
    if (out.kind !== "invoice") throw new Error(out.kind);
    return out.invoice.id;
  };
  const approve = (id: string) => {
    const p = db.prepare("SELECT terms_sha256 FROM proposals WHERE proposal_id = ?").get(id) as { terms_sha256: string };
    decide(db, { proposalId: id, decision: "APPROVED", typedPrefix: p.terms_sha256.slice(0, 8), approver: "cfo", method: "cli" }, now);
  };
  const ON_FILE = "DE89370400440532013000";

  it("asks the payee's bank with the invoice's IBAN; a no match is never paid, even after the CFO approves", async () => {
    const id = await add();
    const bank = new FakeVop({ [ON_FILE]: { holder: "Jan Kowalski" } });
    const out = await payApInvoice(db, awx, id, now, undefined, { vop: bank });
    if (out.kind !== "proposed") throw new Error(out.reason);
    expect(bank.asked).toEqual([{ name: VENDOR, iban: ON_FILE, bic: "COBADEFFXXX" }]);
    expect(checks(db)).toEqual([{ result: "no_match", provider: "fake" }]);
    expect(apInvoice(db, id)!.status).toBe("waiting_cfo");
    approve(out.proposal.proposal_id);
    await expect(executeInvoicePayment(db, awx, awx, out.proposal.proposal_id)).rejects.toThrow(/Verification of Payee: the payee's bank answered no match/);
    expect(awx.transfers).toHaveLength(0);
  });

  it("a provider that fails records nothing (with VoP on, the first payment then holds) and says so in the audit log", async () => {
    const id = await add();
    const failing: VopProvider = { id: "down", verify: async () => { throw new Error("connect ECONNREFUSED"); } };
    const out = await payApInvoice(db, awx, id, now, undefined, { vop: failing });
    if (out.kind !== "proposed") throw new Error(out.reason);
    expect(checks(db)).toEqual([]);
    expect(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'vop.not_asked'").get()).toEqual({ n: 1 });
  });

  it("null asks nothing; a match is recorded and the CFO's approval then runs as before", async () => {
    const quiet = await add();
    const out0 = await payApInvoice(db, awx, quiet, now, undefined, { vop: null });
    if (out0.kind !== "proposed") throw new Error(out0.reason);
    expect(checks(db)).toEqual([]);
    const bank = new FakeVop({ [ON_FILE]: { holder: VENDOR } });
    expect(await vopBeforePaying(db, bank, { proposalId: out0.proposal.proposal_id, iban: ON_FILE }, "treasury", now)).toMatchObject({ result: "match" });
    approve(out0.proposal.proposal_id);
    await executeInvoicePayment(db, awx, awx, out0.proposal.proposal_id);
    expect(awx.transfers).toHaveLength(1);
  });
});
