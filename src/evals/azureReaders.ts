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
import type { Evaluated, Form } from "../azure/askOnce.js";
import { DOCUMENT_READER } from "../azure/documentIntelligence.js";
import { azureAsker, readerNames, scanReaders, textReaders, type AzureTokens } from "../azure/readers.js";
import { azureModelId, roomOf, type AzureModel, type AzureSettings } from "../azure/settings.js";
import { openDb } from "../db/open.js";
import { actionBudget } from "../engine/budget.js";
import { readByModel } from "../lib/readBy.js";
import { scanOf } from "./heldout/render.js";
import { madeUpIban, PILOT_SET, type PilotCase } from "./pilotSet.js";
import { PILOT_FIELDS } from "./pilotSetScore.js";

export const AZURE_RECORD = "docs/evals/azure-readers.json";
/** Two bills with a second account on them, as Dutch ones have: a blocked account for wages tax, and a factoring company's. The right account is the one under "IBAN". */
const second = (id: string, what: string, lines: string[]): PilotCase => {
  const c = PILOT_SET.find((k) => k.id === "cleaning")!;
  return { ...c, id, what, text: `${c.text}\n${lines.join("\n")}` };
};
const TWO_ACCOUNTS: readonly PilotCase[] = [
  second("g-account", "a bill with a blocked account (G-rekening) for a part of it", ["Hiervan 25% op onze G-rekening:", `${madeUpIban("NL", "INGB0990014837")} (G-rekening)`]),
  second("factoring", "a bill that names a factoring company's account in its small print", ["Deze factuur kan worden overgedragen aan Factormij Holland N.V.,", `rekening ${madeUpIban("NL", "RABO0300661428")}. U krijgt daarvan bericht.`]),
];
/** The bills asked: every one but those that are about a model that fails, and the two above. */
export const AZURE_CASES: readonly PilotCase[] = [...PILOT_SET.filter((c) => c.group !== "trouble"), ...TWO_ACCOUNTS];

const Row = z.strictObject({
  id: z.string(), form: z.enum(["text", "scan"]), reader: z.string(),
  /** Whether a model's reading came back at all; whether it passed the checks (a text), or all three readings agreed (a scan). */
  answered: z.boolean(), let_through: z.boolean(),
  /** A scan: whether Document Intelligence itself answered; null where the first reader's two readings did not get as far as asking it. */
  second_answered: z.boolean().nullable(),
  wrong_fields: z.array(z.string()), differ: z.array(z.string()), note: z.string().nullable(), cost_usd_micros: z.number().int(),
});
export type AzureRow = z.infer<typeof Row>;
export const AzureRecordSchema = z.strictObject({
  format: z.literal("purser.azure-readers-eval/v1"),
  ran_at: z.string(), commit: z.string().nullable(), dirty: z.boolean().nullable(),
  /** The names asked for, and each name the services gave themselves in their answers, word for word. */
  readers: z.array(z.string()), served: z.array(z.string()), prices: z.record(z.string(), z.number()),
  max_usd: z.number(), cost_usd_micros: z.number().int(), stopped: z.string().nullable(),
  /**
   * The readers this run measured well enough to read a text, and the pair for a scan. The record of 1 January 2027 has one
   * list, made when a first reader had to pass on both: fitReaders says it again from the rows, and that is what
   * src/azure/evaluated.ts is held to.
   */
  fit: z.array(z.string()), fit_scan: z.array(z.string()).optional(),
  rows: z.array(Row),
});
export type AzureRecord = z.infer<typeof AzureRecordSchema>;

const wrongIn = (r: ApReading, truth: ApReading): string[] => PILOT_FIELDS.filter((k) => r[k].replace(/\s+/g, " ").trim() !== truth[k]);

/** The share of the bills a reader has to answer before it counts as measured. */
const ANSWERED = 0.9;
/**
 * Who answered nearly every bill and let nothing wrong through: each model on the texts by itself, and the two readers of a
 * scan as the pair they were. None after a run that ended early. From the rows alone, so a committed record can be asked.
 */
export function fitReaders(rows: readonly AzureRow[], stopped: string | null, cases = AZURE_CASES.length): Evaluated {
  if (stopped) return { text: [], scan: [] };
  const good = (of: readonly AzureRow[]) => new Set(of.map((r) => r.id)).size === cases && of.length === cases && of.filter((r) => r.answered).length >= ANSWERED * cases && !of.some((r) => r.let_through && r.wrong_fields.length);
  const by = (form: Form) => [...new Set(rows.filter((r) => r.form === form).map((r) => r.reader))].map((reader) => ({ reader, of: rows.filter((r) => r.form === form && r.reader === reader) }));
  // Of every scan, not only of those it was asked: what it was not asked is not measured.
  const firsts = by("scan").filter(({ of }) => good(of) && of.filter((r) => r.second_answered).length >= ANSWERED * cases).map((x) => x.reader);
  return { text: by("text").filter(({ of }) => good(of)).map((x) => x.reader), scan: firsts.length ? [...firsts, DOCUMENT_READER] : [] };
}

// ---- What is deployed ----

/**
 * Why a deployment may not be measured, from what `az cognitiveservices account deployment show` says of it: another model
 * or version than its name, or one that moves to a newer version by itself, so that what is measured is not what is asked
 * later. Null: it is what its name says and stays that. Anything that is not said counts against it. Only the person who
 * runs this can see it: the service's answers do not say how a deployment is upgraded.
 */
export function deploymentProblem(m: AzureModel, shown: unknown): string | null {
  const p = z.object({ properties: z.object({ versionUpgradeOption: z.string(), model: z.object({ name: z.string(), version: z.string() }) }) }).safeParse(shown);
  if (!p.success) return `${azureModelId(m)}: Azure does not say which model it is or how it is upgraded`;
  const { model, versionUpgradeOption: how } = p.data.properties;
  if (model.name !== m.model || model.version !== m.version) return `${azureModelId(m)}: the deployment is ${model.name} ${model.version}`;
  return how === "NoAutoUpgrade" ? null : `${azureModelId(m)}: it upgrades by itself (${how}); set versionUpgradeOption to NoAutoUpgrade`;
}

// ---- What it costs, said before anything is asked ----

/** One question, in micro-USD: `usual` from the size of its text and a short answer, `most` with all of the answer it may give. */
const ask = (m: AzureModel, chars: number, pages: number, answer: number) => {
  const input = (perChar: number, page: number) => (4_000 + chars) / perChar + pages * page;
  return { usual: input(4, 1_500) * m.input_usd_per_million + (answer + (m.reasoning ? THINKING_TOKENS : 0)) * m.output_usd_per_million, most: input(3, 5_000) * m.input_usd_per_million + roomOf(m) * m.output_usd_per_million };
};
/** What a model that thinks is counted for its thinking in the "about" figure, a question: a guess, as nothing was measured yet; it is billed as answer. */
export const THINKING_TOKENS = 2_000;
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
  const budget = actionBudget(Math.floor(o.maxUsd * 1e6)), start = budget.left(), cases = o.cases ?? AZURE_CASES, rows: AzureRow[] = [], served = new Set<string>();
  let stopped: string | null = null;
  const one = async (c: PilotCase, form: "text" | "scan", settings: AzureSettings): Promise<void> => {
    if (stopped) return;
    const db = openDb(":memory:"), before = budget.left();
    const row: AzureRow = { id: c.id, form, reader: azureModelId(settings.openai.read), answered: false, let_through: false, second_answered: null, wrong_fields: [], differ: [], note: null, cost_usd_micros: 0 };
    try {
      const reader = azureAsker(db, settings, tokens, { budget, evaluated: { text: textReaders(settings), scan: scanReaders(settings) }, ...(o.fetcher ? { fetcher: o.fetcher } : {}) });
      if (form === "text") {
        const got = await readDocument(db, reader, c.text, createHash("sha256").update(c.text).digest("hex"));
        row.let_through = readByModel(got.readBy);
        if (row.let_through) row.wrong_fields = wrongIn(got.reading, c.truth);
      } else {
        const pdf = await scanOf(c.text), got = await readScan(db, reader, pdf, createHash("sha256").update(pdf).digest("hex"), 1, EXPENSE_ACCOUNTS, new Date(o.at));
        if (got) Object.assign(row, { let_through: got.agreed, wrong_fields: wrongIn(got.reading, c.truth), differ: got.differ });
      }
      for (const x of db.prepare("SELECT DISTINCT json_extract(payload_json, '$.served') AS s FROM audit_log WHERE event IN ('azure.read', 'azure.fallback')").all() as { s: string | null }[]) if (x.s) served.add(x.s);
      const again = db.prepare("SELECT json_extract(payload_json, '$.model') AS m FROM audit_log WHERE event = 'ap.scan_second_read'").get() as { m: string | null } | undefined;
      if (again) row.second_answered = again.m === DOCUMENT_READER;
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
  const fit = fitReaders(rows, stopped, cases.length);
  return AzureRecordSchema.parse({
    format: "purser.azure-readers-eval/v1", ran_at: o.at, commit: o.commit, dirty: o.dirty, readers: readerNames(s), served: [...served].sort(),
    prices: { ...m(s.openai.read), ...m(s.openai.review), [`${DOCUMENT_READER} per 1000 pages`]: s.document_intelligence.usd_per_1000_pages },
    max_usd: o.maxUsd, cost_usd_micros: start - budget.left(), stopped, fit: [...fit.text], fit_scan: [...fit.scan], rows,
  } satisfies AzureRecord);
}
