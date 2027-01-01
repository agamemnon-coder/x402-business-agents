// 22 Dec 2026: what a scan says, its amount and its number too, only models read. So a person signs the payment of every
// scan, whatever its amount: code requires it (scan_needs_person), whatever the Checker and the Payer say.
import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { useDocStore } from "../src/ap/docStore.js";
import { codeRequires, enforce, type InvoiceCase } from "../src/ap/checkerCore.js";
import { invoiceCase } from "../src/ap/checks.js";
import type { Asker } from "../src/ap/read.js";
import { parseApFallback } from "../src/ap/reading.js";
import { openDb } from "../src/db/open.js";
import { EngineHost } from "../src/engine/host.js";
import { budgetedClient, type ClaudeAccess } from "../src/engine/budget.js";
import { bankToText, standInBank } from "../src/engine/standInBank.js";
import { verdictOf } from "../cloud/src/try/pilotFive.js";
import { EN_HOME as EN } from "./fakes/apInvoices.js";
import { pdfOf, scanPdf } from "./fakes/pdf.js";

const WORDS = "This is a scan, so you sign it.";
/** EUR 185.00, inside the limit of EUR 500.00 to pay alone. */
const PAGE = EN.replace("1,554.62", "155.46").replace("295.38", "29.54").replace("1,850.00", "185.00");

/** The Checker says pay and the Payer proposes today, whatever they are shown. */
function agentsSayPay(today: string): Anthropic {
  let n = 0;
  const create = async (r: { model: string; tools?: { name: string }[]; messages: { role: string; content: unknown }[] }) => {
    const tools = new Set((r.tools ?? []).map((t) => t.name));
    const first = !r.messages.some((m) => m.role === "assistant");
    const use = (name: string, input: unknown) => ({ type: "tool_use", id: `tu_${++n}`, name, input });
    const content = tools.has("decide")
      ? [first ? use("supplier_on_file", {}) : use("decide", { action: "pay", reason: "Bergtex is on file and the bank details match; the totals add up.", findings: [] })]
      : tools.has("propose_payment")
        ? first ? [use("supplier_rails", {}), use("due_date", {})] : [use("propose_payment", { rail: "bank_swift", pay_on: today, pay_currency: "EUR", reason: "Pay today from EUR, so every balance stays above its floor." })]
        : [{ type: "text", text: "nothing to do" }];
    return { id: `msg_${++n}`, _request_id: `req_${n}`, type: "message", role: "assistant", model: r.model, stop_reason: content[0]!.type === "tool_use" ? "tool_use" : "end_turn", content,
      usage: { input_tokens: 1500, output_tokens: 120, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } };
  };
  return { beta: { messages: { create } } } as unknown as Anthropic;
}

async function world(agents: boolean) {
  const db = openDb(":memory:");
  const docs = new Map<string, Buffer>();
  useDocStore(db, { put: (sha, b) => { docs.set(`mem:${sha}`, Buffer.from(b)); return `mem:${sha}`; }, get: (p) => docs.get(p)! });
  const store = { text: null as string | null, load() { return this.text; }, save(t: string) { this.text = t; } };
  const bank = standInBank(store);
  const r = { ...parseApFallback(PAGE), doc_kind: "invoice", gl_account: "6200", boxes: [], transcription: PAGE };
  const reader = {
    ask: async (_a: unknown, fallback: () => unknown) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }),
    askPdf: async (a: { role: string }) => ({ source: "claude", model: a.role === "review" ? "stand-in-second" : "stand-in", value: a.role !== "review" ? r
      : { supplier: r.vendor, iban: r.iban, account_number: r.account_number, routing_value: r.routing_value, amount: r.total, currency: r.currency, due_date: r.due_date } }),
  } as unknown as Asker;
  const claude: ClaudeAccess = {
    reserve: async () => ({ ok: true, reservation: { micros: 250_000, settle: async () => undefined } }),
    reader: () => reader as never, agents: (budget) => budgetedClient(agentsSayPay(new Date().toISOString().slice(0, 10)), budget),
    status: async () => ({ on: true, cap_micros: 400_000, spent_micros: null }),
  };
  const host = new EngineHost({
    db, reader, rails: { rail: bank, sim: bank }, afterMoney: () => store.save(bankToText(bank)),
    rp: { rpId: "engine.example.invalid", origin: "https://engine.example.invalid" }, company: { name: "Scan Co", lang: "en" }, vault: null, feed: null, aloneLimit: { currency: "EUR", amount: "500.00" },
    ...(agents ? { claude } : {}),
  });
  await host.seed();
  return { db, host };
}

for (const agents of [false, true]) {
  describe(`a scan within the limit to pay alone, ${agents ? "with the Checker and the Payer saying pay" : "by code alone"}`, { timeout: 60_000 }, () => {
    it("waits for a signature, and says why; the same invoice with text is paid alone", async () => {
      const w = await world(agents);
      const inv = (await w.host.upload({ bytes: await scanPdf(), filename: "scan.pdf" })).invoice!;
      expect(inv, JSON.stringify(inv.findings)).toMatchObject({ status: "ready", total: "185.00" });
      expect(verdictOf(inv, 50_000)).toMatchObject({ verdict: "needs_you", why: "This is a scan, so you sign it" });
      const p = await w.host.propose(inv.id);
      expect(p).toMatchObject({ ok: true, proposal: { status: "PENDING_APPROVAL" }, alone_declined: { by: "code", why: WORDS } });
      expect(w.db.prepare("SELECT COUNT(*) AS n FROM transfers").get()).toEqual({ n: 0 });

      const t = await world(agents);
      const text = (await t.host.upload({ bytes: await pdfOf(PAGE), filename: "a.pdf" })).invoice!;
      expect(verdictOf(text, 50_000).verdict).toBe("would_pay");
      expect(await t.host.propose(text.id)).toMatchObject({ ok: true, proposal: { status: "EXECUTED" } });
    });
  });
}

describe("scan_needs_person", () => {
  it("is code's own requirement: an agent's pay becomes ask_cfo; a case not marked as a scan (every recorded one) is judged as before", async () => {
    const { db } = await world(false);
    const c = invoiceCase(db, parseApFallback(PAGE), PAGE, { docSha: "00", now: new Date() });
    expect(codeRequires(c, []).action).toBe("pay");
    const scan: InvoiceCase = { ...c, invoice: { ...c.invoice, scan: true } };
    expect(codeRequires(scan, [])).toEqual({ action: "ask_cfo", by: "scan_needs_person", why: WORDS });
    expect(enforce(scan, { action: "pay", reason: "fine", findings: [] }, [])).toMatchObject({ outcome: "ask_cfo", overridden_by: "scan_needs_person" });
    // A finding that stops it still comes first.
    expect(codeRequires(scan, [{ code: "possible_duplicate", level: "review", detail: "x" }])).toMatchObject({ action: "hold", by: "possible_duplicate" });
  });
});
