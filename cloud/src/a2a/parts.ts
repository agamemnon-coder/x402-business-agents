// What a supplier's agent may do beside sending an invoice and asking after it, in one object for ./serve.ts bothVersions:
// list its tasks, reconcile its statement of account, be nudged when a task moves, offer a discount for early payment.
// Written once in 0.3's words, answered in both versions, and said on both cards. None of them approves, signs or pays.
import { offerSkill } from "./offers.js";
import { pushMethods, type PushCtx } from "./push.js";
import type { FrontParts } from "./serve.js";
import { statementOfAccount, STATEMENT_LINES } from "./statement.js";
import { listTasks } from "./tasks.js";

type Obj = Record<string, unknown>;
const json = { inputModes: ["application/json"], outputModes: ["application/json"], security: [{ supplierAgentKey: [] }] };
const SKILLS: Obj[] = [
  {
    id: "statement-of-account", name: "Statement of account (a supplier's agent)",
    description: `For a supplier's agent: send your open invoices by number, at most ${STATEMENT_LINES} a message, and read per line whether the company has it: received, in review, paid or not known here. Never why, by whom or for how long. A line is a question, never a new invoice. A2A message/send data { skill: statement_of_account, lines: [{ invoice_no }] } at POST /v1/a2a. Reads only.`,
    tags: ["agent-to-agent", "A2A", "supplier", "reconciliation", "read-only"], examples: ["Which of our open invoices has the company received?"],
    ...json, "x-purser": { mcp_tools: [], operations: ["counterpartyAgentMessage"], effect: "reads", a2a: "statement_of_account" },
  },
  {
    id: "early-payment-offer", name: "Offer a discount for early payment (a supplier's agent)",
    description: "For a supplier's agent: offer a percentage off one of its own open invoices when it is paid by a day. It becomes a card for a person of the company and changes nothing by itself: no amount, no terms, no payment. Accepted by a person, it becomes a new payment proposal that waits for the CFO's passkey like any other. A2A message/send data { skill: early_payment_offer, task_id, discount_percent, pay_by } at POST /v1/a2a.",
    tags: ["agent-to-agent", "A2A", "supplier", "early payment", "discount"], examples: ["We offer 2% off invoice INV-2026-0042 if it is paid by Friday."],
    ...json, "x-purser": { mcp_tools: [], operations: ["counterpartyAgentMessage"], effect: "files", a2a: "early_payment_offer" },
  },
];
const isObj = (x: unknown): x is Obj => typeof x === "object" && x !== null && !Array.isArray(x);

export function a2aParts<C extends PushCtx>(): FrontParts<C> {
  return {
    methods: { "tasks/list": listTasks, ...pushMethods<C>() },
    skills: { statement_of_account: statementOfAccount, early_payment_offer: offerSkill },
    card: (card) => ({ ...card, capabilities: { ...(isObj(card.capabilities) ? card.capabilities : {}), pushNotifications: true }, skills: [...(Array.isArray(card.skills) ? card.skills : []), ...SKILLS] }),
  };
}
