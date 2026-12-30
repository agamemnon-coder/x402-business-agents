// The model a person chose, and one question to it at a time: a computer that runs one is busy with one. While it reads,
// everything else goes on: no payment, signature or page waits for it (./reader.ts readAhead). What it is busy with, and for
// how long, is told to the page, and a person who does not want to wait ends it there.
import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { z } from "zod";
import { addressHere, AiFailed } from "./loopback.js";
import { ask, type Chosen, type Question, type Said } from "./server.js";

const Kept = z.object({
  kind: z.enum(["ollama", "openai"]), base: z.string().max(300), threads: z.number().int().min(1).max(256).optional(),
  model: z.object({ name: z.string().min(1).max(200), tools: z.boolean().nullable(), vision: z.boolean(), thinks: z.enum(["off", "always", "no"]), context: z.number().nullable(), size: z.string().nullable() }),
});

/** The longest one question may take; twice that for a model that cannot stop thinking, and for pages as pictures. */
const MOST_MS = 10 * 60_000;
export type Work = "read" | "ask" | "try";
export interface Busy { what: Work; model: string; since: number }

export class LocalAi {
  private now: Chosen | null = null;
  private line: Promise<unknown> = Promise.resolve();
  private running: (Busy & { stop: AbortController }) | null = null;
  /** `file`: where the choice is kept for the next start. */
  constructor(private readonly file: string) {
    if (!existsSync(file)) return;
    // A file that a person changed is held to the same rules as what they type.
    try { const k = Kept.parse(JSON.parse(readFileSync(file, "utf8"))); addressHere(k.base); this.now = { kind: k.kind, base: k.base, model: k.model, ...(k.threads ? { threads: k.threads } : {}) }; } catch { this.now = null; }
  }
  get chosen(): Chosen | null { return this.now; }
  get busy(): Busy | null { const r = this.running; return r && { what: r.what, model: r.model, since: r.since }; }
  choose(c: Chosen | null): void {
    const threads = c && !c.threads ? this.threads() : undefined;
    this.now = c && { ...c, ...(threads ? { threads } : {}) };
    if (!this.now) { rmSync(this.file, { force: true }); this.stop(); return; }
    writeFileSync(this.file, `${JSON.stringify(this.now, null, 1)}\n`, { mode: 0o600 }); chmodSync(this.file, 0o600);
  }
  /** How many cores a person gave it in the file, kept when another model is chosen. */
  threads(): number | undefined { try { return Kept.shape.threads.parse((JSON.parse(readFileSync(this.file, "utf8")) as { threads?: unknown }).threads); } catch { return undefined; } }
  /** The person does not wait: what it is doing now ends, and Purser's own reader reads. */
  stop(): void { this.running?.stop.abort(new AiFailed("stopped", "you did not wait for it")); }

  /** One question, when it is its turn. `ai`: another than the chosen one, to try it. */
  ask(what: Work, q: Question, ai: Chosen | null = this.now): Promise<Said & { ms: number }> {
    const mine = this.line.then(async () => {
      if (!ai) throw new AiFailed("unavailable", "no model is chosen");
      const stop = new AbortController(), since = Date.now(), most = ai.model.thinks === "always" || q.messages.some((m) => m.images?.length) ? 2 * MOST_MS : MOST_MS;
      this.running = { what, model: ai.model.name, since, stop };
      const late = setTimeout(() => { stop.abort(new AiFailed("unavailable", `it took longer than ${most / 60_000} minutes`)); }, most);
      try { return { ...(await ask(ai, q, stop.signal)), ms: Date.now() - since }; } finally { clearTimeout(late); this.running = null; }
    });
    this.line = mine.catch(() => undefined);
    return mine;
  }
}
