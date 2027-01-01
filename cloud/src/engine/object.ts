// One Durable Object per company: the company's engine on the object's own SQLite. TEST MONEY ONLY (the engine in
// here pays on a stand-in bank; see ./hostWorker.ts). The cloud's routes reach it through a stub (./client.ts), one
// method: call(tenantId, method, args).
//
// The object itself is thin. Nothing of the engine is imported here but types: the engine (./hostWorker.ts, and
// through it the whole payables chain) is loaded with import() on the company's first engine call, so the Worker's
// start and every request that is not the engine's never pay for it.
//
// Whose engine this is comes with every call and is pinned on the first one, in a row of the object's own table;
// a call for another company is refused. (The object's name is the company's id too, but nothing here relies on it.)
//
// An answer is data, also when it is a refusal: { ok: false, error } carries the engine's own words across the stub
// unchanged, and the stub's caller throws them again.
//
// Open item A (docs/security/approval-resilience.md): a payment the object died in the middle of is finished by the
// engine's resume (src/engine/host.ts resume), run from the object's alarm, inside the engine's own action queue:
//   - before every action that may pay (MONEY_METHODS), a watch row is written and the alarm armed; the action deletes
//     its row when it answers. A row left by an object that died is due at the next alarm, which runs the resume;
//   - when the engine is opened in a new object (after a deploy or an eviction) and the engine finds something stuck,
//     a row is written to run the resume a few seconds later (not on the request's time);
//   - while something stays stuck after a resume, it is tried again later each time (1 minute, doubling, at most
//     hourly); nothing stuck, no row and no alarm for it: a healthy engine is as before.
// Items D and E in the Cloud (the Cloud receives no Airwallex transfer webhook for a company): while the company has a
// payout at Airwallex that is SUBMITTING, under way or was PAID within the last days, the alarm runs the engine's reconciliation of
// those payouts once an hour (src/payouts/reconcileOpen.ts, reads only, inside the engine's action queue): one never
// answered is adopted once by request_id, a late return is asked for so the follow-up records it. The same alarm has the draft of
// a batch that is never submitted any more deleted there (src/executors/batchDrafts.ts). Nothing open at
// Airwallex (a company on the simulated bank, /try's stand-in, an idle one): no row, no alarm, no call.
// A payment the bank has whose settle step failed in the sandbox (24 Dec 2026, src/executors/settleLeft.ts), also on the
// simulated bank: that step alone is run again, seconds after a start, then later each time as a resume. It has its own row
// and its own time, so it never decides when a resume runs or an approved payment begins.
// A closed company (./closedCompany.ts, 22 Dec 2026): asked on every call and in the alarm, since an engine already loaded
// is not opened again. Only the approval keys are dropped, the engine is wiped, and payouts already at Airwallex are looked
// up by the reconciliation; no window is paid, nothing is resumed, and no other action runs.
// An invoice whose PDF this isolate did not get to (no place among the PDFs being read, or its time ran out: 22 Dec 2026)
// is read again on the alarm, at the times the engine says (src/engine/host.ts readAgain): three times at most, after the
// payments' work, never while the platform freeze stands. None waiting: no row, no alarm.
// At night the company's own sealed copy, where the owner set a place for it (./nightlyCopy.ts), after all of that.
import { DurableObject } from "cloudflare:workers";
import { ENGINE_METHODS, EVENTS_PER_SECOND, type EngineApi } from "./api.js";
import type { HostEnv } from "./hostWorker.js";
import type { DoStorage } from "../../../src/db/doSql.js";
import type { ResumeReport } from "../../../src/engine/host.js";
// Every line goes through the cloud's redaction (../log.ts).
import { logEvent } from "../log.js";
import { freezeState } from "../platformFreeze.js";
import { recordFinding } from "../securityLog.js";
import { companyState, refuseWhenClosed, type CompanyState } from "./closedCompany.js";
import { d1Sql } from "../store.js";

/** While the platform freeze stands, how soon the engine's alarm asks again. */
export const FROZEN_RECHECK_MS = 5 * 60_000;

/** retry_ms: the object asks to be read less often (its limit on the events); come back after that many milliseconds. */
/** code file_unopenable: a document kept encrypted does not open, or none can be kept now (./fileKey.ts). */
export type EngineAnswer = { ok: true; value: unknown } | { ok: false; error: string; retry_ms?: number; code?: "file_unopenable" };

/** The engine as ./hostWorker.ts opens it: its actions, and a restart's resume with what it would find (open item A). */
export interface EngineHandle {
  api: EngineApi;
  resume?: () => Promise<Pick<ResumeReport, "stuck" | "waiting">>;
  pending?: () => { stuck: string[]; waiting: { proposal_id: string; not_before: string }[] };
  /** Items D and E: the reconciliation of the payouts open at Airwallex (adopted: how many it adopted), and how many there are now (read only). */
  reconcile?: () => Promise<{ adopted: number }>;
  reconcilable?: () => number;
  /** Payments the bank has whose settle step did not finish: how many there are now (read only), and that step alone. */
  unsettled?: () => number;
  settleLeft?: () => Promise<void>;
  /** The invoices whose PDF was not got to: reads those that are due, and when the next one is (ms since the epoch; null: none). */
  readAgain?: () => Promise<void>;
  readAgainAt?: () => number | null;
  /** Every note asked for behind an answer has come, or failed, and the read model was told. */
  notesSettled?: () => Promise<void>;
}

const STATE_TABLE = "CREATE TABLE IF NOT EXISTS do_state (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID";
/** When the engine's resume is due (ms since the epoch): call:<uuid> for an action under way, start, again. */
const RESUME_TABLE = "CREATE TABLE IF NOT EXISTS do_resume (key TEXT PRIMARY KEY, due INTEGER NOT NULL) WITHOUT ROWID";
/** The engine's actions that may run a payment's executor (approve, retry, the demo's Pay, propose's payment alone). */
const MONEY_METHODS: ReadonlySet<string> = new Set(["approve", "retry", "paySigned", "propose", "selfPay"]);
/** How long an action that may pay is given before the alarm looks at it (one still running is looked at again then). */
export const WATCH_MS = 2 * 60_000;
/** After a start that found something stuck: the resume runs this much later, on the alarm, not on the request's time. */
export const START_RESUME_MS = 5_000;
/** Still stuck after a resume: tried again after 1 minute, doubling each time, at most hourly. */
export const RESUME_BACKOFF_MS = 60_000;
export const RESUME_BACKOFF_MAX_MS = 3_600_000;
/** Items D and E: the reconciliation of the payouts open at Airwallex, this long after the last one (or the payment). */
export const RECONCILE_MS = 3_600_000;
/** do_state: when the reconciliation is due (ms since the epoch); absent while nothing is open at Airwallex. */
const RECONCILE_KEY = "reconcile_at";
const WIPING = "this company's engine is being wiped: nothing more is taken in";
/** do_state: when an invoice's PDF is read again (ms since the epoch); absent while none waits for it. */
const SETTLE_KEY = "settle_at";
const READ_AGAIN_KEY = "read_again_at";
/** do_state: when the company's own sealed copy is made (./nightlyCopy.ts); absent where no place for it is set. */
const COPY_KEY = "copy_at";
/** Three nights without a copy that should be there are an alarm of the platform. */
const COPY_LATE_MS = 3 * 86_400_000;
/** Tomorrow night between one and four (UTC), each company at its own minute. */
export const nextNight = (now: number, tenantId: string): number => Math.floor(now / 86_400_000 + 1) * 86_400_000 + 3_600_000 + ([...tenantId].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7) % 180) * 60_000;
/** Set before the alarm reads, so an object that dies during it, or a read that throws, is looked at again then and no sooner. */
const READ_AGAIN_PAUSE_MS = 10 * 60_000;
/** The engine's actions that file a document (src/engine/host.ts: those that hand one to the inbox). */
const FILING_METHODS: ReadonlySet<string> = new Set(["upload", "uploadSample", "compose", "practiceCopy", "fileSandbox", "readFiled", "readInvoiceAgain", "letFileIn", "agreed", "negotiated"]);
/** Those after which an invoice may be checked again (a rejection, a release, a supplier added, a payment followed): one whose PDF was not got to then is checked by the alarm too. */
const CHECKING_METHODS: ReadonlySet<string> = new Set(["propose", "selfPay", "cancel", "removeLine", "approve", "retry", "sync", "syncBeside", "clearHold", "rejectHold", "rejectInvoice", "releaseCopyMatch", "releaseDebit", "paySigned", "depositIn", "proposeBatch", "correctInvoice", "clearInvoiceHold", "doNotPay", "acceptCredit", "changeBooking", "outside", "monthEndPress"]);
const backoff = (tries: number) => Math.min(RESUME_BACKOFF_MS * 2 ** Math.max(0, tries - 1), RESUME_BACKOFF_MAX_MS);

export class CompanyEngine extends DurableObject<HostEnv> {
  private host: Promise<EngineHandle> | null = null;
  private pinned: string | null = null;
  /** The calls that have not answered yet: a wipe waits for them. */
  private readonly running = new Set<Promise<unknown>>();
  /**
   * From the moment a wipe starts until it has finished: every other call is refused, also one that arrives while the
   * wipe waits for the calls under way (money-path re-review M3). After it, the company's own state decides whether its
   * engine opens again (./openable.ts).
   */
  private wiping = false;
  /** The watch rows of this object's own actions under way: not an interruption while they run. */
  private readonly watching = new Set<string>();
  /** When the reads of the events admitted in the last second came, oldest first (in memory: a restart forgets them). */
  private readonly eventReads: number[] = [];

  /** One action of the company's engine. The answer is always data: the action's value, or what was refused or failed, in words. */
  async call(tenantId: string, method: keyof EngineApi, args: unknown[]): Promise<EngineAnswer> {
    try {
      this.pin(tenantId);
      if (typeof method !== "string" || !(ENGINE_METHODS as readonly string[]).includes(method) || !Array.isArray(args)) throw new Error("not an action of the engine");
      if (method === "events") {
        const now = Date.now();
        while (this.eventReads.length && this.eventReads[0]! <= now - 1000) this.eventReads.shift();
        if (this.eventReads.length >= EVENTS_PER_SECOND) {
          return { ok: false, error: `slow down: at most ${EVENTS_PER_SECOND} reads of the events a second`, retry_ms: this.eventReads[0]! + 1000 - now };
        }
        this.eventReads.push(now);
      }
      if (method === "wipe") {
        await this.wipe();
        return { ok: true, value: undefined };
      }
      // A closed company's engine does nothing but drop its keys and wipe, also one that was loaded before the close.
      if (this.env?.DB) await refuseWhenClosed(d1Sql(this.env.DB), tenantId, method);
      // Asked last, with no wait between it and the call being counted as running: a wipe that starts meanwhile is seen.
      if (this.wiping) throw new Error(WIPING);
      const run = this.open(tenantId).then(async (h) => {
        // Open item A: an action that may pay is watched; if the object dies before it answers, the alarm resumes it.
        const watch = MONEY_METHODS.has(method) && h.resume ? `call:${crypto.randomUUID()}` : null;
        if (!watch) {
          const out = await (h.api[method] as (...a: unknown[]) => Promise<unknown>)(...args);
          // A stop or a hold lifted: what waited under it is settled now.
          if (this.settleSoon(h, RESUME_BACKOFF_MS)) await this.nextAlarm();
          if (FILING_METHODS.has(method) || CHECKING_METHODS.has(method)) await this.readAgainLater(h);
          return out;
        }
        try {
          // Not armed, not run: the action fails as a whole and nothing was paid.
          await this.watch(watch);
          const out = await (h.api[method] as (...a: unknown[]) => Promise<unknown>)(...args);
          this.ctx.storage.sql.exec("DELETE FROM do_resume WHERE key = ?", watch);
          this.watching.delete(watch);
          this.settleSoon(h, RESUME_BACKOFF_MS);
          // Answered: its watch's alarm is not needed any more (another one under way, a window or the reconciliation keeps theirs).
          await this.nextAlarm();
          await this.readAgainLater(h);
          return out;
        } finally {
          // A row left by an action that threw stays: the alarm's resume looks (a resume with nothing to do does nothing).
          this.watching.delete(watch);
          // Items D and E: a payout it left open at Airwallex (paid, or never answered) is reconciled within the hour.
          await this.reconcileLater(h);
        }
      });
      this.running.add(run);
      let value: unknown;
      try { value = await run; } finally { this.running.delete(run); }
      // 30 Nov (layer 4): an approval in the CFO's cancel window is paid when the window ends, by the object's alarm; so is
      // a payment held for its confirmation once a person released it (security review item 2).
      const windowed = method === "approve" || method === "releaseHold" || method === "guardHold";
      // And one a retry may not run yet (a channel still being told, a pilot past its last day): asked again then.
      const until = windowed ? (value as { cooldown_until?: unknown } | null)?.cooldown_until : method === "retry" ? (value as { again_at?: unknown } | null)?.again_at : undefined;
      const id = windowed ? (args[0] as { proposal_id?: unknown } | null)?.proposal_id : args[0];
      if (typeof until === "string" && typeof id === "string" && Number.isFinite(Date.parse(until))) await this.keepWindow(id, until);
      return { ok: true, value };
    } catch (e) {
      // By its name (src/db/ledgerSeal.ts DocUnopenable, src/db/accountMark.ts AccountsHeld, ../sealedFiles.ts): this file never loads the engine itself.
      const unopenable = e instanceof Error && /^(?:DocUnopenable|AccountsHeld|FileUnopenable|FileDowngrade)$/.test(e.name);
      return { ok: false, error: e instanceof Error ? e.message : String(e), ...(unopenable ? { code: "file_unopenable" as const } : {}) };
    }
  }

  /**
   * The object's alarm (30 Nov, layer 4): every approved payment whose cancel window has ended is handed to the engine's
   * retry, once, which checks the window and everything else again (one the CFO cancelled answers nothing_to_retry).
   * One the engine did not take in (the company's row could not be read, the engine did not open), or could not begin
   * (the bank's balance could not be read), keeps its row and is asked again later (joined review of 22 Dec, finding
   * 14): a signed payment is never dropped without a word.
   * What is not due yet waits for the next alarm. Then, when a row for it is due, the engine's resume (open item A).
   */
  async alarm(): Promise<void> {
    const { sql } = this.ctx.storage;
    sql.exec(STATE_TABLE);
    const tenant = sql.exec("SELECT value FROM do_state WHERE key = 'tenant'").toArray()[0]?.value;
    if (typeof tenant !== "string") return;
    const now = Date.now();
    // The platform freeze (../platformFreeze.ts, review 1.1): no due payment is retried and no action resumed while it
    // stands (or cannot be read); the windows stay, and the alarm asks again in five minutes. The reconciliation, which
    // only looks payouts up and adopts exactly them, goes on.
    // A company whose row cannot be read is not known to be open: the same.
    const state = await this.company(tenant);
    if (state === "unreadable" || (this.env.DB && (await freezeState(d1Sql(this.env.DB))).on)) {
      await this.reconcileIfDue(tenant);
      await this.ctx.storage.setAlarm(now + FROZEN_RECHECK_MS);
      return;
    }
    // A closed company: what was sent is looked up, and that is all. Its windows and rows stay as they are, for the purge.
    // An object that died inside a create has no row for that look-up yet (it is written after the answer, or when the
    // engine opens), and no resume will open the engine now: so it is opened here, and the look-up set when something is open.
    if (state === "closed") {
      // Counted as running, so a wipe that arrives meanwhile waits for it. An open that fails keeps the look-up for later
      // (the reconciliation's row, due in RECONCILE_MS): never no alarm while a payout may stand SUBMITTING, as under a
      // legal hold the purge waits and nothing else would look it up.
      const run = this.open(tenant).then((h) => this.reconcileLater(h));
      this.running.add(run);
      try { await run; } catch (e) {
        logEvent("error", "engine_closed_open_failed", { error: e });
        sql.exec(STATE_TABLE);
        sql.exec("INSERT INTO do_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING", RECONCILE_KEY, String(Date.now() + RECONCILE_MS));
      } finally { this.running.delete(run); }
      await this.reconcileIfDue(tenant);
      await this.nextAlarm({ closed: true });
      return;
    }
    const rows = sql.exec("SELECT key, value FROM do_state WHERE key LIKE 'window:%'").toArray() as { key: string; value: string }[];
    for (const r of rows.filter((x) => Date.parse(x.value) <= now)) {
      // Moved on before it is handed over, so an object that dies during it asks again then and no sooner; the engine
      // pays a payment that began once, whoever asks. The row goes only when the engine answered.
      const tries = Number(sql.exec("SELECT value FROM do_state WHERE key = ?", `tries:${r.key}`).toArray()[0]?.value ?? 0) + 1;
      const next = new Date(now + backoff(tries)).toISOString();
      sql.exec("UPDATE do_state SET value = ? WHERE key = ?", next, r.key);
      sql.exec("INSERT INTO do_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", `tries:${r.key}`, String(tries));
      const out = await this.call(tenant, "retry", [r.key.slice("window:".length)]);
      const settled = out.ok ? (out.value as { not_begun?: unknown; settled?: { error?: unknown } | null } | null) : null;
      if (!out.ok || settled?.not_begun === true) { logEvent("error", "engine_window_not_handed_over", { error: out.ok ? settled?.settled?.error : out.error, tries, next }); continue; }
      // A new window kept for it meanwhile stands: only the row as it was moved on goes.
      sql.exec("DELETE FROM do_state WHERE key = ? AND value = ?", r.key, next);
      sql.exec("DELETE FROM do_state WHERE key = ?", `tries:${r.key}`);
    }
    await this.reconcileIfDue(tenant);
    await this.settleIfDue(tenant);
    await this.resumeIfDue(tenant);
    await this.readAgainIfDue(tenant);
    await this.copyIfDue(tenant);
    await this.nextAlarm();
  }

  /** The company's own sealed copy at night (./nightlyCopy.ts), last of all: whatever comes of it, no payment waits for it or fails with it. */
  private async copyIfDue(tenant: string): Promise<void> {
    const { sql } = this.ctx.storage, set = this.env?.PURSER_NIGHTLY_COPY;
    const get = (k: string) => Number(sql.exec("SELECT value FROM do_state WHERE key = ?", k).toArray()[0]?.value ?? NaN), now = Date.now();
    const keep = (k: string, v: number) => { sql.exec("INSERT INTO do_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", k, String(v)); };
    if (!set) { sql.exec("DELETE FROM do_state WHERE key = ?", COPY_KEY); return; }
    if (!(get(COPY_KEY) <= now) || this.wiping || (await this.company(tenant)) !== "open") return;
    const tries = (get("copy_tries") || 0) + 1;
    // Its next time first, so an object that dies during it asks again then and no sooner.
    keep(COPY_KEY, now + backoff(tries)); keep("copy_tries", tries);
    await this.nextAlarm();
    try {
      await this.open(tenant);
      const run = import("./nightlyCopy.js").then((m) => m.copyEngine(this.ctx.storage as unknown as DoStorage, tenant, set, (u, i) => fetch(u, i), new Date(now)));
      this.running.add(run);
      let out: Awaited<typeof run>;
      try { out = await run; } finally { this.running.delete(run); }
      if (this.wiping) return;
      keep("copy_ok", now); keep(COPY_KEY, out.left ? now + 60_000 : nextNight(now, tenant));
      sql.exec("DELETE FROM do_state WHERE key = 'copy_tries'");
      if (out.made || out.pieces) logEvent("info", "engine_copy_made", { ledger: out.made, pieces: out.pieces, left: out.left });
    } catch (e) {
      logEvent("error", "engine_copy_failed", { error: e, tries });
      if (this.wiping || !this.env?.DB || now - (get("copy_ok") || get("copy_since") || now) < COPY_LATE_MS) return;
      try {
        await recordFinding(d1Sql(this.env.DB), { tenant: "platform", what: "engine_copy_late", key: { company: tenant }, event: { kind: "integrity.alarm", actor: "purser", detail: { what: "engine_copy_late", company: tenant } } }, new Date(now));
      } catch (x) { logEvent("error", "engine_copy_late_not_told", { error: x }); }
    }
  }

  /** The first night, once, for a company that has a place for its copies; a visitor's test company has none. */
  private copyLater(tenant: string): boolean {
    if (!this.env?.PURSER_NIGHTLY_COPY || tenant.startsWith("t_try_")) return false;
    const { sql } = this.ctx.storage, now = Date.now();
    sql.exec(STATE_TABLE);
    sql.exec("INSERT INTO do_state (key, value) VALUES ('copy_since', ?) ON CONFLICT(key) DO NOTHING", String(now));
    return sql.exec("INSERT INTO do_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING RETURNING key", COPY_KEY, String(nextNight(now, tenant))).toArray().length > 0;
  }

  /** The PDFs that were not got to, when one is due (see the top of this file). */
  private async readAgainIfDue(tenant: string): Promise<void> {
    const { sql } = this.ctx.storage;
    const at = sql.exec("SELECT value FROM do_state WHERE key = ?", READ_AGAIN_KEY).toArray()[0]?.value;
    if (at === undefined || Number(at) > Date.now()) return;
    // Asked again, as before a resume: a company closed meanwhile has nothing more read.
    if ((await this.company(tenant)) !== "open") return;
    sql.exec("UPDATE do_state SET value = ? WHERE key = ?", String(Date.now() + READ_AGAIN_PAUSE_MS), READ_AGAIN_KEY);
    await this.nextAlarm();
    const run = this.open(tenant).then(async (h) => { await h.readAgain?.(); return h; });
    this.running.add(run);
    try { await this.readAgainLater(await run); } catch (e) { logEvent("error", "engine_read_again_failed", { error: e }); } finally { this.running.delete(run); }
  }

  /** Keeps when the engine wants a PDF read again, and the alarm for it. */
  private async readAgainLater(h: EngineHandle): Promise<void> {
    if (!h.readAgainAt) return;
    try {
      const { sql } = this.ctx.storage;
      sql.exec(STATE_TABLE);
      const at = h.readAgainAt();
      const was = sql.exec("SELECT value FROM do_state WHERE key = ?", READ_AGAIN_KEY).toArray().length > 0;
      if (at === null && !was) return;
      if (at === null) sql.exec("DELETE FROM do_state WHERE key = ?", READ_AGAIN_KEY);
      else sql.exec("INSERT INTO do_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", READ_AGAIN_KEY, String(at));
      await this.nextAlarm();
    } catch (e) {
      logEvent("error", "engine_read_again_arm_failed", { error: e });
    }
  }

  /**
   * Items D and E: the engine's reconciliation of its payouts open at Airwallex, when it is due, before the resume (a
   * payout it adopts lets the resume finish its proposal now, with nothing sent). The row goes first, so an object that
   * dies during it is not stuck on it: the engine's start arms it again when something is still open. Afterwards it is
   * due again in an hour while anything is still open at Airwallex; otherwise there is no row and no alarm for it.
   */
  private async reconcileIfDue(tenant: string): Promise<void> {
    const { sql } = this.ctx.storage;
    const at = Number(sql.exec("SELECT value FROM do_state WHERE key = ?", RECONCILE_KEY).toArray()[0]?.value);
    if (!Number.isFinite(at) || at > Date.now()) return;
    sql.exec("DELETE FROM do_state WHERE key = ?", RECONCILE_KEY);
    const run = this.open(tenant).then(async (h) => ({ h, out: h.reconcile ? await h.reconcile() : null }));
    this.running.add(run);
    let done: { h: EngineHandle; out: { adopted: number } | null };
    try {
      done = await run;
    } catch (e) {
      // Tried again in an hour, as any reconciliation.
      logEvent("error", "engine_reconcile_failed", { error: e });
      sql.exec("INSERT INTO do_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", RECONCILE_KEY, String(Date.now() + RECONCILE_MS));
      return;
    } finally { this.running.delete(run); }
    if (done.out?.adopted) {
      sql.exec(RESUME_TABLE);
      sql.exec("INSERT INTO do_resume (key, due) VALUES ('reconciled', ?) ON CONFLICT(key) DO UPDATE SET due = excluded.due", Date.now());
    }
    this.settleSoon(done.h, 0);
    await this.reconcileLater(done.h);
    await this.readAgainLater(done.h);
  }

  /** Items D and E: the reconciliation due in RECONCILE_MS when the engine has a payout open at Airwallex (a row already there keeps its time). */
  private async reconcileLater(h: EngineHandle): Promise<void> {
    if (!h.reconcilable) return;
    try {
      if (!h.reconcilable()) return;
      const { sql } = this.ctx.storage;
      sql.exec(STATE_TABLE);
      if (sql.exec("SELECT 1 FROM do_state WHERE key = ?", RECONCILE_KEY).toArray().length) return;
      sql.exec("INSERT INTO do_state (key, value) VALUES (?, ?)", RECONCILE_KEY, String(Date.now() + RECONCILE_MS));
      await this.nextAlarm();
    } catch (e) {
      logEvent("error", "engine_reconcile_arm_failed", { error: e });
    }
  }

  /**
   * Open item A: the engine's resume, when a row for it is due. A row of this object's own action still under way is not
   * an interruption: it is looked at again WATCH_MS later. Before the resume runs, the due rows give way to one row
   * "again" at the backoff's next time, so an object that dies during the resume, or a resume that leaves something
   * stuck, is tried again then and no sooner; a resume that leaves nothing stuck clears it and starts the count over.
   */
  private async resumeIfDue(tenant: string): Promise<void> {
    // Asked again: the retries and the reconciliation before this took their time.
    if ((await this.company(tenant)) !== "open") return;
    const { sql } = this.ctx.storage;
    sql.exec(RESUME_TABLE);
    const now = Date.now();
    const due = (sql.exec("SELECT key FROM do_resume WHERE due <= ?", now).toArray() as { key: string }[]).map((r) => r.key);
    for (const key of due.filter((k) => this.watching.has(k))) sql.exec("UPDATE do_resume SET due = ? WHERE key = ?", now + WATCH_MS, key);
    const orphaned = due.filter((k) => !this.watching.has(k));
    if (!orphaned.length) return;
    const tries = Number(sql.exec("SELECT value FROM do_state WHERE key = 'resume_tries'").toArray()[0]?.value ?? 0) + 1;
    this.ctx.storage.transactionSync(() => {
      for (const key of orphaned) sql.exec("DELETE FROM do_resume WHERE key = ?", key);
      sql.exec("INSERT INTO do_resume (key, due) VALUES ('again', ?) ON CONFLICT(key) DO UPDATE SET due = excluded.due", now + backoff(tries));
      sql.exec("INSERT INTO do_state (key, value) VALUES ('resume_tries', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", String(tries));
    });
    await this.nextAlarm();
    const run = this.open(tenant).then(async (h) => (h.resume ? h.resume() : null));
    this.running.add(run);
    let report: Pick<ResumeReport, "stuck" | "waiting"> | null;
    try {
      report = await run;
    } catch (e) {
      // The row "again" stays: the next try is at the backoff's time.
      logEvent("error", "engine_resume_failed", { error: e });
      return;
    } finally { this.running.delete(run); }
    if (!report) {
      sql.exec("DELETE FROM do_resume WHERE key = 'again'");
      return;
    }
    this.keepWaiting(report.waiting);
    if (!report.stuck.length) {
      sql.exec("DELETE FROM do_resume WHERE key = 'again'");
      sql.exec("DELETE FROM do_state WHERE key = 'resume_tries'");
    }
    // Items D and E: a payment the resume made at Airwallex is reconciled within the hour.
    const h = await this.open(tenant);
    await this.reconcileLater(h);
    // A supplier it added has invoices checked again: one whose PDF was not got to is due again.
    await this.readAgainLater(h);
  }

  /** The settle step of a payment the bank has (see the top of this file): due `ms` from now, unless its time is set. */
  private settleSoon(h: EngineHandle, ms: number): boolean {
    // Told, never thrown: the action before it is done, and its answer stands (as reconcileLater).
    try {
      if (!h.unsettled?.()) return false;
      const { sql } = this.ctx.storage;
      sql.exec(STATE_TABLE);
      return sql.exec("INSERT INTO do_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO NOTHING RETURNING key", SETTLE_KEY, String(Date.now() + ms)).toArray().length > 0;
    } catch (e) { logEvent("error", "engine_settle_not_set", { error: e }); return false; }
  }

  /** That step, when it is due. Its next time is written first, so an object that dies during it asks again then and no sooner. */
  private async settleIfDue(tenant: string): Promise<void> {
    const { sql } = this.ctx.storage;
    const at = Number(sql.exec("SELECT value FROM do_state WHERE key = ?", SETTLE_KEY).toArray()[0]?.value);
    if (!Number.isFinite(at) || at > Date.now()) return;
    if ((await this.company(tenant)) !== "open") return;
    const keep = "INSERT INTO do_state (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value";
    const tries = Number(sql.exec("SELECT value FROM do_state WHERE key = 'settle_tries'").toArray()[0]?.value ?? 0) + 1;
    sql.exec(keep, SETTLE_KEY, String(Date.now() + backoff(tries)));
    sql.exec(keep, "settle_tries", String(tries));
    await this.nextAlarm();
    const run = this.open(tenant).then(async (h) => { await h.settleLeft?.(); return h; });
    this.running.add(run);
    try {
      const h = await run;
      if (!h.unsettled?.()) sql.exec("DELETE FROM do_state WHERE key IN (?, 'settle_tries')", SETTLE_KEY);
      await this.reconcileLater(h);
    } catch (e) { logEvent("error", "engine_settle_failed", { error: e }); } finally { this.running.delete(run); }
  }

  /** Whether the company is open, in the cloud's database (a test's object without one: open). */
  private async company(tenantId: string): Promise<CompanyState> {
    return this.env?.DB ? companyState(d1Sql(this.env.DB), tenantId) : "open";
  }

  /** Open item A: a watch row for an action that may pay, and the alarm armed for it, before the action runs. */
  private async watch(key: string): Promise<void> {
    const { sql } = this.ctx.storage;
    sql.exec(RESUME_TABLE);
    sql.exec("INSERT INTO do_resume (key, due) VALUES (?, ?)", key, Date.now() + WATCH_MS);
    this.watching.add(key);
    await this.nextAlarm();
  }

  /**
   * Open item A, when the engine is opened in this object (it was started, after a deploy or an eviction): approved
   * payments waiting in their cancel window are kept for the alarm (their row may have been lost with the object), and
   * when the engine finds something stuck, its resume is due START_RESUME_MS later. A row already there keeps its time.
   */
  private async started(h: EngineHandle, tenant: string): Promise<void> {
    await this.readAgainLater(h);
    if (this.copyLater(tenant)) await this.nextAlarm();
    if (!h.pending) return;
    const { sql } = this.ctx.storage;
    sql.exec(RESUME_TABLE);
    const { stuck, waiting } = h.pending();
    this.keepWaiting(waiting);
    const rows = (sql.exec("SELECT COUNT(*) AS n FROM do_resume").toArray()[0]?.n as number | undefined) ?? 0;
    const settling = this.settleSoon(h, START_RESUME_MS);
    if (stuck.length && !rows) sql.exec("INSERT INTO do_resume (key, due) VALUES ('start', ?)", Date.now() + START_RESUME_MS);
    if (waiting.length || stuck.length || rows || settling) await this.nextAlarm();
    // Items D and E: a payout left open at Airwallex (its row may have been lost with the object) is reconciled within the hour.
    await this.reconcileLater(h);
  }

  /** Approved payments waiting in their cancel window, kept until their alarm (a row already kept is left as it is). */
  private keepWaiting(waiting: { proposal_id: string; not_before: string }[]): void {
    for (const w of waiting) {
      if (Number.isFinite(Date.parse(w.not_before))) this.ctx.storage.sql.exec("INSERT OR IGNORE INTO do_state (key, value) VALUES (?, ?)", `window:${w.proposal_id}`, w.not_before);
    }
  }

  /** An approved payment waiting in its cancel window, kept until its alarm. */
  private async keepWindow(proposalId: string, until: string): Promise<void> {
    this.ctx.storage.sql.exec("INSERT OR REPLACE INTO do_state (key, value) VALUES (?, ?)", `window:${proposalId}`, until);
    await this.nextAlarm();
  }

  /**
   * The alarm at the earliest of the cancel windows, the resume's rows (open item A), the reconciliation (items D and E)
   * and a PDF to read again; of a closed company, the reconciliation alone.
   */
  private async nextAlarm(o: { closed?: boolean } = {}): Promise<void> {
    const { sql } = this.ctx.storage;
    sql.exec(RESUME_TABLE);
    const rows = o.closed ? [] : sql.exec("SELECT value FROM do_state WHERE key LIKE 'window:%'").toArray() as { value: string }[];
    const resume = o.closed ? [] : sql.exec("SELECT due FROM do_resume").toArray() as { due: number }[];
    const timed = sql.exec("SELECT value FROM do_state WHERE key IN (?, ?, ?, ?)", RECONCILE_KEY, ...[READ_AGAIN_KEY, SETTLE_KEY, COPY_KEY].map((k) => (o.closed ? RECONCILE_KEY : k))).toArray() as { value: string }[];
    const next = Math.min(...rows.map((r) => Date.parse(r.value)).filter((t) => Number.isFinite(t)), ...resume.map((r) => Number(r.due)).filter((t) => Number.isFinite(t)), ...timed.map((r) => Number(r.value)).filter((t) => Number.isFinite(t)));
    if (Number.isFinite(next)) await this.ctx.storage.setAlarm(next);
    // Nothing left to wait for: an alarm set earlier (the watch of an action that answered, a resume's next try) is taken
    // back, so a healthy engine has none. (A storage without alarms, as the object's unit tests give it, has none to take back.)
    else await this.ctx.storage.deleteAlarm?.();
  }

  /** Forgets everything this company's engine holds: its ledger, its documents, its stand-in bank and whose it was. */
  async wipe(): Promise<void> {
    this.wiping = true;
    try {
      await Promise.allSettled([...this.running]);
      // A note asked for behind an answer (28 Dec 2026) still feeds the read model when it comes: waited for, never for long.
      const host = await this.host?.catch(() => null);
      if (host?.notesSettled) await Promise.race([host.notesSettled(), new Promise((ok) => setTimeout(ok, 20_000))]);
      // 30 Nov: the company's latest audit checkpoint as the cloud's D1 keeps it (./checkpoints.ts) goes first, with the
      // ledger it vouches for; a wipe that fails here leaves the object as it was, so the sweep tries it again.
      if (this.pinned) await this.forgetCheckpointAnchor(this.pinned);
      this.host = null;
      this.pinned = null;
      await this.ctx.storage.deleteAll();
    } finally { this.wiping = false; }
  }

  /** Nothing to forget where checkpoints were never switched on (no table). Plain SQL: the engine is not loaded for it. */
  private async forgetCheckpointAnchor(tenantId: string): Promise<void> {
    if (!this.env?.DB) return;
    try {
      await this.env.DB.prepare("DELETE FROM engine_checkpoint_anchors WHERE tenant_id = ?").bind(tenantId).run();
    } catch (e) {
      if (!/no such table/.test(e instanceof Error ? e.message : String(e))) throw e;
    }
  }

  /** The company this object is for: the first one that calls it; anyone else is refused. */
  private pin(tenantId: string): void {
    if (typeof tenantId !== "string" || !tenantId) throw new Error("the engine is one company's: its id is needed");
    if (this.pinned === null) {
      const { sql } = this.ctx.storage;
      sql.exec(STATE_TABLE);
      sql.exec("INSERT OR IGNORE INTO do_state (key, value) VALUES ('tenant', ?)", tenantId);
      this.pinned = String(sql.exec("SELECT value FROM do_state WHERE key = 'tenant'").toArray()[0]!.value);
    }
    if (this.pinned !== tenantId) throw new Error("this engine is another company's");
  }

  /** The engine, loaded and opened on first use; a start that failed is not kept, so the next call tries again. */
  private open(tenantId: string): Promise<EngineHandle> {
    // Also for the alarm, which does not come through call(): a wipe forgets the engine before its storage is gone.
    if (this.wiping) return Promise.reject(new Error(WIPING));
    if (!this.host) {
      const host = import("./hostWorker.js").then((m) => m.openHost(this.ctx, this.env, tenantId)).then(async (h: EngineHandle) => {
        // Open item A: what a crash left unfinished is resumed on the alarm. Arming it never stops the engine from opening.
        try { await this.started(h, tenantId); } catch (e) { logEvent("error", "engine_resume_arm_failed", { error: e }); }
        return h;
      });
      this.host = host;
      host.catch(() => { if (this.host === host) this.host = null; });
    }
    return this.host;
  }
}
