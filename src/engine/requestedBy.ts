// Who asked for a proposal from outside (AI-governance review, v1.7.0: agent identity): a payment an outside agent filed
// through Purser's MCP server records the channel and the id of the key it was filed with (an API key's id, or the key
// behind a connector token; never the secret), on its own audit row in the company's ledger, beside the proposal. The
// CFO's own Pay in the console writes none. It moves nothing and approves nothing: a proposal still needs its approval.
// 2 Dec (money-path review, should-fix 6): the key id is checked before anything is planned (proposeViaRefusal), and
// the row is written inside the proposal's own transaction (src/policy/approvals.ts createProposal reads the requester
// in force, set by the engine's propose with withRequester), never after the proposal ran.

import { AsyncLocalStorage } from "node:async_hooks";
import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";

export const PROPOSAL_REQUESTED = "proposal.requested";

/**
 * Who outside asked: Purser's MCP server (an AI with a key or connector token), the API with a key ("rest"), or an AI's
 * ask a person filed ("ask", key_id the ask's id). With any of them the payment is never paid alone (src/ap/pay.ts).
 */
export interface ProposeVia { channel: "mcp" | "rest" | "ask"; key_id: string }

const KEY_ID = /^[A-Za-z0-9_-]{1,80}$/;

/** Why `via` may not be recorded (nothing is to be filed on it), or null: no via, or a channel and a well-formed key id. */
export function proposeViaRefusal(via: ProposeVia | undefined): string | null {
  if (via === undefined) return null;
  if (!["mcp", "rest", "ask"].includes(via.channel)) return "a proposal is requested from outside only through Purser's MCP server, the API with a key, or an AI's ask; nothing was filed";
  if (typeof via.key_id !== "string" || !KEY_ID.test(via.key_id)) return "a requesting key id is letters, digits, _ and - only; nothing was filed";
  return null;
}

export function recordRequestedBy(db: DB, proposalId: string, invoiceId: string, via: ProposeVia | undefined): void {
  if (!via) return;
  const refused = proposeViaRefusal(via);
  if (refused) throw new Error(refused);
  audit(db, "system", PROPOSAL_REQUESTED, proposalId, { proposal_id: proposalId, invoice_id: invoiceId, channel: via.channel, key_id: via.key_id });
}

interface Requester { via: ProposeVia; invoiceId: string; written: boolean }
const store = new AsyncLocalStorage<Requester>();

/** Runs fn with this outside requester in force: the first proposal filed inside it records them (requestedInside). */
export function withRequester<T>(via: ProposeVia | undefined, invoiceId: string, fn: () => T): T {
  if (!via) return fn();
  const refused = proposeViaRefusal(via);
  if (refused) throw new Error(refused);
  return store.run({ via: { channel: via.channel, key_id: via.key_id }, invoiceId, written: false }, fn);
}

/** Called inside createProposal's transaction: the requester in force, if any, recorded on this proposal, once. */
export function requestedInside(db: DB, proposalId: string): void {
  const r = store.getStore();
  if (!r || r.written) return;
  recordRequestedBy(db, proposalId, r.invoiceId, r.via);
  r.written = true;
}
