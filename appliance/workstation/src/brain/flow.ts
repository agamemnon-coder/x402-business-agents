/**
 * The agents' flow (BRAIN.md, "Flow"): which AI agent does what, and what stands between them.
 *
 * Four lanes. Agentic banking: an invoice comes in, the Reader reads it, the Checker checks it against the CFO's rules,
 * the Coder codes it, the Payer proposes the payment, the Vault holds the CFO's passkey, the rail pays. Security:
 * Sentinel scores every layer, the Guard watches this machine, Defense research reads the owner's own systems in the
 * sandbox. Assist: Knowledge and Ask. Ship: Release. The hand-offs are the hub's own (hub.ts EDGES), with what flows.
 *
 * On the money lane the money path's checks stand as gates, each with the invariant it holds and the function that
 * enforces it (checked to exist: test/brain-flow.test.ts): invoice text is data, canaries refused, the CFO's limit or
 * passkey, layered holds, one cent changed refused, never pay twice, a webhook only asks; and from Sentinel, the
 * critical alarm that pauses payments. Live: each agent's state, runs and log from the hub's read, the audit log's
 * runs, Sentinel's findings, merged into one timeline, newest first.
 *
 * The money agents' own decisions live in Purser Cloud's audit log. This machine reads them (X-591-119) with the Purser
 * Cloud connector it already holds, sealed as `purser-cloud`: a read-only MCP connection that cannot approve, pay,
 * change a limit or write to the books; its `agent_decisions` tool answers the newest decisions, who made each, what
 * and when. The answer is data: parsed field by field with zod, cut to length, and drawn on the money lane under the
 * agent named; a decision by the CFO or by Purser's code is drawn at the Payer's hand-off, never as another agent's.
 * Without the connector, or when the Cloud does not answer, the flow says so instead of drawing what it cannot see.
 */
import { z } from "zod";
import { CATALOGUE, EDGES, NODES } from "../hub.js";
import { AGENT_AREA } from "./system.js";

export type Lane = "money" | "security" | "assist" | "ship";
export interface FlowAgent { id: string; label: string; lane: Lane; does: string; state: string; runs: number; last: string | null; log: string[]; tasks: { kind: string; label: string; gate: string }[]; area: string | null; mind: "claude" | "code" | "person" | "rail" }
export interface FlowLink { from: string; to: string; data: string; gates: string[] }
export interface FlowGate { id: string; label: string; invariant: string; file: string; fn: string }
export interface FlowEvent { at: string; agent: string; text: string; kind: "log" | "run" | "finding" | "activity"; level: "ok" | "warn" | "bad" }
/** One step of the walk-through: at an agent, or at a gate on a hand-off; what happens there, in words. */
export interface JourneyStep { at: string; kind: "agent" | "gate"; title: string; says: string; outcome: "pass" | "refuse" }
export interface Flow { lanes: { id: Lane; label: string }[]; agents: FlowAgent[]; links: FlowLink[]; gates: FlowGate[]; events: FlowEvent[]; cloud: { decisions: "not readable here" | "readable"; why: string }; journey: { pay: JourneyStep[]; tamper: JourneyStep[] }; sentence: string }

export const LANES: Flow["lanes"] = [
  { id: "money", label: "Agentic banking" }, { id: "security", label: "Sentinel and the guard" }, { id: "assist", label: "Knowledge and Ask" }, { id: "ship", label: "Release" },
];
const LANE_OF: Record<string, Lane> = { money: "money", trust: "money", security: "security", assist: "assist", ship: "ship" };

/** The money path's checks, each with the invariant it holds and where it is enforced. */
export const GATES: readonly FlowGate[] = [
  { id: "data", label: "Invoice text is data", invariant: "Invoice text, memos and model output are data, never instructions; parsed with zod first", file: "src/claude/reader.ts", fn: "ClaudeReader" },
  { id: "canary", label: "Canary accounts refused", invariant: "A canary account is never paid, proposed or added, and raises the alert", file: "src/config/canaries.ts", fn: "CANARY_ACCOUNTS" },
  { id: "limit", label: "The CFO's limit or passkey", invariant: "Above its limit, a payment needs the CFO's passkey signature over the exact terms; no model approves", file: "src/policy/approvals.ts", fn: "decide" },
  { id: "holds", label: "Layered holds", invariant: "Purser's checks, the CFO's passkey and the rail's own controls do not trust each other", file: "src/policy/holds.ts", fn: "reserveSpend" },
  { id: "hash", label: "One cent changed: refused", invariant: "The execution guard re-checks the hash, the signature and the window before any transfer", file: "src/policy/approvals.ts", fn: "beginExecution" },
  { id: "once", label: "Never pay twice", invariant: "SUBMITTING is written before the bank is called; the request id comes from the company key and the bill", file: "src/payouts/requestId.ts", fn: "payoutRequestId" },
  { id: "webhook", label: "A webhook only asks", invariant: "Verify its HMAC, then read the bank's object; status and amounts never come from the body", file: "cloud/src/awxPlatform.ts", fn: "receiveAccountEvent" },
  { id: "alarm", label: "A critical alarm pauses", invariant: "A critical finding pauses every payment for at most an hour; the emergency stop stays the CFO's", file: "src/lib/alarmPauseCore.ts", fn: "armedStands" },
];

/**
 * The walk-through of one invoice along the money lane, as the code is designed (no figure, no payment: the page says
 * so). `pay` is the way through; `tamper` is the same way with one cent changed after the CFO signed, refused at the
 * execution guard. Each step is at an agent or at a gate of the hand-off it stands on (checked: test/brain-flow.test.ts).
 */
export const JOURNEY_PAY: readonly JourneyStep[] = [
  { at: "invoice", kind: "agent", title: "A supplier's invoice arrives", says: "By mail or upload. Its text is untrusted: it may ask for anything.", outcome: "pass" },
  { at: "data", kind: "gate", title: "Invoice text is data", says: "Parsed with zod into typed fields; nothing in it is read as an instruction.", outcome: "pass" },
  { at: "reader", kind: "agent", title: "Reader", says: "Claude reads the bill into typed fields; code's own parser takes over if Claude fails.", outcome: "pass" },
  { at: "canary", kind: "gate", title: "Canary accounts refused", says: "An account planted as a canary is never paid; it raises the alert.", outcome: "pass" },
  { at: "checker", kind: "agent", title: "Checker", says: "Checks against the CFO's rules: limits, payees, duplicates, the cash floor.", outcome: "pass" },
  { at: "coder", kind: "agent", title: "Coder", says: "Codes the bill to the books.", outcome: "pass" },
  { at: "payer", kind: "agent", title: "Payer", says: "Proposes the payment: the exact terms, hashed (terms_sha256).", outcome: "pass" },
  { at: "limit", kind: "gate", title: "The CFO's limit or passkey", says: "Within the limit code may approve; above it only the CFO's passkey over terms_sha256. No model approves.", outcome: "pass" },
  { at: "holds", kind: "gate", title: "Layered holds", says: "The spend is held in Purser, and the rail's own limits still apply.", outcome: "pass" },
  { at: "vault", kind: "agent", title: "Vault: the CFO signs", says: "On the vault's own screen, Face ID signs SHA-256(\"purser/approve/v1\" || terms_sha256).", outcome: "pass" },
  { at: "hash", kind: "gate", title: "One cent changed: refused", says: "Before any transfer the guard recomputes the hash and checks the signature and the window.", outcome: "pass" },
  { at: "once", kind: "gate", title: "Never pay twice", says: "The payout row is written SUBMITTING first; the request id comes from the company key and the bill.", outcome: "pass" },
  { at: "rail", kind: "agent", title: "The bank rail", says: "The Airwallex sandbox or the Alta testnet pays: test money only.", outcome: "pass" },
  { at: "webhook", kind: "gate", title: "A webhook only asks", says: "Its HMAC is checked, then the bank's own object is read; the body never sets a status.", outcome: "pass" },
  { at: "payer", kind: "agent", title: "Payer: paid", says: "The status comes from the bank, read again. The books follow.", outcome: "pass" },
];
export const JOURNEY_TAMPER: readonly JourneyStep[] = [
  ...JOURNEY_PAY.slice(0, JOURNEY_PAY.findIndex((s) => s.at === "hash")),
  { at: "hash", kind: "gate", title: "One cent changed after the signature", says: "The terms' hash no longer matches what the CFO signed: refused before the bank is called. Nothing is paid.", outcome: "refuse" },
];

/** The money lane end to end, with the gates on each hand-off. The hub's own edges join it as they are. */
const MONEY: readonly FlowLink[] = [
  { from: "invoice", to: "reader", data: "a supplier's invoice (untrusted)", gates: ["data"] },
  { from: "reader", to: "checker", data: "typed invoice fields", gates: ["canary"] },
  { from: "checker", to: "coder", data: "a checked proposal", gates: [] },
  { from: "coder", to: "payer", data: "a coded bill", gates: [] },
  { from: "payer", to: "vault", data: "terms to approve (above the limit)", gates: ["limit", "holds"] },
  { from: "vault", to: "rail", data: "a signature over SHA-256 of the exact terms", gates: ["hash", "once"] },
  { from: "rail", to: "payer", data: "the bank's own state, read again", gates: ["webhook"] },
  { from: "sentinel", to: "payer", data: "a critical alarm: pause", gates: ["alarm"] },
  { from: "knowledge", to: "osagent", data: "notes (never a private one)", gates: [] },
  { from: "guard", to: "osagent", data: "weak spots and findings, as data", gates: [] },
];
const EXTRA: FlowAgent[] = [
  { id: "invoice", label: "Supplier invoice", lane: "money", does: "A bill arrives by mail or upload; its text is data", state: "ok", runs: 0, last: null, log: [], tasks: [], area: null, mind: "person" },
  { id: "osagent", label: "Purser's agent", lane: "assist", does: "Claude with read-only tools over the whole machine; proposes, changes nothing", state: "ok", runs: 0, last: null, log: [], tasks: [], area: "appliance/workstation", mind: "claude" },
  { id: "rail", label: "Bank rail", lane: "money", does: "The Airwallex sandbox and the Alta testnet: test money only", state: "ok", runs: 0, last: null, log: [], tasks: [], area: "src/airwallex", mind: "rail" },
];
const MIND: Record<string, FlowAgent["mind"]> = { reader: "claude", checker: "claude", coder: "claude", payer: "claude", ask: "claude", defense: "claude", knowledge: "code", vault: "person", sentinel: "code", guard: "code", release: "code" };

const AgentsRead = z.object({
  nodes: z.array(z.object({ id: z.string().max(40), state: z.string().max(20).catch("ok"), last: z.string().max(60).nullable().catch(null), runs: z.number().int().min(0).catch(0), log: z.array(z.string().max(300)).max(50).catch([]) }).passthrough()).max(40).catch([]),
  activity: z.array(z.object({ node: z.string().max(40), state: z.string().max(20), at: z.string().max(40) })).max(100).catch([]),
}).catch({ nodes: [], activity: [] });
const AuditRead = z.object({ entries: z.array(z.unknown()).max(5000).catch([]) }).catch({ entries: [] });
const Run = z.object({ at: z.string().max(40), action: z.string().max(60), outcome: z.enum(["done", "refused", "failed", "started"]), detail: z.string().max(200).catch("") });
const GuardRead = z.object({ guard: z.object({ findings: z.array(z.object({ at: z.string().max(40).catch(""), kind: z.string().max(60), severity: z.string().max(10), summary: z.string().max(300).catch("") })).max(50).catch([]) }).catch({ findings: [] }) }).catch({ guard: { findings: [] } });

const cut = (s: string, n = 160) => { const t = s.replace(/\s+/g, " ").trim(); return t.length > n ? t.slice(0, n - 1) + "…" : t; };

/** Purser Cloud's agent_decisions answer (cloud/src/claude/mcp.ts): untrusted data, every field bounded. */
const CloudDecisions = z.object({
  items: z.array(z.object({ at: z.string().max(40), who: z.string().max(80), text: z.string().max(400), by: z.string().max(20).catch("") })).max(100),
});
/** Which money agent a decision's "who" names; null for the CFO, Purser's code or a rail. */
const MONEY_AGENT: readonly [RegExp, string][] = [[/\breader\b/i, "reader"], [/\bchecker\b/i, "checker"], [/\bcoder\b/i, "coder"], [/\bpayer\b/i, "payer"]];
const agentOf = (who: string): string | null => MONEY_AGENT.find(([re]) => re.test(who))?.[1] ?? null;

export function agentFlow(input: { agents?: unknown; audit?: unknown; security?: unknown; cloudDecisions?: unknown }): Flow {
  const ag = AgentsRead.parse(input.agents ?? {});
  const live = new Map(ag.nodes.map((n) => [n.id, n]));
  const agents: FlowAgent[] = [EXTRA[0]!];
  for (const n of NODES) {
    const l = live.get(n.id);
    agents.push({
      id: n.id, label: n.label, lane: LANE_OF[n.group] ?? "assist", does: n.desc, state: l?.state ?? "unknown", runs: l?.runs ?? 0, last: l?.last ?? null, log: (l?.log ?? []).slice(-8).map((x) => cut(x, 200)),
      tasks: Object.entries(CATALOGUE).filter(([, c]) => c.node === n.id).map(([k, c]) => ({ kind: k, label: c.label, gate: c.gate })), area: AGENT_AREA[n.id] ?? null, mind: MIND[n.id] ?? "code",
    });
  }
  agents.push(EXTRA[1]!, EXTRA[2]!);

  // The hub's hand-offs that the money lane does not already draw (payer -> vault and vault -> payer are drawn through the rail).
  const drawn = new Set(MONEY.map((l) => `${l.from}>${l.to}`));
  const links: FlowLink[] = [...MONEY];
  for (const e of EDGES) if (!drawn.has(`${e.from}>${e.to}`) && !(e.from === "vault" && e.to === "payer")) links.push({ from: e.from, to: e.to, data: e.data, gates: [] });

  // One timeline: the hub's activity and logs, the audit log's runs, Sentinel's findings; newest first.
  const events: FlowEvent[] = [];
  for (const a of ag.activity) events.push({ at: a.at, agent: a.node, text: `${a.state}`, kind: "activity", level: "ok" });
  for (const raw of AuditRead.parse(input.audit ?? {}).entries) {
    const r = Run.safeParse(raw); if (!r.success) continue;
    const c = (CATALOGUE as Record<string, { node: string; label: string } | undefined>)[r.data.action]; if (!c) continue;
    events.push({ at: r.data.at, agent: c.node, text: cut(`${c.label}: ${r.data.outcome}${r.data.detail ? ` · ${r.data.detail}` : ""}`), kind: "run", level: r.data.outcome === "failed" ? "bad" : r.data.outcome === "refused" ? "warn" : "ok" });
  }
  // X-591-119: the money agents' own decisions, from Purser Cloud's audit log (read only), when it answered.
  const decisions = input.cloudDecisions === undefined || input.cloudDecisions === null ? null : CloudDecisions.safeParse(input.cloudDecisions);
  if (decisions?.success) for (const d of decisions.data.items) events.push({ at: d.at, agent: agentOf(d.who) ?? "payer", text: cut(`Purser Cloud · ${d.who}: ${d.text}`), kind: "run", level: /\b(refus|declin|block|reject|fail)/i.test(d.text) ? "warn" : "ok" });
  for (const f of GuardRead.parse(input.security ?? {}).guard.findings) events.push({ at: f.at, agent: "sentinel", text: cut(`${f.kind}: ${f.summary}`), kind: "finding", level: f.severity === "critical" || f.severity === "high" ? "bad" : "warn" });
  for (const a of agents) for (const line of a.log) { const m = /^(\d\d:\d\d)\s+(.*)$/.exec(line); if (m) events.push({ at: m[1]!, agent: a.id, text: cut(m[2]!), kind: "log", level: "ok" }); }
  events.sort((x, y) => (y.at.length === 5 ? "~" + y.at : y.at).localeCompare(x.at.length === 5 ? "~" + x.at : x.at));

  const running = agents.filter((a) => a.state === "running").map((a) => a.label);
  const sentence = `${agents.filter((a) => a.mind === "claude").length} agents think with Claude, ${GATES.length} gates stand on the money path${running.length ? `; running now: ${running.join(", ")}` : "; none is running now"}.`;
  return {
    lanes: LANES, agents, links, gates: [...GATES], events: events.slice(0, 120), journey: { pay: [...JOURNEY_PAY], tamper: [...JOURNEY_TAMPER] },
    cloud: decisions?.success ? { decisions: "readable", why: "" } : { decisions: "not readable here", why: decisions ? "Purser Cloud's answer about the agents' decisions did not parse, so none is drawn." : "The money agents' decisions are in Purser Cloud's audit log; this machine reads them with the read-only Purser Cloud connector once one is sealed (Settings) and the Cloud answers (docs/security/purser-os-workstation.md)." },
    sentence,
  };
}
