// The public chain's invariant (30 Nov, compliance review item 11): what Purser writes to Alta's public testnet is
// copied to every node and cannot be erased (docs/compliance/transfers.md: no Chapter V mechanism can cover it). So an
// on-chain address Purser creates or registers belongs to a company or to one of its AI agents, never to a natural
// person, and Purser writes addresses, amounts and hashes there, never a name, an e-mail address or bank details.
//
// The addresses Purser registers are the rows of `metal_accounts`, whose role the ledger's schema limits
// (src/db/schema.sql CHECK); the agents' own addresses are their credentials under a mandate. There is no
// natural-person flag in the schema to check against, so the invariant is held here as data and by
// test/compliance-public-chain.test.ts: every role the schema allows is a company's or an agent's, and a new role fails
// the test until it is classed here. What Purser cannot know is who stands behind a counterparty's address it did not
// create (a supplier that is a sole trader could pay from its own): docs/compliance/dpia-purser-cloud.md weighs that.

/** Who an on-chain address of each `metal_accounts` role belongs to. */
export const ONCHAIN_PARTIES: Readonly<Record<string, { party: "company" | "agent"; who: string }>> = {
  business: { party: "company", who: "the business's own account on Alta (B)" },
  customer: { party: "company", who: "a customer company's account (C; in the demo, a made-up company)" },
  supplier: { party: "company", who: "an x402 seller: a supplier company's paid service (Stockline, Ridgeline Data in the demo)" },
  sweep: { party: "company", who: "the business's sweep address for surplus" },
  owner: { party: "company", who: "the key that owns the business's account, held by the business itself" },
  customer_owner: { party: "company", who: "the key that owns the customer company's account, held by that company" },
};

/** The agents' own addresses: each AI agent's credential under the mandate the CFO signed (src/metal/mandate.ts). */
export const AGENT_ADDRESSES = "each AI agent's credential under its mandate: an agent of the business, not a person";

/** No role for a natural person exists, and none may be added: the list the test holds empty. */
export const NATURAL_PERSON_ROLES: readonly string[] = [];

/** What Purser writes on chain, and what it never writes there. */
export const WRITTEN_ON_CHAIN = ["addresses of companies and agents", "amounts", "hashes (approved terms, mandates, Merkle roots of approvals)"] as const;
export const NEVER_ON_CHAIN = ["a person's name", "an e-mail address", "a phone number", "bank details", "an invoice's text"] as const;

/** Refuses a role that is not a company's or an agent's: for code that registers an on-chain address. */
export function onChainParty(role: string): { party: "company" | "agent"; who: string } {
  const p = ONCHAIN_PARTIES[role];
  if (!p || NATURAL_PERSON_ROLES.includes(role)) throw new Error(`no on-chain address for role ${JSON.stringify(role)}: on-chain addresses belong to companies and agents, never to a natural person`);
  return p;
}
