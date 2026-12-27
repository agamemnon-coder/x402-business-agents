// The whole road of each made-up Dutch bill (27 Dec 2026): a real PDF, the inbox's reading with a model's right answer,
// code's checks, the Checker's yes, the coding, and the ledger. What an ordinary bill of a supplier on file must do is go
// through: not held, booked once, debits equal to credits, the supplier owed the total, the VAT the bill's own.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { ibanSha } from "../src/agents/invoice.js";
import { ClassifySchema } from "../src/ap/classify.js";
import { ingestDocument } from "../src/ap/inbox.js";
import type { Asker } from "../src/ap/read.js";
import { parseApFallback, type ApReading } from "../src/ap/reading.js";
import { apInvoice } from "../src/ap/store.js";
import { openDb } from "../src/db/open.js";
import { NL_FORMS } from "../src/evals/nlInvoiceForms.js";
import { NL_FORMS_2 } from "../src/evals/nlInvoiceForms2.js";
import { recordedDeps, type PilotAnswers } from "../src/evals/pilotSetScore.js";
import { verifyLedger } from "../src/ledger/core.js";
import { syncLedger } from "../src/ledger/feed.js";
import { pdfOf } from "./fakes/pdf.js";

const NOW = new Date("2026-12-16T10:00:00Z"), cents = (s: string) => Math.round(Number(s) * 100);
/** The recorded answers know the reading only; a model also says what the paper is: an invoice ("Nota", "Factuurnr" alone are held without that). */
const sorted = (r: Asker): Asker => ({ ask: async (q, fallback) => ((q.schema as unknown) === ClassifySchema ? { value: { kind: "invoice" }, source: "claude", model: "claude-haiku-5-5" } as never : r.ask(q, fallback)) });
const ALL = [...NL_FORMS, ...NL_FORMS_2].filter((x) => x.want.iban && x.want.currency === "EUR");
/** The chart's account for VAT to claim back (src/ap/books.ts). */
const INPUT_VAT = "1510";
/** Two rates on one bill, and no line says which is its own: code guesses none (the VAT waits on 1515, not claimed back); the Coder agent knows a book from work. */
const CODED: Record<string, NonNullable<PilotAnswers["coder"]>> = {
  "two-rates": { lines: [{ line_no: 1, account: "6900", vat_code: "P9", cost_centre: null }, { line_no: 2, account: "6900", vat_code: "P21", cost_centre: null }], reason: "The book is at the low rate and the work at the high rate." },
};
let dir: string;
beforeAll(() => { dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "nl-forms-")); vi.stubEnv("KIT11_AP_AGENTS", "on"); });
afterAll(() => { vi.unstubAllEnvs(); rmSync(dir, { recursive: true, force: true }); });

describe("each ordinary Dutch bill, from its PDF to the books", () => {
  it.each(ALL.map((x) => [x.id, x] as const))("%s", async (_id, x) => {
    const db = openDb(":memory:");
    try {
      db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES ('ben_1', ?, ?, ?, ?, 'EUR', 'SEPA')").run(x.want.vendor, x.want.iban!.slice(-4), ibanSha(x.want.iban!), x.want.bic ?? "");
      const reader = { ...parseApFallback(x.text), account_number: "", ...x.want } as ApReading;
      const models = recordedDeps({ reader, ...(CODED[x.id] ? { coder: CODED[x.id]! } : {}), checker: { action: "pay", reason: "Everything on this bill agrees with what is on file.", findings: [] } })();
      const out = await ingestDocument(db, { dir, now: () => NOW, agents: true, ...models, reader: sorted(models.reader!) }, { bytes: await pdfOf(x.text), filename: `${x.id}.pdf`, source: "upload" });
      expect(out.kind).toBe("invoice");
      const inv = apInvoice(db, (out as { invoice: { id: string } }).invoice.id)!;
      expect(inv.findings.filter((f) => f.level !== "warn").map((f) => `${f.code}: ${f.detail}`)).toEqual([]);
      expect(inv.reading).toMatchObject(x.want);
      expect(inv.status).not.toMatch(/held|needs|rejected/);
      syncLedger(db, NOW);
      expect(verifyLedger(db)).toMatchObject({ ok: true });
      const lines = db.prepare("SELECT account, debit_cents AS d, credit_cents AS c FROM ledger_lines").all() as { account: string; d: number; c: number }[];
      const sum = (k: "d" | "c", at = "") => lines.filter((l) => l.account.startsWith(at)).reduce((n, l) => n + l[k], 0);
      expect(sum("d")).toBe(sum("c"));
      expect(sum("c")).toBe(cents(x.want.total));
      expect(sum("d", INPUT_VAT), JSON.stringify(lines)).toBe(cents(x.want.tax || "0.00"));
    } finally { db.close(); }
  });
});
