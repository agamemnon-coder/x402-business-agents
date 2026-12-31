// One server of the exercise (../../../scripts/azure-exercise.ts) on a data folder of its own: the Node host as it is built
// (cloud/scripts/nodeHost.ts), as a process, started, told what to break (./faults.cjs), killed and started again. The one change to
// the built program is a call in two of its classes, its made-up bank and a bank's error, which hands them to ./faults.cjs; without that
// file it does nothing.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { built, serve, type Answer, type Ask, type Server } from "../nodeHttpHost.js";

const FAULTS = resolve(import.meta.dirname, "faults.cjs");
export const pause = (ms: number): Promise<void> => new Promise((ok) => { setTimeout(ok, ms); });
/** Longer than this without an answer, and nobody waits any more. */
const NO_ANSWER_MS = 60_000;

/** What ./faults.cjs is told; each is explained there. */
export interface Orders {
  crash?: { company: string; sha: string; at: number } | null;
  disk?: "full" | "free";
  refuse?: { company: string; at: number } | null;
  bank?: Record<string, BankHow>;
  measure?: "start" | "read";
}
export type BankHow = "late" | "twice" | "lost" | "unheard" | "silent";
export interface Measured { still_ms: number; still_p99_ms: number; memory_mb: number }
/** A transfer as the made-up bank wrote it down the moment it took it in. */
export interface Taken { at: string; pid: number; transfer: { id: string; requestId: string; amountCents: number; currency: string; beneficiaryId?: string; metadata: string; reference?: string } }

/** The program, built into `dir`/app, with that one call in both. */
export async function buildForExercise(dir: string): Promise<string> {
  mkdirSync(dir, { recursive: true });
  const { app } = await built(dir), at = join(app, "main.mjs");
  let text = readFileSync(at, "utf8");
  for (const name of ["FakeAirwallex", "AirwallexError"]) {
    const parts = text.split(`(this,"${name}")}`);
    if (parts.length !== 2) throw new Error(`${name} is in the built program ${parts.length - 1} times, not once`);
    text = parts.join(`(this,"${name}");globalThis.exerciseClass?.(this)}`);
  }
  writeFileSync(at, text);
  return app;
}

export class Lane {
  at: Server | null = null;
  /** Everybody's clock is this far ahead of the machine's: put forward at a start, so what waits for minutes is not waited for. */
  ahead = 0;
  /** The disk is full, also for the next server. */
  full = false;
  /** Every server of this lane, one after the other. */
  readonly had: Server[] = [];
  private n = 0;
  constructor(readonly app: string, readonly dir: string, private readonly env: Record<string, string>, private readonly preload: string[] = []) { mkdirSync(join(dir, "orders"), { recursive: true }); }

  get data(): string { return join(this.dir, "data"); }
  get book(): string { return join(this.dir, "bank.jsonl"); }
  /** How often it was asked for one it had. */
  askedAgain(): number { const at = `${this.book}.again`; return existsSync(at) ? readFileSync(at, "utf8").split("\n").filter(Boolean).length : 0; }
  private get orders(): string { return join(this.dir, "orders"); }
  /** What the bank took in, by its own list. */
  taken(): Taken[] { return existsSync(this.book) ? readFileSync(this.book, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as Taken) : []; }

  async start(o: { until?: string; args?: string[] } = {}): Promise<Server> {
    const s = await serve(this.app, this.data, {
      env: { ...this.env, EXERCISE_DIR: this.orders, EXERCISE_BANK: this.book, EXERCISE_DISK: this.full ? "full" : "free", EXERCISE_AHEAD_MS: String(this.ahead) },
      preload: [...this.preload, FAULTS], until: null, ...(o.args ? { args: o.args } : {}),
    });
    this.had.push(s);
    if (o.args) return s;
    s.port = Number((await s.until("node_host_waiting")).port);
    // A lease of a minute, and what a start takes.
    await s.until(o.until ?? "node_host_ready", 100_000);
    return s;
  }
  /** Until it serves; answers how long that took. */
  async up(): Promise<number> { const t = performance.now(); this.at = await this.start(); return performance.now() - t; }
  async kill(): Promise<void> { this.at!.child.kill("SIGKILL"); await this.at!.gone; }
  /** Stopped as a platform stops it. The code it ends with, and how long it took. */
  async down(): Promise<{ code: number | null; ms: number }> { const t = performance.now(); this.at!.child.kill("SIGTERM"); const { code } = await this.at!.gone; return { code, ms: performance.now() - t }; }
  end(): void { for (const s of this.had) if (s.child.exitCode === null && s.child.signalCode === null) { s.child.kill("SIGCONT"); s.child.kill("SIGKILL"); } rmSync(this.dir, { recursive: true, force: true }); }

  /** Tells the server what to do, and waits until it took that in. */
  async tell(o: Orders): Promise<void> {
    if (o.disk) this.full = o.disk === "full";
    const n = String(++this.n), taken = join(this.orders, "taken");
    writeFileSync(join(this.orders, "command.json"), JSON.stringify({ n, ...o }));
    this.at!.child.kill("SIGUSR2");
    for (const by = Date.now() + 30_000; !(existsSync(taken) && readFileSync(taken, "utf8") === n); await pause(2)) {
      if (this.at!.child.exitCode !== null || this.at!.child.signalCode !== null) throw new Error("the server ended before it took an order in");
      if (Date.now() > by) throw new Error("the server took no order in");
    }
  }
  async measured(): Promise<Measured> { await this.tell({ measure: "read" }); return JSON.parse(readFileSync(join(this.orders, "measured.json"), "utf8")) as Measured; }
  /** What the server left of its own end or of a write that was refused, once. */
  left(name: "died" | "refused"): string | null {
    const at = join(this.orders, `${name}.json`);
    if (!existsSync(at)) return null;
    const said = Object.values(JSON.parse(readFileSync(at, "utf8")) as Record<string, string>)[0]!;
    rmSync(at);
    return said;
  }

  /** One request. No answer, for whatever reason, is an answer with the status 0. */
  async ask(path: string, o: Ask = {}): Promise<Answer> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const none = (why: string): Answer => ({ status: 0, json: { error: why }, text: "", headers: {} });
    try {
      return await Promise.race([this.at!.ask(path, o), new Promise<Answer>((ok) => { timer = setTimeout(() => { ok(none("no answer in a minute")); }, NO_ANSWER_MS); })]);
    } catch (e) { return none(e instanceof Error ? e.message : String(e)); } finally { clearTimeout(timer); }
  }
}
