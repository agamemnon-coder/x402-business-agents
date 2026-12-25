// npm run -s mcp:firewall -- --upstream <url | "stdio command"> [--config firewall.json]
// Purser's approval firewall (docs/mcp-firewall.md) as an MCP server on stdio, in front of another finance MCP server:
//   --upstream https://bank.example/mcp      a Streamable HTTP server; a bearer token, if it needs one, comes from
//                                            PURSER_FIREWALL_UPSTREAM_TOKEN in the environment, never the command line
//   --upstream "npx -y some-bank-mcp"        a stdio server, started here; of this environment it gets PATH, HOME and the
//                                            like, and the names listed under "env" in --config, nothing else
//   --config firewall.json                   tool lists (read, money, payee, block), argument maps (terms), names to hand on (env)
// Held calls are filed in the runner's ledger (KIT11_DB), where the CFO approves them with a passkey as any payment.
// npm run -s mcp:firewall -- review|revoke --upstream <id> --by <name> --note "<what you checked>"
//   the owner's permission review of the upstream (P12-010, src/mcpFirewall/review.ts): due every 90 days, without it no
//   payment or payee call goes through; revoke cuts the upstream off until the next review. `status` says where it stands.
// stdout is the MCP channel, so every log line goes to stderr.

import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import type { FirewallConfig } from "../mcpFirewall/classify.js";
import { RUNNER_SECRETS } from "../ops/startGate.js";

export type UpstreamSpec = { kind: "http"; url: string } | { kind: "stdio"; command: string; args: string[] };

/** A command line split as a shell would for plain words and single or double quotes (no expansion, no escapes). */
function words(s: string): string[] {
  const out: string[] = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  for (let m = re.exec(s); m; m = re.exec(s)) out.push(m[1] ?? m[2] ?? m[3]!);
  return out;
}

export function parseFirewallArgs(argv: string[]): { upstream: UpstreamSpec; upstreamId: string; configPath: string | null } {
  const value = (flag: string) => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] ?? null : null; };
  const up = value("--upstream");
  if (!up || !up.trim()) throw new Error("--upstream <url or stdio command> is required");
  const configPath = value("--config");
  if (/^https?:\/\//i.test(up)) {
    const u = new URL(up);
    if (u.username || u.password || u.search) throw new Error("the upstream URL must not carry credentials or a query; put a token in PURSER_FIREWALL_UPSTREAM_TOKEN");
    return { upstream: { kind: "http", url: up }, upstreamId: up, configPath };
  }
  const [command, ...args] = words(up);
  return { upstream: { kind: "stdio", command: command!, args }, upstreamId: up, configPath };
}

const names = z.array(z.string().min(1)).optional();
const CONFIG = z.object({
  read: names, money: names, payee: names, block: names,
  env: z.array(z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,99}$/, "the name of one environment variable")).max(50).optional(),
  terms: z.record(z.string(), z.object({
    amount: z.string().optional(), currency: z.string().optional(), payee: z.union([z.string(), z.array(z.string())]).optional(),
    reference: z.string().optional(), amount_unit: z.enum(["major", "minor"]).optional(),
  }).strict()).optional(),
}).strict();

/** The owner's configuration file, parsed strictly: an unknown key is refused, not ignored. */
export function parseFirewallConfig(text: string): FirewallConfig & { env?: string[] } {
  return CONFIG.parse(JSON.parse(text)) as FirewallConfig & { env?: string[] };
}

/** What a program needs to start, on any system. No proxy setting (its URL can carry a password) and no NODE_OPTIONS. */
const TO_START = /^(PATH|HOME|USER|LOGNAME|SHELL|TERM|LANG|LANGUAGE|LC_[A-Z]+|TZ|TMPDIR|TMP|TEMP|XDG_(CONFIG|CACHE|DATA|STATE)_HOME|SYSTEMROOT|SYSTEMDRIVE|WINDIR|COMSPEC|PATHEXT|USERPROFILE|USERNAME|HOMEDRIVE|HOMEPATH|APPDATA|LOCALAPPDATA|PROGRAMDATA|PROGRAMFILES(\(X86\))?|PROCESSOR_ARCHITECTURE|NUMBER_OF_PROCESSORS)$/i;
/** Purser's own settings and keys never reach a third-party MCP server's process, listed or not. */
const PURSER_OWN = /^(KIT11_|PURSER_|AIRWALLEX_|METAL_|ALTA_|ANTHROPIC_|CLAUDE_|T0_|AIRI_|ICC_|HUB_|ERP_|BYOK_)/i;
/**
 * The environment a stdio upstream starts with: TO_START and `listed`, the names the owner put under "env". An allow-list
 * (24 Dec 2026): a secret nobody thought of here, or one added later, does not pass.
 */
export function upstreamEnv(env: NodeJS.ProcessEnv, listed: readonly string[] = []): Record<string, string> {
  const own = listed.find((n) => PURSER_OWN.test(n) || (RUNNER_SECRETS as readonly string[]).includes(n.toUpperCase()));
  if (own) throw new Error(`${own} is one of Purser's own settings: it is never handed to another MCP server; give that server a key of its own under another name`);
  return Object.fromEntries(Object.entries(env).filter((e): e is [string, string] => typeof e[1] === "string" && (TO_START.test(e[0]) || listed.includes(e[0]))));
}

/** review, revoke or status: the owner's permission review of an upstream (no MCP connection is made). */
async function reviewCommand(cmd: "review" | "revoke" | "status", argv: string[]): Promise<void> {
  const value = (flag: string) => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] ?? "" : ""; };
  const { upstreamId } = parseFirewallArgs(argv);
  const [{ openDb }, { reviewState, reviewUpstream, revokeUpstream }] = await Promise.all([import("../db/open.js"), import("../mcpFirewall/review.js")]);
  const db = openDb();
  try {
    if (cmd === "review") { const r = reviewUpstream(db, upstreamId, { by: value("--by"), note: value("--note") }); console.error(`reviewed  ${r.tools} pinned tool(s); next review due ${r.due.slice(0, 10)}`); }
    if (cmd === "revoke") { revokeUpstream(db, upstreamId, { by: value("--by"), note: value("--note") }); console.error("revoked   every call to this upstream is refused until the next review"); }
    const st = reviewState(db, upstreamId, new Date());
    console.error(`status    ${st.state}${st.due ? `, due ${st.due.slice(0, 10)}` : ""}`);
  } finally { db.close(); }
}

async function main(): Promise<void> {
  console.log = console.info = (...a: unknown[]) => console.error(...a);
  const sub = process.argv[2];
  if (sub === "review" || sub === "revoke" || sub === "status") return reviewCommand(sub, process.argv.slice(3));
  const { upstream, upstreamId, configPath } = parseFirewallArgs(process.argv.slice(2));
  const { env: listed = [], ...config } = configPath ? parseFirewallConfig(readFileSync(configPath, "utf8")) : {};
  const [{ Client }, { StdioServerTransport }, { openDb }, { firewallServer, upstreamLabel }] = await Promise.all([
    import("@modelcontextprotocol/sdk/client/index.js"), import("@modelcontextprotocol/sdk/server/stdio.js"),
    import("../db/open.js"), import("../mcpFirewall/firewall.js"),
  ]);
  const client = new Client({ name: "purser-mcp-firewall", version: "1.0.0" });
  if (upstream.kind === "http") {
    const { StreamableHTTPClientTransport } = await import("@modelcontextprotocol/sdk/client/streamableHttp.js");
    const token = process.env.PURSER_FIREWALL_UPSTREAM_TOKEN;
    await client.connect(new StreamableHTTPClientTransport(new URL(upstream.url), token ? { requestInit: { headers: { authorization: `Bearer ${token}` } } } : undefined));
  } else {
    const { StdioClientTransport } = await import("@modelcontextprotocol/sdk/client/stdio.js");
    const env = upstreamEnv(process.env, listed);
    const unset = listed.filter((n) => env[n] === undefined);
    console.error(`mcp firewall: the upstream starts with ${listed.length ? `these of your settings: ${listed.join(", ")}${unset.length ? ` (not set: ${unset.join(", ")})` : ""}` : "none of your settings; name what it needs under \"env\" in --config"}`);
    await client.connect(new StdioClientTransport({ command: upstream.command, args: upstream.args, env, stderr: "inherit" }));
  }
  const db = openDb();
  await firewallServer({ db, upstream: client, upstreamId, config }).connect(new StdioServerTransport());
  // When the AI client goes, the upstream goes too (a stdio upstream is this process's child).
  process.stdin.once("end", () => { void client.close().finally(() => { db.close(); process.exit(0); }); });
  console.error(`mcp firewall: guarding ${upstreamLabel(upstreamId)} on stdio; held calls go to the ledger for the CFO's passkey`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e: unknown) => { console.error(`mcp firewall: ${e instanceof Error ? e.message : String(e)}`); process.exit(1); });
}
