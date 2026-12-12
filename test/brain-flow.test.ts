// The agents' flow (appliance/workstation/src/brain/flow.ts): every agent of the hub on its lane with what it does and
// may run; the money lane end to end with the money path's gates on its hand-offs, each gate's function real; live
// state, runs and findings in one timeline, newest first; the Cloud's decisions said to be out of reach, not drawn.
import { describe, expect, it } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { agentFlow, GATES } from "../appliance/workstation/src/brain/flow.js";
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

  it("says the Cloud's decisions are out of reach rather than drawing them; unknown shapes give an empty, valid flow", () => {
    expect(f.cloud.decisions).toBe("not readable here");
    const e = agentFlow({ agents: "x", audit: 5, security: null });
    expect(e.agents.length).toBe(NODES.length + 3);
    expect(e.agents.find((a) => a.id === "osagent")).toMatchObject({ lane: "assist", mind: "claude" });
    expect(e.events).toEqual([]);
    expect(e.sentence).toMatch(/none is running now/);
  });
});
