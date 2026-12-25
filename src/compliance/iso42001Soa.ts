// The Statement of Applicability for ISO/IEC 42001:2023 (AI-governance review, v1.7.0): every Annex A reference
// control, each applied (with the Purser controls and documents that apply it), excluded (with the reason), or a gap
// (with what is missing). Rendered to docs/compliance/iso42001-soa.md by npm run compliance:controls. Where the control
// map (src/compliance/controls.ts) has a row for the same Annex A control, test/compliance-iso42001-soa.test.ts holds
// the two to each other: a gap there is a gap here, a documented or evidenced row is applied here, with its controls.
// Purser's own reading, not an audit: no certification body has assessed it.

import { HONEST_LINE } from "./controls.js";

export type Decision = "applied" | "excluded" | "gap";
export interface SoaRow { id: string; title: string; decision: Decision; controls: string[]; how: string; docs: string[] }

export const SOA_AS_OF = "2026-12-21";

const a = (id: string, title: string, decision: Decision, controls: string[], how: string, docs: string[] = []): SoaRow => ({ id, title, decision, controls, how, docs });

/** Annex A of ISO/IEC 42001:2023, all 38 reference controls, in the standard's order. */
export const SOA: readonly SoaRow[] = [
  // A.2 Policies related to AI
  a("A.2.2", "AI policy", "applied", ["PC-27", "PC-24"], "The AI policy of the project as it runs today (one maintainer, sandbox); a deploying organisation adopts and adapts it.", ["docs/compliance/ai-policy.md"]),
  a("A.2.3", "Alignment with other organizational policies", "applied", ["PC-27", "PC-21"], "The AI policy points at the security policy, the contribution rules and the money-path invariants it must not weaken.", ["docs/compliance/ai-policy.md", "SECURITY.md", "CONTRIBUTING.md"]),
  a("A.2.4", "Review of the AI policy", "gap", ["PC-27"], "A review date is set (26 May 2027) and the review has not run yet: no review is recorded.", ["docs/compliance/ai-policy.md"]),
  // A.3 Internal organization
  a("A.3.2", "AI roles and responsibilities", "applied", ["PC-24", "PC-07"], "Roles named in the AI policy; each agent a principal with its own tools and limits.", ["docs/compliance/ai-policy.md"]),
  a("A.3.3", "Reporting of concerns", "applied", ["PC-29", "PC-20"], "A private route for security reports with a response time, a public form for a concern about the AI itself, and issues for everything else. No concern has come in yet, so the route is not proven by use.", ["SECURITY.md", ".github/ISSUE_TEMPLATE/ai_concern.yml", "docs/compliance/incident-response.md"]),
  // A.4 Resources for AI systems
  a("A.4.2", "Resource documentation", "applied", ["PC-37", "PC-30"], "The models per agent, their limits and the services they run on, in the technical documentation, the system card and the third-party register.", ["docs/compliance/ai-technical-documentation.md", "docs/system-card.md"]),
  a("A.4.3", "Data resources", "applied", ["PC-18", "PC-16"], "Each table classified; each model reading logged with a hash of its input. No data is used to train a model.", ["docs/security/data-classification.md"]),
  a("A.4.4", "Tooling resources", "applied", ["PC-37", "PC-32"], "The SDK, models and evals per agent (docs/evals/manifest.json), and the software bill of materials.", ["docs/evals/manifest.json"]),
  a("A.4.5", "System and computing resources", "applied", ["PC-30"], "The outside services the system runs on, with criticality and an exit plan each.", ["docs/compliance/third-parties.md", "docs/compliance/exit-plans.md"]),
  a("A.4.6", "Human resources", "gap", ["PC-24", "PC-27", "PC-37"], "The roles and the competences each needs are written, with a self-check, but no one's competences or training are recorded (the AI literacy record is empty).", ["docs/compliance/ai-literacy.md", "docs/compliance/ai-literacy-record.md"]),
  // A.5 Assessing impacts of AI systems
  a("A.5.2", "AI system impact assessment process", "applied", ["PC-27", "PC-23"], "An impact assessment per agent and feature, with a risk register; assessed by the maintainer alone.", ["docs/compliance/ai-impact-assessment.md"]),
  a("A.5.3", "Documentation of AI system impact assessments", "applied", ["PC-27"], "The assessment is a versioned document with owners and a review date.", ["docs/compliance/ai-impact-assessment.md"]),
  a("A.5.4", "Assessing AI system impact on individuals or groups of individuals", "applied", ["PC-27"], "Its section on individuals and groups (suppliers held for a check, approvers); no affected party was consulted.", ["docs/compliance/ai-impact-assessment.md"]),
  a("A.5.5", "Assessing societal impacts of AI systems", "applied", ["PC-27"], "Its section on society: test money only, nothing personal on the public chain.", ["docs/compliance/ai-impact-assessment.md"]),
  // A.6 AI system life cycle
  a("A.6.1.2", "Objectives for responsible development of AI system", "applied", ["PC-27"], "The principle that no model output moves money, and the invariants that hold it.", ["docs/compliance/ai-policy.md", "docs/assurance.md"]),
  a("A.6.1.3", "Processes for responsible AI system design and development", "applied", ["PC-21", "PC-19"], "Changes by pull request with CI and an AI security review; a change to an agent's model or prompt lands only with its eval run (the change gate).", ["CONTRIBUTING.md", "docs/compliance/ai-technical-documentation.md"]),
  a("A.6.2.2", "AI system requirements and specification", "applied", ["PC-37"], "The money-path invariants, each with the function that enforces it and its tests.", ["docs/assurance.md"]),
  a("A.6.2.3", "Documentation of AI system design and development", "applied", ["PC-37"], "The technical documentation in Annex IV's order, drawn from the repository.", ["docs/compliance/ai-technical-documentation.md"]),
  a("A.6.2.4", "AI system verification and validation", "applied", ["PC-19"], "Evals per agent and model, the red team, the tamper matrix, the nightly agent run with regression bands.", ["docs/agent-evals.md", "docs/runs/agents-nightly.md"]),
  a("A.6.2.5", "AI system deployment", "applied", ["PC-28", "PC-21"], "The agents are off by default and switched on per flag after their evals; signed releases; instructions for use for a deployer.", ["docs/compliance/instructions-for-use.md"]),
  a("A.6.2.6", "AI system operation and monitoring", "applied", ["PC-15", "PC-11", "PC-13"], "Refusals, holds and reconciliation in the ledger; the AI incident monitors on the health page; a written monitoring plan and AI incident path.", ["docs/compliance/incident-response.md", "docs/compliance/qms.md"]),
  a("A.6.2.7", "AI system technical documentation", "applied", ["PC-37"], "The technical documentation and the system card, generated from the code and the eval manifest.", ["docs/compliance/ai-technical-documentation.md", "docs/system-card.md"]),
  a("A.6.2.8", "AI system recording of event logs", "applied", ["PC-10", "PC-16", "PC-01"], "A hash-chained audit log; each agent run and reading with its model, request id and the hashes of its request.", ["docs/compliance/retention.md"]),
  // A.7 Data for AI systems
  a("A.7.2", "Data for development and enhancement of AI system", "excluded", [], "Purser trains and fine-tunes no model; it calls Anthropic's models as they are. The eval cases are written by hand and kept in the repository.", ["docs/agent-evals.md"]),
  a("A.7.3", "Acquisition of data", "excluded", [], "No data is acquired to develop a model (see A.7.2). The documents a model reads in use are covered by A.7.4 to A.7.6.", []),
  a("A.7.4", "Quality of data for AI systems", "applied", ["PC-13", "PC-16"], "Documents read in use are screened for injected instructions and hidden characters; every reading is checked by code against its schema before use.", ["docs/fraud-and-injection.md"]),
  a("A.7.5", "Data provenance", "applied", ["PC-16"], "Each document a model read, by its hash per reading; Purser trains no model.", []),
  a("A.7.6", "Data preparation", "applied", ["PC-17", "PC-13"], "Before a document reaches a model, secrets are redacted and its own tags are taken out so it cannot end its block early.", ["docs/fraud-and-injection.md"]),
  // A.8 Information for interested parties of AI systems
  a("A.8.2", "System documentation and information for users", "applied", ["PC-22", "PC-12"], "Pages say who wrote each line (Claude or code), machine-readably too, and a chat says it is an AI before the first message; the system card and the instructions for use.", ["docs/compliance/instructions-for-use.md", "docs/system-card.md", "docs/compliance/ai-act-classification.md"]),
  a("A.8.3", "External reporting", "applied", ["PC-29", "PC-22"], "Interested parties report adverse impacts through the security route or an issue; no external report has been made.", ["SECURITY.md"]),
  a("A.8.4", "Communication of incidents", "applied", ["PC-29", "PC-20"], "A communication plan per class; one person holds the incident roles today, with no deputy.", ["docs/compliance/incident-response.md"]),
  a("A.8.5", "Information for interested parties", "applied", ["PC-28", "PC-22"], "What the system is, does and cannot do, for deployers and approvers, in the instructions for use and the system card.", ["docs/compliance/instructions-for-use.md", "docs/system-card.md"]),
  // A.9 Use of AI systems
  a("A.9.2", "Processes for responsible use of AI systems", "applied", ["PC-01", "PC-03", "PC-05"], "Above its limit a payment needs the CFO's passkey over the exact terms; limits as hashed policy versions; four eyes.", ["docs/compliance/ai-policy.md"]),
  a("A.9.3", "Objectives for responsible use of AI system", "applied", ["PC-27"], "The AI policy's acceptable use, and the uses it prohibits.", ["docs/compliance/ai-policy.md"]),
  a("A.9.4", "Intended use of the AI system", "applied", ["PC-07", "PC-09", "PC-11"], "Each agent held to its own tools and mandate; a call outside them is refused and recorded.", ["docs/compliance/instructions-for-use.md"]),
  // A.10 Third-party and customer relationships
  a("A.10.2", "Allocating responsibilities", "applied", ["PC-24"], "Who does what between Purser, a deploying company and its providers.", ["docs/compliance/instructions-for-use.md"]),
  a("A.10.3", "Suppliers", "applied", ["PC-30", "PC-27", "PC-15"], "The register and the AI policy's supplier rules, resting on the suppliers' public documents; Anthropic's data retention is to confirm by the owner.", ["docs/compliance/third-parties.md"]),
  a("A.10.4", "Customers", "applied", ["PC-28", "PC-38"], "The instructions for use and a data processing agreement template for a company using Purser Cloud; none signed.", ["docs/compliance/instructions-for-use.md", "docs/compliance/templates/dpa.md"]),
];

const DECISION_WORDS: Record<Decision, string> = { applied: "applied", excluded: "excluded", gap: "**gap**" };

export function soaMarkdown(rows: readonly SoaRow[] = SOA): string {
  const n = (d: Decision) => rows.filter((r) => r.decision === d).length;
  const link = (p: string) => `[${p.split("/").pop()}](${p.startsWith("docs/compliance/") ? p.slice("docs/compliance/".length) : `../../${p}`})`;
  const L: string[] = [];
  L.push("# ISO/IEC 42001:2023 Statement of Applicability", "");
  L.push("<!-- Generated by npm run compliance:controls from src/compliance/iso42001Soa.ts. Do not edit by hand. -->", "");
  L.push(`Every Annex A reference control of ISO/IEC 42001:2023, as of ${SOA_AS_OF}: ${rows.length} controls, ${n("applied")} applied, ${n("excluded")} excluded with the reason, ${n("gap")} gaps. "Applied" names the Purser controls ([controls.md](controls.md)) and documents that apply it; it does not say they are sufficient. Where the control map has a row for the same Annex A control, a test holds the two to each other (\`test/compliance-iso42001-soa.test.ts\`).`, "");
  L.push(`> [!NOTE]`, `> ${HONEST_LINE}`, "");
  L.push("| Control | Title | Decision | Purser controls | How, or why not | Documents |", "|---|---|---|---|---|---|");
  for (const r of rows) L.push(`| ${r.id} | ${r.title} | ${DECISION_WORDS[r.decision]} | ${r.controls.join(", ") || "none"} | ${r.how.replace(/\\/g, "\\\\").replace(/\|/g, "\\|")} | ${r.docs.map(link).join(", ")} |`);
  L.push("");
  return L.join("\n");
}
