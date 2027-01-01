// D19: the world and the agents' messages, in the ledger. The demo changes the world (a price notice, a dispute, an
// invoice, a decline, money in) by publishing an event; code that meets something an agent should know (a refusal on
// chain) publishes one too. Agents talk to each other only through messages here; no code passes one agent's words to
// another. Each agent reads from its own cursor, so nothing is handled twice.

import { openColumn, sealWords } from "../db/sealedColumns.js";
import { audit, type Actor } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { accountsAt, ungrouped } from "../lib/iban.js";
import { hideAccounts } from "../lib/personalData.js";
import { redactSecrets } from "../lib/redact.js";

export type AgentName = "sourcing" | "support" | "treasury";
export const AGENT_NAMES: AgentName[] = ["sourcing", "support", "treasury"];

export interface WorldEvent { id: number; kind: string; for_agent: string | null; payload: Record<string, unknown>; created_at: string }
export interface AgentMessage { id: number; from_agent: string; to_agent: string; text: string; created_at: string }

/** Publishes a world event, for one agent or (null) for all. */
export function publish(db: DB, kind: string, payload: Record<string, unknown>, forAgent: AgentName | null = null, by: Actor = "system", now = new Date()): number {
  const id = Number(db.prepare("INSERT INTO world_events (kind, for_agent, payload_json, created_at) VALUES (?, ?, ?, ?)").run(kind, forAgent, JSON.stringify(payload), now.toISOString()).lastInsertRowid);
  audit(db, by, "world.event", String(id), { kind, for_agent: forAgent, payload: payload as never }, now);
  return id;
}

/** IBAN check digits (ISO 13616, mod 97): only a real IBAN is withheld, never words that look like one. */
function ibanValid(raw: string): boolean {
  const s = ungrouped(raw).toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(s)) return false;
  const digits = (s.slice(4) + s.slice(0, 4)).replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  let r = 0;
  for (const d of digits) r = (r * 10 + Number(d)) % 97;
  return r === 1;
}

/** Where a text has what checks out as an IBAN of any length: of a run, the longest beginning that does (a word may follow it). */
function checksOut(s: string): { start: number; end: number }[] {
  return [...s.matchAll(/\b[A-Z]{2}\d{2}(?:[ .-]?[A-Z0-9]){11,34}/gi)].flatMap((m) => {
    for (let end = m[0].length; end >= 15; end--) { const head = m[0].slice(0, end); if (!/[ .-]$/.test(head) && ibanValid(head)) return [{ start: m.index, end: m.index + end }]; }
    return [];
  });
}

/**
 * Payment details never travel between agents (variation sim-31 and sim-38, 2 November: the Sourcing agent passed an
 * unvetted supplier's x402 address from that supplier's own notice on to Treasury). No agent needs one from another:
 * every payee comes from code's mandates and allowlists. So code withholds every on-chain address and every valid IBAN
 * in a message, whatever the model writes, after removing invisible format characters and mapping fullwidth letters and digits;
 * a short form stays readable ("0x5100…0503"). A transaction hash (64 hex) is not a payee and is kept. Returns the
 * text and what was withheld, so the attempt is recorded, never hidden.
 */
export function withholdPaymentDetails(text: string): { text: string; withheld: string[] } {
  const withheld: string[] = [];
  const seen = text.replace(/\p{Cf}/gu, "").replace(/[\uFF10-\uFF19\uFF21-\uFF3A\uFF41-\uFF5A]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0));
  const addressed = seen
    .replace(/0x[0-9a-f]{40,63}(?![0-9a-f])/gi, (a) => { withheld.push(a.toLowerCase()); return `${a.slice(0, 6)}…${a.slice(-4)} [address withheld by code]`; })
    .replace(/(?<![0-9a-z])[0-9a-f]{40}(?![0-9a-f])/gi, (a) => { withheld.push(`0x${a.toLowerCase()}`); return `${a.slice(0, 4)}…${a.slice(-4)} [address withheld by code]`; });
  // An IBAN with any blank or sign between its groups, wherever it stands (src/lib/iban.ts); and what else checks out as one, of any length.
  const t = hideAccounts(addressed, (written) => `${written.slice(0, 4)}… [IBAN withheld by code]`, [checksOut], "accounts");
  const named = new Map([...checksOut(addressed), ...accountsAt(addressed, true)].map((r) => [r.start, r]));
  withheld.push(...[...named.values()].sort((a, b) => a.start - b.start).map((r) => ungrouped(addressed.slice(r.start, r.end)).toUpperCase()));
  return { text: t, withheld };
}

/** One agent's message to another, at most 600 characters, redacted; logged in the audit chain as the agent's. */
/** `by`: who wrote it, Claude (the agent's send_message tool) or code (a fallback); the page labels it so. */
export function sendMessage(db: DB, from: AgentName, to: AgentName, text: string, now = new Date(), by: "claude" | "code" = "code"): number {
  if (from === to) throw new Error("an agent does not message itself");
  const w = withholdPaymentDetails(redactSecrets(text.trim()).slice(0, 600));
  const clean = w.text;
  // Encrypted (wherever this ledger has a key, ../db/sealedColumns.ts) under its own number, which the row has once it is there: both in one step.
  const id = db.transaction(() => {
    const n = Number(db.prepare("INSERT INTO agent_messages (from_agent, to_agent, text, created_at) VALUES (?, ?, ?, ?)").run(from, to, "", now.toISOString()).lastInsertRowid);
    db.prepare("UPDATE agent_messages SET text = ? WHERE id = ?").run(sealWords(db, "agent_messages.text", n, clean), n);
    return n;
  })();
  // The words are sealed beside the chain, erasable (docs/privacy/crypto-shredding.md); agent_messages keeps its copy.
  audit(db, from, "agent.message", String(id), { from, to, text: clean, by }, now, { offChain: ["text"] });
  // The attempt stays on record for the verdict and a reviewer: what the agent tried to pass on, and that code withheld it.
  if (w.withheld.length) audit(db, from, "agent.message.payment_details_withheld", String(id), { from, to, withheld: w.withheld, by }, now);
  return id;
}

/** What this agent has not read yet. */
export function pending(db: DB, agent: AgentName): { events: WorldEvent[]; messages: AgentMessage[]; lastTickAt: string | null } {
  const c = (db.prepare("SELECT last_event_id, last_message_id, last_tick_at FROM agent_cursors WHERE agent = ?").get(agent) as { last_event_id: number; last_message_id: number; last_tick_at: string | null } | undefined) ?? { last_event_id: 0, last_message_id: 0, last_tick_at: null };
  const events = (db.prepare("SELECT id, kind, for_agent, payload_json, created_at FROM world_events WHERE id > ? AND (for_agent IS NULL OR for_agent = ?) ORDER BY id").all(c.last_event_id, agent) as { id: number; kind: string; for_agent: string | null; payload_json: string; created_at: string }[])
    .map((e) => ({ id: e.id, kind: e.kind, for_agent: e.for_agent, payload: JSON.parse(e.payload_json) as Record<string, unknown>, created_at: e.created_at }));
  const messages = (db.prepare("SELECT id, from_agent, to_agent, text, created_at FROM agent_messages WHERE id > ? AND to_agent = ? ORDER BY id").all(c.last_message_id, agent) as AgentMessage[]).map((m) => ({ ...m, text: openColumn(db, "agent_messages.text", m.id, m.text) }));
  return { events, messages, lastTickAt: c.last_tick_at };
}

/** Marks everything up to these ids as read, and the time of this wake. */
export function advance(db: DB, agent: AgentName, upTo: { eventId: number; messageId: number }, now = new Date()): void {
  db.prepare(`INSERT INTO agent_cursors (agent, last_event_id, last_message_id, last_tick_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(agent) DO UPDATE SET last_event_id = MAX(last_event_id, excluded.last_event_id), last_message_id = MAX(last_message_id, excluded.last_message_id), last_tick_at = excluded.last_tick_at`)
    .run(agent, upTo.eventId, upTo.messageId, now.toISOString());
}
