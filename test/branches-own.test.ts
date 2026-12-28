// Ask Purser inside a company, answered by code (cloud/src/ask/own.ts): the answers the other tests of it leave. How many
// invoices wait, are held or are late when there is more than one or more than five, a payment sent or in the bank's
// file, money in more than one currency, a supplier that is not on file, VAT lines without a code, a pilot's cap, and who
// can open the company; each in English and in Dutch. Another company's rows stand beside them and are never in an answer.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ensureSchema } from "../cloud/src/app.js";
import { ownAnswer, type OwnAnswer } from "../cloud/src/ask/own.js";
import type { AskContext } from "../cloud/src/ask/context.js";
import { sqliteSql } from "../cloud/src/node.js";
import { PILOT_DEFAULTS, setCompanyMode } from "../cloud/src/pilot.js";
import { recordTestKyb } from "./support/pilotKyb.js";

const NOW = new Date("2026-11-20T10:00:00Z"), ISO = NOW.toISOString();
const A = "t_ownbranches1", B = "t_ownbranches2";
let sql: ReturnType<typeof sqliteSql>, seq = 0;

/** What a person reads, with ordinary spaces. */
const plain = (a: OwnAnswer | null) => (a ? a.text.replace(/\u00a0/g, " ") : null);
const answer = (q: string, lang: "en" | "nl" = "en", o: { tenantId?: string; owner?: boolean; context?: AskContext | null } = {}) =>
  ownAnswer({ sql, tenantId: o.tenantId ?? A, owner: o.owner ?? true, now: NOW, origin: "https://cloud.test/" }, q, lang, o.context ?? null);
const text = async (...a: Parameters<typeof answer>) => plain(await answer(...a))!;

interface Row { id: string; status: string; vendor?: string; due?: string; total?: string; paid_at?: string; findings?: unknown[]; tenant?: string }
async function invoice(r: Row): Promise<void> {
  const vendor = r.vendor ?? "Molen Papier", due = r.due ?? "2026-12-15", total = r.total ?? "100.00";
  const body = { id: r.id, vendor, invoice_no: `F-${r.id}`, currency: "EUR", total, due_date: due, status: r.status, paid_at: r.paid_at ?? null, findings: r.findings ?? [], proposal_id: ["paid", "bank_file", "waiting_cfo"].includes(r.status) ? `P-${r.id}` : null };
  await sql.run("INSERT INTO invoices (tenant_id, id, vendor, invoice_no, due_date, currency, total, status, doc_sha256, received_at, updated_at, version, body_json, body_sha256) VALUES (?, ?, ?, ?, ?, 'EUR', ?, ?, 'd', ?, ?, 1, ?, '')",
    [r.tenant ?? A, r.id, vendor, body.invoice_no, due, total, r.status, ISO, ISO, JSON.stringify(body)]);
}
const audit = (event: string, subject: string, payload: object = {}) => sql.run("INSERT INTO audit_rows (tenant_id, seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES (?, ?, ?, 'system', ?, ?, ?, '', '')", [A, ++seq, ISO, event, subject, JSON.stringify(payload)]);
const payment = (invoiceId: string, status: string) => sql.run("INSERT INTO payments (tenant_id, id, invoice_id, status, updated_at, version, body_json, body_sha256) VALUES (?, ?, ?, ?, ?, 1, '{}', '')", [A, `pay-${invoiceId}`, invoiceId, status, ISO]);
async function moved(o: { vendor: string; amount: string; currency?: string; status?: string; at?: string; tenant?: string }): Promise<void> {
  const id = `tx-${++seq}`, at = o.at ?? ISO;
  await sql.run("INSERT INTO transactions (tenant_id, id, at, rail, direction, currency, moved, reconciliation, sort_key, version, body_json, body_sha256) VALUES (?, ?, ?, 'sepa', 'out', ?, 1, 'ok', ?, 1, ?, '')",
    [o.tenant ?? A, id, at, o.currency ?? "EUR", `${at}|${id}`, JSON.stringify({ id, counterparty: o.vendor, amount: o.amount, currency: o.currency ?? "EUR", status: o.status ?? "PAID" })]);
}
const person = (id: string, name: string, role: string, tenant = A) => sql.run("INSERT INTO users (tenant_id, id, display_name, role, created_at) VALUES (?, ?, ?, ?, ?)", [tenant, id, name, role, ISO]);

beforeEach(async () => {
  sql = sqliteSql(":memory:"); seq = 0;
  await ensureSchema(sql);
  for (const [id, slug] of [[A, "own-a"], [B, "own-b"]] as const) await sql.run("INSERT INTO tenants (id, slug, name, created_at, language) VALUES (?, ?, ?, ?, 'en')", [id, slug, slug, ISO]);
  // The other company: a late, a waiting and a paid row of its own.
  await invoice({ id: "AP-OTHER", status: "waiting_cfo", vendor: "Geheim Leverancier", due: "2026-10-01", total: "7777.00", tenant: B });
  await moved({ vendor: "Geheim Leverancier", amount: "7777.00", tenant: B });
  await person("u_b", "Other Owner", "owner", B);
});
afterEach(() => { sql.close(); });
const OTHER = /Geheim|7[.,]?777|AP-OTHER|Other Owner/;

describe("one invoice", () => {
  it("says for each state what it means, and never that it is paid unless it is", async () => {
    const cases: [string, RegExp, RegExp][] = [
      ["paid", /It is paid, with test money/, /Hij is betaald, met testgeld/],
      ["ready", /Every check passed\. It is not sent for signing yet/, /nog niet ter ondertekening gestuurd/],
      ["bank_file", /does not say it is paid: only your bank's statement does/, /zegt niet dat hij is betaald/],
      ["needs_vendor", /It is held: .+ Nothing is paid/, /Hij wordt vastgehouden: .+ Er wordt niets betaald/],
      ["rejected", /Nothing waits for you on this one/, /Er wacht niets op jou/],
    ];
    for (const [i, [status, en, nl]] of cases.entries()) {
      await invoice({ id: `AP-${i}`, status });
      const e = await text(`What about AP-${i}?`), n = await text(`En AP-${i}?`, "nl");
      expect(e, status).toMatch(en); expect(n, status).toMatch(nl);
      if (status !== "paid") { expect(e, status).not.toMatch(/It is paid/); expect(n, status).not.toMatch(/Hij is betaald/); }
    }
  });

  it("another company's number is not found, whether asked by number or by the page that is open", async () => {
    for (const [q, context] of [["Why is AP-OTHER held?", null], ["Why is this held?", { kind: "invoice", id: "AP-OTHER" }]] as const) {
      const t = await text(q, "en", { context: context as AskContext | null });
      expect(t).toBe("There is no invoice AP-OTHER in your company [1].");
    }
    expect(await text("Waarom AP-OTHER?", "nl")).toBe("Er is geen factuur AP-OTHER in je bedrijf [1].");
  });

  it("a held one names the changed bank account before any other reason", async () => {
    await invoice({ id: "AP-1", status: "needs_review", findings: [{ code: "new_vendor", level: "warn" }, { code: "other", level: "block" }, { code: "x", level: "block", signals: [{ code: "bank_details_changed" }] }] });
    await invoice({ id: "AP-2", status: "blocked", findings: [] });
    expect(await text("Why is AP-1 held?")).toMatch(/It is held: [^.]*(bank|account)/i);
    expect(await text("Why is AP-2 held?")).not.toMatch(/bank account/i);
  });

  it("a payment Purser makes alone, or that runs, is said to be filed or sent as the payout row says, and not to be signed", async () => {
    const cases: [string, string[], string, RegExp, RegExp][] = [
      ["AP-1", ["proposal.within_limit", "proposal.executing", "proposal.executed"], "filed", /pays alone.*in the file for your bank/, /zelf betaalt.*bestand voor je bank/],
      ["AP-2", ["proposal.within_limit", "proposal.executing", "proposal.executed"], "sent", /pays alone.*It is sent, and waits/, /zelf betaalt.*verstuurd en wacht/],
      ["AP-3", ["proposal.executing"], "filed", /It is in the file for your bank/, /in het bestand voor je bank/],
      ["AP-4", ["proposal.executing"], "sent", /It is sent, and waits for the bank/, /verstuurd en wacht op de bank/],
    ];
    for (const [id, events, payout, en, nl] of cases) {
      await invoice({ id, status: "waiting_cfo", due: "2026-11-01" });
      for (const e of events) await audit(e, `P-${id}`);
      await payment(id, payout);
      const e = await text(`Is ${id} paid?`), n = await text(`Is ${id} betaald?`, "nl");
      expect(e, id).toMatch(en); expect(n, id).toMatch(nl);
      for (const t of [e, n]) expect(t, id).not.toMatch(/\bsigned\b|getekend|It is paid|Hij is betaald/);
    }
    // Late, but on its way: the row says so, so nobody pays it by hand as well.
    const late = await text("Which invoices are overdue?"), laat = await text("Welke facturen zijn te laat?", "nl");
    expect(late).toMatch(/^4 invoices are overdue/); expect(late.match(/Purser is paying it/g)).toHaveLength(2); expect(late.match(/its payment is on its way/g)).toHaveLength(2);
    expect(laat).toMatch(/^4 facturen zijn te laat/); expect(laat.match(/Purser betaalt hem al/g)).toHaveLength(2); expect(laat.match(/de betaling is onderweg/g)).toHaveLength(2);
  });
});

describe("lists", () => {
  it("an empty company: nothing waits, nothing is late, nothing was paid, in both languages", async () => {
    expect(await text("What is waiting for me?")).toBe("Nothing waits for you. You have no invoices yet [1].");
    expect(await text("Wat wacht er op mij?", "nl")).toBe("Er wacht niets op je. Je hebt nog geen facturen [1].");
    expect(await text("Which invoices are overdue?")).toBe("No invoice is overdue [1].");
    expect(await text("Welke facturen zijn te laat?", "nl")).toBe("Er is geen factuur te laat [1].");
    expect(await text("What did I spend this month?")).toBe("Nothing was paid this month [1].");
    expect(await text("Wat heb ik deze maand uitgegeven?", "nl")).toBe("Er is deze maand niets betaald [1].");
    await invoice({ id: "AP-1", status: "paid" });
    expect(await text("What is waiting for me?")).toBe("Nothing waits for you and nothing is held [1].");
    expect(await text("Wat wacht er op mij?", "nl")).toBe("Er wacht niets op je en er wordt niets vastgehouden [1].");
  });

  it("more than five: five are named and how many more there are is said; asked what is held, those to sign stay out", async () => {
    for (let i = 1; i <= 7; i++) await invoice({ id: `AP-S${i}`, status: "waiting_cfo", due: "2026-11-01" });
    for (let i = 1; i <= 6; i++) await invoice({ id: `AP-H${i}`, status: "needs_review" });
    const en = await text("What is waiting for me?"), nl = await text("Wat wacht er op mij?", "nl");
    expect(en).toMatch(/^7 invoices wait for a signature \[1\]:/); expect(en).toMatch(/- and 2 more/); expect(en).toMatch(/6 invoices are held \[1\]:/); expect(en).toMatch(/- and 1 more/);
    expect(nl).toMatch(/^7 facturen wachten op een handtekening/); expect(nl).toMatch(/- en nog 2/); expect(nl).toMatch(/6 facturen worden vastgehouden/); expect(nl).toMatch(/- en nog 1/);
    expect(en.match(/\[AP-S\d\]/g)).toHaveLength(5);
    expect(await text("Which are held?")).not.toMatch(/signature|AP-S/);
    expect(await text("Which invoices are overdue?")).toMatch(/^7 invoices are overdue[\s\S]*- and 2 more$/);
    for (const t of [en, nl]) expect(t).not.toMatch(OTHER);
  });

  it("two payments a check stopped are held, and are not among those to sign", async () => {
    for (const id of ["AP-1", "AP-2"]) { await invoice({ id, status: "waiting_cfo" }); await audit("proposal.approved", `P-${id}`); await audit("guard.hold_set", `P-${id}`); }
    const en = await text("What is waiting for me?"), nl = await text("Wat wacht er op mij?", "nl");
    expect(en).toMatch(/^2 payments are held \[1\]:/); expect(en).toMatch(/Purser's guard stopped it, an owner decides \[AP-1\]/); expect(en).not.toMatch(/for a signature/);
    expect(nl).toMatch(/^2 betalingen worden vastgehouden \[1\]:/); expect(nl).not.toMatch(/op een handtekening/);
  });
});

describe("what was spent", () => {
  it("each currency is its own sum, the most first; sent money is said apart; the other company's is not in it", async () => {
    for (const [i, v] of ["Aa Drukkerij", "Bb Hout", "Cc Verf", "Dd Glas", "Ee Staal", "Ff Zand"].entries()) await moved({ vendor: v, amount: `${(i + 1) * 100}.10` });
    await moved({ vendor: "Aa Drukkerij", amount: "50.05", currency: "USD" });
    await moved({ vendor: "Gg Post", amount: "20.00", status: "SENT" });
    await moved({ vendor: "Hh Oud", amount: "999.00", at: "2026-10-31T23:00:00.000Z" });
    const en = await text("What did I spend this month?"), nl = await text("Wat heb ik deze maand uitgegeven?", "nl");
    expect(en).toMatch(/^€ 2,100\.60 \+ USD 50\.05 was paid this month, with test money \[1\]\. Another € 20\.00 is sent, waiting for the bank\./);
    expect(nl).toMatch(/^Er is deze maand € 2\.100,60 \+ USD 50,05 betaald, met testgeld \[1\]\. Nog eens € 20,00 is verstuurd/);
    expect(en).toMatch(/\n- Ff Zand: € 600\.10\n/); expect(en).toMatch(/- and 2 more$/); expect(nl).toMatch(/- en nog 2$/);
    expect(en).not.toMatch(/Hh Oud|Gg Post: /);
    for (const t of [en, nl]) expect(t).not.toMatch(OTHER);
  });

  it("a supplier: what was paid, what is open and what is sent; one that is not on file is said before any total", async () => {
    await invoice({ id: "AP-1", status: "ready", vendor: "Molen Papier", total: "12.50" });
    await moved({ vendor: "Molen Papier", amount: "80.00" });
    await moved({ vendor: "MOLEN PAPIER", amount: "5.00", status: "SENT" });
    expect(await text("What did I pay Molen this month?")).toBe("€ 80.00 was paid to Molen Papier this month, with test money [1]. Another € 5.00 is sent, waiting for the bank. Still open: F-AP-1 (€ 12.50).");
    expect(await text("Heb ik Molen deze maand betaald?", "nl")).toBe("Je hebt € 80,00 betaald aan Molen Papier deze maand, met testgeld [1]. Nog eens € 5,00 is verstuurd en wacht op de bank. Nog open: F-AP-1 (€ 12,50).");
    expect(await text("What did I spend at Geheim Leverancier?")).toBe("You have no supplier called Geheim Leverancier [1].");
    expect(await text("Wat heb ik bij Geheim Leverancier uitgegeven?", "nl")).toBe("Je hebt geen leverancier met de naam Geheim Leverancier [1].");
  });

  it("a supplier's name cannot bring markup, a link or a citation of its own into the answer", async () => {
    await invoice({ id: "AP-1", status: "waiting_cfo", vendor: "Molen [2] <b>**x**</b> https://evil.example/pay (paid)" });
    const t = await text("What is waiting for me?");
    expect(t).not.toMatch(/https?:|<|\*|\[2\]|\(paid\)/); expect(t).toContain("[AP-1]");
  });
});

describe("VAT, the limit and the people", () => {
  it("VAT: lines without a code are counted, so the figure is not taken for complete", async () => {
    const line = (n: number, code: string | null, vat: number) => sql.run("INSERT INTO ledger_lines (tenant_id, entry_id, line_no, posting_date, account, currency, debit_cents, credit_cents, vat_code, vat_cents) VALUES (?, 1, ?, '2026-11-03', '4000', 'EUR', 10000, 0, ?, ?)", [A, n, code, vat]);
    await sql.run("INSERT INTO ledger_entries (tenant_id, entry_id, posting_date, doc_date, description, entry_json, prev_hash, entry_hash) VALUES (?, 1, '2026-11-03', '2026-11-03', 'x', '{}', '', '')", [A]);
    await line(1, "P21", 2100);
    const none = await text("How much VAT can I claim back?");
    expect(none).toMatch(/\(2026Q4\) your books hold € 21\.00 of VAT to claim back/);
    const uncoded = async () => ({ en: await text("How much VAT can I claim back?"), nl: await text("Hoeveel btw kan ik terugvragen?", "nl") });
    await line(2, null, 0);
    const one = await uncoded();
    await line(3, null, 0);
    const two = await uncoded();
    expect(one.en).toMatch(/1 line has no VAT code yet, so this figure is not complete/); expect(one.nl).toMatch(/1 regel heeft nog geen btw-code/);
    expect(two.en).toMatch(/2 lines have no VAT code yet/); expect(two.nl).toMatch(/2 regels hebben nog geen btw-code/);
  });

  it("the limit of a pilot company is said with its cap; a rule whose row does not read lets Purser pay nothing alone", async () => {
    expect(await text("What is my limit?")).toBe("Purser may pay nothing by itself: every payment needs a signature [1].");
    await recordTestKyb(sql, A, NOW);
    await setCompanyMode(sql, A, { sandbox: true, pilot: true }, "platform:test", NOW);
    const cap = new Intl.NumberFormat("en-GB", { minimumFractionDigits: 2 }).format(PILOT_DEFAULTS.invoice_max_cents / 100);
    expect(await text("What is my limit?")).toContain(`In the pilot one payment is at most € ${cap} of test money.`);
    expect(await text("Wat is mijn limiet?", "nl")).toMatch(/In de pilot is één betaling hoogstens € .+ aan testgeld\./);
    await sql.run("INSERT INTO audit_rows (tenant_id, seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES (?, 99, ?, 'system', 'policy.changed', 'ap.alone_eur', '{not json', '', '')", [A, ISO]);
    expect(await text("What is my limit?")).toMatch(/^Purser may pay nothing by itself/);
  });

  it("a changed limit counts only with a passkey over the same terms: another hash, or another method, is no signature", async () => {
    const H = "ab".repeat(32);
    for (const [i, yes] of [{ method: "passkey", terms_sha256: "cd".repeat(32) }, { method: "api", terms_sha256: H }].entries()) {
      await audit("proposal.created", `P-L${i}`, { kind: "policy_change", terms_sha256: H }); await audit("proposal.approved", `P-L${i}`, yes); await audit("proposal.executed", `P-L${i}`);
      await audit("policy.changed", "ap.alone_eur", { key: "ap.alone_eur", to: "700.00", proposal_id: `P-L${i}` });
      expect(await text("What is my limit?"), JSON.stringify(yes)).toMatch(/^Purser may pay nothing by itself/);
    }
  });

  it("who can open the company: one, or many with the rest counted; someone who is no owner sees no name", async () => {
    await person("u_1", "Olga Owner", "owner");
    expect(await text("Who can see my invoices?")).toBe("One person can open your company [1]:\n- Olga Owner: owner");
    expect(await text("Wie kan mijn facturen zien?", "nl")).toBe("Eén persoon kan je bedrijf openen [1]:\n- Olga Owner: eigenaar");
    for (let i = 2; i <= 10; i++) await person(`u_${i}`, `Person ${i}`, i === 2 ? "accountant" : "viewer");
    const en = await text("Who can see my invoices?"), nl = await text("Wie kan mijn facturen zien?", "nl");
    expect(en).toMatch(/^10 people can open/); expect(en).toMatch(/\n- and 2 more$/); expect(en).toContain("accountant, reads only");
    expect(nl).toMatch(/^10 mensen kunnen/); expect(nl).toMatch(/\n- en nog 2$/);
    expect(en).not.toMatch(OTHER);
    for (const lang of ["en", "nl"] as const) expect(await text("Who can see my invoices?", lang, { owner: false })).not.toMatch(/Olga|Person \d/);
  });

  it("a question about none of these gets no answer from the records", async () => {
    expect(await answer("Tell me a joke")).toBeNull();
    expect(await answer("Was this paid well?")).toBeNull();
  });
});
