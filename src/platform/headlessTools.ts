// Headless Purser's ask tools on the agent API (src/platform/mcpServer.ts, opt-in with { headless: true }): the same
// five tools as Purser Cloud's /mcp/headless (docs/headless.md), each of which only RECORDS an ask: its exact terms,
// parsed strictly (src/headless/terms.ts), and their SHA-256 on an audit row of the company's own ledger
// (headless.ask_proposed). Nothing executes: a person files the ask in Purser and the CFO approves the engine's proposal
// with Face ID over its exact terms. Every call goes through the agent's gate (identity, current key, capability).

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { Json } from "@metalntwx/metal-pay/mandates";
import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { askTermsSha256, LIMIT_KEYS, parseTerms, ruleDraftOf, type AskKind } from "../headless/terms.js";

export const HEADLESS_ASK_EVENT = "headless.ask_proposed";
export const HEADLESS_TOOL_NAMES = ["propose_payment", "add_supplier", "propose_limit_change", "propose_rule", "pause_agent_request"] as const;
const SAID = "Nothing is executed: a person files this ask in Purser and the CFO approves the exact terms with Face ID. You cannot approve.";

type Gate = (tool: string, args: unknown, extra?: { _meta?: Record<string, unknown> }) => { denied: string | null };
type Text = { content: { type: "text"; text: string }[]; isError?: boolean };
const text = (t: string, isError?: true): Text => ({ content: [{ type: "text", text: t }], ...(isError ? { isError } : {}) });

/** Records one ask on the ledger's audit log (append-only, hash-chained): terms and their SHA-256. Returns the row's subject. */
export function recordAsk(db: DB, agent: string, kind: AskKind, raw: unknown, now: Date): { terms_sha256: string; subject: string } {
  const terms = parseTerms(kind, raw);
  const sha = askTermsSha256(kind, terms);
  const subject = `ask:${sha.slice(0, 16)}`;
  audit(db, "system", HEADLESS_ASK_EVENT, subject, { agent, kind, terms: terms as Json, terms_sha256: sha, executed: false }, now);
  return { terms_sha256: sha, subject };
}

export function registerHeadlessTools(server: McpServer, db: DB, id: string, gate: Gate): void {
  const tool = (name: (typeof HEADLESS_TOOL_NAMES)[number], title: string, description: string, kind: AskKind, inputSchema: Record<string, z.ZodType>, terms: (a: Record<string, unknown>) => unknown) =>
    server.registerTool(name, { title, description: `${description} ${SAID}`, inputSchema, annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } }, async (a: Record<string, unknown>, extra: { _meta?: Record<string, unknown> }) => {
      const { denied } = gate(name, a, extra);
      if (denied) return text(denied, true);
      try {
        const r = recordAsk(db, id, kind, terms(a), new Date());
        return text(`Asked (${r.subject}, terms SHA-256 ${r.terms_sha256}). ${SAID}`);
      } catch (e) {
        return text(e instanceof Error ? e.message : String(e), true);
      }
    });
  tool("propose_payment", "Propose a payment (ask only)", "Ask for an invoice's payment (invoice_id, like AP-0004).", "payment", { invoice_id: z.string().max(41) }, (a) => ({ invoice_id: a.invoice_id }));
  tool("add_supplier", "Propose a new supplier (ask only)", "Ask for a new supplier: name, IBAN, country, VAT id and why.", "supplier",
    { name: z.string().max(120), iban: z.string().max(40), country: z.string().max(2), vat_id: z.string().max(20).optional(), reason: z.string().max(300) }, (a) => a);
  tool("propose_limit_change", "Propose a limit change (ask only)", `Ask for one of the CFO's limits (${LIMIT_KEYS.join(", ")}) to change, in EUR with two decimals, and why.`, "limit_change",
    { key: z.enum(LIMIT_KEYS), to: z.string().max(13), reason: z.string().max(300) }, (a) => a);
  tool("propose_rule", "Propose a rule in plain words (ask only)", "Ask for a rule in plain words; Purser's fixed grammar makes a structured draft the CFO signs.", "rule", { text: z.string().max(500) }, (a) => ({ text: a.text, draft: ruleDraftOf(String(a.text ?? "")) }));
  tool("pause_agent_request", "Ask to pause agents (ask only)", "Ask for all agents (all) or one (reader, checker, coder, payer) to pause, and why.", "pause_agent", { agent: z.enum(["all", "reader", "checker", "coder", "payer"]), reason: z.string().max(300) }, (a) => a);
}
