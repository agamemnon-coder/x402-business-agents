// What the function does with one request from the internet (./events.ts hands it over; infra/azure/services/events.md).
//   - Microsoft asks whether this address is ours: the token it sent is given back, as plain text and nothing else
//   - Microsoft says that something changed: a request to look goes on the queue. Of the notice only the subscription's id is
//     used, and only when the secret word given to Microsoft with the subscription (clientState) is in it. Everybody may
//     write here, also through Microsoft: a subscription of somebody else's can name this address. So the word decides, not
//     where a request came from
// The function does not have the word, only its SHA-256: whoever reads its settings cannot make a notice.
import { createHash, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import type { Bus } from "../../../../cloud/node-host/azure/mailBus.js";
import { GUID, lookMessage, type What } from "../../../../cloud/node-host/azure/eventsMessage.js";

export interface Asked { method: string; query: Record<string, string | undefined>; body: string | null }
export interface Answer { status: number; headers: Record<string, string>; body: string }
export type Say = (level: "warn" | "error", event: string, detail?: Record<string, number | string>) => void;

export interface ReceiverOptions {
  /** SHA-256 of the word, or of two while it is being replaced. */
  states: readonly Buffer[];
  bus: Pick<Bus, "send">;
  say: Say;
  now?: () => number;
  /** Longest one request waits for the queue. */
  withinMs?: number;
}

/** A notice is about half a kilobyte. The platform refuses more than this before the code runs (FUNCTIONS_REQUEST_BODY_SIZE_LIMIT). */
export const MAX_BODY = 256 * 1024;
/** Microsoft's token is about a hundred characters, and it may change. */
const MAX_TOKEN = 2_048;
/** Mailboxes one request may speak of. The rest is found by the slow look. */
export const MAX_MAILBOXES = 100;
/** Requests one instance answers: so many at once, and then so many a second. There is one instance (events.bicep). */
export const BURST = 100, A_SECOND = 20;
/** What a stranger can bring about is said once in this time, with how often: the log has a day's limit, and the server's own words share it. */
export const SAID_AGAIN_MS = 60_000;
/** Microsoft waits 3 seconds for a first notice and 10 for one it sends again. */
const WITHIN_MS = 8_000;

const Notices = z.object({ value: z.array(z.unknown()) });
/** Every other field of a notice is left where it is. */
const Notice = z.object({ subscriptionId: z.string().max(64).toLowerCase().regex(GUID), clientState: z.string().max(512) });

const HEADERS = { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'; sandbox" };
const answer = (status: number, body = "", more: Record<string, string> = {}): Answer => ({ status, headers: { ...HEADERS, ...more }, body });
const sha256 = (s: string): Buffer => createHash("sha256").update(s, "utf8").digest();

/** Whether it is the word. Both sides are digests of 32 bytes and every one is compared, so how long it takes says nothing. */
function known(clientState: string, states: readonly Buffer[]): boolean {
  const got = sha256(clientState);
  let is = false;
  for (const s of states) is = timingSafeEqual(got, s) || is;
  return is;
}

export function receiver(o: ReceiverOptions): (what: What, r: Asked) => Promise<Answer> {
  if (!o.states.length || o.states.some((s) => s.byteLength !== 32)) throw new Error("the digest of the clientState is not one");
  const now = o.now ?? Date.now;
  let left = BURST, last = now();
  const mayGoOn = (): boolean => {
    const t = now();
    left = Math.min(BURST, left + Math.max(0, t - last) / 1000 * A_SECOND);
    last = t;
    if (left < 1) return false;
    left--;
    return true;
  };

  const waits = new Map<string, { count: number; since: number }>();
  const seldom = (event: string, count: number): void => {
    const t = now(), w = waits.get(event) ?? { count: 0, since: -Infinity };
    w.count += count;
    if (t >= w.since && t - w.since < SAID_AGAIN_MS) { waits.set(event, w); return; }
    o.say("warn", event, { count: w.count });
    waits.set(event, { count: 0, since: t });
  };

  return async (what, r) => {
    // Not taken: Microsoft sends it again for up to four hours.
    if (!mayGoOn()) { seldom("events_too_often", 1); return answer(429, "", { "retry-after": "10" }); }
    if (r.method !== "POST") return answer(405, "", { allow: "POST" });

    const token = r.query.validationToken;
    if (token !== undefined) return token && token.length <= MAX_TOKEN ? answer(200, token) : answer(400);

    if (r.body === null || !r.body) return answer(400);
    if (Buffer.byteLength(r.body) > MAX_BODY) return answer(413);
    let said: unknown = null;
    try { said = JSON.parse(r.body); } catch { /* no notice, below */ }
    const list = Notices.safeParse(said);
    if (!list.success) return answer(400);

    // One by one: Microsoft puts notices of several subscriptions in one request, and one that is not ours spoils no other.
    const about = new Set<string>();
    let refused = 0;
    for (const x of list.data.value) {
      const n = Notice.safeParse(x);
      if (n.success && known(n.data.clientState, o.states)) about.add(n.data.subscriptionId); else refused++;
    }
    if (refused) seldom("events_not_ours", refused);
    if (about.size > MAX_MAILBOXES) o.say("error", "events_too_many", { left_out: about.size - MAX_MAILBOXES });
    const at = now(), all = Promise.all([...about].slice(0, MAX_MAILBOXES).map((subscription) => {
      const m = lookMessage({ what, subscription }, at);
      return o.bus.send(m.body, { id: m.id, at: m.at });
    }));
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<never>((_, no) => { timer = setTimeout(() => { no(new Error("the queue took too long")); }, o.withinMs ?? WITHIN_MS); });
    try { await Promise.race([all, late]); } catch (e) {
      o.say("error", "events_not_queued", { error: e instanceof Error ? e.message.slice(0, 200) : "unknown" });
      // Sent again, it is the same message, or one more look.
      return answer(503, "", { "retry-after": "10" });
    } finally { clearTimeout(timer); }
    // The same answer for one that is not ours: it says nothing, and anything else would have Microsoft send it again for hours.
    return answer(202);
  };
}
