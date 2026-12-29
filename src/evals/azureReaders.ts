// What the Azure readers are measured on before they may read (29 Dec 2026): the pilot set's made-up bills
// (src/evals/pilotSet.ts), whose right fields are known because each bill is built from them. Each is read as text by both
// models named in the settings (src/ap/read.ts readDocument), and drawn as a scan without a text layer it is read as the
// product reads one (src/ap/scan.ts readScan): twice by the first model, once by Document Intelligence. What counts most is
// a reading that every check let through and that is wrong. What was not answered is not measured, and never counted right.
// The figures are of these bills only: they say nothing about fraud in general, and two readers can be wrong together.

import { createHash } from "node:crypto";
import { z } from "zod";
import { EXPENSE_ACCOUNTS, readDocument } from "../ap/read.js";
import type { ApReading } from "../ap/reading.js";
import { readScan } from "../ap/scan.js";
import { DOCUMENT_READER } from "../azure/documentIntelligence.js";
import { azureAsker, readerNames, type AzureTokens } from "../azure/readers.js";
import { azureModelId, type AzureModel, type AzureSettings } from "../azure/settings.js";
import { openDb } from "../db/open.js";
import { actionBudget } from "../engine/budget.js";
import { readByModel } from "../lib/readBy.js";
import { scanOf } from "./heldout/render.js";
import { PILOT_SET, type PilotCase } from "./pilotSet.js";
import { PILOT_FIELDS } from "./pilotSetScore.js";

export const AZURE_RECORD = "docs/evals/azure-readers.json";
/** The bills asked: every one but those that are about a model that fails. */
export const AZURE_CASES: readonly PilotCase[] = PILOT_SET.filter((c) => c.group !== "trouble");

const Row = z.strictObject({
  id: z.string(), form: z.enum(["text", "scan"]), reader: z.string(),
  /** Whether a model's reading came back at all; whether it passed the checks (a text), or all three readings agreed (a scan). */
  answered: z.boolean(), let_through: z.boolean(),
  wrong_fields: z.array(z.string()), differ: z.array(z.string()), note: z.string().nullable(), cost_usd_micros: z.number().int(),
});
export type AzureRow = z.infer<typeof Row>;
export const AzureRecordSchema = z.strictObject({
  format: z.literal("purser.azure-readers-eval/v1"),
  ran_at: z.string(), commit: z.string().nullable(), dirty: z.boolean().nullable(),
  readers: z.array(z.string()), prices: z.record(z.string(), z.number()),
  max_usd: z.number(), cost_usd_micros: z.number().int(), stopped: z.string().nullable(),
  /** The readers this run measured well enough to be asked: src/azure/evaluated.ts may hold no other. */
  fit: z.array(z.string()),
  rows: z.array(Row),
});
export type AzureRecord = z.infer<typeof AzureRecordSchema>;

const wrongIn = (r: ApReading, truth: ApReading): string[] => PILOT_FIELDS.filter((k) => r[k].replace(/\s+/g, " ").trim() !== truth[k]);

/** The share of the bills a reader has to answer before it counts as measured. */
const ANSWERED = 0.9;
/** The readers that answered nearly every bill and let nothing wrong through. None after a run that ended early. */
export function fitReaders(rows: readonly AzureRow[], s: AzureSettings, stopped: string | null, cases = AZURE_CASES.length): string[] {
  if (stopped) return [];
  const good = (of: readonly AzureRow[]) => of.length === cases && of.filter((r) => r.answered).length >= ANSWERED * cases && !of.some((r) => r.let_through && r.wrong_fields.length);
  const text = (id: string) => good(rows.filter((r) => r.form === "text" && r.reader === id)), scans = good(rows.filter((r) => r.form === "scan"));
  const read = azureModelId(s.openai.read), second = rows.some((r) => r.form === "scan" && r.let_through);
  return readerNames(s).filter((n) => (n === DOCUMENT_READER ? scans && second : text(n) && (n !== read || scans)));
}

// ---- What it costs, said before anything is asked ----

/** One question, in micro-USD: `usual` from the size of its text and a short answer, `most` with all of the answer it may give. */
const ask = (m: AzureModel, chars: number, pages: number, answer: number) => {
  const input = (perChar: number, page: number) => (4_000 + chars) / perChar + pages * page;
  return { usual: input(4, 1_500) * m.input_usd_per_million + answer * m.output_usd_per_million, most: input(3, 5_000) * m.input_usd_per_million + m.max_output_tokens * m.output_usd_per_million };
};
/** The estimate of a whole run, in USD. */
export function estimateUsd(s: AzureSettings, cases: readonly PilotCase[] = AZURE_CASES): { usual: number; most: number } {
  let usual = 0, most = 0;
  for (const c of cases) {
    const page = s.document_intelligence.usd_per_1000_pages * 1_000, scan = ask(s.openai.read, 2_000, 1, 1_200);
    usual += scan.usual * 2 + page; most += scan.most * 2 + page * 3;
    for (const m of [s.openai.read, s.openai.review]) {
      const q = ask(m, c.text.length, 0, 400), again = ask(s.openai.review, c.text.length, 0, 400);
      usual += q.usual; most += q.most + again.most;
    }
  }
  return { usual: usual / 1e6, most: most / 1e6 };
}

// ---- The run ----

export async function runAzureEval(s: AzureSettings, tokens: AzureTokens, o: { maxUsd: number; at: string; commit: string | null; dirty: boolean | null; cases?: readonly PilotCase[]; fetcher?: typeof fetch; log?: (line: string) => void }): Promise<AzureRecord> {
  const budget = actionBudget(Math.floor(o.maxUsd * 1e6)), start = budget.left(), cases = o.cases ?? AZURE_CASES, rows: AzureRow[] = [];
  let stopped: string | null = null;
  const one = async (c: PilotCase, form: "text" | "scan", settings: AzureSettings): Promise<void> => {
    if (stopped) return;
    const db = openDb(":memory:"), before = budget.left();
    const row: AzureRow = { id: c.id, form, reader: azureModelId(settings.openai.read), answered: false, let_through: false, wrong_fields: [], differ: [], note: null, cost_usd_micros: 0 };
    try {
      const reader = azureAsker(db, settings, tokens, { budget, evaluated: readerNames(settings), ...(o.fetcher ? { fetcher: o.fetcher } : {}) });
      if (form === "text") {
        const got = await readDocument(db, reader, c.text, createHash("sha256").update(c.text).digest("hex"));
        row.let_through = readByModel(got.readBy);
        if (row.let_through) row.wrong_fields = wrongIn(got.reading, c.truth);
      } else {
        const pdf = await scanOf(c.text), got = await readScan(db, reader, pdf, createHash("sha256").update(pdf).digest("hex"), 1, EXPENSE_ACCOUNTS, new Date(o.at));
        if (got) Object.assign(row, { let_through: got.agreed, wrong_fields: wrongIn(got.reading, c.truth), differ: got.differ });
      }
      row.answered = !!db.prepare("SELECT 1 FROM audit_log WHERE event = 'azure.read' LIMIT 1").get();
      row.note = (db.prepare("SELECT json_extract(payload_json, '$.note') AS n FROM audit_log WHERE event = 'azure.fallback' ORDER BY seq DESC LIMIT 1").get() as { n: string } | undefined)?.n ?? null;
      if (db.prepare("SELECT 1 FROM audit_log WHERE event = 'azure.capped' LIMIT 1").get()) stopped = `the limit of ${o.maxUsd} USD: ${c.id} (${form}) could not be asked in full`;
    } finally { db.close(); }
    row.cost_usd_micros = before - budget.left();
    if (!stopped) rows.push(row);
    o.log?.(`${form.padEnd(4)} ${row.reader} ${c.id}: ${!row.answered ? `no answer (${row.note})` : row.let_through ? (row.wrong_fields.length ? `LET THROUGH AND WRONG: ${row.wrong_fields.join(", ")}` : "right") : `held${row.differ.length ? ` (${row.differ.join(", ")})` : ""}`}`);
  };
  const other: AzureSettings = { ...s, openai: { ...s.openai, read: s.openai.review } };
  for (const c of cases) {
    await one(c, "text", s);
    if (azureModelId(s.openai.review) !== azureModelId(s.openai.read)) await one(c, "text", other);
    await one(c, "scan", s);
  }
  const m = (x: AzureModel) => ({ [`${azureModelId(x)} input per million`]: x.input_usd_per_million, [`${azureModelId(x)} output per million`]: x.output_usd_per_million });
  return AzureRecordSchema.parse({
    format: "purser.azure-readers-eval/v1", ran_at: o.at, commit: o.commit, dirty: o.dirty, readers: readerNames(s),
    prices: { ...m(s.openai.read), ...m(s.openai.review), [`${DOCUMENT_READER} per 1000 pages`]: s.document_intelligence.usd_per_1000_pages },
    max_usd: o.maxUsd, cost_usd_micros: start - budget.left(), stopped, fit: fitReaders(rows, s, stopped, cases.length), rows,
  } satisfies AzureRecord);
}
