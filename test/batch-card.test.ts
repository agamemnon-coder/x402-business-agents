// Nobody signs what a page does not show (22 Dec 2026). A batch: above the button the total per currency, the number of
// payments and every line with its payee, amount and account, read from the terms that are hashed and never from the list
// beside them; what Purser warns about for one payment stands at that line. A total that is not the sum of the lines, or a
// line that cannot be read: no button, and a sentence that says why. Then every other kind a person can sign: it has facts,
// and one that moves money an amount and a payee, or it gets no button. Test money; nothing reaches the network.
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import { useDocStore } from "../src/ap/docStore.js";
import { batchCard, describeTerms, type BatchCard } from "../src/approve/client.js";
import { APPROVE_TERMS_JS, approveViewPage } from "../cloud/src/approveView.js";
import { AWX_JS } from "../cloud/src/awxActUi.js";
import { BATCH_CARD_JS, MOVES_NOTHING } from "../cloud/src/batchCard.js";
import { consolePage } from "../cloud/src/console.js";
import { HELD_JS } from "../cloud/src/consoleHeld.js";
import { KEY_STEP_JS } from "../cloud/src/keyStep.js";
import { endedNote } from "../src/ap/checkerAgent.js";
import { openDb, type DB } from "../src/db/open.js";
import { EngineHost, parserOnly, termsFacts, type ProposalView } from "../src/engine/host.js";
import { noticeFor, slackPayload } from "../src/integrations/approvalNotify.js";
import { standInBank } from "../src/engine/standInBank.js";
import { canonicalTerms, termsHash, type Terms } from "../src/lib/terms.js";
import { challengeFor } from "../src/passkey/storedSignature.js";
import { TERMS_BINDINGS } from "../src/lib/termsBinding.js";
import { PARTNER_ENROLMENT_KIND } from "../src/notary/partners.js";
import { NOTARY_ENROLMENT_KIND } from "../src/notary/enrolment.js";
import { BATCH_KIND } from "../src/policy/batchLines.js";
import { PAYMENT_KINDS } from "../src/policy/paymentOf.js";
import { MESSAGES } from "../src/ui/i18n.js";
import { textOf, type FakeElement } from "./support/fakeDom.js";
import { runPage } from "./support/pageScript.js";

type T = Record<string, unknown>;
const ORIGIN = "https://app.example.invalid", RPID = "app.example.invalid";
const at = "2099-01-01T00:00:00Z", SHA = "a".repeat(64);
const cents = (s: string) => BigInt(s.replace(".", "")), text = (c: bigint) => `${c / 100n}.${String(c % 100n).padStart(2, "0")}`;

// --- Batches ------------------------------------------------------------------------------------------------------------
const pay = (n: number, over: T = {}): T => ({
  schema: "kit11.approval-terms/v1", kind: "invoice_payment", proposal_id: `P-${100 + n}`, expires_at: at, invoice_no: `INV-${n} · Supplier ${n} B.V.`, vendor: `Supplier ${n} B.V.`, beneficiary_name: `Supplier ${n} B.V.`,
  iban_last4: String(3000 + n), bic: "COBADEFFXXX", amount: `${1000 + n}.0${n % 10}`, currency: "EUR", method: "LOCAL", fee_max: "0.00", reference: `INV-${n}`, reason: "goods_purchased", source: "payables_inbox",
  document_total_line: `Total due EUR ${1000 + n}.0${n % 10}`, document_currency: "EUR", conversion: null, ...over,
});
const dollars = (n: number, over: T = {}) => pay(n, { kind: "supplier_payment", iban_last4: undefined, account: `account …${7000 + n}, ABA 026009593 (US)`, currency: "USD", document_currency: "USD", document_total_line: `Total due USD ${1000 + n}.0${n % 10}`, ...over });
/** The batch as src/policy/batch.ts files it: the total of each currency is the lines' amounts with Purser's fee. */
const batch = (lines: T[], over: T = {}): T => {
  const totals: Record<string, bigint> = {}, clean = lines.map((l) => JSON.parse(JSON.stringify(l)) as T);
  for (const l of clean) { const f = l.platform_fee as { amount: string } | undefined; totals[String(l.currency)] = (totals[String(l.currency)] ?? 0n) + cents(String(l.amount)) + (f ? cents(f.amount) : 0n); }
  return { schema: "kit11.approval-terms/v1", kind: BATCH_KIND, proposal_id: "P-0900", expires_at: at, count: String(clean.length), test_money: true,
    totals: Object.fromEntries(Object.keys(totals).sort().map((c) => [c, text(totals[c]!)])), lines: clean.map((t) => ({ proposal_id: t.proposal_id, kind: t.kind, terms_sha256: termsHash(t as Terms), terms: t })), ...over };
};
const twenty = batch(Array.from({ length: 20 }, (_, i) => (i % 4 === 3 ? dollars(i + 1) : pay(i + 1))));

describe("a batch, from the terms that are hashed", () => {
  it.each([1, 6, 20])("%i lines: every one of them, with payee, amount and the account's last four, and the total per currency, in both languages", (n) => {
    const t = batch((twenty.lines as { terms: T }[]).slice(0, n).map((l) => l.terms));
    for (const lang of ["en", "nl"] as const) {
      const f = termsFacts(t, lang), c = f.batch_card!;
      const said = (cur: string, v: string) => (lang === "en" ? `${cur} ${v.replace(/\B(?=(\d{3})+\.)/g, ",")}` : `${cur === "EUR" ? "€" : cur} ${v.replace(".", ",").replace(/\B(?=(\d{3})+,)/g, ".")}`);
      expect(c.problem).toBeUndefined();
      expect(c.count).toBe(n);
      expect(c.totals).toEqual(Object.entries(t.totals as Record<string, string>).map(([k, v]) => said(k, v)));
      expect(c.lines).toHaveLength(n);
      c.lines.forEach((l, i) => {
        const want = (t.lines as { terms: T }[])[i]!.terms;
        expect(l).toMatchObject({ id: want.proposal_id, payee: want.beneficiary_name, amount: said(String(want.currency), String(want.amount)), invoice_no: `INV-${i + 1}` });
        expect(l.account).toContain(`…${(i % 4 === 3 ? 7001 : 3001) + i}`);
      });
      // The same for a reader of text (Claude over MCP): the total, the number, then a line for every payment.
      expect(f.facts).toHaveLength(2 + n);
      expect(f.facts[0]![1]).toBe(c.totals.join(" · "));
      expect(f.facts[1]![1]).toBe(lang === "en" ? `${n} payment${n === 1 ? "" : "s"}` : `${n} betaling${n === 1 ? "" : "en"}`);
      c.lines.forEach((l, i) => { for (const x of [l.payee, l.amount, l.account]) expect(f.facts[2 + i]![1]).toContain(x); });
    }
  });

  it("Purser's own fee is in the total and said at its line", () => {
    const fee = { amount: "5.00", currency: "EUR", bps: "50", to_account: "acct_purser", request_id: "f1" }, c = batchCard(batch([pay(1, { platform_fee: fee }), pay(2)]), "en");
    expect(c).toMatchObject({ count: 2, totals: ["EUR 2,008.03"] });
    expect([c.lines[0]!.fee, c.lines[1]!.fee]).toEqual(["EUR 5.00", undefined]);
  });

  const line = (over: T) => batch([pay(1), pay(2, over)]);
  const two = batch([pay(1), dollars(2)]);
  const BAD: [string, T][] = [
    ["the total is one cent too low", batch([pay(1), pay(2)], { totals: { EUR: "2003.02" } })],
    ["a currency is missing from the totals", { ...two, totals: { EUR: (two.totals as T).EUR } }],
    ["a currency no line pays is in the totals", batch([pay(1)], { totals: { EUR: "1001.01", USD: "5.00" } })],
    ["no totals at all", batch([pay(1)], { totals: null })],
    ["the count is not the number of lines", batch([pay(1), pay(2)], { count: "1" })],
    ["no lines", batch([])],
    ["the lines are not a list", batch([pay(1)], { lines: "P-101" })],
    ["a line without terms", batch([pay(1)], { count: "2", lines: [...(batch([pay(1)]).lines as T[]), { proposal_id: "P-0002", kind: "invoice_payment" }] })],
    ["a line without a payee", line({ beneficiary_name: "  " })],
    ["a line without an account", line({ iban_last4: "" })],
    ["a line whose account is cut to three", line({ iban_last4: "300" })],
    ["a line of a kind no batch may hold", line({ kind: "payee_add" })],
    ["a line whose amount is not plain money", { ...line({}), lines: (line({}).lines as { terms: T }[]).map((l, i) => (i ? { ...l, terms: { ...l.terms, amount: "1,002.02" } } : l)) }],
    ["a fee in another currency", line({ platform_fee: { amount: "1.00", currency: "USD", bps: "10", to_account: "a", request_id: "r" } })],
  ];
  it.each(BAD)("no button, and why, when %s: the engine's card and the approval page's own reading agree", (_what, t) => {
    for (const lang of ["en", "nl"] as const) {
      const f = termsFacts(t, lang);
      expect(f.batch_card!.problem).toMatch(lang === "en" ? /cannot be signed\. Nothing is paid\.$/ : /kunt hem niet tekenen\. Er wordt niets betaald\.$/);
      expect(f.warnings).toEqual([f.batch_card!.problem]);
      expect(page(lang).noSign({ kind: BATCH_KIND, ...f })).toBe(f.batch_card!.problem);
      expect(avModel(t, lang).blocked).toContain("batch");
    }
    expect(describeTerms(t, {}).approvable || batchCard(t, "en").problem !== undefined).toBe(true);
  });

  it("the approval page reads the same lines from the terms it hashed itself", () => {
    for (const lang of ["en", "nl"] as const) {
      const m = avModel(twenty, lang), c = batchCard(twenty, lang);
      expect(m.blocked).toEqual([]);
      expect(m.batch!.lines.map((l) => [l.id, l.payee, l.invoice_no])).toEqual(c.lines.map((l) => [l.id, l.payee, l.invoice_no]));
      m.batch!.lines.forEach((l, i) => { expect(l.amount.replace("EUR", lang === "nl" ? "€" : "EUR")).toBe(c.lines[i]!.amount); expect(l.account).toContain(String((i % 4 === 3 ? 7001 : 3001) + i)); });
      // Each is said to come from the signed field it was read from.
      expect(m.shown.filter((s) => s.path.startsWith("lines["))).toHaveLength(60);
    }
    // A payee whose name hides characters is not offered in a batch either.
    expect(avModel(line({ beneficiary_name: "Sup\u202Eplier" }), "en").blocked).toContain("payee_hidden");
  });
});

// --- The engine's own answer: from the stored terms, each line with this ledger's warnings --------------------------------
const world = (lang: "en" | "nl" = "en") => {
  const db = openDb(":memory:");
  useDocStore(db, { put: () => "mem:none", get: () => { throw new Error("no documents here"); } });
  const bank = standInBank({ load: () => null, save: () => undefined });
  const host = new EngineHost({ db, reader: parserOnly, rails: { rail: bank, sim: bank }, rp: { rpId: "engine.example.invalid", origin: "https://engine.example.invalid" }, company: { name: "Test Co", lang }, vault: null, feed: null });
  const file = (t: T, sha = termsHash(t as Terms)) => db.prepare("INSERT INTO proposals (proposal_id, kind, terms_json, terms_sha256, created_by, status, expires_at, created_at) VALUES (?, ?, ?, ?, 'treasury', 'PENDING_APPROVAL', ?, '2026-12-22T09:00:00Z')").run(t.proposal_id, t.kind, JSON.stringify(t), sha, at);
  const fileBatch = (t: T, sha?: string) => { const ls = t.lines as { proposal_id: string; terms_sha256: string; terms: T }[]; for (const l of ls) file(l.terms); file(t, sha);
    ls.forEach((l, i) => db.prepare("INSERT INTO batch_lines (batch_id, proposal_id, position, terms_sha256) VALUES (?, ?, ?, ?)").run(t.proposal_id, l.proposal_id, i, l.terms_sha256)); return () => host.proposal(String(t.proposal_id))!; };
  return { db, host, file, fileBatch };
};
/** An invoice as the inbox files it, for the payment `n`. */
const invoice = (db: DB, n: number, o: { findings?: T[]; read_by?: string; total?: string } = {}) => {
  db.prepare("INSERT INTO ap_documents (sha256, filename, path, bytes, mime, source, text_chars, received_at) VALUES (?, 'x.pdf', 'mem:none', 1, 'application/pdf', 'upload', 9, '2026-12-02T09:00:00Z')").run(String(n).padStart(64, "d"));
  const id = `AP-${n}`, cols = (db.prepare("PRAGMA table_info(ap_invoices)").all() as { name: string; notnull: number; dflt_value: unknown; type: string }[]);
  const row: T = { id, vendor: `Supplier ${n} B.V.`, invoice_no: `INV-${n}`, currency: "EUR", total: o.total ?? `${1000 + n}.0${n}`, issue_date: "2026-12-01", status: "waiting_cfo", doc_kind: "invoice", doc_sha256: String(n).padStart(64, "d"), proposal_id: `P-${100 + n}`, read_by: o.read_by ?? "parser",
    findings_json: JSON.stringify(o.findings ?? []), reading_json: JSON.stringify({ vendor: `Supplier ${n} B.V.`, iban: null }), received_at: "2026-12-02T09:00:00Z", updated_at: "2026-12-02T09:00:00Z" };
  for (const c of cols) if (c.notnull && c.dflt_value === null && !(c.name in row)) row[c.name] = /INT|REAL/i.test(c.type) ? 0 : c.name.endsWith("_json") ? "[]" : `${c.name}-${n}`;
  const use = cols.map((c) => c.name).filter((c) => c in row);
  db.prepare(`INSERT INTO ap_invoices (${use.join(", ")}) VALUES (${use.map(() => "?").join(", ")})`).run(...use.map((k) => row[k]));
};

describe("what the checks noted on one invoice, where its payment is signed", () => {
  const REASON = "This supplier never bills <b>consulting</b>.";
  const NOTE = endedNote({ action: "hold", reason: REASON, decision_seq: 1, after: "supplier_added" }, false);
  const SPLIT = { code: "possible_split", level: "warn", detail: "possible split invoice: with AP-0040 (invoice BTX-2026-40, EUR 990.00, 2026-11-16) from the same supplier within 27 days, together EUR 1850.00, above the EUR 1000.00 the agent may pay alone, so the CFO decides" };

  it("one payment: the approver reads, in both languages and above the button, that the Checker held it before and why", async () => {
    for (const lang of ["en", "nl"] as const) {
      const w = world(lang), t = pay(1), other = lang === "en" ? "nl" : "en";
      w.file(t);
      invoice(w.db, 1);
      const clean = w.host.proposal("P-101")!;
      expect(clean.warnings.join(" ")).not.toContain("Checker");
      w.db.prepare("UPDATE ap_invoices SET findings_json = ? WHERE id = 'AP-1'").run(JSON.stringify([NOTE]));
      const p = w.host.proposal("P-101")!, said = { [lang]: p.warnings, [other]: p.other_language!.warnings } as Record<"en" | "nl", string[]>;
      expect(p.warnings).toHaveLength(clean.warnings.length + 1);
      expect(said.en.at(-1)).toBe(`The Checker agent held this invoice for a person earlier: ${REASON} After the supplier was added it was asked again, and it no longer does`);
      expect(said.nl.at(-1)).toMatch(/^De Checker, een AI-agent, hield deze factuur eerder tegen/);
      expect(said.nl.at(-1)).toContain(`“${REASON}”`);
      // What is signed is the same: the note is beside the terms, never in them.
      expect([p.terms_sha256, p.facts]).toEqual([clean.terms_sha256, clean.facts]);
      const r = await approvePage(p, t, lang);
      expect(r.button).toBe(true);
      expect(r.text).toContain(p.warnings.at(-1));
      expect(r.warn).toContain(p.warnings.at(-1));
      // Signed, cancelled or paid: no longer a question to anyone.
      w.db.prepare("UPDATE proposals SET status = 'EXECUTED' WHERE proposal_id = 'P-101'").run();
      expect(w.host.proposal("P-101")!.warnings.join(" ")).not.toContain("Checker");
    }
  });

  it("a line of a batch, for a Dutch reader: the other bill's number, the sum, the Checker's reason and any figure the check gives", () => {
    const w = world("nl"), get = w.fileBatch(batch([pay(1), pay(2)]));
    const unusual = { code: "unusual_amount", level: "warn", detail: "EUR 1002.02 is more than 3 times this supplier's usual EUR 100.00 (the median of 4 earlier invoices)" };
    invoice(w.db, 1, { findings: [NOTE as unknown as T, SPLIT] }); invoice(w.db, 2, { findings: [unusual] });
    const [one, two] = get().batch_card!.lines;
    expect(one!.warnings).toHaveLength(2);
    expect(one!.warnings[0]).toContain(REASON);
    for (const x of ["AP-0040", "BTX-2026-40", "EUR 1850.00", "samen"]) expect(one!.warnings[1]).toContain(x);
    expect(two!.warnings).toEqual(["EUR 1002,02 is meer dan 3 keer wat deze leverancier meestal rekent: EUR 100,00 (het midden van 4 eerdere facturen)"]);
  });
});

describe("a batch, as the engine answers it", () => {
  it("one cent changed in what is stored, in the batch or in a line: no button, and why, in both languages", () => {
    for (const change of ["batch", "line", "both"]) {
      const w = world(), t = batch([pay(1), pay(2)]), get = w.fileBatch(t);
      expect(get().batch_card!.problem).toBeUndefined();
      const altered = JSON.parse(JSON.stringify(t)) as { totals: T; lines: { terms: T }[] };
      if (change !== "line") altered.totals.EUR = "2003.04";
      if (change !== "batch") altered.lines[1]!.terms.amount = "1002.03";
      w.db.prepare("UPDATE proposals SET terms_json = ? WHERE proposal_id = 'P-0900'").run(JSON.stringify(altered));
      const p = get();
      expect(p.batch_card!.problem, change).toMatch(/cannot be signed/);
      expect(p.other_language!.batch_card!.problem, change).toMatch(/niet tekenen/);
      for (const NL of [false, true]) expect(page(NL ? "nl" : "en").noSign(p)).toMatch(NL ? /niets betaald/ : /Nothing is paid/);
    }
    // A line whose own hash is not its terms': refused though the total adds up and the batch's hash is right.
    const w = world(), t = batch([pay(1), pay(2)]); (t.lines as T[])[1]!.terms_sha256 = SHA;
    expect(w.fileBatch(t)().batch_card!.problem).toMatch(/no longer matches its SHA-256/);
  });

  it("the invoices beside it change nothing in it: another total on the list, the same signed amount", () => {
    const w = world(), get = w.fileBatch(batch([pay(1), pay(2)]));
    const before = get().batch_card;
    invoice(w.db, 1, { total: "999999.00" });
    expect(get().batch_card).toEqual(before);
  });

  it("what Purser warns about for one payment stands at that line, in the reader's language, before the button: a corrected invoice, a scan, a line on the bank's statement, a possible copy", () => {
    const w = world("nl");
    const get = w.fileBatch(batch([pay(1, { document_corrected: [{ field: "total", read: "10.01", now: "1001.01" }] }), pay(2), pay(3), pay(4), pay(5)]));
    invoice(w.db, 1); invoice(w.db, 2, { findings: [{ code: "read_from_scan", level: "warn", detail: "read from a scan: two readings agree" }], read_by: "claude-scan" }); invoice(w.db, 3); invoice(w.db, 4); invoice(w.db, 5);
    w.db.prepare("CREATE TABLE IF NOT EXISTS ap_clone_holds (hold_id TEXT PRIMARY KEY, invoice_id TEXT NOT NULL, other_invoice_id TEXT NOT NULL, proposal_id TEXT, created_at TEXT NOT NULL, released_at TEXT, released_by TEXT, release_how TEXT)").run();
    w.db.prepare("INSERT INTO ap_clone_holds (hold_id, invoice_id, other_invoice_id, proposal_id, created_at) VALUES ('CH-1', 'AP-4', 'AP-9', 'P-104', ?)").run(at);
    statementLine(w.db, "1003.03");
    const p = get(), nl = p.batch_card!.lines, en = p.other_language!.batch_card!.lines;
    expect(nl[0]!.warnings).toEqual(["Door een persoon aangepast: totaal: “1001.01”; Purser las “10.01”"]);
    expect(en[0]!.warnings).toEqual(["Changed by a person: total: “1001.01”; Purser read “10.01”"]);
    expect(nl[1]!.warnings).toEqual(["Dit is een scan, dus jij tekent hem: controleer de gelezen velden tegen de pagina"]);
    expect(en[1]!.warnings).toEqual([expect.stringMatching(/scan/)]);
    expect(nl[2]!.warnings).toHaveLength(1); expect(nl[2]!.warnings[0]).toMatch(/1[.,]003[.,]03/);
    expect(en[2]!.warnings).toHaveLength(1);
    expect(nl[3]!.warnings).toHaveLength(1); expect(nl[3]!.warnings[0]).toMatch(/AP-4/);
    expect(nl[4]!.warnings).toEqual([]);
    // Said once for the whole of it: a model read one of these invoices, and nobody can sign while a copy is held.
    expect(p).toMatchObject({ read_by_ai: true, copy_held: true });
    // A reader of text has them too, with the invoice's number; a page puts only what holds for the whole batch above it.
    expect(p.warnings.filter((x) => /^INV-\d: /.test(x))).toHaveLength(4);
    expect(page("nl").warningsOf(p).some((x) => /^INV-\d: /.test(x))).toBe(false);
    expect(page("nl").warningsOf(p)).toHaveLength(p.warnings.length - 4);
  });
});
function statementLine(db: DB, amount: string): void {
  const cols = db.prepare("PRAGMA table_info(bank_statement_entries)").all() as { name: string; notnull: number; dflt_value: unknown; type: string; pk: number }[];
  const have = db.prepare("PRAGMA table_info(bank_statements)").all() as typeof cols, st: T = { statement_sha256: SHA };
  for (const c of have) if (c.notnull && c.dflt_value === null && !(c.name in st)) st[c.name] = /INT/i.test(c.type) ? 1 : `${c.name}`;
  db.prepare(`INSERT INTO bank_statements (${Object.keys(st).join(", ")}) VALUES (${Object.keys(st).map(() => "?").join(", ")})`).run(...Object.values(st));
  const row: T = { statement_sha256: SHA, outcome: "unknown_end_to_end_id", credit_debit: "DBIT", reversal: 0, entry_status: "BOOK", amount_cents: Number(cents(amount)), currency: "EUR", booking_date: "2026-12-10", iban_sha256: SHA, end_to_end_id: "X", remittance: "" };
  for (const c of cols) if ((c.notnull || c.pk) && c.dflt_value === null && !(c.name in row)) row[c.name] = /INT/i.test(c.type) ? 1 : `${c.name}`;
  const use = cols.map((c) => c.name).filter((c) => c in row);
  db.prepare(`INSERT INTO bank_statement_entries (${use.join(", ")}) VALUES (${use.map(() => "?").join(", ")})`).run(...use.map((k) => row[k]));
  db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_sha256, iban_last4, bic, currency, method, status) VALUES ('b3', 'Supplier 3 B.V.', ?, '3003', 'COBADEFFXXX', 'EUR', 'LOCAL', 'ACTIVE')").run(SHA);
}

// --- The pages, by their own script over the plainest of documents --------------------------------------------------------
class Node { kids: (Node | string)[] = []; dataset: T = {}; hidden = false; id = ""; onclick: unknown = null; constructor(readonly tag: string, readonly cls = "") {}
  append(...k: (Node | string)[]) { this.kids.push(...k); } setAttribute() { /* not read here */ } get classList() { return { add: () => undefined }; }
  replaceChildren(...k: (Node | string)[]) { this.kids = k; } querySelectorAll(q: string): Node[] { return this.all(q.slice(1)); } get childNodes() { return this.kids; }
  get text(): string { return this.kids.map((k) => (typeof k === "string" ? k : k.text)).join(" "); }
  all(cls: string): Node[] { return this.kids.flatMap((k) => (typeof k === "string" ? [] : [...(k.cls.split(" ").includes(cls) ? [k] : []), ...k.all(cls)])); } }
const el = (tag: string, cls?: string, kids?: unknown) => { const e = new Node(tag, cls ?? ""); for (const k of [kids].flat(9)) if (k !== null && k !== undefined && k !== false) e.append(k as Node); return e; };
const dom = { el, note: (s: string, tone?: string) => el("p", `note-${tone ?? "info"}`, s), btn: (s: string) => el("button", "btn", s), dl: (ps: unknown[][]) => el("dl", "", ps.map(([k, v]) => [el("dt", "", k), el("dd", "", v)])), t: (k: string) => k, setTimeout: () => 0, Date };
interface Page { noSign(p: object): string | null; warningsOf(p: object): string[]; batchView(p: object): Node | null }
const page = (lang: "en" | "nl"): Page => runInNewContext(`${KEY_STEP_JS};({noSign,warningsOf,batchView})`, { ...dom, NL: lang === "nl" }) as Page;
interface Model { blocked: string[]; shown: { path: string }[]; batch: { lines: { id: string; payee: string; invoice_no: string; amount: string; account: string }[] } | null }
const avModel = (new Function(`${APPROVE_TERMS_JS};return avModel`) as () => (t: T, lang: "en" | "nl") => Model)();
const view = (t: T, over: object = {}): ProposalView => ({ id: "P-0900", kind: String(t.kind), status: "PENDING_APPROVAL", terms_sha256: SHA, challenge: "c", ...termsFacts(t, "en"), ...over }) as ProposalView;
const complete = (n: Node, c: BatchCard) => {
  expect(n.all("bt-line")).toHaveLength(c.count);
  for (const x of c.totals) expect(n.all("bt-total").map((e) => e.text)).toContain(x);
  c.lines.forEach((l, i) => { const said = n.all("bt-line")[i]!.text; for (const x of [l.payee, l.amount, l.account, ...l.warnings]) expect(said).toContain(x); });
};

describe("the message to Slack or Teams", () => {
  it("names the total, and every payment with its amount and the account's last four; a batch that cannot be signed says only that", () => {
    const say = (t: T) => { const w = world(); w.fileBatch(t); return noticeFor(w.db, "P-0900", "https://relay.example.invalid/approve/P-0900")!; };
    const n = say(twenty);
    expect(n.headline).toBe("[TEST MONEY] Batch P-0900 waits for the CFO's passkey: EUR 15,150.70 and USD 5,060.20 in 20 payments");
    expect(n.lines).toHaveLength(21);
    expect(n.lines[1]).toBe("Supplier 1 B.V.: EUR 1,001.01, account ending 3001");
    expect(n.lines[4]).toBe("Supplier 4 B.V.: USD 1,004.04, account ending 7004");
    const blocks = slackPayload(n).blocks as { text?: { text: string } }[];
    expect(blocks[1]!.text!.text).toContain("Supplier 20 B.V.");
    const bad = say(batch([pay(1), pay(2)], { totals: { EUR: "2003.02" } }));
    expect(bad.headline).toContain("cannot be signed");
    expect(JSON.stringify(bad)).not.toContain("2003.02");
  });
});

describe("what stands above the button", () => {
  it("Pay all ready and Pay selected: the whole card, then the button; no button when it cannot be signed or a copy is held", () => {
    const above = (p: ProposalView, o: object) => el("div", "", runInNewContext(`${KEY_STEP_JS};${AWX_JS};batchAbove(p,o)`, { ...dom, NL: false, L: { lang: "en" }, ME: null, S: {}, p, o, pmw: (k: string) => k, aiLine: (s: string) => el("p", "ai", s), signSay: () => el("div", "say"), mayFree: () => false, signTerms: () => undefined, fileSlots: () => [] }));
    const sign = el("button", "sign", "Sign"), p = view(twenty), n = above(p, { sign, wait: el("p", "wait", "waits") });
    complete(n, p.batch_card!);
    expect(n.text.indexOf("Sign")).toBeGreaterThan(n.text.indexOf("Supplier 20 B.V."));
    expect(n.all("wait")).toHaveLength(0);
    for (const q of [view(batch([pay(1), pay(2)], { totals: { EUR: "2003.02" } })), view(twenty, { batch_card: undefined }), view(twenty, { copy_held: true })]) {
      const m = above(q, { sign });
      expect(m.all("sign")).toHaveLength(0);
      expect(m.all("note-bad")).toHaveLength(1);
    }
    // Both places draw exactly this, from the engine's answer; the list's own invoices are only named when they are not in it.
    const html = consolePage("n", { origin: "https://app.example.invalid", rpId: "app.example.invalid" } as never);
    expect(html.match(/\bbatchAbove\(p,\{sign/g)).toHaveLength(2);
    expect(html).toContain("more:out.length?[batchTable(out,r,null)]:[]");
  });

  it("a batch that is held is let go only after the same card, whole; without it there is no button", () => {
    const run = (p: ProposalView) => {
      const drawn: Node[] = [], ctx = { ...dom, NL: false, p, drawn, OB_KIND: "bank_file_payment", opsOver: () => false, obw: (k: string) => k, eng: {}, h: { state: "held", reason: "x" } };
      runInNewContext(`${KEY_STEP_JS};${HELD_JS};var o={said:el('div'),approve:true,draw:(k)=>{const b=el('div','box',k);drawn.push(b)}};const P=decidedParts(p,o);heldView(p,eng,h,o,P)`, ctx);
      const look = drawn[0]!.all("btn").find((b) => b.id === "held-look")!; (look.onclick as () => void)();
      return drawn.at(-1)!;
    };
    const p = view(twenty, { status: "APPROVED" }), n = run(p);
    complete(n, p.batch_card!);
    expect(n.all("btn").some((b) => b.id === "held-yes")).toBe(true);
    const bad = run(view(twenty, { status: "APPROVED", batch_card: undefined, facts: [] }));
    expect(bad.all("btn").some((b) => b.id === "held-yes")).toBe(false);
    expect(bad.all("note-bad")).toHaveLength(1);
  });

  it("the payment card, by the console's own script: the button under a good payment and a good batch; none without the amount or the payee, or for a batch that was changed", () => {
    for (const lang of ["en", "nl"] as const) {
      const stored = { "purser.cloud.language": lang, "purser.cloud.session": JSON.stringify({ token: "test", exp: Date.now() + 3_600_000 }) };
      const payCard = runPage<(o: object) => FakeElement>(consolePage("n", { origin: ORIGIN, rpId: RPID, engine: true } as never), "payCard", { origin: ORIGIN, meta: "purser-cloud", stored });
      const eng = { my_passkey: { credential_id: "AAAA", label: "Test CFO" }, my_passkeys: [{ credential_id: "AAAA" }], cancel_window: null, alert_channels: 1 };
      const card = (p: ProposalView) => {
        const box = payCard({ inv: { id: "AP-1", status: "waiting_cfo", currency: "EUR", proposal: p }, eng, approve: true, write: false, moved: () => undefined }), all = box.descendants();
        return { text: textOf(box), sign: all.filter((e) => e.tagName === "button" && e.classList.contains("sign")).length, bad: all.filter((e) => e.classList.contains("note-bad")).map((e) => textOf(e)) };
      };
      const f = termsFacts(pay(1), lang).facts, over = (facts: unknown) => view(pay(1), { ...termsFacts(pay(1), lang), facts }), filed = (t: T) => world(lang).fileBatch(t)();
      const good = card(over(f));
      expect(good).toMatchObject({ sign: 2, bad: [] }); // the button, and the phone's bar that holds the way to it in reach
      for (const x of [f[0]![1], "Supplier 1 B.V."]) expect(good.text).toContain(x);
      const whole = card(filed(twenty));
      expect(whole).toMatchObject({ sign: 2, bad: [] });
      for (let n = 1; n <= 20; n++) expect(whole.text).toContain(`Supplier ${n} B.V.`);

      const [amount, payee] = f, unseen = lang === "en" ? /cannot show the amount and who is paid, so there is no button to sign\. Nothing is paid\.$/ : /kan niet laten zien hoeveel er wordt betaald en aan wie\..*Er wordt niets betaald\.$/;
      for (const facts of [undefined, [], [amount], [[amount![0], ""], payee], [amount, [payee![0], " "]]]) expect(card(over(facts)), JSON.stringify(facts)).toMatchObject({ sign: 0, bad: [expect.stringMatching(unseen)] });

      const changed = JSON.parse(JSON.stringify(twenty)) as { lines: { terms: T }[] }, card20 = view(twenty).batch_card!;
      changed.lines[4]!.terms.amount = "1005.06";
      const tampered = card(filed(changed as unknown as T));
      expect(tampered.sign).toBe(0);
      expect(tampered.bad).toHaveLength(1);
      const unread = lang === "en" ? /cannot show every payment/ : /kan niet elke betaling in deze batch laten zien/;
      for (const batch_card of [undefined, { ...card20, lines: card20.lines.slice(1) }, { ...card20, lines: card20.lines.map((l, i) => (i ? l : { ...l, payee: "" })) }]) {
        expect(card(view(twenty, { batch_card }))).toMatchObject({ sign: 0, bad: [expect.stringMatching(unread)] });
      }
    }
  });
});

/** The approval page's whole script, run as the browser runs it, over the engine's own answer: what stands on the screen. */
async function approvePage(p: ProposalView, t: T, lang: "en" | "nl"): Promise<{ text: string; button: boolean; bad: string[]; warn: string[]; links: string[] }> {
  class N { kids: (N | string)[] = []; dataset: T = {}; className = ""; id = ""; type = ""; dir = ""; isConnected = true; hidden = false; constructor(readonly tag: string) {}
    append(...k: (N | string)[]) { this.kids.push(...k); } replaceChildren(...k: (N | string)[]) { this.kids = k; } setAttribute() { /* not read here */ } removeAttribute() { /* not read here */ } addEventListener() { /* nothing is pressed here */ } querySelectorAll(): N[] { return []; } querySelector(): N | null { return null; } remove() { /* not read here */ }
    set textContent(v: string) { this.kids = [v]; } get textContent(): string { return this.kids.map((k) => (typeof k === "string" ? k : k.textContent)).join(" "); }
    all(): N[] { return this.kids.flatMap((k) => (typeof k === "string" ? [] : [k, ...k.all()])); } }
  const html = approveViewPage("n", { origin: ORIGIN, rpId: RPID }), main = new N("main"), words = new N("script"), id = p.id;
  const cut = (from: string) => { const a = html.indexOf(from) + from.length; return html.slice(a, html.indexOf("</script>", a)); };
  words.append(cut('<script type="application/json" id="av-words" nonce="n">'));
  const meta = html.match(/<meta name="purser-approve" content="([^"]*)">/)![1]!.replace(/&quot;/g, '"').replace(/&amp;/g, "&");
  const answers: Record<string, unknown> = { [`/v1/engine/proposals/${id}`]: { proposal: p }, [`/v1/engine/proposals/${id}/terms`]: { proposal_id: id, status: p.status, terms_sha256: p.terms_sha256, canonical: canonicalTerms(t as Terms), expires_at: at },
    "/v1/engine": { my_passkey: { credential_id: "AAAA", label: "Test CFO" }, my_passkeys: [{ credential_id: "AAAA" }], cancel_window: null, alert_channels: 1 }, "/v1/me": { scopes: ["approve"] } };
  const store = { getItem: (k: string) => (k === "purser.cloud.session" ? JSON.stringify({ token: "t", exp: Date.now() + 60_000 }) : k === "purser.cloud.language" ? lang : null), setItem: () => undefined, removeItem: () => undefined };
  const document = { getElementById: (x: string) => (x === "av" ? main : x === "av-words" ? words : main.all().find((e) => e.id === x) ?? null), createElement: (x: string) => new N(x), createTextNode: (x: string) => x, documentElement: { dataset: {} }, body: new N("body"), querySelectorAll: () => [], title: "",
    querySelector: (q: string) => (q.includes("purser-approve") ? { content: meta, getAttribute: () => meta } : null), addEventListener: () => undefined };
  const g: T = { document, sessionStorage: store, localStorage: store, location: { pathname: `/approve/${id}`, origin: ORIGIN, hash: "" }, navigator: { language: lang, credentials: {} }, PublicKeyCredential: function PublicKeyCredential() { /* there */ }, crypto: globalThis.crypto, TextEncoder, TextDecoder, Uint8Array, ArrayBuffer, Date, btoa, atob, setTimeout, clearTimeout, URL, addEventListener: () => undefined, console,
    fetch: (path: string) => Promise.resolve({ ok: path in answers, status: path in answers ? 200 : 404, statusText: "none", json: () => Promise.resolve(JSON.parse(JSON.stringify(answers[path] ?? { error: path }))) }) };
  g.window = g; g.self = g; g.matchMedia = () => ({ matches: false }); g.MutationObserver = class { observe() { /* the focus and what is said: test/browser/everyone.check.ts */ } };
  runInNewContext(`(()=>{${cut('<script type="module" nonce="n">')}\n})()`, g);
  for (let n = 0; n < 200 && !main.all().some((e) => e.className === "act"); n++) await new Promise((r) => setTimeout(r, 5));
  return { text: main.textContent, button: main.all().some((e) => e.id === "av-approve"), bad: main.all().filter((e) => e.className === "note bad").map((e) => e.textContent), warn: main.all().filter((e) => e.className === "note warn").map((e) => e.textContent), links: main.all().filter((e) => e.tag === "a").map((e) => (e as N & { href?: string }).href ?? "") };
}

describe("the approval page, by its own script", () => {
  const show = async (t: T, lang: "en" | "nl", over: Partial<ProposalView> = {}) => { const w = world(lang), get = w.fileBatch(t); return approvePage({ ...get(), ...over }, t, lang); };
  const crossed = (): T => { const t = batch([pay(1), pay(2)]); (t.lines as T[])[1]!.terms_sha256 = SHA; return t; };

  it("offers the button for a batch that is whole, under every line of it", async () => {
    for (const lang of ["en", "nl"] as const) {
      const r = await show(twenty, lang);
      expect(r).toMatchObject({ button: true, bad: [] });
      for (let n = 1; n <= 20; n++) expect(r.text).toContain(`Supplier ${n} B.V.`);
    }
  });

  it("each payment of a batch that waits leads to where it is taken out; an account that is not the one on file leaves no button to sign", async () => {
    for (const lang of ["en", "nl"] as const) {
      const t = batch([pay(1), pay(2)]), ids = (t.lines as { proposal_id: string }[]).map((l) => l.proposal_id), removals = ids.map((line) => ({ line, challenge: "x" }));
      const r = await show(t, lang, { removals });
      expect(r.button).toBe(true);
      expect(r.links.filter((h) => h.startsWith("/#/batch/")).map((h) => h.split("/").at(-1))).toEqual(ids);
      const other = await show(t, lang, { removals, account_differs: true });
      expect(other).toMatchObject({ button: false, bad: [expect.stringMatching(lang === "en" ? /not the one on file now, so nobody can sign it/ : /Niemand kan dit tekenen/)] });
      expect(other.links.filter((h) => h.startsWith("/#/batch/"))).toHaveLength(2);
      expect((await show(t, lang)).links.filter((h) => h.startsWith("/#/batch/"))).toEqual([]);
    }
  });

  it("a payment in a waiting batch has no button on its own page: it leads to the batch, which is signed as one", async () => {
    const t = pay(1), hash = termsHash(t as Terms);
    for (const lang of ["en", "nl"] as const) {
      const one = (over: Partial<ProposalView> = {}) => approvePage(view(t, { id: t.proposal_id, terms_sha256: hash, challenge: challengeFor(hash), ...over }), t, lang);
      expect(await one()).toMatchObject({ button: true });
      const r = await one({ in_batch: "P-0099" });
      expect(r).toMatchObject({ button: false, bad: [] });
      expect(r.text).toContain(lang === "en" ? "This payment is in batch P-0099, which is signed or cancelled as one." : "Deze betaling zit in batch P-0099. Die onderteken of annuleer je als geheel.");
      expect(r.links).toContain("/approve/P-0099");
      // Decided already: its status is said, and no batch waits for it.
      expect((await one({ status: "EXECUTED" })).links).toEqual(["/#/invoices"]);
    }
  });

  it("a line whose own hash is not that of the terms beside it, in a batch whose hash, total and count are right: no button, and both the page and the engine say so", async () => {
    for (const lang of ["en", "nl"] as const) {
      const r = await show(crossed(), lang);
      expect(r.button).toBe(false);
      expect(r.bad).toHaveLength(2);
      expect(r.bad[0]).toMatch(lang === "en" ? /a payment in this batch no longer matches its SHA-256/ : /de SHA-256 van een betaling in deze batch klopt niet meer/);
      expect(r.bad[1]).toBe(MESSAGES[lang]["ph.batch_changed"]);
    }
  });

  it("each of the two stops it alone: the page's own hash when the engine says nothing, and the engine's word when the page finds nothing", async () => {
    const signedAs = (b: T) => ({ terms_sha256: termsHash(b as Terms), challenge: challengeFor(termsHash(b as Terms)) });
    const t = crossed(), quiet = await approvePage(view(t, signedAs(t)), t, "en");
    expect(quiet.button).toBe(false);
    expect(quiet.bad).toEqual([expect.stringMatching(/a payment in this batch no longer matches its SHA-256/)]);
    const whole = batch([pay(1), pay(2)]), card = view(whole).batch_card!, told = { batch_card: { ...card, problem: "The engine found something." } };
    expect(await approvePage(view(whole, { ...signedAs(whole), ...told }), whole, "en")).toMatchObject({ button: false, bad: ["The engine found something."] });
    expect(await approvePage(view(whole, { ...signedAs(whole), batch_card: undefined }), whole, "en")).toMatchObject({ button: false, bad: [expect.stringMatching(/cannot show every payment/)] });
  });
});

// --- Every kind a person can sign -----------------------------------------------------------------------------------------
const merchant = { name: "Stockline", url: "https://stockline.example", country: "NL" }, items = [{ name: "Query", quantity: "1", unit_price: "25.00" }];
const add = { kind: "payee_add", vendor: "Bergtex GmbH", iban: "DE89370400440532013000", bic: "COBADEFFXXX", bank: { iban: "DE89370400440532013000", currency: "EUR", method: "LOCAL" }, account: "IBAN DE89…3000", address: { street: "Weg 1", postcode: "10115", city: "Berlin" }, verification: { by: "J. Vos", how: "called on the number in the contract" } };
/** One example of each kind, the amount its page must show and who is paid. No money: null. */
const KINDS: Record<string, { t: T; pays: [string, string] | null }> = {
  invoice_payment: { t: pay(1), pays: ["1,001.01", "Supplier 1 B.V."] },
  supplier_payment: { t: dollars(1), pays: ["1,001.01", "Supplier 1 B.V."] },
  bank_file_payment: { t: { kind: "bank_file_payment", expires_at: at, invoice_no: "INV-1", vendor: "Bergtex GmbH", amount: "1850.00", currency: "EUR", reference: "INV-1", requested_execution_date: "2026-12-23", creditor: { name: "Bergtex GmbH", iban_last4: "3000", iban_sha256: SHA, bic: "COBADEFFXXX", beneficiary_id: "b1" }, debtor: { name: "Northwind", iban: "BE68539007547034", bic: "GKCCBEBB" }, payee_check: { result: "match", checked_at: at } }, pays: ["1,850.00", "Bergtex GmbH"] },
  [BATCH_KIND]: { t: twenty, pays: ["15,150.70", "Supplier 1 B.V."] },
  refund_batch: { t: { kind: "refund_batch", total: "0.30", customer: "0x" + "1".repeat(40), refunds: [{ to: "0x" + "1".repeat(40), amount: "0.30", sale_id: "7" }], reason: "wrong stock" }, pays: ["0.30", "0x1111"] },
  mandate_replace: { t: { kind: "mandate_replace", option: "A", query_price: "0.05", upstream_price: "0.04", margin: "0.01", total_budget: "20.00", currency: "USDZ", steps: [{ order: "1", agent: "sourcing", cap: "0.04", budget: "12.00", payees: ["0x" + "2".repeat(40)] }] }, pays: ["20.00", "0x2222"] },
  task_card: { t: { kind: "task_card", label: "Hotel", amount: "180.00", currency: "EUR", merchant_categories: ["7011"], valid_until: at, purpose: "trade fair", asked_by: "cfo-at-runner" }, pays: ["180.00", "a hotel"] },
  agent_onboard: { t: { kind: "agent_onboard", display_name: "Acme Bot", agent_id: "ext:acme", purpose: "ads", card: { per_tx: "50.00", monthly: "500.00", currency: "EUR" } }, pays: ["500.00", "merchants the agent pays"] },
  quarantine_release: { t: { kind: "quarantine_release", action: "return", amount: "12.00", originator: "Unknown Ltd", to: "0x" + "3".repeat(40), tx_hash: "0x" + "4".repeat(64) }, pays: ["12.00", "Unknown Ltd"] },
  airi_purchase: { t: { kind: "airi_purchase", agent: "sourcing", amount: "25.00", currency: "EUR", merchant, items, description: "stock data" }, pays: ["25.00", "Stockline"] },
  icc_purchase: { t: { kind: "icc_purchase", agent: "sourcing", amount: "25.00", currency: "EUR", merchant, items, description: "stock data", expires_at: at }, pays: ["25.00", "Stockline"] },
  mcp_firewall_call: { t: { kind: "mcp_firewall_call", tool: "create_transfer", upstream: "bank", action: "money_out", payee: "Bergtex GmbH", amount: "10.00", currency: "EUR", reference: null, arguments: '{"amount":"10.00","to":"Bergtex GmbH"}', arguments_sha256: SHA }, pays: ["10.00", "Bergtex GmbH"] },
  policy_change: { t: { kind: "policy_change", reason: "year end", changes: [{ key: "alone.eur", label: "Limit to pay alone", from: "100.00", to: "250.00" }] }, pays: null },
  payee_add: { t: add, pays: null },
  payee_change: { t: { kind: "payee_change", vendor: "Bergtex GmbH", new_iban: "DE89370400440532013000", new_bic: "COBADEFFXXX", old_iban_last4: "4242", verification: add.verification }, pays: null },
  dev_test: { t: { kind: "dev_test", label: "Dev test", purpose: "a test" }, pays: null },
};
/** Kinds no page shows, so no page signs them: filed and signed nowhere in Purser Cloud, and refused on the phone as "cannot be approved". */
const NO_BUTTON = ["fx_conversion", "token_financing", "owners_execute", NOTARY_ENROLMENT_KIND, PARTNER_ENROLMENT_KIND];
const STOPS: T[] = [{ key: "freeze", label: "Emergency stop", from: "", to: "on" }, { key: "freeze", label: "Emergency stop", from: "on", to: "" }];

describe("every kind a person can sign", () => {
  it("is here: the kinds with bound terms, the kinds that pay, and each one the phone page knows", () => {
    const phone = [...readFileSync(new URL("../src/approve/client.ts", import.meta.url), "utf8").split("function describeKind")[1]!.split("\nconst cap1")[0]!.matchAll(/kind === "([a-z_]+)"/g)].map((m) => m[1]!);
    expect([...new Set([...Object.keys(TERMS_BINDINGS), ...PAYMENT_KINDS, BATCH_KIND, NOTARY_ENROLMENT_KIND, PARTNER_ENROLMENT_KIND, ...phone])].sort()).toEqual([...Object.keys(KINDS), ...NO_BUTTON].sort());
    expect([...MOVES_NOTHING].sort()).toEqual(Object.keys(KINDS).filter((k) => KINDS[k]!.pays === null).sort());
  });

  it.each(Object.entries(KINDS))("%s: the page has facts for it, and an amount and a payee when it moves money; without them there is no button", (kind, { t, pays }) => {
    for (const lang of ["en", "nl"] as const) {
      const f = termsFacts(t, lang), said = page(lang);
      expect(f.facts.length, kind).toBeGreaterThan(0);
      for (const [k, v] of f.facts) { expect(k.trim(), kind).not.toBe(""); expect(v.trim(), `${kind}: ${k}`).not.toBe(""); }
      expect(said.noSign({ kind, ...f }), kind).toBeNull();
      if (!pays) continue;
      const dutch = (x: string) => x.replace(/[.,]/g, (c) => (c === "." ? "," : "."));
      expect([pays[0], dutch(pays[0])].some((x) => f.facts[0]![1].includes(x)), `${kind}: ${f.facts[0]![1]}`).toBe(true);
      expect(f.batch_card ? f.batch_card.lines[0]!.payee : f.facts[1]![1], kind).toContain(pays[1]);
      // Take the facts away, the amount, or the payee: no button, and a sentence that nothing is paid.
      const gone = f.batch_card ? [{ facts: [] }, { facts: f.facts }, { batch_card: { ...f.batch_card, totals: [] } }, { batch_card: { ...f.batch_card, lines: f.batch_card.lines.slice(1) } }, ...(["payee", "amount", "account"] as const).map((x) => ({ batch_card: { ...f.batch_card!, lines: [{ ...f.batch_card!.lines[0]!, [x]: "" }, ...f.batch_card!.lines.slice(1)] } }))]
        : [{}, { facts: [] }, { facts: f.facts.slice(0, 1) }, { facts: [["Amount", ""], f.facts[1]] }, { facts: [f.facts[0], ["Payee", " "]] }, { facts: [f.facts[0], ["Payee", null]] }, { facts: [f.facts[0], ["Payee"]] }, { facts: [f.facts[0], null] }, { facts: [["Amount", 10], f.facts[1]] }];
      for (const g of gone) expect(said.noSign({ kind, ...g }), `${kind}: ${JSON.stringify(g).slice(0, 80)}`).toMatch(lang === "en" ? /no button to sign\. Nothing is paid\.$/ : /geen knop om te tekenen\. Er wordt niets betaald\.$/);
    }
  });

  it.each(NO_BUTTON)("%s: no page shows what it pays, so none offers a button", (kind) => {
    for (const t of [{ kind }, { kind, amount: "10.00", currency: "EUR", advance: "10.00", buy_amount: "10.00", buy_currency: "EUR" }]) {
      expect(page("en").noSign({ kind, ...termsFacts(t, "en") })).toMatch(/Nothing is paid/);
      expect(describeTerms(t, {}).approvable).toBe(false);
    }
  });

  it("a kind this page has never heard of gets no button, whatever it says", () => {
    expect(page("en").noSign({ kind: "new_way_to_pay", ...termsFacts({ kind: "new_way_to_pay", amount: "10.00" }, "en") })).toMatch(/Nothing is paid/);
    expect(page("en").noSign({ facts: [] })).toMatch(/Nothing is paid/);
  });

  it("the stop of all payments, on and off, says what changes; loosening says so in both languages", () => {
    for (const c of STOPS) for (const lang of ["en", "nl"] as const) {
      const f = termsFacts({ kind: "policy_change", reason: "x", changes: [c] }, lang);
      expect(f.facts[0]![0]).toBe("Emergency stop");
      expect(f.warnings.length).toBe(c.to === "" ? 1 : 0);
      if (c.to === "") expect(f.warnings[0]).toMatch(lang === "en" ? /^This loosens/ : /^Dit maakt een regel minder streng/);
    }
  });

  it("a new supplier: the whole account, in both languages, with where it was confirmed", () => {
    for (const [lang, label] of [["en", "Account"], ["nl", "Rekening"]] as const) {
      const f = termsFacts(add, lang).facts;
      expect(f[0]![1]).toBe("Bergtex GmbH");
      expect(f[1]).toEqual([label, "DE89 3704 0044 0532 0130 00"]);
      expect(f.at(-1)![1]).toContain("called on the number in the contract");
    }
    const us = termsFacts({ ...add, iban: "", bank: { accountNumber: "123456789", routingType: "aba", routingValue: "026009593", swiftCode: "", currency: "USD", method: "LOCAL" } }, "en").facts;
    expect(us[1]![1]).toBe("123456789");
    expect(us[2]![1]).toContain("ABA 026009593");
  });

  it("the card is carried by every page that signs, and draws no HTML", () => {
    expect(BATCH_CARD_JS).not.toMatch(/innerHTML|insertAdjacent/);
    for (const s of [approveViewPage("n", { origin: "https://a.example.invalid", rpId: "a.example.invalid" }), consolePage("n", { origin: "https://a.example.invalid", rpId: "a.example.invalid" } as never)]) expect(s).toContain("function noSign(p,lang)");
  });
});

// An earlier payment request of the same invoice (cloud/src/billState.ts). Known to be out: no button. Not known: the button stays, with one line above it.
describe("beside the button that signs: an earlier payment of the same invoice", () => {
  const W = { en: { out: "An earlier payment for this invoice is already on its way. Do not pay it again.", unknown: "An earlier payment for this invoice has no answer yet. Look at the bank before you sign.", b_out: "An earlier payment for an invoice in this batch is already on its way. Do not sign this batch.", b_unknown: "An earlier payment for an invoice in this batch has no answer yet. Look at the bank before you sign." },
    nl: { out: "Een eerdere betaling voor deze factuur is al onderweg. Betaal hem niet nog eens.", unknown: "Een eerdere betaling voor deze factuur heeft nog geen antwoord. Kijk bij de bank voor je tekent.", b_out: "Een eerdere betaling voor een factuur in deze batch is al onderweg. Teken deze batch niet.", b_unknown: "Een eerdere betaling voor een factuur in deze batch heeft nog geen antwoord. Kijk bij de bank voor je tekent." } };
  const eng = { my_passkey: { credential_id: "AAAA", label: "Test CFO" }, my_passkeys: [{ credential_id: "AAAA" }], cancel_window: null, alert_channels: 1 };
  const cards = (lang: "en" | "nl") => { const payCard = runPage<(o: object) => FakeElement>(consolePage("n", { origin: ORIGIN, rpId: RPID, engine: true } as never), "payCard", { origin: ORIGIN, meta: "purser-cloud", stored: { "purser.cloud.language": lang, "purser.cloud.session": JSON.stringify({ token: "test", exp: Date.now() + 3_600_000 }) } });
    return (inv: object, unsettled: object[] | undefined, o: object = {}) => { const box = payCard({ inv: { id: "AP-1", currency: "EUR", ...inv }, eng, approve: true, write: false, moved: () => undefined, unsettled: () => unsettled, ...o }), all = box.descendants(); return { text: textOf(box), buttons: all.filter((e) => e.tagName === "button").length, sign: all.filter((e) => e.tagName === "button" && e.classList.contains("sign")).length, all }; }; };
  const U = (why: string, proposal_id = "P-0") => ({ proposal_id, why });
  it.each(["en", "nl"] as const)("the payment card (%s)", (lang) => {
    const card = cards(lang), p = view(pay(1), termsFacts(pay(1), lang)), wait = { status: "waiting_cfo", proposal: p };
    for (const none of [[], [U("unread", p.id)]]) { const c = card(wait, none); expect(c.sign).toBe(2); for (const w of Object.values(W[lang])) expect(c.text).not.toContain(w); }
    for (const own of [undefined, [U("out", p.id)], [U("sent", p.id)], [U("another", p.id)]]) { const c = card(wait, own); expect([c.sign, c.text.includes(W[lang].unknown)], JSON.stringify(own)).toEqual([2, true]); }
    const out = card(wait, [U("another"), U("out", "P-9")]);
    expect([out.buttons, out.text.includes(W[lang].out), out.text.includes(W[lang].unknown)]).toEqual([0, true, false]);
    expect(out.text).not.toMatch(/Face ID/);
    for (const why of ["sent", "another", "unread"]) {
      const c = card(wait, [U(why)]); expect([c.sign, c.text.includes(W[lang].unknown)], why).toEqual([2, true]);
const note = c.all.findIndex((e) => e.classList.contains("note-warn") && textOf(e) === W[lang].unknown), acts = c.all.findIndex((e) => e.classList.contains("acts")); expect(note, "directly above the button").toBeGreaterThan(0); expect(c.all.slice(note, acts).every((e) => c.all[note] === e || c.all[note]!.descendants().includes(e))).toBe(true);
    }
  });
  it.each(["en", "nl"] as const)("an invoice that is ready: nothing files a new payment over one that is out (%s)", (lang) => {
    const card = cards(lang), ready = { status: "ready", payable: true };
    expect(card(ready, [], { write: true }).buttons).toBeGreaterThan(0);
    const out = card(ready, [U("out")], { write: true }); expect([out.buttons, out.text.includes(W[lang].out)]).toEqual([0, true]);
    const un = card(ready, [U("sent")], { write: true }); expect(un.buttons).toBeGreaterThan(0); expect(un.text).toMatch(lang === "en" ? /Look at the bank before you/ : /Kijk bij de bank voor je/);
  });
  it("a batch: said at its line, and no button for a batch with one that is out", () => {
    const above = (p: ProposalView, lang: "en" | "nl") => el("div", "", runInNewContext(`${KEY_STEP_JS};${AWX_JS};batchAbove(p,o)`, { ...dom, NL: lang === "nl", L: { lang }, ME: null, S: {}, p, o: { sign: el("button", "sign", "Sign") }, pmw: (k: string) => k, aiLine: (s: string) => el("p", "ai", s), signSay: () => el("div", "say"), mayFree: () => false, signTerms: () => undefined, fileSlots: () => [] }));
    const id = view(twenty).batch_card!.lines[3]!.id;
    for (const lang of ["en", "nl"] as const) for (const state of ["out", "unknown"] as const) {
      const n = above(view(twenty, { ...termsFacts(twenty, lang), batch_card: view(twenty).batch_card, earlier: [{ proposal_id: id, state }] } as never), lang);
      expect(n.all("sign")).toHaveLength(state === "out" ? 0 : 1);
      expect(n.all("bt-line").map((l) => l.text.includes(W[lang][state]))).toEqual(twenty.lines ? (twenty.lines as unknown[]).map((_, i) => i === 3) : []);
      expect(n.text).toContain(W[lang][`b_${state}`]);
    }
  });
  it.each(["en", "nl"] as const)("the phone's approval page (%s)", async (lang) => {
    const p = view(pay(1), { id: String(pay(1).proposal_id), ...termsFacts(pay(1), lang), terms_sha256: termsHash(pay(1) as Terms), challenge: challengeFor(termsHash(pay(1) as Terms)) }), page = (state?: string) => approvePage({ ...p, ...(state ? { earlier: [{ proposal_id: p.id, state }] } : {}) } as ProposalView, pay(1), lang);
    const base = await page(); expect(base.button, base.text).toBe(true);
    const out = await page("out"); expect([out.button, out.bad]).toEqual([false, [W[lang].out]]);
    const un = await page("unknown"); expect([un.button, un.text.includes(W[lang].unknown)]).toEqual([true, true]);
  });
});
