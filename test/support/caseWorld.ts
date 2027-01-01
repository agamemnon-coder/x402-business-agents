// A made-up company whose held invoices the Caseworker works out (docs/casework.md): the real inbox, checks and engine, suppliers with
// made-up accounts on file, and a script in the model's place. No network, no model.
import type Anthropic from "@anthropic-ai/sdk";
import { ibanSha } from "../../src/agents/invoice.js";
import { useDocStore } from "../../src/ap/docStore.js";
import { addPurchaseOrder, closePurchaseOrder, recordReceipt } from "../../src/ap/purchaseOrders.js";
import { ClaudeReader } from "../../src/claude/reader.js";
import { markStandIn } from "../../src/claude/models.js";
import { openDb, type DB } from "../../src/db/open.js";
import { budgetedClient, type ClaudeAccess } from "../../src/engine/budget.js";
import { EngineHost, parserOnly, type InvoiceView } from "../../src/engine/host.js";
import { bankToText, standInBank } from "../../src/engine/standInBank.js";
import { pdfOf } from "../fakes/pdf.js";

/** Monday 28 December 2026, in the morning. */
export const CASE_DAY = new Date("2026-12-28T09:00:00Z");
export const SUPPLIERS = {
  hout: { name: "Houtwerf Lumen B.V.", iban: "NL91ABNA0417164300", bic: "ABNANL2A" },
  staal: { name: "Staalhof Merel B.V.", iban: "NL20INGB0001234567", bic: "INGBNL2A" },
  druk: { name: "Drukkerij Vlinder B.V.", iban: "NL02ABNA0123456789", bic: "ABNANL2A" },
  tex: { name: "Bergtex Textil GmbH", iban: "DE89370400440532013000", bic: "COBADEFFXXX" },
  lager: { name: "Lagerhaus Nord GmbH", iban: "DE75512108001245126199", bic: "BYLADEM1001" },
} as const;
export type Who = keyof typeof SUPPLIERS;

export interface CaseBill { who: Who; no: string; /** With VAT, as "500.00". */ total: string; issued?: string; /** Lines of its text beside the usual ones, such as its order. */ more?: string[]; what?: string; iban?: string; vat?: string[]; net?: string; currency?: string }
const m = (n: number) => (n / 100).toFixed(2), cents = (s: string) => Math.round(Number(s) * 100);
/** An invoice as its text reads: net and 21% VAT that add up. */
export function caseText(b: CaseBill): string {
  const s = SUPPLIERS[b.who], t = cents(b.total), net = b.net ? cents(b.net) : Math.round(t / 1.21), c = b.currency ?? "EUR", day = b.issued ?? "2026-12-21", due = new Date(Date.parse(day) + 30 * 86_400_000).toISOString().slice(0, 10);
  return [s.name, "Havenstraat 12, 1234 AB Kade", `INVOICE ${b.no}`, `Invoice date: ${day}`, `Due date: ${due}`, ...(b.more ?? []), `${b.what ?? "Goods as agreed"} ${c} ${m(net)}`, `Subtotal ${c} ${m(net)}`, ...(b.vat ?? [`VAT 21% ${c} ${m(t - net)}`]), `Total due ${c} ${b.total}`, `IBAN: ${(b.iban ?? s.iban).replace(/(.{4})/g, "$1 ").trim()}`, `BIC: ${s.bic}`, `Payment reference: ${b.no}`].join("\n");
}

export interface Said { step: string; about: string }
export interface Asked { model: string; max_tokens: number; system?: unknown; tools?: { name: string }[]; messages: { role: string; content: unknown }[] }
/** A script in the model's place: what it answers, turn by turn or by what it is asked. */
export function scripted(answer: Said | Said[] | ((r: Asked, turn: number) => Said | null | Promise<Said | null>)): { client: Anthropic; seen: Asked[] } {
  const seen: Asked[] = [];
  const create = async (r: Asked) => {
    const turn = seen.push(structuredClone(r)) - 1, a = typeof answer === "function" ? await answer(r, turn) : Array.isArray(answer) ? answer[turn] ?? answer.at(-1)! : answer;
    return { id: `msg_${turn}`, _request_id: `req_case_${turn}`, type: "message", role: "assistant", model: r.model, stop_reason: a ? "tool_use" : "end_turn", content: a ? [{ type: "tool_use", id: `tu_${turn}`, name: "propose_step", input: a }] : [{ type: "text", text: "I do not know." }], usage: { input_tokens: 1200, output_tokens: 30, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } };
  };
  return { client: markStandIn({ beta: { messages: { create } } }) as unknown as Anthropic, seen };
}

export interface CaseWorld {
  db: DB; host: EngineHost; seen: Asked[]; reserved: string[];
  file(b: CaseBill): Promise<string>;
  order(po: string, who: Who, amount: string, received?: string, currency?: string): void;
  close(po: string): void; receive(po: string, amount: string): void;
  /** Once nothing is worked out any more. */
  settled(): Promise<void>;
  view(id: string): InvoiceView;
  rows(event: string): { actor: string; subject: string; payload: Record<string, unknown> }[];
  at(d: Date): void;
  /** From now on its document is a picture, and its words are this transcription; null: none that can be read. */
  scan(id: string, words: string | null): Promise<void>;
}
/** `off`: why no model may be asked; null: nobody offers one. `micros`: what one question may cost. */
export function caseWorld(o: { says?: ReturnType<typeof scripted>; off?: "company_cap" | "switch_off"; micros?: number; suppliers?: readonly Who[] } = {}): CaseWorld {
  const db = openDb(":memory:"), docs = new Map<string, Buffer>(), reserved: string[] = [];
  let now = CASE_DAY;
  useDocStore(db, { put: (sha, b) => { docs.set(`mem:${sha}`, Buffer.from(b)); return `mem:${sha}`; }, get: (p) => docs.get(p)! });
  for (const k of o.suppliers ?? (Object.keys(SUPPLIERS) as Who[])) { const s = SUPPLIERS[k]; db.prepare("INSERT INTO beneficiaries (beneficiary_id, name, iban_last4, iban_sha256, bic, currency, method) VALUES (?, ?, ?, ?, ?, 'EUR', 'SWIFT')").run(`ben_${k}`, s.name, s.iban.slice(-4), ibanSha(s.iban), s.bic); }
  const store = { text: null as string | null, load() { return this.text; }, save(t: string) { this.text = t; } }, bank = standInBank(store), says = o.says ?? null;
  // The inbox's own agents are not handed out here: they would take the script's answers. Only what is asked with room to spare is the Caseworker's.
  let spare = false;
  const claude: ClaudeAccess = {
    reserve: async (r) => { spare = r?.spare === true; if (!spare) return { ok: false, reason: "switch_off" }; reserved.push("spare"); return o.off ? { ok: false, reason: o.off } : { ok: true, reservation: { micros: o.micros ?? 250_000, settle: async () => undefined } }; },
    reader: (d) => new ClaudeReader(d, null), agents: (budget) => (says && spare ? budgetedClient(says.client, budget) : null), status: async () => ({ on: true, cap_micros: null, spent_micros: null }),
  };
  const host = new EngineHost({ db, reader: parserOnly, rails: { rail: bank, sim: bank }, afterMoney: () => store.save(bankToText(bank)), now: () => now, rp: { rpId: "engine.example.invalid", origin: "https://engine.example.invalid" }, company: Object.assign({ name: "Kade Buitensport", lang: "en" as const }, { country: "NL" }), vault: null, feed: null, casework: true, ...(says || o.off ? { claude } : {}) });
  const iso = (): Date => now;
  return {
    db, host, reserved, get seen() { return says?.seen ?? []; },
    async file(b) { const r = await host.upload({ bytes: await pdfOf(caseText(b)), filename: `${b.no}.pdf` }); await host.notesSettled(); if (!r.invoice) throw new Error(`${b.no} was not filed: ${r.kind}`); return r.invoice.id; },
    order(po_no, who, amount, received, currency = "EUR") { addPurchaseOrder(db, { po_no, vendor: SUPPLIERS[who].name, currency, amount, by: "Sanne" }, iso()); if (received) recordReceipt(db, { po_no, amount: received, by: "Sanne" }, iso()); },
    close: (po_no) => closePurchaseOrder(db, { po_no, by: "Sanne" }, iso()), receive: (po_no, amount) => recordReceipt(db, { po_no, amount, by: "Sanne" }, iso()),
    settled: () => host.notesSettled(), view: (id) => host.invoice(id)!,
    rows: (event) => (db.prepare("SELECT actor, subject, payload_json FROM audit_log WHERE event = ? ORDER BY seq").all(event) as { actor: string; subject: string; payload_json: string }[]).map((r) => ({ actor: r.actor, subject: r.subject, payload: JSON.parse(r.payload_json) as Record<string, unknown> })),
    at: (d) => { now = d; },
    async scan(id, words) {
      const d = db.prepare("SELECT d.sha256, d.path FROM ap_invoices i JOIN ap_documents d ON d.sha256 = i.doc_sha256 WHERE i.id = ?").get(id) as { sha256: string; path: string };
      docs.set(d.path, await pdfOf("")); db.prepare("UPDATE ap_documents SET text_chars = 0 WHERE sha256 = ?").run(d.sha256);
      db.prepare("INSERT INTO ap_scan_readings (invoice_id, doc_sha256, agreed, differ_json, boxes_json, readings, model, read_at, transcription) VALUES (?, ?, 1, '[]', '{}', 2, 'made', ?, ?)").run(id, d.sha256, now.toISOString(), words);
    },
  };
}
