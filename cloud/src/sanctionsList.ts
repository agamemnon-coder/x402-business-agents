// The official sanctions list in Purser Cloud (21 Dec 2026; docs/security/sanctions-screening.md "In Purser Cloud").
// The committed dataset (docs/evidence/sanctions/sanctions-list.json, 1.9 MB, written by npm run sanctions:update) is
// too large for the Worker's bundle (test/cloud-engine-bundle.test.ts), so it is not bundled: it ships beside the Worker
// as a static file (npm run cloud:pdfjs) and Purser Cloud takes it from there itself after a deploy; it is kept here, in
// the cloud's D1, in parts. The platform owner can still upload it (POST /v1/admin/sanctions).
//
//   seed      21 Dec 2026: a deploy without the owner's upload held every signed payment. seedSanctionsList reads the
//             deployment's own file and stores it through the same checks as an upload (the committed record's SHA-256,
//             the schema, the cap). It never replaces a list as new or newer, and a file that fails a check changes
//             nothing: with no list the gates keep holding (fail closed).
//   renewal   24 Dec 2026: once a day the EU's own file is fetched, checked and stored (./sanctionsRenewal.ts,
//             ./sanctionsFetch.ts), so the list no longer goes stale when nobody deploys. A refused one changes nothing.
//   upload    the body is the dataset's exact bytes. Its SHA-256 must equal the dataset hash of the record committed with
//             this deployment (docs/evidence/sanctions/record.json, bundled: a few hundred bytes), so a tampered, older
//             or other list is refused and nothing is written; then the schema (zod, ../../src/compliance/sanctions/
//             schema.ts) and a size cap. The parts are written first and the one row that names the list in force
//             last, in one batch: a half-written upload is never read. A stored list that is newer and checks out stays
//             (24 Dec: the renewed one is newer than the committed one); one with damaged parts is replaced: the repair.
//   read      the engine (./engine/sanctionsLoad.ts) and the pilot's KYB check (./pilotKyb.ts) read the parts back,
//             join them and check their SHA-256 against that row again before anything is parsed: a part changed in
//             D1 is refused (the list counts as missing, and payments are held: fail closed).
//   health    GET /v1/health says whether a list is here, how old it is, and whether it is this deployment's.
//
// The list is global, one per deployment, not one per company: it is the EU's (and, when fetched, the UN's and OFAC's)
// public list, the same for every customer, and it holds no company's data. Nothing here reads or writes a company's
// rows, so no query here carries a tenant id; every screening's result is written in the company's own ledger, by its
// own engine, under its own id. Kept: names, list ids, entry types, countries and OFAC's EVM addresses, as published;
// no other personal data.
import SANCTIONS_RECORD from "../../docs/evidence/sanctions/record.json" with { type: "json" };
import { SanctionsDataset } from "../../src/compliance/sanctions/schema.js";
import { SANCTIONS_MAX_AGE_DEFAULT } from "../../src/compliance/sanctions/rule.js";
import { buildIndex, matchName, type NameIndex } from "../../src/compliance/sanctions/match.js";
import { unreadableName } from "../../src/compliance/sanctions/normalise.js";
import { sha256Hex } from "./crypto.js";
import { logEvent } from "./log.js";
import { renewalHealth, type RenewalHealth } from "./sanctionsRenewal.js";
import type { Sql, SqlValue } from "./store.js";

/** The record committed with this deployment: the one list an upload may be. */
const SANCTIONS_RECORD_DEPLOYED = SANCTIONS_RECORD as { dataset_sha256: string; version: string; built_at: string };

/** The list in force: one row, id 'current'. */
export const SANCTIONS_LIST_TABLE = `CREATE TABLE IF NOT EXISTS sanctions_list (id TEXT PRIMARY KEY CHECK (id = 'current'), sha256 TEXT NOT NULL, version TEXT NOT NULL,
  built_at TEXT NOT NULL, bytes INTEGER NOT NULL, parts INTEGER NOT NULL, entries INTEGER NOT NULL, uploaded_at TEXT NOT NULL, uploaded_by TEXT NOT NULL)`;
/** Its parts, in order: the dataset's text, cut on character boundaries (never inside a surrogate pair). */
export const SANCTIONS_PARTS_TABLE = "CREATE TABLE IF NOT EXISTS sanctions_list_parts (sha256 TEXT NOT NULL, n INTEGER NOT NULL, piece TEXT NOT NULL, PRIMARY KEY (sha256, n))";

/** The largest upload taken: the committed list is 1.9 MB; four times that leaves room for the UN and OFAC lists. */
export const SANCTIONS_UPLOAD_MAX_BYTES = 8_000_000;
/** Characters per part: at most 1.5 MB of UTF-8, under D1's limit on one value (about 2 MB; ./blobsSql.ts keeps 800,000). */
export const SANCTIONS_PART_CHARS = 500_000;

export interface StoredListMeta { sha256: string; version: string; built_at: string; bytes: number; parts: number; entries: number; uploaded_at: string; uploaded_by: string }

/** Why an upload is refused: nothing was written. */
export class SanctionsUploadRefused extends Error {
  constructor(readonly code: "sanctions_list_mismatch" | "sanctions_list_invalid" | "sanctions_list_too_large" | "sanctions_list_older", message: string) { super(message); this.name = "SanctionsUploadRefused"; }
}

async function tables(sql: Sql): Promise<void> {
  await sql.exec(SANCTIONS_LIST_TABLE);
  await sql.exec(SANCTIONS_PARTS_TABLE);
}

const noTable = (e: unknown) => /no such table/i.test(e instanceof Error ? e.message : String(e));

/** The dataset's text in parts of at most SANCTIONS_PART_CHARS characters, never splitting a surrogate pair. */
export function partsOf(text: string): string[] {
  const out: string[] = [];
  for (let i = 0; i < text.length;) {
    let end = Math.min(text.length, i + SANCTIONS_PART_CHARS);
    const last = text.charCodeAt(end - 1);
    if (end < text.length && last >= 0xd800 && last <= 0xdbff) end--;
    out.push(text.slice(i, end));
    i = end;
  }
  return out;
}

/** Which stored list a new one may replace, decided inside the write's own batch. */
export interface Replaces {
  /** Only one of an earlier date (otherwise: any). */
  onlyIfNewer?: boolean;
  /** With `onlyIfNewer`: also the list with this SHA-256, whatever its date (damaged parts, or the same list again). */
  over?: string;
  /** Statements that belong to this write, after it in the same batch. */
  also?: { sql: string; params?: SqlValue[] }[];
}

/**
 * Checks a list and writes it: refused unless its SHA-256 is `expected` (this deployment's committed record) and it
 * passes the schema; then written, parts first and the row naming it last, in one batch. Returns the row written; with
 * `onlyIfNewer` another list may still be the one in force (storedListMeta says).
 */
export async function storeSanctionsList(sql: Sql, text: string, by: string, now: Date, expected: string = SANCTIONS_RECORD_DEPLOYED.dataset_sha256, o: Replaces = {}): Promise<StoredListMeta> {
  const bytes = new TextEncoder().encode(text).byteLength;
  if (bytes > SANCTIONS_UPLOAD_MAX_BYTES) throw new SanctionsUploadRefused("sanctions_list_too_large", `the list is ${bytes} bytes, more than ${SANCTIONS_UPLOAD_MAX_BYTES}; nothing was written`);
  const sha = await sha256Hex(text);
  if (sha !== expected) {
    throw new SanctionsUploadRefused("sanctions_list_mismatch", `this is not the list committed with this deployment (SHA-256 ${sha.slice(0, 16)}… is not ${expected.slice(0, 16)}… of docs/evidence/sanctions/record.json): send docs/evidence/sanctions/sanctions-list.json exactly as committed, from the commit that is deployed; nothing was written`);
  }
  let parsed: unknown;
  try { parsed = JSON.parse(text); } catch { throw new SanctionsUploadRefused("sanctions_list_invalid", "the list is not JSON; nothing was written"); }
  const r = SanctionsDataset.safeParse(parsed);
  if (!r.success) throw new SanctionsUploadRefused("sanctions_list_invalid", `the list does not pass the schema (${r.error.issues.slice(0, 2).map((i) => `${i.path.join(".") || "list"}: ${i.message}`).join("; ")}); nothing was written`);
  const meta: StoredListMeta = { sha256: sha, version: r.data.version, built_at: r.data.built_at, bytes, parts: 0, entries: r.data.entries.length, uploaded_at: now.toISOString(), uploaded_by: by.slice(0, 120) };
  await writeSanctionsList(sql, text, meta, o);
  return { ...meta, parts: partsOf(text).length };
}

/**
 * The platform owner's upload (POST /v1/admin/sanctions): the committed list, checked as above, and never over a newer
 * list that checks out: that would let a payee listed since then be paid again. A stored list whose parts are damaged is
 * replaced. Refused ones change nothing. Returns the row in force.
 */
export async function uploadSanctionsList(sql: Sql, text: string, by: string, now: Date, expected: string = SANCTIONS_RECORD_DEPLOYED.dataset_sha256): Promise<StoredListMeta> {
  const was = await storedListMeta(sql);
  let damaged = false;
  try { await readStoredSanctionsList(sql, was); } catch (e) {
    if (!(e instanceof StoredListDamaged)) throw e;
    damaged = true;
  }
  // `over` names the damaged list itself: a sound one stored meanwhile is not replaced by an older one either.
  const written = await storeSanctionsList(sql, text, by, now, expected, { onlyIfNewer: true, over: damaged ? was!.sha256 : expected });
  const inForce = await storedListMeta(sql);
  if (inForce?.sha256 !== written.sha256) throw new SanctionsUploadRefused("sanctions_list_older", `the list in use is newer (updated ${inForce?.built_at ?? "just now"}, this one ${written.built_at}) and is whole, so it stays; nothing changed`);
  return inForce;
}

/** The deployment's own copy of the committed list, among the Worker's static files (cloud/scripts/pdfjs.ts writes it). */
export const SANCTIONS_ASSET_PATH = "/assets/sanctions-list.json";
/** Reads one of the deployment's static files; null when it has none there. */
export type AssetReader = (path: string) => Promise<Response | null>;

/**
 * Puts the deployment's own list in force when none is stored, or only an older one. Returns the row naming the list in
 * force afterwards (null: still none). A missing file changes nothing; one that fails a check throws and changes nothing.
 */
export async function seedSanctionsList(sql: Sql, asset: AssetReader | undefined, now: Date, deployed: { dataset_sha256: string; built_at: string } = SANCTIONS_RECORD_DEPLOYED): Promise<StoredListMeta | null> {
  const meta = await storedListMeta(sql);
  if (!asset || (meta && (meta.sha256 === deployed.dataset_sha256 || Date.parse(meta.built_at) >= Date.parse(deployed.built_at)))) return meta;
  const res = await asset(SANCTIONS_ASSET_PATH);
  if (!res?.ok) {
    logEvent("warn", "sanctions_list_file_missing", { path: SANCTIONS_ASSET_PATH, status: res?.status ?? null, stored: meta?.version ?? null });
    return meta;
  }
  await storeSanctionsList(sql, await res.text(), "platform:deploy", now, deployed.dataset_sha256, { onlyIfNewer: true });
  // Read again: another version of the Worker may have stored a newer list meanwhile, and that one stays in force.
  return storedListMeta(sql);
}

/**
 * Writes a checked list: its parts, the row naming it, and the parts of any list not in force gone, in one batch.
 * `onlyIfNewer`: inside that batch the row changes only when the stored list is older (or is the one `over` names), so two
 * versions of the Worker running at once can never put the older list back.
 */
export async function writeSanctionsList(sql: Sql, text: string, meta: StoredListMeta, { onlyIfNewer = false, over = "", also = [] }: Replaces = {}): Promise<void> {
  await tables(sql);
  const parts = partsOf(text);
  await sql.batch([
    { sql: "DELETE FROM sanctions_list_parts WHERE sha256 = ?", params: [meta.sha256] },
    ...parts.map((piece, n) => ({ sql: "INSERT INTO sanctions_list_parts (sha256, n, piece) VALUES (?, ?, ?)", params: [meta.sha256, n, piece] })),
    {
      sql: `INSERT INTO sanctions_list (id, sha256, version, built_at, bytes, parts, entries, uploaded_at, uploaded_by) VALUES ('current', ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET sha256 = excluded.sha256, version = excluded.version, built_at = excluded.built_at, bytes = excluded.bytes, parts = excluded.parts,
          entries = excluded.entries, uploaded_at = excluded.uploaded_at, uploaded_by = excluded.uploaded_by${onlyIfNewer ? "\n        WHERE julianday(excluded.built_at) > julianday(sanctions_list.built_at) OR sanctions_list.sha256 = ?" : ""}`,
      params: [meta.sha256, meta.version, meta.built_at, meta.bytes, parts.length, meta.entries, meta.uploaded_at, meta.uploaded_by, ...(onlyIfNewer ? [over] : [])],
    },
    { sql: "DELETE FROM sanctions_list_parts WHERE sha256 <> (SELECT sha256 FROM sanctions_list WHERE id = 'current')", params: [] },
    ...also,
  ]);
}

/** The row naming the list in force, or null: none uploaded (or no table yet). A database that does not answer throws. */
export async function storedListMeta(sql: Sql): Promise<StoredListMeta | null> {
  try {
    return await sql.first<StoredListMeta>("SELECT sha256, version, built_at, bytes, parts, entries, uploaded_at, uploaded_by FROM sanctions_list WHERE id = 'current'");
  } catch (e) {
    if (noTable(e)) return null;
    throw e;
  }
}

/** The stored list does not check out: a part changed or lost in D1. A database that does not answer is not this. */
export class StoredListDamaged extends Error {
  constructor(message: string) { super(`${message}: upload it again (POST /v1/admin/sanctions)`); this.name = "StoredListDamaged"; }
}

/**
 * The list in force, read back and checked: its parts joined, their SHA-256 the row's, the schema passed. Null when
 * none was uploaded. Throws StoredListDamaged when it does not check out, and D1's own error when D1 does not answer.
 */
export async function readStoredSanctionsList(sql: Sql, meta?: StoredListMeta | null): Promise<{ meta: StoredListMeta; dataset: SanctionsDataset } | null> {
  const m = meta === undefined ? await storedListMeta(sql) : meta;
  if (!m) return null;
  const rows = await sql.all<{ n: number; piece: string }>("SELECT n, piece FROM sanctions_list_parts WHERE sha256 = ? ORDER BY n", [m.sha256]);
  if (rows.length !== m.parts || rows.some((r, i) => r.n !== i)) throw new StoredListDamaged(`the stored sanctions list has ${rows.length} of its ${m.parts} parts`);
  const text = rows.map((r) => r.piece).join("");
  const sha = await sha256Hex(text);
  if (sha !== m.sha256) throw new StoredListDamaged(`the stored sanctions list does not match its SHA-256 (${sha.slice(0, 16)}… is not ${m.sha256.slice(0, 16)}…)`);
  return { meta: m, dataset: SanctionsDataset.parse(JSON.parse(text)) };
}

export interface CloudListHealth {
  ok: boolean;
  /** "unknown": the database did not say just now; nothing about the list follows from that. */
  status: "fresh" | "stale" | "missing" | "unknown";
  version: string | null;
  updated_at: string | null;
  age_days: number | null;
  /** Whether the list here is the one committed with this deployment (a newer one loads by itself after a deploy). */
  deployed: boolean;
  words: string;
  /** How the list's own daily renewal stands (./sanctionsRenewal.ts); the owner's alarm reads it. */
  renewal: RenewalHealth;
}

/** GET /v1/health's sanctions field: the list here, by the default age (sanctions.max_age_days; a company's CFO may set fewer). */
export async function sanctionsHealth(sql: Sql, now: Date): Promise<CloudListHealth> {
  let m: StoredListMeta | null, read = true;
  try { m = await storedListMeta(sql); } catch { m = null; read = false; }
  const maxAge = Number(SANCTIONS_MAX_AGE_DEFAULT);
  const renewal = await renewalHealth(sql, now);
  if (!read) return { renewal, ok: false, status: "unknown", version: null, updated_at: null, age_days: null, deployed: false, words: "the database did not say which sanctions list is here; ask again" };
  if (!m) return { renewal, ok: false, status: "missing", version: null, updated_at: null, age_days: null, deployed: false, words: "no sanctions list in Purser Cloud: payments above the limit to pay alone are held until the deployment's own list is loaded (by itself, on the engine's next start and every day) or the platform owner uploads it (POST /v1/admin/sanctions)" };
  const age = Math.max(0, (now.getTime() - Date.parse(m.built_at)) / 86_400_000);
  const stale = !(age <= maxAge);
  const deployed = m.sha256 === SANCTIONS_RECORD_DEPLOYED.dataset_sha256;
  return {
    renewal, ok: !stale, status: stale ? "stale" : "fresh", version: m.version, updated_at: m.built_at, age_days: Math.floor(age * 10) / 10, deployed,
    words: stale ? `the sanctions list was last updated ${m.built_at.slice(0, 10)}, more than ${maxAge} days ago, and did not renew itself: npm run sanctions:update and deploy; payments above the limit to pay alone are held`
      : `the sanctions list was updated ${m.built_at.slice(0, 10)} (${m.version})${deployed ? "" : m.uploaded_by.startsWith("platform:webgate.") ? "; renewed by itself from the EU's own file" : "; this deployment carries another one: it loads by itself when it is newer, or upload it (POST /v1/admin/sanctions)"}`,
  };
}

/** A screening against the list stored here: the pilot's KYB check screens the names again itself (./pilotKyb.ts). */
export interface CloudScreen {
  sha256: string;
  version: string;
  built_at: string;
  screen(name: string, threshold: number): { result: "clear" | "potential" | "exact"; hits: { kind: "exact" | "potential"; score: number; listed_name: string; list: string; id: string }[]; unreadable: string | null };
}

/** The index of the stored list, built once per isolate and list (about 0.4 s of CPU for the EU list). */
let screenCache: { sha256: string; version: string; built_at: string; index: NameIndex; entries: SanctionsDataset["entries"] } | null = null;

/** The stored list, ready to screen a name; null when none was uploaded. Throws when it does not check out. */
export async function cloudScreen(sql: Sql): Promise<CloudScreen | null> {
  const meta = await storedListMeta(sql);
  if (!meta) return null;
  if (screenCache?.sha256 !== meta.sha256) {
    const stored = await readStoredSanctionsList(sql, meta);
    if (!stored) return null;
    // The old index goes first: a Worker has no room for two (cloud/src/sanctionsFetch.ts).
    screenCache = null;
    const names: [number, string][] = [];
    stored.dataset.entries.forEach((e, i) => { for (const n of e.names) names.push([i, n]); });
    screenCache = { sha256: meta.sha256, version: meta.version, built_at: stored.dataset.built_at, index: buildIndex(names), entries: stored.dataset.entries };
  }
  const c = screenCache;
  return {
    sha256: c.sha256, version: c.version, built_at: c.built_at,
    screen: (name, threshold) => {
      const hits = matchName(c.index, name, threshold).map((m) => {
        const e = c.entries[m.name.entry]!;
        return { kind: m.kind, score: Math.round(m.score * 1000) / 1000, listed_name: m.name.name, list: e.list, id: e.id };
      });
      const unreadable = unreadableName(name); // never clear: it was not compared
      return { result: hits.some((h) => h.kind === "exact") ? "exact" : hits.length || unreadable ? "potential" : "clear", hits, unreadable };
    },
  };
}
