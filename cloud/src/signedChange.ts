// Whether a `policy.changed` row in this company's copy of its audit log stands on a change that was signed and ran (24 Dec
// 2026, money-path review), for the two places that read one here: the limit said in words (./ask/own.ts) and the
// emergency stop of a company whose runner keeps the books (./app.ts companyStop). The copy holds the log's rows, not the
// terms or the signatures, so this is what the rows alone can say: the change they name was made, signed with a passkey
// over the same terms hash, and was running when the row was written. The engine and the runner write a change's rows
// between its own proposal.executing and proposal.executed (src/executors/policyChange.ts), so a row added later, a copy or
// an old change's name under another setting or value, lies outside. What it cannot see, of whoever writes the runner's
// ledger file: a whole signed change made up, row by row; and, easier, a signed change that never ran, of any setting,
// completed there. Its created and approved rows are true ones, so a proposal.executing, a row of the emergency stop with
// "off" and a proposal.executed are enough: with no terms in the copy, the row's value is compared with nothing. Two
// readers of the ledger itself verify the signature and compare the value with the signed terms: the cards' limits and
// controls (src/policy/cardRaise.ts) and the post-quantum settings (src/policy/signedPolicyValue.ts). The runner's own
// emergency stop does not: it is a row of the settings, which whoever writes the ledger's file can change.
import type { TenantDb } from "./tenant.js";

const obj = (json: string): Record<string, unknown> => { try { return (JSON.parse(json) ?? {}) as Record<string, unknown>; } catch { return {}; } };

/** The policy change `row` names, when it was signed with a passkey and `row` was written while it ran; else null. */
export async function changeBehind(db: TenantDb, row: { seq: number; payload_json: string }): Promise<string | null> {
  const id = obj(row.payload_json).proposal_id;
  if (typeof id !== "string") return null;
  const of = await db.select<{ seq: number; event: string; payload_json: string }>("audit_rows", { subject: id, event: { in: ["proposal.created", "proposal.approved", "proposal.executing", "proposal.executed"] } }, { order: ["seq"] });
  const first = (event: string) => of.find((r) => r.event === event);
  const made = obj(first("proposal.created")?.payload_json ?? "{}"), yes = obj(first("proposal.approved")?.payload_json ?? "{}"), done = first("proposal.executed");
  if (made.kind !== "policy_change" || yes.method !== "passkey" || typeof made.terms_sha256 !== "string" || made.terms_sha256 !== yes.terms_sha256 || !done) return null;
  const began = of.filter((r) => r.event === "proposal.executing" && r.seq < done.seq).at(-1);
  return began && began.seq < row.seq && row.seq < done.seq ? id : null;
}
