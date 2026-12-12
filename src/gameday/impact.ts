// What a scenario affects, as a graph (X-591-067; docs/security/gamedays.md, docs/security/runbooks/): each thing an
// attacker could take (a key, an account, a dependency, an input) and what holding it reaches, edge by edge, up to the
// one outcome that matters, money moving. An edge that a control stands on names that control: the function that
// enforces it and the money-path invariant it holds (CLAUDE.md). impactOf(scenario) walks from what the scenario takes
// and says what it reaches, where each path is stopped, and the runbook that answers it; toMermaid draws it.
//
// test/gameday-impact.test.ts holds the graph to the code (every control's file exists and names its function), to the
// game days and runbooks (each has a scenario here), and to the residual risks: the few things that reach "money moves"
// with no Purser control on the way (the bank key, the code inside the runner, the CFO's own device, the Cloudflare
// account that holds the sandbox key) are listed in RESIDUAL; a new edge that adds one fails the build.

export type NodeKind = "secret" | "account" | "dependency" | "input" | "asset" | "outcome";
export interface ImpactNode { id: string; label: string; kind: NodeKind }
export interface Control { fn: string; file: string; invariant: number | null; says: string }
export interface ImpactEdge { from: string; to: string; how: string; stopped_by?: Control }

const C = (fn: string, file: string, invariant: number | null, says: string): Control => ({ fn, file, invariant, says });
const PASSKEY = C("beginExecution", "src/policy/approvals.ts", 1, "above the limit, only terms the CFO's passkey signed start to execute");
const RECHECK = C("approvalSignatureRefusal", "src/policy/signedApproval.ts", 2, "the hash, the signature and the window are checked again before the transfer");
const TENANT = C("TenantDb", "cloud/src/tenant.ts", 4, "every Cloud query carries the tenant id");
const WEBHOOK = C("hook", "worker/src/core.ts", 5, "a webhook only asks: its HMAC is checked and the bank's object read; nothing in its body moves money");
const UNTRUSTED = C("PlannerInvoiceSchema", "src/agentSeparation/quarantine.ts", 6, "invoice text is data: parsed with zod, never an instruction");
const KEYLOG = C("passkeyFinish", "src/engine/host.ts", 1, "a new approval key needs an active key's signature and cools off 72 hours, the owners told");
const CHECKPOINT = C("checkLedger", "src/audit/checkpoint.ts", null, "a rewritten or cut ledger is found by the signed checkpoints, not by the hash chain alone");
const HYBRID = C("verifyApprovalSignature", "src/passkey/webauthn.ts", 1, "a hybrid key's ML-DSA leg is required: a forged classical leg alone approves nothing");

export const NODES: readonly ImpactNode[] = [
  { id: "relay-token", label: "RELAY_TOKEN", kind: "secret" },
  { id: "checkpoint-key", label: "Audit checkpoint key", kind: "secret" },
  { id: "sealing-key", label: "Sealing key (OAUTH_TOKEN_KEY)", kind: "secret" },
  { id: "airwallex-key", label: "Airwallex sandbox API key", kind: "secret" },
  { id: "anthropic-key", label: "Anthropic API key", kind: "secret" },
  { id: "webhook-secret", label: "Webhook HMAC secret", kind: "secret" },
  { id: "cloudflare", label: "Cloudflare account", kind: "account" },
  { id: "cfo-passkey", label: "The CFO's passkey (device)", kind: "account" },
  { id: "npm-dependency", label: "A compromised npm dependency", kind: "dependency" },
  { id: "invoice", label: "A supplier's invoice text", kind: "input" },
  { id: "quantum", label: "A quantum computer (classical signatures)", kind: "input" },
  { id: "relay", label: "The relay Worker", kind: "asset" },
  { id: "cloud-db", label: "Purser Cloud's database", kind: "asset" },
  { id: "ledger", label: "The company's ledger", kind: "asset" },
  { id: "agents", label: "The money agents (Reader, Checker, Coder, Payer)", kind: "asset" },
  { id: "proposal", label: "A payment proposal", kind: "asset" },
  { id: "approval-key", label: "An approval key enrolled", kind: "asset" },
  { id: "bank-call", label: "A call to the bank", kind: "asset" },
  { id: "money", label: "Money moves", kind: "outcome" },
];

export const EDGES: readonly ImpactEdge[] = [
  { from: "relay-token", to: "relay", how: "syncs as the runner" },
  { from: "cloudflare", to: "relay", how: "deploys any code to it" },
  { from: "cloudflare", to: "cloud-db", how: "deploys any code, reads and writes the database" },
  // The Workers' secrets are the account's: the sandbox payout key of the relay among them (worker/src/awxPayout.ts).
  // The formal model's no_tpm assumption: with the bank credential in a TPM the runner measures, this edge is gone.
  { from: "cloudflare", to: "sealing-key", how: "reads the Workers' secrets" },
  { from: "cloudflare", to: "airwallex-key", how: "reads the relay's sandbox payout key, a Worker secret" },
  { from: "relay", to: "proposal", how: "shows the phone a proposal" },
  { from: "cloud-db", to: "proposal", how: "writes any proposal row" },
  { from: "cloud-db", to: "approval-key", how: "writes a passkey row", stopped_by: KEYLOG },
  { from: "cloud-db", to: "ledger", how: "reads another company's rows", stopped_by: TENANT },
  { from: "checkpoint-key", to: "ledger", how: "signs a checkpoint over a rewritten ledger" },
  { from: "ledger", to: "proposal", how: "a rewritten ledger names other terms", stopped_by: CHECKPOINT },
  { from: "sealing-key", to: "airwallex-key", how: "opens the sealed partner credentials" },
  { from: "airwallex-key", to: "bank-call", how: "calls the bank as Purser, outside Purser's guard" },
  { from: "webhook-secret", to: "bank-call", how: "a forged webhook claims a payment's state", stopped_by: WEBHOOK },
  { from: "anthropic-key", to: "agents", how: "runs the agents' model, or reads its prompts" },
  { from: "npm-dependency", to: "agents", how: "code inside the runner" },
  { from: "npm-dependency", to: "bank-call", how: "code inside the runner calls the bank around the guard" },
  { from: "invoice", to: "agents", how: "text the Reader reads", stopped_by: UNTRUSTED },
  { from: "agents", to: "proposal", how: "proposes any terms" },
  { from: "quantum", to: "approval-key", how: "forges the classical leg of a CFO signature", stopped_by: HYBRID },
  // The CFO's own device and Face ID: its signature is the authority, so taking it reaches money; revoke it at once.
  { from: "cfo-passkey", to: "bank-call", how: "signs terms, which are paid: the CFO's own authority (revoke at once)" },
  { from: "approval-key", to: "bank-call", how: "a forged or attacker-enrolled key's signature", stopped_by: RECHECK },
  { from: "proposal", to: "bank-call", how: "the executor pays a proposal", stopped_by: PASSKEY },
  { from: "bank-call", to: "money", how: "the bank executes it" },
];

/** What reaches money with no Purser control on the way: the residual risks, each answered by a runbook, never grown silently. */
export const RESIDUAL: readonly string[] = ["airwallex-key", "sealing-key", "npm-dependency", "cfo-passkey", "cloudflare"];

/** The game days and runbooks, each with what it takes. */
export const SCENARIO_TAKES: Readonly<Record<string, { takes: string[]; runbook: string }>> = {
  "stolen-checkpoint-key": { takes: ["checkpoint-key"], runbook: "docs/security/runbooks/stolen-checkpoint-key.md" },
  "cloudflare-takeover": { takes: ["cloudflare"], runbook: "docs/security/runbooks/cloudflare-takeover.md" },
  "prompt-injection": { takes: ["invoice"], runbook: "docs/security/runbooks/prompt-injection.md" },
  "lost-passkey": { takes: ["cfo-passkey"], runbook: "docs/security/runbooks/lost-passkey.md" },
  "quantum-break": { takes: ["quantum"], runbook: "docs/security/runbooks/quantum-break.md" },
  "supplier-fraud": { takes: ["invoice"], runbook: "docs/security/runbooks/supplier-fraud.md" },
  "account-takeover": { takes: ["cloudflare", "relay-token"], runbook: "docs/security/runbooks/account-takeover.md" },
  "dependency-compromise": { takes: ["npm-dependency"], runbook: "docs/security/runbooks/forensic-preservation.md" },
  "key-leak": { takes: ["sealing-key", "anthropic-key", "webhook-secret"], runbook: "docs/security/runbooks/forensic-preservation.md" },
};

export interface Impact { scenario: string; takes: string[]; reaches: string[]; stops: { edge: string; control: Control }[]; reaches_money_unchecked: boolean; runbook: string }

/** Everything reachable from what is taken: along an unchecked edge freely, and noting where a control stands. */
export function impactOf(scenario: string): Impact {
  const s = SCENARIO_TAKES[scenario];
  if (!s) throw new Error(`no such scenario: ${scenario}`);
  return impactFrom(s.takes, scenario, s.runbook);
}

/** The same walk from any set of things taken (one at a time, for the residual-risk check). */
export function impactFrom(takes: readonly string[], scenario = "custom", runbook = ""): Impact {
  const s = { takes: [...takes], runbook };
  const reached = new Set<string>(s.takes), stops: Impact["stops"] = [], free = new Set<string>(s.takes);
  const queue = [...s.takes];
  while (queue.length) {
    const at = queue.shift()!;
    for (const e of EDGES.filter((x) => x.from === at)) {
      if (e.stopped_by) { if (!stops.some((x) => x.edge === `${e.from}>${e.to}`)) stops.push({ edge: `${e.from}>${e.to}`, control: e.stopped_by }); continue; }
      if (!reached.has(e.to)) { reached.add(e.to); free.add(e.to); queue.push(e.to); }
    }
  }
  return { scenario, takes: [...s.takes], reaches: [...reached].filter((n) => !s.takes.includes(n)), stops, reaches_money_unchecked: free.has("money"), runbook: s.runbook };
}

/** The graph as Mermaid, with what a scenario takes, what it reaches and where it is stopped marked. */
export function toMermaid(scenario?: string): string {
  const imp = scenario ? impactOf(scenario) : null;
  const id = (s: string) => s.replace(/[^A-Za-z0-9]/g, "_");
  const lines = ["flowchart LR"];
  for (const n of NODES) lines.push(`  ${id(n.id)}["${n.label.replace(/"/g, "'")}"]${imp?.takes.includes(n.id) ? ":::taken" : imp?.reaches.includes(n.id) ? ":::reached" : ""}`);
  for (const e of EDGES) lines.push(`  ${id(e.from)} -->|"${e.stopped_by ? `stopped: ${e.stopped_by.fn}` : e.how}"| ${id(e.to)}`);
  lines.push("  classDef taken fill:#fecaca,stroke:#b91c1c", "  classDef reached fill:#fde68a,stroke:#b45309");
  return lines.join("\n");
}
