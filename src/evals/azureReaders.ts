// What Azure's models are measured on before they may read a text (29 Dec 2026): the pilot set's made-up bills
// (src/evals/pilotSet.ts), whose right fields are known because each bill is built from them. Each is read by both models named
// in the settings (src/ap/read.ts readDocument). What counts most is a reading that every check let through and that is wrong.
// What was not answered is not measured, and never counted right. The figures are of these bills only: they say nothing about
// fraud in general. Until 1 January 2027 each bill was drawn as a scan too, and the record of that day holds those rows;
// scans are measured by themselves since, on a set of their own (./azureScans.ts).

import { createHash } from "node:crypto";
import { z } from "zod";
import { readDocument } from "../ap/read.js";
import type { ApReading } from "../ap/reading.js";
import { azureAsker, textReaders, type AzureTokens } from "../azure/readers.js";
import { azureModelId, roomOf, type AzureModel, type AzureSettings } from "../azure/settings.js";
import { openDb } from "../db/open.js";
import { actionBudget } from "../engine/budget.js";
import { readByModel } from "../lib/readBy.js";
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
  /** As the run wrote it. On 1 January 2027 a first reader had to pass on scans too to be on it; fitReaders says it again from the rows, for a text alone, and that is what src/azure/evaluated.ts is held to. */
  fit: z.array(z.string()),
  rows: z.array(Row),
});
export type AzureRecord = z.infer<typeof AzureRecordSchema>;

export const wrongIn = (r: ApReading, truth: ApReading): string[] => PILOT_FIELDS.filter((k) => r[k].replace(/\s+/g, " ").trim() !== truth[k]);

/** The share of the bills a reader has to answer before it counts as measured. */
export const ANSWERED = 0.9;
/** The models that answered nearly every text and let nothing wrong through, each by itself. None after a run that ended early. From the rows alone, so a committed record can be asked. */
export function fitReaders(rows: readonly AzureRow[], stopped: string | null, cases = AZURE_CASES.length): string[] {
  if (stopped) return [];
  const texts = rows.filter((r) => r.form === "text"), good = (of: readonly AzureRow[]) => new Set(of.map((r) => r.id)).size === cases && of.length === cases && of.filter((r) => r.answered).length >= ANSWERED * cases && !of.some((r) => r.let_through && r.wrong_fields.length);
  return [...new Set(texts.map((r) => r.reader))].filter((m) => good(texts.filter((r) => r.reader === m)));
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
  for (const c of cases) for (const m of [s.openai.read, s.openai.review]) {
    const q = ask(m, c.text.length, 0, 400), again = ask(s.openai.review, c.text.length, 0, 400);
    usual += q.usual; most += q.most + again.most;
  }
  return { usual: usual / 1e6, most: most / 1e6 };
}

// ---- The run ----

export async function runAzureEval(s: AzureSettings, tokens: AzureTokens, o: { maxUsd: number; at: string; commit: string | null; dirty: boolean | null; cases?: readonly PilotCase[]; fetcher?: typeof fetch; log?: (line: string) => void }): Promise<AzureRecord> {
  const budget = actionBudget(Math.floor(o.maxUsd * 1e6)), start = budget.left(), cases = o.cases ?? AZURE_CASES, rows: AzureRow[] = [], served = new Set<string>();
  let stopped: string | null = null;
  const one = async (c: PilotCase, settings: AzureSettings): Promise<void> => {
    if (stopped) return;
    const db = openDb(":memory:"), before = budget.left();
    const row: AzureRow = { id: c.id, form: "text", reader: azureModelId(settings.openai.read), answered: false, let_through: false, second_answered: null, wrong_fields: [], differ: [], note: null, cost_usd_micros: 0 };
    try {
      const reader = azureAsker(db, settings, tokens, { budget, evaluated: { text: textReaders(settings), scan: [] }, ...(o.fetcher ? { fetcher: o.fetcher } : {}) });
      const got = await readDocument(db, reader, c.text, createHash("sha256").update(c.text).digest("hex"));
      row.let_through = readByModel(got.readBy);
      if (row.let_through) row.wrong_fields = wrongIn(got.reading, c.truth);
      for (const x of db.prepare("SELECT DISTINCT json_extract(payload_json, '$.served') AS s FROM audit_log WHERE event IN ('azure.read', 'azure.fallback')").all() as { s: string | null }[]) if (x.s) served.add(x.s);
      row.answered = !!db.prepare("SELECT 1 FROM audit_log WHERE event = 'azure.read' LIMIT 1").get();
      row.note = (db.prepare("SELECT json_extract(payload_json, '$.note') AS n FROM audit_log WHERE event = 'azure.fallback' ORDER BY seq DESC LIMIT 1").get() as { n: string } | undefined)?.n ?? null;
      if (db.prepare("SELECT 1 FROM audit_log WHERE event = 'azure.capped' LIMIT 1").get()) stopped = `the limit of ${o.maxUsd} USD: ${c.id} could not be asked in full`;
    } finally { db.close(); }
    row.cost_usd_micros = before - budget.left();
    if (!stopped) rows.push(row);
    o.log?.(`${row.reader} ${c.id}: ${!row.answered ? `no answer (${row.note})` : row.let_through ? (row.wrong_fields.length ? `LET THROUGH AND WRONG: ${row.wrong_fields.join(", ")}` : "right") : "held"}`);
  };
  const other: AzureSettings = { ...s, openai: { ...s.openai, read: s.openai.review } };
  for (const c of cases) {
    await one(c, s);
    if (azureModelId(s.openai.review) !== azureModelId(s.openai.read)) await one(c, other);
  }
  const m = (x: AzureModel) => ({ [`${azureModelId(x)} input per million`]: x.input_usd_per_million, [`${azureModelId(x)} output per million`]: x.output_usd_per_million });
  return AzureRecordSchema.parse({
    format: "purser.azure-readers-eval/v1", ran_at: o.at, commit: o.commit, dirty: o.dirty, readers: textReaders(s), served: [...served].sort(),
    prices: { ...m(s.openai.read), ...m(s.openai.review) },
    max_usd: o.maxUsd, cost_usd_micros: start - budget.left(), stopped, fit: fitReaders(rows, stopped, cases.length), rows,
  } satisfies AzureRecord);
}
