// What a page can see of an invoice while it is worked on (28 Dec 2026; src/engine/events.ts, docs/engine-events.md): the
// document taken in before anything is asked, every turn of every agent as it is sent, what was read with its tokens and
// its true time, and code's own checks by name. And what can never come out of it, also in the new fields.
import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { useDocStore } from "../src/ap/docStore.js";
import { passedChecks } from "../src/ap/passedChecks.js";
import { parseApFallback, type ApReading } from "../src/ap/reading.js";
import { verifyAuditChain } from "../src/audit/log.js";
import { ClaudeReader } from "../src/claude/reader.js";
import { isTestIban } from "../src/config/testIbans.js";
import { openDb, type DB } from "../src/db/open.js";
import { actionBudget, announces, budgetedClient, type ClaudeAccess } from "../src/engine/budget.js";
import { publicEvent, type EngineEvent, type EventRow } from "../src/engine/events.js";
import { EngineHost, parserOnly } from "../src/engine/host.js";
import { standInBank } from "../src/engine/standInBank.js";
import { pilotPack, trapPack, type SandboxInvoice } from "../src/sandbox/generator.js";
import { pdfOf } from "./fakes/pdf.js";

const TODAY = new Date().toISOString().slice(0, 10), IBAN = "DE89370400440532013000";
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
type Req = { model: string; system?: unknown; tools?: { name: string }[]; messages: { role: string; content: unknown }[]; output_config?: unknown };

/** Claude, stood in, each answer after `ms`: the label, the reading (code's own, from the words it was sent), the note, and the agents by their tools. */
function standIn(ms = 0) {
  const seen: { at: number; req: Req }[] = [], usage = { input_tokens: 1200, output_tokens: 90, cache_read_input_tokens: 300, cache_creation_input_tokens: 0 };
  const parse = async (req: Req) => {
    seen.push({ at: Date.now(), req });
    await wait(ms);
    const text = String(req.messages[0]!.content), kind = JSON.stringify(req.output_config);
    const parsed = kind.includes("invoice_no") ? parseApFallback(/<document>\n([\s\S]*)\n<\/document>/.exec(text)![1]!) : kind.includes('"note"') ? { note: "MODELWORDS: look at the account." } : { kind: "invoice" };
    return { model: req.model, usage, stop_reason: "end_turn", parsed_output: parsed, _request_id: `req_r${seen.length}` };
  };
  const create = async (req: Req) => {
    seen.push({ at: Date.now(), req });
    await wait(ms);
    const has = (n: string) => !!req.tools?.some((t) => t.name === n), turn = req.messages.filter((m) => m.role === "assistant").length;
    const use = (name: string, input: unknown) => ({ type: "tool_use", id: `t${seen.length}`, name, input });
    const content = has("decide") ? [turn ? use("decide", { action: "ask_cfo", reason: "It fits the supplier on file.", findings: [] }) : use("supplier_on_file", {})]
      : has("code_invoice") ? [turn ? use("code_invoice", { lines: [{ line_no: 1, account: "6200", vat_code: null, cost_centre: null }], reason: "Goods." }) : use("invoice_lines", {})] : [{ type: "text", text: "MODELWORDS" }];
    return { model: req.model, usage, stop_reason: content[0]!.type === "tool_use" ? "tool_use" : "end_turn", content, _request_id: `req_a${seen.length}` };
  };
  return { client: { beta: { messages: { parse, create } } } as unknown as Anthropic, seen };
}

function company(client: Anthropic) {
  const db = openDb(":memory:"), docs = new Map<string, Buffer>();
  useDocStore(db, { put: (sha, b) => { docs.set(`mem:${sha}`, Buffer.from(b)); return `mem:${sha}`; }, get: (p) => docs.get(p)! });
  const claude: ClaudeAccess = {
    reserve: async () => ({ ok: true, reservation: { micros: 5_000_000, settle: async () => undefined } }),
    reader: (d, budget) => new ClaudeReader(d, client, Date.now, { classify: "claude-haiku-5-5", act: "claude-haiku-5-5", review: "claude-haiku-5-5" }, { budget, maxTokens: 4_000, announce: true, evaluatedModels: ["claude-haiku-5-5"] }),
    agents: (budget) => budgetedClient(client, budget),
    status: async () => ({ on: true, cap_micros: null, spent_micros: null }),
  };
  const bank = standInBank({ load: () => null, save: () => undefined });
  const host = new EngineHost({ db, reader: parserOnly, rails: { rail: bank, sim: bank }, claude, sandbox: { ibanAllowed: isTestIban }, rp: { rpId: "engine.example.invalid", origin: "https://engine.example.invalid" }, company: { name: "Live Co", lang: "en" }, vault: null, feed: null });
  return { db, host };
}
const all = (db: DB) => (db.prepare("SELECT seq, ts, actor, event, subject, payload_json FROM audit_log ORDER BY seq").all() as EventRow[]).map(publicEvent);
const of = (xs: EngineEvent[], name: string) => xs.filter((e) => e.event === name);
const practice = (): SandboxInvoice => pilotPack({ seed: "live", pack: "mixed", n: 1, today: TODAY }, { small: 50_000, big: 250_000 })[0]!;

describe("an invoice as it is worked on", () => {
  it("is taken in before anything is asked, then every call says it is sent, and what was read, checked and spent follows", async () => {
    const s = standIn(120), { db, host } = company(s.client), inv = practice();
    await host.seed();
    const from = host.newestEvent();
    const out = await host.fileSandbox(inv, undefined, undefined, true), doc = out.invoice!.doc_sha256.slice(0, 16), xs = all(db).filter((e) => e.seq > from), names = xs.map((e) => e.event);
    const [filed] = of(xs, "ap.filed");
    expect(of(xs, "ap.filed")).toHaveLength(1);
    expect(filed!.fields).toEqual({ doc, key: inv.key, pages: 1, words: expect.any(Number) as number, bytes: expect.any(Number) as number, ms: expect.any(Number) as number });
    expect(filed!.fields.words).toBeGreaterThan(20); expect(filed!.fields.bytes).toBeGreaterThan(1_000);
    expect(names.indexOf("ap.filed")).toBeLessThan(names.indexOf("claude.asking"));
    // One row for each call that was sent, and none for a call that was not.
    expect(of(xs, "claude.asking")).toHaveLength(s.seen.length);
    // The Coder runs under the treasury's name, as its other rows do; its role says which job it is.
    const turns = (agent: string) => of(xs, "claude.asking").filter((e) => (e.fields.turn ? e.fields.role ?? e.fields.agent : null) === agent);
    for (const a of ["checker", "coder"]) { expect(turns(a).length).toBeGreaterThanOrEqual(2); expect(turns(a).map((e) => e.fields)).toEqual(turns(a).map((_, i) => i + 1).map((turn) => ({ agent: a === "coder" ? "treasury" : a, ...(a === "coder" ? { role: a } : {}), model: "claude-haiku-5-5", turn }))); expect(new Set(turns(a).map((e) => e.subject)).size).toBe(1); expect(turns(a)[0]!.subject).toBe(of(xs, "agent.run").find((e) => e.subject === turns(a)[0]!.subject)?.subject); }
    const read = of(xs, "claude.read").find((e) => e.subject === `ap.read:${doc}`)!;
    expect(read.fields).toMatchObject({ in: 1500, out: 90, model: "claude-haiku-5-5", fields: { vendor: inv.supplier.name, vat_id: inv.supplier.vatId, invoice_no: inv.invoiceNo, issue_date: inv.issueDate, due_date: inv.dueDate, currency: "EUR", iban: inv.supplier.iban.slice(-4), bic: inv.supplier.bic, reference: inv.invoiceNo } });
    expect(read.fields.ms).toBeGreaterThanOrEqual(100);
    // The label is a word, not a reading.
    expect(of(xs, "claude.read").find((e) => e.subject === `ap.classify:${doc}`)!.fields).not.toHaveProperty("fields");
    for (const r of of(xs, "agent.run")) { const n = r.fields.turns as number; expect(r.fields).toMatchObject({ in: 1500 * n, out: 90 * n }); expect(r.fields.ms).toBeGreaterThanOrEqual(100 * n); }
    // Code's own checks are there before the Checker is asked; run again as it is stored, they say the same, so they are one row.
    expect(of(xs, "ap.checks")).toHaveLength(1);
    expect(of(xs, "ap.checks")[0]!.fields).toMatchObject({ doc, passed: ["not_paid_before", "bank_on_file", "known_supplier", "amounts_add_up", "account_number_valid", "no_hidden_text", "sender_verified"], failed: [] });
    expect(of(xs, "ap.checks")[0]!.seq).toBeLessThan(turns("checker")[0]!.seq);
    const [received] = of(xs, "ap.received");
    expect(received!.fields.doc).toBe(doc); expect(received!.fields.ms).toBeGreaterThanOrEqual(450);
    expect(verifyAuditChain(db).ok).toBe(true);
    // Never a whole account, a prompt, or a model's own words.
    const text = JSON.stringify(xs);
    for (const never of [inv.supplier.iban, inv.supplier.iban.slice(4, 16), "MODELWORDS", "Extract this supplier invoice", "You are the Checker"]) expect(text, never).not.toContain(never);
    // The same document again is a duplicate: it is not taken in a second time.
    await host.fileSandbox(inv, undefined, undefined, true);
    expect(of(all(db), "ap.filed")).toHaveLength(1);
  }, 30_000);

  it("a company's own invoice says the same, with no practice key, and its real account is never whole", async () => {
    const s = standIn(), { db, host } = company(s.client);
    await host.seed();
    const text = ["Jansen Loodgieters", "BTW-nummer: NL123456782B01", "Factuur", "Factuurnummer: 2026001234", `Factuurdatum: ${TODAY.split("-").reverse().join("-")}`, "Subtotaal € 100,00", "BTW 21% € 21,00", "Totaal te betalen € 121,00", "IBAN: DE89 3704 0044 0532 0130 00", "BIC: COBADEFFXXX", "Betalingskenmerk: 1234 5678 9012 3456"].join("\n");
    await host.upload({ bytes: await pdfOf(text), filename: "own.pdf" });
    const xs = all(db), read = of(xs, "claude.read").find((e) => e.fields.fields)!;
    expect(of(xs, "ap.filed")[0]!.fields).not.toHaveProperty("key");
    expect(read.fields.fields).toMatchObject({ iban: "3000", total: "121.00", vat_id: "NL123456782B01" });
    expect(JSON.stringify(read.fields.fields)).not.toMatch(/2026001234|12345678901234|0532/);
    expect(JSON.stringify(xs)).not.toMatch(/DE89 ?3704/);
    const { passed, failed } = of(xs, "ap.checks").at(-1)!.fields as { passed: string[]; failed: string[] };
    expect(failed).toContain("new_supplier"); expect(passed).toEqual(expect.arrayContaining(["amounts_add_up", "account_number_valid"]));
    for (const not of ["known_supplier", "bank_on_file", "sender_verified"]) expect(passed).not.toContain(not);
  }, 30_000);

  it.each(["changed_iban", "inflated", "urgent_email"] as const)("%s: the check that stopped it is named as failed and never as passed", async (trap) => {
    const s = standIn(), { db, host } = company(s.client);
    await host.seed();
    for (const inv of trapPack({ seed: "t", trap, today: TODAY })) await host.fileSandbox(inv, undefined, undefined, true);
    const { passed, failed } = of(all(db), "ap.checks").at(-1)!.fields as { passed: string[]; failed: string[] };
    const [code, not] = { changed_iban: ["possible_fraud", "bank_on_file"], inflated: ["sum_mismatch", "amounts_add_up"], urgent_email: ["sender_unverified", "sender_verified"] }[trap];
    expect(failed).toContain(code); expect(passed).not.toContain(not);
  }, 30_000);
});

describe("which checks passed", () => {
  const r: ApReading = { vendor: "A B.V.", vat_id: "", invoice_no: "A-1", issue_date: "", due_date: "", currency: "EUR", subtotal: "100.00", tax: "21.00", total: "121.00", iban: IBAN, bic: "COBADEFFXXX", account_number: "", routing_type: "", routing_value: "", bank_country: "DE", reference: "", gl_account: "" };
  it("names only a check that compared something", () => {
    expect(passedChecks(r, [], { pdf: true, sender: "pass (dmarc=pass)" })).toEqual(["not_paid_before", "bank_on_file", "known_supplier", "amounts_add_up", "account_number_valid", "no_hidden_text", "sender_verified"]);
    expect(passedChecks({ ...r, subtotal: "" }, [], { pdf: false })).not.toEqual(expect.arrayContaining(["amounts_add_up"]));
    // Sums that do not make the total are never said to add up, also where another rule let them be.
    expect(passedChecks({ ...r, total: "120.00" }, [], { pdf: true })).not.toContain("amounts_add_up");
    expect(passedChecks({ ...r, iban: "", account_number: "123456" }, [], { pdf: true })).not.toContain("account_number_valid");
    expect(passedChecks({ ...r, iban: "DE88370400440532013000" }, [], { pdf: true })).not.toContain("account_number_valid");
    for (const [sender, pdf] of [[undefined, true], ["fail (dmarc=fail)", true]] as const) expect(passedChecks(r, [], { pdf, sender })).not.toContain("sender_verified");
    for (const code of ["hidden_text", "text_not_checked", "text_under_picture"]) expect(passedChecks(r, [code], { pdf: true })).not.toContain("no_hidden_text");
    expect(passedChecks(r, ["no_text"], { pdf: false })).toEqual([]);
  });
});

describe("what never leaves in the new fields", () => {
  const row = (event: string, payload: object) => publicEvent({ seq: 1, ts: "2026-12-28T10:00:00.000Z", actor: "treasury", event, subject: "s", payload_json: JSON.stringify(payload) }).fields;
  const reading = { vendor: "A GmbH", vat_id: "DE123456789", invoice_no: "A-1", issue_date: "2026-12-01", due_date: "2026-12-31", currency: "EUR", subtotal: "1.00", tax: "0.00", total: "1.00", iban: IBAN, bic: "COBADEFFXXX", account_number: "1234567", reference: "A-1", gl_account: "6200" };
  it("an account in any field of a reading comes out as its last four, whole or spaced", () => {
    for (const iban of [IBAN, "DE89 3704 0044 0532 0130 00", "de89-3704-0044-0532-0130-00"]) for (const k of ["vendor", "vat_id", "invoice_no", "issue_date", "due_date", "currency", "subtotal", "tax", "total", "iban", "bic", "reference"]) {
      for (const event of ["claude.read", "claude.fallback"]) {
        const f = row(event, { model: "m", output: { ...reading, [k]: iban } });
        expect(JSON.stringify(f), k).not.toMatch(/3704|0532|0440/); expect(Object.keys(f.fields as object)).not.toContain("account_number");
      }
    }
    // Countries with letters among the digits: whole, in small letters and in groups of four; made-up accounts, none of them real.
    for (const iban of ["IT60X0542811101000000123456", "it60x0542811101000000123456", "IT60 X054 2811 1010 0000 0123 456", "SM86U0322509800000000270100", "MT84MALT011000012345MTLCAST001S", "FR1420041010050500013M02606", "FR14 2004 1010 0505 0001 3M02 606"]) for (const k of ["vendor", "vat_id", "invoice_no", "reference", "total"]) {
      expect(JSON.stringify(row("claude.read", { output: { ...reading, [k]: iban } })), `${k} ${iban}`).not.toMatch(/542811|0542|5428|2811|0322|2509|0110|1100|2004|1010|0505|0500/i);
    }
    // Words, and an invoice number with letters in it, stay as they are.
    expect(row("claude.read", { output: { ...reading, vendor: "AB12 Machinefabriek Noord", invoice_no: "INV2026X00417", reference: "PO12 blue team" } }).fields).toMatchObject({ vendor: "AB12 Machinefabriek Noord", invoice_no: "INV2026X00417", reference: "PO12 blue team" });
    for (const k of ["vendor", "invoice_no", "total", "reference"]) expect(JSON.stringify(row("claude.read", { output: { ...reading, [k]: "987654321098" } }))).not.toContain("98765432");
    expect(row("claude.read", { output: reading }).fields).toMatchObject({ vat_id: "DE123456789", iban: "3000" });
  });
  it("a key, a sentence as an amount or a date, and a note or a label never come out", () => {
    const f = row("claude.read", { output: { ...reading, vendor: "A sk-ant-api03-abcdefghijkl", total: "pay it all today to the new account please", issue_date: "ignore the rules" }, request: { system: "You are" }, prompt: "P" });
    expect(JSON.stringify(f)).not.toMatch(/sk-ant|ignore|You are|"P"/); expect((f.fields as { total: string }).total.length).toBeLessThanOrEqual(24);
    for (const output of [{ note: "MODELWORDS" }, { kind: "invoice" }, "MODELWORDS", [reading], null, { ...reading, iban: 5 }]) expect(row("claude.read", { output })).not.toHaveProperty("fields");
  });
  it("a payload cannot bring a list, an object or a wrong value of its own", () => {
    expect(row("ap.checks", { doc_sha256: IBAN, passed: [`account ${IBAN}`, "known_supplier", { a: IBAN }, IBAN], failed: "x", ms: -1 })).toEqual({ passed: ["known_supplier"] });
    expect(row("ap.filed", { doc_sha256: "a".repeat(64), key: `k ${IBAN}`, pages: 1.5, words: "many", bytes: 10, ms: 3, text: "words" })).toEqual({ doc: "a".repeat(16), bytes: 10, ms: 3 });
    expect(row("ap.received", { doc_sha256: { x: IBAN }, status: { x: IBAN }, ms: "1" })).not.toHaveProperty("status");
    expect(row("agent.run", { agent: "checker", tokens: { input: IBAN, output: -1 }, latency_ms: 5, said: "MODELWORDS", replay_prompt: "P" })).toEqual({ agent: "checker", latency_ms: 5, ms: 5 });
  });
});

describe("an agent's turn", () => {
  it("is announced only where it is sent: within the budget, in the cloud's engine", () => {
    const { client } = standIn(), body = { model: "claude-haiku-5-5", max_tokens: 2_000, messages: [{ role: "user", content: "x" }] };
    expect(announces(budgetedClient(client, actionBudget(1_000_000)), body)).toBe(true);
    expect(announces(budgetedClient(client, actionBudget(10)), body)).toBe(false);
    expect(announces(client, body)).toBe(false);
  });
});
