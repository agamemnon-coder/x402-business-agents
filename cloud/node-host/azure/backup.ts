// The nightly backup of this server (30 Dec 2026; infra/azure/services/backup.md): every night at 02:37 UTC, by the server's own
// clock, a copy of the whole data folder of one moment goes to a container beside it (./backupSet.ts), where the server cannot change it
// for two weeks. Once a week a job of its own fetches the newest one and tries it out (./backupDrill.ts).
//
//   when      the day is kept in the cloud's database before a try begins, so a server that was down at 02:37 makes it when it is
//             back, and one that was cut off begins again. Three tries a day, an hour apart. The first ever is made at once
//   waits     the copy of the databases is one turn of this process, taken only when no company's engine is at work. All after that
//             goes on beside everything else. A stop breaks it off: what is there has no manifest then, and is no backup
//   says      after each try and once an hour one line, backup_state: the last backup and the last drill, with their seconds. And an
//             error for as long as one of them is late or did not pass, which the monitor's alarm hears (monitor/look.kql)
//
// It gives nothing back: no code of Purser's writes a backup over live data. What a person does after a loss is in backup.md.
import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import { logEvent } from "../../src/log.js";
import type { R2Like, Sql } from "../../src/store.js";
import type { NodeHost } from "../host.js";
import type { TokenSource } from "../managedIdentity.js";
import { newestDrill } from "./backupRecord.js";
import { makeSet, MOST, SET, SetTooLarge, type Most } from "./backupSet.js";
import type { BackupSettings } from "./backupSettings.js";
import { backupStore } from "./backupStore.js";
import type { Fetch } from "./fraudLabRecord.js";
import { SnapshotTooLarge } from "../snapshot.js";

const DAY = 86_400_000, HOUR = 3_600_000, AT_0237 = (2 * 60 + 37) * 60_000;
/** Tries a day, and how long after one that failed. */
const STARTS = 3, AFTER_FAILURE_MS = HOUR;
/** A look each second, for ten minutes, for a moment without an engine at work. */
const LOOKS = 600, LOOK_MS = 1_000;
/** A day, the three tries of a night, and an hour to spare; a week and a day. */
/** The part of the most that a set may be at which it is said: past the most there is no backup at all, of nobody. */
export const NEARLY = 0.7;
export const BACKUP_LATE_MS = DAY + 4 * HOUR, DRILL_LATE_MS = 8 * DAY;

const TABLE = "CREATE TABLE IF NOT EXISTS azure_backup_state (id INTEGER PRIMARY KEY CHECK (id = 1), state_json TEXT NOT NULL)";
const Kept = z.object({
  /** Since when this part has been on here: nothing is late before that. */
  since: z.string().datetime(),
  day: z.string(), starts: z.number().int(), done: z.boolean(),
  last: z.object({ set: z.string().regex(SET), at: z.string().datetime(), files: z.number(), bytes: z.number(), databases: z.number().default(0), seconds: z.number() }).nullable(),
  /** The newest drill as this server last read it, and when that was: for the page about the sandbox (./about.ts). Not there: not read yet. */
  drill: z.object({ looked_at: z.string().datetime(), at: z.string().datetime().nullable(), passed: z.boolean().nullable() }).optional(),
});
type Kept = z.infer<typeof Kept>;
/** What is kept of it, or null when nothing is yet. Throws when it is not what this program writes. */
export async function keptBackup(sql: Sql): Promise<Kept | null> {
  const row = await sql.first<{ state_json: string }>("SELECT state_json FROM azure_backup_state WHERE id = 1");
  if (!row) return null;
  let read: ReturnType<typeof Kept.safeParse> | null = null;
  try { read = Kept.safeParse(JSON.parse(row.state_json)); } catch { /* said below, not in JSON's words: those repeat a part of it */ }
  if (!read?.success) throw new Error("what is kept of the last backup is not what this program writes");
  return read.data;
}

/** The last 02:37 UTC that is not after `now`, as its date. */
const dueDay = (now: number): string => new Date(Math.floor((now - AT_0237) / DAY) * DAY).toISOString().slice(0, 10);

export interface BackupOptions {
  settings: BackupSettings;
  /** For https://storage.azure.com/, made before the environment is emptied (../managedIdentity.ts). */
  token: TokenSource;
  /** The cloud's own database. */
  sql: Sql;
  host: Pick<NodeHost, "snapshot" | "confirm">;
  docs: Pick<R2Like, "get" | "list">;
  commit?: string | undefined;
  fetch?: Fetch;
  now?: () => number;
  /** How often the clock is looked at. */
  everyMs?: number;
  lookMs?: number;
  looks?: number;
  againMs?: number;
  most?: Most;
}
export interface Backup {
  /** One look at the clock, and whatever is due. Never throws. */
  tick(): Promise<void>;
  /** Begins nothing more, breaks off what is under way, and is over when that is. */
  stop(): Promise<void>;
}

export async function startBackup(o: BackupOptions): Promise<Backup> {
  const now = o.now ?? Date.now, stopping = new AbortController(), more = { token: o.token, signal: stopping.signal, ...(o.fetch ? { fetch: o.fetch } : {}), ...(o.againMs === undefined ? {} : { againMs: o.againMs }) };
  const sets = backupStore({ url: o.settings.sets, ...more }), drills = backupStore({ url: o.settings.drills, ...more });
  await o.sql.run(TABLE);
  let notBefore = 0, sayAt = 0;

  const keep = async (k: Kept): Promise<Kept> => { await o.sql.run("INSERT INTO azure_backup_state (id, state_json) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET state_json = excluded.state_json", [JSON.stringify(k)]); return k; };

  const once = async (had: Kept): Promise<Kept> => {
    const mine = await keep({ ...had, starts: had.starts + 1 });
    try {
      const last = await makeSet({
        host: o.host, docs: o.docs, store: sets, commit: o.commit || null, now: () => new Date(now()), looks: o.looks ?? LOOKS, ...(o.most ? { most: o.most } : {}),
        pause: async () => { await sleep(o.lookMs ?? LOOK_MS, undefined, { signal: stopping.signal }); },
      });
      logEvent("info", "backup_made", { ...last });
      return await keep({ ...mine, done: true, last });
    } catch (e) {
      // Not made because the server stops: the next one begins it again, and it counts as no try.
      if (stopping.signal.aborted) return await keep(had);
      const large = e instanceof SetTooLarge || e instanceof SnapshotTooLarge;
      logEvent("error", "backup_not_made", { try: mine.starts, again: !large && mine.starts < STARTS, error: e });
      notBefore = now() + AFTER_FAILURE_MS;
      return large ? await keep({ ...mine, starts: STARTS }) : mine;
    }
  };

  /** Where it stands, and what of it is not as it should be. */
  const say = async (k: Kept): Promise<void> => {
    let drill: Awaited<ReturnType<typeof newestDrill>> = null, unread: unknown = null;
    try { drill = await newestDrill(drills); } catch (e) { unread = e ?? new Error("unknown"); }
    if (stopping.signal.aborted) return;
    if (!unread) await keep({ ...k, drill: { looked_at: new Date(now()).toISOString(), at: drill?.at ?? null, passed: drill?.passed ?? null } });
    const old = (at: string | undefined, late: number): boolean => now() - Date.parse(at ?? k.since) > late;
    logEvent("info", "backup_state", {
      last_backup: k.last?.at ?? null, set: k.last?.set ?? null, files: k.last?.files ?? null, bytes: k.last?.bytes ?? null, seconds: k.last?.seconds ?? null,
      last_drill: unread ? "not known" : (drill?.at ?? null), drill_set: drill?.set ?? null, drill_seconds: drill?.seconds ?? null, drill_passed: drill?.passed ?? null, drill_why: drill?.why ?? null,
    });
    if (old(k.last?.at, BACKUP_LATE_MS)) logEvent("error", "backup_late", { last: k.last?.at ?? null });
    const most = o.most ?? MOST, full = k.last ? Math.max(k.last.files / most.files, k.last.bytes / most.bytes, k.last.databases / most.databases) : 0;
    if (full > NEARLY) logEvent("error", "backup_nearly_full", { percent: Math.floor(full * 100), files: k.last!.files, bytes: k.last!.bytes, databases: k.last!.databases });
    if (unread) logEvent("error", "backup_drill_unread", { error: unread });
    else if (old(drill?.at, DRILL_LATE_MS)) logEvent("error", "backup_drill_late", { last: drill?.at ?? null });
    if (drill && !drill.passed) logEvent("error", "backup_drill_failed", { at: drill.at, set: drill.set, why: drill.why, file: drill.file });
  };

  const look = async (): Promise<void> => {
    const t = now(), day = dueDay(t);
    // None ever: this night's, now.
    let k = await keptBackup(o.sql) ?? await keep({ since: new Date(t).toISOString(), day, starts: 0, done: false, last: null });
    if (k.day < day) k = { ...k, day, starts: 0, done: false };
    // A clock that was set back waits for the day it had already.
    const due = k.day === day && !k.done && k.starts < STARTS && (k.starts === 0 || t >= notBefore);
    if (due) k = await once(k);
    if (stopping.signal.aborted || (!due && now() < sayAt)) return;
    sayAt = now() + HOUR;
    await say(k);
  };
  let under: Promise<void> | null = null;
  const tick = (): Promise<void> => (under ??= look().catch((e: unknown) => { if (!stopping.signal.aborted) logEvent("error", "backup_clock_failed", { error: e }); }).finally(() => { under = null; }));
  const timer = setInterval(() => { void tick(); }, o.everyMs ?? 60_000);
  void tick();
  return { tick, stop: async () => { clearInterval(timer); stopping.abort(); await under; } };
}
