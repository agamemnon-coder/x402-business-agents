// The Crypto Steward's proposals in the audit trail: one crypto.steward_proposal row when a finding first appears (or
// its severity changes), and one when it is gone (status resolved: the person's change landed, and the next run no
// longer sees it). A row is a proposal for a person, never an action: it names the step that executes it (a reviewed
// pull request, or the owner's own rotation command) and says that the steward executes nothing. Rows come from the
// deterministic findings only, never from the model's briefing.
//
// Pure: from the rows already in the trail and a report, the rows to append. The caller appends them with the audit
// log's own writer (src/cli/cryptoSteward.ts recordProposals), so this directory never imports it.

import type { Json } from "@metalntwx/metal-pay/mandates";
import type { StewardReport } from "./findings.js";

export const PROPOSAL_EVENT = "crypto.steward_proposal";

/** Each proposal's latest state, by finding id, from the payloads of the PROPOSAL_EVENT rows in sequence order. */
export function latestProposals(payloads: readonly string[]): Map<string, { severity: string; status: string }> {
  const out = new Map<string, { severity: string; status: string }>();
  for (const text of payloads) {
    let p: { finding_id?: unknown; severity?: unknown; status?: unknown };
    try { p = JSON.parse(text) as typeof p; } catch { continue; }
    if (typeof p.finding_id === "string") out.set(p.finding_id, { severity: String(p.severity), status: String(p.status) });
  }
  return out;
}

/** The rows to append: subject (the finding id) and payload. */
export function proposalRows(previous: ReadonlyMap<string, { severity: string; status: string }>, r: StewardReport): { subject: string; payload: Json; status: "proposed" | "resolved" }[] {
  const rows: { subject: string; payload: Json; status: "proposed" | "resolved" }[] = [];
  for (const f of r.findings) {
    const was = previous.get(f.id);
    if (was && was.status === "proposed" && was.severity === f.severity) continue;
    rows.push({
      subject: f.id, status: "proposed",
      payload: {
        finding_id: f.id, kind: f.kind, severity: f.severity, subject: f.subject, title: f.title,
        action: f.proposal.action, summary: f.proposal.summary, steps: f.proposal.steps, evidence: f.evidence,
        status: "proposed", needs: "a person's approval: the steward executes nothing", policy: r.policy, as_of: r.as_of,
      },
    });
  }
  const current = new Set(r.findings.map((f) => f.id));
  for (const [id, was] of previous) {
    if (was.status !== "proposed" || current.has(id)) continue;
    rows.push({ subject: id, status: "resolved", payload: { finding_id: id, status: "resolved", note: "the finding is no longer seen", policy: r.policy, as_of: r.as_of } });
  }
  return rows;
}
