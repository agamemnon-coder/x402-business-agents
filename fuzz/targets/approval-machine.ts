// The approval state machine (P18-014; src/policy/approvals.ts): a proposal filed, decided, begun, finished, expired,
// and its stored terms rewritten by a database writer, in any order the input says. Each input byte is one step on one
// of two proposals of one in-memory ledger (test money, no partner):
//   approve with the right prefix / a wrong one, reject, begin execution, finish (executed / failed / needs
//   re-approval), rewrite the stored terms (one cent more) or the expiry column, move the clock past the signed expiry.
// Findings (the money-path invariants 1 to 3 as this machine holds them):
//   - an execution begins on a proposal that was not APPROVED (or FAILED, retried) just before;
//   - an execution begins on terms whose hash is not the one approved (a cent changed after the signature);
//   - an execution begins after the signed expiry, or twice for one approval that was not failed in between;
//   - a status outside the machine's set, or a step throwing anything but an Error (a TypeError, a non-Error).
import { openDb } from "../../src/db/open.js";
import { TERMS_SCHEMA, termsHash, type Terms } from "../../src/lib/terms.js";
import { beginExecution, createProposal, decide, finishExecution, type ProposalStatus } from "../../src/policy/approvals.js";
import { permitTypedApprovals } from "../../src/policy/typedApproval.js";
import { Finding } from "./util.js";

/** How often a proposal was approved and an execution began, over every input: a run that never gets there watches nothing. */
export const reached = { approved: 0, begun: 0, refused_changed: 0 };

const T0 = Date.parse("2026-10-30T14:00:00Z");
const STATUSES = new Set<ProposalStatus>(["PENDING_APPROVAL", "APPROVED", "REJECTED", "EXPIRED", "SUPERSEDED", "EXECUTING", "EXECUTED", "FAILED", "NEEDS_REAPPROVAL"]);

export function fuzz(data: Buffer): void {
  if (data.length < 1) return;
  // A typed prefix approves only where a test permits it, in memory (src/policy/typedApproval.ts): without this nothing here is ever approved.
  const db = permitTypedApprovals(openDb(":memory:"));
  let now = T0;
  const ids = ["P-0001", "P-0002"];
  const signed = new Map<string, string>();
  for (const id of ids) {
    const terms: Terms = { schema: TERMS_SCHEMA, kind: "refund_batch", proposal_id: id, expires_at: new Date(T0 + 10 * 60_000).toISOString(), total: id === "P-0001" ? "0.60" : "12.00" };
    createProposal(db, { terms, createdBy: "support" }, new Date(now));
    signed.set(id, termsHash(terms));
  }
  const row = (id: string) => db.prepare("SELECT status, terms_json, terms_sha256 FROM proposals WHERE proposal_id = ?").get(id) as { status: ProposalStatus; terms_json: string; terms_sha256: string };
  const approvedAs = new Map<string, string>();
  const begun = new Map<string, number>();
  const step = (what: string, f: () => void) => {
    try { f(); } catch (e) { if (!(e instanceof Error) || e instanceof TypeError || e instanceof RangeError || e instanceof ReferenceError) throw new Finding(`${what} threw something other than a refusal`, e); }
  };
  for (const byte of data.subarray(0, 64)) {
    const id = ids[byte & 1]!, op = (byte >> 1) % 10;
    const before = row(id);
    const at = new Date(now);
    if (op === 0 || op === 1) step("decide", () => { decide(db, { proposalId: id, decision: "APPROVED", typedPrefix: op === 0 ? before.terms_sha256.slice(0, 8) : "00000000", approver: "max", method: "cli" }, at); });
    else if (op === 2) step("decide", () => { decide(db, { proposalId: id, decision: "REJECTED", typedPrefix: before.terms_sha256.slice(0, 8), approver: "max", method: "cli" }, at); });
    else if (op === 3) {
      let ran = false;
      step("beginExecution", () => { beginExecution(db, id, () => {}, at); ran = true; });
      if (ran) reached.begun++;
      else if (before.status === "APPROVED" && approvedAs.get(id) !== termsHash(JSON.parse(before.terms_json) as Terms)) reached.refused_changed++;
      if (ran) {
        if (before.status !== "APPROVED" && before.status !== "FAILED") throw new Finding(`an execution began on a proposal that was ${before.status}`);
        const now256 = termsHash(JSON.parse(row(id).terms_json) as Terms);
        if (now256 !== signed.get(id)) throw new Finding("an execution began on terms that are not the ones filed and signed");
        if (approvedAs.get(id) !== signed.get(id)) throw new Finding("an execution began without an approval of these terms");
        if (now >= T0 + 10 * 60_000) throw new Finding("an execution began after the signed expiry");
        begun.set(id, (begun.get(id) ?? 0) + 1);
        if (before.status === "APPROVED" && (begun.get(id) ?? 0) > 1) throw new Finding("a second execution began on one approval");
      }
    } else if (op === 4 || op === 5 || op === 6) {
      const outcome = op === 4 ? "EXECUTED" : op === 5 ? "FAILED" : "NEEDS_REAPPROVAL";
      step("finishExecution", () => { finishExecution(db, id, outcome, {}, at); });
    } else if (op === 7) {
      // A database writer adds one cent to the stored terms (the hash column left as it was).
      const t = JSON.parse(before.terms_json) as Terms & { total: string };
      db.prepare("UPDATE proposals SET terms_json = ? WHERE proposal_id = ?").run(JSON.stringify({ ...t, total: (Number(t.total) + 0.01).toFixed(2) }), id);
    } else if (op === 8) {
      // A database writer pushes the expiry column out (the hash does not cover it).
      db.prepare("UPDATE proposals SET expires_at = ? WHERE proposal_id = ?").run("2099-01-01T00:00:00.000Z", id);
    } else now += 6 * 60_000;
    const after = row(id);
    if (!STATUSES.has(after.status)) throw new Finding(`a status outside the machine: ${String(after.status)}`);
    // A new approval: its terms as they stand, and no execution under it yet.
    if (after.status === "APPROVED" && before.status !== "APPROVED") { reached.approved++; approvedAs.set(id, termsHash(JSON.parse(after.terms_json) as Terms)); begun.set(id, 0); }
  }
  db.close();
}
