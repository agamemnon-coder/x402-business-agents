// What a host asks before the last checks of a create at a bank, because its answer can take seconds: whether the copy of the
// company's audit log outside the Node host has this very ledger (cloud/src/engine/auditCopied.ts). Every executor asks it
// here first and makes its last checks afterwards, so each of those is as fresh at the create as it is without the question.
// What it refuses holds the payment as those checks do for any other reason.
//
// The rail refuses a create it was not asked for (src/airwallex/routedRail.ts halt), so a new road to the bank cannot leave it
// out. A rail without it, as on Cloudflare and on a runner, asks nothing and refuses nothing.
import type { RoutedRail } from "../airwallex/routedRail.js";
import type { DB } from "../db/open.js";
import type { CreateKind } from "../policy/emergencyStop.js";
import { windowOver } from "../policy/submitSeal.js";

/**
 * Why nothing may be sent under `ref`, or null. By its answer every row of the audit log so far is in the copy: that the
 * payment began, above all. Asked only when a create is about to follow: what the bank already has is adopted without it.
 * The window the approver signed for is looked at after the wait, since a conversion's own last checks do not look at it.
 */
export async function askedFirst(db: DB, rail: unknown, what: CreateKind, ref: string, t: { expires_at: string }, now: () => Date): Promise<string | null> {
  return asksFirst(rail) ? await (rail as RoutedRail).beforeCreate(what, ref) ?? windowOver(db, t, now()) : null;
}

/** Whether this rail's host is asked at all. If so, a floor judged when the payment began is judged again after its answer. */
export const asksFirst = (rail: unknown): boolean => !!(rail as Pick<RoutedRail, "first">).first;
