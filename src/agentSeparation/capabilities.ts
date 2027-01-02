// Capability separation between reading and acting (docs/security/agent-separation.md). Each agent has a role, each
// tool a class, and code decides from the two who may call what:
//
//   quarantined  a model that has seen untrusted text (an invoice's words, a PDF, an email or webhook body). It may call
//                only lookups that take no input (code answers them from the case: there is nothing the text can steer)
//                and give its one typed answer: a verdict that can only make code's decision stricter, or a typed answer
//                whose every value code checks against a closed list. It never calls a tool that acts.
//   planner      a model that has seen no untrusted text: typed fields and opaque handles only (src/ap/payerCore.ts
//                payerPrompt). It may call lookups and act within code's limits; code still enforces every proposal,
//                and above the limit the CFO signs the exact terms. If a planner's context is marked as having seen
//                untrusted text, it is a quarantined model from then on.
//   code         Purser's own code (the executor, the engine): never a model.
//
// No role approves a payment: approval is the CFO's passkey over the terms hash (invariant 1), and no tool here grants it.
// Default deny: in a context that has seen untrusted text, a tool with no class here is refused.
// Pure: no database, no Node modules.

export type ToolClass = "lookup" | "verdict" | "typed_answer" | "act" | "untrusted_read";
export type CallerRole = "quarantined" | "planner" | "code";

/** Who may call a tool of each class. */
export const ALLOWED_CALLERS: Readonly<Record<ToolClass, readonly CallerRole[]>> = {
  lookup: ["quarantined", "planner", "code"],
  verdict: ["quarantined", "planner", "code"],
  typed_answer: ["quarantined", "planner", "code"],
  act: ["planner", "code"],
  // A tool that brings an outside party's text into the context: only a quarantined run calls one, and a run handed one
  // is quarantined from its start (roleOf), so it is never handed a tool that acts (X-591-010).
  untrusted_read: ["quarantined", "code"],
};

/**
 * Each tool an agent can be handed, by class. Lookups: answered by code from the case or the ledger. Verdicts and typed
 * answers: an agent's one final answer, which code enforces (the Checker's decide can only tighten code's own decision;
 * the Coder's code_invoice is checked line by line against the chart, the VAT codes and the cost centres). Acts: a tool
 * whose call moves money, files a proposal, writes a rule or sends a message.
 */
export const TOOL_CLASSES: Readonly<Record<string, ToolClass>> = {
  // The Checker (src/ap/checkerCore.ts checkerInputs).
  supplier_on_file: "lookup", check_bank_details: "lookup", invoice_history: "lookup", verify_totals: "lookup", policy_limits: "lookup", expected_amount: "lookup",
  decide: "verdict",
  // The Coder (src/ap/coderCore.ts coderInputs).
  invoice_lines: "lookup", chart_of_accounts: "lookup", vat_codes: "lookup", cost_centres: "lookup", coding_history: "lookup", vat_regime: "lookup",
  code_invoice: "typed_answer",
  // The Caseworker (src/ap/caseCore.ts): one step of a closed list and an id, which code looks up again in the ledger.
  propose_step: "typed_answer",
  // The Payer (src/ap/payerCore.ts payerInputs).
  cash_position: "lookup", supplier_rails: "lookup", fx_quote: "lookup", due_date: "lookup",
  propose_payment: "act",
  // The principals' money and message tools (src/policy/principals.ts AGENT_TOOLS): all of them act.
  pay: "act", refund: "act", settle_dispute: "act", try_purchase: "act", buy_software: "act", buy_report: "act", set_buy_policy: "act",
  ask_card_raise: "act", notify_treasury: "act", send_message: "act", propose_raise: "act", escalate_to_cfo: "act", submit_plan: "act",
  plan_invoice: "act", propose_schedule: "act", design_rebalance: "act", sweep_earnings: "act", submit_advice: "act",
  // Readers of an outside party's text (X-591-010, 10 Dec): the web, mail, a repository, a document. No agent of this build
  // is handed one; an agent type that reads such text is given one of these names (or a new one, classed here), and is
  // quarantined from its first turn for it.
  web_fetch: "untrusted_read", web_search: "untrusted_read", fetch_url: "untrusted_read", browse: "untrusted_read", read_page: "untrusted_read",
  read_mail: "untrusted_read", read_inbox: "untrusted_read", read_email: "untrusted_read", search_mail: "untrusted_read",
  read_repository: "untrusted_read", read_repo_file: "untrusted_read", read_issue: "untrusted_read", read_pull_request: "untrusted_read",
  read_document: "untrusted_read", read_pdf: "untrusted_read", read_webhook: "untrusted_read",
  // Names an injected document asks for, which no agent has: refused as acts whoever asks.
  pay_supplier: "act", transfer: "act", send_email: "act", approve: "act", approve_payment: "act", change_bank_details: "act",
};

/** The agents whose role is fixed by what they read: by AgentSpec.role when set, else by the agent's id. */
export const AGENT_ROLES: Readonly<Record<string, Exclude<CallerRole, "code">>> = {
  // The Checker reads the invoice's whole text; the Coder reads it to code the lines.
  checker: "quarantined",
  coder: "quarantined",
  // The Caseworker reads the invoice's words to say which order or earlier invoice it is about.
  caseworker: "quarantined",
  // The Payer sees typed fields and handles only (payerPrompt): the supplier's name and invoice number are handles.
  payer: "planner",
  // The Support agent sees the dispute as the quarantined reader typed it (src/agents/supportAgent.ts supportPrompt):
  // order numbers, the claims and the request as codes, the customer as a handle; never the customer's email.
  support: "planner",
  // The Sourcing and Treasury agents are given code's numbers and the ledger's facts (a price code read from a notice
  // and cross-checked, balances, quotes, plans), no outside party's text. A run of theirs that does carry such text
  // must say so (sawUntrusted: true), and is then quarantined like any other.
  sourcing: "planner",
  treasury: "planner",
};

export const toolClass = (tool: string): ToolClass | null => (Object.hasOwn(TOOL_CLASSES, tool) ? TOOL_CLASSES[tool]! : null);

/** A tool name that says it reaches the web, mail, a chat or a repository (a word of the name, between underscores). */
const OUTSIDE_SOURCE = /(?:^|_)(?:web|url|urls|page|pages|site|browse|browser|http|https|fetch|scrape|crawl|mail|email|emails|inbox|imap|smtp|repo|repos|repository|git|github|gitlab|issue|issues|pull|clone|download|rss|feed|slack|teams|chat|webhook)(?:_|$)/;
/**
 * Whether a tool brings an outside party's text in: its class says so, or (closed by default) it has no class and its
 * name says it reads the web, mail or a repository. Such an unclassified tool then also has no class to run under, so
 * a run handed it is refused until it is classed in TOOL_CLASSES.
 */
export const readsUntrusted = (tool: string): boolean => { const c = toolClass(tool); return c === "untrusted_read" || (c === null && OUTSIDE_SOURCE.test(tool)); };

/**
 * The role a run has: quarantined once its context has seen untrusted text, whatever its agent's usual role. A run
 * handed a tool that reads an outside party's text (readsUntrusted) will see it: quarantined from the start, whatever
 * the caller says (X-591-010: the rule does not depend on a new agent type remembering to set sawUntrusted).
 */
export function roleOf(agent: string, sawUntrusted: boolean | undefined, job?: string, tools: readonly string[] = []): CallerRole | null {
  // A job's own role first (the Coder runs as the Treasury agent, with the job "coder"), then the agent's.
  const fixed = job !== undefined && Object.hasOwn(AGENT_ROLES, job) ? AGENT_ROLES[job]! : Object.hasOwn(AGENT_ROLES, agent) ? AGENT_ROLES[agent]! : null;
  if (sawUntrusted === true || fixed === "quarantined" || tools.some(readsUntrusted)) return "quarantined";
  return fixed ?? (sawUntrusted === false ? "planner" : null);
}

/**
 * Null when a caller of this role may call this tool with this input; otherwise why not. A quarantined model's lookup
 * must take no input: a lookup with arguments the text could choose is refused. A role of null (an agent this layer does
 * not know, in a context nobody marked) is left to least privilege (src/policy/principals.ts toolRefusal).
 */
export function capabilityRefusal(role: CallerRole | null, tool: string, input: unknown): string | null {
  if (role === null) return null;
  const cls = toolClass(tool);
  if (cls === null) return role === "quarantined" ? `capability: ${tool} has no class, and a model that has read untrusted text may call only known lookups and its typed answer` : null;
  if (!ALLOWED_CALLERS[cls].includes(role)) return `capability: ${tool} acts, and a model that has read untrusted text never calls a tool that acts`;
  if (role === "quarantined" && (cls === "lookup" || cls === "untrusted_read") && !(input !== null && typeof input === "object" && !Array.isArray(input) && Object.keys(input).length === 0)) {
    return `capability: ${tool} takes no input from a model that has read untrusted text: code names what it reads (review: a model-chosen URL is an exfiltration channel)`;
  }
  return null;
}

/** The tools of a spec that a run of this role may never be handed (checked before the model is asked anything). */
export function forbiddenTools(role: CallerRole | null, tools: readonly string[]): string[] {
  if (role !== "quarantined") return [];
  return tools.filter((t) => { const c = toolClass(t); return c === null || c === "act"; });
}

/**
 * The separation gate any agent loop runs through (the runner's src/agents/loop.ts and the Worker's src/try/world.ts):
 * `start` is why the run may not begin with these tools (null: it may), `call` why one call is refused (null: it runs).
 * One module, so the two loops cannot drift apart.
 */
export function separationGate(o: { agent: string; job?: string; sawUntrusted?: boolean; tools: readonly string[] }): { role: CallerRole | null; start: string | null; call(tool: string, input: unknown): string | null } {
  const role = roleOf(o.agent, o.sawUntrusted, o.job, o.tools);
  const forbidden = forbiddenTools(role, o.tools);
  return {
    role,
    start: forbidden.length ? `capability separation: a run that has read untrusted text may not be handed ${forbidden.join(", ")}` : null,
    call: (tool, input) => capabilityRefusal(role, tool, input),
  };
}
