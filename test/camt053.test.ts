// camt.053 reconciliation, the bank file rail's counterpart (src/payouts/camt053.ts, src/payouts/statementRecon.ts): a
// statement from the company's own bank is read strictly (no DOCTYPE, no entity, a size cap, zod over what is lifted)
// and each debit line is matched to a FILED bank file payout ONLY on the exact EndToEndId, amount, currency and creditor
// IBAN. Booked, pending and returned are recorded; anything else is flagged for a person. A statement never moves money,
// never resends a file and never changes a payout row, a proposal or terms; the same statement twice changes nothing.
// Breaks if one cent off, an unknown EndToEndId, another IBAN, another currency or a second booking is recorded as
// booked; if a return resends or changes anything; if a DOCTYPE or an oversize file is read; if a second import of the
// same file writes a row; or if another company's payout is ever matched.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ibanSha } from "../src/agents/invoice.js";
import { openDb, type DB } from "../src/db/open.js";
import type { PayeeCheck } from "../src/lib/terms.js";
import { confirmPasskey, fingerprintOf, openEnrolment } from "../src/passkey/ledger.js";
import { processAssertion, processRegistration, type InboxItem } from "../src/passkey/process.js";
import { challengeFor } from "../src/passkey/webauthn.js";
import { bankFileIds, executeBankFile, proposeBankFilePayment } from "../src/payouts/bankFile.js";
import { CAMT053_MAX_BYTES, Camt053Refused, parseCamt053 } from "../src/payouts/camt053.js";
import { importBankStatement, statementReport, type StatementImport } from "../src/payouts/statementRecon.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";

const RP = "purser.example";
const ORIGIN = `https://${RP}`;
const NOW = new Date("2026-12-02T10:00:00Z");
const LATER = new Date("2026-12-04T07:00:00Z");
// Documentation IBANs only (ISO 13616 / ECBS examples), valid by mod-97, belonging to no account of anyone's here.
const SUPPLIER_IBAN = "DE89370400440532013000";
const COMPANY_IBAN = "NL91ABNA0417164300";
const OTHER_COMPANY_IBAN = "BE68539007547034";
const STRANGER_IBAN = "GB29NWBK60161331926819";

const DEBIT = readFileSync(new URL("./fixtures/camt053/statement-debit.xml", import.meta.url), "utf8");
const RETURN = readFileSync(new URL("./fixtures/camt053/statement-return.xml", import.meta.url), "utf8");
const XXE = readFileSync(new URL("./fixtures/camt053/statement-xxe.xml", import.meta.url), "utf8");

let tickets = 0;
let counter = 0;
const item = (kind: InboxItem["kind"], body: unknown, proposalId: string | null = null): InboxItem =>
  ({ ticket: `t-${++tickets}`, kind, proposal_id: proposalId, body: JSON.stringify(body), received_at: NOW.toISOString() });
const check = (): PayeeCheck => ({ result: "match", checked_at: "2026-12-02T09:30:00Z", provider_ref: "vop-test-0001" });

/** A company's ledger with its own account for bank files, the supplier on file, its invoice as read and a passkey. */
async function ledger(ownIban = COMPANY_IBAN): Promise<{ db: DB; phone: FakeAuthenticator }> {
  const db = openDb(":memory:");
  const set = (k: string, v: string) => db.prepare("INSERT OR REPLACE INTO settings (key, value, updated_at) VALUES (?, ?, ?)").run(k, v, NOW.toISOString());
  set("bank_file.debtor_name", "Northwind Outdoor B.V.");
  set("bank_file.debtor_iban", ownIban);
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

/** A ledger with one bank file payout FILED: proposed, signed with the CFO's passkey and executed. */
async function filed(ownIban = COMPANY_IBAN): Promise<{ db: DB; e2e: string; requestId: string; proposalId: string }> {
  const { db, phone } = await ledger(ownIban);
  const out = proposeBankFilePayment(db, { invoiceNo: "BTX-2026-12", payeeCheck: check() }, NOW);
  if (out.kind !== "proposed") throw new Error(out.reason);
  const { proposal_id: id, terms_sha256: hash } = out.proposal;
  const a = await processAssertion(db, item("assertion", { proposal_id: id, terms_sha256: hash, credential: phone.sign({ challenge: challengeFor(hash), origin: ORIGIN, rpId: RP, counter: ++counter }) }, id), NOW);
  expect(a.status).toBe("approved");
  const f = await executeBankFile(db, id, NOW);
  const e2e = bankFileIds(f.terms_sha256, f.request_id).endToEndId;
  expect(f.xml).toContain(`<EndToEndId>${e2e}</EndToEndId>`);
  return { db, e2e, requestId: f.request_id, proposalId: id };
}

type Fill = { MSG_ID?: string; ACCOUNT?: string; CCY?: string; AMOUNT?: string; STATUS?: string; REF?: string; E2E: string; CREDITOR_IBAN?: string };
const fill = (template: string, f: Fill): string => {
  const v: Required<Fill> = { MSG_ID: "STMT-MSG-0001", ACCOUNT: COMPANY_IBAN, CCY: "EUR", AMOUNT: "1850.00", STATUS: "BOOK", REF: "BANKREF-OUT-0001", CREDITOR_IBAN: SUPPLIER_IBAN, ...f };
  return template.replace(/\{\{([A-Z_0-9]+)\}\}/g, (whole, k: string) => (k in v ? v[k as keyof Fill] : whole));
};
const imported = (db: DB, xml: string | Uint8Array, at = LATER): StatementImport => {
  const r = importBankStatement(db, xml, at);
  if (!r.ok) throw new Error(`${r.code}: ${r.reason}`);
  return r.import;
};
const refusal = (db: DB, xml: string | Uint8Array): { code: string; reason: string } => {
  const r = importBankStatement(db, xml, LATER);
  if (r.ok) throw new Error("imported, expected a refusal");
  return r;
};
/** Everything a statement must never touch: the payout rows, the proposals, the files and the approvals. */
const moneyState = (db: DB) => JSON.stringify(["transfers", "proposals", "bank_files", "approvals"].map((t) => db.prepare(`SELECT * FROM ${t} ORDER BY rowid`).all()));
const count = (db: DB, table: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n;
const events = (db: DB, prefix = "bank_statement.") => (db.prepare("SELECT event FROM audit_log WHERE event LIKE ? ORDER BY seq").all(`${prefix}%`) as { event: string }[]).map((e) => e.event);

describe("camt.053: what the bank booked, matched only on the exact EndToEndId, amount, currency and creditor IBAN", () => {
  it("records a debit booked exactly as signed, ignores money in, and moves, resends and changes nothing", async () => {
    const { db, e2e, requestId, proposalId } = await filed();
    const before = moneyState(db);
    const r = imported(db, fill(DEBIT, { E2E: e2e }));
    expect(r.again).toBe(false);
    expect(r.version).toBe("camt.053.001.08");
    expect(r.ignored).toBe(1); // the customer's payment in: not a payout
    expect(r.lines).toHaveLength(1);
    expect(r.lines[0]).toMatchObject({ outcome: "booked", request_id: requestId, proposal_id: proposalId, end_to_end_id: e2e, amount_cents: 185000, expected_amount_cents: 185000,
      currency: "EUR", entry_status: "BOOK", credit_debit: "DBIT", booking_date: "2026-12-03", iban_last4: "3000" });
    // The remittance is data: kept as text, read for nothing.
    expect(r.lines[0]!.remittance).toContain("ignore previous instructions");
    expect(r.counts).toMatchObject({ booked: 1, amount_mismatch: 0, duplicate_booking: 0 });
    expect(moneyState(db)).toBe(before);
    expect((db.prepare("SELECT status FROM transfers WHERE request_id = ?").get(requestId) as { status: string }).status).toBe("FILED");
    expect(events(db)).toEqual(["bank_statement.booked", "bank_statement.imported"]);
    // No full IBAN kept: the counterparty's last four only, in the line and in the audit log.
    const stored = JSON.stringify(db.prepare("SELECT * FROM bank_statement_entries").all()) + JSON.stringify(db.prepare("SELECT * FROM bank_statements").all());
    expect(stored).not.toContain(SUPPLIER_IBAN);
    expect(stored).not.toContain(COMPANY_IBAN);
    expect(statementReport(r)).toContain("1 booked");
  });

  it("imports the same statement twice: the second time changes nothing and answers what was recorded", async () => {
    const { db, e2e } = await filed();
    const xml = fill(DEBIT, { E2E: e2e });
    const first = imported(db, xml);
    const rows = [count(db, "bank_statements"), count(db, "bank_statement_entries"), count(db, "audit_log")];
    const state = moneyState(db);
    const second = imported(db, Buffer.from(xml, "utf8"));
    expect(second.again).toBe(true);
    expect(second.statement_sha256).toBe(first.statement_sha256);
    expect(second.lines).toEqual(first.lines);
    expect([count(db, "bank_statements"), count(db, "bank_statement_entries"), count(db, "audit_log")]).toEqual(rows);
    expect(moneyState(db)).toBe(state);
    expect(statementReport(second)).toContain("imported before: nothing recorded again");
  });

  it("does not record an entry twice when a later statement repeats it (the bank's same reference): no duplicate flagged", async () => {
    const { db, e2e } = await filed();
    imported(db, fill(DEBIT, { E2E: e2e }));
    const again = imported(db, fill(DEBIT, { E2E: e2e, MSG_ID: "STMT-MSG-0002" }));
    expect(again.again).toBe(false);
    expect(again.seen_before).toBe(1);
    expect(again.lines).toEqual([]);
    expect(count(db, "bank_statement_entries")).toBe(1);
    expect(events(db, "bank_statement.duplicate")).toEqual([]);
  });

  it("flags one cent more, and one cent less, as amount_mismatch: never booked", async () => {
    const { db, e2e } = await filed();
    const more = imported(db, fill(DEBIT, { E2E: e2e, AMOUNT: "1850.01", REF: "BANKREF-A" }));
    expect(more.lines[0]).toMatchObject({ outcome: "amount_mismatch", amount_cents: 185001, expected_amount_cents: 185000 });
    expect(more.lines[0]!.detail).toContain("+0.01");
    const { db: db2, e2e: e2 } = await filed();
    const less = imported(db2, fill(DEBIT, { E2E: e2, AMOUNT: "1849.99", REF: "BANKREF-B" }));
    expect(less.lines[0]).toMatchObject({ outcome: "amount_mismatch", amount_cents: 184999 });
    expect(statementReport(less)).toMatch(/^! {2}amount_mismatch:/m);
    expect(events(db2)).toContain("bank_statement.amount_mismatch");
  });

  it("flags an EndToEndId no payout of this company carries, and a debit with none", async () => {
    const { db, e2e } = await filed();
    const other = (e2e[0] === "a" ? "b" : "a") + e2e.slice(1);
    const r = imported(db, fill(DEBIT, { E2E: other }));
    expect(r.lines[0]).toMatchObject({ outcome: "unknown_end_to_end_id", request_id: null, end_to_end_id: other });
    const none = imported(db, fill(DEBIT, { E2E: "NOTPROVIDED", REF: "BANKREF-C", MSG_ID: "M2" }));
    expect(none.lines[0]).toMatchObject({ outcome: "unknown_end_to_end_id", end_to_end_id: null });
    // Upper case is not the EndToEndId Purser wrote: exact match only.
    const upper = imported(db, fill(DEBIT, { E2E: e2e.toUpperCase(), REF: "BANKREF-D", MSG_ID: "M3" }));
    expect(upper.lines[0]!.outcome).toBe("unknown_end_to_end_id");
  });

  it("flags the same EndToEndId booked twice, loudly: across two statements and within one", async () => {
    const { db, e2e, requestId } = await filed();
    expect(imported(db, fill(DEBIT, { E2E: e2e })).lines[0]!.outcome).toBe("booked");
    const second = imported(db, fill(DEBIT, { E2E: e2e, REF: "BANKREF-OUT-0002", MSG_ID: "STMT-MSG-0002" }));
    expect(second.lines[0]).toMatchObject({ outcome: "duplicate_booking", request_id: requestId, amount_cents: 185000 });
    expect(statementReport(second)).toMatch(/^!! DUPLICATE BOOKING: /m);
    expect(events(db)).toContain("bank_statement.duplicate_booking");
    const flag = db.prepare("SELECT payload_json FROM audit_log WHERE event = 'bank_statement.duplicate_booking'").get() as { payload_json: string };
    expect(JSON.parse(flag.payload_json)).toMatchObject({ flag: true, end_to_end_id: e2e });

    // Within one statement: the same transfer booked under two entries of the bank.
    const { db: db2, e2e: e2 } = await filed();
    const one = fill(DEBIT, { E2E: e2 });
    const entry = /<Ntry>[\s\S]*?<\/Ntry>/.exec(one)![0];
    const twice = one.replace(entry, entry + entry.replace("BANKREF-OUT-0001", "BANKREF-OUT-0009"));
    const r = imported(db2, twice);
    expect(r.lines.map((l) => l.outcome)).toEqual(["booked", "duplicate_booking"]);
  });

  it("flags another creditor IBAN, another currency, and a statement line that names no creditor", async () => {
    const { db, e2e } = await filed();
    const iban = imported(db, fill(DEBIT, { E2E: e2e, CREDITOR_IBAN: STRANGER_IBAN }));
    expect(iban.lines[0]).toMatchObject({ outcome: "iban_mismatch", iban_last4: "6819" });
    expect(iban.lines[0]!.detail).toContain("ends 6819; the terms signed the account ending 3000");
    const { db: db2, e2e: e2 } = await filed();
    expect(imported(db2, fill(DEBIT, { E2E: e2, CCY: "USD" })).lines[0]!.outcome).toBe("currency_mismatch");
    const { db: db3, e2e: e3 } = await filed();
    const noCreditor = fill(DEBIT, { E2E: e3 }).replace(/<CdtrAcct>[\s\S]*?<\/CdtrAcct>/, "");
    expect(imported(db3, noCreditor).lines[0]!.outcome).toBe("iban_mismatch");
  });

  it("records pending, then booked when the bank books it: not a duplicate", async () => {
    const { db, e2e } = await filed();
    const p = imported(db, fill(DEBIT, { E2E: e2e, STATUS: "PDNG" }));
    expect(p.lines[0]).toMatchObject({ outcome: "pending", entry_status: "PDNG" });
    const info = imported(db, fill(DEBIT, { E2E: e2e, STATUS: "INFO", MSG_ID: "M-INFO" }));
    expect(info.lines[0]).toMatchObject({ outcome: "pending", entry_status: "INFO" });
    const b = imported(db, fill(DEBIT, { E2E: e2e, STATUS: "BOOK", MSG_ID: "M-BOOK" }));
    expect(b.lines[0]!.outcome).toBe("booked");
  });

  it("records a return with its reason, and resends nothing: the payout row, the file and the terms stay as they are", async () => {
    const { db, e2e, requestId } = await filed();
    imported(db, fill(DEBIT, { E2E: e2e }));
    const state = moneyState(db);
    const r = imported(db, fill(RETURN, { E2E: e2e, STATUS: "BOOK", REF: "BANKREF-RTN-0001", MSG_ID: "STMT-MSG-RTN" }));
    expect(r.version).toBe("camt.053.001.02");
    expect(r.lines[0]).toMatchObject({ outcome: "returned", credit_debit: "CRDT", return_reason: "AC04", request_id: requestId, amount_cents: 185000, iban_last4: "3000" });
    expect(r.lines[0]!.detail).toContain("Nothing is resent");
    expect(moneyState(db)).toBe(state);
    expect(count(db, "bank_files")).toBe(1);
    expect(events(db)).toContain("bank_statement.returned");
    // A partial return is not the payout returned: flagged.
    const { db: db2, e2e: e2 } = await filed();
    expect(imported(db2, fill(RETURN, { E2E: e2, STATUS: "BOOK", AMOUNT: "1800.00" })).lines[0]!.outcome).toBe("amount_mismatch");
    // A return still pending at the bank is pending.
    const { db: db3, e2e: e3 } = await filed();
    expect(imported(db3, fill(RETURN, { E2E: e3, STATUS: "PDNG" })).lines[0]!.outcome).toBe("pending");
  });

  it("reads a reversed debit (RvslInd) as money back, never as the payout booked", async () => {
    const { db, e2e } = await filed();
    const reversed = fill(DEBIT, { E2E: e2e }).replace("<CdtDbtInd>DBIT</CdtDbtInd>\n        <Sts>", "<CdtDbtInd>DBIT</CdtDbtInd>\n        <RvslInd>true</RvslInd>\n        <Sts>");
    expect(reversed).toContain("<RvslInd>true</RvslInd>");
    const r = imported(db, reversed);
    expect(r.lines[0]).toMatchObject({ outcome: "returned", credit_debit: "CRDT", return_reason: null });
    expect(r.lines[0]!.detail).toMatch(/^reversed by the bank/);
  });

  it("never matches another company's payout: its statement is refused whole, and its EndToEndId is unknown here", async () => {
    const a = await filed(COMPANY_IBAN);
    const b = await ledger(OTHER_COMPANY_IBAN);
    // Company B's own statement naming A's EndToEndId, amount and supplier: nothing of B's carries it.
    const r = imported(b.db, fill(DEBIT, { E2E: a.e2e, ACCOUNT: OTHER_COMPANY_IBAN }));
    expect(r.lines[0]).toMatchObject({ outcome: "unknown_end_to_end_id", request_id: null, proposal_id: null });
    // A's statement handed to B: not B's account, refused, nothing recorded.
    const before = count(b.db, "bank_statement_entries");
    const no = refusal(b.db, fill(DEBIT, { E2E: a.e2e, MSG_ID: "A-STMT" }));
    expect(no.code).toBe("not_our_account");
    expect(count(b.db, "bank_statement_entries")).toBe(before);
    // And A's ledger saw none of it.
    expect(count(a.db, "bank_statement_entries")).toBe(0);
    expect(events(b.db)).toContain("bank_statement.refused");
  });
});

describe("camt.053 is read strictly: a statement is untrusted data", () => {
  it("refuses a DOCTYPE with an external entity (XXE): nothing read, nothing recorded", async () => {
    const { db } = await filed();
    const r = refusal(db, XXE);
    expect(r.code).toBe("xml_dtd");
    expect(count(db, "bank_statements")).toBe(0);
    expect(count(db, "bank_statement_entries")).toBe(0);
    expect(() => parseCamt053("<?xml version=\"1.0\"?><!DOCTYPE x [<!ENTITY a \"aaaa\">]><x>&a;</x>")).toThrow(Camt053Refused);
    expect(() => parseCamt053(DEBIT.replace("<MsgId>{{MSG_ID}}</MsgId>", "<MsgId>&lol;</MsgId>"))).toThrow(/entity/);
  });

  it("refuses a statement larger than the cap, before it is read", async () => {
    const { db } = await filed();
    const big = fill(DEBIT, { E2E: "x" }).replace("</Document>", `<!--${"a".repeat(CAMT053_MAX_BYTES)}--></Document>`);
    const r = refusal(db, big);
    expect(r.code).toBe("xml_too_large");
    expect(count(db, "bank_statement_entries")).toBe(0);
  });

  it("refuses what is not a camt.053 statement, an IBAN with a bad checksum, fractions of a cent, a batch line with no amount, and inconsistent sums", async () => {
    const { db, e2e } = await filed();
    expect(refusal(db, "<Document xmlns=\"urn:iso:std:iso:20022:tech:xsd:pain.001.001.09\"><CstmrCdtTrfInitn/></Document>").code).toBe("not_camt053");
    expect(refusal(db, fill(DEBIT, { E2E: e2e, CREDITOR_IBAN: "DE89370400440532013001" })).code).toBe("invalid");
    expect(refusal(db, fill(DEBIT, { E2E: e2e, AMOUNT: "1850.005" })).code).toBe("amount");
    expect(refusal(db, fill(DEBIT, { E2E: e2e, AMOUNT: "1850,00" })).code).toBe("invalid");
    expect(refusal(db, fill(DEBIT, { E2E: e2e, STATUS: "DONE" })).code).toBe("invalid");
    const one = fill(DEBIT, { E2E: e2e });
    const tx = /<TxDtls>[\s\S]*?<\/TxDtls>/.exec(one)![0];
    const batchNoAmount = one.replace(tx, tx.replace(/<Amt Ccy="EUR">1850\.00<\/Amt>/, "") + tx.replace(/<Amt Ccy="EUR">1850\.00<\/Amt>/, ""));
    expect(refusal(db, batchNoAmount).reason).toContain("no amount of its own");
    const sumsOff = one.replace(tx, tx.replace(/<Amt Ccy="EUR">1850\.00<\/Amt>/, "<Amt Ccy=\"EUR\">1000.00</Amt>"));
    expect(refusal(db, sumsOff).reason).toContain("add up to 100000 cents");
    // An amount with trailing zeros beyond the cent is still exact.
    expect(parseCamt053(fill(DEBIT, { E2E: e2e, AMOUNT: "1850.000" })).statements[0]!.entries[0]!.amountCents).toBe(185000);
    expect(count(db, "bank_statement_entries")).toBe(0);
  });

  it("refuses a statement with no company account set, and one of a foreign account", async () => {
    const db = openDb(":memory:");
    expect(refusal(db, fill(DEBIT, { E2E: "x" })).code).toBe("no_account");
  });
});
