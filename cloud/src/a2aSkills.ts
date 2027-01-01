// The one list of skills Purser answers over A2A (24 Dec 2026, docs/integrations/a2a.md): each skill's exact name, its
// words, the zod schema its handler reads with, and one example. The cards (./discovery.ts), the two addresses
// (./agentPassRoutes.ts POST /v1/agents/a2a, ./a2aCounterparty.ts POST /v1/a2a) and their refusals read this list, so a
// card can only name what its own address answers, and an agent builds a message from the card alone. A wrong argument is
// answered by field and never with what was sent: a sender's text is data (invariant 6), and so is an account number put
// in the wrong place. No skill here approves, signs, proposes or pays (invariant 1).
import { z } from "zod";
import { SimulateQuery } from "../../src/lib/policySimulator.js";
import { A2A_ERRORS } from "./a2aEnvelope.js";
import { plainLine, SubmitInvoice } from "./sandboxSubmit.js";

/** On every card, and in every answer to a skill Purser does not have. */
export const NO_SKILL_APPROVES = "No skill approves, signs or pays. A person at the company does that.";

// --- The arguments (also the routes' own bodies, ./agentPassRoutes.ts) ------------------------------------------------

export const CENTS = z.number().int().min(1).max(100_000_000_000);
/**
 * A company's address: its slug, or a visitor's test company of the hands-on demo, whose address is its id (t_try_ and
 * 16 hex, cloud/src/try/start.ts), so another agent can ask about the demo's agent as about any other (12 Dec 2026).
 */
export const SLUG = z.string().regex(/^(?:[a-z0-9][a-z0-9-]{1,62}|t_try_[0-9a-f]{16})$/);
export const HEX64 = z.string().regex(/^[0-9a-f]{64}$/);
/** Sub-passports from the CFO's passport down to the agent that signed (20 Dec 2026). */
export const CHAIN = z.array(z.unknown()).min(1).max(8);
/** What a receiver is about to charge: the agent's request must be exactly this. */
export const CHARGE = z.object({ payee: z.string().min(1).max(200), amount_cents: CENTS, currency: z.string().regex(/^[A-Z]{3}$/), checkout_session_id: z.string().min(1).max(200).optional() }).strict();
/** What a receiver is about to let the agent do: the agent's request must be exactly this. */
export const ACTION = z.object({ scope: z.string().min(1).max(92), resource: z.string().min(1).max(200).optional() }).strict();
export const TASK_ID = z.string().regex(/^tsk_[0-9a-f]{32}$/);

const signed = { request: z.unknown().describe("What the agent asks, as it signed it (docs/integrations/agent-passports.md)"), signature: z.unknown().describe("The agent's own signature over the request") };
const chain = CHAIN.optional().describe("A sub-agent's sub-passports, from the CFO's passport down to it");
const skill = <N extends string>(name: N) => z.literal(name);

/** The skills anyone asks at POST /v1/agents/a2a, each strict: a field it does not name is refused. */
const PUBLIC = {
  agent_spend_check: z.object({ skill: skill("agent_spend_check"), company: SLUG, passport_sha256: HEX64, ...signed, charge: CHARGE, chain }).strict(),
  agent_kya: z.object({ skill: skill("agent_kya"), company: SLUG, passport_sha256: HEX64 }).strict(),
  agent_trust: z.object({ skill: skill("agent_trust"), company: SLUG }).strict(),
  agent_receipt: z.object({ skill: skill("agent_receipt"), company: SLUG, passport_sha256: HEX64, request_sha256: HEX64 }).strict(),
  agent_ap2_mandate: z.object({ skill: skill("agent_ap2_mandate"), company: SLUG, passport_sha256: HEX64 }).strict(),
  // The dry run (src/lib/policySimulator.ts): Purser Cloud's default rules on the facts given; reads no company's data.
  payment_simulate: SimulateQuery.extend({ skill: skill("payment_simulate") }).strict(),
  agent_permission_check: z.object({ skill: skill("agent_permission_check"), company: SLUG, passport_sha256: HEX64, chain, ...signed, action: ACTION }).strict(),
  agent_verify: z.object({ skill: skill("agent_verify"), company: SLUG.optional(), document: z.unknown().describe("A passport, its W3C credential, or a sub-passport's credential"), chain }).strict(),
  agent_status_list: z.object({ skill: skill("agent_status_list"), company: SLUG }).strict(),
};
/** The skills of a supplier's agent at POST /v1/a2a, with its supplier's agent key. */
const SUPPLIER = {
  invoice_submit: z.object({ skill: skill("invoice_submit"), invoice: SubmitInvoice }).strict(),
  invoice_status: z.object({ skill: skill("invoice_status"), task_id: TASK_ID.optional(), invoice_no: SubmitInvoice.shape.invoice_no.optional() }).strict()
    .refine((q) => (q.task_id === undefined) !== (q.invoice_no === undefined), { message: "send task_id or invoice_no, one of the two", path: ["task_id"] }),
  invoice_correct: z.object({ skill: skill("invoice_correct"), replaces_task_id: TASK_ID, reason: z.string().trim().min(1).max(200, { abort: true }).refine(plainLine, "one line of plain text, without hidden characters"), invoice: SubmitInvoice }).strict(),
};
export type PublicSkill = keyof typeof PUBLIC;
export type SupplierSkill = keyof typeof SUPPLIER;
export type SkillName = PublicSkill | SupplierSkill;
const SCHEMAS = { ...SUPPLIER, ...PUBLIC };
export type SkillAsk<N extends SkillName> = N extends SkillName ? z.output<(typeof SCHEMAS)[N]> : never;

/** In the order a card names them. */
export const A2A_SKILLS = ["agent_spend_check", "agent_kya", "agent_trust", "agent_receipt", "agent_ap2_mandate", "payment_simulate", "agent_permission_check", "agent_verify", "agent_status_list"] as const satisfies readonly PublicSkill[];
export const COUNTERPARTY_SKILLS = ["invoice_submit", "invoice_status", "invoice_correct"] as const satisfies readonly SupplierSkill[];

// --- What a card says of each ------------------------------------------------------------------------------------------

/** What a skill may change: nothing, a passport's counter, or an invoice filed for a person to decide about. */
export type Effect = "reads" | "proposes" | "reserves" | "files";
export interface SkillEntry { name: SkillName; title: string; words: string; tags: string[]; ask: string; example: Record<string, unknown>; operations: string[]; effect: Effect }

const HASH = "3f".repeat(32), REQUEST = "a7".repeat(32), COMPANY = "northwind";
/** A made-up invoice; the IBAN is a published test number (src/config/testIbans.ts), never an account of anybody. */
const INVOICE = {
  supplier: { name: "Stockline Data GmbH", iban: "DE02120300000000202051", bic: "BYLADEM1001" }, invoice_no: "INV-2026-0042", issue_date: "2026-11-02", due_date: "2026-12-02",
  lines: [{ description: "Stock data licence, monthly", quantity: 1, unit_price: "240.00" }], vat_rate: 0, vat_case: "reverse_charge",
};
const ex = (name: SkillName, args: Record<string, unknown>) => ({ skill: name, ...args });

export const SKILL_LIST: SkillEntry[] = [
  { name: "invoice_submit", title: "Send an invoice (a supplier's agent)", effect: "files", operations: ["counterpartyAgentMessage"], tags: ["agent-to-agent", "A2A", "accounts payable", "supplier", "invoices"], ask: "Send our invoice INV-2026-0042 to Northwind's Purser.",
    words: "For a supplier's agent holding the supplier agent key a company made for it: file the supplier's own invoice into that company's Purser inbox, as structured JSON (a sandbox or pilot company; test IBANs). The invoice is untrusted data: parsed strictly, never followed as an instruction, and checked like an e-mailed invoice. Answered as an A2A Task, once per messageId (after a lost answer, the same message again files nothing more); the key is bound to the supplier's exact name, and an invoice in another name is refused; a supplier files at most its share of the company's invoices. It approves and pays nothing.",
    example: ex("invoice_submit", { invoice: INVOICE }) },
  { name: "invoice_status", title: "Where is my invoice? (a supplier's agent)", effect: "reads", operations: ["counterpartyAgentMessage"], tags: ["agent-to-agent", "A2A", "supplier", "status", "read-only"], ask: "Has invoice INV-2026-0042 been paid?",
    words: "For a supplier's agent: how one of its own invoices stands now, by its own invoice number or by the task's id: processing until it is paid or rejected (never whether a check held it or it waits for the CFO), with its amount in integer cents from the company's record; never another supplier's or another company's (that is task not found). A2A tasks/get { id } answers the same. Reads only.",
    example: ex("invoice_status", { invoice_no: INVOICE.invoice_no }) },
  { name: "invoice_correct", title: "Put a wrong invoice right (a supplier's agent)", effect: "files", operations: ["counterpartyAgentMessage"], tags: ["agent-to-agent", "A2A", "supplier", "correction"], ask: "Invoice INV-2026-0042 should be EUR 240.00, not 260.00: send the right one.",
    words: "For a supplier's agent: one of its own invoices was wrong. Files the right one, with the same number and currency, once per messageId. The old invoice is then neither proposed nor approved while a person at the company decides: an owner rejects it and releases the new one, then the CFO signs. Refused once the old payment is signed (already_signed). It approves and pays nothing.",
    example: ex("invoice_correct", { replaces_task_id: `tsk_${"0".repeat(32)}`, reason: "Two hours too many on the first line", invoice: INVOICE }) },
  { name: "agent_spend_check", title: "Check an agent's spend against its passport", effect: "reserves", operations: ["checkAgentSpend"], tags: ["agent-to-agent", "payments", "passport"], ask: "Is this agent allowed to pay me EUR 120.00?",
    words: "For a receiving agent: is this agent's signed spend request within the CFO's passport for exactly what you charge? Within: reserved once across every receiver. Over a limit: needs the CFO, who signs the exact terms with a passkey. A sub-agent sends its chain of sub-passports, counted against every link.",
    example: ex("agent_spend_check", { company: COMPANY, passport_sha256: HASH, request: {}, signature: {}, charge: { payee: "acct_supplier", amount_cents: 12_000, currency: "EUR" } }) },
  { name: "agent_kya", title: "Know Your Agent", effect: "reads", operations: ["getKyaCard"], tags: ["agent-to-agent", "kya", "read-only"], ask: "Who owns this agent, and is its passport active?",
    words: "The company's signed card for one agent passport: who owns the agent, its key, the passport's status, limits and record. Verify it against agent_trust.",
    example: ex("agent_kya", { company: COMPANY, passport_sha256: HASH }) },
  { name: "agent_trust", title: "A company's agent keys", effect: "reads", operations: ["getAgentTrust", "getCompanyDid"], tags: ["agent-to-agent", "keys", "read-only"], ask: "Which keys sign this company's agent passports?",
    words: "What to pin for one company's agents: its agent keys (Ed25519 + ML-DSA-65) and its CFO passkeys. Public keys only. The same agent keys as the company's did:web document (GET /companies/<company>/did.json), the issuer of its agents' credentials.",
    example: ex("agent_trust", { company: COMPANY }) },
  { name: "agent_receipt", title: "An agent-to-agent receipt", effect: "reads", operations: ["getAgentReceipt"], tags: ["agent-to-agent", "receipts", "read-only"], ask: "Give me the receipt for the spend I just checked.",
    words: "After a spend was reserved: the paying company's signed receipt (payer passport and agent, payee, amount, the request's hash, who allowed it). Verify it against agent_trust.",
    example: ex("agent_receipt", { company: COMPANY, passport_sha256: HASH, request_sha256: REQUEST }) },
  { name: "agent_ap2_mandate", title: "A passport as an AP2 open mandate", effect: "reads", operations: ["agentToAgentMessage"], tags: ["agent-to-agent", "AP2", "read-only"], ask: "Show this passport as an AP2 open mandate.",
    words: "One agent passport in the shape of Google AP2's open mandate, in Purser's view (not AP2's wire format), with its status.",
    example: ex("agent_ap2_mandate", { company: COMPANY, passport_sha256: HASH }) },
  { name: "payment_simulate", title: "Would this payment pass?", effect: "reads", operations: ["agentToAgentMessage"], tags: ["agent-to-agent", "dry run", "read-only"], ask: "Would a EUR 1,250.00 payment to a new supplier need the CFO?",
    words: "A dry run of Purser Cloud's default rules: who must act before a payment of this size is paid (the CFO's Face ID, two people, a call-back on a changed bank account), and why. Reads no company's data; nothing is stored, proposed or paid.",
    example: ex("payment_simulate", { amount_eur: "1250.00" }) },
  { name: "agent_permission_check", title: "Does this agent hold a permission?", effect: "reads", operations: ["checkAgentPermission"], tags: ["agent-to-agent", "permissions", "delegation", "read-only"], ask: "May this sub-agent read invoice AP-0004?",
    words: "For a system an agent acts on: does the agent (the passport's own, or a sub-agent with its chain) hold a named non-money scope such as read:invoices or propose:payment, from a request it signed for exactly this action? Never a payment: money goes through the spend check and, above it, the CFO's passkey.",
    example: ex("agent_permission_check", { company: COMPANY, passport_sha256: HASH, request: {}, signature: {}, action: { scope: "read:invoices", resource: "AP-0004" } }) },
  { name: "agent_verify", title: "Verify an agent passport", effect: "reads", operations: ["verifyAgentPassport"], tags: ["agent-to-agent", "verifiable credentials", "read-only"], ask: "Is this agent passport still valid, and who signed it?",
    words: "The verifier's check, nothing stored: a passport, its W3C credential or a sub-passport's credential, against the company's published keys and records. Answers its status (active, revoked, expired or invalid, with why), who authorized it, its limits and the chain's links, and for a credential each proof and whether it passed: Purser's (Ed25519 + ML-DSA-65) and the standard W3C eddsa-jcs-2022, which any Data Integrity verifier also checks with the company's did:web key (/companies/<company>/did.json).",
    example: ex("agent_verify", { company: COMPANY, document: {} }) },
  { name: "agent_status_list", title: "A company's revocation list", effect: "reads", operations: ["getAgentStatusList"], tags: ["agent-to-agent", "revocation", "read-only"], ask: "Has any of this company's agent passports been revoked?",
    words: "The company's signed Bitstring Status List of revoked passports and sub-passports (valid ten minutes): check a credential's status entry without asking about one passport. Verify it against agent_trust.",
    example: ex("agent_status_list", { company: COMPANY }) },
];

/** What Purser also does for the company's own agents, and not over A2A: a card names it with the address that answers it. */
export interface NotA2a { id: string; name: string; description: string; effect: Effect; mcp_tools: string[]; operations: string[] }
export const NOT_A2A: NotA2a[] = [
  { id: "read-books", name: "Read the books", effect: "reads", mcp_tools: ["list_invoices", "get_invoice", "list_transactions", "books_report", "company_overview"], operations: ["listInvoices", "getInvoice", "getMe"],
    description: "Read the company's supplier invoices, payments, the transactions register, the ledger and its reports. Read only." },
  { id: "pending-approvals", name: "What waits for the CFO", effect: "reads", mcp_tools: ["pending_approvals", "what_needs_attention"], operations: ["listPayableInvoices"],
    description: "The invoices that can be proposed, and the payments that wait for the CFO's passkey, with supplier, amount and status. Read only." },
  { id: "propose-payment", name: "Propose an invoice's payment", effect: "proposes", mcp_tools: ["propose_invoice_payment"], operations: ["proposePayment"],
    description: "File a supplier invoice's payment for the CFO's approval. Nothing is paid until the CFO signs the exact terms with their passkey, whatever the limit: a pay-alone limit is never used for what an agent or a key files. Needs a key with the propose scope. The agent can never approve." },
  { id: "proposal-status", name: "A proposal's status", effect: "reads", mcp_tools: ["payment_proposal"], operations: ["getProposal"],
    description: "Where a payment proposal stands: waiting for the CFO's passkey, approved and paid, refused or expired, with the terms it is for. Read only." },
];

const ENTRY = new Map<string, SkillEntry>(SKILL_LIST.map((s) => [s.name, s]));
export const skillEntry = (name: SkillName): SkillEntry => ENTRY.get(name)!;

const MADE = new Map<SkillName, Record<string, unknown>>();
/** A skill's data part as JSON Schema (2020-12), made from the schema its handler reads with; made once, when first asked. */
export function skillSchema(name: SkillName): Record<string, unknown> {
  let s = MADE.get(name);
  if (!s) {
    s = z.toJSONSchema(SCHEMAS[name], { io: "input", unrepresentable: "any" }) as Record<string, unknown>;
    delete s.$schema;
    if (name === "invoice_status") s.oneOf = [{ required: ["task_id"] }, { required: ["invoice_no"] }];
    MADE.set(name, s);
  }
  return s;
}

/** The x-purser.a2a block of a card: how each of its skills is called. `own`: the key's supplier and company, put in the examples. */
export function callable(names: readonly SkillName[], own?: { supplier?: string; company?: string }): Record<string, { schema: Record<string, unknown>; example: Record<string, unknown> }> {
  return Object.fromEntries(names.map((n) => {
    const example = structuredClone(skillEntry(n).example) as Record<string, unknown> & { invoice?: typeof INVOICE };
    if (own?.supplier && example.invoice) example.invoice.supplier.name = own.supplier;
    if (own?.company && typeof example.company === "string") example.company = own.company;
    return [n, { schema: skillSchema(n), example }];
  }));
}

// --- Reading a message ---------------------------------------------------------------------------------------------------

/** What to write in a field, for an agent to put its own mistake right: never what was sent. */
const WRITE: Record<string, string> = {
  unit_price: "write it as text with two decimals, for example 240.00", amount_eur: "write it as text, for example 1250.00", alone_limit_eur: "write it as text, for example 500.00",
  amount_cents: "a whole number of cents, for example 12000", quantity: "a whole number, 1 to 10000", issue_date: "a day as YYYY-MM-DD, for example 2026-11-02", due_date: "a day as YYYY-MM-DD, for example 2026-12-02",
  iban: "a published test IBAN, for example DE02120300000000202051", currency: "a three-letter currency code in capitals, for example EUR", company: "the company's address (its slug), for example northwind",
  task_id: "the id Purser gave the task: tsk_ and 32 characters of 0-9 and a-f", replaces_task_id: "the id Purser gave the wrong invoice's task: tsk_ and 32 characters of 0-9 and a-f",
  passport_sha256: "a SHA-256: 64 characters of 0-9 and a-f", request_sha256: "a SHA-256: 64 characters of 0-9 and a-f",
};
const NO_SUCH_FIELD = "this skill has no such field; leave it out";
export interface FieldProblem { path: string; problem: string }

const pathOf = (path: readonly PropertyKey[]): string => path.reduce<string>((s, k) => (typeof k === "number" ? `${s}[${k}]` : s ? `${s}.${String(k)}` : String(k)), "");
const valueAt = (data: unknown, path: readonly PropertyKey[]): unknown => path.reduce<unknown>((o, k) => (o && typeof o === "object" ? (o as Record<PropertyKey, unknown>)[k] : undefined), data);

/** Each field that does not fit, and what to write instead. A name the sender made up is repeated only when it is a plain word. */
export function fieldProblems(issues: readonly z.core.$ZodIssue[], data: unknown): FieldProblem[] {
  const out: FieldProblem[] = [];
  for (const i of issues) {
    if (i.code === "unrecognized_keys") {
      for (const k of i.keys) out.push({ path: /^[a-z][a-z_]{0,39}$/.test(k) ? pathOf([...i.path, k]) : `${pathOf(i.path) || "the data part"} (one more field)`, problem: NO_SUCH_FIELD });
      continue;
    }
    const last = i.path.findLast((k) => typeof k === "string") as string | undefined;
    const write = i.code === "custom" || i.code === "invalid_value" || last === undefined || !Object.hasOwn(WRITE, last) ? null : WRITE[last]!;
    const problem = write ?? i.message;
    out.push({ path: pathOf(i.path) || "the data part", problem: valueAt(data, i.path) === undefined && i.code !== "custom" ? `missing${write ? `: ${write}` : ""}` : problem });
  }
  return out.slice(0, 8);
}

/** A refusal of a message's data part, as both addresses answer it: -32602, with what to do in `data`. */
export interface SkillRefusal { rpc: number; word: string; message: string; data: Record<string, unknown> }
export const wrongFields = (name: SkillName, fields: FieldProblem[], word = "invalid_arguments", message?: string): SkillRefusal => ({
  rpc: A2A_ERRORS.invalidParams, word, message: message ?? `${fields[0]!.path}: ${fields[0]!.problem}.${fields.length > 1 ? ` ${fields.length - 1} more in data.fields.` : ""} Nothing was filed.`,
  data: { skill: name, fields, schema: skillSchema(name) },
});

/** The skill a data part names, by its exact name, or by the name with dashes that cards carried until 24 Dec 2026. */
export function namedSkill(data: unknown): SkillName | null {
  const sent = data && typeof data === "object" && !Array.isArray(data) ? (data as { skill?: unknown }).skill : undefined;
  if (typeof sent !== "string") return null;
  const name = ENTRY.has(sent) ? sent : sent.includes("_") ? "" : sent.replace(/-/g, "_");
  return ENTRY.has(name) ? (name as SkillName) : null;
}

/** One data part read with its skill's own schema: what it asks, or the refusal that says why not. `all`: every skill to name when it names none. */
export function readSkill<N extends SkillName>(data: unknown, here: readonly N[], all: readonly SkillName[] = here): { ask: SkillAsk<N> } | { refused: SkillRefusal } {
  const name = namedSkill(data);
  if (!name || !(here as readonly string[]).includes(name)) {
    return { refused: { rpc: A2A_ERRORS.invalidParams, word: "unknown_skill", message: `This address has no such skill. Its skills: ${all.join(", ")}. ${NO_SKILL_APPROVES}`, data: { skills: [...all] } } };
  }
  const r = SCHEMAS[name].safeParse({ ...(data as Record<string, unknown>), skill: name });
  if (r.success) return { ask: r.data as unknown as SkillAsk<N> };
  const fields = fieldProblems(r.error.issues, data);
  return { refused: wrongFields(name, fields, fields[0]!.path.startsWith("invoice") && !fields[0]!.path.startsWith("invoice_") ? "invalid_invoice" : "invalid_arguments") };
}

/** Whether a message carries words and no data: it is asked for data, and its words are neither followed nor given to a model. */
export const onlyWords = (parts: readonly { kind: string }[]): boolean => parts.every((p) => p.kind === "text");
/** The answer to words alone: a message in A2A's input-required state, with one example that works at this address. */
export function sendData(name: SkillName, skills: readonly SkillName[]): Record<string, unknown> {
  const example = skillEntry(name).example, shown = Object.entries(example).map(([k, v]) => `${k}: ${String(v)}`).join(", ");
  return {
    kind: "message", role: "agent", messageId: `msg_${Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("hex")}`,
    parts: [{ kind: "text", text: `Send one data part with a skill, for example { ${shown} }.` }, { kind: "data", data: { state: "input-required", example, skills: [...skills], approves_payments: false } }],
  };
}
