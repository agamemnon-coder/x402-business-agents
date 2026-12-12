// The owner's permission review of an upstream finance MCP server behind the approval firewall (P12-010; docs/mcp-firewall.md).
// The firewall pins the server's name and version and each tool's definition (./firewall.ts); this adds a person's
// periodic look at what the firewall lets through, and a way to cut the upstream off:
//   - A review records who looked, when, why, and what they saw: every pinned tool's name and definition hash, and the
//     server's pinned name and version. A review is due REVIEW_DAYS after the last one (or after the server was first
//     pinned). Overdue: reads still pass, but no call that moves money or changes a payee is held or forwarded until a
//     person reviews it again (fail closed on the money path, open for reads).
//   - A revocation cuts the upstream off: every call is refused, reads too, until a new review lifts it.
// Each review and revocation is audited. The server's identity is still self-declared (its name in the initialize
// answer): MCP has no signed server identity yet, so a review is a person's check of what answers, not a proof of who.
import { z } from "zod";
import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { sha256Hex } from "../lib/terms.js";
import { upstreamLabel as label } from "./firewall.js";

export const REVIEW_DAYS = 90;
const DAY = 86_400_000;
const TABLE = "CREATE TABLE IF NOT EXISTS mcp_firewall_reviews (upstream_sha256 TEXT NOT NULL, kind TEXT NOT NULL CHECK (kind IN ('review', 'revoke')), by_person TEXT NOT NULL, note TEXT NOT NULL, snapshot_json TEXT NOT NULL, at TEXT NOT NULL)";

export const ReviewInput = z.strictObject({ by: z.string().trim().min(1).max(80), note: z.string().trim().min(3).max(500) });

/** What a person saw when they reviewed: the server pin and every tool pin of this upstream. */
function snapshot(db: DB, upstreamSha: string): { server: { name: string; version: string } | null; tools: { tool: string; definition_sha256: string }[] } {
  let server: { name: string; version: string } | null, tools: { tool: string; definition_sha256: string }[];
  try { server = (db.prepare("SELECT server_name AS name, server_version AS version FROM mcp_firewall_server_pins WHERE upstream_sha256 = ?").get(upstreamSha) as { name: string; version: string } | undefined) ?? null; } catch { server = null; }
  try { tools = db.prepare("SELECT tool, definition_sha256 FROM mcp_firewall_tool_pins WHERE upstream_sha256 = ? ORDER BY tool").all(upstreamSha) as { tool: string; definition_sha256: string }[]; } catch { tools = []; }
  return { server, tools };
}

/** A person reviews the upstream: what it is and every tool the firewall pinned. Lifts a revocation. */
export function reviewUpstream(db: DB, upstreamId: string, input: unknown, at: Date = new Date()): { reviewed_at: string; due: string; tools: number } {
  const r = ReviewInput.parse(input);
  db.exec(TABLE);
  const sha = sha256Hex(upstreamId), snap = snapshot(db, sha);
  db.prepare("INSERT INTO mcp_firewall_reviews (upstream_sha256, kind, by_person, note, snapshot_json, at) VALUES (?, 'review', ?, ?, ?, ?)").run(sha, r.by, r.note, JSON.stringify(snap), at.toISOString());
  audit(db, "human", "mcp_firewall.reviewed", null, { upstream: label(upstreamId), by: r.by, tools: snap.tools.length, server: snap.server?.name.slice(0, 120) ?? null }, at);
  return { reviewed_at: at.toISOString(), due: new Date(at.getTime() + REVIEW_DAYS * DAY).toISOString(), tools: snap.tools.length };
}

/** A person cuts the upstream off: every call refused until it is reviewed again. */
export function revokeUpstream(db: DB, upstreamId: string, input: unknown, at: Date = new Date()): void {
  const r = ReviewInput.parse(input);
  db.exec(TABLE);
  const sha = sha256Hex(upstreamId);
  db.prepare("INSERT INTO mcp_firewall_reviews (upstream_sha256, kind, by_person, note, snapshot_json, at) VALUES (?, 'revoke', ?, ?, ?, ?)").run(sha, r.by, r.note, JSON.stringify(snapshot(db, sha)), at.toISOString());
  audit(db, "human", "mcp_firewall.revoked", null, { upstream: label(upstreamId), by: r.by }, at);
}

/**
 * Where the upstream stands: revoked (every call refused), overdue (money and payee calls refused), or current.
 * The clock starts at the last review, else when the firewall first pinned the server; an upstream never seen is current.
 */
export function reviewState(db: DB, upstreamId: string, at: Date): { state: "current" | "overdue" | "revoked"; due: string | null; why?: string } {
  db.exec(TABLE);
  const sha = sha256Hex(upstreamId);
  const last = db.prepare("SELECT kind, at FROM mcp_firewall_reviews WHERE upstream_sha256 = ? ORDER BY at DESC, rowid DESC LIMIT 1").get(sha) as { kind: string; at: string } | undefined;
  if (last?.kind === "revoke") return { state: "revoked", due: null, why: `the owner cut this upstream off on ${last.at.slice(0, 10)}; a new review lifts it` };
  let since = last?.at ?? null;
  if (!since) {
    try { since = (db.prepare("SELECT pinned_at FROM mcp_firewall_server_pins WHERE upstream_sha256 = ?").get(sha) as { pinned_at: string } | undefined)?.pinned_at ?? null; } catch { since = null; }
  }
  if (!since) return { state: "current", due: null };
  const due = new Date(Date.parse(since) + REVIEW_DAYS * DAY);
  return at.getTime() >= due.getTime()
    ? { state: "overdue", due: due.toISOString(), why: `the owner's permission review of this upstream was due on ${due.toISOString().slice(0, 10)}` }
    : { state: "current", due: due.toISOString() };
}
