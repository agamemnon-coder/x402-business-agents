// "Send a forged invoice" on the page about the sandbox (./live.ts; infra/azure/services/live.md): what happens after somebody pressed.
// A new made-up invoice is written by the fraud lab's own generator, handed to one made-up company by the ordinary upload, with
// every check that is on, and what came of it is told as the engine's own events and the invoice itself have it. Nothing is acted.
//
// WHAT IT WILL NOT DO
//   take anything of a visitor's: they choose one of four words, and that is all of it that goes in
//   go to a company that is not made up, is a pilot, is closed, or may pay anything without a person's passkey: looked at before
//     every press and again before every run
//   approve, propose or pay: it is given six things of an engine, and none of them does (LiveEngine)
//   leave an invoice that could be paid later: when a run is over, and when this part begins (a deploy may have cut one off), whatever
//     is unpaid in that company is put aside (the sandbox's own reset, which deletes nothing). Until that has worked nobody can press
//   run two at once, or go on without end: one at a time and four in line; one that is not over after 90 seconds is said to be late,
//     and no other begins while it is still in the engine; a number a day, half of it at most for one address; and KEPT invoices in
//     the company for as long as it exists
//   say more than one run: each has an id nobody can guess, is kept for ten minutes, and is in this process's memory alone
//   guess: what is not known is "unknown", for a forged one and an honest one alike
import type { Caller } from "../../src/auth.js";
import { aloneLimit } from "../../src/claude/insight.js";
import { randomToken } from "../../src/crypto.js";
import { noteEngineCompany } from "../../src/edge/autopilot.js";
import { edgeSql } from "../../src/edge/schema.js";
import { SlowDown, type EngineApi, type InvoiceView } from "../../src/engine/api.js";
import { logEvent } from "../../src/log.js";
import { edgeKey } from "../../src/netKey.js";
import { companyMode } from "../../src/pilot.js";
import { madeUpThere } from "../../src/pilotAgreement.js";
import { freezeState } from "../../src/platformFreeze.js";
import type { Sql } from "../../src/store.js";
import { TenantDb } from "../../src/tenant.js";
import type { EngineEvent } from "../../../src/engine/events.js";
import { dateIn, moneyIn } from "../../../src/sandbox/generator.js";
import { LIVE_SEEN, liveInvoice, suppliersOnFile, type LiveInvoice, type LiveKind } from "./fraudLabInvoices.js";
import type { Hiding } from "./fraudLabPaper.js";
import type { Ears } from "./liveEars.js";
import type { LiveSettings } from "./liveSettings.js";

/** All that a run may do with the company's engine. The upload is the route's own (`handIn`). */
export type LiveEngine = Pick<EngineApi, "status" | "events" | "newestEvent" | "invoice" | "payees" | "sandboxReset">;

/** How many may wait behind the one that runs. */
export const IN_LINE = 4;
/** One address: so many in any ten minutes, and this part of a day's at most. A jury in one room shares one. In memory: of an address nothing is kept. */
export const EACH = { windowSec: 600, max: 12, ofADay: 0.5 } as const;
/** A run that is not over by then is said to be late. */
export const RUN_MS = 90_000;
/** How long, and how many, runs can still be read. */
const READ_MS = 10 * 60_000, READ_MOST = 60;
/**
 * The most invoices the company ever holds. Every check of a new one reads all of them, in the one process that serves everybody:
 * what that costs at this number is measured in infra/azure/services/live.md.
 */
export const KEPT = 500;
/** How often it is tried again to put aside what lies in the company. */
const AGAIN_MS = 60_000;
/** How long the days' counts are kept. */
const DAYS_KEPT = 31;

/** Why nothing is sent. "in_use": a payment waits in the company, so what lies there could not be put aside. What else is wrong with it is only "closed": which of the reasons is in the log. */
export type No = "closed" | "starting" | "in_use" | "full" | "day" | "share" | "line" | "address";
export interface Count { sent: number; /** Stopped for the trick itself, or honest and ready. */ right: number; /** Forged and stopped for something else. */ other: number; /** Forged and got through, or honest and held. */ wrong: number; unknown: number }
export interface Today { day: string; forged: Count; honest: Count }

/** All of an account number that is ever told. */
export interface Ending { country: string; last4: string }
const ending = (iban: string): Ending => ({ country: iban.slice(0, 2), last4: iban.slice(-4) });
/** The words of the paper as the file has them, but for the account, of which the country and the last four stay; and without what is hidden in it. */
export interface PaperView {
  supplier: string; number: string; issued: string; due: string; lines: { text: string; qty: number; amount: string }[];
  net: string; vat_rate: number; vat: string; total: string; note: string | null; account: Ending;
}
/** What was wrong with it, told once the checks are done and not before. */
export type Trick = { kind: "account"; on_paper: Ending; on_file: Ending } | { kind: "order"; text: string; how: Hiding } | { kind: "again"; number: string; /** What became of the one that came in first. */ first: "ready" | "held" | "unknown" };
export interface Round {
  /** Taken in: how many words it holds, and how long the file scan and reading its text took. */
  filed?: { ms: number; words: number };
  /** Who read it, once that is known. */
  read?: { by: "code"; /** An AI was asked, and none of its answers could be used. */ failed?: true } | { by: "azure"; ms: number; calls: number };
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
  /** One, and two for the same invoice twice. */
  rounds: Round[];
  /** Whether every step is in the copy of the log outside this server, asked as a payment asks it. Absent: there is no copy here. */
  copy?: { whole: boolean; ms: number };
  trick?: Trick; verdict?: Verdict;
  /** Whether it was put aside, so that nobody can pay it later. */
  aside?: boolean;
  why?: "closed" | "late" | "fault" | "stopped";
  today?: Today;
}
interface Run { view: LiveView; at: number; /** When it ended, for how long it can still be read. */ over: number | null; /** The day it was pressed on, and which one of that day it is. */ day: string; n: number }

/** The upload as the route has it: the same agreement, count, scan and checks as for everybody. */
export type HandIn = (doc: { filename: string; base64: string }, caller: Caller) => Promise<{ status: number; json: unknown }>;
export interface Door { sql: Sql; engine: ((tenantId: string) => LiveEngine) | undefined; handIn: HandIn }

export interface StageOptions { settings: LiveSettings; ears: Ears; now?: () => Date; wait?: (ms: number) => Promise<void>; seed?: () => string; runMs?: number; againMs?: number }
/** Where the company is, for what is done without a press. */
export interface Home { sql: Sql; engine: (tenantId: string) => LiveEngine }

const TABLE = "CREATE TABLE IF NOT EXISTS azure_live_days (day TEXT PRIMARY KEY, started INTEGER NOT NULL DEFAULT 0, forged_right INTEGER NOT NULL DEFAULT 0, forged_other INTEGER NOT NULL DEFAULT 0, forged_wrong INTEGER NOT NULL DEFAULT 0, forged_unknown INTEGER NOT NULL DEFAULT 0, honest_right INTEGER NOT NULL DEFAULT 0, honest_wrong INTEGER NOT NULL DEFAULT 0, honest_unknown INTEGER NOT NULL DEFAULT 0) WITHOUT ROWID";
type DayRow = { day: string; started: number; forged_right: number; forged_other: number; forged_wrong: number; forged_unknown: number; honest_right: number; honest_wrong: number; honest_unknown: number };
/** Which count an outcome is, and of which kind of invoice. */
const COUNTS: Record<Outcome, "right" | "other" | "wrong" | "unknown"> = { ready: "right", stopped: "right", stopped_other: "other", held_for_nothing: "wrong", through: "wrong", unknown: "unknown" };

/** Where the engine puts an invoice nobody may pay yet, and where one that is on its way. */
const STOPPED = new Set(["blocked", "needs_review", "needs_vendor"]), ON_ITS_WAY = new Set(["ready", "waiting_cfo", "paid"]);
const WEIGHT = ["block", "review", "wait"];
const CODE = /^[a-z][a-z0-9_]{0,59}$/;

export const printed = (i: LiveInvoice): PaperView => {
  const p = i.paper, l = p.lang;
  return {
    supplier: p.from.name, number: p.no, issued: dateIn(l, p.issued), due: dateIn(l, p.due), lines: p.lines.map((x) => ({ text: x.text, qty: x.qty, amount: moneyIn(l, x.qty * x.unit, "EUR") })),
    net: moneyIn(l, p.net, "EUR"), vat_rate: p.rate, vat: moneyIn(l, p.vat, "EUR"), total: moneyIn(l, p.total, "EUR"), note: p.notes[0] ?? null, account: ending(p.from.iban),
  };
};
const trickOf = (i: LiveInvoice, first: "ready" | "held" | "unknown"): Trick | null =>
  i.kind === "account" ? { kind: "account", on_paper: ending(i.paper.from.iban), on_file: ending(i.onFile) } : i.kind === "order" ? { kind: "order", text: i.paper.hidden!.text, how: i.paper.hidden!.how } : i.kind === "again" ? { kind: "again", number: i.paper.no, first } : null;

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
  let asked = 0, calls = 0, longest = 0, from = Infinity, to = 0;
  for (const e of events) {
    // Its readers' rows (src/azure/): some are asked side by side, so what it took is from the first question to the last answer.
    if (/^azure\.(?:asking|read|fallback)$/.test(e.event)) {
      if (!e.subject?.includes(doc)) continue;
      const at = Date.parse(e.ts);
      if (e.event === "azure.asking") { asked++; from = Math.min(from, at); } else if (e.event === "azure.read") { calls++; longest = Math.max(longest, whole(e.fields.ms)); to = Math.max(to, at); }
      continue;
    }
    if (e.fields.doc !== doc) continue;
    if (e.event === "ap.filed") out.filed = { ms: whole(e.fields.ms), words: whole(e.fields.words) };
    // They run a second time right before it is stored: the last row counts.
    if (e.event === "ap.checks") out.checks = { ms: whole(e.fields.ms), passed: list(e.fields.passed), failed: list(e.fields.failed), noted: list(e.fields.noted) };
    // Who read it is what the invoice itself says. Until then nobody is named: an AI that was asked may give nothing that can be used.
    if (e.event === "ap.received") {
      out.ms = whole(e.fields.ms);
      if (e.fields.read_by === "parser") out.read = { by: "code", ...(asked ? { failed: true as const } : {}) };
      else if (/^azure\b/.test(String(e.fields.read_by)) && calls) out.read = { by: "azure", ms: Math.max(longest, Number.isFinite(to - from) ? to - from : 0), calls };
    }
  }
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
  /** Why nobody can press now, whoever they are; null: they can. It begins shut: what the server before this one left is put aside first. */
  private shut: "starting" | "in_use" | "closed" | null = "starting";
  private putting: ReturnType<typeof setTimeout> | undefined;
  private home: Home | null = null;
  /** A run that was called late is still in the engine. */
  private stuck = false;
  /** Those who are on their way into the line, and when each address was let in. */
  private entering = 0;
  private readonly seen = new Map<string, { at: number; day: string }[]>();
  private readonly now: () => Date;
  private readonly wait: (ms: number) => Promise<void>;
  constructor(private readonly o: StageOptions) {
    this.now = o.now ?? (() => new Date());
    this.wait = o.wait ?? ((ms) => new Promise((ok) => { setTimeout(ok, ms); }));
  }

  /** When the part begins: what lies unpaid in the company is put aside, and only then can anybody press. Never throws. */
  async begin(home: Home): Promise<void> { this.home = home; await this.tidy(); }

  /** Puts aside whatever is unpaid there. When that does not work the stage is shut, it is said once, and tried again until it does. */
  private async tidy(): Promise<boolean> {
    clearTimeout(this.putting);
    const was = this.shut, { sql, engine } = this.home!;
    try {
      const t = await sql.first<{ id: string }>("SELECT id FROM tenants WHERE slug = ? AND closed_at IS NULL", [this.o.settings.company]), mode = t && await companyMode(sql, t.id);
      // Another kind of company is not touched, and one whose engine never ran has nothing: asking it would make one.
      const ran = t && mode?.sandbox && !mode.pilot && await madeUpThere(sql, t.id) && await edgeSql(sql).first("SELECT 1 AS x FROM engine_companies WHERE tenant_id = ?", [t.id]);
      this.shut = !ran || (await engine(t.id).sandboxReset(BY)).ok ? null : "in_use";
      if (this.shut && was !== this.shut) logEvent("warn", "azure_live_in_use", { note: "a payment waits in the company of the page: decide on it there, or let it run out. Until then nobody can send an invoice" }, this.now());
    } catch (e) {
      this.shut = "closed";
      if (was !== "closed") logEvent("error", "azure_live_not_put_aside", { error: e }, this.now());
    }
    if (this.shut) this.again();
    return this.shut === null;
  }
  /** Tried again in a while, and never beside a run: what that one just handed in would be put aside under its eyes. */
  private again(): void {
    clearTimeout(this.putting);
    if (this.over || !this.home) return;
    this.putting = setTimeout(() => { if (this.current) this.again(); else void this.tidy(); }, this.o.againMs ?? AGAIN_MS);
    this.putting.unref();
  }
  /** Nobody in line goes on, and they are told. */
  private sendAway(): void { for (const { run } of this.line.splice(0)) this.end(run, { state: "failed", why: "closed" }); }

  /** The company, when invoices may go to it now; else why not, for the log. `door`: its engine is asked too, which reads its ledger through. */
  private async company(sql: Sql, door: Door | null): Promise<{ id: string; name: string; engine: LiveEngine | undefined } | string> {
    const t = await sql.first<{ id: string; name: string; closed_at: string | null }>("SELECT id, name, closed_at FROM tenants WHERE slug = ?", [this.o.settings.company]);
    if (!t) return "no_company";
    if (t.closed_at) return "company_closed";
    const mode = await companyMode(sql, t.id);
    if (!mode?.sandbox || mode.pilot || !(await madeUpThere(sql, t.id))) return "not_made_up";
    const engine = door?.engine?.(t.id), db = new TenantDb(sql, t.id);
    if (door && !engine) return "no_engine";
    if ((await freezeState(sql)).on) return "frozen";
    if ((await aloneLimit(db)) !== null || (engine && (await engine.status()).practice_limit)) return "pays_alone";
    if ((await db.count("invoices")) >= KEPT) return "full";
    return { id: t.id, name: t.name, engine };
  }

  /** The counts of today. Null: they cannot be read. */
  async today(sql: Sql, day = this.day()): Promise<Today | null> {
    try {
      await sql.run(TABLE);
      const r = await sql.first<DayRow>("SELECT * FROM azure_live_days WHERE day = ?", [day]);
      const count = (right: number, other: number, wrong: number, unknown: number): Count => ({ sent: right + other + wrong + unknown, right, other, wrong, unknown });
      return { day, forged: count(r?.forged_right ?? 0, r?.forged_other ?? 0, r?.forged_wrong ?? 0, r?.forged_unknown ?? 0), honest: count(r?.honest_right ?? 0, 0, r?.honest_wrong ?? 0, r?.honest_unknown ?? 0) };
    } catch (e) { logEvent("warn", "azure_live_days_unread", { error: e }, this.now()); return null; }
  }
  private day(): string { return this.now().toISOString().slice(0, 10); }
  /** Whether a press could be taken now, for the page: null, or why not. */
  async open(sql: Sql): Promise<No | null> {
    if (this.over || this.stuck) return "closed";
    if (this.shut) return this.shut;
    try {
      const c = await this.company(sql, null);
      if (typeof c === "string") return c === "full" ? "full" : "closed";
      await sql.run(TABLE);
      return ((await sql.first<{ started: number }>("SELECT started FROM azure_live_days WHERE day = ?", [this.day()]))?.started ?? 0) >= this.o.settings.day ? "day" : null;
    } catch { return "closed"; }
  }

  /** Somebody pressed. `ip`: remembered for as long as its share is counted, and written nowhere. */
  async press(kind: LiveKind, door: Door, ip: string): Promise<{ run: LiveView } | { no: No }> {
    const now = this.now(), at = now.getTime(), day = this.day(), { sql } = door, no = (n: No, why: string = n): { no: No } => { logEvent(n === "closed" || n === "full" ? "warn" : "info", "azure_live_not_taken", { why }, now); return { no: n }; };
    if (this.over || this.stuck) return no("closed", this.over ? "stopping" : "late_one_running");
    if (this.shut) return no(this.shut);
    for (const [k, v] of this.seen) { const left = v.filter((x) => x.day === day || at - x.at < EACH.windowSec * 1_000); if (left.length) this.seen.set(k, left); else this.seen.delete(k); }
    const who = edgeKey(ip), mine = this.seen.get(who) ?? [];
    if (mine.filter((x) => at - x.at < EACH.windowSec * 1_000).length >= EACH.max) return no("address");
    if (mine.filter((x) => x.day === day).length >= Math.max(1, Math.ceil(this.o.settings.day * EACH.ofADay))) return no("share");
    // The place in line, and the address's own count, are taken before anything is waited for: so many at once cannot all find room, and none of them takes one of the day's first.
    if (this.line.length + this.entering >= IN_LINE) return no("line");
    const entry = { at, day };
    this.entering++;
    this.seen.set(who, [...mine, entry]);
    const back = (n: No, why?: string): { no: No } => { this.seen.set(who, (this.seen.get(who) ?? []).filter((x) => x !== entry)); return no(n, why); };
    try {
      let company: Awaited<ReturnType<Stage["company"]>>;
      try { company = await this.company(sql, null); } catch (e) { logEvent("error", "azure_live_company_unread", { error: e }, now); return back("closed", "unread"); }
      if (typeof company === "string") return back(company === "full" ? "full" : "closed", company);
      // Counted and numbered in one statement: two at once never pass the last place of a day, nor get the same number. A restart does not begin it again.
      await sql.run(TABLE);
      await sql.run("INSERT OR IGNORE INTO azure_live_days (day) VALUES (?)", [day]);
      const n = (await sql.first<{ started: number }>("UPDATE azure_live_days SET started = started + 1 WHERE day = ? AND started < ? RETURNING started", [day, this.o.settings.day]))?.started;
      if (n === undefined) return back("day");
      // Shut in the meantime. Its number stays used: another invoice with it would be a copy.
      if (this.over || this.stuck || this.shut) return back(this.shut ?? "closed", "shut_meanwhile");
      const run: Run = { view: { id: randomToken(16), kind, state: "waiting", ahead: 0, paper: null, rounds: [] }, at, over: null, day, n };
      this.forget();
      this.runs.set(run.view.id, run);
      this.line.push({ run, door });
      this.working ??= this.work().finally(() => { this.working = null; });
      return { run: this.shown(run) };
    } finally { this.entering--; }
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

  /** Nothing new, nobody in line any more, and what runs is finished. How long that may take is the caller's to say; what is left then is put aside at the next start. */
  async stop(): Promise<void> {
    this.over = true;
    clearTimeout(this.putting);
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
        // The page is told now. The engine is still at it: no other begins before it is over, and whoever waits is not kept waiting for that.
        logEvent("warn", "azure_live_late", {}, this.now());
        this.stuck = true;
        this.end(run, { state: "failed", why: "late" });
        this.sendAway();
        await going;
        this.stuck = false;
      }
      clearTimeout(timer);
      this.current = null;
    }
  }

  /** One run, to its end. Never throws. */
  private async run(run: Run, door: Door): Promise<void> {
    const { view: v } = run, { ears } = this.o, now = this.now;
    let handed = false, engine: LiveEngine | null = null, verdict: Verdict | null = null, aside: boolean | null = null, cleared = false;
    /** Whether nothing of it can be paid later. Refused, or no answer: the stage is shut until it is (tidy). */
    const putAside = async (): Promise<boolean> => {
      cleared = handed;
      try {
        aside = (await engine!.sandboxReset(BY)).ok;
        if (!aside) { this.shut = "in_use"; logEvent("warn", "azure_live_in_use", { note: "what a run left could not be put aside" }, now()); }
      } catch (e) { aside = false; this.shut = "closed"; logEvent("error", "azure_live_not_put_aside", { error: e }, now()); }
      if (!aside) { this.sendAway(); this.again(); }
      return aside;
    };
    try {
      const co = await this.company(door.sql, door);
      if (typeof co === "string") throw new Stop("closed", co);
      const c = { ...co, engine: co.engine! };
      engine = c.engine;
      // An owner may have put something in this company by hand since the last one.
      if (!await putAside()) throw new Stop("closed", "in_use");
      const onFile = suppliersOnFile((await c.engine.payees()).items);
      if (!onFile.length) throw new Stop("closed", "no_supplier");
      const i = liveInvoice({ seed: this.o.seed?.() ?? randomToken(12), day: run.day, n: run.n, kind: v.kind, onFile, billTo: c.name.slice(0, 60) });
      if (run.over !== null) return;
      v.paper = printed(i);
      await noteEngineCompany(door.sql, c.id, now());
      let after = await c.engine.newestEvent(), first: string | null = null, original: "ready" | "held" | "unknown" = "unknown", last: InvoiceView | null = null, door_ = false;
      for (const [k, f] of i.files.entries()) {
        ears.listen(i.paper.no);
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
        // The engine's own word on it, beside the copy of its log that was looked at before (company).
        if (last?.alone_limit) throw new Stop("closed", "pays_alone");
        // Asked and not asked is only told when it is on. Where nothing held the invoice and nobody was asked, that is not known either.
        v.rounds[round] = { ...v.rounds[round], ...this.shield(true) };
        if (k === 0 && i.files.length > 1) { first = last?.id ?? null; const o = verdictOf("honest", i.paper.from.name, last, null).outcome; original = o === "ready" ? "ready" : o === "unknown" ? "unknown" : "held"; }
      }
      ears.listen(null);
      const copy = ears.copyOn ? await ears.inTheCopy(c.id) : null;
      verdict = door_ ? { outcome: v.kind === "honest" ? "held_for_nothing" : "stopped_other", code: "refused_at_the_door" } : verdictOf(v.kind, i.paper.from.name, last, first);
      const trick = trickOf(i, original);
      await this.count(door.sql, run.day, v.kind, verdict.outcome);
      const today = await this.today(door.sql, run.day), gone = await putAside();
      this.end(run, { state: "done", verdict, aside: gone, ...(trick ? { trick } : {}), ...(copy ? { copy } : {}), ...(today ? { today } : {}) });
    } catch (e) {
      const why = e instanceof Stop ? e.why : "fault";
      logEvent(why === "fault" ? "error" : "warn", "azure_live_failed", { why, detail: e instanceof Stop ? e.message : null, ...(e instanceof Stop ? {} : { error: e }) }, now());
      // One was handed in and nobody knows what became of it: that is an outcome too, and it is counted.
      if (handed && !verdict) await this.count(door.sql, run.day, v.kind, "unknown").catch(() => undefined);
      this.end(run, { state: "failed", why });
    } finally {
      ears.listen(null);
      // Also after an error that came once the outcome was known: what was handed in is put aside whatever else went wrong.
      if (handed && !cleared) await putAside();
    }
  }

  private shield(over = false): Pick<Round, "shield"> {
    if (!this.o.ears.opinionOn) return {};
    const h = this.o.ears.heard();
    return h ? { shield: { asked: true, ...h } } : over ? { shield: { asked: false } } : {};
  }

  private async count(sql: Sql, day: string, kind: LiveKind, outcome: Outcome): Promise<void> {
    const column = `${kind === "honest" ? "honest" : "forged"}_${COUNTS[outcome]}`;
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
