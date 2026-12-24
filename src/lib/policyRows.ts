// One rule for every reader of a `policy.changed` row (24 Dec 2026): a policy change runs once, in one transaction, so the
// CFO's signature behind it stands for the first row that names it with that value, and for no later one, however true a
// copy it is. Without it, whoever can write the ledger's file and holds no key gives back what the CFO took away: the row
// of an old, higher limit, of a revoked task mandate or of a card's old raise, appended again, is a true row of a signed
// change, and neither the hash chain nor a signed checkpoint sees anything wrong with it.
//
// Apart, with no ledger behind it, so the Worker reads its copy of the log by the same rule (cloud/src/ask/own.ts).
// Asked by: src/lib/aloneRule.ts (the limit to pay alone), src/policy/signedPolicyValue.ts (the post-quantum settings),
// taskMandates.ts, entities.ts, cardRaise.ts and emergencyStop.ts beside it. A new reader that lets a signed row loosen
// anything asks here too. test/policy-change-replay.test.ts holds each of them to it.

/** A row of the audit log about one policy key; `event` where the rows read are not only `policy.changed`. */
export interface PolicyRow { seq: number; event?: string; payload_json: string }

/** The change a row names and the value it says it set; null where it names none. */
function named(r: PolicyRow): { id: string; to: unknown } | null {
  if (r.event !== undefined && r.event !== "policy.changed") return null;
  try {
    const p = JSON.parse(r.payload_json) as { proposal_id?: unknown; to?: unknown } | null;
    return typeof p?.proposal_id === "string" ? { id: p.proposal_id, to: p.to } : null;
  } catch { return null; }
}

/**
 * Whether `row` only repeats an earlier row of the same key: `rows` (every row of that key, in any order) holds one before
 * it that names the same policy change with the same value. The signature then stands behind that one, not behind `row`.
 */
export function repeatsEarlierChange(rows: readonly PolicyRow[], row: PolicyRow): boolean {
  const n = named(row);
  return n !== null && rows.some((r) => { const e = r.seq < row.seq ? named(r) : null; return e !== null && e.id === n.id && e.to === n.to; });
}
