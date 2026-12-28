// Purser Sentinel on watch (X-591-104; src/sentinel/watch.ts, src/cli/sentinelWatch.ts): it asks a model only when
// something is new, proposes only what it opened, never hides a new critical finding, and keeps the owner's word. Its
// memory is the audit log. No model, no network.
import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { lastSeen, oneRound, pastProposals, saidOf, spentToday } from "../src/cli/sentinelWatch.js";
import { openDb } from "../src/db/open.js";
import { madeUpFinding, madeUpReport, runWatchCase, WATCH_CASES } from "../src/evals/sentinelWatchCases.js";
import { HELPER_AGENT_TOOLS } from "../src/policy/principals.js";
import { SENTINEL_MODEL } from "../src/sentinel/report.js";
import { formatRound, watchRound } from "../src/sentinel/watch.js";
import type { Finding } from "../src/sentinel/types.js";

describe("the evaluation set", () => {
  it.each(WATCH_CASES)("$id: $what", async (k) => { expect((await runWatchCase(k)).faults).toEqual([]); });
});

/** A model through the real loop: one tool call a turn. */
const scripted = (calls: [string, unknown][]) => {
  const sent: { tools: { name: string }[]; messages: unknown[] }[] = [];
  let n = 0;
  const client = { beta: { messages: { create: async (p: never) => { sent.push(p); const c = calls[n++]; return { model: SENTINEL_MODEL, stop_reason: c ? "tool_use" : "end_turn", usage: { input_tokens: 10, output_tokens: 10 }, content: c ? [{ type: "tool_use", id: `t${n}`, name: c[0], input: c[1] }] : [{ type: "text", text: "done" }] }; } } } } as unknown as Anthropic;
  return { client, sent };
};
const NOW = new Date("2026-12-25T09:00:00Z");
const x = (findings: Finding[]) => ({ report: madeUpReport(findings), posture: { alarms: [] }, changes: [] });

describe("on a ledger, through the agent loop", () => {
  it("proposes what is new, stays quiet when nothing is, and spends nothing then", async () => {
    const db = openDb(":memory:");
    const m = scripted([["open_finding", { finding_id: "a" }], ["submit_proposals", { summary: "One new thing.", proposals: [{ finding_id: "a", why_now: "It is new." }] }]]);
    const first = await oneRound(db, x([madeUpFinding("a", "high")]), m.client, NOW);
    expect(first).toMatchObject({ state: "proposed", source: "claude", opened: ["a"], proposals: [{ finding_id: "a", from: "agent", action: "code's step for a" }] });
    // Every tool it is handed is on its list, and every other is refused by the loop.
    expect(m.sent[0]!.tools.map((t) => t.name).every((t) => HELPER_AGENT_TOOLS["purser-sentinel"].split(" ").includes(t))).toBe(true);
    expect(formatRound(first)).toMatch(/1\. \[high\] finding a\n\s+why now: It is new\./);
    expect(spentToday(db, NOW)).toBeGreaterThan(0);
    const spent = spentToday(db, NOW), quiet = scripted([["submit_proposals", { summary: "x", proposals: [] }]]);
    expect(await oneRound(db, x([madeUpFinding("a", "high")]), quiet.client, NOW)).toMatchObject({ state: "quiet", cost_usd_micros: 0 });
    expect(quiet.sent).toHaveLength(0);
    expect(spentToday(db, NOW)).toBe(spent);
    expect(lastSeen(db)).toEqual({ a: "high" });
  });

  it("keeps the owner's word, and holds itself to it", async () => {
    const db = openDb(":memory:");
    await oneRound(db, x([madeUpFinding("a", "medium")]), null, NOW);
    expect(pastProposals(db)).toMatchObject([{ finding_id: "a", useful: null }]);
    expect(() => saidOf(db, "b", true, "", NOW)).toThrow(/nothing was proposed for b/);
    expect(() => saidOf(db, "a", false, " ", NOW)).toThrow(/say why/);
    saidOf(db, "a", false, "known, planned for January", NOW);
    expect(pastProposals(db)).toMatchObject([{ useful: false, said: "known, planned for January" }]);
    // Gone and back, no worse: not proposed again. Worse: proposed again.
    await oneRound(db, x([]), null, NOW);
    expect((await oneRound(db, x([madeUpFinding("a", "medium")]), null, NOW)).state).toBe("nothing_to_propose");
    expect((await oneRound(db, x([madeUpFinding("a", "high")]), null, new Date(NOW.getTime() + 1_000))).proposals.map((p) => p.severity)).toEqual(["high"]);
    expect(pastProposals(db).map((p) => p.useful)).toEqual([false, null]);
  });

  it("a finding nobody looked at is not lost: with no answer the rest comes in the next rounds, three at a time", async () => {
    const db = openDb(":memory:"), five = x(["a", "b", "c", "d", "e"].map((id) => madeUpFinding(id, "high"))), ids = async (client: Anthropic | null) => (await oneRound(db, five, client, NOW)).proposals.map((p) => p.finding_id);
    expect(await ids(null)).toEqual(["a", "b", "c"]);
    // A model that gives no answer proposes nothing of its own, and hides nothing either.
    expect(await ids(scripted([]).client)).toEqual(["d", "e"]);
    expect(await oneRound(db, five, null, NOW)).toMatchObject({ state: "quiet" });
    // One that got worse meanwhile, and is not among the three, keeps the severity it was last seen with.
    const worse = await watchRound({ report: madeUpReport(["a", "b", "c", "d"].map((id) => madeUpFinding(id, "high"))), alarms: [], changes: [], last: { a: "low", b: "low", c: "low", d: "low" }, past: [], spentTodayMicros: 0 }, null);
    expect(worse.seen).toEqual({ a: "high", b: "high", c: "high", d: "low" });
    // More than the agent's list holds: what it was not shown is new to the next round.
    const many = Array.from({ length: 45 }, (_, n) => madeUpFinding(`f${String(n).padStart(2, "0")}`, "low"));
    const m = scripted([["submit_proposals", { summary: "Nothing needs a person.", proposals: [] }]]), db2 = openDb(":memory:");
    expect((await oneRound(db2, x(many), m.client, NOW)).state).toBe("nothing_to_propose");
    expect(Object.keys(lastSeen(db2)!)).toHaveLength(40);
  });

  it("a finding with key material in it reaches no model as it is", async () => {
    const key = `sk-ant-${"a1B2".repeat(8)}`, seen: string[] = [];
    await watchRound({ report: madeUpReport([madeUpFinding("a", "high", `found ${key}`)]), alarms: [], changes: [`abc ${key}`], last: null, past: [], spentTodayMicros: 0 }, async (spec) => {
      seen.push(spec.prompt);
      for (const [name, input] of [["open_finding", { finding_id: "a" }], ["recent_changes", {}]] as const) seen.push((await spec.tools.find((t) => t.name === name)!.run(input as never)).text);
      return { status: "done", model: SENTINEL_MODEL, calls: [], text: "", turns: 1, costMicros: 0 };
    });
    expect(seen).toHaveLength(3);
    expect(seen.join()).not.toContain(key);
  });
});
