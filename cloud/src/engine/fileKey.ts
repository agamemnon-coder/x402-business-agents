// The documents a company's engine keeps in its own Durable Object, and the text read from them, encrypted at rest under
// a key of that company (22 Dec 2026; docs/security/key-management.md; the read model's and the archive's files:
// ../sealedFiles.ts). The engine's ledger works synchronously and WebCrypto does not, so the key is fetched before an
// action, and the bytes are sealed with node:crypto (the engine's bundle has it: src/audit/seal.ts).
//
// The key: 32 random bytes per company, stored only wrapped in the cloud's database (engine_file_keys), as a file's key is:
// under the company's 'documents' data key, or its own KMS key. It is never in the object, which therefore holds nothing
// that opens its own files; the object keeps only a fingerprint, so a missing or exchanged row is refused, never replaced
// by a new key without a word.
//   - It is asked again after a minute, so a company that takes its KMS key back stops its engine within that. While the
//     cloud's database does not answer, one of its own KMS key is used for five minutes at most (FILE_KEY_MAX_AGE_MS), then
//     forgotten. Under a hold-your-own-key setting (hyok) it is asked for every action and forgotten after the last one under way.
//   - Without a usable key nothing is filed and no encrypted document opens (DocUnopenable): the action fails and says
//     why. What needs no document (the emergency stop, a rejection, the reports) goes on.
//   - While the database names a sealing key this cloud does not have (../tenantDek.ts foreignSealingKeys), no key is made
//     for a company that has none and no older document is encrypted; those are read as they are.
//   - A key under a sealing key the operator declared lost (PURSER_SEALING_KEYS_LOST) is replaced by a new one, the old
//     wrapped one kept in the object and its data key in the database (keepLostDek): what it encrypted does not open, and the
//     same file sent again is filed under the new. If the lost secret is found after all, the old key opens again by itself
//     and what it encrypted is read with it; a document or transcription so read is encrypted again under the current key.
//   - Without a sealing key at all (OAUTH_TOKEN_KEY): production files nothing; the public demo stores plain, as before.
//
// A document: pieces of 1 MiB, each AES-256-GCM with a random nonce under a key derived from the company's and the
// document's SHA-256 (HKDF), bound to the company, the document, the piece's number and the number of pieces and bytes.
// get() always hashes what it opened and compares it with the name it was filed under.
//
// Documents and transcriptions from before are read as they are and encrypted in small batches as the engine is used, each
// read back before the plain one is deleted, in one transaction; when none is left, a plain one is refused.

import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes } from "node:crypto";
import type { DocStore } from "../../../src/ap/docStore.js";
import { cutAad, DocUnopenable, isCut, LEDGER_SEALED, transcriptionAad, type LedgerSeal } from "../../../src/db/ledgerSeal.js";
import type { DoStorage } from "../../../src/db/doSql.js";
import { fromB64, toB64u } from "../crypto.js";
import { logEvent } from "../log.js";
import { SealError } from "../sealed.js";
import { fieldKeyring, reportUnopenable } from "../sealedFields.js";
import { accountKeyOf } from "../accountKey.js";
import { canSealFor, engineFileKeyAad, fileSealTables, unwrapFileKey, wrapFileKey } from "../sealedFiles.js";
import type { Sql } from "../store.js";
import { DekLost, foreignSealingKeys, keepLostDek } from "../tenantDek.js";
import { CustomerKeyUnavailable, customerKeyOf } from "../tenantKeys.js";
import { docChunks, DOC_CHUNK_BYTES } from "./docChunks.js";

/** How long an engine works with the key it fetched before it asks again (./hyok: not at all). */
export const FILE_KEY_RECHECK_MS = 60_000;
/** And how long at most with one under the company's own KMS key while the cloud's database does not answer. */
export const FILE_KEY_MAX_AGE_MS = 5 * 60_000;
/** Documents, and transcriptions, encrypted at most each time the key is fetched. */
const RESEAL_DOCS = 3, RESEAL_TEXTS = 50;
const IV = 12, TAG = 16;
const DOCS_TABLE = "CREATE TABLE IF NOT EXISTS do_sealed_docs (sha256 TEXT NOT NULL, n INTEGER NOT NULL, pieces INTEGER NOT NULL, bytes INTEGER NOT NULL, iv BLOB NOT NULL, data BLOB NOT NULL, PRIMARY KEY (sha256, n)) WITHOUT ROWID";
const BAD_TABLE = "CREATE TABLE IF NOT EXISTS do_unopenable (sha256 TEXT PRIMARY KEY, at TEXT NOT NULL) WITHOUT ROWID";
/** do_state: the key's fingerprint, and of the one that replaces a lost one; the lost ones, wrapped, numbered from 1; when no plain document, and no plain transcription, was left; the counts last written to the cloud's database. */
const FINGERPRINT = "file_key", NEXT_FINGERPRINT = "file_key_next", LOST_KEY = "file_key_lost_", NO_PLAIN = "docs_plain_refused_at", NO_PLAIN_TEXT = "texts_plain_refused_at", COUNTS = "file_counts";
const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

export interface EngineFileKeyOptions {
  storage: DoStorage;
  sql: Sql;
  tenantId: string;
  /** The object's own table do_state. */
  state: { get(key: string): string | null; set(key: string, value: string): void };
  production?: boolean;
  /** PURSER_PLAIN_FILES_REFUSED. */
  plainRefused?: boolean;
  now?: () => Date;
}

export interface EngineFiles {
  docs: DocStore;
  seal: LedgerSeal;
  /** Before an action: the key fetched or asked again, and a small batch of older documents encrypted. Never throws: what needs the key then refuses. */
  enter(): Promise<void>;
  /** After it: a document that did not open is told to the company, and a hold-your-own-key key is forgotten. */
  leave(): Promise<void>;
}

/** older: keys replaced after a loss that open again: they only open what they encrypted. wrong: this company's key is missing from the cloud's database, or is not the one its documents were encrypted under. */
type Key = { is: "on"; raw: Buffer; older: Buffer[] } | { is: "off" } | { is: "unavailable"; why: string; wrong?: boolean };
class WrongKey extends SealError {}

export function engineFiles(o: EngineFileKeyOptions): EngineFiles {
  const { storage, sql, tenantId, state } = o;
  const now = o.now ?? (() => new Date());
  const db = storage.sql;
  db.exec(DOCS_TABLE);
  db.exec(BAD_TABLE);
  const plain = docChunks(storage);
  let key: Key = { is: "unavailable", why: "the key of this company's documents was not fetched yet" };
  let asked = 0, under = 0, hyok = false, own = false;
  let asking: Promise<void> | null = null;
  /** What the counts are of has changed since they were written (also true once after each start). */
  let changed = true;
  const told: { sha: string; kind: "sealed.unopenable" | "sealed.downgrade_refused" }[] = [];

  /** The company's account keys of the file keys at hand (src/db/accountMark.ts), made when first asked for and forgotten with them. */
  let accountKeys: { kid: string; key: Buffer }[] | null = null;
  const forget = (next: Key) => { for (const k of accountKeys ?? []) k.key.fill(0); accountKeys = null; if (key.is === "on") for (const k of [key.raw, ...key.older]) k.fill(0); if (key.is !== next.is || (next.is === "unavailable" && next.wrong)) changed = true; key = next; };
  const need = (what: string): Buffer => {
    if (key.is === "on") return key.raw;
    throw new DocUnopenable(key.is === "off" ? `${what} is kept encrypted, and this deployment has no key for it (OAUTH_TOKEN_KEY)` : `${what}: ${key.why}`);
  };

  /**
   * What `open` gives with the company's key or, where that does not open it, with one replaced after a loss. Then `renew`
   * encrypts it again under the current key, in one transaction (it reads back what it wrote and throws where that is not the
   * same, so the old one stays): what was opened does not need the old key again.
   */
  const withKeys = <T>(what: string, open: (raw: Buffer) => T, renew: (v: T) => void): T => {
    const raw = need(what);
    try { return open(raw); } catch (e) {
      for (const k of key.is === "on" ? key.older : []) {
        let v: T;
        try { v = open(k); } catch { continue; /* not this one */ }
        try { storage.transactionSync(() => renew(v)); } catch (x) { logEvent("error", "engine_file_not_renewed", { tenant: tenantId, error: x instanceof Error ? x.message.slice(0, 200) : "unknown" }); }
        return v;
      }
      throw e;
    }
  };

  // --- The key ----------------------------------------------------------------------------------------------------------

  const printOf = (raw: Uint8Array) => sha256(Buffer.concat([Buffer.from("purser-engine-file-key|"), raw])).slice(0, 32);

  /** The operator declared the sealing key lost under which this one was wrapped: a new key in its place, only where that still stands. */
  async function replaceLost(was: string, aad: string): Promise<string> {
    const raw = randomBytes(32), next = toB64u(raw);
    const wrapped = await wrapFileKey(sql, tenantId, next, aad);
    const at = now().toISOString();
    // First its data key kept in the database, for good, then the wrapped key here, and only then the new one in its place.
    await keepLostDek(sql, tenantId, was, now());
    let n = 1;
    while (![null, was].includes(state.get(`${LOST_KEY}${n}`))) n++;
    state.set(`${LOST_KEY}${n}`, was);
    state.set(NEXT_FINGERPRINT, printOf(raw));
    raw.fill(0);
    if ((await sql.run("UPDATE engine_file_keys SET wrapped = ?, created_at = ? WHERE tenant_id = ? AND id = 'main' AND wrapped = ?", [wrapped, at, tenantId, was])).changes !== 1) throw new SealError("the key of this company's documents was changed meanwhile; try again");
    logEvent("error", "engine_file_key_replaced_after_loss", { tenant: tenantId });
    return next;
  }

  /** The keys replaced after a loss that open now: the lost sealing key was found. */
  async function olderKeys(aad: string): Promise<Buffer[]> {
    const out: Buffer[] = [];
    for (let n = 1, was = state.get(`${LOST_KEY}1`); was; was = state.get(`${LOST_KEY}${++n}`)) {
      try { out.push(Buffer.from(fromB64(await unwrapFileKey(sql, tenantId, was, aad)))); } catch (e) { if (!(e instanceof SealError)) throw e; }
    }
    return out;
  }

  async function fetchKey(): Promise<Key> {
    await fileSealTables(sql);
    const aad = engineFileKeyAad(tenantId);
    const read = async () => (await sql.first<{ wrapped: string }>("SELECT wrapped FROM engine_file_keys WHERE tenant_id = ? AND id = 'main'", [tenantId]))?.wrapped ?? null;
    let wrapped = await read();
    const seen = state.get(FINGERPRINT);
    if (!wrapped) {
      if (seen) throw new WrongKey("the key of this company's documents is missing from the cloud's database; its documents do not open until it is restored");
      if (!(await canSealFor(tenantId))) {
        const sealedElsewhere = await sql.first("SELECT 1 AS x FROM sealed_files WHERE tenant_id = ? LIMIT 1", [tenantId]);
        if (o.production || o.plainRefused || sealedElsewhere) return { is: "unavailable", why: "this cloud keeps companies' documents encrypted, and it has no usable sealing key: set the Worker secret OAUTH_TOKEN_KEY (32 random bytes, base64)" };
        return { is: "off" };
      }
      await sql.run("INSERT INTO engine_file_keys (tenant_id, id, wrapped, created_at) VALUES (?, 'main', ?, ?) ON CONFLICT(tenant_id, id) DO NOTHING", [tenantId, await wrapFileKey(sql, tenantId, toB64u(randomBytes(32)), aad), now().toISOString()]);
      wrapped = (await read())!;
    }
    let text: string;
    try { text = await unwrapFileKey(sql, tenantId, wrapped, aad); } catch (e) {
      if (!(e instanceof DekLost)) throw e;
      text = await replaceLost(wrapped, aad);
    }
    const raw = Buffer.from(fromB64(text));
    if (raw.length !== 32) throw new WrongKey("the key of this company's documents is not 32 bytes");
    const print = printOf(raw);
    if (seen && seen !== print && state.get(NEXT_FINGERPRINT) === print) state.set(FINGERPRINT, print);
    else if (seen && seen !== print) { raw.fill(0); throw new WrongKey("the key of this company's documents is not the one they were encrypted under; they do not open until it is restored"); }
    if (!seen) state.set(FINGERPRINT, print);
    return { is: "on", raw, older: await olderKeys(aad) };
  }

  async function ask(): Promise<void> {
    try {
      const mode = (await customerKeyOf(tenantId)).mode;
      hyok = mode === "hyok"; own = mode !== "platform";
      forget(await fetchKey());
      asked = Date.now();
    } catch (e) {
      const why = e instanceof Error ? e.message.slice(0, 300) : "unknown";
      if (!(e instanceof SealError)) {
        // The cloud's database did not answer: a key fetched before goes on, one under the company's own KMS key only so
        // long (it may have been taken back meanwhile); with none, the next action asks again.
        logEvent("error", "engine_file_key_not_read", { tenant: tenantId, error: why });
        if (own && Date.now() - asked >= FILE_KEY_MAX_AGE_MS) forget({ is: "unavailable", why: "the key of this company's documents could not be asked again for five minutes; try again" });
        if (key.is !== "on") key = { is: "unavailable", why: "the key of this company's documents could not be read; try again" };
        return;
      }
      forget({ is: "unavailable", why, wrong: e instanceof WrongKey });
      logEvent("error", "engine_file_key_unavailable", { tenant: tenantId, error: why });
      // Its own KMS key refusing Purser is recorded where that is asked (../tenantKeys.ts).
      if (!(e instanceof CustomerKeyUnavailable)) {
        await reportUnopenable(sql, { table: "files", column: "engine", tenantId, rowId: "key", keyId: null, kind: "sealed.key_missing", what: "the key of the documents this company's engine keeps is not available: until the platform puts it back no document is filed, none that is encrypted is shown and no new payment is made from one; this says nothing about the documents themselves" }, now());
      }
    }
  }

  // --- Documents ----------------------------------------------------------------------------------------------------------

  const docKey = (raw: Buffer, sha: string) => Buffer.from(hkdfSync("sha256", raw, Buffer.alloc(0), `purser-engine-doc|${tenantId}|${sha}`, 32));
  const docAad = (sha: string, n: number, pieces: number, bytes: number) => Buffer.from(`purser.doc/v1|${tenantId}|${sha}|${n}|${pieces}|${bytes}`);
  const has = (table: "do_sealed_docs" | "do_doc_chunks", sha: string) => db.exec(`SELECT 1 AS x FROM ${table} WHERE sha256 = ? LIMIT 1`, sha).toArray().length > 0;

  function write(sha: string, bytes: Uint8Array): void {
    const k = docKey(need("a document"), sha);
    const pieces = Math.max(1, Math.ceil(bytes.byteLength / DOC_CHUNK_BYTES));
    for (let n = 0; n < pieces; n++) {
      const iv = randomBytes(IV);
      const c = createCipheriv("aes-256-gcm", k, iv);
      c.setAAD(docAad(sha, n, pieces, bytes.byteLength));
      const data = Buffer.concat([c.update(bytes.subarray(n * DOC_CHUNK_BYTES, (n + 1) * DOC_CHUNK_BYTES)), c.final(), c.getAuthTag()]);
      db.exec("INSERT INTO do_sealed_docs (sha256, n, pieces, bytes, iv, data) VALUES (?, ?, ?, ?, ?, ?)", sha, n, pieces, bytes.byteLength, new Uint8Array(iv).buffer, new Uint8Array(data).buffer);
    }
    k.fill(0);
  }

  const read = (sha: string): Buffer => withKeys("this document", (raw) => readWith(raw, sha), (b) => {
    db.exec("DELETE FROM do_sealed_docs WHERE sha256 = ?", sha);
    write(sha, b);
    readWith(need("this document"), sha); // hashed and compared there
  });
  function readWith(raw: Buffer, sha: string): Buffer {
    const k = docKey(raw, sha);
    const bad = () => new DocUnopenable("this document is kept encrypted and does not open (changed, incomplete, or another company's): it is not used");
    const head = db.exec("SELECT pieces, bytes FROM do_sealed_docs WHERE sha256 = ? AND n = 0", sha).toArray()[0] as { pieces: number; bytes: number } | undefined;
    if (!head) throw bad();
    const parts: Buffer[] = [];
    for (let n = 0; n < head.pieces; n++) {
      const r = db.exec("SELECT iv, data FROM do_sealed_docs WHERE sha256 = ? AND n = ?", sha, n).toArray()[0] as { iv: ArrayBuffer; data: ArrayBuffer } | undefined;
      if (!r || r.data.byteLength < TAG) throw bad();
      const data = Buffer.from(r.data);
      try {
        const d = createDecipheriv("aes-256-gcm", k, Buffer.from(r.iv), { authTagLength: TAG });
        d.setAAD(docAad(sha, n, head.pieces, head.bytes));
        d.setAuthTag(data.subarray(data.length - TAG));
        parts.push(d.update(data.subarray(0, data.length - TAG)), d.final());
      } catch { throw bad(); }
    }
    k.fill(0);
    const out = Buffer.concat(parts);
    if (out.length !== head.bytes || sha256(out) !== sha) throw bad();
    return out;
  }

  const noteBad = (sha: string, kind: (typeof told)[number]["kind"]) => {
    told.push({ sha, kind });
    changed = true;
    db.exec("INSERT INTO do_unopenable (sha256, at) VALUES (?, ?) ON CONFLICT(sha256) DO NOTHING", sha, now().toISOString());
  };
  const noteGood = (sha: string) => { if (db.exec("SELECT 1 AS x FROM do_unopenable WHERE sha256 = ?", sha).toArray().length) { db.exec("DELETE FROM do_unopenable WHERE sha256 = ?", sha); changed = true; } };

  /** The scans with a line cut out of them, for one document or after one invoice. */
  const cutsWhere = (which: "doc_sha256 = ?" | "invoice_id > ?", v: string) => db.exec(`SELECT invoice_id, doc_sha256, boxes_json FROM ap_scan_readings WHERE ${which} AND instr(boxes_json, '"cut":"name"') > 0 ORDER BY invoice_id LIMIT ${RESEAL_TEXTS}`, v).toArray() as { invoice_id: string; doc_sha256: string; boxes_json: string }[];

  const docs: DocStore = {
    put(sha, bytes) {
      if (key.is === "off" && !has("do_sealed_docs", sha)) return plain.put(sha, bytes);
      const raw = () => need("no document can be filed");
      try { raw(); } catch (e) { throw new DocUnopenable(`${(e as Error).message}; nothing was filed, try again later`); }
      if (sha256(bytes) !== sha) throw new Error("a document is filed under the SHA-256 of its own bytes; nothing was filed");
      storage.transactionSync(() => {
        if (has("do_sealed_docs", sha)) {
          // Kept already, once; one that no longer opens is replaced by the same file, sent again.
          try { read(sha); return; } catch { db.exec("DELETE FROM do_sealed_docs WHERE sha256 = ?", sha); }
        }
        write(sha, bytes);
        db.exec("DELETE FROM do_doc_chunks WHERE sha256 = ?", sha);
        noteGood(sha);
        changed = true;
      });
      return `do:${sha}`;
    },
    get(path) {
      const sha = path.startsWith("do:") ? path.slice(3) : "";
      if (sha && has("do_sealed_docs", sha)) {
        try { const b = read(sha); noteGood(sha); return b; } catch (e) {
          // The key itself being away is told once, by enter(); this is a document that does not open under it.
          if (key.is === "on") noteBad(sha, "sealed.unopenable");
          throw e;
        }
      }
      const b = plain.get(path);
      if (o.plainRefused || state.get(NO_PLAIN)) {
        noteBad(sha, "sealed.downgrade_refused");
        throw new DocUnopenable("this document stands unencrypted where only an encrypted one may: it is refused and not used");
      }
      if (sha256(b) !== sha) {
        noteBad(sha, "sealed.unopenable");
        throw new DocUnopenable("this document's bytes are not those of the SHA-256 it was filed under: it is not used");
      }
      return b;
    },
    drop(path) {
      const sha = path.startsWith("do:") ? path.slice(3) : "";
      if (!sha) return;
      db.exec("DELETE FROM do_sealed_docs WHERE sha256 = ?", sha);
      db.exec("DELETE FROM do_unopenable WHERE sha256 = ?", sha);
      plain.drop!(path);
      // What was cut out of its page goes with it; the places alone stay (src/ap/scanName.ts).
      for (const r of cutsWhere("doc_sha256 = ?", sha)) db.exec("UPDATE ap_scan_readings SET boxes_json = ? WHERE invoice_id = ?", JSON.stringify((JSON.parse(r.boxes_json) as unknown[]).filter((x) => !isCut(x))), r.invoice_id);
      changed = true;
    },
  };

  // --- The text read from them, and the keys beside the audit chain ----------------------------------------------------------

  const textKey = (raw: Buffer) => Buffer.from(hkdfSync("sha256", raw, Buffer.alloc(0), `purser-engine-text|${tenantId}`, 32));
  const textAad = (aad: string) => Buffer.from(`purser.text/v1|${tenantId}|${aad}`);
  const openText = (raw: Buffer, sealed: string, aad: string): string => {
    const b = Buffer.from(sealed, "base64url");
    const d = createDecipheriv("aes-256-gcm", textKey(raw), b.subarray(0, IV), { authTagLength: TAG });
    d.setAAD(textAad(aad));
    d.setAuthTag(b.subarray(b.length - TAG));
    return d.update(b.subarray(IV, b.length - TAG), undefined, "utf8") + d.final("utf8");
  };
  const seal: LedgerSeal = {
    on: () => key.is !== "off",
    // A ledger stays marked under the key it was converted with: a key replaced after a loss is another one, so until the
    // lost one opens again nothing about an account is answered, and nothing is paid (docs/security/key-management.md).
    mark(kid, text) {
      const raw = need("an account of this company cannot be compared");
      accountKeys ??= [raw, ...(key.is === "on" ? key.older : [])].map((r) => accountKeyOf(r, tenantId));
      const k = kid === null ? accountKeys[0]! : accountKeys.find((x) => x.kid === kid);
      if (!k) throw new DocUnopenable("the accounts of this company were marked with a key that is not here (lost, or another company's): nothing about an account is answered until it is back");
      return { kid: k.kid, hex: createHmac("sha256", k.key).update(text).digest("hex") };
    },
    plainRefused: () => o.plainRefused === true || state.get(NO_PLAIN_TEXT) !== null,
    seal(text, aad) {
      const iv = randomBytes(IV);
      const c = createCipheriv("aes-256-gcm", textKey(need("a text read from a document cannot be kept")), iv);
      c.setAAD(textAad(aad));
      return Buffer.concat([iv, c.update(text, "utf8"), c.final(), c.getAuthTag()]).toString("base64url");
    },
    open(sealed, aad) {
      need("a text read from a document");
      try {
        return withKeys("a text read from a document", (raw) => openText(raw, sealed, aad), (text) => {
          // A transcription, only where it still stands as it was read; the keys beside the audit chain are never written again.
          // A line cut out of its page likewise, in its place beside the others.
          const was = LEDGER_SEALED + sealed, cut = db.exec("SELECT invoice_id, boxes_json FROM ap_scan_readings WHERE instr(boxes_json, ?) > 0 LIMIT 1", sealed).toArray()[0] as { invoice_id: string; boxes_json: string } | undefined;
          if (!cut && !db.exec("SELECT 1 AS x FROM ap_scan_readings WHERE transcription = ? LIMIT 1", was).toArray().length) return;
          const next = seal.seal(text, aad);
          if (openText(need("a text read from a document"), next, aad) !== text) throw new Error("a transcription did not read back; it is as it was");
          if (cut) db.exec("UPDATE ap_scan_readings SET boxes_json = ? WHERE invoice_id = ?", cut.boxes_json.replace(sealed, next), cut.invoice_id);
          else db.exec("UPDATE ap_scan_readings SET transcription = ? WHERE transcription = ?", LEDGER_SEALED + next, was);
        });
      } catch { throw new DocUnopenable("a text kept encrypted does not open (changed, moved, or another company's): it is not used"); }
    },
  };

  // --- Those from before ----------------------------------------------------------------------------------------------------

  let cuts = { keys: 0, at: "" };
  /** A small batch encrypted, each read back in the same transaction before its plain bytes go. */
  function resealSome(): void {
    if (key.is !== "on") return;
    const waiting = db.exec("SELECT DISTINCT sha256 FROM do_doc_chunks WHERE sha256 NOT IN (SELECT sha256 FROM do_unopenable) LIMIT ?", RESEAL_DOCS).toArray() as { sha256: string }[];
    for (const { sha256: sha } of waiting) {
      if (o.plainRefused || state.get(NO_PLAIN)) { noteBad(sha, "sealed.downgrade_refused"); continue; }
      const b = plain.get(`do:${sha}`);
      if (sha256(b) !== sha) { noteBad(sha, "sealed.unopenable"); continue; }
      storage.transactionSync(() => {
        if (!has("do_sealed_docs", sha)) write(sha, b);
        read(sha);
        db.exec("DELETE FROM do_doc_chunks WHERE sha256 = ?", sha);
      });
      changed = true;
    }
    // A scan's transcription may be written again (the table has no rule against it); the keys beside the audit chain may
    // not (audit_blob_keys_no_update), so those from before stay as they are.
    const texts = seal.plainRefused!() ? [] : db.exec("SELECT invoice_id, doc_sha256, transcription FROM ap_scan_readings WHERE transcription IS NOT NULL AND substr(transcription, 1, ?) <> ? LIMIT ?", LEDGER_SEALED.length, LEDGER_SEALED, RESEAL_TEXTS).toArray() as { invoice_id: string; doc_sha256: string; transcription: string }[];
    for (const t of texts) {
      const aad = transcriptionAad(t.doc_sha256), sealed = seal.seal(t.transcription, aad);
      if (seal.open(sealed, aad) !== t.transcription) throw new Error("a transcription did not read back; it is as it was");
      db.exec("UPDATE ap_scan_readings SET transcription = ? WHERE invoice_id = ? AND transcription = ?", LEDGER_SEALED + sealed, t.invoice_id, t.transcription);
    }
    // The lines cut out of scans, where an older key opens again: nobody may look at one before that key goes. Each once for as long as this object lives.
    if (key.older.length !== cuts.keys) cuts = { keys: key.older.length, at: "" };
    for (const r of cuts.keys ? cutsWhere("invoice_id > ?", cuts.at) : []) {
      cuts.at = r.invoice_id;
      for (const c of (JSON.parse(r.boxes_json) as unknown[]).filter(isCut)) try { seal.open(c.sealed.slice(LEDGER_SEALED.length), cutAad(r.doc_sha256)); } catch (e) { if (!(e instanceof DocUnopenable)) throw e; }
    }
    if (!state.get(NO_PLAIN_TEXT) && texts.length < RESEAL_TEXTS) state.set(NO_PLAIN_TEXT, now().toISOString());
    if (!state.get(NO_PLAIN) && !db.exec("SELECT 1 AS x FROM do_doc_chunks LIMIT 1").toArray().length) state.set(NO_PLAIN, now().toISOString());
  }

  /** Whether an older document or text waits, and may be encrypted: not while this cloud misses a sealing key the database names. */
  async function mayReseal(): Promise<boolean> {
    if (key.is !== "on") return false;
    if (!db.exec("SELECT 1 AS x FROM do_doc_chunks LIMIT 1").toArray().length && state.get(NO_PLAIN_TEXT)) return true;
    const ring = await fieldKeyring().catch(() => null);
    const missing = ring ? await foreignSealingKeys(sql, ring) : [];
    if (missing.length) logEvent("error", "engine_files_wait_for_sealing_key", { tenant: tenantId, missing: missing.join(",") });
    return !missing.length;
  }

  /** How many documents are encrypted, plain and unopenable, for the portal's Security page: written when it changed. */
  async function count(): Promise<void> {
    if (!changed) return;
    const n = (q: string) => Number(db.exec(q).toArray()[0]!.n);
    const sealed = n("SELECT COUNT(*) AS n FROM do_sealed_docs WHERE n = 0"), left = n("SELECT COUNT(*) AS n FROM do_doc_chunks WHERE n = 0"), bad = n("SELECT COUNT(*) AS n FROM do_unopenable"), wrong = key.is === "unavailable" && key.wrong ? 1 : 0;
    const is = `${sealed}|${left}|${bad}|${wrong}`;
    if (state.get(COUNTS) === is) { changed = false; return; }
    await sql.run("INSERT INTO file_seal_state (tenant_id, id, engine_encrypted, engine_plain_left, engine_unopenable, engine_key_wrong, engine_checked_at) VALUES (?, 'main', ?, ?, ?, ?, ?) ON CONFLICT(tenant_id, id) DO UPDATE SET engine_encrypted = excluded.engine_encrypted, engine_plain_left = excluded.engine_plain_left, engine_unopenable = excluded.engine_unopenable, engine_key_wrong = excluded.engine_key_wrong, engine_checked_at = excluded.engine_checked_at", [tenantId, sealed, left, bad, wrong, now().toISOString()]);
    state.set(COUNTS, is);
    changed = false;
  }

  async function settle(): Promise<void> {
    try {
      for (const t of told.splice(0)) {
        await reportUnopenable(sql, { table: "files", column: "engine", tenantId, rowId: t.sha, keyId: null, kind: t.kind, what: t.kind === "sealed.unopenable"
          ? "a document this company's engine keeps does not open: it is not shown and no new payment is made from it; the platform restores it, or the same file is sent again"
          : "a document stands unencrypted where only an encrypted one may: it is not shown and no new payment is made from it; the platform looks at how it came there" }, now());
      }
      await count();
    } catch (e) { logEvent("error", "engine_files_not_counted", { tenant: tenantId, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }); }
  }

  return {
    docs, seal,
    async enter() {
      under++;
      if (key.is !== "unavailable" && !hyok && Date.now() - asked < FILE_KEY_RECHECK_MS) return;
      asking ??= ask().then(async () => {
        try { if (await mayReseal()) resealSome(); } catch (e) { logEvent("error", "engine_files_reseal_failed", { tenant: tenantId, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" }); }
      }).finally(() => { asking = null; });
      await asking;
    },
    async leave() {
      under--;
      await settle();
      if (hyok && under === 0) forget({ is: "unavailable", why: "the key of this company's documents is asked for each action" });
    },
  };
}

/** Actions that read no document and must never wait for a key: the emergency stop, the live events (read every second), the wipe. */
const WITHOUT_KEY: ReadonlySet<string> = new Set(["emergencyStop", "events", "wipe"]);

/** Every action of `api` that may read a document runs with the company's file key fetched before it, and its account settled after it. */
export function withEngineFiles<T extends object>(api: T, files: Pick<EngineFiles, "enter" | "leave">): T {
  const out: Record<string, unknown> = {};
  for (const [name, f] of Object.entries(api)) {
    out[name] = typeof f === "function" && !WITHOUT_KEY.has(name) ? async (...args: unknown[]) => {
      await files.enter();
      try { return await (f as (...x: unknown[]) => unknown)(...args); } finally { await files.leave(); }
    } : f;
  }
  return out as T;
}
