// What a closed company's engine may still do (review of 21 Dec 2026). A company that closed has approval keys and
// perhaps a signed payment left in its engine until the keys are dropped (../closing.ts) and the purge wipes it, and an
// engine already loaded is not opened again, so asking once at the start is not enough. Asked, in the cloud's database:
//
//   - before every action (the Durable Object's call(), ./object.ts, and its Node twin, ./node.ts): only CLOSED_ACTS
//     pass for a closed company. Both only take away: they add, approve and pay nothing;
//   - in the object's alarm, before a payment whose cancel window ended is retried and before anything is resumed: for a
//     closed company neither happens, and only the payouts already at Airwallex are looked up (reads; never a create);
//   - at the rail, immediately before every create at either bank (./awxWire.ts): a payment under way while the company
//     closes stops there.
//
// A company whose row is gone counts as closed. A row that cannot be read is not "open": the action is refused, and the
// alarm keeps its windows and asks again. One read that fails is asked again at once, up to twice (askedAgain, joined
// review of 22 Dec, finding 43): at the rail a refusal ends a signed payment, so one lost answer must not be one. Reads
// only, always one company's row.
import type { Sql } from "../store.js";
import { ERASED_WORDS } from "./openable.js";

/** The actions a closed company's engine still takes: the approval keys dropped, and the wipe. */
export const CLOSED_ACTS: ReadonlySet<string> = new Set(["forgetPasskey", "wipe"]);
export const CLOSED_WORDS = "this company is closed: its engine only drops the approval keys, looks up the payouts already sent and wipes";
export const UNREADABLE_WORDS = "whether this company is open could not be read; nothing is done until it can";

/** The waits before a read that failed is asked again: short, since a payment stands still for them. */
const ASK_AGAIN_MS = [50, 200];
/** Asks, and asks again while the answer says it could not be read; the last answer stands. */
export async function askedAgain<T>(ask: () => Promise<T>, unread: (answer: T) => boolean): Promise<T> {
  let answer = await ask();
  for (const ms of ASK_AGAIN_MS) {
    if (!unread(answer)) break;
    await new Promise((r) => setTimeout(r, ms));
    answer = await ask();
  }
  return answer;
}

export type CompanyState = "open" | "closed" | "unreadable";

export async function companyState(sql: Sql, tenantId: string): Promise<CompanyState> {
  const words = await closedWords(sql, tenantId);
  return words === null ? "open" : words === UNREADABLE_WORDS ? "unreadable" : "closed";
}

/** Why this company's engine does nothing now but CLOSED_ACTS, or null while the company is open. */
export const closedWords = (sql: Sql, tenantId: string): Promise<string | null> => askedAgain(() => wordsNow(sql, tenantId), (w) => w === UNREADABLE_WORDS);

async function wordsNow(sql: Sql, tenantId: string): Promise<string | null> {
  try {
    const t = await sql.first<{ name: string; closed_at: string | null }>("SELECT name, closed_at FROM tenants WHERE id = ?", [tenantId]);
    if (!t) return "no such company";
    // Said as ./openable.ts says it: an erased company's engine does not even open.
    if (t.name === "[purged]" || t.name === "[swept]") return ERASED_WORDS;
    return t.closed_at === null ? null : CLOSED_WORDS;
  } catch { return UNREADABLE_WORDS; }
}

/** Throws when this action may not run now; CLOSED_ACTS always may. */
export async function refuseWhenClosed(sql: Sql, tenantId: string, method: string): Promise<void> {
  if (CLOSED_ACTS.has(method)) return;
  const words = await closedWords(sql, tenantId);
  if (words) throw new Error(words);
}
