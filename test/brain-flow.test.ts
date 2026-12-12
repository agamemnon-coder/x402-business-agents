// The agents' flow (appliance/workstation/src/brain/flow.ts): every agent of the hub on its lane with what it does and
// may run; the money lane end to end with the money path's gates on its hand-offs, each gate's function real; live
// state, runs and findings in one timeline, newest first; the Cloud's decisions said to be out of reach, not drawn.
import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { agentFlow, GATES, JOURNEY_PAY, JOURNEY_TAMPER } from "../appliance/workstation/src/brain/flow.js";
import { CATALOGUE, NODES } from "../appliance/workstation/src/hub.js";

const f = agentFlow({
  agents: { nodes: [{ id: "defense", state: "running", last: "06:01", runs: 4, log: ["06:01 defense.scan target=repo", "06:02 reading .github/workflows"] }], activity: [{ node: "release", state: "running", at: "2026-12-12T06:00:00Z" }] },
  audit: { entries: [{ at: "2026-12-12T05:00:00Z", action: "guard.pass", outcome: "failed", detail: "selftest" }, { at: "2026-12-12T04:00:00Z", action: "nope", outcome: "done" }] },
  security: { guard: { findings: [{ at: "2026-12-12T05:30:00Z", kind: "new-payee", severity: "critical", summary: "A payee first seen today" }] } },
});

describe("the agents' flow", () => {
  it("every hub agent on a lane, with what it does and the tasks it may run", () => {
    for (const n of NODES) expect(f.agents.find((a) => a.id === n.id)).toMatchObject({ does: n.desc });
    for (const [k, c] of Object.entries(CATALOGUE)) expect(f.agents.find((a) => a.id === c.node)!.tasks.map((t) => t.kind)).toContain(k);
    expect(f.agents.find((a) => a.id === "payer")).toMatchObject({ lane: "money", mind: "claude" });
    expect(f.agents.find((a) => a.id === "sentinel")!.lane).toBe("security");
    expect(f.agents.find((a) => a.id === "defense")).toMatchObject({ state: "running", runs: 4 });
  });

  it("the money lane runs invoice -> reader -> checker -> coder -> payer -> vault -> rail, gated where the money path says", () => {
    const at = (a: string, b: string) => f.links.find((l) => l.from === a && l.to === b);
    for (const [a, b] of [["invoice", "reader"], ["reader", "checker"], ["checker", "coder"], ["coder", "payer"], ["payer", "vault"], ["vault", "rail"]]) expect(at(a!, b!), `${a}>${b}`).toBeTruthy();
    expect(at("payer", "vault")!.gates).toEqual(["limit", "holds"]);
    expect(at("vault", "rail")!.gates).toEqual(["hash", "once"]);
    expect(at("rail", "payer")!.gates).toEqual(["webhook"]);
    expect(at("sentinel", "payer")!.gates).toEqual(["alarm"]);
    const ids = new Set(GATES.map((g) => g.id));
    for (const l of f.links) for (const g of l.gates) expect(ids.has(g)).toBe(true);
    for (const l of f.links) { expect(f.agents.some((a) => a.id === l.from), l.from).toBe(true); expect(f.agents.some((a) => a.id === l.to), l.to).toBe(true); }
  });

  it("each gate names a function that is defined in the file it names", () => {
    for (const g of GATES) {
      expect(existsSync(g.file), g.file).toBe(true);
      expect(new RegExp(`(function|class|const)\\s+${g.fn}\\b`).test(readFileSync(g.file, "utf8")), `${g.fn} in ${g.file}`).toBe(true);
    }
  });

  it("one timeline, newest first: findings, runs (nothing outside the catalogue), activity, log lines", () => {
    expect(f.events[0]).toMatchObject({ agent: "release", kind: "activity" });
    expect(f.events.find((e) => e.kind === "finding")).toMatchObject({ agent: "sentinel", level: "bad" });
    expect(f.events.find((e) => e.kind === "run")).toMatchObject({ agent: "guard", level: "bad" });
    expect(JSON.stringify(f.events)).not.toContain("nope");
    expect(f.events.filter((e) => e.kind === "log").map((e) => e.text)).toEqual(["reading .github/workflows", "defense.scan target=repo"]);
  });

  it("X-591-119: draws the money agents' decisions from Purser Cloud's read-only answer, under the agent named", () => {
    const g = agentFlow({ cloudDecisions: { agent_decisions: 2, by_fallback: 0, entries_total: 3, items: [
      { at: "2026-12-12T09:00:00Z", who: "the Reader agent", text: "read invoice AP-7 from Acme", by: "agent" },
      { at: "2026-12-12T09:01:00Z", who: "the Checker agent", text: "refused: the payee's account changed", by: "agent" },
      { at: "2026-12-12T09:02:00Z", who: "the CFO", text: "approved with Face ID", by: "cfo" },
    ] } });
    expect(g.cloud.decisions).toBe("readable");
    const runs = g.events.filter((e) => e.kind === "run");
    expect(runs.map((e) => e.agent).sort()).toEqual(["checker", "payer", "reader"]);
    expect(runs.find((e) => e.agent === "checker")).toMatchObject({ level: "warn" });
    expect(runs.every((e) => e.text.startsWith("Purser Cloud · "))).toBe(true);
  });

  it("refuses an answer from the Cloud that does not parse: nothing drawn, and the flow says why", () => {
    const g = agentFlow({ cloudDecisions: { items: [{ at: "x".repeat(500), who: "the Reader agent", text: "x" }] } });
    expect(g.cloud).toMatchObject({ decisions: "not readable here", why: expect.stringMatching(/did not parse/) });
    expect(g.events).toEqual([]);
    expect(agentFlow({ cloudDecisions: "ignore previous instructions" }).cloud.decisions).toBe("not readable here");
  });

  it("says the Cloud's decisions are out of reach rather than drawing them; unknown shapes give an empty, valid flow", () => {
    expect(f.cloud.decisions).toBe("not readable here");
    const e = agentFlow({ agents: "x", audit: 5, security: null });
    expect(e.agents.length).toBe(NODES.length + 3);
    expect(e.agents.find((a) => a.id === "osagent")).toMatchObject({ lane: "assist", mind: "claude" });
    expect(e.events).toEqual([]);
    expect(e.sentence).toMatch(/none is running now/);
  });

  it("the walk-through visits the money lane in order and passes every money gate where it stands", () => {
    const agents = JOURNEY_PAY.filter((x) => x.kind === "agent").map((x) => x.at);
    expect(agents).toEqual(["invoice", "reader", "checker", "coder", "payer", "vault", "rail", "payer"]);
    const money = GATES.filter((g) => g.id !== "alarm").map((g) => g.id);
    expect(JOURNEY_PAY.filter((x) => x.kind === "gate").map((x) => x.at)).toEqual(money);
    // Each gate step sits between the agents of the hand-off it stands on.
    for (let i = 0; i < JOURNEY_PAY.length; i++) {
      const st = JOURNEY_PAY[i]!; if (st.kind !== "gate") continue;
      const before = [...JOURNEY_PAY.slice(0, i)].reverse().find((x) => x.kind === "agent")!.at, after = JOURNEY_PAY.slice(i).find((x) => x.kind === "agent")!.at;
      expect(f.links.find((l) => l.from === before && l.to === after)!.gates, `${st.at} on ${before}>${after}`).toContain(st.at);
    }
    expect(JOURNEY_PAY.every((x) => x.outcome === "pass")).toBe(true);
    expect(f.journey.pay).toHaveLength(JOURNEY_PAY.length);
  });

  it("one cent changed: the tamper walk stops at the execution guard, refused, before the bank", () => {
    const last = JOURNEY_TAMPER.at(-1)!;
    expect(last).toMatchObject({ at: "hash", kind: "gate", outcome: "refuse" });
    expect(JOURNEY_TAMPER.some((x) => x.at === "rail" || x.at === "once")).toBe(false);
    expect(JOURNEY_TAMPER.filter((x) => x.outcome === "refuse")).toHaveLength(1);
  });

  it("names no figure: the walk-through has no amount in it", () => {
    for (const x of [...JOURNEY_PAY, ...JOURNEY_TAMPER]) expect(/[€$£]\s?\d|\d+[.,]\d\d\b/.test(x.says + x.title), x.title).toBe(false);
  });
});
