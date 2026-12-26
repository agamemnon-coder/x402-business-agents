// Each company's engine makes its own sealed copy at night (P15-022; docs/ops/backup-and-restore.md, "Each engine's own
// nightly copy"). It runs from the object's alarm (./object.ts), after everything a payment needs. The ledger is read in one
// step, so no payment is half in it, sealed to the owner's key and signed (../../../src/ops/copyFormat.ts: the owner's
// commands open it as they open their own copies), and put in the owner's bucket with a key that can only add.
//
//   - Off until PURSER_NIGHTLY_COPY is set, whole: where to, and to whose key. Half a setting is an error, never half a copy.
//   - Of this company alone: the object holds no other's rows, and the copy says whose it is.
//   - This Worker cannot open one: it has the public half of the owner's key only.
//   - The index goes last, so a copy cut off on the way is no copy. Nothing there is ever written over.
//   - A night on which nothing changed makes no new one, once a week at least. A filed document goes in files of its own,
//     again after a month: so the bucket's own rule may delete everything older than two months, and what a company that
//     left had goes with it.
import { createHash } from "node:crypto";
import { z } from "zod";
import { provideXWing } from "../../../src/crypto/pqenc/kems.js";
import { parsePublicKeyFile } from "../../../src/crypto/pqenc/keys.js";
import { signerFromSeedLazy } from "../../../src/crypto/pqChannelRequest.js";
import type { DoStorage } from "../../../src/db/doSql.js";
import { LEDGER_SEALED } from "../../../src/db/ledgerSeal.js";
import { docSource, engineSource, filesOf, PIECES_TABLE, sealBackup, type Facts, type SealedBackup } from "../../../src/ops/copyFormat.js";
import { loadXwing, xwingDecap, xwingEncap, xwingKeygen } from "../../../src/crypto/xwingLean.js";
import { egressProblem } from "../egress.js";
import { s3Path, sigV4 } from "../evidenceSink.js";

const Setting = z.strictObject({
  /** The Worker, as the owner's commands name it. */
  worker: z.enum(["purser-cloud", "purser-try"]),
  /** The owner's public key file (npm run export-sealed -- keygen). */
  to: z.string().min(1).max(20_000),
  /** The seed the copies are signed with; its public half is pinned by who opens them. */
  signing_seed: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  endpoint: z.string().max(300), bucket: z.string().regex(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/), prefix: z.string().regex(/^([A-Za-z0-9._-]+\/)*$/).max(100).default(""), region: z.string().regex(/^[a-z0-9-]{2,30}$/),
  access_key_id: z.string().min(1).max(200), secret_access_key: z.string().min(1).max(500),
  /** Days in which nobody can delete a copy (the bucket has object lock on). */
  lock_days: z.number().int().min(1).max(55).optional(),
});
export type CopySetting = z.infer<typeof Setting>;
export function copySetting(raw: string): CopySetting {
  // zod's own words may repeat a value: only the fields' names are said.
  let given: unknown = null;
  try { given = JSON.parse(raw); } catch { /* said below: its shape */ }
  const r = Setting.safeParse(given);
  if (!r.success) throw new Error(`PURSER_NIGHTLY_COPY is not whole: ${[...new Set(r.error.issues.map((i) => i.path.join(".") || "it is not JSON of this shape"))].join(", ")}`);
  const s = r.data;
  const no = egressProblem(s.endpoint);
  if (no) throw new Error(`the copy's place is refused: ${no}`);
  return s;
}

const DAY = 86_400_000;
/** The most of a ledger one copy takes: the object has 128 MB of memory, and the text stands in it twice. */
export const LEDGER_MAX = 16 * 1024 * 1024;
export const SAME_FOR_MS = 6.5 * DAY, DOC_AGAIN_MS = 30 * DAY, PIECES_A_RUN = 12;
/** Where the filed documents stand, in pieces of 1 MB: plain ones from before, and encrypted ones (./docChunks.ts, ./fileKey.ts). */
const DOCS = ["do_doc_chunks", "do_sealed_docs"] as const;
/** This copy's own notes: what was sent and when. Never in a copy. */
const NOTES = "do_copies";
const q = (name: string) => `"${name.replace(/"/g, '""')}"`;
const hex = (b: ArrayBuffer) => Buffer.from(b).toString("hex");
function literal(v: unknown, type: string): string {
  if (v === null || v === undefined) return "NULL";
  if (v instanceof ArrayBuffer) return `X'${hex(v)}'`;
  if (typeof v === "number") {
    // An integer past 2^53 reaches JavaScript rounded: refused, never written down wrong.
    if (type === "integer" && !Number.isSafeInteger(v)) throw new Error("a number in the ledger is too large to copy exactly");
    return type === "real" && Number.isInteger(v) ? v.toFixed(1) : String(v);
  }
  if (typeof v !== "string") throw new Error("a value of a kind a ledger does not hold");
  if (v.includes("\u0000")) return `CAST(X'${Buffer.from(v, "utf8").toString("hex")}' AS TEXT)`;
  return `'${v.replace(/'/g, "''")}'`;
}

type Sql = Pick<DoStorage, "sql">["sql"];
const present = (sql: Sql, table: string) => sql.exec("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?", table).toArray().length > 0;
/** The INSERTs of a table's rows. */
function* inserts(sql: Sql, table: string, where = "", ...args: unknown[]): Generator<string> {
  const columns = (sql.exec("SELECT name FROM pragma_table_info(?)", table).toArray() as { name: string }[]).map((c) => q(c.name));
  // The first column says each value's kind: a whole number kept as a real would come back as an integer otherwise.
  for (const [kinds, ...r] of sql.exec(`SELECT ${columns.map((c) => `typeof(${c})`).join("||','||")}, ${columns.join(", ")} FROM ${q(table)} ${where}`, ...args).raw()) {
    const k = String(kinds).split(",");
    yield `INSERT INTO ${q(table)} VALUES(${r.map((v, i) => literal(v, k[i]!)).join(",")});`;
  }
}

export interface Piece { table: string; sha256: string; n: number }
const named = (p: Piece) => `${p.table === DOCS[1] ? "s" : "p"}-${p.sha256.slice(0, 32)}-${p.n}`;
/** The ledger as SQL text, in one step and so of one moment, with what a check counts again. The documents' pieces are left out and named. */
export function ledgerText({ sql }: Pick<DoStorage, "sql">, max = LEDGER_MAX): { sql: string; facts: Facts; pieces: Piece[] } {
  const L = ["PRAGMA defer_foreign_keys=TRUE;"], tables: Record<string, number> = {};
  let size = 0;
  const add = (s: string) => { size += s.length + 1; if (size > max) throw new Error(`the ledger is larger than one copy takes (${Math.floor(max / 1024 / 1024)} MB)`); L.push(s); };
  const apart: readonly string[] = [...DOCS, NOTES];
  const objects = (sql.exec("SELECT type, name, tbl_name, sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY rowid").toArray() as { type: string; name: string; tbl_name: string; sql: string }[])
    .filter((o) => !/^(sqlite_|_cf_)/.test(o.name) && !apart.includes(o.tbl_name));
  for (const o of objects.filter((x) => x.type === "table")) {
    add(`${o.sql};`);
    let n = 0;
    for (const row of inserts(sql, o.name)) { add(row); n++; }
    tables[o.name] = n;
  }
  if (present(sql, "sqlite_sequence") || sql.exec("SELECT 1 FROM sqlite_master WHERE sql LIKE '%AUTOINCREMENT%'").toArray().length) {
    add("DELETE FROM sqlite_sequence;");
    for (const r of sql.exec("SELECT name, seq FROM sqlite_sequence").toArray() as { name: string; seq: number }[]) add(`INSERT INTO "sqlite_sequence" ("name","seq") VALUES(${literal(r.name, "text")},${r.seq});`);
  }
  for (const o of objects.filter((x) => x.type !== "table")) add(`${o.sql};`);
  const pieces = DOCS.filter((t) => present(sql, t)).flatMap((table) => (sql.exec(`SELECT sha256, n FROM ${table} ORDER BY sha256, n`).toArray() as { sha256: string; n: number }[]).map((r) => ({ table, ...r })));
  // Which documents this ledger goes with: a copy put back says itself when one of them is not there.
  add(`CREATE TABLE ${PIECES_TABLE} (name TEXT PRIMARY KEY);`);
  for (const p of pieces) add(`INSERT INTO ${PIECES_TABLE} VALUES('${named(p)}');`);
  tables[PIECES_TABLE] = pieces.length;
  const head = tables.audit_log ? sql.exec("SELECT row_hash FROM audit_log ORDER BY seq DESC LIMIT 1").toArray()[0]?.row_hash : "";
  return {
    sql: `${L.join("\n")}\n`,
    pieces,
    facts: { tables, chains: { audit_log: { rows: tables.audit_log ?? 0, head: String(head) }, erasables: tables.audit_blobs !== undefined && tables.audit_blob_keys !== undefined ? textsBeside(sql) : { intact: 0, erased: 0, sealed: 0 } } },
  };
}

/** The sealed texts beside the chain, as a check without the engine's keys counts them (src/ops/offsiteBackup.ts ledgerFacts): one whose own key is kept encrypted is "sealed". */
function textsBeside(sql: Sql): { intact: number; erased: number; sealed: number } {
  const key = new Map((sql.exec("SELECT b.sha256 AS ref, k.key AS key FROM audit_blobs b JOIN audit_blob_keys k ON k.key_id = b.key_id").toArray() as { ref: string; key: string }[]).map((r) => [r.ref, r.key]));
  const out = { intact: 0, erased: 0, sealed: 0 };
  const walk = (v: unknown): void => {
    if (Array.isArray(v)) return v.forEach(walk);
    if (!v || typeof v !== "object") return;
    const ref = (v as { erasable?: unknown }).erasable;
    if (typeof ref === "string" && /^[0-9a-f]{64}$/.test(ref)) { const k = key.get(ref); out[k === undefined ? "erased" : k.startsWith(LEDGER_SEALED) ? "sealed" : "intact"]++; return; }
    Object.values(v).forEach(walk);
  };
  for (const r of sql.exec("SELECT payload_json FROM audit_log WHERE payload_json LIKE '%\"erasable\":%' ORDER BY seq").toArray() as { payload_json: string }[]) walk(JSON.parse(r.payload_json));
  return out;
}

export type Send = (url: string, init: RequestInit) => Promise<Response>;
const SEND_MS = 20_000;

async function put(send: Send, s: CopySetting, name: string, body: Uint8Array, now: Date): Promise<void> {
  const url = new URL(s.endpoint), path = s3Path(`/${s.bucket}/${s.prefix}${name}`), sum = createHash("sha256").update(body).digest(), sha = sum.toString("hex");
  const amzDate = now.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const signed: Record<string, string> = { host: url.host, "content-type": "application/octet-stream", "if-none-match": "*", "x-amz-checksum-sha256": sum.toString("base64"), "x-amz-content-sha256": sha, "x-amz-date": amzDate, "x-amz-sdk-checksum-algorithm": "SHA256",
    ...(s.lock_days ? { "x-amz-object-lock-mode": "COMPLIANCE", "x-amz-object-lock-retain-until-date": new Date(now.getTime() + s.lock_days * DAY).toISOString() } : {}) };
  const authorization = await sigV4({ method: "PUT", path, headers: signed, payloadSha256: sha, accessKeyId: s.access_key_id, secretAccessKey: s.secret_access_key, region: s.region, amzDate });
  const headers = { ...signed };
  delete headers.host;
  let status: number;
  try { status = (await send(`${url.origin}${path}`, { method: "PUT", redirect: "manual", headers: { ...headers, authorization }, body: body as unknown as BodyInit, signal: AbortSignal.timeout(SEND_MS) })).status; } catch { throw new Error("the copy's place did not answer"); }
  // 200 or 201 says it is kept; a 412 says a file of that name is there, which a copy of this second never finds.
  if (status !== 200 && status !== 201) throw new Error(`the copy's place answered ${status}`);
}

async function sendCopy(send: Send, s: CopySetting, b: SealedBackup, now: Date): Promise<void> {
  const f = filesOf(b.name);
  await put(send, s, f.data, b.data, now);
  await put(send, s, f.manifest, b.manifest, now);
  await put(send, s, f.index, new TextEncoder().encode(JSON.stringify(b.index)), now);
}

export interface Copied { made: boolean; pieces: number; /** Pieces of documents still to send: asked for again soon. */ left: number }

/** This company's copy, when anything changed since the last one; then its documents, a few pieces a run. Throws when it could not be made. */
export async function copyEngine(storage: DoStorage, tenantId: string, raw: string, send: Send, now: Date): Promise<Copied> {
  const s = copySetting(raw), recipient = parsePublicKeyFile(s.to), source = engineSource(s.worker, tenantId), sql = storage.sql;
  if (!(await loadXwing())) throw new Error("the sealing code does not load here");
  provideXWing({ keygen: xwingKeygen as never, encapsulate: ((pk: Uint8Array, r: Uint8Array) => { const { enc, sharedSecret } = xwingEncap(pk, r); return { cipherText: enc, sharedSecret }; }) as never, decapsulate: xwingDecap as never });
  const signer = await signerFromSeedLazy(new Uint8Array(Buffer.from(s.signing_seed, "base64url")));
  sql.exec(`CREATE TABLE IF NOT EXISTS ${NOTES} (what TEXT PRIMARY KEY, sha256 TEXT NOT NULL, at INTEGER NOT NULL) WITHOUT ROWID`);
  const note = (what: string, sha: string) => { sql.exec(`INSERT INTO ${NOTES} (what, sha256, at) VALUES (?, ?, ?) ON CONFLICT(what) DO UPDATE SET sha256 = excluded.sha256, at = excluded.at`, what, sha, now.getTime()); };
  const text = ledgerText(storage), plaintext = new TextEncoder().encode(text.sql);
  // The alarm's own times change every night and say nothing: without them, the same ledger is the same copy.
  const same = createHash("sha256").update(text.sql.replace(/^INSERT INTO "do_(state|resume)".*\n/gm, "")).digest("hex");
  const last = sql.exec(`SELECT sha256, at FROM ${NOTES} WHERE what = 'ledger'`).toArray()[0] as { sha256: string; at: number } | undefined;
  const made = !last || last.sha256 !== same || now.getTime() - last.at >= SAME_FOR_MS;
  const seal = (kind: "engine" | "engine-doc", from: string, bytes: Uint8Array, facts: Facts) => sealBackup({ kind, source: from, plaintext: bytes, contentType: "application/sql", facts }, recipient, signer, now, { secondFamily: "off" }).backup;
  if (made) {
    await sendCopy(send, s, seal("engine", source, plaintext, text.facts), now);
    note("ledger", same);
  }
  const old = now.getTime() - DOC_AGAIN_MS, sent = new Set((sql.exec(`SELECT what FROM ${NOTES} WHERE at > ?`, old).toArray() as { what: string }[]).map((r) => r.what));
  const due = text.pieces.filter((p) => !sent.has(named(p)));
  for (const p of due.slice(0, PIECES_A_RUN)) {
    const rows = [...inserts(sql, p.table, "WHERE sha256 = ? AND n = ?", p.sha256, p.n)];
    // Deleted, or encrypted since, while the ones before it were sent: nothing of it to copy.
    if (!rows.length) continue;
    const made = String(sql.exec("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?", p.table).toArray()[0]!.sql);
    const bytes = new TextEncoder().encode(`${made};\n${rows.join("\n")}\n`);
    await sendCopy(send, s, seal("engine-doc", docSource(source, named(p)), bytes, { tables: { [p.table]: rows.length }, chains: {} }), now);
    note(named(p), createHash("sha256").update(bytes).digest("hex"));
  }
  return { made, pieces: Math.min(due.length, PIECES_A_RUN), left: Math.max(0, due.length - PIECES_A_RUN) };
}
