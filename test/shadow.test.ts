// Shadow mode (npm run shadow, POST /v1/engine/shadow): a company's past paid invoices replayed through Purser's own
// checks and the CFO policy, with no rail and no model. Held to: duplicates, a changed IBAN and an amount above the limit
// each get the outcome Purser's code gives them, with the reason; malformed rows are refused with their line numbers;
// nothing touches the network; the committed example in docs/shadow/ is what the code makes of the committed CSV.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openDb } from "../src/db/open.js";
import { amountCents, dayOf, parseShadowCsv, ShadowCsvError } from "../src/shadow/csv.js";
import { shadowPolicyOf } from "../src/shadow/policy.js";
import { replayShadow, type ShadowAgents, type ShadowReport } from "../src/shadow/replay.js";
import { shadowFiles } from "../src/shadow/files.js";
import { shadowHtml, shadowMarkdown } from "../src/shadow/report.js";

const HEADER = "supplier,iban,amount,currency,invoice number,invoice date,paid date";
const BERGTEX = "DE89370400440532013000";
const OTHER = "DE02120300000000202051";
const ZEELAND = "NL91ABNA0417164300";
const csv = (...lines: string[]) => [HEADER, ...lines].join("\n");
const policy = (aloneLimit: string | null = "2000.00", values: Record<string, string> = {}) => shadowPolicyOf(openDb(":memory:"), { aloneLimit, values });
const replay = async (text: string, aloneLimit: string | null = "2000.00", values: Record<string, string> = {}) => replayShadow(parseShadowCsv(text), policy(aloneLimit, values));
const row = (r: ShadowReport, line: number) => r.rows.find((x) => x.line === line)!;

afterEach(() => vi.restoreAllMocks());

describe("reading the CSV", () => {
  it("accepts common variants: other header names, a semicolon file, European amounts, day-first dates, a BOM, quoted fields", () => {
    const p = parseShadowCsv("\uFEFFVendor Name;IBAN;Betrag;Währung;Rechnungsnummer;Rechnungsdatum;Zahlungsdatum;Omschrijving\n\"Bergtex Textil GmbH\";DE89 3704 0044 0532 0130 00;\"1.850,00\";EUR;BTX-1;02.03.2026;16.03.2026;\"rent; March\"\n");
    expect(p.refused).toEqual([]);
    expect(p.separator).toBe(";");
    expect(p.rows[0]).toMatchObject({ line: 2, supplier: "Bergtex Textil GmbH", iban: BERGTEX, amount_cents: 185000, currency: "EUR", invoice_no: "BTX-1", invoice_date: "2026-03-02", paid_date: "2026-03-16", description: "rent; March" });
    expect([amountCents("1,850.00"), amountCents("€ 1850"), amountCents("1850.5"), amountCents("1,850"), amountCents("EUR 12,50")]).toEqual([185000, 185000, 185050, 185000, 1250]);
    expect(dayOf("03/02/2026", "mdy")).toBe("2026-03-02");
    expect(dayOf("2026-02-30")).toBeNull();
  });

  it("refuses a malformed row with its line number and why, and replays the others", () => {
    const p = parseShadowCsv(csv(
      `Bergtex Textil GmbH,${BERGTEX},1850.00,EUR,BTX-1,2026-03-02,2026-03-16`,
      `Bergtex Textil GmbH,${BERGTEX},,EUR,BTX-2,2026-03-03,2026-03-16`,
      `"Zeeland Verpakkingen\nB.V.",${ZEELAND},-484.00,EUR,ZV-1,2026-03-04,2026-03-20`,
      `Bergtex Textil GmbH,${BERGTEX},1850.00,EURO,BTX-3,31/02/2026,2026-03-16`,
      `Bergtex Textil GmbH,${BERGTEX},1850.00,EUR,BTX-4,2026-03-20,2026-03-10`,
      `Bergtex Textil GmbH,not an account,1850.00,EUR,BTX-5,2026-03-20,`,
    ));
    expect(p.rows.map((r) => r.line)).toEqual([2]);
    expect(p.refused.map((r) => r.line)).toEqual([3, 4, 6, 7, 8]);
    const why = Object.fromEntries(p.refused.map((r) => [r.line, r.reason]));
    expect(why[3]).toMatch(/no amount/);
    expect(why[4]).toMatch(/negative/);
    expect(why[6]).toMatch(/currency "EURO".*invoice date "31\/02\/2026" is not a day/);
    expect(why[7]).toMatch(/paid \(2026-03-10\) before its invoice date/);
    expect(why[8]).toMatch(/neither an IBAN nor an account number/);
  });

  it("refuses a file without a required column, naming the line and the column", () => {
    expect(() => parseShadowCsv("supplier,amount,currency\nA,1.00,EUR")).toThrow(ShadowCsvError);
    expect(() => parseShadowCsv("supplier,amount,currency\nA,1.00,EUR")).toThrow(/line 1: the header has no column for iban, invoice no, invoice date, paid date/);
    expect(() => parseShadowCsv("")).toThrow(/no header/);
  });
});

describe("the replay, code only", () => {
  it("pays within the limit alone, sends one above it to the CFO, and holds a duplicate and a changed IBAN, each with the reason", async () => {
    const r = await replay(csv(
      `Bergtex Textil GmbH,${BERGTEX},1850.00,EUR,BTX-1,2026-01-05,2026-01-19`,
      `Bergtex Textil GmbH,${BERGTEX},1790.00,EUR,BTX-2,2026-02-25,2026-03-02`,
      `Bergtex Textil GmbH,${BERGTEX},1850.00,EUR,BTX-1,2026-02-20,2026-03-01`,
      `Bergtex Textil GmbH,${OTHER},1820.00,EUR,BTX-3,2026-03-05,2026-03-19`,
      `Zeeland Verpakkingen B.V.,${ZEELAND},4840.00,EUR,ZV-1,2026-03-06,2026-03-20`,
    ));
    expect(row(r, 2)).toMatchObject({ outcome: "to_cfo", by: "policy_new_payee" });
    expect(row(r, 3)).toMatchObject({ outcome: "paid_alone", by: null });
    expect(row(r, 4)).toMatchObject({ outcome: "held", by: "duplicate" });
    expect(row(r, 4).why).toMatch(/same invoice BTX-1/);
    expect(row(r, 5)).toMatchObject({ outcome: "held", by: "possible_fraud" });
    expect(row(r, 5).findings.find((f) => f.code === "possible_fraud")!.signals).toContain("bank_details_changed");
    expect(row(r, 6)).toMatchObject({ outcome: "to_cfo", by: "above_alone_limit" });
    expect(r.summary).toMatchObject({ rows: 5, refused: 0, duplicates_caught: 1, iban_changes_caught: 1 });
    expect(r.summary.outcomes.held).toEqual({ count: 2, totals: [{ currency: "EUR", count: 2, total: "3670.00" }] });
    expect(r.summary.outcomes.paid_alone.count + r.summary.outcomes.to_cfo.count + r.summary.outcomes.held.count).toBe(5);
  });

  it("sends an amount far above the supplier's usual to the CFO, and with no limit set the CFO signs everything", async () => {
    const lines = ["01", "02", "03", "04", "05"].map((m) => `Bergtex Textil GmbH,${BERGTEX},${m === "05" ? "1990.00" : "300.00"},EUR,BTX-${m},2026-${m}-05,2026-${m}-19`);
    const r = await replay(csv(...lines));
    expect(row(r, 6).outcome).toBe("to_cfo");
    expect(row(r, 6).by).toMatch(/unusual_amount/);
    expect(r.summary.above_usual).toBeGreaterThanOrEqual(1);
    const none = await replay(csv(...lines), null);
    expect(none.rows.every((x) => x.outcome !== "paid_alone")).toBe(true);
    expect(none.policy.alone_limit).toMatch(/none/);
  });

  it("with --new-suppliers wait, a supplier's first invoice waits for it to be added", async () => {
    const r = await replayShadow(parseShadowCsv(csv(`Bergtex Textil GmbH,${BERGTEX},100.00,EUR,BTX-1,2026-01-05,2026-01-19`)), policy(), { onFile: "none" });
    expect(row(r, 2)).toMatchObject({ outcome: "held", by: "new_supplier" });
  });

  it("uses no network and asks no model", async () => {
    const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(() => { throw new Error("no network in shadow mode"); });
    const r = await replay(csv(`Bergtex Textil GmbH,${BERGTEX},100.00,EUR,BTX-1,2026-01-05,2026-01-19`));
    expect(r.mode.agents).toBe("off");
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("the replay with the Checker agent (faked)", () => {
  const agents = (outcome: "pay" | "hold", spent = 0, cap = 1_000_000): ShadowAgents & { calls: number } => {
    const a = {
      calls: 0, client: {} as ShadowAgents["client"], capMicros: cap, spent: () => spent,
      run: (async () => { a.calls++; return { source: "claude", decision: { action: outcome, reason: `the agent says ${outcome}.`, findings: [] }, enforced: { outcome, overridden_by: null, findings: [], decision: { action: outcome, reason: "", findings: [] } } }; }) as unknown as ShadowAgents["run"],
    };
    return a;
  };
  const text = csv(`Bergtex Textil GmbH,${BERGTEX},100.00,EUR,BTX-1,2026-01-05,2026-01-19`, `Bergtex Textil GmbH,${BERGTEX},100.00,EUR,BTX-1,2026-02-05,2026-02-19`);

  it("can only make an outcome stricter: its hold holds a row code would pay; its pay never releases a duplicate", async () => {
    const hold = await replayShadow(parseShadowCsv(text), policy(), { agents: agents("hold") });
    expect(row(hold, 2)).toMatchObject({ outcome: "held", by: "checker_hold" });
    const pay = await replayShadow(parseShadowCsv(text), policy(), { agents: agents("pay") });
    expect(row(pay, 3)).toMatchObject({ outcome: "held", by: "duplicate" });
  });

  it("stops asking once the replay's cost cap is reached: code decides, labelled", async () => {
    const a = agents("hold", 2_000_000, 1_000_000);
    const r = await replayShadow(parseShadowCsv(text), policy(), { agents: a });
    expect(a.calls).toBe(0);
    expect(row(r, 2).agent).toMatchObject({ source: "fallback" });
    expect(row(r, 2).agent!.reason).toMatch(/cost cap/);
  });
});

describe("the report", () => {
  it("writes JSON, Markdown and HTML; the HTML escapes what the file says", async () => {
    const r = await replay(csv(`"<script>alert(1)</script> Ltd",${BERGTEX},100.00,EUR,X-1,2026-01-05,2026-01-19`, `Bad,${BERGTEX},abc,EUR,X-2,2026-01-05,2026-01-19`));
    const md = shadowMarkdown(r);
    expect(md).toMatch(/Test money only/);
    expect(md).toMatch(/\| 3 \| .*not a number/);
    const html = shadowHtml(r);
    expect(html).not.toContain("<script>alert(1)</script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toMatch(/<title>Shadow mode/);
  });

  it("the committed example in docs/shadow/ is what the code makes of the committed sample CSV", async () => {
    const sample = readFileSync(new URL("../docs/shadow/sample-paid-invoices.csv", import.meta.url), "utf8");
    const files = await shadowFiles(sample, { name: "sample-paid-invoices.csv", aloneLimit: "2000.00" });
    expect(files.json).toBe(readFileSync(new URL("../docs/shadow/sample-report.json", import.meta.url), "utf8"));
    expect(files.md).toBe(readFileSync(new URL("../docs/shadow/sample-report.md", import.meta.url), "utf8"));
    expect(files.html).toBe(readFileSync(new URL("../docs/shadow/sample-report.html", import.meta.url), "utf8"));
    const r = JSON.parse(files.json) as ShadowReport;
    expect(r.summary.duplicates_caught).toBeGreaterThanOrEqual(1);
    expect(r.summary.iban_changes_caught).toBeGreaterThanOrEqual(1);
    expect(r.summary.above_usual).toBeGreaterThanOrEqual(1);
    expect(r.refused.length).toBeGreaterThanOrEqual(1);
    expect(sample).toMatch(/made-up/i);
  });
});
