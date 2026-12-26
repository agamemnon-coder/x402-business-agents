/**
 * The agents whose pause stops payments that code would approve alone (src/ap/pay.ts, src/policy/signedApproval.ts), and
 * the only ones the Worker's guard pauses in a company's engine: a pause of the treasury there would stop what the CFO
 * signed too, which is the emergency stop's to do.
 */
export const ALONE_AGENTS = ["payer", "checker"] as const;
export type AloneAgent = (typeof ALONE_AGENTS)[number];
export const isAloneAgent = (agent: string): agent is AloneAgent => (ALONE_AGENTS as readonly string[]).includes(agent);
