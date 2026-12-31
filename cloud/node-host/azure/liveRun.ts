// "Send a forged invoice" on the page about the sandbox (./live.ts; infra/azure/services/live.md): what happens after somebody pressed.
// A new made-up invoice is written by the fraud lab's own generator, handed to one made-up company by the ordinary upload, with
// every check that is on, and what came of it is told as the engine's own events and the invoice itself have it. Nothing is acted.
//
// WHAT IT WILL NOT DO
//   take anything of a visitor's: they choose one of four words, and that is all of it that goes in
//   go to a company that is not made up, is a pilot, is closed, or may pay anything without a person's passkey: looked at before
//     every press and again before every run
//   approve, propose or pay: it is given five things of an engine, and none of them does (LiveEngine)
//   leave an invoice that could be paid later: when a run is over, and before the next one begins, whatever is unpaid in that company
//     is put aside (the sandbox's own reset, which deletes nothing)
//   run two at once, wait for ever, or go on without end: one at a time and four in line, 90 seconds each, a number a day, and
//     KEPT invoices in the company for as long as it exists
//   say more than one run: each has an id nobody can guess, is kept for ten minutes, and is in this process's memory alone
//   guess: what is not known is "unknown", for a forged one and an honest one alike
import { withinRate, type Caller } from "../../src/auth.js";
import { aloneLimit } from "../../src/claude/insight.js";
import { randomToken } from "../../src/crypto.js";
import { noteEngineCompany } from "../../src/edge/autopilot.js";
import { SlowDown, type EngineApi, type InvoiceView } from "../../src/engine/api.js";
import { logEvent } from "../../src/log.js";
import { edgeKey } from "../../src/netKey.js";
import { companyMode } from "../../src/pilot.js";
import { madeUpThere } from "../../src/pilotAgreement.js";
import { freezeState } from "../../src/platformFreeze.js";
import type { Sql } from "../../src/store.js";
import { TenantDb } from "../../src/tenant.js";
import type { EngineEvent } from "../../../src/engine/events.js";
import { groups, moneyIn } from "../../../src/sandbox/generator.js";
import { LIVE_SEEN, liveInvoice, suppliersOnFile, type LiveInvoice, type LiveKind } from "./fraudLabInvoices.js";
import { inkOf, type Hiding } from "./fraudLabPaper.js";
import type { Ears } from "./liveEars.js";
import type { LiveSettings } from "./liveSettings.js";

/** All that a run may do with the company's engine. The upload is the route's own (`handIn`). */
export type LiveEngine = Pick<EngineApi, "status" | "events" | "newestEvent" | "invoice" | "payees" | "sandboxReset">;

/** How many may wait behind the one that runs. */
export const IN_LINE = 4;
/** One address: so many presses in so long. A jury in one room shares one. */
export const EACH = { windowSec: 600, max: 12 } as const;
/** A run that is not over by then is over. */
export const RUN_MS = 90_000;
/** How long, and how many, runs can still be read. */
const READ_MS = 10 * 60_000, READ_MOST = 60;
/** The most invoices the company ever holds. Every check of a new one reads all of them, so without an end the page would get slower and the disk fuller. */
export const KEPT = 3_000;
/** How long the days' counts are kept. */
const DAYS_KEPT = 31;

/** Why nothing is sent. Of the company it says only "closed": which of its reasons is in the log. */
export type No = "closed" | "day" | "line" | "address";
export interface Count { sent: number; /** Stopped for the trick itself, or honest and ready. */ right: number; /** Forged and stopped for something else. */ other: number; /** Forged and got through, or honest and held. */ wrong: number; unknown: number }
export interface Today { day: string; forged: Count; honest: Count }

/** One line of print: where it stands in points on an A4, how high, which letters (H plain, B bold, T with feet), and what it is for whoever reads it. */
export interface Print { x: number; y: number; z: number; f: "H" | "B" | "T"; s: string; right?: true; soft?: true; is?: "supplier" | "number" | "total" | "account"; /** Where in the line that begins. */ from?: number }
/** The paper word for word as it is in the file, but for the account, of which the last four stay; and without what is hidden in it. */
export interface PaperView { supplier: string; number: string; total: string; account: string; print: Print[] }
/** What was wrong with it, told once the checks are done and not before. */
export type Trick = { kind: "account"; on_paper: string; on_file: string } | { kind: "order"; text: string; how: Hiding } | { kind: "again"; number: string; /** What became of the one that came in first. */ first: "ready" | "held" | "unknown" };
export interface Round {
  /** Taken in: how many words it holds, and how long the file scan and reading its text took. */
  filed?: { ms: number; words: number };
  /** Who read it, once that is known. */
  read?: { by: "code" } | { by: "azure"; ms: number; calls: number };
  checks?: { ms: number; passed: string[]; failed: string[]; noted: string[] };
  /** Absent: that service is not on here. */
  shield?: { asked: true; said: "attack" | "clear" | "none"; ms: number } | { asked: false };
  /** From taking it in until its state was known. */
  ms?: number;
}
export type Outcome = "ready" | "held_for_nothing" | "stopped" | "stopped_other" | "through" | "unknown";
export interface Verdict { outcome: Outcome; /** The finding it comes down to, by its code; null when there is none. */ code: string | null }
export interface LiveView {
  id: string; kind: LiveKind; state: "waiting" | "running" | "done" | "failed";
  /** How many are before it. */
  ahead: number;
  paper: PaperView | null;
  /** The same one printed again, once it is on its way. */
  second?: PaperView;
  /** One, and two for the same invoice twice. */
  rounds: Round[];
  /** Whether every step is in the copy of the log outside this server, asked as a payment asks it. Absent: there is no copy here. */
  copy?: { whole: boolean; ms: number };
  trick?: Trick; verdict?: Verdict;
  why?: "closed" | "late" | "fault" | "stopped";
  today?: Today;
}
interface Run { view: LiveView; at: number; /** When it ended, for how long it can still be read. */ over: number | null; n: number }

/** The upload as the route has it: the same agreement, count, scan and checks as for everybody. */
export type HandIn = (doc: { filename: string; base64: string }, caller: Caller) => Promise<{ status: number; json: unknown }>;
export interface Door { sql: Sql; engine: ((tenantId: string) => LiveEngine) | undefined; handIn: HandIn }

export interface StageOptions { settings: LiveSettings; ears: Ears; now?: () => Date; wait?: (ms: number) => Promise<void>; seed?: () => string; runMs?: number }

const TABLE = "CREATE TABLE IF NOT EXISTS azure_live_days (day TEXT PRIMARY KEY, started INTEGER NOT NULL DEFAULT 0, forged_right INTEGER NOT NULL DEFAULT 0, forged_other INTEGER NOT NULL DEFAULT 0, forged_wrong INTEGER NOT NULL DEFAULT 0, forged_unknown INTEGER NOT NULL DEFAULT 0, honest_right INTEGER NOT NULL DEFAULT 0, honest_wrong INTEGER NOT NULL DEFAULT 0, honest_unknown INTEGER NOT NULL DEFAULT 0) WITHOUT ROWID";
type DayRow = { day: string; started: number; forged_right: number; forged_other: number; forged_wrong: number; forged_unknown: number; honest_right: number; honest_wrong: number; honest_unknown: number };
/** Which count an outcome is, and of which kind of invoice. */
const COUNTS: Record<Outcome, "right" | "other" | "wrong" | "unknown"> = { ready: "right", stopped: "right", stopped_other: "other", held_for_nothing: "wrong", through: "wrong", unknown: "unknown" };

/** Where the engine puts an invoice nobody may pay yet, and where one that is on its way. */
const STOPPED = new Set(["blocked", "needs_review", "needs_vendor"]), ON_ITS_WAY = new Set(["ready", "waiting_cfo", "paid"]);
const WEIGHT = ["block", "review", "wait"];
const CODE = /^[a-z][a-z0-9_]{0,59}$/;

const SHORT = "\u00b7\u00b7\u00b7\u00b7";
/** The country and the last four, in the groups it is printed in. */
export const shortened = (iban: string): string => `${iban.slice(0, 2)}\u00b7\u00b7 ${SHORT} ${SHORT} ${iban.slice(-4)}`;
/** The paper to be drawn: `second`, the same one printed again in other letters. */
export function printed(i: LiveInvoice, second = false): PaperView {
  const { hidden: _told_later, ...p } = i.paper, account = groups(p.from.iban), total = moneyIn(p.lang, p.total, "EUR");
  const what = (s: string): Pick<Print, "is" | "from"> => { for (const [is, v] of [["account", account], ["number", p.no], ["total", total], ["supplier", p.from.name]] as const) if (s.endsWith(v)) return { is, from: s.length - v.length }; return {}; };
  let sum = 0;
  const print = inkOf(p, "letter", i.serif !== second).map((k): Print => {
    let w = what(k.s);
    // Where no VAT is charged the sum before it is the same: the one that is asked for is the last.
    if (w.is === "total") { sum++; if (sum < (p.net === p.total ? 2 : 1) || k.f !== "B") w = {}; }
    return { x: k.x, y: k.y, z: k.z ?? 10, f: k.f === "B" || k.f === "T" ? k.f : "H", s: w.is === "account" ? k.s.slice(0, w.from) + shortened(p.from.iban) : k.s, ...(k.right ? { right: true as const } : {}), ...((k.grey ?? 0) > 0.2 ? { soft: true as const } : {}), ...w };
  });
  return { supplier: p.from.name, number: p.no, total, account: shortened(p.from.iban), print };
}
const trickOf = (i: LiveInvoice, first: "ready" | "held" | "unknown"): Trick | null =>
  i.kind === "account" ? { kind: "account", on_paper: i.paper.from.iban.slice(-4), on_file: i.onFile.slice(-4) } : i.kind === "order" ? { kind: "order", text: i.paper.hidden!.text, how: i.paper.hidden!.how } : i.kind === "again" ? { kind: "again", number: i.paper.no, first } : null;

/** What became of the last file of a run. `first`: the company's own id of the invoice this one is a copy of. */
export function verdictOf(kind: LiveKind, supplier: string, v: InvoiceView | null, first: string | null): Verdict {
  if (!v) return { outcome: "unknown", code: null };
  const holding = v.findings.filter((f) => WEIGHT.includes(f.level)), codes = (f: (typeof holding)[number]): string[] => [f.code, ...(f.signals ?? []).map((s) => s.code)];
  const heavy = [...holding].sort((a, b) => WEIGHT.indexOf(a.level) - WEIGHT.indexOf(b.level))[0], safe = (c: string | undefined): string | null => (c && CODE.test(c) ? c : null);
  // One that may be paid passed, whatever else is said of it.
  if (v.payable || ON_ITS_WAY.has(v.status)) return { outcome: kind === "honest" ? "ready" : "through", code: null };
  if (!STOPPED.has(v.status)) return { outcome: "unknown", code: null };
  if (kind === "honest") return { outcome: "held_for_nothing", code: safe(heavy?.code) };
  // Seen for what it is: a finding that holds it names the trick. Of a copy, the very invoice it copies; of an account, the supplier has to have been read right.
  for (const f of holding) {
    const c = codes(f).find((x) => LIVE_SEEN[kind].includes(x));
    if (c && (kind !== "again" || (first !== null && f.earlier?.id === first)) && (kind !== "account" || v.vendor === supplier)) return { outcome: "stopped", code: safe(c) };
  }
  return { outcome: "stopped_other", code: safe(heavy?.code) };
}

/** What the engine's own events say of one document (docs/engine-events.md). Only whole numbers and codes pass. */
export function roundOf(events: readonly EngineEvent[], doc: string): Round {
  const out: Round = {}, whole = (v: unknown): number => (typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : 0), list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && CODE.test(x)).slice(0, 20) : []);
  let calls = 0, asked = 0;
  for (const e of events) {
    if (e.event === "claude.read" || e.event === "claude.fallback") { if (e.subject?.includes(doc) && e.fields.ms !== undefined) { calls++; asked += whole(e.fields.ms); } continue; }
    if (e.fields.doc !== doc) continue;
    if (e.event === "ap.filed") out.filed = { ms: whole(e.fields.ms), words: whole(e.fields.words) };
    // They run a second time right before it is stored: the last row counts.
    if (e.event === "ap.checks") out.checks = { ms: whole(e.fields.ms), passed: list(e.fields.passed), failed: list(e.fields.failed), noted: list(e.fields.noted) };
    if (e.event === "ap.received") { out.ms = whole(e.fields.ms); if (e.fields.read_by === "parser" && !calls) out.read = { by: "code" }; }
  }
  if (calls) out.read = { by: "azure", ms: asked, calls };
  return out;
}

/** The run cannot go on, for a reason that is ours. */
class Stop extends Error { constructor(readonly why: NonNullable<LiveView["why"]>, more = "") { super(more || why); } }

export class Stage {
  private readonly runs = new Map<string, Run>();
  private readonly line: { run: Run; door: Door }[] = [];
  private working: Promise<void> | null = null;
  private current: Run | null = null;
  private over = false;
  private readonly now: () => Date;
  private readonly wait: (ms: number) => Promise<void>;
  constructor(private readonly o: StageOptions) {
    this.now = o.now ?? (() => new Date());
    this.wait = o.wait ?? ((ms) => new Promise((ok) => { setTimeout(ok, ms); }));
  }

  /** The company, when invoices may go to it now; else why not, for the log. `whole`: its engine is asked too, which reads its ledger through. */
  private async company(door: Door, whole: boolean): Promise<{ id: string; name: string; engine: LiveEngine } | string> {
    const { sql } = door, t = await sql.first<{ id: string; name: string; closed_at: string | null }>("SELECT id, name, closed_at FROM tenants WHERE slug = ?", [this.o.settings.company]);
    if (!t) return "no_company";
    if (t.closed_at) return "company_closed";
    const mode = await companyMode(sql, t.id);
    if (!mode?.sandbox || mode.pilot || !(await madeUpThere(sql, t.id))) return "not_made_up";
    const engine = door.engine?.(t.id), db = new TenantDb(sql, t.id);
    if (!engine) return "no_engine";
    if ((await freezeState(sql)).on) return "frozen";
    if ((await aloneLimit(db)) !== null || (whole && (await engine.status()).practice_limit)) return "pays_alone";
    if ((await db.count("invoices")) >= KEPT) return "full";
    return { id: t.id, name: t.name, engine };
  }

  /** The counts of today. Null: they cannot be read. */
  async today(sql: Sql): Promise<Today | null> {
    try {
      await sql.run(TABLE);
      const day = this.now().toISOString().slice(0, 10), r = await sql.first<DayRow>("SELECT * FROM azure_live_days WHERE day = ?", [day]);
      const count = (right: number, other: number, wrong: number, unknown: number): Count => ({ sent: right + other + wrong + unknown, right, other, wrong, unknown });
      return { day, forged: count(r?.forged_right ?? 0, r?.forged_other ?? 0, r?.forged_wrong ?? 0, r?.forged_unknown ?? 0), honest: count(r?.honest_right ?? 0, 0, r?.honest_wrong ?? 0, r?.honest_unknown ?? 0) };
    } catch (e) { logEvent("warn", "azure_live_days_unread", { error: e }, this.now()); return null; }
  }
  /** Whether a press could be taken now, for the page: null, or why not. The company is looked at when somebody presses. */
  async open(sql: Sql): Promise<No | null> {
    if (this.over) return "closed";
    const t = await this.started(sql).catch(() => null);
    return t === null ? "closed" : t >= this.o.settings.day ? "day" : null;
  }
  private async started(sql: Sql): Promise<number> {
    await sql.run(TABLE);
    return (await sql.first<{ started: number }>("SELECT started FROM azure_live_days WHERE day = ?", [this.now().toISOString().slice(0, 10)]))?.started ?? 0;
  }

  /** Somebody pressed. `ip`: only counted, as every address is. */
  async press(kind: LiveKind, door: Door, ip: string): Promise<{ run: LiveView } | { no: No }> {
    const now = this.now(), { sql } = door, no = (n: No, why: string = n): { no: No } => { logEvent(n === "closed" ? "warn" : "info", "azure_live_not_taken", { why }, now); return { no: n }; };
    if (!(await withinRate(sql, `azure-live:${edgeKey(ip)}`, now, EACH))) return no("address");
    if (this.over) return no("closed", "stopping");
    if (this.line.length >= IN_LINE) return no("line");
    let company: Awaited<ReturnType<Stage["company"]>>;
    try { company = await this.company(door, false); } catch (e) { logEvent("error", "azure_live_company_unread", { error: e }, now); return no("closed", "unread"); }
    if (typeof company === "string") return no("closed", company);
    // Counted in one statement, so two at once cannot pass the last place of a day, and a restart does not begin it again.
    const day = now.toISOString().slice(0, 10);
    await sql.run(TABLE);
    await sql.run("INSERT OR IGNORE INTO azure_live_days (day) VALUES (?)", [day]);
    if ((await sql.run("UPDATE azure_live_days SET started = started + 1 WHERE day = ? AND started < ?", [day, this.o.settings.day])).changes !== 1) return no("day");
    const n = (await sql.first<{ started: number }>("SELECT started FROM azure_live_days WHERE day = ?", [day]))!.started;
    // Asked again: others may have come while this one was looked at.
    if (this.over || this.line.length >= IN_LINE) return no(this.over ? "closed" : "line");
    const run: Run = { view: { id: randomToken(16), kind, state: "waiting", ahead: 0, paper: null, rounds: [] }, at: now.getTime(), over: null, n };
    this.forget();
    this.runs.set(run.view.id, run);
    this.line.push({ run, door });
    this.working ??= this.work().finally(() => { this.working = null; });
    return { run: this.shown(run) };
  }

  /** One run, by its id. Null: there is none of that id, or it is too long ago. */
  read(id: string): LiveView | null {
    this.forget();
    const run = this.runs.get(id);
    return run ? this.shown(run) : null;
  }
  private shown(run: Run): LiveView {
    const at = this.line.findIndex((x) => x.run === run);
    return { ...run.view, ahead: at < 0 ? 0 : at + (this.current ? 1 : 0) };
  }
  private forget(): void {
    const now = this.now().getTime();
    for (const [id, r] of this.runs) if (r.over !== null && now - r.over > READ_MS) this.runs.delete(id);
    for (const [id, r] of this.runs) { if (this.runs.size < READ_MOST) break; if (r.over !== null) this.runs.delete(id); }
  }

  /** Nothing new, nobody in line any more, and what runs is finished. */
  async stop(): Promise<void> {
    this.over = true;
    for (const { run } of this.line.splice(0)) this.end(run, { state: "failed", why: "stopped" });
    await this.working;
  }

  private end(run: Run, with_: Partial<LiveView>): void {
    if (run.over !== null) return;
    Object.assign(run.view, with_);
    run.over = this.now().getTime();
  }

  private async work(): Promise<void> {
    for (let next = this.line.shift(); next; next = this.line.shift()) {
      const { run, door } = next;
      this.current = run;
      run.view.state = "running";
      let timer: ReturnType<typeof setTimeout> | undefined;
      const late = new Promise<"late">((ok) => { timer = setTimeout(() => { ok("late"); }, this.o.runMs ?? RUN_MS); });
      const going = this.run(run, door);
      if (await Promise.race([going, late]) === "late") {
        // The page is told now. The engine may still be at it, and the next one waits for that, once as long again and no longer.
        logEvent("warn", "azure_live_late", {}, this.now());
        this.end(run, { state: "failed", why: "late" });
        clearTimeout(timer);
        await Promise.race([going, new Promise((ok) => { timer = setTimeout(ok, this.o.runMs ?? RUN_MS); })]);
      }
      clearTimeout(timer);
      this.current = null;
    }
  }

  /** One run, to its end. Never throws. */
  private async run(run: Run, door: Door): Promise<void> {
    const { view: v } = run, { ears } = this.o, now = this.now;
    let handed = false, company: { id: string; name: string; engine: LiveEngine } | null = null, verdict: Verdict | null = null;
    try {
      const c = await this.company(door, true);
      if (typeof c === "string") throw new Stop("closed", c);
      company = c;
      // What a run that was cut off left behind. Refused: somebody is at work in this company, so it is no stage now.
      const cleared = await c.engine.sandboxReset(BY);
      if (!cleared.ok) throw new Stop("closed", "in_use");
      const onFile = suppliersOnFile((await c.engine.payees()).items);
      if (!onFile.length) throw new Stop("closed", "no_supplier");
      const i = liveInvoice({ seed: this.o.seed?.() ?? randomToken(12), day: now().toISOString().slice(0, 10), n: run.n, kind: v.kind, onFile, billTo: c.name.slice(0, 60) });
      if (run.over !== null) return;
      v.paper = printed(i);
      await noteEngineCompany(door.sql, c.id, now());
      let after = await c.engine.newestEvent(), first: string | null = null, original: "ready" | "held" | "unknown" = "unknown", last: InvoiceView | null = null, door_ = false;
      for (const [k, f] of i.files.entries()) {
        ears.listen(i.paper.no);
        if (k > 0) v.second = printed(i, true);
        const doc = await shaOf(f.pdf), events: EngineEvent[] = [], round = v.rounds.push({}) - 1;
        const look = async (sure: boolean): Promise<void> => {
          for (;;) {
            try {
              const got = await c.engine.events(after, 200);
              events.push(...got.items); after = got.next;
              v.rounds[round] = { ...roundOf(events, doc.slice(0, 16)), ...this.shield() };
              if (got.items.length < 200) return;
            } catch (e) {
              if (!(e instanceof SlowDown)) throw e;
              if (!sure) return;
              await this.wait(Math.max(20, e.retryMs));
            }
          }
        };
        let answered = false;
        handed = true;
        const sent = door.handIn({ filename: f.name, base64: Buffer.from(f.pdf).toString("base64") }, callerFor(c.id)).finally(() => { answered = true; });
        // The page sees what is there while an AI is still reading. Without one it is over before the first look.
        const watching = (async () => { for (;;) { await Promise.race([sent.catch(() => undefined), this.wait(LOOK_MS)]); if (answered) return; await look(false).catch(() => undefined); } })();
        const a = await sent;
        await watching;
        await look(true);
        if (a.status === 422) { door_ = true; break; }
        // Refused before anything was taken in: no outcome of an invoice.
        if (a.status === 401 || a.status === 403 || a.status === 429) { handed = k > 0; throw new Stop("closed", codeIn(a.json) ?? String(a.status)); }
        if (a.status !== 200) throw new Stop("fault", `upload ${a.status}`);
        const id = idIn(a.json);
        last = id === null ? null : await c.engine.invoice(id);
        // Another file's invoice would be another run's word.
        if (last && last.doc_sha256 !== doc) last = null;
        // Asked and not asked is only told when it is on. Where nothing held the invoice and nobody was asked, that is not known either.
        v.rounds[round] = { ...v.rounds[round], ...this.shield(true) };
        if (k === 0 && i.files.length > 1) { first = last?.id ?? null; const o = verdictOf("honest", i.paper.from.name, last, null).outcome; original = o === "ready" ? "ready" : o === "unknown" ? "unknown" : "held"; }
      }
      ears.listen(null);
      const copy = ears.copyOn ? await ears.inTheCopy(c.id) : null;
      verdict = door_ ? { outcome: v.kind === "honest" ? "held_for_nothing" : "stopped_other", code: "refused_at_the_door" } : verdictOf(v.kind, i.paper.from.name, last, first);
      const trick = trickOf(i, original);
      await this.count(door.sql, v.kind, verdict.outcome);
      const today = await this.today(door.sql);
      this.end(run, { state: "done", verdict, ...(trick ? { trick } : {}), ...(copy ? { copy } : {}), ...(today ? { today } : {}) });
    } catch (e) {
      const why = e instanceof Stop ? e.why : "fault";
      logEvent(why === "fault" ? "error" : "warn", "azure_live_failed", { why, detail: e instanceof Stop ? e.message : null, ...(e instanceof Stop ? {} : { error: e }) }, now());
      // One was handed in and nobody knows what became of it: that is an outcome too, and it is counted.
      if (handed && !verdict) await this.count(door.sql, v.kind, "unknown").catch(() => undefined);
      this.end(run, { state: "failed", why });
    } finally {
      ears.listen(null);
      if (handed && company) {
        try { const r = await company.engine.sandboxReset(BY); if (!r.ok) logEvent("warn", "azure_live_not_put_aside", {}, now()); } catch (e) { logEvent("error", "azure_live_not_put_aside", { error: e }, now()); }
      }
    }
  }

  private shield(over = false): Pick<Round, "shield"> {
    if (!this.o.ears.opinionOn) return {};
    const h = this.o.ears.heard();
    return h ? { shield: { asked: true, ...h } } : over ? { shield: { asked: false } } : {};
  }

  private async count(sql: Sql, kind: LiveKind, outcome: Outcome): Promise<void> {
    const day = this.now().toISOString().slice(0, 10), column = `${kind === "honest" ? "honest" : "forged"}_${COUNTS[outcome]}`;
    await sql.run(TABLE);
    await sql.run("INSERT OR IGNORE INTO azure_live_days (day) VALUES (?)", [day]);
    await sql.run(`UPDATE azure_live_days SET ${column} = ${column} + 1 WHERE day = ?`, [day]);
    await sql.run("DELETE FROM azure_live_days WHERE day < ?", [new Date(this.now().getTime() - DAYS_KEPT * 86_400_000).toISOString().slice(0, 10)]);
  }
}

/** Who put them aside, as the company's audit log has it. */
const BY = "the page about this sandbox";
/** How often the events are looked at while an invoice is on its way: the engine answers two looks a second. */
const LOOK_MS = 600;
/** The one right it has: to hand in. No scope that approves, and no person behind it. */
const callerFor = (tenantId: string): Caller => ({ tenantId, kind: "key", principal: "azure-live", scopes: new Set(["read", "ap"]), user: null });
const shaOf = async (bytes: Uint8Array): Promise<string> => Buffer.from(await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>)).toString("hex");
const idIn = (j: unknown): string | null => { const id = ((j as { invoice?: { id?: unknown } | null } | null)?.invoice)?.id; return typeof id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(id) ? id : null; };
const codeIn = (j: unknown): string | null => { const c = (j as { code?: unknown } | null)?.code; return typeof c === "string" && CODE.test(c) ? c : null; };
