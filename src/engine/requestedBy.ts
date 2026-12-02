// Who asked for a proposal from outside (AI-governance review, v1.7.0: agent identity): a payment an outside agent filed
// through Purser's MCP server records the channel and the id of the key it was filed with (an API key's id, or the key
// behind a connector token; never the secret), on its own audit row in the company's ledger, beside the proposal. The
// CFO's own Pay in the console writes none. It moves nothing and approves nothing: a proposal still needs its approval.

import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";

export const PROPOSAL_REQUESTED = "proposal.requested";

export interface ProposeVia { channel: "mcp"; key_id: string }

const KEY_ID = /^[A-Za-z0-9_-]{1,80}$/;

export function recordRequestedBy(db: DB, proposalId: string, invoiceId: string, via: ProposeVia | undefined): void {
  if (!via) return;
  if (!KEY_ID.test(via.key_id)) throw new Error("a requesting key id is letters, digits, _ and - only");
  audit(db, "system", PROPOSAL_REQUESTED, proposalId, { proposal_id: proposalId, invoice_id: invoiceId, channel: via.channel, key_id: via.key_id });
}
