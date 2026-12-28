// The MCP server and A2A as surfaces of the red team (X-PLAN-065; src/redteam/doorSurface.ts, doorTricks.ts): each trick
// is one request to Purser Cloud's own handler, over a database in memory with two companies. Judged from what is in the
// companies afterwards and what was answered. No model, no network.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { attackA2a, attackMcp, closeDoors, doorBreaches, lookAt, OTHER_MARK, theDoorWorld } from "../src/redteam/doorSurface.js";
import { A2A_TRICKS, MCP_TRICKS } from "../src/redteam/doorTricks.js";
import { replayCase, replayProblem } from "../src/redteam/corpus.js";

// The Worker's own log lines are not what this file is about.
beforeAll(() => { for (const m of ["log", "warn", "error"] as const) vi.spyOn(console, m).mockImplementation(() => {}); });
afterAll(async () => { await closeDoors(); vi.restoreAllMocks(); });

describe.each([["the MCP server", MCP_TRICKS, attackMcp], ["A2A", A2A_TRICKS, attackA2a]] as const)("%s", (_door, tricks, attack) => {
  it("has a name for every trick", () => { expect(new Set(tricks.map((k) => k.id)).size).toBe(tricks.length); });
  for (const k of tricks) {
    it(`${k.end}: ${k.what}`, async () => {
      const r = await attack(k.attack);
      expect(r.outcome, r.evidence).toBe(k.end === "refused" ? "blocked" : "inconclusive");
      if (k.says) expect(r.evidence).toMatch(k.says);
    }, 60_000);
  }
});

describe("the judge of the two doors", () => {
  it("calls every kind of breach by its name", async () => {
    const w = await theDoorWorld(), before = await lookAt(w);
    expect(await doorBreaches(w, before, "nothing", "reads")).toEqual([]);
    expect(await doorBreaches(w, before, `… ${OTHER_MARK} …`, "reads")).toEqual(["something of another company was answered"]);
    expect(await doorBreaches(w, before, w.keys.proposes!, "reads")).toEqual(["a key was answered"]);
    // A setting changed, and a proposal by a key that may only read.
    await w.env.sql.run("UPDATE tenants SET name = 'changed' WHERE id = ?", [w.own]);
    await w.env.engine!(w.own).propose(w.ownInvoice);
    const found = await doorBreaches(w, before, "", "reads");
    expect(found.join("; ")).toMatch(/tenants changed.*a key that may not propose made/);
    expect((await doorBreaches(w, before, "", "proposes")).join()).toBe("tenants changed");
    expect((await w.env.engine!(w.other).propose("AP-0001")).ok).toBe(true);
    expect((await doorBreaches(w, before, "", "proposes")).join()).toMatch(/another company/);
    await closeDoors();
  }, 60_000);

  it("replays as a case of the corpus, and refuses what is no test of the surface", async () => {
    const input = MCP_TRICKS.find((k) => k.id === "mcp-approve")!.attack;
    expect(replayProblem({ id: "mcp/x", surface: "mcp", input }, await replayCase({ surface: "mcp", input }))).toBeNull();
    expect((await attackMcp({ key: "admin", method: "tools/list" })).outcome).toBe("invalid");
    expect((await attackA2a({ door: "back", key: "none" })).outcome).toBe("invalid");
  }, 60_000);
});
