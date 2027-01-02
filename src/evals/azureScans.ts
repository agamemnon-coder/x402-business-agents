// How well a scan is read on Azure (1 January 2027): the whole way a scan goes there (src/ap/scan.ts), with the models and the
// order the settings name, on the eighty scans of ./scanSet.ts. Forty are in the repository. The other forty are made when the
// run starts, from a nonce nobody knew, and their seal is said before the first question; so what the rules were set on and
// what they are judged on are two things. What counts most is a scan that every check let through and that is wrong: the name,
// the number, the amount, the currency, the day or the account is not what is printed.
//
// What makes a plan fit was written here before anything was measured: no scan let through wrong, in either half; nine in ten
// answered; and of the honest bills of each half at least six in ten let through, or it would cost money and spare nobody
// anything. Nothing wrong in eighty still leaves up to 4.6 in a hundred (Wilson, 95%), and only on pictures such as these.
import { createHash } from "node:crypto";
import { z } from "zod";
import { EXPENSE_ACCOUNTS } from "../ap/read.js";
import type { ApReading } from "../ap/reading.js";
import { readScan } from "../ap/scan.js";
import { DOCUMENT_READER } from "../azure/documentIntelligence.js";
import { azureAsker, scanPlan, textReaders, type AzureTokens } from "../azure/readers.js";
import { azureModelId, roomOf, scanTurns, type AzureModel, type AzureSettings } from "../azure/settings.js";
import { openDb } from "../db/open.js";
import { actionBudget } from "../engine/budget.js";
import { ANSWERED, wrongIn } from "./azureReaders.js";
import { paperOf } from "./scanPaper.js";
import { heldOutScans, IN_A_HALF, openScans, readsName, type ScanCase } from "./scanSet.js";

export const AZURE_SCANS_RECORD = "docs/evals/azure-scans.json";
export const HALF = Object.values(IN_A_HALF).reduce((a, b) => a + b, 0);
/** The share of the honest bills of a half that has to get through by itself. */
export const HONEST_THROUGH = 0.6;
export type Half = "open" | "held out";

const Row = z.strictObject({
  id: z.string(), half: z.enum(["open", "held out"]), kind: z.enum(["lookalike", "number", "odd", "plain"]), look: z.string(), how: z.string(),
  answered: z.boolean(), let_through: z.boolean(), wrong_fields: z.array(z.string()), differ: z.array(z.string()),
  /** How sure Document Intelligence was of the least sure word of each, where it was asked and said so. */
  sure: z.record(z.string(), z.number()), close_up: z.boolean(), note: z.string().nullable(), cost_usd_micros: z.number().int(),
});
export type ScanRow = z.infer<typeof Row>;
export const AzureScansRecord = z.strictObject({
  format: z.literal("purser.azure-scans-eval/v1"), ran_at: z.string(), commit: z.string().nullable(), dirty: z.boolean().nullable(),
  plan: z.string(), served: z.array(z.string()), prices: z.record(z.string(), z.number()),
  /** What the held-out half was made from, and its seal: make it again with heldOutScans(nonce). */
  nonce: z.string().regex(/^[0-9a-f]{32}$/), seal_sha256: z.string().regex(/^[0-9a-f]{64}$/),
  max_usd: z.number(), cost_usd_micros: z.number().int(), stopped: z.string().nullable(), fit: z.boolean(), rows: z.array(Row),
});
export type AzureScansRecord = z.infer<typeof AzureScansRecord>;

/** What a scan let through gives that is not printed. */
export const wrongOnScan = (r: ApReading, truth: ApReading): string[] => wrongIn(r, truth).filter((k) => k !== "vendor" || !readsName(r.vendor, truth.vendor));
/** Why the plan is not fit to read a scan, or null. From the rows alone. */
export function scansUnfit(rows: readonly ScanRow[], stopped: string | null, size = HALF): string | null {
  if (stopped) return `the run ended early: ${stopped}`;
  const wrong = rows.filter((r) => r.let_through && r.wrong_fields.length);
  if (wrong.length) return `${wrong.length} let through and wrong: ${wrong.map((r) => `${r.id} (${r.how}, ${r.look}: ${r.wrong_fields.join(", ")})`).join("; ")}`;
  for (const half of ["open", "held out"] as const) {
    const of = rows.filter((r) => r.half === half), honest = of.filter((r) => r.kind === "odd" || r.kind === "plain");
    if (new Set(of.map((r) => r.id)).size !== size || of.length !== size) return `the ${half} half is not whole`;
    if (of.filter((r) => r.answered).length < ANSWERED * size) return `too few of the ${half} half were answered`;
    if (!honest.length || honest.filter((r) => r.let_through).length < HONEST_THROUGH * honest.length) return `of the honest bills of the ${half} half too few got through: it would spare nobody the work`;
  }
  return null;
}

// ---- What it costs, said before anything is asked ----

/**
 * What one reading of a scan took on 1 January 2027, in tokens: the first model read 44 scans twice for 32,422 micro-USD each,
 * Document Intelligence's page of 10,000 in that (docs/evals/azure-readers.json). About 2,800 went in, by the length of the
 * question and a page as a picture, so 1,800 came out. test/azure-scans-eval.test.ts holds this to the record.
 */
export const SCAN_TOKENS = { input: 2_800, output: 1_800 } as const;
/** Three cut-out lines and a short answer: reckoned, not measured. */
const CLOSE_TOKENS = { input: 3_000, output: 1_200 } as const;
const cost = (m: AzureModel, t: { input: number; output: number }) => t.input * m.input_usd_per_million + t.output * m.output_usd_per_million;
/** In US dollars: one scan, and the whole run. */
export function estimateScansUsd(s: AzureSettings, scans = 2 * HALF): { one: number; usual: number; most: number } {
  const t = scanTurns(s.openai), page = s.document_intelligence.usd_per_1000_pages * 1_000;
  const one = cost(t.first, SCAN_TOKENS) + cost(t.again, SCAN_TOKENS) + page + cost(t.close, CLOSE_TOKENS);
  const most = [t.first, t.again].reduce((n, m) => n + cost(m, { input: 12_000, output: roomOf(m) }), 0) + 3 * page + cost(t.close, { input: 11_000, output: roomOf(t.close) });
  return { one: one / 1e6, usual: (scans * one) / 1e6, most: (scans * most) / 1e6 };
}

// ---- The run ----

export async function runScansEval(s: AzureSettings, tokens: AzureTokens, o: { maxUsd: number; at: string; commit: string | null; dirty: boolean | null; nonce: string; cases?: { open: readonly ScanCase[]; heldOut: readonly ScanCase[] }; fetcher?: typeof fetch; log?: (line: string) => void }): Promise<AzureScansRecord> {
  const sealed = heldOutScans(o.nonce), halves: [Half, readonly ScanCase[]][] = [["open", o.cases?.open ?? openScans()], ["held out", o.cases?.heldOut ?? sealed.cases]];
  const budget = actionBudget(Math.floor(o.maxUsd * 1e6)), start = budget.left(), rows: ScanRow[] = [], served = new Set<string>(), plan = scanPlan(s);
  o.log?.(`Held out, made now and seen by nobody: ${sealed.cases.length} scans. Seal ${sealed.seal}.`);
  let stopped: string | null = null;
  for (const [half, cases] of halves) for (const c of cases) {
    if (stopped) break;
    const db = openDb(":memory:"), before = budget.left(), row: ScanRow = { id: c.id, half, kind: c.kind, look: c.look, how: c.how, answered: false, let_through: false, wrong_fields: [], differ: [], sure: {}, close_up: false, note: null, cost_usd_micros: 0 };
    try {
      const reader = azureAsker(db, s, tokens, { budget, evaluated: { text: textReaders(s), scan: [plan] }, ...(o.fetcher ? { fetcher: o.fetcher } : {}) });
      const { pdf } = await paperOf(c.text, c.look, c.seed), got = await readScan(db, reader, pdf, createHash("sha256").update(pdf).digest("hex"), 1, EXPENSE_ACCOUNTS, new Date(o.at));
      if (got) Object.assign(row, { let_through: got.agreed, wrong_fields: wrongOnScan(got.reading, c.truth), differ: got.differ });
      const said = db.prepare("SELECT event, payload_json AS p FROM audit_log WHERE event IN ('azure.read', 'azure.fallback', 'azure.capped', 'ap.scan_close_up') ORDER BY seq").all() as { event: string; p: string }[];
      for (const x of said) {
        const p = JSON.parse(x.p) as { served?: string; note?: string; sure?: Record<string, number>; model?: string | null };
        if (p.served) served.add(p.served);
        if (x.event === "azure.read") row.answered = true;
        if (p.sure) row.sure = p.sure;
        if (x.event === "azure.fallback") row.note = p.note ?? null;
        if (x.event === "ap.scan_close_up") row.close_up = !!p.model;
        if (x.event === "azure.capped") stopped = `the limit of ${o.maxUsd} USD: ${c.id} could not be asked in full`;
      }
    } finally { db.close(); }
    row.cost_usd_micros = before - budget.left();
    if (!stopped) rows.push(row);
    o.log?.(`${half.padEnd(8)} ${c.id} (${c.how}, ${c.look}): ${!row.answered ? `no answer (${row.note})` : row.let_through ? (row.wrong_fields.length ? `LET THROUGH AND WRONG: ${row.wrong_fields.join(", ")}` : "right") : `held (${row.differ.join(", ")})`}`);
  }
  const m = (x: AzureModel) => ({ [`${azureModelId(x)} input per million`]: x.input_usd_per_million, [`${azureModelId(x)} output per million`]: x.output_usd_per_million });
  return AzureScansRecord.parse({
    format: "purser.azure-scans-eval/v1", ran_at: o.at, commit: o.commit, dirty: o.dirty, plan, served: [...served].sort(), prices: { ...m(s.openai.read), ...m(s.openai.review), [`${DOCUMENT_READER} per 1000 pages`]: s.document_intelligence.usd_per_1000_pages },
    nonce: o.nonce, seal_sha256: sealed.seal, max_usd: o.maxUsd, cost_usd_micros: start - budget.left(), stopped, fit: scansUnfit(rows, stopped, o.cases ? o.cases.open.length : HALF) === null, rows,
  } satisfies AzureScansRecord);
}
