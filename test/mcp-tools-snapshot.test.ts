// The MCP tools' contract, held still within a major version (30 Nov): the name, input schema and output schema of every
// tool tools/list can show (the proposing token's list, which holds the reading token's too), as committed in
// fixtures/mcp-tools/schemas.json with the major version they belong to. A client written against 1.x keeps working
// through 1.y: any change to a tool's schemas (a tool added, removed or renamed included) fails here unless the major
// version in server.json (the MCP Registry entry, which follows package.json) moved past the snapshot's. Then, and only
// then, write the new snapshot: UPDATE_MCP_SNAPSHOT=1 npx vitest run test/mcp-tools-snapshot.test.ts
import { readFileSync, writeFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Caller } from "../cloud/src/auth.js";
import { toolsFor } from "../cloud/src/claude/mcp.js";

const SNAPSHOT = "fixtures/mcp-tools/schemas.json";
type Snapshot = { major: number; tools: { name: string; inputSchema: unknown; outputSchema: unknown }[] };

const major = Number((JSON.parse(readFileSync("server.json", "utf8")) as { version: string }).version.split(".")[0]);
const now = (): Snapshot => ({
  major,
  tools: toolsFor({ purpose: "claude-propose" } as unknown as Caller).map((t) => ({ name: t.name, inputSchema: t.inputSchema, outputSchema: t.outputSchema })),
});
/** JSON with sorted keys, so the snapshot compares by content, not by key order. */
const stable = (v: unknown): unknown => (Array.isArray(v) ? v.map(stable) : v && typeof v === "object" ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => a.localeCompare(b)).map(([k, x]) => [k, stable(x)])) : v);

describe("the MCP tools' input and output schemas", () => {
  const current = now();
  if (process.env.UPDATE_MCP_SNAPSHOT === "1") {
    it("writes the snapshot, only for a new major version", () => {
      const old = JSON.parse(readFileSync(SNAPSHOT, "utf8")) as Snapshot;
      if (old.tools.length && current.major <= old.major && JSON.stringify(stable(old.tools)) !== JSON.stringify(stable(current.tools))) {
        throw new Error(`the tools' schemas changed within major version ${old.major}: a change for MCP clients needs a new major version in server.json and package.json first`);
      }
      writeFileSync(SNAPSHOT, `${JSON.stringify(stable(current), null, 2)}\n`);
    });
    return;
  }

  it("are the snapshot's, or the major version moved past it", () => {
    const old = JSON.parse(readFileSync(SNAPSHOT, "utf8")) as Snapshot;
    expect(old.tools.length).toBeGreaterThanOrEqual(17);
    if (current.major > old.major) {
      throw new Error(`major version ${current.major} after the snapshot's ${old.major}: write the new snapshot (UPDATE_MCP_SNAPSHOT=1 npx vitest run ${"test/mcp-tools-snapshot.test.ts"}) and say what changed in CHANGELOG.md`);
    }
    expect(current.major).toBe(old.major);
    // Tool by tool, so a failure names the tool whose schema moved.
    expect(current.tools.map((t) => t.name)).toEqual(old.tools.map((t) => t.name));
    for (const t of current.tools) {
      const was = old.tools.find((x) => x.name === t.name)!;
      expect({ tool: t.name, inputSchema: stable(t.inputSchema) }).toEqual({ tool: t.name, inputSchema: stable(was.inputSchema) });
      expect({ tool: t.name, outputSchema: stable(t.outputSchema) }).toEqual({ tool: t.name, outputSchema: stable(was.outputSchema) });
    }
  });

  it("the snapshot itself is sorted JSON with a major version, as the update writes it", () => {
    const text = readFileSync(SNAPSHOT, "utf8");
    const old = JSON.parse(text) as Snapshot;
    expect(Number.isInteger(old.major) && old.major >= 1).toBe(true);
    expect(text).toBe(`${JSON.stringify(stable(old), null, 2)}\n`);
  });
});
