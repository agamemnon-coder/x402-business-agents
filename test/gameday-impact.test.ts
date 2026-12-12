// X-591-067: what a scenario affects, as a graph (src/gameday/impact.ts). It holds the graph to the code, the game days
// and the runbooks, and refuses a change that lets one more thing reach "money moves" with no control on the way.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { run } from "../src/cli/gameday.js";
import { SCENARIOS } from "../src/gameday/drill.js";
import { EDGES, impactFrom, impactOf, NODES, RESIDUAL, SCENARIO_TAKES, toMermaid } from "../src/gameday/impact.js";

describe("the scenario impact graph", () => {
  it("refuses a new path to money: from each single thing taken, money is reached unchecked only for the listed residual risks", () => {
    const takeable = NODES.filter((n) => n.kind !== "asset" && n.kind !== "outcome").map((n) => n.id);
    const reaching = takeable.filter((t) => impactFrom([t]).reaches_money_unchecked);
    expect(reaching.sort()).toEqual([...RESIDUAL].sort());
  });
  it("a scenario that is stopped says by which control: a prompt injection and a quantum break reach no money", () => {
    const pi = impactOf("prompt-injection");
    expect(pi.reaches_money_unchecked).toBe(false);
    expect(pi.stops.map((s) => s.control.fn)).toEqual(["PlannerInvoiceSchema"]);
    const q = impactOf("quantum-break");
    expect(q.reaches_money_unchecked).toBe(false);
    expect(q.stops.map((s) => s.control.invariant)).toEqual([1]);
    expect(impactOf("stolen-checkpoint-key")).toMatchObject({ reaches_money_unchecked: false, reaches: ["ledger"] });
    expect(impactOf("lost-passkey").reaches_money_unchecked).toBe(true); // the CFO's own authority: the runbook revokes it
  });
  it("every control names a function that is in its file", () => {
    for (const e of EDGES) if (e.stopped_by) {
      expect(existsSync(e.stopped_by.file), e.stopped_by.file).toBe(true);
      expect(readFileSync(e.stopped_by.file, "utf8"), `${e.stopped_by.fn} in ${e.stopped_by.file}`).toMatch(new RegExp(`\\b${e.stopped_by.fn}\\b`));
    }
  });
  it("every game day and every runbook has a scenario, and every scenario's runbook exists", () => {
    for (const s of SCENARIOS) expect(SCENARIO_TAKES[s], s).toBeDefined();
    const runbooks = readdirSync("docs/security/runbooks").map((f) => `docs/security/runbooks/${f}`);
    const named = new Set(Object.values(SCENARIO_TAKES).map((s) => s.runbook));
    for (const r of named) expect(runbooks, r).toContain(r);
    for (const r of runbooks.filter((f) => !/google-kms-signer|hardware-theft|mistaken-payment/.test(f))) expect(named.has(r), r).toBe(true);
  });
  it("every edge joins two nodes, and the drawing marks what is taken and reached", () => {
    const ids = new Set(NODES.map((n) => n.id));
    for (const e of EDGES) { expect(ids.has(e.from), e.from).toBe(true); expect(ids.has(e.to), e.to).toBe(true); }
    const m = toMermaid("cloudflare-takeover");
    expect(m).toMatch(/^flowchart LR/);
    expect(m).toContain('cloudflare["Cloudflare account"]:::taken');
    expect(m).toContain("stopped: beginExecution");
  });
  it("npm run gameday -- impact names the stops and refuses an unknown scenario", async () => {
    const out: string[] = [];
    expect(await run(["impact", "prompt-injection"], (l) => out.push(l))).toBe(0);
    expect(out[0]).toMatch(/money not reached/);
    expect(out.join("\n")).toMatch(/stopped at invoice>agents by PlannerInvoiceSchema/);
    expect(await run(["impact", "nope"], () => {})).toBe(2);
  });
});
