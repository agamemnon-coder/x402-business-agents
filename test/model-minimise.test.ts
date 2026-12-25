// Data minimisation before every model call (X-591-019): no personal data and no account number beyond the task's need
// reaches a model. The rule (src/lib/modelMinimise.ts) is tested on its own, then on the request each call site
// actually sends (a stand-in fetch or client catches the body), and the code is read for every call to the Messages
// API: one that is not listed in MODEL_CALL_SITES, or listed as minimised without using the rule, fails here.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { buildRequest } from "../appliance/shell/src/assistant.js";
import { buildAsk } from "../appliance/workstation/src/claude.js";
import { askBody, type AskModel } from "../cloud/src/ask/model.js";
import { askWithFallback, workersAiAskModel, type WorkersAi } from "../cloud/src/ask/fallback.js";
import { runAgent, type AgentTool } from "../src/agents/loop.js";
import { classifyDocument } from "../src/ap/classify.js";
import { readDocument } from "../src/ap/read.js";
import { ClaudeReader } from "../src/claude/reader.js";
import { openDb } from "../src/db/open.js";
import { MODEL_CALL_SITES, WORKERS_AI_CALL_SITES, minimiseForModel, minimiseModelBody } from "../src/lib/modelMinimise.js";
import { actionBudget, claudeSpeak } from "../src/negotiate/claude.js";
import { claudeAgentAsk, claudeReadInvoice } from "../src/try/claude.js";
import { claudeTalk } from "../worker/src/talkRound.js";
import { scriptedCoder } from "./fakes/coderClient.js";

// Test data only: the IBAN is the standard documentation example, the card the test number networks publish.
const IBAN = "DE89 3704 0044 0532 0130 00";
const CARD = "4111 1111 1111 1111";
const PERSONAL = `Pay ${IBAN} (or de89370400440532013000) for INV-2026-118, EUR 1,850.00 due 2026-11-11. Card ${CARD}. `
  + "Call Anna on +31 6 1234 5678 or mail anna.bakker@bergtex.example. key sk-ant-api03-abcdefghijklmnop, password: hunter2hunter2";
const HELD = [IBAN, "de89370400440532013000", "DE89370400440532013000", CARD, "4111111111111111", "+31 6 1234 5678", "anna.bakker", "sk-ant-api03", "hunter2hunter2"];
const held = (body: string) => HELD.filter((x) => body.includes(x));

describe("the rule", () => {
  it("takes out accounts (to the last four), cards, addresses (the domain stays), phones and credentials", () => {
    const out = minimiseForModel(PERSONAL);
    expect(held(out)).toEqual([]);
    expect(out).toContain("…3000");
    expect(out).toContain("[card]");
    expect(out).toContain("[address]@bergtex.example");
    expect(out).toContain("[phone]");
    // What the task needs stays: the invoice number, the amount, the date.
    for (const keep of ["INV-2026-118", "EUR 1,850.00", "2026-11-11"]) expect(out).toContain(keep);
  });

  it("leaves what is not personal: amounts, ids, hashes, a payout's request id, a long number that is no card", () => {
    const plain = "P-0001 AP-0042 1234567890123 a3f1c9e2b7d04c55a3f1c9e2b7d04c55a3f1c9e2b7d04c55a3f1c9e2b7d04c55 4f9a2c1e-8b3d-4e6f-9a1b-2c3d4e5f6a7b EUR 12,345,678.90 2026-12-10";
    expect(minimiseForModel(plain)).toBe(plain);
  });

  it("keeps the account only for a task whose need it is, and nothing else with it", () => {
    const out = minimiseForModel(PERSONAL, { accounts: "keep" });
    expect(out).toContain(IBAN);
    expect(held(out)).toEqual([IBAN, "de89370400440532013000"]);
  });

  it("an invoice being read keeps what reading needs: its account, references and VAT ids; a person's own numbers go", () => {
    const read = (t: string) => minimiseForModel(t, { accounts: "keep" });
    // 4000 0000 0000 0002 passes a card's check: on a line that calls it a reference or an account it is one.
    for (const t of ["Betalingskenmerk: 4000 0000 0000 0002", "Account number 4000000000000002, sort code 20-00-00", "Referenz 4000 0000 0000 0002", "Betalingskenmerk\n4000 0000 0000 0002", "IBAN of rekening:\r\n\r\n  4000 0000 0000 0002", "EAN 8712345678906", "BTW NL123456782B01", "USt-IdNr. DE123456789", "Steuernummer 12/345/67890", "KvK 12345678", "Geboren Advocaten B.V. factuur 2026-118"]) expect(read(t), t).toBe(t);
    expect(read("Visa 4000 0000 0000 0002, exp 12/28")).toBe("Visa [card], exp 12/28");
    for (const [t, want] of [["BSN: 123456782", "BSN: [personal number]"], ["burgerservicenummer 1234.56.782 van de klant", "burgerservicenummer [personal number] van de klant"], ["Geboortedatum: 01-02-1980", "Geboortedatum: [personal number]"], ["Steuer-ID 12 345 678 901", "Steuer-ID [personal number]"], ["Paspoortnummer NW1234567", "Paspoortnummer [personal number]"], ["Passport no. X1234567", "Passport no. [personal number]"], ["passport number: 123456789", "passport number: [personal number]"]] as const) {
      expect(read(t), t).toBe(want);
      expect(minimiseForModel(t), t).toBe(want);
    }
  });

  it("takes out a Dutch number without a + where a task asks for it, and there only", () => {
    const dutch = (t: string) => minimiseForModel(t, { phones: "dutch" });
    for (const n of ["06 1234 5678", "06-12345678", "0612345678", "06 12 34 56 78", "06.12345678", "0118-123456", "0118 123 456", "(020) 123 45 67", "010-123 45 67", "0031 6 12345678", "0031 (0)6 1234 5678"]) {
      expect(dutch(`Bel ons: ${n}.`), n).toBe("Bel ons: [phone].");
      expect(dutch(`Kantoor ${n}, Tilburg`), n).toBe("Kantoor [phone], Tilburg");
      expect(minimiseForModel(`Kantoor ${n}, Tilburg`), n).toContain(n);
    }
    expect(dutch("Telefoonnummer: 0118123456")).toBe("Telefoonnummer: [phone]");
    // An amount, an invoice number, a date with its hour, a trade register number and an account are no phone number.
    for (const t of ["EUR 0.612.345.678,90", "Totaal 1 012 345 678", "0123456789,50", "Factuurnummer: 0612345678", "Factuur 0118123456", "INV-0612345678", "2026-0118-123456", "Op 06-12-2026 10:30", "KvK 01234567", "order 0001234567"]) expect(dutch(t), t).toBe(t);
    for (const t of [`Rekening ${IBAN}`, "Rekening NL00 ABNA 0417 1640 00"]) expect(dutch(t)).toMatch(/^Rekening …\d{4}$/);
    expect(minimiseForModel("NL00 ABNA 0417 1640 00", { phones: "dutch", accounts: "keep" })).toBe("NL00 ABNA 0417 1640 00");
  });

  it("minimises a request's system and messages, and leaves the model, tools, schemas and a file's bytes as they are", () => {
    const body = { model: "m", tools: [{ name: "t", description: "d", input_schema: {} }], system: [{ type: "text", text: PERSONAL, cache_control: { type: "ephemeral" } }],
      messages: [{ role: "user", content: [{ type: "text", text: PERSONAL }, { type: "document", source: { type: "base64", media_type: "application/pdf", data: "JVBERi0x" } }] },
        { role: "assistant", content: [{ type: "tool_use", id: "tu_1", name: "lookup", input: { note: PERSONAL } }] }, { role: "user", content: [{ type: "tool_result", tool_use_id: "tu_1", content: PERSONAL }] }] };
    const out = minimiseModelBody(body);
    expect(held(JSON.stringify(out))).toEqual([]);
    expect({ model: out.model, tools: out.tools }).toEqual({ model: body.model, tools: body.tools });
    expect(JSON.stringify(out)).toContain('"data":"JVBERi0x"');
    expect(JSON.stringify(out)).toContain('"tool_use_id":"tu_1"');
  });
});

describe("every call site sends the minimised prompt", () => {
  const catcher = (answer: unknown) => {
    const bodies: string[] = [];
    const f = (async (_u: string, init?: RequestInit) => { bodies.push(String(init?.body ?? "")); return new Response(JSON.stringify(answer), { status: 200 }); }) as unknown as typeof fetch;
    return { f, bodies };
  };

  it("Ask Purser (cloud/src/ask/model.ts askBody)", () => {
    const body = JSON.stringify(askBody({ system: `Docs. ${PERSONAL}`, messages: [{ role: "user", content: PERSONAL }], maxTokens: 10 }, false));
    expect(held(body)).toEqual([]);
  });

  it("the Worker's agents and /try's classifier (src/try/claude.ts), and its invoice reader keeps the account alone", async () => {
    const { f, bodies } = catcher({ content: [{ type: "text", text: "Done." }], stop_reason: "end_turn", model: "claude-haiku-5-5", usage: { input_tokens: 1, output_tokens: 1 } });
    await claudeAgentAsk("test-key", f)({ model: "claude-haiku-5-5", system: PERSONAL, tools: [], messages: [{ role: "user", content: PERSONAL }] });
    expect(held(bodies[0]!)).toEqual([]);
    const r = catcher({ content: [{ type: "text", text: "{}" }], stop_reason: "end_turn", model: "claude-sonnet-5-5", usage: { input_tokens: 1, output_tokens: 1 } });
    await claudeReadInvoice("test-key", r.f)(PERSONAL).catch(() => undefined);
    expect(held(r.bodies[0]!).filter((x) => !x.toLowerCase().startsWith("de89"))).toEqual([]);
    expect(r.bodies[0]).toContain(IBAN);
  });

  it("the runner's and the engine's reader (src/claude/reader.ts): a question sends no account; reading an invoice sends that alone", async () => {
    const sent: string[] = [], reader = new ClaudeReader(openDb(":memory:"), { beta: { messages: { parse: async (b: unknown) => { sent.push(JSON.stringify(b)); throw new Error("no answer in this test"); } } } } as never);
    const ask = (o: object = {}) => reader.ask({ task: "t", role: "act", actor: "treasury", schema: z.object({}), instruction: `Read it. ${PERSONAL}`, document: PERSONAL, ...o }, () => ({}));
    await ask();
    expect(held(sent[0]!)).toEqual([]);
    await ask({ accounts: "keep" });
    expect(held(sent[1]!)).toEqual([IBAN, "de89370400440532013000"]);
    // The payables: the label and the note about a held invoice ask without it, the reading with it (src/ap/read.ts).
    const seen: { task: string; accounts?: string }[] = [], asker = { ask: async (a: { task: string; accounts?: string }, f: () => unknown) => { seen.push(a); return { value: f(), source: "fallback", model: null, note: "x" }; } } as never;
    await classifyDocument(openDb(":memory:"), asker, PERSONAL, "a".repeat(64));
    await readDocument(openDb(":memory:"), asker, PERSONAL, "a".repeat(64));
    expect(seen.map((a) => [a.task.split(":")[0], a.accounts])).toEqual([["ap.classify", undefined], ["ap.read", "keep"]]);
  });

  it("the negotiation (src/negotiate/claude.ts) and the talk round (worker/src/talkRound.ts)", async () => {
    const n = catcher({ content: [{ type: "text", text: "{}" }], stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 } });
    await claudeSpeak("test-key", actionBudget(1_000_000), n.f)("supplier", PERSONAL, PERSONAL).catch(() => undefined);
    expect(n.bodies.length).toBe(1);
    expect(held(n.bodies[0]!)).toEqual([]);
    const t = catcher({ content: [{ type: "text", text: '{"reply":"no","goes_along":false}' }], stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 } });
    await claudeTalk("test-key", t.f)(PERSONAL).catch(() => undefined);
    expect(held(t.bodies[0]!)).toEqual([]);
  });

  it("the runner's agent loop (src/agents/loop.ts): the prompt and every tool result", async () => {
    const client = scriptedCoder([[{ name: "lookup", input: {} }], "stop"]);
    const tool: AgentTool<z.ZodType> = { name: "lookup", description: "x", input: z.strictObject({}), run: async () => ({ text: PERSONAL }) };
    await runAgent(openDb(":memory:"), { agent: "payer", task: "t.min", model: "claude-haiku-5-5", system: "s", prompt: PERSONAL, tools: [tool], sawUntrusted: false, retryDelayMs: 0 }, client);
    expect(client.prompts.length).toBe(2);
    for (const p of client.prompts) expect(held(p)).toEqual([]);
  });

  it("Ask Purser's fallback model on Workers AI (cloud/src/ask/fallback.ts): the system, the question and every tool answer", async () => {
    const calls: { input: unknown }[] = [];
    const ai: WorkersAi = { run: async (_m, input) => { calls.push({ input }); return { response: "ok" }; } };
    // Claude unreachable (an overloaded 529, before a word): the chain hands the same request to the fallback model.
    const down: AskModel = () => ({ text: { [Symbol.asyncIterator]: () => ({ next: () => Promise.reject(Object.assign(new Error("overloaded"), { status: 529 })) }) }, done: async () => ({ micros: 0, stop: "stopped", content: [] }) });
    const m = askWithFallback(down, workersAiAskModel(ai, "@cf/meta/llama-3.3-70b-instruct-fp8-fast"), () => undefined);
    const s = m({ system: `You answer about Purser. ${PERSONAL}`, maxTokens: 100, messages: [
      { role: "user", content: PERSONAL },
      { role: "assistant", content: [{ type: "tool_use", id: "t1", name: "read", input: {} }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "t1", content: PERSONAL }, { type: "text", text: PERSONAL }] },
    ] });
    let out = "";
    for await (const p of s.text) out += p;
    expect(out).toContain("ok");
    expect(calls.length).toBe(1);
    const sent = JSON.stringify(calls[0]!.input);
    expect(sent).toContain("INV-2026-118");
    expect(held(sent)).toEqual([]);
  });

  it("Purser OS: the desk's Ask and the shell's assistant", () => {
    expect(held(buildAsk({ question: PERSONAL, model: "m", state: { note: PERSONAL }, notes: [{ id: "n1", text: PERSONAL }] }))).toEqual([]);
    expect(held(buildRequest({ id: "q-12345678", question: PERSONAL, model: "m", context: { note: PERSONAL } }))).toEqual([]);
  });
});

describe("the call sites: every call to the Messages API is listed, and each listed as minimised uses the rule", () => {
  const ROOTS = ["src", "cloud/src", "worker/src", "appliance", "scripts", "ops", "packages"];
  const CALL = /messages\.(?:create|stream|parse|countTokens)\(|api\.anthropic\.com\/v1\/messages|\/v1\/messages["`]|\/v1\/messages\/count_tokens/;
  const files = (dir: string): string[] => {
    let out: string[] = [];
    let names: string[];
    try { names = readdirSync(dir); } catch { return out; }
    for (const n of names) {
      if (n === "node_modules" || n.startsWith(".") || n === "test" || n === "fixtures") continue;
      const p = join(dir, n);
      let dirish: boolean;
      try { dirish = statSync(p).isDirectory(); } catch { continue; }
      if (dirish) out = out.concat(files(p));
      else if (/\.ts$/.test(n) && !/\.d\.ts$/.test(n)) out.push(p);
    }
    return out;
  };

  it("finds the call sites in the code and holds each one to its entry", () => {
    const sites = ROOTS.flatMap(files).filter((p) => CALL.test(readFileSync(p, "utf8"))).sort();
    expect(sites.length).toBeGreaterThanOrEqual(8);
    expect(sites.filter((p) => !Object.hasOwn(MODEL_CALL_SITES, p)).map((p) => `${p}: a model call site not in MODEL_CALL_SITES (src/lib/modelMinimise.ts)`)).toEqual([]);
    for (const [p, how] of Object.entries(MODEL_CALL_SITES)) {
      expect(sites, `${p} is listed but calls no model any more`).toContain(p);
      if (how.startsWith("minimised")) expect(readFileSync(p, "utf8"), p).toMatch(/\bminimise(?:ModelBody|ForModel)\(/);
      else expect(how.length, `${p}: a site that is not minimised says why`).toBeGreaterThan(40);
    }
  });
});

describe("the Workers AI call sites: every call to a Workers AI model is listed, and each listed as minimised uses the rule", () => {
  const ROOTS = ["src", "cloud/src", "worker/src", "appliance", "scripts", "ops", "packages"];
  const CALL = /\b(?:ai|AI)\??\.run\(/;
  const files = (dir: string): string[] => {
    let names: string[];
    try { names = readdirSync(dir); } catch { return []; }
    return names.flatMap((n) => {
      if (n === "node_modules" || n.startsWith(".") || n === "test" || n === "fixtures") return [];
      const p = join(dir, n);
      try { if (statSync(p).isDirectory()) return files(p); } catch { return []; }
      return /\.ts$/.test(n) && !/\.d\.ts$/.test(n) ? [p] : [];
    });
  };
  it("finds them and holds each one to its entry", () => {
    const sites = ROOTS.flatMap(files).filter((p) => CALL.test(readFileSync(p, "utf8"))).sort();
    expect(sites.filter((p) => !Object.hasOwn(WORKERS_AI_CALL_SITES, p)).map((p) => `${p}: a Workers AI call site not in WORKERS_AI_CALL_SITES (src/lib/modelMinimise.ts)`)).toEqual([]);
    for (const [p, how] of Object.entries(WORKERS_AI_CALL_SITES)) {
      expect(sites, `${p} is listed but calls no Workers AI model any more`).toContain(p);
      if (how.startsWith("minimised")) expect(readFileSync(p, "utf8"), p).toMatch(/\bminimise(?:ModelBody|ForModel)\(/);
      else expect(how.length, `${p}: a site that is not minimised says why`).toBeGreaterThan(40);
    }
  });
});
