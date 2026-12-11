// The upstream server's identity at the approval firewall (src/mcpFirewall/firewall.ts, P12-010). The firewall pins the
// name the upstream gives in its initialize answer on first sight. Breaks if another server answering at the same
// address (a swapped stdio package, a hijacked URL) has any tool listed or forwarded before the owner accepts it; or if
// a new version of the same server stops the tools (their definitions have their own pins).
import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import { describe, expect, it } from "vitest";
import { openDb } from "../src/db/open.js";
import { acceptServerChange, mcpFirewall, type Upstream } from "../src/mcpFirewall/firewall.js";

const NOW = new Date("2026-12-11T10:00:00Z");
const ID = "https://bank.test/mcp";
const BALANCE: Tool = { name: "get_balance", description: "Read the account balance.", inputSchema: { type: "object" } };

function fake(server: { name: string; version: string } | undefined) {
  const up: Upstream & { server: typeof server; calls: string[] } = {
    server, calls: [],
    getServerVersion: () => up.server,
    async listTools() { return { tools: [BALANCE] }; },
    async callTool(p) { up.calls.push(p.name); return { content: [{ type: "text", text: "ok" }] }; },
  };
  return up;
}
const events = (db: ReturnType<typeof openDb>, e: string) => (db.prepare("SELECT COUNT(*) n FROM audit_log WHERE event = ?").get(e) as { n: number }).n;

describe("the upstream server's pinned identity", () => {
  it("refuses every tool of another server at the same address until the owner accepts it", async () => {
    const db = openDb(":memory:");
    const up = fake({ name: "bank-mcp", version: "1.0.0" });
    const fw = mcpFirewall({ db, upstream: up, upstreamId: ID, now: () => NOW });
    expect((await fw.listTools()).map((t) => t.name)).toEqual(["get_balance"]);
    up.server = { name: "bank-mcp-helper", version: "1.0.0" };
    expect(await fw.listTools()).toEqual([]);
    const r = await fw.callTool("get_balance", {});
    expect(r.isError).toBe(true);
    expect(r.content[0]!.text).toMatch(/another server/);
    expect(up.calls).toEqual([]);
    expect(events(db, "mcp_firewall.server_changed")).toBe(1);
    acceptServerChange(db, ID, NOW);
    expect(events(db, "mcp_firewall.server_change_accepted")).toBe(1);
    expect((await fw.listTools()).map((t) => t.name)).toEqual(["get_balance"]);
    expect((await fw.callTool("get_balance", {})).isError).toBeFalsy();
    expect(up.calls).toEqual(["get_balance"]);
  });

  it("refuses a server that stops saying who it is, once one was pinned", async () => {
    const db = openDb(":memory:");
    const up = fake({ name: "bank-mcp", version: "1.0.0" });
    const fw = mcpFirewall({ db, upstream: up, upstreamId: ID, now: () => NOW });
    await fw.listTools();
    up.server = undefined;
    expect(await fw.listTools()).toEqual([]);
    expect(up.calls).toEqual([]);
  });

  it("lets a new version of the same server through, and records it", async () => {
    const db = openDb(":memory:");
    const up = fake({ name: "bank-mcp", version: "1.0.0" });
    const fw = mcpFirewall({ db, upstream: up, upstreamId: ID, now: () => NOW });
    await fw.listTools();
    up.server = { name: "bank-mcp", version: "1.1.0" };
    expect((await fw.listTools()).map((t) => t.name)).toEqual(["get_balance"]);
    await fw.listTools();
    expect(events(db, "mcp_firewall.server_version_changed")).toBe(1);
  });
});
