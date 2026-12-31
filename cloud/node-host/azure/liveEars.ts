// Which service of Azure's was really asked about one invoice, and how long its answer took (./liveRun.ts). Both services are the
// engines' own: this stands between, hands on exactly what they say or throw, and changes no answer.
import type { TextOpinion } from "../../../src/ap/textOpinion.js";
import type { AuditCopy, CopiedLedger } from "../../src/engine/auditCopied.js";

/** What the second look said of a text, or that it gave no answer; and the time it took. */
export interface Heard { said: "attack" | "clear" | "none"; ms: number }

export class Ears {
  private waiting: { number: string; heard: Heard | null } | null = null;
  private readonly ledgers = new Map<string, CopiedLedger>();
  /** Whether each is there at all. */
  opinionOn = false;
  copyOn = false;
  constructor(private readonly clock: () => number = () => performance.now()) {}

  /** The number of the invoice that is on its way, which is on no other one; null: nobody listens. */
  listen(number: string | null): void { this.waiting = number === null ? null : { number, heard: null }; }
  heard(): Heard | null { return this.waiting?.heard ?? null; }

  opinion(o: TextOpinion): TextOpinion {
    this.opinionOn = true;
    return {
      ...o,
      ask: async (text) => {
        const mine = this.waiting && text.includes(this.waiting.number) ? this.waiting : null;
        if (!mine) return o.ask(text);
        const from = this.clock(), took = (): number => Math.max(1, Math.round(this.clock() - from));
        try {
          const a = await o.ask(text), attack = (a as { attack?: unknown } | null)?.attack;
          mine.heard = { said: attack === true ? "attack" : attack === false ? "clear" : "none", ms: took() };
          return a;
        } catch (e) { mine.heard = { said: "none", ms: took() }; throw e; }
      },
    };
  }

  copy<T extends AuditCopy>(c: T): T {
    this.copyOn = true;
    return { ...c, follow: async (tenantId, db) => { const l = await c.follow(tenantId, db); this.ledgers.set(tenantId, l); return l; } };
  }
  /** Asks the copy what a payment asks it: whether every row of this company's log is there. Null: there is no copy, or its engine is not open. */
  async inTheCopy(tenantId: string): Promise<{ whole: boolean; ms: number } | null> {
    const l = this.ledgers.get(tenantId);
    if (!l) return null;
    const from = this.clock(), no = await l.refusal();
    return { whole: no === null, ms: Math.max(1, Math.round(this.clock() - from)) };
  }
}
