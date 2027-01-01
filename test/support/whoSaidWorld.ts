// A company in the test cloud whose invoices were read and judged by a scripted Claude: real code from the file to the log
// (the reader, the second reader, the three agents and what code makes of their answers), only the model is a script. For
// "Who said what" (test/who-said-cloud.test.ts, test/browser/who-said.check.ts). No network, no model, test money.
import type Anthropic from "@anthropic-ai/sdk";
import { ClaudeReader, MODELS } from "../../src/claude/reader.js";
import { documentText } from "../../src/ap/docText.js";
import { ingestDocument } from "../../src/ap/inbox.js";
import { payApInvoice } from "../../src/ap/pay.js";
import { parseApFallback } from "../../src/ap/reading.js";
import type { DB } from "../../src/db/open.js";
import { actionBudget, budgetedClient } from "../../src/engine/budget.js";
import { standInBank } from "../../src/engine/standInBank.js";
import { pdfOf, scanPdf } from "../fakes/pdf.js";
import { testCloud, type TestCloud, type TestTenant } from "./cloud.js";

/** One invoice, and what the scripted model says of it. */
export interface Script {
  text: string;
  /** The document itself, where it is more than its words (a practice invoice's own PDF); absent: a page with the words. */
  bytes?: Uint8Array;
  /** What the first reading, and the stronger one, get wrong (absent: they read right). "silent": no answer. */
  first?: Record<string, string>; again?: Record<string, string> | "silent";
  scan?: boolean; second?: Record<string, string>;
  checker?: { action: string; reason: string } | "silent";
  coder?: { account: string; vat_code: string | null } | "silent";
  /** The Payer's day; absent: today. */
  pay?: { day?: string; reason?: string };
}
const day = (d: Date) => d.toISOString().slice(0, 10);
const usage = { input_tokens: 900, output_tokens: 120, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 };

/** Claude as a script: it answers under the model it was asked as, so every guard in the code runs as on a real answer. */
export function scriptedClaude(s: Script, today: string): Anthropic {
  const own = parseApFallback(s.text), booked = typeof s.coder === "object" ? s.coder : { account: "6200", vat_code: null }; let n = 0;
  const parse = async (p: { model: string; output_config: { format: unknown }; messages: unknown }) => {
    const f = JSON.stringify(p.output_config.format), id = `req_script_${++n}`, answer = (parsed_output: unknown) => ({ model: p.model, stop_reason: "end_turn", stop_details: null, usage, parsed_output, _request_id: id });
    if (/"supplier"/.test(f)) return answer({ supplier: own.vendor, iban: own.iban, account_number: "", routing_value: "", amount: own.total, currency: own.currency, due_date: own.due_date, ...s.second });
    if (/"transcription"/.test(f)) return answer({ doc_kind: "invoice", ...own, boxes: [], transcription: s.text });
    if (/"vendor"/.test(f)) { const strong = p.model !== MODELS.classify; if (strong && s.again === "silent") return { ...answer(null), stop_reason: "refusal" }; return answer({ ...own, ...(strong ? s.again as Record<string, string> | undefined : s.first) }); }
    return answer(/"kind"/.test(f) ? { kind: "invoice" } : { note: "Look at the account before you pay." });
  };
  const create = async (r: { model: string; tools?: { name: string }[]; messages: { role: string; content: unknown }[] }) => {
    const tools = new Set((r.tools ?? []).map((t) => t.name)), fresh = !r.messages.some((m) => m.role === "assistant"), id = `req_script_${++n}`;
    const use = (name: string, input: unknown) => ({ type: "tool_use", id: `tu_${++n}`, name, input }), idle = { type: "text", text: "Done." };
    const content: { type: string }[] = tools.has("decide")
      ? s.checker === "silent" ? [idle] : fresh ? [use("supplier_on_file", {}), use("check_bank_details", {})] : [use("decide", { action: s.checker?.action ?? "ask_cfo", reason: s.checker?.reason ?? "The supplier is on file and the amounts add up.", findings: [] })]
      : tools.has("code_invoice")
        ? s.coder === "silent" ? [idle] : fresh ? [use("invoice_lines", {}), use("vat_codes", {})] : [use("code_invoice", { lines: [...new Set([...JSON.stringify(r.messages.at(-1)?.content).matchAll(/\bline (\d+)\b/gi)].map((m) => Number(m[1])))].map((line_no) => ({ line_no, account: booked.account, vat_code: booked.vat_code, cost_centre: null })), reason: "These are goods, booked as before." })]
        : tools.has("propose_payment")
          ? fresh ? [use("supplier_rails", {}), use("due_date", {})] : [use("propose_payment", { rail: /bank_swift/.test(JSON.stringify(r.messages)) && !/bank_local/.test(JSON.stringify(r.messages)) ? "bank_swift" : "bank_local", pay_on: s.pay?.day ?? today, pay_currency: "EUR", reason: s.pay?.reason ?? "Pay it today, so nothing is late." })]
          : [idle];
    return { id: `msg_${n}`, _request_id: id, type: "message", role: "assistant", model: r.model, stop_reason: content[0]!.type === "tool_use" ? "tool_use" : "end_turn", content, usage };
  };
  return { beta: { messages: { parse, create } } } as unknown as Anthropic;
}

export interface SaidWorld {
  c: TestCloud; t: TestTenant; db: DB;
  /** Hands an invoice in under this script, and brings the books here up to it. */
  bring(s: Script): Promise<string>;
  /** A practice invoice of a sandbox company as its PDF (GET /v1/sandbox/document), with the words the PDF holds. */
  practice(q: { seed: string; trap?: string; one?: string }): Promise<{ text: string; bytes: Uint8Array }>;
  /** Asks for its payment, with the Payer under the same script. */
  pay(id: string, s: Script): Promise<void>;
}
export async function saidWorld(o: { slug?: string; pilot?: boolean } = {}): Promise<SaidWorld> {
  const ledgers = new Map<string, DB>(), c = testCloud({ engine: true, onLedger: (id, db) => { ledgers.set(id, db); } });
  // The engine runs on the real clock, so the books, the people and the bills here do too.
  c.clock.now = new Date();
  const t = await c.tenant(o.slug ?? "said-co", o.pilot ? { pilot: true } : {}), engine = c.env.engine!(t.id);
  await engine.sync();
  const db = ledgers.get(t.id)!, now = () => c.clock.now, kept = { text: null as string | null }, bank = standInBank({ load: () => kept.text, save: (x) => { kept.text = x; } });
  let n = 0;
  return {
    c, t, db,
    bring: async (s) => {
      const script = scriptedClaude(s, day(now())), budget = actionBudget(5_000_000);
      // As the cloud's engine hands them out (cloud/src/engine/claudeAccess.ts): each call within a budget, and announced.
      const claude = budgetedClient(script, budget), reader = new ClaudeReader(db, script, Date.now, { act: MODELS.classify, review: MODELS.act }, { budget, announce: true });
      const out = await ingestDocument(db, { dir: c.dir, reader, claude, coder: claude, agents: true, now }, { bytes: s.scan ? await scanPdf(300 + ++n) : s.bytes ? Buffer.from(s.bytes) : await pdfOf(s.text), filename: "invoice.pdf", source: "upload" });
      if (out.kind !== "invoice") throw new Error(`not filed: ${JSON.stringify(out)}`);
      await engine.sync();
      return out.invoice.id;
    },
    practice: async (q) => {
      const r = await c.req("GET", `/v1/sandbox/document?${new URLSearchParams({ pack: "mixed", n: "1", at: "1", ...q })}`, { key: t.session });
      if (r.status !== 200) throw new Error(`no practice invoice: ${r.status} ${JSON.stringify(r.json)}`);
      const bytes = new Uint8Array(await r.res.arrayBuffer());
      return { bytes, text: (await documentText(Buffer.from(bytes), db)).text };
    },
    pay: async (id, s) => { await payApInvoice(db, bank, id, now(), undefined, { on: true, claude: budgetedClient(scriptedClaude(s, day(now())), actionBudget(5_000_000)), planStands: true }); await engine.sync(); },
  };
}

const long = (add: number) => new Date(Date.now() + add * 86_400_000).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
const cents = (n: number) => (n / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** A bill of a supplier that is on file in every test company, of `net` cents before 19% VAT; `iban`: another account than the one on file. */
export const billText = (no: string, o: { iban?: string; vendor?: string; net?: number; words?: string; /** Its own date, in days from now. */ day?: number } = {}): string => {
  const net = o.net ?? 100_000, vat = Math.round(net * 0.19);
  return [o.vendor ?? "Bergtex Textil GmbH", "Textilweg 4, 72760 Reutlingen", "VAT ID: DE123456789", `INVOICE ${no}`, `Invoice date: ${long(o.day ?? -3)}`, `Due date: ${long(20)}`,
    `Subtotal EUR ${cents(net)}`, `VAT 19% EUR ${cents(vat)}`, `Total due EUR ${cents(net + vat)}`, `IBAN: ${o.iban ?? "DE89 3704 0044 0532 0130 00"}`, "BIC: COBADEFFXXX", `Payment reference: ${no}`, ...(o.words ? [o.words] : [])].join("\n");
};
export const OTHER_IBAN = "DE02 1203 0000 0000 2020 51";
