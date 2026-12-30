// Secrets a company gives Purser Cloud to keep (30 Nov, GDPR layer): its webhook's signing secret, its alert targets
// (WhatsApp numbers, e-mail addresses, Slack and Teams URLs) and its chat hooks' URLs. Each is sealed at rest with the
// OAuth tokens' scheme (AES-256-GCM, a fresh IV per value), since 10 Dec under the company's own data key for this
// purpose (./tenantDek.ts, v4: a random key per company, stored only wrapped by OAUTH_TOKEN_KEY, a Worker secret that
// is never in the database), bound by its additional data to its table, column, company and row: a sealed value
// copied to another company's row, or to another row or column, does not open.
//
// Rows written before 30 Nov hold the plain value. They are read as they are (a sealed value has a shape no phone
// number, address, URL or whsec_ secret has), and the daily job seals them (resealAll): one row at a time, written
// only if the row still holds the value that was read, so no value is lost or overwritten.
//
// Rotation (security review item 3; P04-003): OAUTH_TOKEN_KEY_PREVIOUS, the secret before a rotation, still opens; the
// daily job wraps every company's data key again under the current secret (no value is sealed again), seals what is
// still under the single key (v1, v2) or under a retired data key again under the company's active one, and says how
// many are left under the previous secret. A sealed value that opens with neither is never used, and never silently:
// each is a security event of its company (sealed.unopenable, its owners read it in Settings) and an error in the
// Worker's log.
//
// Without the key, as with the tokens (connectOf refuses to start the connections without it), nothing new is stored:
// setting a webhook, an alert target or a chat hook is refused with a sentence that names the secret to set. Plain rows
// written before keep working; a sealed one cannot be opened and is not used.

import { isEnvelope } from "./envelope.js";
import { isFixedStop } from "./headless/stopAsk.js";
import { logEvent } from "./log.js";
import { aadOf, plannedKeyring, SealError, SealFormatOff, sealedKeyId, unsealWith, type SealKeyring, type SealPurpose } from "./sealed.js";
import { oncePerDb } from "./oncePerDb.js";
import { OWN_CONTENT, OWN_KEYS_ID, PAPER_SEAL_STATE_TABLE, SEALED_CONTENT, type ContentTable, type OwnTable } from "./sealedContentColumns.js";
import type { Sql } from "./store.js";
import { activeDekId, DekGone, dekIdOf, DekLost, DekUnavailable, destroyRetiredDeks, isDekSealed, openPlatform, openUnderDek, rewrapDeks, rotateAgedDeks, sealUnderDek, SealingKeyAway } from "./tenantDek.js";
import { CustomerKeyDowngrade, customerKeyOf, CustomerKeyUnavailable, enforceCustomerKey, hasCustomerKey, openForTenant, sealForTenant, tenantKeySql } from "./tenantKeys.js";

/** The sealed column of each table. */
// headless_push_subs.auth (13 Dec 2026, the money-path review): a device's push endpoint and keys, sealed together as one JSON.
// incident_entries.words (24 Dec 2026, ./incidents.ts): what a person wrote about a data breach. Made on first use.
export const SEALED_FIELDS = { webhooks: "secret", alert_targets: "target", chat_hooks: "url", evidence_sinks: "credential", headless_push_subs: "auth", incident_entries: "words", pilot_next: "contact" } as const;
export type SealedTable = keyof typeof SEALED_FIELDS;

/** Storing a secret was refused: this cloud has no usable sealing key. */
export class FieldKeyMissing extends Error {
  constructor(message: string) { super(message); this.name = "FieldKeyMissing"; }
}

/**
 * Whether what failed is only that a key cannot be used now: the company's own, this cloud's, or the data key under them.
 * The one test of it for a paper, an ask and an export: it says nothing about the value, which waits. Not so for a data key
 * that was declared lost or does not exist, nor for a value that its own key was used on and that did not open.
 */
export const keyIsAway = (e: unknown): e is Error =>
  e instanceof CustomerKeyUnavailable || e instanceof FieldKeyMissing || e instanceof SealFormatOff || (e instanceof DekUnavailable && !(e instanceof DekLost) && !(e instanceof DekGone));

interface Texts { current: string | null; previous: string | null; next: string | null; nextId: string | null }
let configured: Texts | undefined;

/**
 * The sealing keys for this isolate: the Worker sets them from OAUTH_TOKEN_KEY and OAUTH_TOKEN_KEY_PREVIOUS on each
 * start (null: none). Undefined falls back to the environment variables of those names (Node: tests, local runs).
 */
export function useFieldKey(b64: string | null | undefined, previous: string | null = null, planned: { next: string | null; nextId: string | null } = { next: null, nextId: null }): void {
  configured = b64 === undefined ? undefined : { current: b64, previous, ...planned };
}

function keyTexts(): Texts {
  if (configured !== undefined) return { current: configured.current || null, previous: configured.previous || null, next: configured.next || null, nextId: configured.nextId || null };
  const env = typeof process !== "undefined" ? process.env : undefined;
  return { current: env?.OAUTH_TOKEN_KEY || null, previous: env?.OAUTH_TOKEN_KEY_PREVIOUS || null, next: env?.OAUTH_TOKEN_KEY_NEXT || null, nextId: env?.OAUTH_TOKEN_KEY_NEXT_ID || null };
}

const imported = new Map<string, Awaited<ReturnType<typeof plannedKeyring>>>();
/** The keyring, or null when no key is set; a set key that is not 32 bytes of base64 throws (./sealed.ts). */
export async function fieldKeyring(): Promise<SealKeyring | null> {
  return (await fieldKeys())?.ring ?? null;
}
/** The keyring with why a next key that is set is not used (./sealed.ts plannedKeyring). Without the current key: null, whatever else is set. */
export async function fieldKeys(): Promise<Awaited<ReturnType<typeof plannedKeyring>> | null> {
  const { current, previous, next, nextId } = keyTexts();
  if (!current) return null;
  const cacheKey = `${current}|${previous ?? ""}|${next ?? ""}|${nextId ?? ""}`;
  const had = imported.get(cacheKey);
  if (had) return had;
  const keys = await plannedKeyring({ current, previous, next, nextId });
  if (keys.refused) logEvent("error", "sealing_key_next_not_used", { setting: "OAUTH_TOKEN_KEY_NEXT", why: keys.refused });
  imported.set(cacheKey, keys);
  return keys;
}

/** What a sealed value is bound to: one table and its column, one company, one row. */
export const fieldAad = (table: SealedTable, tenantId: string, rowId: string) => `purser-field|${table}|${SEALED_FIELDS[table]}|${tenantId}|${rowId}`;
/** The same for a paper or text (./sealedContent.ts), whose table may have several sealed columns. */
export const contentAad = (table: ContentTable | OwnTable, column: string, tenantId: string, rowId: string) => `purser-field|${table}|${column}|${tenantId}|${rowId}`;

/**
 * ./sealed.ts's formats: v1.<12-byte IV>.<ciphertext and tag> (before 30 Nov), v2.<key id>.<IV>.<ciphertext and tag>
 * (before 10 Dec); the company's data key's (./tenantDek.ts): v4.<dek id>.<IV>.<ciphertext and tag>; and a company's
 * own key's (./envelope.ts, 4 Dec): v3.<kref>.<wrapped data key>.<IV>.<ciphertext and tag>; base64url.
 */
const SEALED = /^(?:v1|v[24]\.[A-Za-z0-9_-]{8})\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22,}$/;
export const isSealed = (v: string): boolean => SEALED.test(v) || isEnvelope(v);

/**
 * The value sealed for its row: under the company's own key when it has one (./tenantKeys.ts; CustomerKeyUnavailable
 * when that key cannot be used), else under the company's data key, wrapped by this cloud's key (./tenantDek.ts;
 * DekUnavailable when it cannot be used, never another key); FieldKeyMissing when this cloud cannot seal (nothing is
 * stored then).
 */
export const sealField = (table: SealedTable, tenantId: string, rowId: string, plain: string): Promise<string> => sealBound(tenantId, plain, fieldAad(table, tenantId, rowId));
/** The same for a paper or text of the company (./sealedContent.ts decides what a cloud without any key does). */
export const sealContentField = (table: ContentTable, column: string, tenantId: string, rowId: string, plain: string): Promise<string> => sealBound(tenantId, plain, contentAad(table, column, tenantId, rowId));

async function sealBound(tenantId: string, plain: string, aad: string): Promise<string> {
  return sealForTenant(tenantId, "fields", plain, aad, async () => {
    let ring: SealKeyring | null;
    try { ring = await fieldKeyring(); } catch {
      throw new FieldKeyMissing("this cloud's sealing key (the Worker secret OAUTH_TOKEN_KEY) is not 32 bytes of base64; nothing was stored");
    }
    if (!ring) throw new FieldKeyMissing("this cloud keeps webhook secrets, alert targets and chat hooks sealed, and it has no sealing key: set the Worker secret OAUTH_TOKEN_KEY (32 random bytes, base64); nothing was stored");
    const sql = tenantKeySql();
    if (!sql) throw new FieldKeyMissing("this cloud has no database for the company's data key; nothing was stored");
    return sealUnderDek(sql, ring, tenantId, "fields", plain, aad);
  });
}

/**
 * A field that stands plain at rest, read or just sealed by the daily job: a line in the log, never the value. After the
 * first daily run none is left, so a line later on means that something other than this code wrote the row.
 */
const plainSeen = (table: string, tenantId: string, rowId: string, atRest: "read" | "sealed_now") =>
  logEvent("warn", "stored_field_plain", { tenant: tenantId, table, row: rowId, at_rest: atRest });

/**
 * The stored value as plain text: a plain (older) row as it is; a sealed one opened (a v3 one with the company's own
 * key), or SealError. Once a company's values are all under its own key, a plain or platform-sealed one is refused.
 */
export const openField = (table: SealedTable, tenantId: string, rowId: string, stored: string): Promise<string> => openBound({ table, rowId }, tenantId, stored, fieldAad(table, tenantId, rowId));
/**
 * The same for a paper or text of the company. Its papers have a mark of their own (papersUnderOwnKey): they came to be
 * sealed on 24 Dec 2026, after some companies' secrets were all under their own key already.
 */
export const openContentField = (table: ContentTable, column: string, tenantId: string, rowId: string, stored: string): Promise<string> => openBound({ table, rowId }, tenantId, stored, contentAad(table, column, tenantId, rowId), () => papersUnderOwnKey(tenantId));

const paperSealTable = oncePerDb([PAPER_SEAL_STATE_TABLE]);

/** Whether the company's papers were all moved under its own key once: any other found after that was put there behind Purser's back. */
export async function papersUnderOwnKey(tenantId: string): Promise<boolean> {
  const sql = tenantKeySql();
  if (!sql) return false;
  await paperSealTable(sql);
  return (await sql.first<{ at: string | null }>("SELECT customer_key_at AS at FROM paper_seal_state WHERE tenant_id = ? AND id = 'main'", [tenantId]))?.at != null;
}

async function openBound(at: { table: string; rowId: string }, tenantId: string, stored: string, aad: string, enforced?: () => Promise<boolean>): Promise<string> {
  return openForTenant(tenantId, "fields", stored, aad, async () => {
    if (!isSealed(stored)) { plainSeen(at.table, tenantId, at.rowId, "read"); return stored; }
    let ring: SealKeyring | null;
    try { ring = await fieldKeyring(); } catch { ring = null; }
    if (!ring) throw new SealingKeyAway("a sealed value cannot be opened: this cloud has no usable sealing key (OAUTH_TOKEN_KEY)");
    if (!isDekSealed(stored)) return unsealWith(ring, "fields", stored, aad);
    const sql = tenantKeySql();
    if (!sql) throw new SealError("a sealed value cannot be opened: this cloud has no database for the company's data key");
    return openUnderDek(sql, ring, tenantId, "fields", stored, aad);
  }, enforced);
}

/** What the security event says of a paper that is not under the company's own key where only such a one may stand. */
export const DOWNGRADED_PAPER = "a stored paper or text stands readable, or under Purser's key, where only one under the company's own key may: it was put there behind Purser's back; it is not shown and nothing acts on it, and the company gives it again";

const BROKEN_PAPER = "a stored paper or text does not open with this cloud's sealing keys: it is not shown and nothing acts on it; the platform restores OAUTH_TOKEN_KEY_PREVIOUS, or the company gives it again";
const PAPER_WAITS = "the key to a stored paper or text cannot be used now: it is not shown and nothing acts on it until this cloud's sealing keys (the Worker secrets OAUTH_TOKEN_KEY or OAUTH_TOKEN_KEY_PREVIOUS, and PURSER_DEK_PQ_KEY) are back";
/** What the security event says of a paper or text that did not open, by why it did not. */
export const paperTold = (e: unknown): { kind?: UnopenableKind; what: string } =>
  (e instanceof CustomerKeyDowngrade ? { kind: "sealed.downgrade_refused", what: DOWNGRADED_PAPER } : keyIsAway(e) ? { kind: "sealed.key_missing", what: PAPER_WAITS } : { what: BROKEN_PAPER });

/** What is told of a value or file that is not used: it does not open; it stands plain where only an encrypted one may; or only the key to it is away. */
export type UnopenableKind = "sealed.unopenable" | "sealed.downgrade_refused" | "sealed.key_missing";
const TOLD: Record<UnopenableKind, { id: string; log: string }> = {
  "sealed.unopenable": { id: "unopen", log: "sealed_value_unopenable" },
  "sealed.downgrade_refused": { id: "downgrade", log: "sealed_downgrade_refused" },
  "sealed.key_missing": { id: "nokey", log: "sealed_key_missing" },
};

/**
 * A sealed value that opens with no key this cloud has: a security event of its company (one per value and day; its
 * owners see it in Settings, Security) and an error in the log. Never the value. Never throws. A file too, with words of
 * its own (./sealedFiles.ts), also one refused because it stands plain where only an encrypted one may.
 */
export async function reportUnopenable(sql: Sql, what: { table: string; column: string; tenantId: string; rowId: string; keyId: string | null; kind?: UnopenableKind; what?: string }, now: Date = new Date()): Promise<void> {
  const day = now.toISOString().slice(0, 10);
  const kind = what.kind ?? "sealed.unopenable";
  const id = `se_${TOLD[kind].id}_${what.table}_${what.column}_${what.rowId}_${day}`.replace(/[^A-Za-z0-9_]/g, "x").slice(0, 120);
  logEvent("error", TOLD[kind].log, { tenant: what.tenantId, table: what.table, column: what.column, row: what.rowId, key_id: what.keyId });
  try {
    await sql.run("INSERT OR IGNORE INTO security_events (tenant_id, id, at, kind, actor, detail_json) VALUES (?, ?, ?, ?, ?, ?)",
      [what.tenantId, id, now.toISOString(), kind, "purser", JSON.stringify({ table: what.table, column: what.column, row: what.rowId, sealed_with: what.keyId ?? "unknown",
        what: what.what ?? "a stored secret does not open with this cloud's sealing keys: it is not used; the platform restores OAUTH_TOKEN_KEY_PREVIOUS, or an owner sets it again" })]);
  } catch { /* the log line stands */ }
}

/**
 * The stored value as plain text, or null when it does not open here (another company's, another key's, tampered).
 * With `sql`, a value that does not open is reported (reportUnopenable): never skipped silently.
 */
export async function openFieldOrNull(table: SealedTable, tenantId: string, rowId: string, stored: string, sql?: Sql): Promise<string | null> {
  try { return await openField(table, tenantId, rowId, stored); } catch (e) {
    if (!(e instanceof SealError)) throw e;
    // The company's own key refused (revoked, access removed): recorded as customer_key.unavailable, not as a lost value.
    if (e instanceof CustomerKeyUnavailable) return null;
    if (sql) await reportUnopenable(sql, { table, column: SEALED_FIELDS[table], tenantId, rowId, keyId: sealedKeyId(stored) });
    return null;
  }
}

/** The OAuth tokens' sealed columns (./connect.ts, ./connectEnd.ts), each bound to its company, provider and field. */
export const TOKEN_FIELDS = [
  ["oauth_connections", "access_sealed", "access"], ["oauth_connections", "refresh_sealed", "refresh"],
  ["books_connections", "access_sealed", "access"], ["books_connections", "refresh_sealed", "refresh"],
  ["oauth_revocations", "token_sealed", "revoke"],
] as const;

const noTable = (e: unknown): boolean => /no such table/i.test(e instanceof Error ? e.message : String(e));

export interface ResealReport {
  /** Rows of each field table written (sealed from plain, or sealed again under the company's active data key). */
  fields: Record<SealedTable, number>;
  /** Papers and texts (./sealedContentColumns.ts) sealed from plain, or sealed again under the active data key. */
  content: number;
  /** OAuth token values sealed again under the company's active data key. */
  tokens: number;
  /**
   * Values (and data keys) that open with no key this cloud has: each reported (reportUnopenable, or the log for a data
   * key). And papers refused because they stand readable, or under Purser's key, where only the company's own may.
   */
  unopenable: number;
  /**
   * Values still under the single key (v1, v2) or a retired data key, and data keys still wrapped under the previous
   * secret, after this run (a row changed meanwhile, or the run wrote enough papers): 0 means the previous key may go.
   */
  left: number;
  /** Values of companies with their own key sealed under it (./tenantKeys.ts), finishing what enabling it started. */
  customerKey: number;
  /** Companies' data keys wrapped again under the current secret (the KEK's rotation; no value sealed again). */
  rewrapped: number;
  /** Companies' data keys rotated for their age (./tenantDek.ts DEK_MAX_AGE_DAYS). */
  rotated: number;
  /** Retired data keys deleted: no stored value names them any more. */
  destroyed: number;
}

/** Rows of the papers read at a time by the daily job. */
const PAPERS_AT_ONCE = 200;
/** Papers written in one run, so a run ends within its Worker's time; the next goes on where values are left. */
const PAPERS_A_RUN = 2000;
/** How long after a company set its own key its papers may be marked as moved: longer than any request that sealed under Purser's key before can last. */
const PAPERS_SETTLE_MS = 3_600_000;


/**
 * The daily job's step. First the data keys: each wrapped under the previous secret is wrapped again under the current
 * one (./tenantDek.ts rewrapDeks), each past its age is rotated. Then the values: every field, paper and text still plain is sealed;
 * every sealed value (these and the OAuth tokens) not under its company's active data key (v1 or v2 under the single key
 * before, or v4 under a retired data key) is sealed again under it. One value at a time, written only if the row still
 * holds the value that was read (a value changed meanwhile is left for the next run). A value that does not open is
 * reported, never dropped. Last, a retired data key no stored value names any more is deleted. Without a usable key
 * nothing changes.
 */
export async function resealAll(sql: Sql, now: Date = new Date(), papersARun = PAPERS_A_RUN): Promise<ResealReport> {
  const out: ResealReport = { fields: { webhooks: 0, alert_targets: 0, chat_hooks: 0, evidence_sinks: 0, headless_push_subs: 0, incident_entries: 0, pilot_next: 0 }, content: 0, tokens: 0, unopenable: 0, left: 0, customerKey: 0, rewrapped: 0, rotated: 0, destroyed: 0 };
  let ring: SealKeyring | null;
  try { ring = await fieldKeyring(); } catch { ring = null; }
  if (!ring) return out;
  const keyRing = ring;
  const w = await rewrapDeks(sql, keyRing);
  out.rewrapped = w.rewrapped;
  out.left += w.left;
  out.unopenable += w.unopenable;
  out.rotated = await rotateAgedDeks(sql, keyRing, now);
  // Companies with their own key: their values are moved under it (moveToCustomerKey), never sealed again under this
  // cloud's keys; a v3 value is never this job's to open.
  const own = new Map<string, boolean>();
  const ownKey = async (t: string) => { if (!own.has(t)) own.set(t, await hasCustomerKey(t)); return own.get(t)!; };
  const active = new Map<string, string | null>();
  const activeOf = async (t: string, p: SealPurpose) => {
    const k = `${t}|${p}`;
    if (!active.has(k)) active.set(k, await activeDekId(sql, t, p));
    return active.get(k)!;
  };
  // The data keys stored values still name: a retired one among them is kept.
  const inUse = new Set<string>();
  let complete = true;
  const named = (t: string, v: string | null | undefined) => { const id = v ? dekIdOf(v) : null; if (id) inUse.add(`${t}|${id}`); };
  const unreadable = (e: unknown) => { if (!noTable(e)) complete = false; };
  /** Seals one value again under its company's active data key; true when written, false when the row changed meanwhile. */
  const reseal = async (o: { table: string; column: string; keyCol: "id" | "provider" | "tenant_id"; tenantId: string; key: string; v: string; purpose: SealPurpose; aad: string; /** Whose data key seals it, when not the row's company. */ keyOf?: string }): Promise<boolean | null> => {
    const keyOf = o.keyOf ?? o.tenantId;
    let plain: string;
    if (o.purpose === "fields" && !isSealed(o.v)) plain = o.v;
    else {
      try { plain = await openPlatform(sql, keyRing, keyOf, o.purpose, o.v, o.aad); } catch (e) {
        // The database not answering says nothing about a value: the run ends here, and the next one goes on.
        if (!(e instanceof SealError)) throw e;
        out.unopenable++;
        named(keyOf, o.v);
        await reportUnopenable(sql, { table: o.table, column: o.column, tenantId: o.tenantId, rowId: o.key, keyId: sealedKeyId(o.v), ...(o.table in SEALED_CONTENT || o.table in OWN_CONTENT ? paperTold(e) : {}) }, now);
        return null;
      }
    }
    let sealed: string;
    try { sealed = await sealUnderDek(sql, keyRing, keyOf, o.purpose, plain, o.aad); } catch (e) {
      if (!(e instanceof SealError)) throw e;
      // The company's data key cannot be used now: the value stays as it is, and is counted as left.
      named(keyOf, o.v);
      out.left++;
      return null;
    }
    const changed = (await sql.run(`UPDATE ${o.table} SET ${o.column} = ? WHERE tenant_id = ? AND ${o.keyCol} = ? AND ${o.column} = ?`, [sealed, o.tenantId, o.key, o.v])).changes;
    if (changed) named(keyOf, sealed);
    else named(keyOf, o.v);
    if (changed && o.purpose === "fields" && !isSealed(o.v)) plainSeen(o.table, o.tenantId, o.key, "sealed_now");
    return changed > 0;
  };
  const current = async (t: string, p: SealPurpose, v: string) => isDekSealed(v) && dekIdOf(v) === (await activeOf(t, p));
  for (const table of Object.keys(SEALED_FIELDS) as SealedTable[]) {
    const col = SEALED_FIELDS[table];
    let rows: { tenant_id: string; id: string; v: string }[];
    // A table made on first use may not exist yet; any other failure stops the run as before.
    try { rows = await sql.all(`SELECT tenant_id, id, ${col} AS v FROM ${table}`); } catch (e) { if (noTable(e)) continue; throw e; }
    for (const r of rows) {
      if (typeof r.v !== "string" || !r.v || isEnvelope(r.v)) continue; // empty: nothing to seal
      if ((await ownKey(r.tenant_id)) || (isSealed(r.v) && (await current(r.tenant_id, "fields", r.v)))) { named(r.tenant_id, r.v); continue; }
      const done = await reseal({ table, column: col, keyCol: "id", tenantId: r.tenant_id, key: r.id, v: r.v, purpose: "fields", aad: fieldAad(table, r.tenant_id, r.id) });
      if (done) out.fields[table]++;
      else if (done === false && isSealed(r.v)) out.left++;
    }
  }
  // The papers and texts (./sealedContent.ts), a page of rows at a time: a company's under its key, Purser's own under Purser's.
  const papers = async (table: string, columns: readonly string[], keyCol: "id" | "tenant_id", aad: (column: string, tenantId: string, key: string) => string, keyOf?: string) => {
    for (const column of columns) {
      for (let after = 0; ;) {
        let rows: { n: number; tenant_id: string; key: string; v: string }[];
        try { rows = await sql.all(`SELECT rowid AS n, tenant_id, ${keyCol} AS key, ${column} AS v FROM ${table} WHERE rowid > ? AND ${column} IS NOT NULL ORDER BY rowid LIMIT ${PAPERS_AT_ONCE}`, [after]); } catch (e) { unreadable(e); return; }
        for (const r of rows) {
          after = r.n;
          if (typeof r.v !== "string" || isEnvelope(r.v)) continue;
          const by = keyOf ?? r.tenant_id;
          if ((!keyOf && (await ownKey(r.tenant_id))) || (isSealed(r.v) && (await current(by, "fields", r.v)))) { named(by, r.v); continue; }
          // Enough for one run: the value is left as it is, its data key stays, and the next run goes on.
          if (out.content >= papersARun) { named(by, r.v); out.left++; continue; }
          const done = await reseal({ table, column, keyCol, tenantId: r.tenant_id, key: r.key, v: r.v, purpose: "fields", aad: aad(column, r.tenant_id, r.key), ...(keyOf ? { keyOf } : {}) });
          if (done) out.content++;
          else if (done === false && isSealed(r.v)) out.left++;
        }
        if (rows.length < PAPERS_AT_ONCE) break;
      }
    }
  };
  for (const [table, columns] of Object.entries(SEALED_CONTENT)) await papers(table, columns, "id", (c, t, k) => contentAad(table as ContentTable, c, t, k));
  for (const [table, columns] of Object.entries(OWN_CONTENT)) await papers(table, columns, "tenant_id", (c, t, k) => contentAad(table as OwnTable, c, t, k), OWN_KEYS_ID);
  for (const [table, col, field] of TOKEN_FIELDS) {
    let rows: { tenant_id: string; provider: string; v: string | null }[];
    try { rows = await sql.all(`SELECT tenant_id, provider, ${col} AS v FROM ${table} WHERE ${col} IS NOT NULL`); } catch (e) { unreadable(e); continue; }
    for (const r of rows) {
      if (!r.v || isEnvelope(r.v)) continue;
      if ((await ownKey(r.tenant_id)) || (await current(r.tenant_id, "oauth", r.v))) { named(r.tenant_id, r.v); continue; }
      const done = await reseal({ table, column: col, keyCol: "provider", tenantId: r.tenant_id, key: r.provider, v: r.v, purpose: "oauth", aad: aadOf(r.tenant_id, r.provider, field) });
      if (done) out.tokens++;
      else if (done === false) out.left++;
    }
  }
  // A connection being made holds its PKCE verifier sealed for ten minutes: its data key is kept too.
  try {
    for (const r of await sql.all<{ tenant_id: string; v: string }>("SELECT tenant_id, verifier_sealed AS v FROM oauth_states WHERE verifier_sealed IS NOT NULL")) named(r.tenant_id, r.v);
  } catch (e) { unreadable(e); }
  if (complete) out.destroyed = await destroyRetiredDeks(sql, inUse, now);
  // Also the companies whose papers are not marked as moved yet: one with nothing left to move is marked by its next run.
  await paperSealTable(sql);
  try {
    for (const r of await sql.all<{ tenant_id: string }>("SELECT k.tenant_id FROM tenant_keys k WHERE NOT EXISTS (SELECT 1 FROM paper_seal_state s WHERE s.tenant_id = k.tenant_id AND s.customer_key_at IS NOT NULL)")) await ownKey(r.tenant_id);
  } catch (e) { if (!noTable(e)) throw e; }
  for (const [tenantId, has] of own) {
    if (!has) continue;
    try {
      const m = await moveToCustomerKey(sql, tenantId, now, papersARun);
      out.customerKey += m.moved;
      out.unopenable += m.unopenable + m.refused;
      if (m.left === 0 && m.unopenable === 0) await enforceCustomerKey(sql, tenantId, now);
    } catch (e) {
      if (!(e instanceof CustomerKeyUnavailable)) throw e;
      logEvent("warn", "customer_key_move_waits", { tenant: tenantId });
    }
  }
  return out;
}

/**
 * Seals every secret of one company that is not yet under its own key (plain, v1, v2, or v4 under its data key) under
 * it (v3), one value at a time, written only if the row still holds what was read. Values that open with no key here
 * are reported, never dropped. ./tenantKeys.ts setCustomerKey runs it when the key is set; the daily job (resealAll)
 * finishes it.
 *
 * Its papers move so once. They are marked (paper_seal_state) by the first run that finds none to move, none that waits for
 * a key and none changed meanwhile, and only once the company's key was set PAPERS_SETTLE_MS ago: a request that sealed a
 * paper under Purser's key just before may still store it. From then on one that is not under the company's key was put
 * there behind Purser's back: it is not encrypted, which would make it the company's own word, but stays refused, and is
 * reported (`refused`). Only the fixed text of a stop asked without a key still moves (./headless/stopAsk.ts).
 *
 * The mark never comes back off, so nothing that may pass decides about it: an error of the database ends the run, and a
 * paper whose key cannot be used now (keyIsAway) waits. One that is itself broken does not hold up the others.
 */
export async function moveToCustomerKey(sql: Sql, tenantId: string, now: Date = new Date(), papersARun = PAPERS_A_RUN): Promise<{ moved: number; left: number; unopenable: number; refused: number }> {
  const out = { moved: 0, left: 0, unopenable: 0, refused: 0 };
  let ring: SealKeyring | null;
  try { ring = await fieldKeyring(); } catch { ring = null; }
  // Once every value is under the company's key, nothing here writes a plain one: a plain value found later came from
  // elsewhere. It is refused when read (openForTenant), so it is not sealed into an accepted one here either.
  const enforced = !!(await sql.first<{ enforced_at: string | null }>("SELECT enforced_at FROM tenant_keys WHERE tenant_id = ? AND id = 'main'", [tenantId]))?.enforced_at;
  const noPlatform = async () => { throw new SealError("this company seals under its own key"); };
  /** What became of the value: moved; broken (it does not open with its own key); or it waits (its key cannot be used now, or its row changed meanwhile). */
  const move = async (table: string, col: string, keyCol: "id" | "provider", key: string, v: string, purpose: SealPurpose, aad: string): Promise<"moved" | "broken" | "waits"> => {
    let plain: string;
    const wasPlain = purpose === "fields" && !isSealed(v);
    // Papers have a mark of their own (`marked`, below), as they moved later than the secrets did.
    if (wasPlain && enforced && !(table in SEALED_CONTENT)) {
      out.unopenable++;
      await reportUnopenable(sql, { table, column: col, tenantId, rowId: key, keyId: null, kind: "sealed.downgrade_refused", what: "a stored secret stands plain where only one under your own key may: it is not used; an owner sets it again" }, now);
      return "broken";
    }
    if (wasPlain) plain = v;
    else {
      try {
        if (!ring) throw new SealingKeyAway("no platform key");
        plain = await openPlatform(sql, ring, tenantId, purpose, v, aad);
      } catch (e) {
        if (!(e instanceof SealError)) throw e;
        out.unopenable++;
        await reportUnopenable(sql, { table, column: col, tenantId, rowId: key, keyId: sealedKeyId(v), ...(table in SEALED_CONTENT ? paperTold(e) : {}) }, now);
        return keyIsAway(e) ? "waits" : "broken";
      }
    }
    const sealed = await sealForTenant(tenantId, purpose, plain, aad, noPlatform);
    const changed = (await sql.run(`UPDATE ${table} SET ${col} = ? WHERE tenant_id = ? AND ${keyCol} = ? AND ${col} = ?`, [sealed, tenantId, key, v])).changes;
    if (changed && wasPlain) plainSeen(table, tenantId, key, "sealed_now");
    if (changed) out.moved++;
    else out.left++;
    return changed ? "moved" : "waits";
  };
  for (const table of Object.keys(SEALED_FIELDS) as SealedTable[]) {
    const col = SEALED_FIELDS[table];
    let rows: { id: string; v: string }[];
    try { rows = await sql.all(`SELECT id, ${col} AS v FROM ${table} WHERE tenant_id = ?`, [tenantId]); } catch (e) { if (noTable(e)) continue; throw e; }
    for (const r of rows) {
      if (typeof r.v === "string" && r.v && !isEnvelope(r.v)) await move(table, col, "id", r.id, r.v, "fields", fieldAad(table, tenantId, r.id));
    }
  }
  await paperSealTable(sql);
  const marked = (await sql.first<{ at: string | null }>("SELECT customer_key_at AS at FROM paper_seal_state WHERE tenant_id = ? AND id = 'main'", [tenantId]))?.at != null;
  let settled = true, papers = 0;
  for (const [table, columns] of Object.entries(SEALED_CONTENT)) {
    for (const col of columns) {
      let rows: { id: string; v: string | null }[];
      try { rows = await sql.all(`SELECT id, ${col} AS v FROM ${table} WHERE tenant_id = ? AND ${col} IS NOT NULL`, [tenantId]); } catch (e) { if (noTable(e)) continue; throw e; }
      for (const r of rows) {
        if (typeof r.v !== "string" || isEnvelope(r.v)) continue;
        if (marked && !isFixedStop(table, col, r.v)) {
          out.refused++;
          await reportUnopenable(sql, { table, column: col, tenantId, rowId: r.id, keyId: sealedKeyId(r.v), kind: "sealed.downgrade_refused", what: DOWNGRADED_PAPER }, now);
          continue;
        }
        // Enough for one run: the rest is left, and the company's papers are not marked yet.
        if (papers++ >= papersARun) { out.left++; settled = false; continue; }
        if ((await move(table, col, "id", r.id, r.v, "fields", contentAad(table as ContentTable, col, tenantId, r.id))) !== "broken") settled = false;
      }
    }
  }
  const since = (await customerKeyOf(tenantId)).enabled_at;
  if (!marked && settled && since !== null && now.getTime() - Date.parse(since) >= PAPERS_SETTLE_MS) await sql.run("INSERT INTO paper_seal_state (tenant_id, id, customer_key_at) VALUES (?, 'main', ?) ON CONFLICT(tenant_id, id) DO UPDATE SET customer_key_at = COALESCE(customer_key_at, excluded.customer_key_at)", [tenantId, now.toISOString()]);
  for (const [table, col, field] of TOKEN_FIELDS) {
    let rows: { provider: string; v: string | null }[];
    try { rows = await sql.all(`SELECT provider, ${col} AS v FROM ${table} WHERE tenant_id = ? AND ${col} IS NOT NULL`, [tenantId]); } catch (e) { if (noTable(e)) continue; throw e; }
    for (const r of rows) if (r.v && !isEnvelope(r.v)) await move(table, col, "provider", r.provider, r.v, "oauth", aadOf(tenantId, r.provider, field));
  }
  return out;
}

/** The fields' part of resealAll (the daily job before rotation existed): rows written per table. */
export async function resealPlaintext(sql: Sql): Promise<Record<SealedTable, number>> {
  return (await resealAll(sql)).fields;
}
