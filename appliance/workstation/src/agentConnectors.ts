// The army's model and agent connectors (ROADMAP-AGENTS P3 512 to 601): Claude, Grok (the xAI API) and Turnstone, each
// a typed registry entry with explicit scopes that only read, each OFF until the owner turns it on through the gate
// (PIN and key over exactly "connectors.enable" for that one connector, gated.ts Outward). Turning one off only takes
// away, so it needs no gate, like pausing an agent (agentControl.ts).
//
//   - Claude: the sealed key that exists (claude.ts, purser-claude); requests carry no tools.
//   - Grok: the xAI key sealed the same way (sealSecret, purser-grok), injected for one process only. xAI's remote MCP
//     tools have xAI's servers call the MCP server, and xAI's docs say `require_approval` is not supported there, so a
//     person cannot be asked before a tool runs: only servers whose every tool is read only may be given to Grok, and
//     always with an explicit `allowed_tools` list (an empty list there allows every tool).
//   - Turnstone (Crow Inc., myturnstone.ai): the owner pastes the app's hosted MCP link (Settings, MCP and webhooks,
//     Copy MCP link); the link is a credential, so it is sealed (purser-turnstone) and only its host is ever shown.
//     Turnstone may read Purser only through the read-only MCP surface below; what comes back is untrusted data.
//
// Fail closed: a state file that exists but does not parse reads as "every connector off". The state lives in the
// gate's directory (CONNECTOR_STATE_FILE) so no program running as the owner can turn one on by editing it.
import { existsSync, readFileSync } from "node:fs";
import { z } from "zod";
import { type Run, sealSecret } from "./claude.js";
import { forbiddenWords } from "./agentRegistry.js";

export const CONNECTOR_IDS = ["claude", "grok", "turnstone"] as const;
export type ConnectorId = (typeof CONNECTOR_IDS)[number];
export const CONNECTOR_SCHEMA = "purser.connectors/v1";
export const CONNECTOR_STATE_FILE = "/var/lib/purser-gate/connectors.json";

/**
 * Purser's read-only MCP surface: the books server's reading tools (cloud/src/claude/mcp.ts READ_TOOLS, every one
 * read only) and Purser Brain's reading tools (src/brain/mcp.ts). Not here, by design: propose_invoice_payment,
 * submit_invoice, brain_remember, brain_link, or anything that drafts, sends or writes.
 */
export const PURSER_READ_ONLY_MCP = [
  "company_overview", "list_invoices", "get_invoice", "list_transactions", "books_report", "agent_decisions", "what_needs_attention", "cash_position",
  "pending_approvals", "cfo_policy", "spend_breakdown", "vat_summary", "payment_audit_trail", "explain_payment", "route_money_out",
  "brain_recall", "brain_note", "brain_overview", "brain_contradictions",
] as const;

const Scopes = z.strictObject({
  /** What the connector may read, named. */
  reads: z.array(z.string().min(3).max(80)).min(1).max(40),
  /** What it may write: nothing, for every connector. A non-empty list does not parse. */
  writes: z.tuple([]),
});
export const Connector = z.strictObject({
  id: z.enum(CONNECTOR_IDS),
  name: z.string().min(2).max(40),
  provider: z.string().min(2).max(80),
  /** The sealed credential's name (systemd-creds, TPM), never its value. */
  credential: z.enum(["purser-claude", "purser-grok", "purser-turnstone"]),
  /** Hosts Purser reaches for it; Turnstone's host comes from the pasted link. */
  hosts: z.array(z.string().regex(/^([a-z0-9-]+\.)+[a-z]{2,24}$/)).max(4),
  direction: z.enum(["purser_calls_it", "it_reads_purser"]),
  scopes: Scopes,
  /** MCP servers it may be given: none, or read-only ones only (Grok, Turnstone). */
  mcp: z.enum(["none", "read_only_servers"]),
  notes: z.string().max(300),
});
export type Connector = z.infer<typeof Connector>;

export const CONNECTORS: readonly Connector[] = [
  { id: "claude", name: "Claude", provider: "Anthropic", credential: "purser-claude", hosts: ["api.anthropic.com"], direction: "purser_calls_it", scopes: { reads: ["models.list", "messages.create without tools (state and notes as data)"], writes: [] }, mcp: "none", notes: "The key exists and is sealed (Settings, Claude); the model is the owner's choice." },
  { id: "grok", name: "Grok", provider: "xAI", credential: "purser-grok", hosts: ["api.x.ai", "api.grok.com"], direction: "purser_calls_it", scopes: { reads: ["responses.create through Purser's own loop", "remote MCP: read-only servers only, allowed_tools explicit"], writes: [] }, mcp: "read_only_servers", notes: "require_approval is not supported on xAI's remote MCP, so only read-only servers; never on the approval path." },
  { id: "turnstone", name: "Turnstone", provider: "Crow Inc. (myturnstone.ai)", credential: "purser-turnstone", hosts: [], direction: "it_reads_purser", scopes: { reads: [...PURSER_READ_ONLY_MCP], writes: [] }, mcp: "read_only_servers", notes: "The pasted MCP link is sealed; Turnstone reads Purser only through the read-only MCP surface and never gets a Purser key." },
].map((c) => Connector.parse(c));
export const connector = (id: ConnectorId): Connector => CONNECTORS.find((c) => c.id === id)!;

// ---------------------------------------------------------------------------------------------------------------
// On and off

const Who = z.enum(["operator", "approver", "auditor", "system"]);
const On = z.strictObject({ at: z.string().datetime(), by: Who, host: z.string().max(253).nullable() });
export const ConnectorState = z.strictObject({ schema: z.literal(CONNECTOR_SCHEMA), on: z.partialRecord(z.enum(CONNECTOR_IDS), On) });
export type ConnectorState = z.infer<typeof ConnectorState>;
export const ALL_OFF: ConnectorState = { schema: CONNECTOR_SCHEMA, on: {} };

export function loadConnectors(file: string): ConnectorState {
  if (!existsSync(file)) return ALL_OFF;
  try { return ConnectorState.parse(JSON.parse(readFileSync(file, "utf8"))); } catch { return ALL_OFF; }
}

/** The action the gate confirms on its secure screen to turn one connector on. */
export const EnableAction = z.strictObject({ kind: z.literal("connectors.enable"), connector: z.enum(CONNECTOR_IDS) });
export type EnableAction = z.infer<typeof EnableAction>;
export type ConnectorAuthorize = (a: EnableAction) => Promise<{ ok: true } | { ok: false; code?: string; reason: string }> | { ok: true } | { ok: false; code?: string; reason: string };

/** Turn one connector on, only after the gate said yes to exactly that. Nothing changes on a refusal or a throw. */
export async function turnOn(s: ConnectorState, id: unknown, authorize: ConnectorAuthorize, o: { now: Date; by?: z.infer<typeof Who>; host?: string | null }): Promise<{ ok: true; state: ConnectorState } | { ok: false; code: string; reason: string; state: ConnectorState }> {
  const c = z.enum(CONNECTOR_IDS).safeParse(id);
  if (!c.success) return { ok: false, code: "unknown", reason: "not a connector Purser knows: claude, grok or turnstone", state: s };
  let g: Awaited<ReturnType<ConnectorAuthorize>>;
  try { g = await authorize({ kind: "connectors.enable", connector: c.data }); } catch { g = { ok: false, code: "gate", reason: "the gate did not answer" }; }
  if (!g.ok) return { ok: false, code: g.code ?? "gate", reason: g.reason, state: s };
  return { ok: true, state: markOn(s, c.data, o.now, o.by ?? "operator", o.host ?? null) };
}
/** The state with one connector on. Pure; only the gate calls it after its PIN and key (and turnOn, after the gate's yes). */
export function markOn(s: ConnectorState, id: ConnectorId, now: Date, by: z.infer<typeof Who> = "operator", host: string | null = null): ConnectorState {
  return { ...s, on: { ...s.on, [id]: { at: now.toISOString(), by, host } } };
}
/** Turn one connector (or all) off: always allowed, it only takes away. */
export function turnOff(s: ConnectorState, id: ConnectorId | "all"): ConnectorState {
  if (id === "all") return ALL_OFF;
  const on = { ...s.on }; delete on[id];
  return { ...s, on };
}
/** True when `next` turns nothing on that `prev` had off: the only states the gate writes without the PIN and key. */
export function onlyNarrows(prev: ConnectorState, next: ConnectorState): boolean {
  return Object.keys(next.on).every((k) => Object.prototype.hasOwnProperty.call(prev.on, k));
}
export function mayUse(s: ConnectorState, id: ConnectorId): { ok: true } | { ok: false; code: "off"; reason: string } {
  return s.on[id] ? { ok: true } : { ok: false, code: "off", reason: `${connector(id).name} is off: the owner turns it on with the PIN and key` };
}

// ---------------------------------------------------------------------------------------------------------------
// Grok and remote MCP: read-only servers only

/** Verbs a read-only tool's name never carries (besides the money words of forbiddenWords). */
const WRITE_VERBS = ["create", "update", "delete", "remove", "write", "send", "post", "publish", "submit", "propose", "remember", "link", "set", "put", "patch", "insert", "upload", "move", "merge", "push", "commit", "deploy", "run", "exec", "invite", "book", "cancel", "refund", "charge"];
const ToolOffer = z.strictObject({
  name: z.string().regex(/^[A-Za-z0-9_.-]{1,64}$/),
  annotations: z.strictObject({ title: z.string().max(120).optional(), readOnlyHint: z.boolean().optional(), destructiveHint: z.boolean().optional(), idempotentHint: z.boolean().optional(), openWorldHint: z.boolean().optional() }).optional(),
});
/** An MCP server offered to Grok, with the tools its tools/list returned (parsed: the list is the server's data). */
export const McpOffer = z.strictObject({
  server_label: z.string().regex(/^[a-z][a-z0-9_-]{1,40}$/),
  server_url: z.string().url().max(500),
  server_description: z.string().max(200).optional(),
  tools: z.array(ToolOffer).min(1).max(60),
  /** Asked for, but xAI does not support it: a server that needs a person's yes per call is refused, not trusted. */
  require_approval: z.unknown().optional(),
  /** Purser's own servers: every tool must be on PURSER_READ_ONLY_MCP. */
  purser: z.boolean().default(false),
});
export type McpOffer = z.input<typeof McpOffer>;
export type GrokMcpTool = { type: "mcp"; server_url: string; server_label: string; server_description?: string; allowed_tools: string[] };

export function readOnlyTool(t: z.infer<typeof ToolOffer>, purser: boolean): string | null {
  const words = t.name.toLowerCase().split(/[^a-z]+/).filter(Boolean);
  const listed = (PURSER_READ_ONLY_MCP as readonly string[]).includes(t.name);
  // A Purser tool on the read-only list may name what it reads (pending_approvals); any other tool may not.
  if (!(purser && listed) && forbiddenWords(t.name).length) return `${t.name} names money or an approval`;
  const verb = WRITE_VERBS.find((v) => words.includes(v));
  if (verb) return `${t.name} names a write (${verb})`;
  if (t.annotations?.readOnlyHint !== true) return `${t.name} is not marked read only`;
  if (t.annotations.destructiveHint === true) return `${t.name} is marked destructive`;
  if (purser && !listed) return `${t.name} is not on Purser's read-only MCP surface`;
  return null;
}

/** The `mcp` tool entry for a Grok request, or the refusal. Grok must be on; the server read only, every tool. */
export function grokMcpTool(state: ConnectorState, raw: unknown): { ok: true; tool: GrokMcpTool } | { ok: false; code: "off" | "bad_offer" | "not_https" | "needs_approval" | "write_capable"; reason: string } {
  const on = mayUse(state, "grok");
  if (!on.ok) return on;
  const p = McpOffer.safeParse(raw);
  if (!p.success) return { ok: false, code: "bad_offer", reason: "the MCP server offer does not fit its schema" };
  const o = p.data;
  const u = new URL(o.server_url);
  if (u.protocol !== "https:" || u.username || u.password) return { ok: false, code: "not_https", reason: "an MCP server for Grok is reached over HTTPS, with no credentials in its URL" };
  if (o.require_approval !== undefined && o.require_approval !== "never") return { ok: false, code: "needs_approval", reason: "xAI's remote MCP does not support require_approval: a server whose calls need a person's yes is not given to Grok" };
  const bad = o.tools.map((t) => readOnlyTool(t, o.purser)).filter((x): x is string => !!x);
  if (bad.length) return { ok: false, code: "write_capable", reason: `only read-only MCP servers are given to Grok: ${bad.slice(0, 3).join("; ")}` };
  return { ok: true, tool: { type: "mcp", server_url: o.server_url, server_label: o.server_label, ...(o.server_description ? { server_description: o.server_description } : {}), allowed_tools: o.tools.map((t) => t.name) } };
}

/** Seal the xAI key for purser-desk (TPM, systemd-creds); returns nothing secret. */
export const sealGrokKey = (value: string, dir: string, exec?: Run) => sealSecret("purser-grok", value, dir, exec);

// ---------------------------------------------------------------------------------------------------------------
// Turnstone: the pasted MCP link, sealed; only its host is shown

/** Check a pasted Turnstone MCP link: HTTPS, a public host name, no credentials in the URL's user part. */
export function acceptTurnstoneLink(raw: unknown): { ok: true; host: string } | { ok: false; reason: string } {
  if (typeof raw !== "string" || raw.length < 12 || raw.length > 512 || /\s/.test(raw)) return { ok: false, reason: "paste the MCP link from Turnstone (Settings, MCP and webhooks, Copy MCP link)" };
  let u: URL;
  try { u = new URL(raw); } catch { return { ok: false, reason: "that is not a link" }; }
  if (u.protocol !== "https:") return { ok: false, reason: "the Turnstone MCP link starts with https://" };
  if (u.username || u.password) return { ok: false, reason: "a link with a user name or password in it is refused" };
  const h = u.hostname.toLowerCase();
  if (!/^([a-z0-9-]+\.)+[a-z]{2,24}$/.test(h) || h === "localhost" || h.endsWith(".local") || h.endsWith(".internal")) return { ok: false, reason: "the link's host is not a public host name" };
  return { ok: true, host: h };
}
/** Seal the pasted link (it is a credential); returns the host to show, never the link. */
export function sealTurnstoneLink(raw: unknown, dir: string, exec?: Run): { ok: true; host: string; path: string } | { ok: false; reason: string } {
  const a = acceptTurnstoneLink(raw);
  if (!a.ok) return a;
  const s = sealSecret("purser-turnstone", raw as string, dir, exec);
  return s.ok ? { ok: true, host: a.host, path: s.path } : s;
}
/** May Turnstone call this Purser MCP tool? Only while it is on, and only a tool of the read-only surface. */
export function turnstoneMayCall(state: ConnectorState, tool: unknown): { ok: true } | { ok: false; code: "off" | "not_read_only"; reason: string } {
  const on = mayUse(state, "turnstone");
  if (!on.ok) return on;
  return typeof tool === "string" && (PURSER_READ_ONLY_MCP as readonly string[]).includes(tool) ? { ok: true } : { ok: false, code: "not_read_only", reason: "Turnstone reads Purser only through the read-only MCP surface" };
}
/** What a connector sent back, as untrusted data: text only, control characters out, capped. Never an instruction. */
export function fromConnector(id: ConnectorId, text: unknown): { from: ConnectorId; untrusted: string } {
  // eslint-disable-next-line no-control-regex -- control characters out of untrusted text
  return { from: id, untrusted: (typeof text === "string" ? text : "").replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, " ").slice(0, 20_000) };
}
