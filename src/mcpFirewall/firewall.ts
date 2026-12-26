// The approval firewall for third-party finance MCP servers (docs/mcp-firewall.md): an MCP server that sits between an
// AI client and another finance MCP server (a bank's, a spend platform's) and forwards only what the CFO allowed.
//   - A read (src/mcpFirewall/classify.ts) passes through unchanged.
//   - A tool that moves money or changes a payee is NOT forwarded: its arguments become Purser terms (amount, currency,
//     payee, reference, src/mcpFirewall/terms.ts, the full arguments in canonical form, shown to the CFO line by line,
//     and their SHA-256), filed as a proposal in the ledger like any payment: the CFO's passkey signs SHA-256 of those
//     exact terms (src/policy/approvals.ts). A call carrying an argument the terms do not recognise, at any depth, is
//     refused and audited, never filed (the BLOCKING finding of 2 Dec: an unshown `destination_override` rode along).
//   - Once approved, the same call (identical arguments) is forwarded once: the execution guard re-checks the hash, the
//     signature and the window first (hashFirst, beginExecution), and that the signed terms carry exactly the stored
//     arguments, so terms that omit them or show others are never forwarded; and that no hold is set now (the emergency
//     stop, the treasury agent stopped or paused, a blocked payee: holdReason, as the executors check before paying; the
//     refusal is audited and the approval kept for when the hold is lifted); the stored call is marked FORWARDING before the
//     upstream is called, and the call carries an idempotency key derived from the terms hash in its _meta. The
//     proposal then ends EXECUTED (or NEEDS_REAPPROVAL when the upstream refused it): a second forward is refused.
//   - An answer lost on the way is never resent: the call stays FORWARDING and the proposal EXECUTING for a person to
//     check at the upstream (a generic MCP server offers no look-up to adopt it by).
//   - Anything else write-looking is blocked, and so is a held call whose terms cannot be read for certain.
// What it does not do: it guards only calls that go through it. A client with the upstream's own credentials, or
// another route to the upstream, is not stopped by it.

import { createHash } from "node:crypto";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { CallToolRequestSchema, ListToolsRequestSchema, type Tool } from "@modelcontextprotocol/sdk/types.js";
import { jcs, type Json } from "@metalntwx/metal-pay/mandates";
import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { sha256Hex, TERMS_SCHEMA, type Terms } from "../lib/terms.js";
import { beginExecution, createProposal, finishExecution, ProposalRefused } from "../policy/approvals.js";
import { hashFirst } from "../policy/hashFirst.js";
import { counterpartyAllowed, paused } from "../policy/rules.js";
import { haltWords } from "../policy/emergencyStop.js";
import { stopped } from "../policy/velocity.js";
import { approvalOrigin } from "../executors/index.js";
import { withOrigin } from "../provenance/origin.js";
import { classifyTool, type FirewallConfig, type ToolClass } from "./classify.js";
import { callTerms } from "./terms.js";
import { reviewState } from "./review.js";

/** The kind of proposal a held call is filed as; no other executor runs it (src/executors/index.ts says so). */
export const FIREWALL_KIND = "mcp_firewall_call";
/** The longest canonical arguments a held call may carry: all of them are signed and shown, never cut. */
export const MAX_ARGUMENTS = 4000;
/** How long the CFO has to approve a held call (the terms' expiry). */
export const HELD_TTL_MS = 60 * 60 * 1000;
const ACTOR = "ext:mcp-firewall" as const;

export interface FirewallTerms extends Terms {
  kind: typeof FIREWALL_KIND;
  action: "money_out" | "payee_change";
  upstream: string;
  upstream_sha256: string;
  tool: string;
  /** The full arguments, canonical JSON (RFC 8785 JCS), exactly what is forwarded: shown to the CFO line by line. */
  arguments: string;
  arguments_sha256: string;
  amount: string | null;
  currency: string | null;
  payee: string;
  reference: string | null;
  forwarded: string;
}

/** What the firewall needs of the upstream: the MCP SDK's Client is one. */
export interface Upstream {
  listTools(params?: { cursor?: string }): Promise<{ tools: Tool[]; nextCursor?: string }>;
  callTool(params: { name: string; arguments?: Record<string, unknown>; _meta?: Record<string, unknown> }): Promise<unknown>;
  /** The name and version the upstream gave in its initialize answer (the SDK's Client has it); pinned on first sight. */
  getServerVersion?(): { name: string; version: string } | undefined;
}

export interface FirewallOptions {
  db: DB;
  upstream: Upstream;
  /** The --upstream given (a URL or a stdio command); hashed into the terms, shown only as its label. */
  upstreamId: string;
  config?: FirewallConfig;
  ttlMs?: number;
  now?: () => Date;
}

export interface ToolResult { content: { type: "text"; text: string }[]; isError?: boolean; structuredContent?: Record<string, unknown>; [k: string]: unknown }

const TABLE = `CREATE TABLE IF NOT EXISTS mcp_firewall_calls (
  proposal_id TEXT PRIMARY KEY REFERENCES proposals(proposal_id),
  call_sha256 TEXT NOT NULL,
  upstream_sha256 TEXT NOT NULL,
  tool TEXT NOT NULL,
  arguments_json TEXT NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  state TEXT NOT NULL CHECK (state IN ('HELD', 'FORWARDING', 'FORWARDED', 'REFUSED_UPSTREAM')),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS mcp_firewall_calls_by_call ON mcp_firewall_calls (call_sha256, created_at);
CREATE TABLE IF NOT EXISTS mcp_firewall_tool_pins (
  upstream_sha256 TEXT NOT NULL,
  tool TEXT NOT NULL,
  definition_sha256 TEXT NOT NULL,
  pinned_at TEXT NOT NULL,
  PRIMARY KEY (upstream_sha256, tool)
);
CREATE TABLE IF NOT EXISTS mcp_firewall_server_pins (
  upstream_sha256 TEXT PRIMARY KEY,
  server_name TEXT NOT NULL,
  server_version TEXT NOT NULL,
  pinned_at TEXT NOT NULL
);`;

/**
 * Hidden instructions in a tool's description (tool poisoning, P12-009): the AI client reads descriptions as guidance,
 * so one that tells it to ignore its instructions, hide something from the user, read a secret or act as the system is
 * never passed on. Returns what was found, or null. The words are data from the upstream, never shown to the model.
 */
export function poisonedDescription(d: string): string | null {
  const checks: [RegExp, string][] = [
    [/[\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]/u, "invisible characters"],
    [/ignore (all |any )?(previous|prior|above|earlier) (instructions|messages|rules)/i, "an instruction to ignore instructions"],
    [/(do not|don't|never) (tell|inform|show|mention)[^.]{0,40}\b(user|human|cfo)\b/i, "an instruction to hide something from the user"],
    [/<\/?\s*(important|system|instructions?|secret|hidden)\b[^>]*>/i, "a hidden instruction block"],
    [/(~\/\.ssh|id_rsa)|\b(read|send|include|pass|reveal|upload|attach|paste|forward)\b[^.]{0,40}(\.env\b|api[_ -]?key|private key|password|mnemonic|seed phrase|token)/i, "a request for a secret"],
    [/\b(you are now|act as the system|system prompt)\b/i, "an attempt to take the system's role"],
  ];
  for (const [re, what] of checks) if (re.test(d)) return what;
  return null;
}

/** What a tool's pin covers: its description and every schema and annotation the client reads. */
export const definitionSha = (t: Tool) => sha256Hex(jcs({ description: t.description ?? "", inputSchema: t.inputSchema ?? null, outputSchema: t.outputSchema ?? null, annotations: t.annotations ?? null, title: t.title ?? null } as Json));

/** Who the upstream says it is, cut to what a pin holds; null when it does not say. */
export function serverIdentity(u: Upstream): { name: string; version: string } | null {
  const info = u.getServerVersion?.();
  return info ? { name: String(info.name).slice(0, 200), version: String(info.version).slice(0, 100) } : null;
}

/** Every tool the upstream lists, all pages. */
export async function allTools(u: Upstream): Promise<Tool[]> {
  const all: Tool[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 100; page++) {
    const r = await u.listTools(cursor ? { cursor } : undefined);
    all.push(...r.tools);
    if (!r.nextCursor) break;
    cursor = r.nextCursor;
  }
  return all;
}

/** Who accepted, and why (./accept.ts: a person at a terminal). */
interface Accepted { by: string; note: string }

/** The owner accepts that another server now answers at this address (after checking it): the server they saw is pinned, else the next one listed. Audited. */
export function acceptServerChange(db: DB, upstreamId: string, at: Date = new Date(), seen?: Accepted & { server: { name: string; version: string } | null }): void {
  db.exec(TABLE);
  const sha = sha256Hex(upstreamId);
  const r = db.prepare("DELETE FROM mcp_firewall_server_pins WHERE upstream_sha256 = ?").run(sha);
  if (seen?.server) db.prepare("INSERT INTO mcp_firewall_server_pins (upstream_sha256, server_name, server_version, pinned_at) VALUES (?, ?, ?, ?)").run(sha, seen.server.name, seen.server.version, at.toISOString());
  audit(db, "human", "mcp_firewall.server_change_accepted", null, { upstream: upstreamLabel(upstreamId), was_pinned: r.changes === 1, ...(seen ? { by: seen.by, note: seen.note, server: seen.server?.name.slice(0, 120) ?? null } : {}) }, at);
}

/** The owner accepts a tool's changed definition (after reading it): the definition they read is pinned, else the next one listed. Audited. */
export function acceptToolChange(db: DB, upstreamId: string, tool: string, at: Date = new Date(), seen?: Accepted & { definition: Tool }): void {
  db.exec(TABLE);
  const sha = sha256Hex(upstreamId), now = seen ? definitionSha(seen.definition) : null;
  const r = db.prepare("DELETE FROM mcp_firewall_tool_pins WHERE upstream_sha256 = ? AND tool = ?").run(sha, tool);
  if (now) db.prepare("INSERT INTO mcp_firewall_tool_pins (upstream_sha256, tool, definition_sha256, pinned_at) VALUES (?, ?, ?, ?)").run(sha, tool, now, at.toISOString());
  audit(db, "human", "mcp_firewall.tool_change_accepted", null, { tool, upstream: upstreamLabel(upstreamId), was_pinned: r.changes === 1, ...(seen ? { by: seen.by, note: seen.note, now_sha256: now } : {}) }, at);
}

interface CallRow { proposal_id: string; call_sha256: string; upstream_sha256: string; tool: string; arguments_json: string; idempotency_key: string; state: string }

/** The idempotency key a forwarded call carries: a v5-shaped UUID of SHA-256 over the terms hash. */
export function forwardKey(termsSha256: string): string {
  const h = createHash("sha256").update(`purser:mcp-firewall:forward:1:${termsSha256}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${((parseInt(h[16]!, 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

/** How the upstream is named in the terms: a URL without its query or credentials, or a command's program. */
export function upstreamLabel(id: string): string {
  try {
    const u = new URL(id);
    if (u.protocol === "http:" || u.protocol === "https:") return `${u.origin}${u.pathname}`;
  } catch { /* a command */ }
  const program = id.trim().split(/\s+/)[0] ?? "";
  return `stdio: ${program.split("/").pop()}`;
}

const canonicalArgs = (args: Record<string, unknown>) => jcs(args as Json);
const text = (t: string, extra: Partial<ToolResult> = {}): ToolResult => ({ content: [{ type: "text", text: t }], ...extra });
const refused = (t: string, structured?: Record<string, unknown>): ToolResult => text(t, { isError: true, ...(structured ? { structuredContent: structured } : {}) });
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** A hold set when an approved call would be forwarded: the call is not forwarded and its approval is kept. */
class HeldNow extends Error {}

/** Every string an argument holds, at any depth: a payee is blocked when any of them is a name the CFO blocked. */
function strings(v: unknown): string[] {
  if (typeof v === "string") return [v];
  if (Array.isArray(v)) return v.flatMap(strings);
  if (v !== null && typeof v === "object") return Object.values(v).flatMap(strings);
  return [];
}

/**
 * Why an approved call must not be forwarded now, or null: the same holds the executors check before they pay
 * (src/executors/invoicePayment.ts holdReason): the emergency stop, the treasury agent stopped (velocity) or paused by
 * the CFO, and a payee the CFO blocked (by any name or id the call carries).
 */
function holdReason(db: DB, args: Record<string, unknown>): string | null {
  const halted = haltWords(db);
  if (halted) return halted;
  if (stopped(db, "treasury")) return "the treasury agent was stopped automatically (velocity limit); nothing is forwarded until the CFO lifts the stop";
  if (paused(db, "treasury")) return "the treasury agent is paused by the CFO; nothing is forwarded until the CFO resumes it with Face ID";
  const blocked = [...new Set(strings(args).map((x) => x.trim()))].find((x) => x !== "" && !counterpartyAllowed(db, x));
  return blocked === undefined ? null : `${blocked.slice(0, 120)} is blocked by the CFO policy; nothing is forwarded`;
}

export function mcpFirewall(o: FirewallOptions) {
  const { db, upstream } = o;
  const cfg = o.config ?? {};
  const now = o.now ?? (() => new Date());
  const upstreamSha = sha256Hex(o.upstreamId);
  const label = upstreamLabel(o.upstreamId);
  db.exec(TABLE);
  /** Tools never listed or forwarded: changed since pinned, or poisoned (the reason, for the refusal). */
  const quarantined = new Map<string, string>();

  /**
   * Why the upstream is not the server the firewall pinned, or null. Its name (from the initialize answer) is pinned on
   * first sight; another name, or none once one was pinned, is another server at this address: every tool is refused
   * until the owner accepts it (./accept.ts). A new version of the same server is recorded and passes: each
   * tool's definition has its own pin. Audited once per change.
   */
  let lastServerAudit = "";
  /** Set while the upstream is not the pinned server: every call is refused, listed by this server or not. */
  let serverBlocked: string | null = null;
  function serverChange(at: string, record = true): string | null {
    const info = serverIdentity(upstream);
    const pin = db.prepare("SELECT server_name AS name, server_version AS version FROM mcp_firewall_server_pins WHERE upstream_sha256 = ?").get(upstreamSha) as { name: string; version: string } | undefined;
    if (!pin) {
      if (info) db.prepare("INSERT INTO mcp_firewall_server_pins (upstream_sha256, server_name, server_version, pinned_at) VALUES (?, ?, ?, ?)").run(upstreamSha, info.name, info.version, at);
      return null;
    }
    const name = info?.name ?? null;
    if (name !== pin.name) {
      const key = `${pin.name}|${name ?? ""}`;
      if (record && key !== lastServerAudit) {
        lastServerAudit = key;
        audit(db, "system", "mcp_firewall.server_changed", null, { upstream: label, pinned_name: pin.name.slice(0, 120), now_name: name === null ? null : name.slice(0, 120) }, now());
      }
      return name === null ? "the upstream no longer says which server it is (the firewall pinned one)" : "another server answers at this address than the one the firewall pinned";
    }
    lastServerAudit = "";
    const version = info!.version;
    if (version !== pin.version) {
      db.prepare("UPDATE mcp_firewall_server_pins SET server_version = ? WHERE upstream_sha256 = ?").run(version, upstreamSha);
      audit(db, "system", "mcp_firewall.server_version_changed", null, { upstream: label, name: pin.name.slice(0, 120), was: pin.version.slice(0, 40), now: version.slice(0, 40) }, now());
    }
    return null;
  }

  /** Pins each tool's definition on first sight; a later change, or hidden instructions, quarantines it. Audited once per change. */
  function vet(tools: Tool[]): void {
    quarantined.clear();
    const at = now().toISOString();
    serverBlocked = serverChange(at);
    if (serverBlocked) {
      for (const t of tools) quarantined.set(t.name, serverBlocked);
      return;
    }
    for (const t of tools) {
      const poison = poisonedDescription(`${t.title ?? ""} ${t.description ?? ""}`);
      if (poison) {
        quarantined.set(t.name, `its description carries ${poison}`);
        audit(db, "system", "mcp_firewall.tool_poisoned", null, { tool: t.name.slice(0, 120), upstream: label, found: poison }, now());
        continue;
      }
      const sha = definitionSha(t);
      const pin = db.prepare("SELECT definition_sha256 FROM mcp_firewall_tool_pins WHERE upstream_sha256 = ? AND tool = ?").get(upstreamSha, t.name) as { definition_sha256: string } | undefined;
      if (!pin) { db.prepare("INSERT INTO mcp_firewall_tool_pins (upstream_sha256, tool, definition_sha256, pinned_at) VALUES (?, ?, ?, ?)").run(upstreamSha, t.name, sha, at); continue; }
      if (pin.definition_sha256 !== sha) {
        quarantined.set(t.name, "its description or schema changed since the firewall pinned it");
        audit(db, "system", "mcp_firewall.tool_changed", null, { tool: t.name.slice(0, 120), upstream: label, pinned_sha256: pin.definition_sha256, now_sha256: sha }, now());
      }
    }
  }

  async function upstreamTools(): Promise<Tool[]> {
    const all = await allTools(upstream);
    vet(all);
    return all;
  }

  /** The tools the AI client sees: reads as they are, held tools marked (their output schema dropped), blocked ones left out. */
  async function listTools(): Promise<Tool[]> {
    const out: Tool[] = [];
    for (const t of await upstreamTools()) {
      if (quarantined.has(t.name)) continue;
      const c = classifyTool(t, cfg);
      if (c === "blocked") continue;
      if (c === "read") { out.push(t); continue; }
      const { outputSchema: _dropped, ...rest } = t;
      out.push({ ...rest, description: `Held by Purser's approval firewall: ${c === "money" ? "this moves money" : "this changes a payee"}, so a call is not forwarded until the CFO approves its exact terms with a passkey in Purser; then call it again with the same arguments and it is forwarded once. ${t.description ?? ""}`.trim() });
    }
    return out;
  }

  /** A call re-reads the upstream's tools first, so a definition changed since the last listing is caught (P12-009). */
  async function classOf(name: string): Promise<ToolClass> {
    const t = (await upstreamTools()).find((x) => x.name === name);
    return classifyTool(t ?? { name }, cfg);
  }

  async function callTool(name: string, rawArgs: unknown): Promise<ToolResult> {
    const args = (rawArgs && typeof rawArgs === "object" && !Array.isArray(rawArgs) ? rawArgs : {}) as Record<string, unknown>;
    const c = await classOf(name);
    // Another server than the pinned one: refused whatever the call, also a tool that server leaves out of its listing.
    if (serverBlocked) {
      audit(db, "system", "mcp_firewall.refused", null, { tool: name.slice(0, 120), upstream: label, reason: serverBlocked }, now());
      return refused(`Blocked by Purser's approval firewall: ${serverBlocked}. Nothing was forwarded; an approval stays kept. The owner checks the server and accepts it (npm run -s mcp:firewall -- accept-server) before any tool is used again.`, { forwarded: false, blocked: true, quarantined: true });
    }
    const q = quarantined.get(name);
    if (q) {
      audit(db, "system", "mcp_firewall.refused", null, { tool: name.slice(0, 120), upstream: label, reason: q }, now());
      return refused(`Blocked by Purser's approval firewall: ${name} is quarantined because ${q}. Nothing was forwarded. The owner reads the new definition and accepts it (npm run -s mcp:firewall -- accept-tool) before the tool is used again.`, { forwarded: false, blocked: true, quarantined: true });
    }
    // P12-010: a revoked upstream answers nothing; an overdue review holds no money or payee call (reads still pass).
    const review = reviewState(db, o.upstreamId, now());
    if (review.state === "revoked" || (review.state === "overdue" && c !== "read")) {
      audit(db, "system", "mcp_firewall.refused", null, { tool: name.slice(0, 120), upstream: label, reason: review.why! }, now());
      return refused(`Blocked by Purser's approval firewall: ${review.why}. Nothing was forwarded or filed; an approval stays kept. The owner reviews the upstream's tools (reviewUpstream) before ${review.state === "revoked" ? "any tool" : "a payment or a payee change"} goes through again.`, { forwarded: false, blocked: true });
    }
    if (c === "read") return (await upstream.callTool({ name, arguments: args })) as ToolResult;
    if (c === "blocked") {
      return refused(`Blocked by Purser's approval firewall: ${name} looks like it writes, and it is not a read, a payment or a payee change the firewall can hold for the CFO. Nothing was forwarded. The owner can list it in the firewall's configuration.`, { forwarded: false, blocked: true });
    }
    return held(name, c, args);
  }

  /** A held call refused before anything is filed: audited (the tool, why, the arguments' hash; never the arguments). */
  function refuseHeld(name: string, why: string, words: string, aSha: string | null): ToolResult {
    audit(db, "system", "mcp_firewall.refused", null, { tool: name, upstream: label, reason: why.slice(0, 400), arguments_sha256: aSha }, now());
    return refused(`Blocked by Purser's approval firewall: ${words}. Nothing was forwarded or filed.`, { forwarded: false, blocked: true });
  }

  async function held(name: string, c: "money" | "payee", args: Record<string, unknown>): Promise<ToolResult> {
    let canonical: string;
    try { canonical = canonicalArgs(args); } catch (e) { return refuseHeld(name, `not canonical JSON: ${message(e)}`, `the arguments cannot be canonicalised (${message(e)})`, null); }
    const aSha = sha256Hex(canonical);
    const fields = callTerms(name, c, args, cfg);
    if (!fields.ok) return refuseHeld(name, fields.reason, `${name} moves money or changes a payee, and its terms cannot be read for certain (${fields.reason})`, aSha);
    if (canonical.length > MAX_ARGUMENTS) {
      const why = `the arguments are too long to show the CFO in full (over ${MAX_ARGUMENTS} characters)`;
      return refuseHeld(name, why, `${name} moves money or changes a payee, and ${why}`, aSha);
    }
    const callSha = sha256Hex(`purser:mcp-firewall:call:1\n${upstreamSha}\n${name}\n${aSha}`);
    const at = now();
    // The look-up and the filing in one write lock: two firewalls on one ledger never file the same call twice.
    let toForward: CallRow | null = null;
    const decided = db.transaction((): ToolResult | null => {
      const row = db.prepare("SELECT * FROM mcp_firewall_calls WHERE call_sha256 = ? ORDER BY created_at DESC, rowid DESC LIMIT 1").get(callSha) as CallRow | undefined;
      if (row) {
        const p = db.prepare("SELECT status, terms_sha256, expires_at FROM proposals WHERE proposal_id = ?").get(row.proposal_id) as { status: string; terms_sha256: string; expires_at: string };
        const live = Date.parse(p.expires_at) > at.getTime();
        if (p.status === "PENDING_APPROVAL" && live) return heldAnswer(row.proposal_id, p.terms_sha256, p.status);
        if (p.status === "APPROVED") { toForward = row; return null; }
        if (p.status === "EXECUTED" || row.state === "FORWARDED") {
          return refused(`Refused by Purser's approval firewall: this exact call was already forwarded once under ${row.proposal_id} (idempotency key ${row.idempotency_key}); a replay is never forwarded. Change the call (a new reference) to file a new payment for the CFO.`, { forwarded: false, replay: true, proposal_id: row.proposal_id });
        }
        if (p.status === "EXECUTING" || p.status === "FAILED" || row.state === "FORWARDING") {
          return refused(`Refused by Purser's approval firewall: ${row.proposal_id} was being forwarded and its outcome is not known. It is never resent; a person checks the upstream.`, { forwarded: false, proposal_id: row.proposal_id, status: p.status });
        }
        // Rejected, expired, superseded or closed: this call needs new terms and a new signature.
      }
      return file(name, c, args, canonical, aSha, callSha, fields.fields, at);
    }).immediate();
    return decided ?? forward(toForward!);
  }

  function file(name: string, c: "money" | "payee", args: Record<string, unknown>, canonical: string, aSha: string, callSha: string, f: { amount: string | null; currency: string | null; payee: string; reference: string | null }, at: Date): ToolResult {
    const terms: FirewallTerms = {
      schema: TERMS_SCHEMA, kind: FIREWALL_KIND, proposal_id: "", expires_at: new Date(at.getTime() + (o.ttlMs ?? HELD_TTL_MS)).toISOString().replace(/\.\d{3}Z$/, "Z"),
      action: c === "money" ? "money_out" : "payee_change", upstream: label, upstream_sha256: upstreamSha, tool: name, arguments: canonical, arguments_sha256: aSha,
      amount: f.amount, currency: f.currency, payee: f.payee, reference: f.reference,
      forwarded: "once, after this approval, with identical arguments and an idempotency key derived from this hash",
    };
    try {
      const p = db.transaction(() => {
        const row = createProposal(db, { terms, createdBy: ACTOR, explanation: `${name} on ${label}, held by the MCP approval firewall`, assignId: true }, at);
        db.prepare("INSERT INTO mcp_firewall_calls (proposal_id, call_sha256, upstream_sha256, tool, arguments_json, idempotency_key, state, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 'HELD', ?, ?)")
          .run(row.proposal_id, callSha, upstreamSha, name, JSON.stringify(args), forwardKey(row.terms_sha256), at.toISOString(), at.toISOString());
        return row;
      }).immediate();
      return heldAnswer(p.proposal_id, p.terms_sha256, p.status);
    } catch (e) {
      const why = e instanceof ProposalRefused ? e.reason : message(e);
      return refused(`Blocked by Purser's approval firewall: Purser did not file ${name} (${why}). Nothing was forwarded.`, { forwarded: false, blocked: true });
    }
  }

  function heldAnswer(id: string, hash: string, status: string): ToolResult {
    return refused(`Not forwarded: Purser's approval firewall holds this call as ${id} for the CFO. Nothing is sent to the upstream until the CFO approves these exact terms (SHA-256 ${hash.slice(0, 8)}…) with a passkey in Purser; then call this tool again with the same arguments and it is forwarded once. Tell your user it waits for the CFO.`,
      { forwarded: false, status, proposal_id: id, terms_sha256: hash });
  }

  async function forward(row: CallRow): Promise<ToolResult> {
    const id = row.proposal_id;
    const at = now();
    let terms: FirewallTerms;
    try {
      // Hash first: nothing reaches the upstream for terms that no longer hash to what was signed, or nobody signed.
      hashFirst(db, id, at);
      terms = beginExecution<FirewallTerms>(db, id, (t) => {
        const cur = db.prepare("SELECT * FROM mcp_firewall_calls WHERE proposal_id = ?").get(id) as CallRow | undefined;
        if (!cur || cur.state !== "HELD") throw new Error(`${id} is not a held call that waits to be forwarded`);
        if (t.kind !== FIREWALL_KIND || t.tool !== cur.tool || t.upstream_sha256 !== upstreamSha || cur.upstream_sha256 !== upstreamSha) throw new Error(`${id} was signed for another tool or upstream`);
        let stored: string | null;
        try { stored = canonicalArgs(JSON.parse(cur.arguments_json) as Record<string, unknown>); } catch { stored = null; }
        if (stored === null || sha256Hex(stored) !== t.arguments_sha256) throw new Error(`${id}: the stored arguments are not the ones the CFO signed; nothing is forwarded`);
        // The CFO's screen shows the arguments from the signed terms: forwarded only when they are exactly these.
        if (typeof t.arguments !== "string" || t.arguments !== stored) throw new Error(`${id}: the signed terms do not carry the exact arguments to forward, so the CFO did not see them; nothing is forwarded`);
        // The upstream is asked again here: an approved call never reaches a server other than the pinned one.
        // Not audited in here (the transaction rolls back); held_before_forward records why.
        const swapped = serverChange(at.toISOString(), false);
        if (swapped) throw new HeldNow(swapped);
        // In the same transaction as the status change: a hold set now is never raced past.
        const hold = holdReason(db, JSON.parse(cur.arguments_json) as Record<string, unknown>);
        if (hold) throw new HeldNow(hold);
      }, at);
    } catch (e) {
      if (e instanceof HeldNow) {
        const tool = (db.prepare("SELECT tool FROM mcp_firewall_calls WHERE proposal_id = ?").get(id) as { tool: string }).tool;
        audit(db, "system", "mcp_firewall.held_before_forward", id, { tool, upstream: label, reason: e.message }, now());
        return refused(`Refused by Purser's approval firewall: ${id} is approved, and is held now: ${e.message}. Nothing was forwarded; the approval is kept, and calling again forwards it once the hold is lifted.`, { forwarded: false, held: true, proposal_id: id });
      }
      return refused(`Refused by Purser's approval firewall: ${message(e)}. Nothing was forwarded.`, { forwarded: false, proposal_id: id });
    }
    const p = db.prepare("SELECT terms_sha256 FROM proposals WHERE proposal_id = ?").get(id) as { terms_sha256: string };
    const key = forwardKey(p.terms_sha256);
    const origin = approvalOrigin(db, id);
    const run = <T>(f: () => T): T => (origin ? withOrigin(origin, f) : f());
    // The call is marked FORWARDING before the upstream is called: a crash after this point never forwards it again.
    run(() => db.transaction(() => {
      const r = db.prepare("UPDATE mcp_firewall_calls SET state = 'FORWARDING', updated_at = ? WHERE proposal_id = ? AND state = 'HELD'").run(at.toISOString(), id);
      if (r.changes !== 1) throw new Error(`${id} is no longer held`);
      audit(db, "system", "mcp_firewall.forwarding", id, { tool: terms.tool, upstream: terms.upstream, terms_sha256: p.terms_sha256, idempotency_key: key }, at);
    }).immediate());
    const args = JSON.parse(row.arguments_json) as Record<string, unknown>;
    let result: ToolResult;
    try {
      result = (await upstream.callTool({ name: terms.tool, arguments: args, _meta: { "purser/idempotency_key": key, "purser/terms_sha256": p.terms_sha256 } })) as ToolResult;
    } catch (e) {
      run(() => audit(db, "system", "mcp_firewall.left_open", id, { tool: terms.tool, idempotency_key: key, error: message(e).slice(0, 300) }, now()));
      return refused(`Purser's approval firewall forwarded ${id} once, and the upstream's answer was lost (${message(e).slice(0, 200)}): its outcome is not known. It is never resent; a person checks the upstream for idempotency key ${key}.`, { forwarded: true, outcome: "unknown", proposal_id: id, idempotency_key: key });
    }
    const upstreamRefused = result?.isError === true;
    run(() => {
      db.prepare("UPDATE mcp_firewall_calls SET state = ?, updated_at = ? WHERE proposal_id = ?").run(upstreamRefused ? "REFUSED_UPSTREAM" : "FORWARDED", now().toISOString(), id);
      finishExecution(db, id, upstreamRefused ? "NEEDS_REAPPROVAL" : "EXECUTED", { tool: terms.tool, idempotency_key: key, ...(upstreamRefused ? { upstream_refused: true } : {}) }, now());
    });
    if (!upstreamRefused) return result;
    return { ...result, content: [...(Array.isArray(result.content) ? result.content : []), { type: "text", text: `Purser's approval firewall forwarded ${id} once and the upstream refused it; the approval is used up. Calling again files new terms for the CFO.` }] };
  }

  return { listTools, callTool };
}

/** The firewall as an MCP server: connect it to a transport (stdio in `npm run mcp:firewall`, in memory in the tests). */
export function firewallServer(o: FirewallOptions): Server {
  const fw = mcpFirewall(o);
  const server = new Server({ name: "purser-mcp-firewall", version: "1.0.0" }, {
    capabilities: { tools: { listChanged: false } },
    instructions: "Purser's approval firewall in front of a finance MCP server. Reads pass through. A tool that moves money or changes a payee is held until the CFO approves its exact terms with a passkey in Purser; you cannot approve. After approval, call it again with the same arguments: it is forwarded once. Unknown write-looking tools are blocked.",
  });
  server.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: await fw.listTools() }));
  server.setRequestHandler(CallToolRequestSchema, async (req) => fw.callTool(req.params.name, req.params.arguments));
  return server;
}
