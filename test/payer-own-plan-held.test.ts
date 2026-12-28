// Within the limit, with the Payer agent down, code's own plan stands in (src/ap/payerAgent.ts) and passes the same
// enforcement as a proposal. Breaks if a plan of code's that the enforcement holds is paid alone all the same, or if the
// refusal says that the agent proposed it.
import type Anthropic from "@anthropic-ai/sdk";
import { expect, it, vi } from "vitest";
import { useDocStore } from "../src/ap/docStore.js";
import { audit } from "../src/audit/log.js";
import { ClaudeReader } from "../src/claude/reader.js";
import { TRY_ALONE_LIMIT } from "../src/config/policy.js";
import { openDb, type DB } from "../src/db/open.js";
import { ActionBudgetSpent, budgetedClient, type ClaudeAccess } from "../src/engine/budget.js";
import { EngineHost, parserOnly } from "../src/engine/host.js";
import { bankToText, standInBank } from "../src/engine/standInBank.js";
import { ALONE_SAMPLE, SAMPLE_SOURCES, samplePdf } from "../src/engine/tryWorld.js";
import { pdfOf } from "./fakes/pdf.js";
import { onSampleDay } from "./support/sampleDay.js";

const floor = vi.hoisted(() => ({ holds: false }));
vi.mock("../src/ap/payerCore.js", async (original) => {
  const core = await original<typeof import("../src/ap/payerCore.js")>();
  return { ...core, enforceProposal: ((c, p) => (floor.holds ? { proposal: p, outcome: "hold", overridden_by: "cash_floor", why: "a balance would go below its floor", terms: null } : core.enforceProposal(c, p))) as typeof core.enforceProposal };
});
onSampleDay();

/** The Checker says pay; the Payer never answers. */
const payerDown = { beta: { messages: { create: async (r: { model: string; tools?: { name: string }[]; messages: { role: string }[] }) => {
  const tools = new Set((r.tools ?? []).map((t) => t.name));
  if (tools.has("propose_payment")) throw new Error("529 overloaded");
  const first = !r.messages.some((m) => m.role === "assistant");
  const content = !tools.has("decide") ? [{ type: "text", text: "nothing to do" }]
    : [first ? { type: "tool_use", id: "t1", name: "supplier_on_file", input: {} } : { type: "tool_use", id: "t2", name: "decide", input: { action: "pay", reason: "Bergtex is on file and the bank details match; the totals add up.", findings: [] } }];
  return { id: "m", _request_id: "req", type: "message", role: "assistant", model: r.model, stop_reason: content[0]!.type === "tool_use" ? "tool_use" : "end_turn", content, usage: { input_tokens: 10, output_tokens: 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } };
} } } } as unknown as Anthropic;

const PAUSE = "INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at";
async function world(client: Anthropic = payerDown, wrap: (bank: ReturnType<typeof standInBank>, db: DB) => ReturnType<typeof standInBank> = (b) => b, line = "", early = false) {
  const db = openDb(":memory:"), docs = new Map<string, Buffer>(), store = { text: null as string | null, load() { return this.text; }, save(t: string) { this.text = t; } };
  useDocStore(db, { put: (sha, b) => { docs.set(`mem:${sha}`, Buffer.from(b)); return `mem:${sha}`; }, get: (p) => docs.get(p)! });
  const bank = standInBank(store), rail = wrap(bank, db);
  const claude: ClaudeAccess = {
    reserve: async () => ({ ok: true, reservation: { micros: 250_000, settle: async () => {} } }), reader: (d) => new ClaudeReader(d, null),
    agents: (budget) => budgetedClient(client, budget), status: async () => ({ on: true, cap_micros: 400_000, spent_micros: null }),
  };
  const h = new EngineHost({
    db, reader: parserOnly, rails: { rail, sim: bank }, afterMoney: () => store.save(bankToText(bank)), claude, aloneLimit: { ...TRY_ALONE_LIMIT }, earlyPayer: early,
    rp: { rpId: "engine.example.invalid", origin: "https://engine.example.invalid" }, company: { name: "Agents Test Co", lang: "en" }, vault: null, feed: null,
  });
  await h.seed();
  const small = SAMPLE_SOURCES.find((x) => x.key === ALONE_SAMPLE)!;
  const up = await h.upload({ bytes: line ? await pdfOf(`${small.text}\n${line}`) : await samplePdf(small), filename: small.filename });
  return { db, h, id: up.invoice!.id, claude };
}
async function paySmall(before: (db: DB) => void = () => {}, client: Anthropic = payerDown) {
  const { db, h, id } = await world(client);
  before(db);
  return await h.propose(id) as { proposal: { status: string }; alone?: { by: string }; alone_declined?: { by: string; why: string } };
}

it.each([false, true])("code's own plan, held by the enforcement: %s", async (holds) => {
  floor.holds = holds;
  const p = await paySmall();
  floor.holds = false;
  if (!holds) { expect(p).toMatchObject({ alone: { by: "code" }, proposal: { status: "EXECUTED" } }); return; }
  expect(p.alone).toBeUndefined();
  expect(p).toMatchObject({ proposal: { status: "PENDING_APPROVAL" }, alone_declined: { by: "code" } });
  expect(p.alone_declined!.why).toMatch(/code held its own plan \(the Payer agent gave no proposal\): a balance would go below its floor/);
});

// A paused agent proposes nothing, so code's plan would stand in for it: the pause would stop the agent and not the money.
it.each([["the CFO pauses the Payer", "pause.payer", "Payer"], ["Sentinel Guard pauses the Payer", "guard.pause.payer", "Payer"], ["the CFO pauses the Checker", "pause.checker", "Checker"]])("%s: nothing is paid alone, the CFO signs it", async (_what, key, name) => {
  const p = await paySmall((db) => { db.prepare(PAUSE).run(key, "on", "2026-11-08T10:00:00.000Z"); });
  expect(p.alone).toBeUndefined();
  expect(p).toMatchObject({ proposal: { status: "PENDING_APPROVAL" }, alone_declined: { by: "code", why: expect.stringContaining(`the ${name} agent is paused`) } });
});

it("both agents without an answer: the record says code decided and code planned", async () => {
  const down = { beta: { messages: { create: async () => { throw new Error("529 overloaded"); } } } } as unknown as Anthropic;
  const p = await paySmall(undefined, down) as { alone?: { by: string; why: string } };
  expect(p.alone).toMatchObject({ by: "code", why: expect.stringContaining("code's own plan was used") });
  expect(p.alone!.why).not.toMatch(/the Checker agent decided/);
});

// The payment is approved by code, and the pause arrives before the money leaves: the bank is never asked to pay, not
// now and not by itself once the pause is lifted.
it.each(["pause.payer", "guard.pause.payer", "guard.pause.checker"])("a pause (%s) between the approval and the bank: nothing is sent, and nothing goes out when it is lifted", async (key) => {
  const sent: string[] = [];
  const { db, h, id } = await world(payerDown, (bank, ledger) => new Proxy(bank, { get(t, k) {
    const v = Reflect.get(t, k) as unknown;
    if (typeof v !== "function") return v;
    return (...a: unknown[]) => {
      if (k === "createTransfer") sent.push(String(k));
      const approved = ledger.prepare("SELECT created_at FROM approvals WHERE method = 'policy'").get() as { created_at: string } | undefined;
      // The first thing asked of the bank after code approved it: the pause arrives right then.
      if (approved && !ledger.prepare("SELECT 1 FROM settings WHERE key = ?").get(key)) ledger.prepare(PAUSE).run(key, "on", new Date(Date.parse(approved.created_at) + 5).toISOString());
      return (v as (...x: unknown[]) => unknown).apply(t, a);
    };
  } }));
  const p = await h.propose(id) as unknown as { proposal: { id: string; status: string }; settled: { error: string | null } };
  expect(db.prepare("SELECT value FROM settings WHERE key = ?").get(key)).toEqual({ value: "on" });
  expect(sent).toEqual([]);
  expect(p.settled.error).toMatch(/agent (is|was) paused/);
  const status = () => (db.prepare("SELECT status FROM proposals WHERE proposal_id = ?").get(p.proposal.id) as { status: string }).status;
  expect(status()).not.toBe("EXECUTED");
  db.prepare(PAUSE).run(key, "off", new Date(Date.now() + 60_000).toISOString());
  await h.resume(); await h.retry(p.proposal.id); await h.sync();
  expect(sent).toEqual([]);
  expect(status()).not.toBe("EXECUTED");
});

it("filed for the CFO while the Payer was paused: lifting the pause pays nothing by itself", async () => {
  const { db, h, id } = await world();
  db.prepare(PAUSE).run("guard.pause.payer", "on", "2026-11-08T10:00:00.000Z");
  const p = await h.propose(id) as unknown as { proposal: { id: string } };
  db.prepare(PAUSE).run("guard.pause.payer", "off", "2026-11-08T10:05:00.000Z");
  await h.resume(); await h.retry(p.proposal.id); await h.sync();
  expect(h.proposal(p.proposal.id)!.status).toBe("PENDING_APPROVAL");
  expect(db.prepare("SELECT COUNT(*) AS n FROM transfers").get()).toEqual({ n: 0 });
});

/** A Payer that is reached and does not propose: in words, cut off, refused by the model, or with a call that does not fit. */
const reached = (payer: { content: unknown[]; stop_reason: string }) => ({ beta: { messages: { create: async (r: Parameters<typeof payerDown.beta.messages.create>[0]) => {
  if (!(r.tools ?? []).some((t) => (t as { name?: string }).name === "propose_payment")) return payerDown.beta.messages.create(r);
  return { id: "m", _request_id: "req", type: "message", role: "assistant", model: r.model, ...payer, usage: { input_tokens: 10, output_tokens: 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } };
} } } }) as unknown as Anthropic;
const WORDS = "Do not pay this one, the supplier looks wrong to me.";
it.each([
  ["answers in words", { content: [{ type: "text", text: WORDS }], stop_reason: "end_turn" }],
  ["is cut off", { content: [{ type: "text", text: WORDS }], stop_reason: "max_tokens" }],
  ["is refused by the model", { content: [], stop_reason: "refusal" }],
  ["proposes something unreadable", { content: [{ type: "tool_use", id: "t", name: "propose_payment", input: { rail: 7 } }], stop_reason: "tool_use" }],
])("a Payer that %s proposed nothing: the CFO decides, and its own words are not in the reason", async (_what, answer) => {
  const p = await paySmall(undefined, reached(answer));
  expect(p.alone).toBeUndefined();
  expect(p).toMatchObject({ proposal: { status: "PENDING_APPROVAL" }, alone_declined: { by: "payer", why: "The agent did not propose this payment. You decide." } });
});

it("a pause stops only what code approved: a payment a person signed is not touched, and the Dutch page says who decides", async () => {
  const { pausedSinceApproval } = await import("../src/policy/signedApproval.js");
  const { NL_EXACT } = await import("../cloud/src/consoleNl.js");
  const { db, h, id } = await world();
  const p = await h.propose(id) as unknown as { proposal: { id: string } };
  expect(pausedSinceApproval(db, p.proposal.id)).toBeNull();
  db.prepare(PAUSE).run("pause.payer", "on", new Date(Date.now() + 60_000).toISOString());
  expect(pausedSinceApproval(db, p.proposal.id)).toMatch(/the Payer agent is paused/);
  db.prepare(PAUSE).run("pause.payer", "off", new Date(Date.now() + 60_000).toISOString());
  expect(pausedSinceApproval(db, p.proposal.id)).toMatch(/was paused after code approved/);
  db.prepare("UPDATE approvals SET method = 'passkey' WHERE proposal_id = ?").run(p.proposal.id);
  expect(pausedSinceApproval(db, p.proposal.id)).toBeNull();
  expect(NL_EXACT["The checking agent gave no clear answer. You decide."]).toBe("De controle-agent gaf geen duidelijk antwoord. Jij beslist.");
  expect(NL_EXACT["The agent did not propose this payment. You decide."]).toBe("De agent stelde deze betaling niet voor. Jij beslist.");
});

/** Turn by turn: what this agent (by its last tool) answers; an Error is an outage. Everybody else as payerDown. */
const scripted = (tool: "propose_payment" | "decide", turns: (Error | { content: unknown[]; stop_reason: string })[]) => { let n = 0; return { beta: { messages: { create: async (r: Parameters<typeof payerDown.beta.messages.create>[0]) => {
  if (!(r.tools ?? []).some((t) => (t as { name?: string }).name === tool)) return payerDown.beta.messages.create(r);
  const t = turns[Math.min(n++, turns.length - 1)]!;
  if (t instanceof Error) throw t;
  return { id: "m", _request_id: "req", type: "message", role: "assistant", model: r.model, ...t, usage: { input_tokens: 10, output_tokens: 10, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } };
} } } } as unknown as Anthropic; };
const DOWN = new Error("529 overloaded"), call = (name: string, input: object) => ({ content: [{ type: "tool_use", id: "t", name, input }], stop_reason: "tool_use" });
const SAY = { content: [{ type: "text", text: WORDS }], stop_reason: "end_turn" };

it.each([
  ["a proposal that does not fit", [call("propose_payment", { rail: 7 }), DOWN]],
  ["words beside a call", [{ content: [{ type: "text", text: WORDS }, { type: "tool_use", id: "t", name: "propose_payment", input: { rail: 7 } }], stop_reason: "tool_use" }, DOWN]],
  ["words, asked again", [SAY, DOWN]],
])("an outage after the Payer had answered (%s) is no outage: the CFO decides", async (_what, turns) => {
  const p = await paySmall(undefined, scripted("propose_payment", turns));
  expect(p.alone).toBeUndefined();
  expect(p).toMatchObject({ proposal: { status: "PENDING_APPROVAL" }, alone_declined: { by: "payer", why: "The agent did not propose this payment. You decide." } });
});

it.each([
  ["answers in words", [SAY]],
  ["is cut off", [{ ...SAY, stop_reason: "max_tokens" }]],
  ["is refused by the model", [{ content: [], stop_reason: "refusal" }]],
  ["decides something unreadable", [call("decide", { action: "perhaps" })]],
  ["decides something unreadable and then goes silent", [call("decide", { action: "perhaps" }), DOWN]],
])("a Checker that %s: a check was lost, so the CFO decides, in fixed words", async (_what, turns) => {
  const p = await paySmall(undefined, scripted("decide", turns));
  expect(p.alone).toBeUndefined();
  expect(p).toMatchObject({ proposal: { status: "PENDING_APPROVAL" }, alone_declined: { by: "checker", why: "The checking agent gave no clear answer. You decide." } });
});
it("a Checker that is down: code's checks stand in, as before, and the record says so", async () => {
  const { db, h, id } = await world(scripted("decide", [DOWN]));
  expect(await h.propose(id)).toMatchObject({ alone: { by: "code" }, proposal: { status: "EXECUTED" } });
  const row = db.prepare("SELECT payload_json AS j FROM audit_log WHERE event = 'ap.checker_decided' AND subject = ?").get(id) as { j: string };
  expect(JSON.parse(row.j)).toMatchObject({ source: "fallback", model_down: true });
});

// The same Checker, and two invoices that differ by one ordinary line code has nothing against: the line makes it stumble.
// (A sentence code does not understand already goes to the CFO: finding text_not_read.)
it.each([["", true], ["Order number: 4500017", false]])("an invoice whose text makes the Checker stumble (%j) loses no check: paid alone %s", async (line, alone) => {
  const stumbles = scripted("decide", [SAY]);
  const client = { beta: { messages: { create: async (r: Parameters<typeof payerDown.beta.messages.create>[0]) =>
    (JSON.stringify(r.messages).includes("4500017") ? stumbles : payerDown).beta.messages.create(r as never) } } } as unknown as Anthropic;
  const { h, id } = await world(client, undefined, line);
  const p = await h.propose(id) as { alone?: object; alone_declined?: object };
  expect(!!p.alone).toBe(alone);
  if (!alone) expect(p.alone_declined).toEqual({ by: "checker", why: "The checking agent gave no clear answer. You decide." });
});

it("a payout whose answer was lost, then a pause: it is looked up and booked as that one payout, never sent again", async () => {
  let creates = 0, lost = false;
  const { db, h, id } = await world(payerDown, (bank) => new Proxy(bank, { get(t, k) {
    const v = Reflect.get(t, k) as unknown;
    if (typeof v !== "function") return v;
    return async (...a: unknown[]) => {
      if (k === "findTransferByRequestIdStrict" && lost) throw new Error("fetch failed");
      const out = await (v as (...x: unknown[]) => unknown).apply(t, a);
      if (k === "createTransfer") { creates++; lost = true; throw new Error("fetch failed"); }
      return out;
    };
  } }));
  const p = await h.propose(id) as unknown as { proposal: { id: string } };
  expect(creates).toBe(1);
  expect(db.prepare("SELECT status FROM transfers").all()).toEqual([{ status: "SUBMITTING" }]);
  db.prepare(PAUSE).run("guard.pause.payer", "on", new Date(Date.now() + 60_000).toISOString());
  lost = false;
  await h.retry(p.proposal.id); await h.sync();
  expect(creates).toBe(1);
  expect(h.proposal(p.proposal.id)!.status).toBe("EXECUTED");
  expect(db.prepare("SELECT COUNT(*) AS n FROM transfers").get()).toEqual({ n: 1 });
});

// The Payer runs early, before anybody presses Pay (src/ap/pay.ts earlyPayer). What it answered then is not forgotten when
// the model is gone at Pay: an answer without a proposal stays an answer.
const ranEarly = async (db: DB) => { await vi.waitFor(() => expect(db.prepare("SELECT COUNT(*) AS n FROM audit_log WHERE event = 'agent.run' AND subject LIKE 'ap.pay.%'").get()).toEqual({ n: 1 }), 5000); await new Promise((r) => setTimeout(r, 20)); };
const PAYER_SILENT = { by: "payer", why: "The agent did not propose this payment. You decide." };
it.each(["an outage at Pay", "Pay without agents"])("the early Payer answered in words, then %s: the CFO decides", async (then) => {
  const { db, h, id, claude } = await world(scripted("propose_payment", [SAY, SAY, DOWN]), undefined, "", true);
  await ranEarly(db);
  if (then !== "an outage at Pay") delete (claude as { agents?: unknown }).agents;
  const p = await h.propose(id) as { alone?: object };
  expect(p.alone).toBeUndefined();
  expect(p).toMatchObject({ proposal: { status: "PENDING_APPROVAL" }, alone_declined: PAYER_SILENT });
});
it("the early Payer was down, and still is at Pay: an outage, so code's plan stands in", async () => {
  const { db, h, id } = await world(scripted("propose_payment", [DOWN]), undefined, "", true);
  await ranEarly(db);
  expect(await h.propose(id)).toMatchObject({ alone: { by: "code" }, proposal: { status: "EXECUTED" } });
});

// A second check during an outage writes a newer row: it does not wipe out what the Checker answered before it.
it.each([
  ["gave no usable answer", { source: "fallback", outcome: "needs_vendor" }, "The checking agent gave no clear answer. You decide."],
  ["said hold", { source: "claude", outcome: "hold" }, expect.stringContaining("the Checker agent's decision, as code enforced it, is hold")],
])("the Checker %s, then a new check ran during an outage: the CFO decides", async (_what, row, why) => {
  const { db, h, id } = await world(scripted("decide", [DOWN]));
  const down = db.prepare("SELECT payload_json AS j FROM audit_log WHERE event = 'ap.checker_decided' AND subject = ?").get(id) as { j: string };
  expect(JSON.parse(down.j)).toMatchObject({ outcome: "pay", model_down: true });
  audit(db, "checker", "ap.checker_decided", id, { invoice_id: id, ...row });
  audit(db, "checker", "ap.checker_decided", id, JSON.parse(down.j) as never);
  const p = await h.propose(id) as { alone?: object };
  expect(p.alone).toBeUndefined();
  expect(p).toMatchObject({ proposal: { status: "PENDING_APPROVAL" }, alone_declined: { by: "checker", why } });
});

it("the Checker said the CFO must approve it, then Pay runs without agents: the CFO decides", async () => {
  const { db, h, id, claude } = await world();
  audit(db, "checker", "ap.checker_decided", id, { invoice_id: id, source: "claude", outcome: "ask_cfo" });
  delete (claude as { agents?: unknown }).agents;
  const p = await h.propose(id) as { alone?: object };
  expect(p.alone).toBeUndefined();
  expect(p).toMatchObject({ proposal: { status: "PENDING_APPROVAL" }, alone_declined: { by: "checker", why: "the Checker agent's decision, as code enforced it, is ask cfo" } });
});

// 26 Dec 2026: a call refused because of the request itself (too much text, a bad request) says nothing about the model:
// it is up, and this invoice was never put before it. Only an outage lets code's own plan stand in.
const answered = (status: number, message = "prompt is too long") => Object.assign(new Error(`${status} ${message}`), { status });
it.each(["propose_payment", "decide"] as const)("%s refused because of the request itself: a check was lost, so the CFO decides", async (tool) => {
  for (const refused of [answered(400), answered(413), answered(422), answered(404), new ActionBudgetSpent("action_budget: the next call could cost up to 9 micro-USD and the action has 1 left")]) {
    const p = await paySmall(undefined, scripted(tool, [refused]));
    expect(p.alone, refused.message).toBeUndefined();
    expect(p).toMatchObject({ proposal: { status: "PENDING_APPROVAL" }, alone_declined: { by: tool === "decide" ? "checker" : "payer" } });
  }
});
it("an outage, a time-out and a rate limit that lasts are the model being down: code's own plan stands in, as before", async () => {
  for (const gone of [answered(500, "internal"), answered(529, "overloaded"), answered(429, "rate limited"), answered(408, "timed out"), new Error("Connection error.")]) {
    expect(await paySmall(undefined, scripted("propose_payment", [gone])), gone.message).toMatchObject({ alone: { by: "code" }, proposal: { status: "EXECUTED" } });
  }
}, 40_000);
