// Airwallex asks about a card charge while the shop waits (P13-026; its docs, read 25 December 2026:
// issuing/card-controls/remote-authorization). The relay cannot decide: it holds no ledger. It checks the signature,
// hands the question to the runner, which holds a request open here for it (src/relay/cardAsks.ts), and passes the
// runner's answer on. Fail safe: no runner, no answer within CARD_ASK_WAIT_MS, or an answer about something else is
// DECLINED, in time for Airwallex to take it (it waits 2.5 s, and its own default is set to DECLINED too). An approval
// that comes after that is told back to the runner as late. Nothing is stored: a question lives as long as its request.
import { z } from "zod";

export const CARD_ASK_PATH = "/hooks/airwallex/card-authorization";
/** The runner's own route: signed as its sync is (./relaySig.ts), never with a bearer token. */
export const RUNNER_CARD_PATH = "/api/runner/card-asks";
/** What the relay waits for the runner; Airwallex waits 2.5 s for all of it. */
export const CARD_ASK_WAIT_MS = 2_000;
/** How long the runner's request is held open when nothing is asked. */
export const RUNNER_HOLD_MS = 20_000;
export const CARD_ASK_MAX_BYTES = 16_384;
/** More questions than this at once: the next is declined, not queued. */
export const MAX_WAITING = 20;

const id = z.string().min(1).max(128);
export const CardAnswer = z.object({ card_transaction_event_id: id, response_status: z.enum(["AUTHORIZED", "DECLINED"]), status_reason: z.string().max(300) }).strict();
export type CardAnswer = z.infer<typeof CardAnswer>;
export interface Asked { event_id: string; nonce: string; signature: string; body: string }

export const declined = (event: string, why: string): CardAnswer => ({ card_transaction_event_id: event, response_status: "DECLINED", status_reason: why });
/** The event a question is about, or null when its body names none. */
export function askedEvent(body: string): string | null {
  try { const p = z.object({ card_transaction_event_id: id }).safeParse(JSON.parse(body)); return p.success ? p.data.card_transaction_event_id : null; } catch { return null; }
}

export class CardAsks {
  private readonly waiting = new Map<string, (a: CardAnswer) => void>();
  private queue: Asked[] = [];
  private runner: (() => void) | null = null;

  constructor(private readonly waitMs = CARD_ASK_WAIT_MS) {}

  /** The question, answered by the runner or, when it does not in time, declined. */
  ask(a: Asked): Promise<CardAnswer> {
    if (this.waiting.has(a.event_id)) return Promise.resolve(declined(a.event_id, "this charge is being asked about already"));
    if (this.waiting.size >= MAX_WAITING) return Promise.resolve(declined(a.event_id, "too many charges at once"));
    return new Promise((ok) => {
      const done = (x: CardAnswer) => { clearTimeout(timer); this.waiting.delete(a.event_id); this.queue = this.queue.filter((q) => q !== a); ok(x); };
      const timer = setTimeout(() => done(declined(a.event_id, "Purser did not answer in time")), this.waitMs);
      this.waiting.set(a.event_id, done);
      this.queue.push(a);
      this.runner?.();
    });
  }

  /** The runner's turn: its answers in, the questions out; held open until there is one, or `holdMs` is over. */
  async turn(answers: readonly CardAnswer[], holdMs = RUNNER_HOLD_MS): Promise<{ asks: Asked[]; late: string[] }> {
    const late: string[] = [];
    for (const a of answers) { const w = this.waiting.get(a.card_transaction_event_id); if (w) w(a); else if (a.response_status === "AUTHORIZED") late.push(a.card_transaction_event_id); }
    // One request is held at a time: a newer one (the runner started again) ends the older.
    this.runner?.();
    if (!this.queue.length && !late.length) {
      await new Promise<void>((go) => {
        const wake = () => { clearTimeout(timer); if (this.runner === wake) this.runner = null; go(); };
        const timer = setTimeout(wake, holdMs);
        this.runner = wake;
      });
    }
    const asks = this.queue;
    this.queue = [];
    return { asks, late };
  }
}
