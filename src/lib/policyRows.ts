// One rule for every reader that lets a `policy.changed` row loosen something (24 Dec 2026): a policy change runs once, in one transaction, so the
// CFO's signature behind it stands for the first row of a key that names it, and for no later one, whatever value that one
// says: a change sets a key once (checkChanges, src/executors/policyChange.ts), so a second row naming it is never its own. Without it, whoever can write the ledger's file and holds no key gives back what the CFO took away: the row
// of an old, higher limit, of a revoked task mandate or of a card's old raise, appended again, is a true row of a signed
// change, and neither the hash chain nor a signed checkpoint sees anything wrong with it.
//
// Apart, with no ledger behind it, so the Worker reads its copy of the log by the same rule (cloud/src/ask/own.ts).
// Asked by: src/lib/aloneRule.ts (the limit to pay alone), src/policy/signedPolicyValue.ts (the post-quantum settings),
// taskMandates.ts, entities.ts, cardRaise.ts and emergencyStop.ts beside it, and companyStop in cloud/src/app.ts (the stop
// of a company whose runner keeps the books). A new reader of the ledger that lets a signed row loosen anything
// asks here too, compares the row's own value with the signed terms, and refuses a change that did not run (EXECUTED).
// companyStop cannot compare the value: the Worker's copy of the log holds no terms (cloud/src/signedChange.ts says what
// that leaves open). Not asked by what only describes the log: the feeds, the monthly report, and an agent's "paused" in
// the console (cloud/src/consoleData.ts). Held by test/policy-change-replay.test.ts, test/ask-own.test.ts and
// test/agent-cards.test.ts.

/** A row of the audit log about one policy key; `event` where the rows read are not only `policy.changed`. */
export interface PolicyRow { seq: number; event?: string; payload_json: string }

/** The change a row names; null where it names none (an id that is no text names none: its reader refuses it). */
function named(r: PolicyRow): string | null {
  if (r.event !== undefined && r.event !== "policy.changed") return null;
  try {
    const p = JSON.parse(r.payload_json) as { proposal_id?: unknown } | null;
    return typeof p?.proposal_id === "string" ? p.proposal_id : null;
  } catch { return null; }
}

/**
 * Whether `row` only repeats an earlier row of the same key: `rows` (every row of that key, in any order) holds one before
 * it that names the same policy change, with whatever value. The signature then stands behind that one, not behind `row`.
 */
export function repeatsEarlierChange(rows: readonly PolicyRow[], row: PolicyRow): boolean {
  const id = named(row);
  return id !== null && rows.some((r) => r.seq < row.seq && named(r) === id);
}
