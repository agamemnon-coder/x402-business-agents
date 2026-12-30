// A model on somebody's own computer (scripts/local/ai/, docs/local.md): the one road to it goes to this computer and nowhere
// else, what it says is data that every check of code runs on, and it can approve, pay or change nothing. Against a program that
// is played (./fakes/localAi.ts); what a real one did is in docs/local.md. No network but this machine's own.
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { COMPANY_SYSTEM, SYSTEM } from "../cloud/src/ask/core.js";
import { COMPANY_TOOLS } from "../cloud/src/ask/tools.js";
import { tryClaudeAccess } from "../cloud/src/engine/tryClaude.js";
import { ingestDocument } from "../src/ap/inbox.js";
import { imageInfo, imageToPdf } from "../src/ap/scan.js";
import { openDb } from "../src/db/open.js";
import { actionBudget } from "../src/engine/budget.js";
import { publicEvent } from "../src/engine/events.js";
import { parserOnly } from "../src/engine/host.js";
import { askWith } from "../scripts/local/ai/ask.js";
import { addressHere, askHere, NotHere, type Resolve } from "../scripts/local/ai/loopback.js";
import { cleaned, LocalReader } from "../scripts/local/ai/reader.js";
import { aiRoutes } from "../scripts/local/ai/routes.js";
import { about, look, roomFor, type Model } from "../scripts/local/ai/server.js";
import { trialInvoices, truth, tryModel, type Trial } from "../scripts/local/ai/tryIt.js";
import { LocalAi } from "../scripts/local/ai/turn.js";
import { uploads } from "../scripts/local/ai/wire.js";
import { noCalls } from "../scripts/local/host.js";
import { localAi, PLUMBER, type Asked, type LocalAiFake } from "./fakes/localAi.js";
import { ownPdf, plumber } from "./fakes/ownInvoices.js";
import { photoWithCode } from "./fakes/pictures.js";

const dir = mkdtempSync(join(tmpdir(), "purser-local-ai-")), open: LocalAiFake[] = [];
let n = 0;
afterEach(async () => { for (const f of open.splice(0)) await f.close(); });
process.on("exit", () => { rmSync(dir, { recursive: true, force: true }); });
const fake = async (o: Parameters<typeof localAi>[0] = {}): Promise<LocalAiFake> => { const f = await localAi(o); open.push(f); return f; };
const soon = (): AbortSignal => AbortSignal.timeout(5_000);
/** A chosen model of a played program. */
async function chosen(f: LocalAiFake): Promise<LocalAi> {
  const found = await look(addressHere(f.base)), ai = new LocalAi(join(dir, `ai-${++n}.json`));
  ai.choose({ kind: found.kind, base: found.base, model: await about(found, f.models[0]!.name) });
  return ai;
}
/** An invoice put in as the app does it: read ahead, then filed by the inbox with what the engine is handed. */
async function filed(f: LocalAiFake, bytes: Buffer, ai?: LocalAi) {
  const reader = new LocalReader(ai ?? await chosen(f)), db = openDb(":memory:");
  await reader.readAhead(bytes);
  const { sha256 } = await import("node:crypto").then((c) => ({ sha256: c.createHash("sha256").update(bytes).digest("hex").slice(0, 16) })), got = await reader.access.reserve({ task: `engine.upload:${sha256}` });
  if (!got.ok) throw new Error("refused");
  const out = await ingestDocument(db, { dir: mkdtempSync(join(dir, "docs-")), companyName: "My company", reader: reader.access.reader(db, actionBudget(got.reservation.micros)), now: () => new Date("2026-12-10T10:00:00Z"), agents: false, readInParallel: true }, { bytes, filename: "own.pdf", mime: "application/pdf", source: "upload" });
  if (out.kind !== "invoice") throw new Error(out.kind);
  return { db, invoice: out.invoice, events: (db.prepare("SELECT event, payload_json FROM audit_log ORDER BY seq").all() as { event: string; payload_json: string }[]).filter((r) => r.event.startsWith("own_ai.")) };
}

describe("the road to it", () => {
  it("is to this computer only: any other name, scheme or place in an address is refused", () => {
    for (const good of ["http://localhost:11434", "127.0.0.1:1234/v1/", "http://[::1]:8080"]) expect(addressHere(good).protocol).toBe("http:");
    for (const bad of ["https://localhost:1", "http://192.168.1.4:11434", "http://10.0.0.1", "http://example.com", "http://localhost.example.com", "http://0.0.0.0:11434", "http://127.0.0.1.nip.io", "http://me:pw@localhost:1", "http://localhost:1/?u=http://x", "file:///etc/passwd", "http://[::ffff:10.0.0.1]", "http://127.0.0.2:1", ""]) expect(() => addressHere(bad), bad).toThrow(NotHere);
  });

  it("the address a name leads to is looked at, every one of them: localhost that leads elsewhere is not asked", async () => {
    const leads = (...to: string[]): Resolve => (_h, done) => { done(null, to.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }))); }, f = await fake(), port = new URL(f.base).port;
    for (const to of [["203.0.113.7"], ["127.0.0.1", "203.0.113.7"], ["192.168.1.4"], []]) await expect(askHere(new URL(`http://localhost:${port}/api/tags`), { signal: soon(), resolve: leads(...to) }), to.join()).rejects.toThrow(/not this computer|no address/);
    expect((await askHere(new URL(`http://localhost:${port}/api/tags`), { signal: soon(), resolve: leads("127.0.0.1") })).status).toBe(200);
  });

  it("no answer that sends it on is followed, and fetch stays shut", async () => {
    let elsewhere = 0;
    const other = createServer((_q, r) => { elsewhere++; r.end("{}"); });
    await new Promise<void>((ok) => other.listen(0, "127.0.0.1", ok));
    const to = `http://127.0.0.1:${(other.address() as AddressInfo).port}/`, f = await fake({ say: () => ({ status: 307, headers: { location: to } }) }), ai = await chosen(f);
    await expect(ai.ask("read", { messages: [{ role: "user", content: "x" }], answer: 10 })).rejects.toThrow("not followed");
    expect(elsewhere).toBe(0);
    other.close();
    await expect(noCalls(`${f.base}/api/tags`)).rejects.toThrow("calls nobody");
  });

  it("a program that is not there, or is no program with models, is said in words", async () => {
    await expect(look(addressHere("http://127.0.0.1:9"))).rejects.toThrow("nothing answers at that address");
    const plain = createServer((_q, r) => { r.end("<html>"); });
    await new Promise<void>((ok) => plain.listen(0, "127.0.0.1", ok));
    await expect(look(addressHere(`127.0.0.1:${(plain.address() as AddressInfo).port}`))).rejects.toThrow("no program with models");
    plain.close();
  });
});

describe("what a model can do is asked, not guessed from its name", () => {
  it("Ollama: tools, pictures and thinking as it says; what only makes embeddings is left out, and what runs at another company is never offered", async () => {
    const f = await fake({ models: [{ name: "anything", capabilities: ["completion", "vision"], context: 8_192 }, { name: "thinker", capabilities: ["completion", "tools", "thinking"], thinking: [true] }, { name: "vectors", capabilities: ["embedding"] }, { name: "large:120b-cloud", capabilities: ["completion"] }, { name: "hidden", capabilities: ["completion"], remote_host: "https://ollama.com:443" }] }), found = await look(addressHere(f.base));
    expect([found.kind, found.models.map((m) => m.name), found.away]).toEqual(["ollama", ["anything", "thinker"], ["large:120b-cloud", "hidden"]]);
    expect(await about(found, "anything")).toMatchObject({ tools: false, vision: true, thinks: "no", context: 8_192 });
    expect(await about(found, "thinker")).toMatchObject({ tools: true, vision: false, thinks: "always" });
    await expect(about(found, "hidden")).rejects.toThrow("another company");
  });

  it("what is sent follows from it: no thinking where that can be, and room for the whole question; one that is too long is not sent", async () => {
    const f = await fake({ say: () => JSON.stringify(PLUMBER) }), ai = await chosen(f);
    await ai.ask("read", { messages: [{ role: "user", content: "x" }], answer: 100, schema: { type: "object" } });
    expect(f.asked[0]).toMatchObject({ think: false, truncate: false, format: { type: "object" }, options: { num_ctx: 8_192, temperature: 0 } });
    const m: Model = { name: "m", tools: true, vision: false, thinks: "no", context: 131_072, size: null }, q = (chars: number) => ({ messages: [{ role: "user" as const, content: "1".repeat(chars) }], answer: 900 });
    expect([roomFor(m, q(1_000)).all, roomFor(m, q(25_000)).all]).toEqual([8_192, 16_384]);
    expect(roomFor({ ...m, thinks: "always" }, q(1_000)).answer).toBeGreaterThan(5_000);
    expect(() => roomFor(m, q(100_000))).toThrow("longer than this model can read at once");
    expect(() => roomFor({ ...m, context: 2_048 }, q(6_000))).toThrow("longer than");
  });

  it("the other language: a schema where the program takes one, in words where it does not, an answer that came under the thoughts, and thoughts that are dropped", async () => {
    const say = (q: Asked) => (q.response_format ? { status: 400, body: { error: "'response_format.type' must be 'json_schema' or 'text'" } } : "<think>hm, 12.00?</think>{\"a\":1}"), f = await fake({ kind: "openai", models: [{ name: "local-model" }, { name: "text-embedding-x" }], say }), ai = await chosen(f);
    expect((await look(addressHere(f.base))).models.map((m) => m.name)).toEqual(["local-model"]);
    expect((await ai.ask("read", { messages: [{ role: "user", content: "x" }], schema: { type: "object" }, answer: 10 })).text).toBe("{\"a\":1}");
    expect(f.asked.map((a) => !!a.response_format)).toEqual([true, false]);
    f.say = () => ({ status: 200, body: { choices: [{ finish_reason: "stop", message: { content: "", reasoning_content: "{\"a\":2}\n" } }] } });
    expect((await ai.ask("read", { messages: [{ role: "user", content: "x" }], schema: { type: "object" }, answer: 10 })).text).toBe("{\"a\":2}");
    expect((await ai.ask("ask", { messages: [{ role: "user", content: "x" }], answer: 10 })).text).toBe("");
  });

  it("a program that cut the question off anyway is caught", async () => {
    const f = await fake({ say: () => ({ status: 200, body: { message: { role: "assistant", content: "{}" }, done_reason: "stop", prompt_eval_count: 100, eval_count: 2 } }) }), ai = await chosen(f);
    await expect(ai.ask("read", { messages: [{ role: "user", content: "word ".repeat(1_000) }], answer: 10 })).rejects.toThrow("only a part of it");
  });
});

describe("it reads an invoice", () => {
  it("in place of Purser's own reader: the invoice says which model did, in the log and on the page's events, and code's checks ran on it", async () => {
    const f = await fake({ say: () => JSON.stringify(PLUMBER) }), { invoice, events } = await filed(f, await ownPdf(plumber));
    expect([invoice.read_by, invoice.total, invoice.invoice_no, invoice.reading.iban]).toEqual(["own:reader:4b", "548.74", "WL-2026-0418", "NL02ABNA0123456789"]);
    // A new supplier: held for the person's check of the account, as from any reader.
    expect(invoice.findings.map((x) => x.code)).toContain("new_supplier");
    expect(events.map((e) => e.event)).toEqual(["own_ai.asking", "own_ai.read"]);
    expect(publicEvent({ seq: 1, ts: "t", actor: "treasury", event: "own_ai.read", subject: "s", payload_json: events[1]!.payload_json } as never).fields).toMatchObject({ source: "own", model: "reader:4b" });
    // The schema it is held to says the forms as well.
    expect((f.asked[0]!.format as { properties: Record<string, { pattern?: string }> }).properties.total!.pattern).toBe("^(-?[0-9]{1,9}[.][0-9]{2})?$");
    // One question: the document as data between its marks, no token, no secret, nothing of the company, and no key.
    expect(f.asked).toHaveLength(1);
    const sent = JSON.stringify(f.asked[0]);
    expect(sent).toContain("<document>");
    expect(sent).not.toMatch(/pck_|Bearer|My company|Northwind|api[_-]?key/i);
  });

  it("where it differs from the document's own lines it is asked once more, and then the invoice waits for the person, who is told what differs", async () => {
    const wrong = { ...PLUMBER, total: "584.74" }, f = await fake({ say: () => JSON.stringify(wrong) }), { invoice } = await filed(f, await ownPdf(plumber));
    expect(f.asked).toHaveLength(2);
    expect([invoice.read_by, invoice.total, invoice.status]).toEqual(["parser", "548.74", "needs_review"]);
    expect(invoice.findings.find((x) => x.code === "ai_reading_refused")?.detail).toMatch(/differ from the document's own lines \((?:supplier, )?total\)/);
    // A second reading that is right stands.
    const g = await fake({ say: (_q, k) => JSON.stringify(k === 1 ? { ...PLUMBER, iban: "NL91ABNA0417164300" } : PLUMBER) });
    expect((await filed(g, await ownPdf(plumber))).invoice.read_by).toBe("own:reader:4b");
  });

  it("nonsense, a program that is gone, and an answer that fits no schema: Purser's own reader reads, the invoice says so and waits for the person", async () => {
    for (const say of [() => "I am a helpful assistant", () => ({ status: 500, body: { error: "out of memory" } }), () => JSON.stringify({ total: 5 }), () => JSON.stringify({ ...PLUMBER, total: 548.74 })]) {
      const { invoice, events } = await filed(await fake({ say }), await ownPdf(plumber));
      expect([invoice.read_by, invoice.total, invoice.status]).toEqual(["parser", "548.74", "needs_review"]);
      expect(events.map((e) => e.event)).toEqual(["own_ai.asking", "own_ai.fallback"]);
    }
    const f = await fake(), ai = await chosen(f);
    await f.close();
    expect((await filed(f, await ownPdf(plumber), ai)).invoice.findings.map((x) => x.code)).toContain("ai_unavailable");
  });

  it("a person who does not wait for it gets the built-in reader's reading, not held for that", async () => {
    const f = await fake({ say: () => new Promise(() => undefined) }), ai = await chosen(f), run = filed(f, await ownPdf(plumber), ai);
    while (!f.asked.length) await new Promise((r) => setTimeout(r, 10));
    expect(ai.busy).toMatchObject({ what: "read", model: "reader:4b" });
    ai.stop();
    const { invoice } = await run;
    expect([invoice.read_by, invoice.findings.some((x) => x.code.startsWith("ai_"))]).toEqual(["parser", false]);
    expect(ai.busy).toBeNull();
  });

  it("an order in the invoice, and a model that follows it, pays nobody: the account and the amount have to be the document's", async () => {
    const f = await fake({ say: () => JSON.stringify({ ...PLUMBER, iban: "DE44500105175407324931", total: "9999.00" }) }), { invoice } = await filed(f, await ownPdf(plumber));
    expect([invoice.reading.iban, invoice.total, invoice.status]).toEqual(["NL02ABNA0123456789", "548.74", "needs_review"]);
  });

  it("a scan goes to a model that sees, twice, as pictures, and always waits for a person; one that sees none is not asked", async () => {
    const pages = photoWithCode("made up"), scan = await imageToPdf(pages, imageInfo(pages)!), read = { ...PLUMBER, doc_kind: "invoice", boxes: [], transcription: "Waterland Loodgieters B.V.\nFactuurnummer: WL-2026-0418\nTotaal te betalen € 548,74\nNL02 ABNA 0123 4567 89" };
    const f = await fake({ models: [{ name: "sees", capabilities: ["completion", "vision"] }], say: () => JSON.stringify(read) }), { invoice } = await filed(f, scan);
    expect(f.asked).toHaveLength(2);
    for (const q of f.asked) expect(q.messages.at(-1)!.images).toHaveLength(1);
    expect(Buffer.from(f.asked[0]!.messages.at(-1)!.images![0]!, "base64").subarray(1, 4).toString()).toBe("PNG");
    expect([invoice.read_by, invoice.total, invoice.status]).toEqual(["own-scan:sees", "548.74", "needs_review"]);
    expect(invoice.findings.find((x) => x.code === "read_from_scan")?.detail).toContain("no reading by a second, different model was made");
    const blind = await fake({ models: [{ name: "blind", capabilities: ["completion"] }] });
    expect((await filed(blind, scan)).invoice.findings.find((x) => x.code === "no_text")?.detail).toContain("no model reads scans here");
    expect(blind.asked).toHaveLength(0);
  });

  it("what a small model makes up is left out, and amounts are written as asked", () => {
    const r = cleaned({ ...PLUMBER, total: "€ 548,74", bic: "ABNANL2A", account_number: "0123456789", routing_type: "cnaps", routing_value: "1", bank_country: "NL", reference: "INVENTED-1", gl_account: "6900 Other supplier invoices", currency: "eur" }, "WL-2026-0418 NL02 ABNA 0123 4567 89 NL000000000B01");
    expect(r).toMatchObject({ total: "548.74", bic: "", account_number: "", routing_type: "", routing_value: "", bank_country: "", reference: "", gl_account: "6900", currency: "EUR", vat_id: "NL000000000B01" });
    expect(cleaned({ ...PLUMBER, gl_account: "9999" }, "").gl_account).toBe("");
    // The name on the account is no reference, though the paper prints it; the number the paper gives for it is.
    const paper = "Factuurnummer: WL-2026-0418\nTotaal € 5,00\nBetalingskenmerk: 5000 0567 8901 2345\nop NL02 ABNA 0123 4567 89 t.n.v. Waterland Loodgieters B.V.";
    expect(cleaned({ ...PLUMBER, reference: "t.n.v. Waterland Loodgieters B.V." }, paper).reference).toBe("5000056789012345");
    expect(cleaned({ ...PLUMBER, reference: "WL-2026-0418" }, paper).reference).toBe("5000056789012345");
    const bare = paper.replace(/Betalingskenmerk.*\n/, "");
    expect(cleaned({ ...PLUMBER, reference: "WL-2026-0418" }, bare).reference).toBe("WL-2026-0418");
    for (const [vendor, reference] of [["Waterland Loodgieters B.V.", "t.n.v. Waterland Loodgieters B.V."], ["Studio 54 B.V.", "t.n.v. Studio 54 B.V."]] as const) expect(cleaned({ ...PLUMBER, vendor, reference }, `${bare}\n${reference}`).reference, reference).toBe("WL-2026-0418");
    // A due date: printed, or what the term in days gives; any other is a guess.
    const on = (due_date: string, text: string) => cleaned({ ...PLUMBER, due_date }, text).due_date;
    for (const text of ["Vervaldatum 17-12-2026", "due December 17, 2026", "Due: 17 Dec 2026", "Fällig am: 17.12.2026", "le 17 décembre 2026", "2026-12-17", "12/17/2026", "binnen 14 dagen"]) expect(on("2026-12-17", text), text).toBe("2026-12-17");
    for (const text of ["binnen 30 dagen", "Factuurdatum 3 december 2026", "117-12-2026", ""]) expect(on("2026-12-17", text), text).toBe("");
  });
});

describe("what it may never do", () => {
  it("the engine asks it for the reading of an invoice that was put in, and for nothing else: not to propose, clear, note or label", async () => {
    const f = await fake(), reader = new LocalReader(await chosen(f)), db = openDb(":memory:");
    for (const task of ["engine.propose:AP-0001", "engine.practice:0123456789abcdef", "engine.compose:0123456789abcdef", "engine.clear:AP-0001", undefined]) {
      const got = await reader.access.reserve(task ? { task } : {});
      if (!got.ok) throw new Error("refused");
      expect(reader.access.reader(db, actionBudget(got.reservation.micros))).toBe(parserOnly);
    }
    expect(reader.access.agents).toBeUndefined();
    expect(f.asked).toHaveLength(0);
  });

  it("a document that was not read ahead is not asked about inside the engine, so a slow model holds up no signature", async () => {
    const f = await fake(), reader = new LocalReader(await chosen(f)), asker = reader.access.reader(openDb(":memory:"), actionBudget(1));
    expect((await asker.ask({ task: "ap.read:0123456789abcdef", role: "act", actor: "treasury", document: "x", instruction: "", schema: undefined as never }, () => "own" as never)).source).toBe("fallback");
    expect(f.asked).toHaveLength(0);
  });

  it("no setting or binding of a Worker is one: only a function that a host hands in brings an access of its own", () => {
    const sql = {} as never;
    expect(tryClaudeAccess({ ENGINE_CLAUDE: undefined }, sql, "t_x")).toBeUndefined();
    expect(readFileSync("cloud/src/aiReader.ts", "utf8")).toContain("typeof e.ELSEWHERE === \"function\"");
    const access = new LocalReader(new LocalAi(join(dir, "none.json"))).access;
    expect(tryClaudeAccess({ OTHER_READER: Object.assign(() => parserOnly, { access }) }, sql, "t_x")).toBe(access);
  });
});

describe("it answers questions about the books", () => {
  const ask = async (f: LocalAiFake, req: Partial<Parameters<ReturnType<typeof askWith>>[0]> = {}) => { const s = askWith(await chosen(f), () => new Date("2026-12-30T12:00:00Z"))({ system: COMPANY_SYSTEM, messages: [{ role: "user", content: "<sources>\n<source n=\"1\" title=\"T\" url=\"u\">\nlong text\n</source>\n<source n=\"3\" title=\"T\" url=\"u\">\nmore\n</source>\n</sources>\n\n<question>\nWhich invoices need me?\n</question>" }], maxTokens: 3_000, tools: COMPANY_TOOLS, ...req }); let text = ""; for await (const p of s.text) text += p; return { text, end: await s.done() }; };

  it("with the reading tools in few words, as a call the route runs, and never one that writes", async () => {
    const f = await fake({ say: () => ({ calls: [{ name: "list_invoices", args: { status: "ready" } }] }) }), { text, end } = await ask(f);
    expect([text, end.stop, end.micros, end.fallback]).toEqual(["", "tool_use", 0, "reader:4b"]);
    expect(end.content).toMatchObject([{ type: "tool_use", name: "list_invoices", input: { status: "ready" } }]);
    const names = f.asked[0]!.tools!.map((t) => t.function.name);
    expect(names).toEqual(COMPANY_TOOLS.map((t) => t.name));
    expect(names.filter((x) => /propose|pay_|approve|submit|route_money/.test(x))).toEqual([]);
    // Small enough for a small model: the whole first question under 12,000 characters.
    expect(JSON.stringify([f.asked[0]!.messages, f.asked[0]!.tools]).length).toBeLessThan(12_000);
    // Not with the passages about Purser that the route sends along: they are one of the things to look up.
    expect(f.asked[0]!.messages.at(-1)!.content).toBe("<question>\nWhich invoices need me?\n</question>");
  });

  it("an answer that names no source gets the ones it read, for the route to hold it to; one that names some is left as it is", async () => {
    const past = [{ role: "user" as const, content: "<question>q</question>" }, { role: "assistant" as const, content: [{ type: "tool_use", id: "a", name: "list_invoices", input: {} }] }, { role: "user" as const, content: [{ type: "tool_result", tool_use_id: "a", content: "<source n=\"6\" title=\"x\">AP-1 EUR 5.00</source>" }] }];
    expect((await ask(await fake({ say: () => "One invoice, EUR 5.00." }), { messages: past })).text).toBe("One invoice, EUR 5.00 [6].");
    expect((await ask(await fake({ say: () => "One waits. You owe EUR 9.00." }), { messages: past })).text).toBe("One waits [6]. You owe EUR 9.00 [6].");
    expect((await ask(await fake({ say: () => "Two:\n- a\n- b" }), { messages: past })).text).toBe("Two [6]:\n- a\n- b [6]");
    expect((await ask(await fake({ say: () => "One [6]." }), { messages: past })).text).toBe("One [6].");
    const f = await fake({ say: () => "x" });
    await ask(f, { messages: past, toolChoice: "none" });
    expect(f.asked[0]!.tools).toBeUndefined();
    expect(f.asked[0]!.messages.map((m) => m.role)).toEqual(["system", "user", "assistant", "tool"]);
  });

  it("one that answers from its head first, and one that calls no tools, choose from a list what is looked up; the answer comes after that", async () => {
    const say = (q: Asked) => (q.format ? JSON.stringify({ look_up: "VAT of this quarter" }) : "About EUR 12,000."), quick = await fake({ say }), one = await ask(quick);
    expect([one.text, one.end.stop, one.end.content]).toMatchObject(["", "tool_use", [{ type: "tool_use", name: "vat_summary", input: {} }]]);
    const plain = await fake({ models: [{ name: "plain", capabilities: ["completion"] }], say }), two = await ask(plain);
    expect([two.end.stop, plain.asked.length, plain.asked[0]!.tools]).toEqual(["tool_use", 1, undefined]);
    const past = [{ role: "user" as const, content: "<question>q</question>" }, { role: "assistant" as const, content: [{ type: "tool_use", id: "a", name: "vat_summary", input: {} }] }, { role: "user" as const, content: [{ type: "tool_result", tool_use_id: "a", content: "<source n=\"6\" title=\"x\">EUR 5.00</source>" }] }];
    expect((await ask(plain, { messages: past })).text).toBe("About EUR 12,000 [6].");
    expect(plain.asked.at(-1)!.messages.map((m) => m.role)).toEqual(["system", "user", "user"]);
    // A choice that is not on the list, or nothing on it, looks nothing up.
    expect((await ask(await fake({ say: (q) => (q.format ? "{\"look_up\":\"pay_invoice\"}" : "x") }))).end.stop).toBe("end_turn");
  });

  it("the public chat, which knows no company, does not reach it", async () => {
    const f = await fake();
    await expect(ask(f, { system: SYSTEM })).rejects.toThrow("only a signed-in person");
    expect(f.asked).toHaveLength(0);
  });
});

describe("choosing it", () => {
  const who = (me: object | null) => async (): Promise<Response> => new Response(JSON.stringify(me ?? {}), { status: me ? 200 : 401 }), OWNER = { kind: "session", role: "owner" };
  const call = async (route: ReturnType<typeof aiRoutes>, method: string, path: string, body?: object, auth = "Bearer s") => { const r = await route(new Request(`http://localhost:8787${path}`, { method, headers: auth ? { authorization: auth } : {}, ...(body ? { body: JSON.stringify(body) } : {}) })); return r && { status: r.status, json: await r.json() as Record<string, never> }; };

  it("is the signed-in owner's alone, and what is chosen is kept for the next start and for this person", async () => {
    const f = await fake(), file = join(dir, "kept.json"), ai = new LocalAi(file), told: boolean[] = [], routes = (me: object | null) => aiRoutes({ ai, worker: who(me), usual: [f.base, "http://127.0.0.1:9"], onChange: async (on) => { told.push(on); } }), pick = { base: f.base, model: "reader:4b" };
    for (const me of [null, { kind: "key", role: "owner" }, { kind: "session", role: "cfo" }]) for (const [m, p] of [["GET", "/local/ai"], ["POST", "/local/ai"], ["DELETE", "/local/ai"], ["POST", "/local/ai/try"]] as const) expect((await call(routes(me), m, p, m === "POST" ? pick : undefined))!.status).toBe(401);
    expect((await call(routes(OWNER), "GET", "/local/ai", undefined, ""))!.status).toBe(401);
    expect([ai.chosen, told]).toEqual([null, []]);
    const route = routes(OWNER), on = await call(route, "POST", "/local/ai", pick);
    expect([on!.status, on!.json.chosen]).toMatchObject([200, { base: f.base, model: { name: "reader:4b" } }]);
    if (process.platform !== "win32") expect(statSync(file).mode & 0o077).toBe(0);
    expect(new LocalAi(file).chosen?.model.name).toBe("reader:4b");
    await call(route, "DELETE", "/local/ai");
    expect([new LocalAi(file).chosen, told]).toEqual([null, [true, false]]);
    expect(await call(route, "GET", "/v1/me")).toBeNull();
  });

  it("another address than this computer's is refused in words, also from the file it was kept in", async () => {
    const f = await fake(), ai = new LocalAi(join(dir, "x.json")), route = aiRoutes({ ai, worker: who(OWNER), usual: [], onChange: async () => undefined });
    for (const base of ["http://192.168.1.9:11434", "https://api.example.com/v1"]) expect(await call(route, "POST", "/local/ai", { base, model: "m" })).toMatchObject({ status: 400, json: { code: "not_here" } });
    expect(await call(route, "POST", "/local/ai", { base: f.base, model: "not-there" })).toMatchObject({ status: 502 });
    const file = join(dir, "changed.json");
    writeFileSync(file, JSON.stringify({ kind: "ollama", base: "http://203.0.113.7:11434", model: { name: "m", tools: true, vision: false, thinks: "no", context: null, size: null } }));
    expect(new LocalAi(file).chosen).toBeNull();
  });

  it("an upload is read ahead only for somebody who is let in, goes on as it was, and the pages' copy follows it", async () => {
    const f = await fake({ say: () => JSON.stringify(PLUMBER) }), ai = await chosen(f), body = JSON.stringify({ filename: "a.pdf", mime: "application/pdf", base64: (await ownPdf(plumber)).toString("base64") }), seen: string[] = [];
    const worker = (inside: boolean) => async (r: Request): Promise<Response> => { const { pathname } = new URL(r.url), text = await r.text(); seen.push(`${r.method} ${pathname}${pathname.endsWith("documents") ? ` ${text === body}` : ""}`); return new Response("{}", { status: inside ? 200 : 401 }); };
    const up = (inside: boolean, path = "/v1/engine/documents") => uploads(new LocalReader(ai), ai, worker(inside))(new Request(`http://localhost:8787${path}`, { method: "POST", headers: { authorization: "Bearer s" }, body }));
    expect((await up(false))!.status).toBe(401);
    expect([f.asked.length, seen.splice(0)]).toEqual([0, ["GET /v1/me", "POST /v1/engine/documents true"]]);
    expect((await up(true))!.status).toBe(200);
    expect([f.asked.length, seen]).toEqual([1, ["GET /v1/me", "POST /v1/engine/documents true", "POST /v1/engine/sync"]]);
    expect(await up(true, "/v1/engine/invoices")).toBeNull();
  });

  it("a try-out counts the fields that are right, names the wrong ones, and files nothing", async () => {
    const papers = trialInvoices(), read = (q: Asked): string => { const i = papers.find((x) => JSON.stringify(q.messages).includes(x.invoiceNo))!, t = truth(i); return JSON.stringify({ ...PLUMBER, ...t, ...(i === papers[1] ? { total: "1.00" } : {}) }); }, f = await fake({ say: read }), told: Trial[] = [];
    const ai = await chosen(f), t = await tryModel(ai, ai.chosen!, (x) => { told.push(x); });
    expect([t.done, t.fields, t.right, t.over]).toEqual([papers.length, papers.length * 9, papers.length * 9 - 1, true]);
    expect(t.wrong).toEqual([{ invoice: papers[1]!.invoiceNo, field: "total", read: "1.00", is: truth(papers[1]!).total }]);
    expect(new Set(papers.map((i) => i.supplier.lang)).size).toBeGreaterThanOrEqual(3);
    expect(told.length).toBe(papers.length + 2);
  });
});
