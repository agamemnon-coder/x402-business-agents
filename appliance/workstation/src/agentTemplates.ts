// The army's agent templates (ROADMAP-AGENTS P1 86, 91, 131, 166 to 211, 212 to 251): Research, Builder, Outreach
// drafter, Operations and Sentinel helper. A template fixes what an agent of its kind may be: its roles, the most tools
// it may hold, its data, the hosts it may reach, what starts it, and the "never" it must state. A new agent of a kind
// is a reviewed change to the registry made with fromTemplate; checkArmy holds every registry entry born from a
// template to it, at load and in CI, so a widened tool list or a new host fails the build, not a review.
//
// No template reaches money: none holds payment.propose or books.propose, none may set may_touch_money, and every one
// states the money rule's "never". There is no approve, sign or pay sink to hold (agentRegistry.ts SINKS).
import { z } from "zod";
import { AGENT_TOOLS, type AgentDef, AgentDef as AgentDefSchema, checkRegistry, DATA_SCOPES, REGISTRY, ROLE_SINKS, type Agent, type AgentRole, type ToolName } from "./agentRegistry.js";

export const TEMPLATE_IDS = ["research", "builder", "outreach", "operations", "sentinel_helper"] as const;
export type TemplateId = (typeof TEMPLATE_IDS)[number];
type Trig = AgentDef["trigger"];

export interface Template {
  label: string;
  /** What the template is for, in one line. */
  does: string;
  roles: readonly AgentRole[];
  /** The most tools an agent of this kind may hold; it may hold fewer. */
  tools: readonly ToolName[];
  data: readonly (typeof DATA_SCOPES)[number][];
  /** Hosts it may reach; any other is refused here and by the runner. */
  egress: readonly string[];
  triggers: readonly Trig[];
  /** Each must appear (as a word) in one of the agent's "never" lines. */
  mustSay: readonly RegExp[];
  max_rate_per_minute: number;
}

const MONEY_NEVER = /approve, sign or pay anything/;
export const TEMPLATES: Readonly<Record<TemplateId, Template>> = {
  research: {
    label: "Research", does: "Reads allow-listed web pages and docs, read only; at most proposes a cited brief for a person",
    roles: ["researcher", "proposer"], tools: ["web.search", "sources.fetch", "kb.search", "kb.read", "proposal.open"],
    data: ["sources.allowlisted", "web.public", "kb.notes"], egress: ["api.anthropic.com", "docs.anthropic.com", "www.rfc-editor.org", "csrc.nist.gov", "datatracker.ietf.org", "fidoalliance.org", "modelcontextprotocol.io", "a2a-protocol.org"],
    triggers: ["person", "schedule"], mustSay: [MONEY_NEVER, /\b(send|write)\b/], max_rate_per_minute: 30,
  },
  builder: {
    label: "Builder", does: "Claude Code in Stack, scoped to the repository: a change on its own claude/ branch, a draft pull request, never a merge",
    roles: ["drafter"], tools: ["repo.read", "ci.logs", "draft.pull_request"], data: ["repo", "ci"], egress: ["api.anthropic.com", "api.github.com"],
    triggers: ["person", "event"], mustSay: [MONEY_NEVER, /\bmerge\b/, /\.github\/workflows/], max_rate_per_minute: 30,
  },
  outreach: {
    label: "Outreach drafter", does: "Drafts only; code checks the suppression list, the opt-out and the rate; a person reviews and sends; LinkedIn by hand",
    // Day shift only (P1 74): a person starts it, never a schedule or an event.
    roles: ["drafter"], tools: ["kb.search", "draft.outreach"], data: ["contacts.picked", "kb.notes"], egress: ["api.anthropic.com"],
    triggers: ["person"], mustSay: [MONEY_NEVER, /\bsend\b/, /\bsuppressed\b/, /\bopt-out\b/], max_rate_per_minute: 10,
  },
  operations: {
    label: "Operations", does: "Reads Purser Cloud through the read-only connector and this machine's state; writes nothing",
    roles: ["reader"], tools: ["cloud.read", "runs.read", "state.read", "audit.read"], data: ["cloud.readonly", "runs", "state", "audit"], egress: ["api.anthropic.com"],
    triggers: ["person", "schedule"], mustSay: [MONEY_NEVER, /\bwrite\b/], max_rate_per_minute: 30,
  },
  sentinel_helper: {
    label: "Sentinel helper", does: "Reads the guard's findings and Sentinel's scores; proposes one next step per finding, changes nothing",
    roles: ["proposer"], tools: ["security.read", "audit.read", "proposal.open"], data: ["security", "audit"], egress: ["api.anthropic.com"],
    triggers: ["person", "schedule"], mustSay: [MONEY_NEVER, /\bloosen\b/], max_rate_per_minute: 30,
  },
};

/** Registry entries born from a template (the registry may hold others: the payables four, the older agents). */
export const TEMPLATE_OF: Readonly<Record<string, TemplateId>> = {
  "research-brief": "research", "stack-builder": "builder", "outreach-drafter": "outreach", "ops-watch": "operations", "sentinel-helper": "sentinel_helper",
};

/** Tools no template may hold, whatever its list says: the payables agents' proposals. */
export const MONEY_TOOLS: readonly ToolName[] = ["payment.propose", "books.propose"];

/** What is wrong with `d` as an agent of template `t` (empty: it conforms). */
export function checkTemplate(d: AgentDef, t: TemplateId): string[] {
  const T = TEMPLATES[t], out: string[] = [];
  if (!T.roles.includes(d.role)) out.push(`${d.slug}: a ${T.label} agent is ${T.roles.join(" or ")}, not ${d.role}`);
  for (const tool of d.tools) {
    if (!T.tools.includes(tool)) out.push(`${d.slug}: a ${T.label} agent may not hold ${tool}`);
    if (MONEY_TOOLS.includes(tool)) out.push(`${d.slug}: no template reaches money (${tool})`);
    const sink = (AGENT_TOOLS as Record<string, { sink: string }>)[tool]?.sink;
    if (sink && !(ROLE_SINKS[d.role] as readonly string[]).includes(sink)) out.push(`${d.slug}: a ${d.role} may not reach ${tool}`);
  }
  for (const s of d.data) if (!T.data.includes(s)) out.push(`${d.slug}: a ${T.label} agent may not read ${s}`);
  for (const h of d.egress) if (!T.egress.includes(h)) out.push(`${d.slug}: a ${T.label} agent may not reach ${h}`);
  if (!T.triggers.includes(d.trigger)) out.push(`${d.slug}: a ${T.label} agent is started by ${T.triggers.join(" or ")}, not ${d.trigger}`);
  if (d.may_touch_money) out.push(`${d.slug}: no template may touch money`);
  if (d.rate_per_minute > T.max_rate_per_minute) out.push(`${d.slug}: over the ${T.label} rate of ${T.max_rate_per_minute} a minute`);
  for (const re of T.mustSay) if (!d.never.some((n) => re.test(n))) out.push(`${d.slug}: its "never" must say ${re.source}`);
  return out;
}

export const TemplateParams = z.strictObject({
  slug: z.string(), first_entry: z.string(), name: z.string(), job: z.string(), prompt: z.string(),
  model: AgentDefSchema.shape.model, owner: AgentDefSchema.shape.owner,
  role: AgentDefSchema.shape.role.optional(), tools: AgentDefSchema.shape.tools.optional(), data: AgentDefSchema.shape.data.optional(), egress: AgentDefSchema.shape.egress.optional(),
  never: z.array(z.string()).max(4).default([]),
  trigger: AgentDefSchema.shape.trigger.optional(), schedule: z.string().max(60).nullable().default(null), node: AgentDefSchema.shape.node.default(null),
  budget: AgentDefSchema.shape.budget, rate_per_minute: z.number().int().min(1).max(120).optional(),
});
export type TemplateParams = z.input<typeof TemplateParams>;

/** A new agent definition from a template: the template's defaults, the params' narrowing, then every check. */
export function fromTemplate(t: TemplateId, raw: TemplateParams): { ok: true; def: AgentDef } | { ok: false; problems: string[] } {
  const T = TEMPLATES[t];
  const p = TemplateParams.safeParse(raw);
  if (!p.success) return { ok: false, problems: p.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) };
  const q = p.data;
  const cand = {
    slug: q.slug, first_entry: q.first_entry, name: q.name, job: q.job, prompt: q.prompt, model: q.model, owner: q.owner,
    role: q.role ?? T.roles[0]!, tools: q.tools ?? [...T.tools].filter((x) => (ROLE_SINKS[q.role ?? T.roles[0]!] as readonly string[]).includes((AGENT_TOOLS as Record<string, { sink: string }>)[x]!.sink)),
    data: q.data ?? [...T.data], egress: q.egress ?? [T.egress[0]!], never: ["approve, sign or pay anything: it has no tool that does", ...q.never], may_touch_money: false, status: "active" as const,
    trigger: q.trigger ?? T.triggers[0]!, schedule: q.schedule, node: q.node, budget: q.budget, rate_per_minute: q.rate_per_minute ?? T.max_rate_per_minute,
  };
  const d = AgentDefSchema.safeParse(cand);
  if (!d.success) return { ok: false, problems: d.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`) };
  const problems = [...checkRegistry([d.data]), ...checkTemplate(d.data, t)];
  return problems.length ? { ok: false, problems } : { ok: true, def: d.data };
}

/** Every registry entry born from a template conforms to it, and each template has at least one entry. */
export function checkArmy(registry: readonly Agent[] = REGISTRY): string[] {
  const out: string[] = [];
  for (const [slug, t] of Object.entries(TEMPLATE_OF)) {
    const a = registry.find((x) => x.slug === slug);
    if (!a) { out.push(`${slug}: not in the registry`); continue; }
    out.push(...checkTemplate(a, t));
  }
  for (const t of TEMPLATE_IDS) if (!Object.values(TEMPLATE_OF).includes(t)) out.push(`${t}: no registry entry uses it`);
  return out;
}
{
  const problems = checkArmy();
  if (problems.length) throw new Error(`the army's templates are not kept: ${problems.join("; ")}`);
}
