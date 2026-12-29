// Hands the messages of a Service Bus queue (./mailBus.ts) to a handler written for Cloudflare Queues, one at a time, and
// does with each what the handler said of it (cloud/src/edge/inbox.ts QueuedMessage):
//   ack()      taken off the queue
//   retry()    again after the delay it named, and with one attempt more; after MAX_RETRIES of them onto the dead queue, as
//              cloud/wrangler.jsonc has it for the Worker
//   neither    again, later. The handler threw, or it said nothing: what was not said to be done is not taken for done
// The lock is renewed while the handler works. A process that dies leaves the lock to run out and the message comes again,
// so a handler must stand being called twice; the Worker's does (inbound_mail is marked once).
import { setTimeout as wait } from "node:timers/promises";
import type { QueuedMessage } from "../../src/edge/inbox.js";
import { logEvent } from "../../src/log.js";
import type { Bus, Taken } from "./mailBus.js";

/** The lock of a message in infra/azure/services/mail.bicep (lockDuration PT1M). */
export const LOCK_MS = 60_000;
/** max_retries in cloud/wrangler.jsonc. */
export const MAX_RETRIES = 8;
/** How long one receive waits for a message: an empty queue is asked about twice a minute. */
const WAIT_SECONDS = 30;

export interface ConsumerOptions {
  bus: Bus;
  handle: (m: QueuedMessage) => Promise<void>;
  /** What a body has to be, or null for one that is no message of this queue: that one goes to the dead queue unread. */
  read: (body: unknown) => unknown;
  lockMs?: number;
  /** Counts on when the machine's clock is set. */
  steady?: () => number;
}

export interface Consumer {
  /** Takes one message, if one comes, and settles it. */
  one(stop?: AbortSignal): Promise<boolean>;
  /** Goes on until `stop`; ends when the message under way is settled. */
  run(stop: AbortSignal): Promise<void>;
}

const words = (e: unknown): string => (e instanceof Error ? e.message : String(e)).slice(0, 300);

export function consumer(o: ConsumerOptions): Consumer {
  const lockMs = o.lockMs ?? LOCK_MS, steady = o.steady ?? (() => performance.now()), queue = o.bus.queue;

  const dead = async (m: Taken, why: string): Promise<void> => {
    logEvent("error", "azure_message_dead", { queue, sequence: m.sequence, attempts: m.attempts, why });
    await o.bus.deadLetter(m, why);
  };

  const settle = async (m: Taken, said: { ack: true } | { ack: false; delaySeconds: number }): Promise<void> => {
    if (said.ack) {
      if (!(await o.bus.complete(m))) logEvent("warn", "azure_message_lock_lost", { queue, sequence: m.sequence });
    } else if (m.attempts > MAX_RETRIES) await dead(m, `not done after ${m.attempts} attempts`);
    else if (said.delaySeconds > 0) await o.bus.later(m, said.delaySeconds);
    else await o.bus.abandon(m);
  };

  const one = async (stop?: AbortSignal): Promise<boolean> => {
    const m = await o.bus.receive(WAIT_SECONDS, stop);
    if (!m) return false;
    // It was handed out more often than a handler can have asked for: each time the process ended in the middle of it.
    if (m.attempts > MAX_RETRIES + 1) { await dead(m, `handed out ${m.attempts} times and never settled`); return true; }
    let body: unknown = null;
    try { body = o.read(JSON.parse(m.body)); } catch { /* not JSON: no message of this queue */ }
    if (body === null) { await dead(m, "not a message of this queue"); return true; }

    // Until when the lock is this process's by its own clock. A renewal that was not answered adds nothing.
    let until = steady() + lockMs, lost = false;
    const keep = setInterval(() => {
      const from = steady();
      o.bus.renew(m).then((ours) => { if (ours) until = from + lockMs; else lost = true; }, (e: unknown) => { logEvent("warn", "azure_message_not_kept", { queue, sequence: m.sequence, error: words(e) }); });
    }, lockMs / 3);
    let said: { ack: true } | { ack: false; delaySeconds: number } | null = null;
    try {
      await o.handle({
        body, attempts: m.attempts,
        // The first word counts, as at Cloudflare.
        ack: () => { said ??= { ack: true }; },
        retry: (r) => { said ??= { ack: false, delaySeconds: Math.max(0, Math.ceil(r?.delaySeconds ?? 0)) }; },
      });
    } catch (e) { logEvent("error", "azure_message_failed", { queue, sequence: m.sequence, attempts: m.attempts, error: words(e) }); } finally { clearInterval(keep); }
    // Another receiver may have it by now: whatever is done with it is that one's to say.
    if (lost || steady() >= until) { logEvent("warn", "azure_message_lock_lost", { queue, sequence: m.sequence }); return true; }
    await settle(m, said ?? { ack: false, delaySeconds: Math.min(30 * m.attempts, 600) });
    return true;
  };

  return {
    one,
    run: async (stop) => {
      let failed = 0;
      while (!stop.aborted) {
        try { await one(stop); failed = 0; } catch (e) {
          if (stop.aborted) break;
          const again = Math.min(2_000 * 2 ** Math.min(failed++, 10), 300_000);
          logEvent("error", "azure_queue_failed", { queue, error: words(e), again_ms: again });
          await wait(again, undefined, { signal: stop }).catch(() => undefined);
        }
      }
    },
  };
}
