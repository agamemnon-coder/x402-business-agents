// Which kinds of approval key the FIDO Alliance reports unsafe, for every company of Purser Cloud (26 Dec 2026). A runner
// reads the FIDO Alliance's list (its Metadata Service, "MDS") itself every day (src/passkey/mdsFeed.ts); here the daily
// job reads it once for all, checks it (./keyModelsFetch.ts, loaded only then), and keeps only the short list of stopped
// models: one row in D1. Each company's engine takes it from there (./engine/keyModelsLoad.ts) and refuses as a runner's
// does (src/passkey/modelStatus.ts).
//
//   once a day    the row is claimed before the fetch, as in ./sanctionsRenewal.ts: the hourly cron of purser-try, or two
//                 versions of the Worker at once, make one attempt in READ_EVERY_MS.
//   it failed     the last good list stays in force, whatever its age: a model on it stays stopped, every other key keeps
//                 working (never a lock-out). GET /v1/health says since when and why, and the log has the details.
//   an older one  never replaces a newer: the write itself asks for a number at least as high.
//
// The row holds no company's data (one public list for all), so no query here carries a tenant id.
import { z } from "zod";
import type { TwoWords } from "../../src/compliance/sanctions/renewalWords.js";
import { logEvent } from "./log.js";
import type { KeyModelsOptions } from "./keyModelsFetch.js";
import type { Outbound } from "./monitor.js";
import { oncePerDb } from "./oncePerDb.js";
import type { Sql } from "./store.js";

/** Also cloud/migrations/0138_key_models.sql and 0001_init.sql (test/cloud-key-models.test.ts holds them equal). */
export const KEY_MODELS_SCHEMA = "CREATE TABLE IF NOT EXISTS key_models (id TEXT PRIMARY KEY CHECK (id = 'current'), tried_at TEXT NOT NULL, state TEXT NOT NULL CHECK (state IN ('running', 'read', 'failed')), code TEXT, failing_since TEXT, read_at TEXT, list_no INTEGER, next_update TEXT, models TEXT)";
const table = oncePerDb([KEY_MODELS_SCHEMA]);

/** One attempt a day: a little under 24 hours, so a cron that starts a minute early is not skipped. */
export const READ_EVERY_MS = 20 * 3_600_000;
const RUNNING_MAX_MS = 15 * 60_000;
const TRIED_MAX_MS = 48 * 3_600_000;
/** An attempt dated further ahead than this was written by a wrong clock: it holds no later one back. */
const AHEAD_MAX_MS = 3_600_000;

/** Why the list was not read. One of these, word for word; the details are in the Worker's log. */
export const KEY_MODELS_WHY = {
  source_down: { en: "The FIDO Alliance's site did not give the file.", nl: "De site van de FIDO Alliance gaf het bestand niet." },
  wrong_host: { en: "The FIDO Alliance's site, or its file, pointed to an address Purser does not ask.", nl: "De site van de FIDO Alliance, of het bestand, verwees naar een adres dat Purser niet vraagt." },
  size: { en: "The file has a size that cannot be right.", nl: "Het bestand heeft een grootte die niet kan kloppen." },
  not_verified: { en: "The file's signature could not be trusted. Nothing in it was used.", nl: "De handtekening onder het bestand was niet te vertrouwen. Er is niets uit gebruikt." },
  broken: { en: "The file was signed well but could not be read.", nl: "Het bestand was goed getekend maar niet te lezen." },
  stale: { en: "The FIDO Alliance's file is past its own end date.", nl: "Het bestand van de FIDO Alliance is over zijn eigen einddatum." },
  older: { en: "The file is older than the list in use.", nl: "Het bestand is ouder dan de lijst in gebruik." },
  not_stored: { en: "The new list could not be stored.", nl: "De nieuwe lijst kon niet worden opgeslagen." },
  unfinished: { en: "The reading started and did not finish.", nl: "Het lezen begon en kwam niet af." },
  not_tried: { en: "The daily reading did not run.", nl: "Het dagelijkse lezen heeft niet gelopen." },
  unread: { en: "How the last reading went could not be read.", nl: "Hoe het laatste lezen ging, was niet op te vragen." },
} as const satisfies Record<string, TwoWords>;
export type KeyModelsCode = keyof typeof KEY_MODELS_WHY;
const isCode = (x: unknown): x is KeyModelsCode => typeof x === "string" && Object.hasOwn(KEY_MODELS_WHY, x);

/** Why the list was not read: nothing about the list in force changed. */
export class KeyModelsRefused extends Error {
  constructor(readonly code: KeyModelsCode, message: string) { super(`${message}; the list in force stays`); this.name = "KeyModelsRefused"; }
}

const Models = z.array(z.object({
  aaguid: z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/), status: z.string().min(1).max(60), description: z.string().max(400).nullable(),
}).strict()).max(5_000);
export interface KeyModelList { no: number; nextUpdate: string; read_at: string; models: z.infer<typeof Models> }
interface Row { tried_at: string; state: "running" | "read" | "failed"; code: string | null; failing_since: string | null; read_at: string | null; list_no: number | null; next_update: string | null; models: string | null }
const row = async (sql: Sql): Promise<Row | null> => { await table(sql); return sql.first<Row>("SELECT tried_at, state, code, failing_since, read_at, list_no, next_update, models FROM key_models WHERE id = 'current'"); };

/** The last list that was read well, or null when none ever was. Throws when D1 does not answer, or its row is not one. */
export async function keyModelList(sql: Sql): Promise<KeyModelList | null> {
  const r = await row(sql);
  if (!r || r.list_no === null || r.models === null) return null;
  return { no: r.list_no, nextUpdate: r.next_update ?? "", read_at: r.read_at ?? r.tried_at, models: Models.parse(JSON.parse(r.models)) };
}

/**
 * The daily attempt. Null: one was made less than READ_EVERY_MS ago. Otherwise the list in force after it, or the code of
 * why not (never thrown for a source that is down or refused: the row and the log say it).
 */
export async function readKeyModels(sql: Sql, fetchFn: Outbound, now: Date, o: KeyModelsOptions = {}): Promise<{ read: KeyModelList } | { failed: KeyModelsCode } | null> {
  await table(sql);
  const at = now.toISOString();
  const claim = await sql.run(`INSERT INTO key_models (id, tried_at, state) VALUES ('current', ?, 'running')
    ON CONFLICT(id) DO UPDATE SET tried_at = excluded.tried_at, state = 'running',
      code = CASE WHEN key_models.state = 'running' THEN COALESCE(key_models.code, 'unfinished') ELSE key_models.code END,
      failing_since = CASE WHEN key_models.state = 'running' THEN COALESCE(key_models.failing_since, key_models.tried_at) ELSE key_models.failing_since END
    WHERE key_models.tried_at <= ? OR key_models.tried_at > ?`, [at, new Date(now.getTime() - READ_EVERY_MS).toISOString(), new Date(now.getTime() + AHEAD_MAX_MS).toISOString()]);
  if (claim.changes !== 1) return null;
  try {
    const { fetchKeyModels } = await import("./keyModelsFetch.js");
    const got = await fetchKeyModels(fetchFn, now, o), models = Models.parse(got.models);
    const kept = await sql.run(`UPDATE key_models SET state = 'read', code = NULL, failing_since = NULL, read_at = ?, list_no = ?, next_update = ?, models = ?
      WHERE id = 'current' AND (list_no IS NULL OR list_no <= ?)`, [at, got.no, got.nextUpdate, JSON.stringify(models), got.no]);
    if (kept.changes !== 1) throw new KeyModelsRefused("older", `the file is no ${got.no}, below the list in force`);
    logEvent("info", "key_models_read", { list_no: got.no, next_update: got.nextUpdate, entries: got.entries, stopped: models.length, bytes: got.bytes });
    return { read: { no: got.no, nextUpdate: got.nextUpdate, read_at: at, models } };
  } catch (e) {
    const code: KeyModelsCode = e instanceof KeyModelsRefused ? e.code : "not_stored";
    logEvent("error", "key_models_not_read", { code, error: (e instanceof Error ? e.message : String(e)).slice(0, 300) });
    await sql.run("UPDATE key_models SET state = 'failed', code = ?, failing_since = COALESCE(failing_since, ?) WHERE id = 'current' AND tried_at = ?", [code, at, at]);
    return { failed: code };
  }
}

export interface KeyModelsHealth { ok: boolean; code: KeyModelsCode | null; tried_at: string | null; failing_since: string | null; read_at: string | null; list_no: number | null; words: TwoWords }

/** How the daily reading stands, for GET /v1/health: this code's own words, never the source's answer. */
export async function keyModelsHealth(sql: Sql, now: Date): Promise<KeyModelsHealth> {
  let r: Row | null;
  try { r = await row(sql); } catch { return { ok: false, code: "unread", tried_at: null, failing_since: null, read_at: null, list_no: null, words: KEY_MODELS_WHY.unread }; }
  const since = r ? now.getTime() - Date.parse(r.tried_at) : Infinity;
  const code: KeyModelsCode | null = !r || since > TRIED_MAX_MS || since < -AHEAD_MAX_MS ? "not_tried"
    : r.state === "running" && since > RUNNING_MAX_MS ? "unfinished"
      : r.failing_since || r.state === "failed" ? (isCode(r.code) ? r.code : "unfinished") : null;
  const last = r?.read_at ?? null;
  return {
    ok: code === null, code, tried_at: r?.tried_at ?? null, failing_since: r?.failing_since ?? null, read_at: last, list_no: r?.list_no ?? null,
    words: code === null ? { en: "The list of unsafe kinds of key is read every day.", nl: "De lijst met onveilige soorten sleutels wordt elke dag gelezen." } : {
      en: `${KEY_MODELS_WHY[code].en} ${last ? `The list of ${last.slice(0, 10)} stays in force` : "No list was read yet"}, and every key that is not on a list keeps working.`,
      nl: `${KEY_MODELS_WHY[code].nl} ${last ? `De lijst van ${last.slice(0, 10)} blijft gelden` : "Er is nog geen lijst gelezen"}, en elke sleutel die niet op een lijst staat blijft werken.`,
    },
  };
}
