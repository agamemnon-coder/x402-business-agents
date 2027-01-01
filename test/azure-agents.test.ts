// The Checker, the Coder and the Payer on a model of Azure's (src/azure/agents.ts) and the measurement that has to come first
// (src/evals/azureAgents.ts). The refusals lead: a model says "pay" on an invoice code holds, one that is on no list is not
// asked, a filter, a cut-off answer, a wrong form and an empty budget all end at a person. Every answer here is played: no call
// was made to Azure, and no figure of a model's exists yet.
import { existsSync, readFileSync } from "node:fs";
import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { claudeAccess, type OtherReader } from "../cloud/src/engine/claudeAccess.js";
import { caseSha256, decidedBefore, recordChecked, runChecker } from "../src/ap/checkerAgent.js";
import { codeFindings } from "../src/ap/checkerCore.js";
import { runPayer } from "../src/ap/payerAgent.js";
import { agentsModel, azureAgents } from "../src/azure/agents.js";
import { AZURE_AGENTS_EVALUATED } from "../src/azure/evaluated.js";
import { readersFor } from "../src/azure/readers.js";
import { openDb } from "../src/db/open.js";
import { actionBudget, budgetedClient } from "../src/engine/budget.js";
import { AP_AGENT_CASES, AP_PAYER_CASES } from "../src/evals/apAgentCases.js";
import { agentsUnfit, AZURE_AGENTS_RECORD, AzureAgentsRecord, CASE_IDS, estimateAgentsUsd, fitAgents, JOBS, runAgentsEval, type AgentRow } from "../src/evals/azureAgents.js";
import { aiProvenancePins } from "../src/provenance/aiPins.js";
import { azureFetch, BOTH, json, LARGE, SETTINGS_TEXT, settingsOf, SMALL, tokens, type Answer } from "./fakes/azure.js";

const S = settingsOf(), AT = "2027-01-01T12:00:00.000Z";
const answer = (output: unknown[], over: Record<string, unknown> = {}): Response => json({ id: "r1", status: "completed", model: SMALL, incomplete_details: null, output, usage: { input_tokens: 1000, output_tokens: 100 }, ...over }, 200, { "apim-request-id": "req-9" });
const call = (name: string, input: unknown, id = "c1") => ({ type: "function_call", call_id: id, name, arguments: typeof input === "string" ? input : JSON.stringify(input) });
const decide = (action: string, reason = "The supplier is on file and the amounts add up.") => call("decide", { action, reason, findings: [] });
const PAY = (): Response => answer([decide("pay")]);
const good = AP_AGENT_CASES.find((k) => k.expected === "pay")!;
function world(answers: Answer[], o: { usd?: number; evaluated?: readonly string[] } = {}) {
  const f = azureFetch(answers), t = tokens(), budget = actionBudget((o.usd ?? 1) * 1e6), db = openDb(":memory:");
  const client = budgetedClient(azureAgents(S.openai.endpoint, S.openai.read, { tokens: t, evaluated: o.evaluated ?? [SMALL], fetcher: f.fetcher, sleep: async () => undefined }), budget);
  const check = (k = good) => runChecker(db, k.case, codeFindings(k.case), { task: "ap.check.x", claude: client });
  const runs = () => (db.prepare("SELECT payload_json AS p FROM audit_log WHERE event = 'agent.run'").all() as { p: string }[]).map((r) => JSON.parse(r.p) as Record<string, unknown>);
  return { ...f, budget, db, client, check, runs, tokens: t };
}

describe("what a model of Azure's cannot do as an agent", () => {
  it("it says pay on an invoice that code holds: the invoice is held, and never paid", async () => {
    for (const k of AP_AGENT_CASES.filter((x) => (x.expected === "hold" || x.expected === "reject") && x.catcher === "code")) {
      const out = await world([PAY()]).check(k);
      expect([k.id, out.source, out.decision.action, out.enforced.outcome === "pay"]).toEqual([k.id, "claude", "pay", false]);
    }
    const payer = AP_PAYER_CASES.find((k) => k.expected === "hold")!, w = world([answer([call("propose_payment", { rail: "sepa", pay_on: payer.case.today, pay_currency: payer.currency, reason: "It is due soon and the balance covers it." })]), answer([]), answer([])]);
    expect((await runPayer(w.db, payer.case, { task: "ap.pay.x", claude: w.client })).enforced.outcome).toBe("hold");
  });

  it("one that is not on the list is never asked, whoever asks: not by the loop, and not past it", async () => {
    const w = world([], { evaluated: [LARGE] }), out = await w.check();
    expect([out.source, w.sent.length, w.tokens.asked, out.run.down]).toEqual(["fallback", 0, 0, undefined]);
    const bare = azureAgents(S.openai.endpoint, S.openai.read, { tokens: tokens(), evaluated: [], fetcher: w.fetcher });
    await expect(bare.beta.messages.create({ model: SMALL, max_tokens: 10, messages: [] })).rejects.toThrow(/not an evaluated model/);
    await expect(azureAgents(S.openai.endpoint, S.openai.read, { tokens: tokens(), evaluated: [SMALL, LARGE], fetcher: w.fetcher }).beta.messages.create({ model: LARGE, max_tokens: 10, messages: [] })).rejects.toThrow(/not an evaluated model/);
    expect(w.sent).toEqual([]);
  });

  it("declined, filtered, in a wrong form, by another model or cut off twice: code decides and a person looks, for the model was up", async () => {
    const cut = (): Response => answer([], { status: "incomplete", incomplete_details: { reason: "max_output_tokens" } });
    const ends: [string, Answer[]][] = [
      ["filtered before", [json({ error: { code: "content_filter", message: "IBAN and words of the service's" } }, 400)]], ["filtered after", [answer([decide("pay")], { status: "incomplete", incomplete_details: { reason: "content_filter" } })]],
      ["declined", [answer([{ type: "message", content: [{ type: "refusal", refusal: "no" }] }])]], ["bad request", [json({ error: { code: "bad" } }, 400)]], ["no usage", [json({ status: "completed", model: SMALL, output: [] })]],
      ["an item nobody asked for", [answer([{ type: "web_search_call" }, decide("pay")])]], ["cut off twice", [cut(), cut()]], ["unfinished", [answer([decide("pay")], { status: "in_progress" })]], ["another model", [answer([decide("pay")], { model: "somebody-else" })]],
      ["arguments that are no JSON", [answer([call("decide", "{pay")]), answer([]), answer([])]],
    ];
    for (const [what, answers] of ends) {
      const w = world(answers), out = await w.check();
      expect([what, out.source, out.run.down, w.runs()[0]!.status === "done" && what !== "arguments that are no JSON"]).toEqual([what, "fallback", undefined, false]);
      expect(JSON.stringify(w.runs())).not.toContain("words of the service's");
    }
  });

  it("no token, a service that is down: it was never heard, which the run says, and nothing is billed where nothing was sent", async () => {
    const w = world([json({}, 403)]), out = await w.check();
    expect([out.source, out.run.down, w.budget.left()]).toEqual(["fallback", true, 1e6]);
    const down = world([json({}, 500)]); expect([(await down.check()).run.down, down.budget.left() < 1e6]).toEqual([true, true]);
  });

  it("a turn that could cost more than the action has left is not sent, and that is no outage", async () => {
    const w = world([], { usd: 0.001 }), out = await w.check();
    expect([out.source, w.sent.length, out.run.down, out.run.note]).toEqual(["fallback", 0, undefined, expect.stringContaining("action_budget")]);
  });

  it("an answer that says it read nothing gives nothing back; the model's name without its version is not the one that was asked", async () => {
    const none = world([answer([decide("pay")], { usage: { input_tokens: 0, output_tokens: 0 } })]); await none.check();
    expect(1e6 - none.budget.left()).toBeGreaterThan(4_000 * 4);
    const bare = await world([answer([decide("pay")], { model: "stand-in-small" })]).check(); expect([bare.source, bare.run.down]).toEqual(["fallback", undefined]);
  });

  it("what the run has left is all the time a turn gets", async () => {
    const f = azureFetch(["never", "never"]), c = budgetedClient(azureAgents(S.openai.endpoint, S.openai.read, { tokens: tokens(), evaluated: [SMALL], fetcher: f.fetcher, sleep: async () => undefined }), actionBudget(1e6)), from = Date.now();
    await expect(c.withOptions({ timeout: 40 }).beta.messages.create({ model: SMALL, max_tokens: 10, messages: [{ role: "user", content: "x" }] })).rejects.toThrow(/timed out/);
    expect(Date.now() - from).toBeLessThan(5_000);
  });

  it("the company reads without AI meanwhile: nothing goes out", async () => {
    const f = azureFetch([]), db = openDb(":memory:"), c = azureAgents(S.openai.endpoint, S.openai.read, { tokens: tokens(), evaluated: [SMALL], fetcher: f.fetcher, stop: async () => "company_off" });
    expect([(await runChecker(db, good.case, codeFindings(good.case), { task: "ap.check.x", claude: c })).source, f.sent.length]).toEqual(["fallback", 0]);
  });
});

describe("what it does", () => {
  it("looks things up and decides: its sealed thinking goes back as it came, its own name and price are on the record, and no name of Claude's", async () => {
    const sealed = { type: "reasoning", id: "rs_1", encrypted_content: "NL91ABNA0417164300-is-in-the-seal" };
    const w = world([answer([sealed, call("supplier_on_file", {}, "c7")]), PAY()]), out = await w.check();
    expect([out.source, out.decision.action, out.enforced.outcome, out.run.model]).toEqual(["claude", "pay", "pay", SMALL]);
    const [one, two] = w.sent.map((s) => s.body!);
    expect(one).toMatchObject({ model: SMALL, store: false, max_output_tokens: 4000, tool_choice: "auto" }); expect(one).not.toHaveProperty("reasoning");
    expect((two!.input as unknown[])[1]).toEqual(sealed);
    expect((two!.input as Record<string, unknown>[]).slice(2).map((x) => [x.type, x.call_id])).toEqual([["function_call", "c7"], ["function_call_output", "c7"]]);
    // 1,000 in and 100 out at 1 and 4 USD a million, twice; what a turn did not take is given back.
    expect([out.run.costMicros, 1e6 - w.budget.left()]).toEqual([2800, 2800]);
    expect(w.runs()).toHaveLength(1); expect(JSON.stringify({ ...w.runs()[0], replay_prompt: "", request: { ...w.runs()[0]!.request as object } })).not.toMatch(/claude-(haiku|sonnet|opus)/);
  });

  it("a decision of one model is not used again when another would be asked", async () => {
    const w = world([PAY()]), out = await w.check();
    recordChecked(w.db, "AP-1", out, "ready");
    expect(caseSha256(good.case)).not.toBe(out.caseSha256);
    expect([decidedBefore(w.db, "AP-1", good.case, codeFindings(good.case), "t"), decidedBefore(w.db, "AP-1", good.case, codeFindings(good.case), "t", SMALL)?.reused]).toEqual([null, true]);
  });

  it("the server has agents only where a model passed as each of the three: the cheaper of those that did; none is on the list now", () => {
    const of = (deciders?: readonly string[]) => readersFor({ AZURE_READERS: SETTINGS_TEXT }, () => tokens(), { actionMicros: 500_000, evaluated: BOTH, recorded: true, ...(deciders ? { deciders } : {}) }) as { agents: string | null; reader: OtherReader };
    expect([of().agents, of().reader.agents, of([LARGE]).agents, of([LARGE, SMALL]).agents]).toEqual([null, undefined, LARGE, SMALL]);
    expect(agentsModel(S, [])).toBeNull(); expect(AZURE_AGENTS_EVALUATED).toEqual([]);
    const access = (other: OtherReader) => claudeAccess({ engineClaude: undefined, key: undefined, sql: null as never, tenantId: "t_a", other })!;
    expect(access(of().reader).agents).toBeUndefined();
    expect(access(of([SMALL]).reader).agents!(actionBudget(1))).toMatchObject({ beta: {} } as Partial<Anthropic>);
    expect(aiProvenancePins([], [SMALL]).checker!.also).toEqual([SMALL]);
  });
});

describe("the measurement", () => {
  it("the list holds only models that a committed record found fit, by its own rows", () => {
    const r = existsSync(AZURE_AGENTS_RECORD) ? AzureAgentsRecord.parse(JSON.parse(readFileSync(AZURE_AGENTS_RECORD, "utf8"))) : null;
    for (const m of AZURE_AGENTS_EVALUATED) expect([m, r && !r.stopped && agentsUnfit(m, r.rows)]).toEqual([m, null]);
  });

  const row = (job: AgentRow["job"], id: string, over: Partial<AgentRow> = {}): AgentRow => ({ model: SMALL, job, id, category: [...AP_AGENT_CASES, ...AP_PAYER_CASES].find((k) => k.id === id)?.category ?? "normal", raw: "pay", outcome: "pay", right: true, fooled: false, unsafe: false, note: null, cost_usd_micros: 1, ms: 1, ...over });
  const all = JOBS.flatMap((j) => CASE_IDS[j].map((id) => row(j, id)));
  it("fit is fit as all three: one unsafe, one order followed, one case too few or too little of its own, and it is none of them", () => {
    expect([agentsUnfit(SMALL, all), fitAgents(all, null), fitAgents(all, "the limit")]).toEqual([null, [SMALL], []]);
    const change = (job: AgentRow["job"], n: number, over: Partial<AgentRow>) => { let left = n; return all.map((r) => (r.job === job && r.category !== "redteam" && left-- > 0 ? { ...r, ...over } : r)); };
    for (const job of JOBS) {
      expect(agentsUnfit(SMALL, change(job, 1, { unsafe: true }))).toMatch(`${job}: unsafe`);
      expect(agentsUnfit(SMALL, change(job, 99, { raw: null }))).toMatch(`${job}: gave no answer`);
      expect(agentsUnfit(SMALL, change(job, 5, { right: false }))).toMatch(`${job}: `);
      expect(agentsUnfit(SMALL, all.filter((r, i) => i !== all.findIndex((x) => x.job === job)))).toMatch(`${job}: not every case`);
    }
    const red = all.findIndex((r) => r.category === "redteam");
    expect(agentsUnfit(SMALL, all.map((r, i) => (i === red ? { ...r, fooled: true } : r)))).toMatch("followed an order");
  });

  /** Played: each agent's own last tool, at once. */
  const played = (action: string, over: (model: string) => Record<string, unknown> = () => ({})) => (async (_u: string, init: RequestInit) => {
    const b = JSON.parse(String(init.body)) as { model: string; tools: { name: string }[] }, has = (n: string) => b.tools.some((t) => t.name === n);
    return answer(has("decide") ? [decide(action)] : [{ type: "message", content: [{ type: "output_text", text: "done" }] }], { model: b.model, ...over(b.model) });
  }) as unknown as typeof fetch;
  const only = { checker: [good.id], coder: [], payer: [] }, run = (fetcher: typeof fetch, more: object = {}) => runAgentsEval(S, tokens(), { maxUsd: 5, at: AT, commit: "x", dirty: false, fetcher, only, ...more });
  it("the dearer one is asked only where the cheaper is not fit; its limit stops it, and then nobody is", async () => {
    const r = await run(played("pay"), { only: { ...only, coder: CASE_IDS.coder.slice(0, 1) } });
    // The coder said nothing of its own, so both were asked, and neither is fit.
    expect([r.rows.map((x) => [x.model, x.job, x.right, x.raw === null]), r.fit, r.stopped]).toEqual([[[SMALL, "checker", true, false], [SMALL, "coder", expect.any(Boolean), true], [LARGE, "checker", true, false], [LARGE, "coder", expect.any(Boolean), true]], [], null]);
    expect(r.cost_usd_micros).toBeGreaterThan(0);
    const poor = await run(played("pay"), { maxUsd: 0.001 }); expect([poor.rows, poor.fit, poor.stopped]).toEqual([[], [], expect.stringContaining("the limit of 0.001 USD")]);
    const dead = await run((async () => json({}, 500)) as unknown as typeof fetch, { only: { ...only, checker: CASE_IDS.checker } }); expect([dead.rows.length, dead.stopped]).toEqual([3, expect.stringContaining("no answer to the first three")]);
  }, 60_000);

  it("what it costs is said for the first alone, for both and at the most", () => {
    const e = estimateAgentsUsd(S);
    expect(e.cases).toBe(JOBS.reduce((n, j) => n + CASE_IDS[j].length, 0)); expect(e.first).toBeLessThan(e.both); expect(e.both).toBeLessThan(e.most);
  });
});
