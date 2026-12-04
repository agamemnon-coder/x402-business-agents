// The company's switch for AP2 mandate chains (docs/security/agent-attestation.md): with approval.mandate_chain "on",
// the execution guard (src/policy/approvals.ts beginExecution, through ./gate.ts) runs no payment whose chain of
// mandates does not verify: the agent's attested identity and capability, its intent, Purser's checkout and payment
// mandates bound to exactly the terms the CFO signed, and the CFO's passkey over them. Off by default. On is a
// tightening; off again is a loosening (src/policy/loosens.ts), proposed on the runner and approved with the passkey.
// No imports: the policy's rules, loosens() (the relay Worker reads it) and the gate read it without the chain's code.

export const MANDATE_CHAIN_KEY = "approval.mandate_chain";
export const MANDATE_CHAIN_CHOICES = ["off", "on"] as const;

/** Whether a change of the switch loosens the policy: on to anything else (or unreadable) loosens; to on tightens. */
export function mandateChainLoosens(from: string, to: string): boolean {
  return from === "on" && to !== "on";
}
