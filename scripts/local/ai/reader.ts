// A model on this computer reads the invoices a person puts in, in Claude's place (cloud/src/engine/claudeAccess.ts
// OtherReader), with the same instruction, the same schema and every check of code after it (src/ap/read.ts).
//
// It is asked before the engine is: a company's engine does one thing at a time, and a model on a laptop takes a minute, so
// a question from inside it would hold up a signature. The document is read here first, outside, and what was read waits for
// the engine under that document's own hash. Whatever the engine asks that was not read here it reads itself, at once:
// the label of a document, the note beside an invoice, and the practice invoices Purser makes by the dozen.
//
// What it says is data. Code holds it to the document's own lines; where the amount, the account or the number differs it is
// asked once more, and where that differs too the invoice waits for a person, who is told which fields. A scan has no lines
// of its own: it is read twice as pictures, and always waits for a person, since a second reader has to be another model.
import { createHash } from "node:crypto";
import { z } from "zod";
import { apiInputSchema } from "../../../src/agents/toolSchema.js";
import { audit } from "../../../src/audit/log.js";

import { EXPENSE_ACCOUNTS, type Asker } from "../../../src/ap/read.js";
import { apInstruction, ApReadingSchema, ibanValid, parseApFallback, readingCheck, type ApReading } from "../../../src/ap/reading.js";
import { referenceIn } from "../../../src/ap/paymentRef.js";
import { pdfText } from "../../../src/ap/pdfText.js";
import { SCAN_MAX_BYTES, SCAN_MAX_PAGES, scanInstruction, ScanReadingSchema } from "../../../src/ap/scan.js";
import { SecondReadingSchema } from "../../../src/ap/secondReader.js";
import { READER_SYSTEM } from "../../../src/claude/invoiceReading.js";
import type { Read } from "../../../src/claude/reader.js";
import type { DB } from "../../../src/db/open.js";
import { parserOnly } from "../../../src/engine/host.js";
import type { ClaudeAccess } from "../../../src/engine/budget.js";
import { readAmount } from "../../../src/lib/money.js";
import { redactSecrets } from "../../../src/lib/redact.js";
import { untagged } from "../../../src/lib/untagged.js";
import { AiFailed } from "./loopback.js";
import { pagesOf } from "./pages.js";
import type { Chosen, Question } from "./server.js";
import type { LocalAi, Work } from "./turn.js";

/** The rules every reading runs under, without the name of the company they were written for. */
const RULES = READER_SYSTEM.replace("Northwind Outdoor's", "a company's");
/** An answer: seventeen short fields; a scan's also has every line of its pages. */
const ANSWER = 900, SCAN_ANSWER = 1_200, SCAN_PAGE = 1_200;

type Got = { value: unknown; ms: number; tokens: { input: number; output: number } } | { none: string; held?: NonNullable<Read<unknown>["held"]>; ms: number };
/** What was read of one document, by the engine's own names for its questions, and by which model. */
interface Ahead { model: string; answers: Map<string, Got> }

const sha256 = (b: Uint8Array): string => createHash("sha256").update(b).digest("hex");
/**
 * The forms the instruction asks for, as the schema says them too: a program that holds a model to its schema then lets it
 * write nothing else. Without them a small model wrote {"value": "453.50"} where the amount was to stand.
 */
const FORMS: Readonly<Record<string, string>> = Object.fromEntries([...["subtotal", "tax", "total"].map((k) => [k, "^(-?[0-9]{1,9}[.][0-9]{2})?$"]), ...["issue_date", "due_date"].map((k) => [k, "^([0-9]{4}-[0-9]{2}-[0-9]{2})?$"]), ["currency", "^([A-Z]{3})?$"], ["reference", "^([A-Za-z0-9+*/. -]*[0-9][A-Za-z0-9+*/. -]*)?$"], ["iban", "^([A-Z]{2}[0-9]{2}[A-Z0-9]{10,30})?$"], ["gl_account", `^(${Object.keys(EXPENSE_ACCOUNTS).join("|")})?$`]]);

/** Whether a day stands in a text, in figures or with the name of its month in one of the languages of the invoices. */
export function printedDay(iso: string, text: string): boolean {
  const [y = "", m = "", d = ""] = iso.split("-"), day = `0?${Number(d)}`, month = `0?${Number(m)}`, year = `(?:${y}|${y.slice(2)})`, sep = "[./ -]";
  const names = ["nl", "en", "de", "fr"].flatMap((l) => (["long", "short"] as const).map((form) => new Date(`${iso}T12:00:00Z`).toLocaleDateString(l, { month: form, timeZone: "UTC" }).replace(/[.]$/, ""))).join("|");
  return new RegExp(`(?<!\\d)(?:${y}${sep}${month}${sep}${day}|${day}${sep}${month}${sep}${year}|${month}/${day}/${year}|${day}[.]?\\s*(?:de\\s+)?(?:${names})[.,]?\\s*${year}|(?:${names})[.]?\\s*${day}(?:st|nd|rd|th)?,?\\s*${year})(?!\\d)`, "i").test(text) || new RegExp(`(?:${names})[.]?\\s*${day}(?:st|nd|rd|th)?,?\\s*${year}(?!\\d)`, "i").test(text);
}
/** A due date that the invoice does not print, and that its term in days ("binnen 14 dagen") does not give either, is a guess. */
function due(r: ApReading, text: string): string {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(r.due_date) || Number.isNaN(Date.parse(r.due_date)) || printedDay(r.due_date, text)) return r.due_date;
  const from = Date.parse(r.issue_date), days = [...text.matchAll(/(?<!\d)(\d{1,3})\s*(?:dagen|days|tage|jours)/gi)].map((x) => Number(x[1]));
  return !Number.isNaN(from) && days.some((n) => new Date(from + n * 86_400_000).toISOString().slice(0, 10) === r.due_date) ? r.due_date : "";
}

const squeezed = (s: string): string => s.replace(/[\s.-]+/g, "").toUpperCase();
/**
 * A small model fills every field it is shown. What the document does not print, or the instruction asks for only where there
 * is no IBAN, is left empty, and an amount is written as asked. A bank code, VAT number or reference that it leaves out and
 * code reads on the paper is code's: an account on file is compared with its bank code too. The checks do not
 * compare the reference, and a payment carries it: so the one the paper labels as such is the one that counts, and what is
 * only words, or holds the supplier's name, is the name on the account and no reference. A due date the
 * invoice does not give is left empty. The amount, the account, the number and the dates are not touched beyond that:
 * those are the checks' to judge.
 */
export function cleaned(r: ApReading, text: string): ApReading {
  const has = squeezed(text), own = parseApFallback(text), printed = (k: "vat_id" | "bic" | "reference"): string => (r[k] && has.includes(squeezed(r[k])) ? r[k] : own[k]), name = squeezed(r.vendor), isName = !/\d/.test(r.reference) || (name.length > 3 && squeezed(r.reference).includes(name)), money = (s: string): string => (/^-?\d+\.\d{2}$/.test(s.trim()) ? s.trim() : readAmount(s.trim()) ?? s), iban = squeezed(r.iban);
  const account = /\b(\d{4})\b/.exec(r.gl_account)?.[1] ?? "";
  return { ...r, due_date: due(r, text), iban, currency: r.currency.trim().toUpperCase(), subtotal: money(r.subtotal), tax: money(r.tax), total: money(r.total), vat_id: printed("vat_id"), bic: printed("bic"), reference: referenceIn(text) || (isName ? own.reference : printed("reference")), gl_account: Object.hasOwn(EXPENSE_ACCOUNTS, account) ? account : "",
    ...(ibanValid(iban) ? { account_number: "", routing_type: "", routing_value: "", bank_country: "" } : {}) };
}

/** What the instruction leaves open, and small models fill in: "t.n.v." and the name behind it became the reference. */
const CLOSER = "reference: only the number or code that the invoice asks to be put with the payment, never a name; an empty string when it asks for none.";

/** The question about a document's words, as src/claude/reader.ts asks it: the words are data between two marks. */
export const textQuestion = (text: string): Question => ({
  messages: [{ role: "system", content: RULES }, { role: "user", content: `${apInstruction(EXPENSE_ACCOUNTS)}\n${CLOSER}\n\n<document>\n${untagged(redactSecrets(text))}\n</document>` }],
  schema: schemaOf(ApReadingSchema), answer: ANSWER,
});
function schemaOf(s: z.ZodType): Record<string, unknown> {
  const j = apiInputSchema(s) as { properties?: Record<string, object> };
  return { type: "object", properties: Object.fromEntries(Object.entries(j.properties ?? {}).map(([k, v]) => [k, FORMS[k] ? { ...v, pattern: FORMS[k] } : v])), required: Object.keys(j.properties ?? {}), additionalProperties: false };
}

/** What a model answered, held to its schema. */
export function answerOf<S extends z.ZodType>(schema: S, text: string): z.infer<S> {
  let json: unknown;
  try { json = JSON.parse(text); } catch { throw new AiFailed("malformed", "its answer is not JSON"); }
  const p = schema.safeParse(json);
  if (!p.success) throw new AiFailed("malformed", `its answer does not fit (${p.error.issues[0]?.path.join(".") || "all of it"})`);
  return p.data as z.infer<S>;
}

/** How a failure stands in the ledger. One the person ended is no failure of the model: the invoice is read as without one. */
const HELD: Record<AiFailed["kind"], NonNullable<Read<unknown>["held"]> | undefined> = { unavailable: "unavailable", malformed: "malformed", too_long: "malformed", stopped: undefined };

export class LocalReader {
  /** The newest documents read ahead; the engine asks for each within the same request. */
  private readonly ahead = new Map<string, Ahead>();
  constructor(private readonly ai: LocalAi) {}

  private async one<S extends z.ZodType>(what: Work, ai: Chosen, schema: S, q: Question, tidy: (v: z.infer<S>) => z.infer<S> = (v) => v): Promise<Got> {
    const started = Date.now();
    try { const said = await this.ai.ask(what, q, ai); return { value: tidy(answerOf(schema, said.text)), ms: said.ms, tokens: said.tokens }; } catch (e) {
      const f = e instanceof AiFailed ? e : new AiFailed("malformed", "its answer could not be read"), held = HELD[f.kind];
      return { none: f.message, ...(held ? { held } : {}), ms: Date.now() - started };
    }
  }

  /**
   * Reads a document with the chosen model, before the engine files it. Nothing when no model is chosen, for what is no
   * PDF, and for a scan where the model sees no pictures: the engine then reads as it does without a model.
   */
  async readAhead(bytes: Uint8Array): Promise<void> {
    const ai = this.ai.chosen;
    if (!ai) return;
    const read = await pdfText(bytes).catch(() => null), key = sha256(bytes).slice(0, 16), answers = new Map<string, Got>();
    if (!read || read.past) return;
    const { text } = read;
    if (text.trim()) {
      const q = textQuestion(text), tidy = (v: ApReading) => cleaned(v, text), first = await this.one("read", ai, ApReadingSchema, q, tidy);
      answers.set("read", first);
      if ("value" in first && readingCheck(first.value as ApReading, text)) answers.set("reread", await this.one("read", ai, ApReadingSchema, { ...q, again: true }, tidy));
    } else if (ai.model.vision && read.pages <= SCAN_MAX_PAGES && bytes.length <= SCAN_MAX_BYTES) {
      const images = await pagesOf(bytes, SCAN_MAX_PAGES);
      if (images.length === read.pages) for (const order of ["forward", "reverse"] as const) {
        const got = await this.one("read", ai, ScanReadingSchema, { messages: [{ role: "system", content: RULES }, { role: "user", content: `${scanInstruction(EXPENSE_ACCOUNTS, order)}\n${CLOSER}`, images }], schema: schemaOf(ScanReadingSchema), answer: SCAN_ANSWER + SCAN_PAGE * images.length });
        answers.set(`scan:${order}`, got);
        if (!("value" in got)) break;
      }
    }
    if (!answers.size) return;
    this.ahead.set(key, { model: ai.model.name, answers });
    for (const old of this.ahead.keys()) { if (this.ahead.size <= 20) break; this.ahead.delete(old); }
  }

  /** What the engine is handed for one action: the answers that wait here, and for anything else Purser's own reader. */
  private asker(db: DB): Asker {
    const answer = (a: { task: string; actor: Parameters<Asker["ask"]>[0]["actor"] }, fallback: () => unknown): Read<unknown> => {
      const [, , step = "", rest = ""] = /^(ap)\.(\w+(?::(?:forward|reverse))?):([0-9a-f]{16})$/.exec(a.task) ?? [], had = this.ahead.get(rest), got = had?.answers.get(step);
      if (!had || !got) return { value: fallback(), source: "fallback", model: null, note: "not asked: Purser's own reader reads" };
      audit(db, a.actor, "own_ai.asking", a.task, { model: had.model });
      if ("none" in got) {
        audit(db, a.actor, "own_ai.fallback", a.task, { model: had.model, note: got.none, latency_ms: got.ms, cost_usd_micros: 0, ...(got.held ? { held: got.held } : {}) });
        return { value: fallback(), source: "fallback", model: null, note: got.none, ...(got.held ? { held: got.held } : {}) };
      }
      audit(db, a.actor, "own_ai.read", a.task, { model: had.model, output: got.value as never, usage: { ...got.tokens, cache_read: 0, cache_write: 0 }, latency_ms: got.ms, cost_usd_micros: 0 });
      return { value: got.value, source: "own", model: had.model };
    };
    const scans = this.ai.chosen?.model.vision === true;
    return {
      name: "AI",
      ask: (async (a, fallback) => answer(a, fallback)) as Asker["ask"],
      ...(scans ? { askPdf: (async (a, fallback) => {
        // The independent second reader has to be another model, and there is one: said as it is, and the scan waits for a person.
        if ((a.schema as unknown) === SecondReadingSchema) return { value: fallback(), source: "own", model: this.ai.chosen?.model.name ?? null };
        return answer(a, fallback);
      }) as Asker["askPdf"] } : {}),
    } as Asker;
  }

  /**
   * The engine's way to it. It costs nobody anything, so no cap or allowance counts it: only the reading of an invoice that
   * was put in here has something to ask (one micro-dollar of room says so, and none is spent).
   */
  readonly access: ClaudeAccess = {
    by: "own",
    reserve: async (o) => ({ ok: true, reservation: { micros: this.ai.chosen && /^engine\.upload:/.test(o?.task ?? "") ? 1 : 0, settle: async () => undefined } }),
    reader: (db, budget) => (budget.left() > 0 ? this.asker(db) : parserOnly),
    status: async () => ({ on: this.ai.chosen !== null, cap_micros: null, spent_micros: null }),
  };
}
