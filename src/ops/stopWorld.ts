// npm run stop -- <world>: stops exactly that world's run (2 November: a stop reached only a setsid wrapper, and the
// runner of another world kept running). Only the process group named in the world's own runner lock is signalled,
// and only when every process in it carries the lock's run token; then the stop waits, checks with the OS (ps) that
// nothing of that group is left, and removes the lock. It never signals a single pid, a name, or anything else.
// A ledger file with a second name (a hard link) is not opened, so its lock is neither read nor removed: the run is then
// found in the process table, by the file its processes were started with, and stopped under the same checks (22 Dec 2026).

import { existsSync, realpathSync, statSync } from "node:fs";
import Database from "better-sqlite3";
import { fileId, oneNameOnly } from "../db/fileId.js";
import { redactSecrets } from "../lib/redact.js";
import type { Proc, ProcessTable } from "./processes.js";
import { lockOf, sameLedger, worldOf, type RunnerLock } from "./runnerLock.js";

export interface StopDeps {
  table: ProcessTable;
  host: string;
  /** The stop command's own process group: never signalled. */
  ownPgid: number;
  sleep(ms: number): Promise<void>;
  now(): number;
  log(line: string): void;
  /** How long the run may take to stop by itself after SIGTERM (the runner finishes a running execution first). */
  graceMs?: number;
  /** After SIGKILL, how long to wait for the OS to clear the group. */
  killWaitMs?: number;
  /** Clear a lock held on another host (that host is gone: a new container), once nothing here uses the ledger. */
  forgetOtherHost?: boolean;
}

export interface StopResult { ok: boolean; message: string; signalled: { pgid: number; signal: NodeJS.Signals }[] }

const live = (p: Proc) => !p.state.startsWith("Z");
const show = (ps: Proc[]) => ps.map((p) => `${p.pid} (${redactSecrets(p.cmd).slice(0, 80)})`).join("; ");

/** Whether a process was started for this ledger file, under any of its names. */
const uses = (p: Proc, file: string): boolean => { try { return p.db !== null && fileId(p.db) === file; } catch { return false; } };

/**
 * The processes started for this ledger outside its run (a runner from before the lock existed, a standalone agent, a
 * manual script): reported, never signalled. The stop command itself and the processes that started it (an exported
 * KIT11_DB in the operator's shell) are not counted.
 */
function unlocked(table: ProcessTable, real: string, ownPgid: number): Proc[] {
  const all = table.list();
  const mine = new Set<number>();
  for (let p = all.find((x) => x.pid === process.pid); p && !mine.has(p.pid); p = all.find((x) => x.pid === p!.ppid)) mine.add(p.pid);
  const file = fileId(real);
  return all.filter((p) => live(p) && !mine.has(p.pid) && p.pgid !== ownPgid && uses(p, file));
}

/** How often a process the group seems not to own is looked at again before the stop refuses (every 200 ms). */
const FOREIGN_RECHECKS = 10;

/** What became of a run's process group: ended, never there, not signalled (or not to the end) and why, or still there. */
type Ended = { state: "stopped" | "gone" } | { state: "refused" | "left"; why: string };

/** Ends one run's process group: only when every process in it carries the run's token, and checked with ps after. */
async function stopGroup(run: Pick<RunnerLock, "pgid" | "token">, world: string, deps: StopDeps, signalled: StopResult["signalled"]): Promise<Ended> {
  // Every process in the group must be this run's: one that is not would be hit by a group signal.
  const group = () => deps.table.list().filter((p) => p.pgid === run.pgid && live(p));
  // This run's processes only (a group id the OS gave out again after the run ended is not this run).
  const ours = () => group().filter((p) => p.token === run.token);
  const signal = (sig: NodeJS.Signals) => {
    try {
      deps.table.signalGroup(run.pgid, sig);
      signalled.push({ pgid: run.pgid, signal: sig });
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ESRCH") throw e; // the group ended by itself just now
    }
  };
  // A child just forked or exiting can have an unreadable /proc/<pid>/environ for a moment: look again a few times
  // (2 s at most) before calling it foreign. One that stays is still refused, and nothing is signalled.
  const check = async (): Promise<Proc[] | string> => {
    for (let i = 0; ; i++) {
      const g = group();
      const foreign = g.filter((p) => p.token !== run.token || !p.envReadable);
      if (!foreign.length) return g;
      if (i >= FOREIGN_RECHECKS) return `process group ${run.pgid} also holds process(es) that are not world ${world}'s run: ${show(foreign)}. Nothing signalled.`;
      await deps.sleep(200);
    }
  };
  const first = await check();
  if (typeof first === "string") return { state: "refused", why: first };
  if (first.length === 0) return { state: "gone" };

  deps.log(`stopping world ${world}: SIGTERM to process group ${run.pgid} (${first.length} process(es): ${show(first)})`);
  signal("SIGTERM");
  // Gone means gone by both readings: nothing of this run in /proc AND nothing of the group in ps. A process that is
  // exiting has already lost its memory, so its environment reads empty (no run token: not "ours" any more), but it is
  // not a zombie yet and ps still lists it; under CPU load that lasts tens of milliseconds and more (runner-stop-real,
  // shard 4 of main, 4 Dec: the stop looked once, saw none of ours, asked ps at once and refused). Waiting changes
  // nothing that is signalled: only this group, and the lock is still kept if anything stays.
  const gone = async (ms: number) => {
    const until = deps.now() + ms;
    for (;;) {
      if (ours().length === 0 && deps.table.psGroup(run.pgid).length === 0) return true;
      if (deps.now() >= until) return false;
      await deps.sleep(500);
    }
  };
  if (!(await gone(deps.graceMs ?? 90_000))) {
    const still = await check();
    if (typeof still === "string") return { state: "refused", why: `${still} (after SIGTERM)` };
    if (still.length) {
      deps.log(`world ${world} did not stop within ${Math.round((deps.graceMs ?? 90_000) / 1000)} s; SIGKILL to process group ${run.pgid} (${show(still)}). A money action cut off here is resumed by the runner's next start.`);
      signal("SIGKILL");
      await gone(deps.killWaitMs ?? 10_000);
    }
  }
  // The OS's own answer, independent of the table read above.
  const left = deps.table.psGroup(run.pgid);
  if (left.length || ours().length) return { state: "left", why: `world ${world}: process group ${run.pgid} still has ${[...new Set([...left, ...ours().map((p) => p.pid)])].join(", ")} after the stop` };
  return { state: "stopped" };
}

export async function stopWorld(dbPath: string, deps: StopDeps): Promise<StopResult> {
  const signalled: StopResult["signalled"] = [];
  const done = (ok: boolean, message: string): StopResult => ({ ok, message, signalled });
  if (!existsSync(dbPath)) return done(false, `no ledger at ${dbPath}; nothing stopped`);
  const real = realpathSync(dbPath);
  const world = worldOf(real);
  try { oneNameOnly(real); } catch { return stopTwoNames(real, world, deps); }
  const db = new Database(real, { fileMustExist: true });
  try {
    db.pragma("busy_timeout = 5000");
    const lock = lockOf(db);
    if (!lock || !sameLedger(lock, real)) {
      const others = unlocked(deps.table, real, deps.ownPgid);
      if (others.length) return done(false, `world ${world} has no runner lock, but ${others.length} process(es) use its ledger (started before the lock existed?): ${show(others)}. Not stopped: check them with ps -o pid,pgid,args and stop their own group by hand.`);
      return done(true, `world ${world}: no runner holds its lock; nothing to stop`);
    }
    if (lock.host !== deps.host) {
      if (!deps.forgetOtherHost) return done(false, `world ${world}'s runner lock is held on host ${lock.host}; stop it there. If that host is gone (a new container), add --forget-other-host. Nothing signalled.`);
      const here = unlocked(deps.table, real, deps.ownPgid);
      if (here.length) return done(false, `world ${world}'s lock is from host ${lock.host}, but ${here.length} process(es) here use its ledger: ${show(here)}. Lock kept, nothing signalled.`);
      removeLock(db, lock);
      return done(true, `world ${world}: the lock from host ${lock.host} was cleared (nothing here uses the ledger); nothing signalled`);
    }
    if (!Number.isSafeInteger(lock.pgid) || lock.pgid <= 1 || lock.pgid === deps.ownPgid) return done(false, `world ${world}'s lock names process group ${lock.pgid}, which is not a world's own group; nothing signalled`);

    const end = await stopGroup(lock, world, deps, signalled);
    if (end.state === "refused") return done(false, end.why);
    if (end.state === "gone") {
      removeLock(db, lock);
      return done(true, `world ${world} was not running (${lock.role} pid ${lock.pid} is gone); its stale lock was cleared`);
    }
    if (end.state === "left") return done(false, `${end.why}; the lock is kept`);
    removeLock(db, lock);
    const others = await stillUsing(real, deps);
    if (others.length) return done(false, `world ${world}'s run stopped (process group ${lock.pgid} gone, checked with ps; lock removed), but ${others.length} other process(es) still use its ledger: ${show(others)}. Not signalled: stop them by hand after checking with ps.`);
    return done(true, `world ${world} stopped: process group ${lock.pgid} is gone (checked with ps); lock removed`);
  } finally {
    db.close();
  }
}

/**
 * Who still uses this ledger once its run ended: not part of the run (a standalone agent, a manual script), so named, never signalled.
 * The starter left behind (npm, sh, tsx and the waiting starter) exits right after its group: a few seconds for it.
 */
async function stillUsing(real: string, deps: StopDeps): Promise<Proc[]> {
  let others = unlocked(deps.table, real, deps.ownPgid);
  for (let i = 0; i < 10 && others.length; i++) { await deps.sleep(500); others = unlocked(deps.table, real, deps.ownPgid); }
  return others;
}

/**
 * Stops the run of a ledger file with a second name, without opening it: opened by either name it would get a write-ahead
 * file the other does not see. Its run is the one run token, in the one process group, among the processes started for
 * this file; anything else (none, two runs, two groups) signals nothing, and is never called "nothing to stop".
 */
async function stopTwoNames(real: string, world: string, deps: StopDeps): Promise<StopResult> {
  const signalled: StopResult["signalled"] = [];
  const names = `The ledger file ${real} has ${statSync(real).nlink} names (hard links), so it was not opened: nothing was written to it and the runner lock was left as it is. Remove the second name before anything starts on it again (find <folder> -samefile <this file> lists them)`;
  const done = (ok: boolean, message: string): StopResult => ({ ok, message: `${message}. ${names}`, signalled });
  const users = unlocked(deps.table, real, deps.ownPgid);
  const run = users.filter((p) => p.token);
  const [first] = run;
  if (!first) return done(false, `world ${world}: no run of this ledger was found among the processes here${users.length ? `, but ${users.length} process(es) use it: ${show(users)}` : ""}, and its lock cannot be read: whether one runs elsewhere is not known. Nothing signalled`);
  if (run.some((p) => p.token !== first.token || p.pgid !== first.pgid)) return done(false, `world ${world}: more than one run or process group uses this ledger: ${show(run)}. Nothing signalled: check them with ps -o pid,pgid,args and stop their own groups by hand`);
  if (!Number.isSafeInteger(first.pgid) || first.pgid <= 1) return done(false, `world ${world}'s run is in process group ${first.pgid}, which is not a world's own group; nothing signalled`);
  const end = await stopGroup({ pgid: first.pgid, token: first.token! }, world, deps, signalled);
  if (end.state === "refused" || end.state === "left") return done(false, end.why.replace(/\.$/, ""));
  const others = await stillUsing(real, deps);
  if (others.length) return done(false, `world ${world}'s run stopped (process group ${first.pgid} gone, checked with ps), but ${others.length} other process(es) still use its ledger: ${show(others)}. Not signalled: stop them by hand after checking with ps`);
  return done(true, `world ${world} stopped: process group ${first.pgid} is gone (checked with ps)`);
}

/** Removes exactly this lock and its run's role rows (a new run's rows, taken meanwhile, are left alone). */
function removeLock(db: Database.Database, lock: RunnerLock): void {
  db.prepare("DELETE FROM locks WHERE lock_key = 'runner' AND holder = ?").run(JSON.stringify(lock));
  db.prepare("DELETE FROM locks WHERE lock_key LIKE 'runner.%' AND json_extract(holder, '$.token') = ?").run(lock.token);
}
