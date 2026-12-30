// Every CSV Purser makes goes through one guard (src/lib/csv.ts; 24 Dec 2026, security review). A supplier's name is
// whatever its PDF prints, and Excel in the Netherlands and most of the EU splits a file at ";", so a formula in the
// middle of a name became a cell of its own: "Acme;=1+1;B.V." opened as Acme | =1+1 | B.V.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { booksCsv, type Posting } from "../src/accounting/books.js";
import { journalCsv, type JournalLine } from "../src/accounting/gl.js";
import { CSV_QUOTED_JS, csvCell, csvQuoted } from "../src/lib/csv.js";
import { accessReviewCsv } from "../cloud/src/accessWays.js";
import { billsCsv, journalsCsv } from "../cloud/src/connections.js";
import type { TenantDb } from "../cloud/src/tenant.js";

const inBrowser = new Function(`${CSV_QUOTED_JS};return csvQuoted`)() as (v: unknown) => string;
const NAMES = ["Acme;=1+1;B.V.", "Acme; @x", "Acme\t=1+1", "Acme;\"=1+1", "Acme\n=1+1", "Acme;-1+1", "Acme;+1+1", "=1+1", " =1+1", "-2+3", "\t=1+1"];
/** A formula at the start of any piece, when a file is split at every `;`, tab, line break and comma, quotes honoured or not. */
const LIVE = /(?:^|[;,\t\r\n])[ "\u00a0]*(?:[=+@]|-(?!\d[\d.,]*"?(?:$|[;,\t\r\n])))/m;

describe("one cell guard for every CSV export", () => {
  it("leaves no formula at the start of any piece a spreadsheet can split a cell into, in all three forms of the guard", () => {
    for (const n of NAMES) for (const f of [csvCell, csvQuoted, inBrowser]) expect({ n, cell: f(n), live: LIVE.test(f(n)) }).toEqual({ n, cell: f(n), live: false });
    expect(csvCell("Acme;=1+1;B.V.")).toBe("\"Acme;'=1+1;B.V.\"");
  });

  it("quotes a cell that holds a separator, and leaves ordinary words, amounts and negative numbers as they are", () => {
    expect(csvCell("Acme; B.V.")).toBe('"Acme; B.V."');
    expect(csvCell("a\tb")).toBe('"a\tb"');
    for (const v of ["-12.50", "1850.00", "-0.01", "-7", "Jansen-de Vries B.V.", "a=b", "x@y.example", "2026-11-02", ""]) expect(csvCell(v)).toBe(v);
    expect([csvCell(-12.5), csvCell(null), csvCell(undefined)]).toEqual(["-12.5", "", ""]);
    expect(csvCell("-1.234,50")).toBe('"-1.234,50"');
    expect(csvCell("paid;-12.50;EUR")).toBe('"paid;-12.50;EUR"');
    for (const v of ["-12.50", "Bergtex GmbH", "=1+1", null, 'say "hi"', "Acme;=1+1"]) expect(inBrowser(v)).toBe(csvQuoted(v));
  });

  it("a long run of separators costs no more than its length", () => {
    const t = Date.now();
    csvCell(`x${";\t ".repeat(200_000)}`); csvCell(" ".repeat(500_000));
    expect(Date.now() - t).toBeLessThan(5000);
  });

  it("holds in the exports themselves: bills for each product, journals, the GL, the books and the access review", async () => {
    const evil = "Acme;=1+1;B.V.";
    const invoices = [{ id: "AP-1", status: "ready", body_json: JSON.stringify({ vendor: evil, invoice_no: "7;@x", issue_date: "2026-11-02", due_date: "2026-11-16", currency: "EUR", subtotal: "100.00", tax: "21.00", total: "121.00" }) }];
    const l = (line_no: number, account: string, debit_cents: number, credit_cents: number, vat_code: string | null = null, vat_cents: number | null = null) => ({ entry_id: 1, line_no, account, currency: "EUR", debit_cents, credit_cents, vat_code, vat_cents, cost_centre: null });
    // Only a bill that is booked goes into the bills' files: this is its accrual.
    const lines = [l(1, "6200", 10_000, 0, "P21", 2_100), l(2, "1510", 2_100, 0), l(3, "2100", 0, 12_100)];
    const entry = { entry_id: 1, posting_date: "2026-11-02", doc_date: "2026-11-02", description: evil, source_key: "ap-accrual|AP-1", doc_ref: null, doc_sha256: null, created_by: "x", reverses: null, created_at: "2026-11-02", lines };
    const rows: Record<string, unknown[]> = { invoices, ledger_entries: [{ ...entry, entry_json: JSON.stringify(entry) }], ledger_lines: lines };
    const db = { select: async (t: string) => rows[t] ?? [] } as unknown as TenantDb;
    const line = { date: "2026-11-02", source: "ap", ref: "P-1", description: evil, counterparty: evil, agent: "a", cost_centre: "", gl_account: "4000", gl_name: "x", bank_account: "1200", amount: "-121.00", currency: "EUR", proof: "", approval: "", rule: "" } as unknown as JournalLine;
    const posting = { entry: "E-1", date: "2026-11-02", account: "4000", account_name: "x", debit_cents: 12_100, credit_cents: 0, currency: "EUR", cost_centre: "", ref: "=1+1", description: evil, proof: "" } as unknown as Posting;
    const files = {
      xero: await billsCsv(db, "xero", null, null), quickbooks: await billsCsv(db, "quickbooks", null, null), exact: await billsCsv(db, "exact", null, null),
      journals_xero: await journalsCsv(db, "xero", null, null, "in"), journals_exact: await journalsCsv(db, "exact", null, null, "in"),
      gl: journalCsv([line], [{ name: "x", value: () => evil }]), books: booksCsv([posting]),
      access: accessReviewCsv({ keys: [], agents: [], links: [], outlets: [], receivers: [], people: [{ id: "u", person: evil, role: "viewer", created: "2026-11-02", last_sign_in: null, passkeys: 1, status: "active", linked_accounts: [], credentials: [], linked: [] }] }, null, "x"),
    };
    for (const [name, file] of Object.entries(files)) {
      const csv = typeof file === "string" ? file : file.text;
      expect({ name, has: csv.includes("Acme") }).toEqual({ name, has: true });
      expect({ name, live: LIVE.exec(csv)?.[0] ?? null }).toEqual({ name, live: null });
    }
    expect(files.gl).toContain(",-121.00,");
    expect((files.journals_xero as { text: string }).text).toContain(",-121.00\r\n");
  });

  it("no other file quotes a CSV cell of its own (DATEV's file, whose format is DATEV's, and SQL names aside)", () => {
    const own: string[] = [];
    for (const root of ["src", "cloud/src"]) for (const f of readdirSync(root, { recursive: true, encoding: "utf8" })) {
      if (f.endsWith(".ts") && /replace\(\/"\/g, ?'""'\)/.test(readFileSync(`${root}/${f}`, "utf8"))) own.push(`${root}/${f}`);
    }
    expect(own.sort()).toEqual(["cloud/src/engine/nightlyCopy.ts", "src/ledger/datev.ts", "src/lib/csv.ts", "src/ops/artifactSecrets.ts", "src/ops/offsiteBackup.ts", "src/security/storeSweep.ts"]);
  });
});
