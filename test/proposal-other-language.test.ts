// A proposal carries its facts and warnings in both languages (ProposalView.other_language, src/engine/host.ts), and the
// pages show the reader's (factsIn, cloud/src/keyStep.ts). Two people reading one payment must read the same thing: for
// every kind of payment, the same lines in the same order with the same amounts, whichever language the company has.
import { describe, expect, it } from "vitest";
import { useDocStore } from "../src/ap/docStore.js";
import { openDb, type DB } from "../src/db/open.js";
import { EngineHost, parserOnly } from "../src/engine/host.js";
import { standInBank } from "../src/engine/standInBank.js";
import { termsHash } from "../src/lib/terms.js";
import { BATCH_KIND } from "../src/policy/batchLines.js";
import { PAYMENT_KINDS } from "../src/policy/paymentOf.js";

type Terms = Record<string, unknown>;
const NO = "BTX-2026-21", SHA = "a".repeat(64);
const plain: Terms = {
  schema: "kit11.approval-terms/v3", tenant: "t1", policy_version: SHA, expires_at: "2099-01-01T00:00:00Z", invoice_no: NO, vendor: "Bergtex Textil GmbH", beneficiary_name: "Bergtex Textil GmbH",
  amount: "12345.60", currency: "EUR", method: "LOCAL", clearing: "SEPA", reference: NO, reason: "goods_purchased", source: "payables_inbox", document_total_line: "Total due EUR 12,345.60", document_currency: "EUR", conversion: null, attempt: "1",
};
/** Everything a payment's terms can add to what is read, with a warning of each kind that names an amount. */
const full: Terms = {
  ...plain, attempt: "2", vendor: "Another Name B.V.", document_total_line: "Total due EUR 99.00", reason: "rent_payment",
  paying_account: { id: "acct_1", name: "Northwind Outdoor B.V." }, platform_fee: { amount: "61.73", currency: "EUR", bps: "50", to_account: "acct_purser", request_id: "f1" },
  conversion: { sell_currency: "USD", sell_amount: "13456.78", buy_currency: "EUR", buy_amount: "12345.60", client_rate: "1.0900", quote_id: "q1" },
  payee_check: { result: "close_match", checked_at: "2026-12-22T09:00:00Z", provider_ref: "vop-1" }, two_people: { rule: "unusual_amount", usual: "1000.00", currency: "EUR", multiple: "3", median_of: "4" },
};
const invoice = { kind: "invoice_payment", iban_last4: "3000", bic: "COBADEFFXXX" }, supplier = { kind: "supplier_payment", account: "IBAN …3000" };
const file = (result: string): Terms => ({ kind: "bank_file_payment", expires_at: "2099-01-01T00:00:00Z", invoice_no: NO, vendor: "Bergtex Textil GmbH", amount: "1234567.80", currency: "EUR", reference: NO, requested_execution_date: "2026-12-23",
  creditor: { name: "Bergtex Textil GmbH", iban_last4: "3000", iban_sha256: SHA, bic: "COBADEFFXXX", beneficiary_id: "b1" }, debtor: { name: "Northwind Outdoor B.V.", iban: "BE68539007547034", bic: "GKCCBEBB" }, payee_check: { result, checked_at: "2026-12-22T09:00:00Z", provider_ref: "vop-1" } });
/** A batch of these payments, with its totals: each line has its own hash, and its warnings stand at it. */
const batch = (...sums: [string, string][]): Terms => {
  const lines = sums.map(([amount, currency], i) => { const terms = { ...full, schema: "kit11.approval-terms/v1", ...supplier, fee_reserve: "0.00", platform_fee: undefined, proposal_id: `P-10${i}`, amount, currency }; const t = JSON.parse(JSON.stringify(terms)) as Terms; return { proposal_id: t.proposal_id, kind: t.kind, terms_sha256: termsHash(t as never), terms: t }; });
  const cents = (c: string) => sums.filter(([, x]) => x === c).reduce((n, [a]) => n + Number(a.replace(".", "")), 0);
  return { schema: "kit11.approval-terms/v1", kind: BATCH_KIND, expires_at: "2099-01-01T00:00:00Z", count: String(lines.length), totals: Object.fromEntries([...new Set(sums.map(([, c]) => c))].sort().map((c) => [c, (cents(c) / 100).toFixed(2)])), lines };
};
/** The terms tried for each kind; `one`: the kinds whose lines have no words of a language, so there is only one version. */
const CASES: Record<string, { terms: Terms[]; one?: true }> = {
  invoice_payment: { terms: [{ ...plain, ...invoice, fee_max: "0.00" }, { ...full, ...invoice, fee_max: "20.00" }] },
  supplier_payment: { terms: [{ ...plain, ...supplier, fee_reserve: "0.00" }, { ...full, schema: "kit11.approval-terms/v1", ...supplier, fee_reserve: "1250.00" }] },
  bank_file_payment: { terms: ["match", "close_match", "no_match", "not_checked"].map(file) },
  mcp_firewall_call: { terms: [{ kind: "mcp_firewall_call", expires_at: "2099-01-01T00:00:00Z", tool: "pay", server: "s", arguments: { amount: "10.00" } }], one: true },
  [BATCH_KIND]: { terms: [batch(["12345.60", "EUR"], ["99.00", "EUR"], ["1250.00", "USD"])] },
};

/** The amounts in a line, in cents, as a reader of that language reads them; what the invoice itself says ("…" in quotes) as it stands. */
const amounts = (line: string, lang: "en" | "nl"): string[] => {
  const own = line.match(/“[^”]*”/g) ?? [], rest = line.replace(/“[^”]*”/g, "");
  const found = rest.match(lang === "en" ? /\d{1,3}(?:,\d{3})+\.\d{2}(?!\d)|\d+\.\d{2}(?!\d)/g : /\d{1,3}(?:\.\d{3})+,\d{2}(?!\d)|\d+,\d{2}(?!\d)/g) ?? [];
  return [...found.map((x) => x.replace(/[.,]/g, "")), ...own];
};
const view = (db: DB, lang: "en" | "nl", terms: Terms) => {
  useDocStore(db, { put: () => "mem:none", get: () => { throw new Error("no documents here"); } });
  const bank = standInBank({ load: () => null, save: () => undefined });
  const host = new EngineHost({ db, reader: parserOnly, rails: { rail: bank, sim: bank }, rp: { rpId: "engine.example.invalid", origin: "https://engine.example.invalid" }, company: { name: "Test Co", lang }, vault: null, feed: null });
  const id = `P-${String((db.prepare("SELECT COUNT(*) AS n FROM proposals").get() as { n: number }).n + 1).padStart(4, "0")}`, t = { ...terms, proposal_id: id };
  db.prepare("INSERT INTO proposals (proposal_id, kind, terms_json, terms_sha256, created_by, status, expires_at, created_at) VALUES (?, ?, ?, ?, 'treasury', 'PENDING_APPROVAL', ?, '2026-12-22T09:00:00Z')").run(id, terms.kind, JSON.stringify(t), terms.kind === BATCH_KIND ? termsHash(t as never) : SHA, terms.expires_at);
  return host.proposal(id)!;
};

describe("what a payment says in the two languages", () => {
  it("covers every kind of payment there is", () => {
    expect(Object.keys(CASES).sort()).toEqual([...PAYMENT_KINDS, BATCH_KIND].sort());
  });

  it.each(Object.entries(CASES))("%s: the same lines, in the same order, with the same amounts", (kind, { terms, one }) => {
    for (const company of ["en", "nl"] as const) for (const t of terms) {
      const p = view(openDb(":memory:"), company, t), o = p.other_language, at = `${kind}, company ${company}`;
      if (one) { expect(o, at).toBeUndefined(); continue; }
      const other = company === "en" ? "nl" : "en";
      expect(o!.lang, at).toBe(other);
      expect(o!.facts, at).toHaveLength(p.facts.length);
      expect(o!.warnings, at).toHaveLength(p.warnings.length);
      p.facts.forEach(([label, value], i) => expect(amounts(o!.facts[i]![1], other), `${at}: ${label}`).toEqual(amounts(value, company)));
      p.warnings.forEach((w, i) => expect(amounts(o!.warnings[i]!, other), `${at}: ${w}`).toEqual(amounts(w, company)));
      // The first line is what is paid, to the cent of the terms that are signed, and the words are another language's.
      for (const [facts, lang] of [[p.facts, company], [o!.facts, other]] as const) expect(amounts(facts[0]![1], lang), at).toEqual((t.totals ? Object.values(t.totals) : [String(t.amount)]).map((x) => String(x).replace(".", "")));
      expect(o!.facts.map(([k]) => k), at).not.toEqual(p.facts.map(([k]) => k));
    }
  });
});
