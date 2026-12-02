// npm run -s mcp:demo: Purser Cloud's MCP server for the demo company on stdio, for a coding agent opened in this
// repository (.mcp.json at the root starts it). It is the Worker's own /mcp handler (cloud/src/app.ts handle), the same
// one `npm run mcp:local` serves over HTTP, run in this process over SQLite in memory: each JSON-RPC line on stdin is
// POSTed to /mcp with the demo company's public, read-only token, and the answer is written as one line on stdout.
// No network, no key, no account: made-up data from a simulated month, test money. The demo token reads; it never
// proposes, approves or pays (docs/mcp.md, The safety model). stdout is the MCP channel, so every log line goes to stderr.

import { createHash, randomBytes } from "node:crypto";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { handle, type CloudEnv } from "../cloud/src/app.js";
import { DEMO_CONNECTOR_TOKEN } from "../cloud/src/auth.js";
import { dirBlobs, sqliteSql } from "../cloud/src/node.js";

console.log = console.info = (...a: unknown[]) => console.error(...a);

// Links in the answers name the address `npm run mcp:local` serves the same seeded demo company at.
const origin = "http://localhost:8787";
const env: CloudEnv = {
  sql: sqliteSql(":memory:"), blobs: dirBlobs(mkdtempSync(join(tmpdir(), "purser-mcp-stdio-"))), sessionSecret: randomBytes(32).toString("base64url"),
  adminTokenSha256: createHash("sha256").update(randomBytes(32)).digest("hex"), rpId: "localhost", origin,
  rate: { perMinute: 100_000, signInPerMinute: 1_000, failedAuthPerMinute: 1_000 },
  // Nothing the demo token can call reaches outside; refuse it outright should anything try.
  outbound: () => Promise.reject(new Error("purser mcp:demo makes no outside calls")),
};

const META = "io.modelcontextprotocol/";
/** The protocol version initialize agreed (legacy revisions); sent as MCP-Protocol-Version on the requests after it. */
let agreed: string | null = null;

type Rpc = { method?: unknown; params?: { name?: unknown; uri?: unknown; _meta?: Record<string, unknown> } };

/** The headers a Streamable HTTP client would send for this message (the 2026-07-28 revision mirrors the body). */
function headersFor(m: Rpc | null): Headers {
  const h = new Headers({ authorization: `Bearer ${DEMO_CONNECTOR_TOKEN}`, "content-type": "application/json", accept: "application/json, text/event-stream" });
  const v = m?.params?._meta?.[`${META}protocolVersion`];
  if (typeof v === "string") {
    h.set("mcp-protocol-version", v);
    if (typeof m!.method === "string") h.set("mcp-method", m!.method);
    const name = m!.method === "resources/read" ? m!.params?.uri : m!.params?.name;
    if (typeof name === "string") h.set("mcp-name", /^[\x20-\x7e]*$/.test(name) ? name : `=?base64?${Buffer.from(name).toString("base64")}?=`);
  } else if (agreed && m?.method !== "initialize") h.set("mcp-protocol-version", agreed);
  return h;
}

async function one(line: string): Promise<void> {
  if (!line.trim()) return;
  let m: Rpc | null = null;
  try { const p: unknown = JSON.parse(line); m = p && typeof p === "object" && !Array.isArray(p) ? (p as Rpc) : null; } catch { /* the server answers the parse error */ }
  const r = await handle(new Request(`${origin}/mcp`, { method: "POST", headers: headersFor(m), body: line }), env);
  const text = await r.text();
  if (r.status === 202 || !text) return;
  let body: unknown;
  try { body = JSON.parse(text); } catch { body = { jsonrpc: "2.0", id: null, error: { code: -32603, message: `HTTP ${r.status}: ${text.slice(0, 200)}` } }; }
  if (m?.method === "initialize") {
    const v = (body as { result?: { protocolVersion?: unknown } }).result?.protocolVersion;
    if (typeof v === "string") agreed = v;
  }
  process.stdout.write(`${JSON.stringify(body)}\n`);
}

// One message at a time, in order, as stdio requires; the process ends when its client closes stdin.
let queue = Promise.resolve();
createInterface({ input: process.stdin }).on("line", (line) => { queue = queue.then(() => one(line)).catch((e: unknown) => console.error(`mcp:demo: ${(e as Error).message}`)); })
  .on("close", () => { void queue.then(() => process.exit(0)); });
console.error("Purser MCP (demo company, read only, test money) on stdio");
