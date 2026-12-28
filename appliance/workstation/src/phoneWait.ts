// The OS shows a payment that waits for the CFO's Face ID and waits for the phone (X-591-047; docs/phone-approval.md).
// Approving stays the CFO's passkey on the iPhone, in Purser Cloud: this machine has no way to approve, and does not
// claim an approval it cannot verify. It pins what it showed (the terms' hash, the amount, the currency, the payee) and
// reads Purser Cloud's queue (pending_approvals, through the read-only connector) until the entry leaves it:
//
//   left_queue      the entry is no longer waiting: signed on the phone, or cancelled; Purser Cloud
//                   says which, this machine says only that it left
//   terms_changed   the entry still waits, but its terms are no longer the ones shown: the CFO must look again (one
//                   cent changed after it was shown is never waited on as if it were the same payment)
//   not_waiting     it was not in the queue when the wait began
//   cloud_unreadable the Cloud did not answer, or answered something that does not parse: never read as "approved"
//   timeout         still waiting after the time allowed; the page may wait again
import type { Waiting } from "./approvalsView.js";

export type PhoneWaitOutcome = "left_queue" | "terms_changed" | "not_waiting" | "cloud_unreadable" | "timeout";
export interface PhoneWait { outcome: PhoneWaitOutcome; shown: Waiting | null; polls: number; says: string }

export const WAIT_INTERVAL_MS = 3_000;
export const WAIT_TIMEOUT_MS = 120_000;

const pinned = (w: Waiting) => JSON.stringify([w.terms_sha256, w.amount, w.currency, w.payee]);
const SAYS: Record<PhoneWaitOutcome, string> = {
  left_queue: "It is no longer waiting in Purser Cloud: signed with Face ID on the phone, or cancelled. Purser Cloud says which.",
  terms_changed: "Its terms changed while it waited: what was shown is not what waits now. Look at it again before the phone signs anything.",
  not_waiting: "Purser Cloud has no such payment waiting.",
  cloud_unreadable: "Purser Cloud did not answer in a way this machine can read: nothing is assumed approved.",
  timeout: "Still waiting for Face ID on the phone.",
};

/** `shownSha`: the hash of the exact terms the page showed (./exactTerms.ts); `sha`: the one Purser Cloud holds now, read
 *  with each look (null: not to be read). Other terms than the ones shown are never waited on. */
export async function waitForPhone(o: { read: () => Promise<Waiting[]>; proposalId: string; shownSha?: string; sha?: () => Promise<string | null>; intervalMs?: number; timeoutMs?: number; sleep?: (ms: number) => Promise<void>; now?: () => number }): Promise<PhoneWait> {
  const interval = o.intervalMs ?? WAIT_INTERVAL_MS, timeout = o.timeoutMs ?? WAIT_TIMEOUT_MS;
  const sleep = o.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const now = o.now ?? Date.now;
  const done = (outcome: PhoneWaitOutcome, shown: Waiting | null, polls: number): PhoneWait => ({ outcome, shown, polls, says: SAYS[outcome] });
  const look = async (): Promise<Waiting[] | null> => { try { return await o.read(); } catch { return null; } };
  const first = await look();
  if (!first) return done("cloud_unreadable", null, 1);
  const shown = first.find((w) => w.proposal_id === o.proposalId) ?? null;
  if (!shown) return done("not_waiting", null, 1);
  const changed = async (): Promise<boolean> => { if (!o.shownSha || !o.sha) return false; const h = await o.sha().catch(() => null); return h !== null && h !== o.shownSha; };
  if (await changed()) return done("terms_changed", shown, 1);
  const start = now();
  let polls = 1;
  while (now() - start < timeout) {
    await sleep(interval);
    const q = await look();
    polls++;
    if (!q) return done("cloud_unreadable", shown, polls);
    const w = q.find((x) => x.proposal_id === o.proposalId);
    if (!w) return done("left_queue", shown, polls);
    if (pinned(w) !== pinned(shown) || await changed()) return done("terms_changed", shown, polls);
  }
  return done("timeout", shown, polls);
}
