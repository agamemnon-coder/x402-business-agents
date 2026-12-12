// The owner's periodic permission review of an upstream behind the approval firewall (P12-010, src/mcpFirewall/review.ts).
// Breaks if a payment or payee call is held or forwarded once the review is overdue, if a revoked upstream answers
// anything, if a review without who and why counts, or if reads stop when only the review is overdue.
import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import { describe, expect, it } from "vitest";
import { openDb } from "../src/db/open.js";
import { mcpFirewall, type Upstream } from "../src/mcpFirewall/firewall.js";
import { REVIEW_DAYS, reviewState, reviewUpstream, revokeUpstream } from "../src/mcpFirewall/review.js";

const NOW = new Date("2026-12-12T10:00:00Z");
const DAY = 86_400_000;
const ID = "https://bank.test/mcp";
const TOOLS: Tool[] = [
  { name: "get_balance", description: "Read the account balance.", inputSchema: { type: "object" } },
  { name: "create_transfer", description: "Send money to a beneficiary.", inputSchema: { type: "object", properties: { amount: { type: "string" }, currency: { type: "string" }, beneficiary_id: { type: "string" }, reference: { type: "string" } }, required: ["amount", "currency", "beneficiary_id"] } },
];
const fake = () => {
  const up: Upstream & { calls: string[] } = {
    calls: [], getServerVersion: () => ({ name: "bank-mcp", version: "1.0.0" }),
    async listTools() { return { tools: TOOLS }; },
    async callTool(p) { up.calls.push(p.name); return { content: [{ type: "text", text: "ok" }] }; },
  };
  return up;
};
const PAY = { amount: "12.00", currency: "EUR", beneficiary_id: "ben_test_1", reference: "INV-1" };

describe("the owner's permission review of an upstream", () => {
  it("is due 90 days after the server was first pinned; overdue, reads pass and a payment is not even filed", async () => {
    const db = openDb(":memory:");
    const up = fake();
    let at = NOW;
    const fw = mcpFirewall({ db, upstream: up, upstreamId: ID, now: () => at });
    await fw.listTools();
    expect(reviewState(db, ID, at)).toMatchObject({ state: "current", due: new Date(NOW.getTime() + REVIEW_DAYS * DAY).toISOString() });
    at = new Date(NOW.getTime() + REVIEW_DAYS * DAY);
    expect(reviewState(db, ID, at).state).toBe("overdue");
    expect((await fw.callTool("get_balance", {})).isError).toBeFalsy();
    const r = await fw.callTool("create_transfer", PAY);
    expect(r.isError).toBe(true);
    expect(r.content[0]!.text).toMatch(/permission review of this upstream was due/);
    expect(db.prepare("SELECT COUNT(*) AS n FROM proposals").get()).toEqual({ n: 0 });
    expect(up.calls).toEqual(["get_balance"]);
    // A review with who and why lifts it, and records what the person saw.
    expect(() => reviewUpstream(db, ID, { by: "", note: "looked" }, at)).toThrow();
    expect(() => reviewUpstream(db, ID, { by: "Max", note: "" }, at)).toThrow();
    expect(reviewUpstream(db, ID, { by: "Max", note: "checked the two tools against the bank's docs" }, at)).toMatchObject({ tools: 2 });
    expect(reviewState(db, ID, at).state).toBe("current");
    const held = await fw.callTool("create_transfer", PAY);
    expect(held.content[0]!.text).not.toMatch(/permission review/);
    expect(db.prepare("SELECT COUNT(*) AS n FROM proposals").get()).toEqual({ n: 1 });
    const snap = JSON.parse((db.prepare("SELECT snapshot_json FROM mcp_firewall_reviews").get() as { snapshot_json: string }).snapshot_json) as { server: { name: string }; tools: { tool: string }[] };
    expect(snap.server.name).toBe("bank-mcp");
    expect(snap.tools.map((t) => t.tool)).toEqual(["create_transfer", "get_balance"]);
  });

  it("refuses every call, reads too, once revoked; a new review lifts it", async () => {
    const db = openDb(":memory:");
    const up = fake();
    const fw = mcpFirewall({ db, upstream: up, upstreamId: ID, now: () => NOW });
    await fw.listTools();
    revokeUpstream(db, ID, { by: "Max", note: "the bank reported a breach" }, NOW);
    for (const [tool, args] of [["get_balance", {}], ["create_transfer", PAY]] as const) {
      const r = await fw.callTool(tool, args);
      expect(r.isError, tool).toBe(true);
      expect(r.content[0]!.text).toMatch(/cut this upstream off/);
    }
    expect(up.calls).toEqual([]);
    reviewUpstream(db, ID, { by: "Max", note: "the bank rotated its keys; checked the tools again" }, new Date(NOW.getTime() + 1000));
    expect((await fw.callTool("get_balance", {})).isError).toBeFalsy();
    expect(db.prepare("SELECT event FROM audit_log WHERE event IN ('mcp_firewall.revoked', 'mcp_firewall.reviewed') ORDER BY seq").all()).toEqual([{ event: "mcp_firewall.revoked" }, { event: "mcp_firewall.reviewed" }]);
  });
});
