// Secrets a company gives Purser Cloud to keep (30 Nov, GDPR layer): its webhook's signing secret, its alert targets
// (WhatsApp numbers, e-mail addresses, Slack and Teams URLs) and its chat hooks' URLs. Each is sealed at rest with the
// OAuth tokens' scheme (./sealed.ts: AES-256-GCM, a fresh IV per value, a subkey of OAUTH_TOKEN_KEY for this purpose, a
// Worker secret that is never in the database), bound by its additional data to its table, column, company and row: a
// sealed value copied to another company's row, or to another row or column, does not open.
//
// Rows written before 30 Nov hold the plain value. They are read as they are (a sealed value has a shape no phone
// number, address, URL or whsec_ secret has), and the daily job seals them (resealAll): one row at a time, written
// only if the row still holds the value that was read, so no value is lost or overwritten.
//
// Rotation (security review item 3): OAUTH_TOKEN_KEY_PREVIOUS, the secret before a rotation, still opens; the daily job
// seals every value (these fields and the OAuth tokens) under the current secret again and says how many are left under
// the previous one. A sealed value that opens with neither is never used, and never silently: each is a security event
// of its company (sealed.unopenable, its owners read it in Settings) and an error in the Worker's log.
//
// Without the key, as with the tokens (connectOf refuses to start the connections without it), nothing new is stored:
// setting a webhook, an alert target or a chat hook is refused with a sentence that names the secret to set. Plain rows
// written before keep working; a sealed one cannot be opened and is not used.

import { isEnvelope } from "./envelope.js";
import { logEvent } from "./log.js";
import { aadOf, needsReseal, SealError, sealedKeyId, sealKeyring, sealWith, unsealWith, type SealKeyring } from "./sealed.js";
import type { Sql } from "./store.js";
import { CustomerKeyUnavailable, enforceCustomerKey, hasCustomerKey, openForTenant, sealForTenant } from "./tenantKeys.js";

/** The sealed column of each table. */
export const SEALED_FIELDS = { webhooks: "secret", alert_targets: "target", chat_hooks: "url", evidence_sinks: "credential" } as const;
export type SealedTable = keyof typeof SEALED_FIELDS;

/** Storing a secret was refused: this cloud has no usable sealing key. */
export class FieldKeyMissing extends Error {
  constructor(message: string) { super(message); this.name = "FieldKeyMissing"; }
}

let configured: { current: string | null; previous: string | null } | undefined;

/**
 * The sealing keys for this isolate: the Worker sets them from OAUTH_TOKEN_KEY and OAUTH_TOKEN_KEY_PREVIOUS on each
 * start (null: none). Undefined falls back to the environment variables of those names (Node: tests, local runs).
 */
export function useFieldKey(b64: string | null | undefined, previous: string | null = null): void {
  configured = b64 === undefined ? undefined : { current: b64, previous };
}

function keyTexts(): { current: string | null; previous: string | null } {
  if (configured !== undefined) return { current: configured.current || null, previous: configured.previous || null };
  const env = typeof process !== "undefined" ? process.env : undefined;
  return { current: env?.OAUTH_TOKEN_KEY || null, previous: env?.OAUTH_TOKEN_KEY_PREVIOUS || null };
}

const imported = new Map<string, Promise<SealKeyring>>();
/** The keyring, or null when no key is set; a set key that is not 32 bytes of base64 throws (./sealed.ts). */
export async function fieldKeyring(): Promise<SealKeyring | null> {
  const { current, previous } = keyTexts();
  if (!current) return null;
  const cacheKey = `${current}|${previous ?? ""}`;
  let p = imported.get(cacheKey);
  if (!p) {
    p = sealKeyring(current, previous);
    imported.set(cacheKey, p);
    p.catch(() => imported.delete(cacheKey));
  }
  return p;
}

/** What a sealed value is bound to: one table and its column, one company, one row. */
export const fieldAad = (table: SealedTable, tenantId: string, rowId: string) => `purser-field|${table}|${SEALED_FIELDS[table]}|${tenantId}|${rowId}`;

/**
 * ./sealed.ts's formats: v1.<12-byte IV>.<ciphertext and tag> (before 30 Nov), v2.<key id>.<IV>.<ciphertext and tag>;
 * and a company's own key's (./envelope.ts, 4 Dec): v3.<kref>.<wrapped data key>.<IV>.<ciphertext and tag>; base64url.
 */
const SEALED = /^(?:v1|v2\.[A-Za-z0-9_-]{8})\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22,}$/;
export const isSealed = (v: string): boolean => SEALED.test(v) || isEnvelope(v);

/**
 * The value sealed for its row: under the company's own key when it has one (./tenantKeys.ts; CustomerKeyUnavailable
 * when that key cannot be used), else under this cloud's key; FieldKeyMissing when this cloud cannot seal (nothing is
 * stored then).
 */
export async function sealField(table: SealedTable, tenantId: string, rowId: string, plain: string): Promise<string> {
  const aad = fieldAad(table, tenantId, rowId);
  return sealForTenant(tenantId, "fields", plain, aad, async () => {
    let ring: SealKeyring | null;
    try { ring = await fieldKeyring(); } catch {
      throw new FieldKeyMissing("this cloud's sealing key (the Worker secret OAUTH_TOKEN_KEY) is not 32 bytes of base64; nothing was stored");
    }
    if (!ring) throw new FieldKeyMissing("this cloud keeps webhook secrets, alert targets and chat hooks sealed, and it has no sealing key: set the Worker secret OAUTH_TOKEN_KEY (32 random bytes, base64); nothing was stored");
    return sealWith(ring, "fields", plain, aad);
  });
}

/**
 * The stored value as plain text: a plain (older) row as it is; a sealed one opened (a v3 one with the company's own
 * key), or SealError. Once a company's values are all under its own key, a plain or platform-sealed one is refused.
 */
export async function openField(table: SealedTable, tenantId: string, rowId: string, stored: string): Promise<string> {
  const aad = fieldAad(table, tenantId, rowId);
  return openForTenant(tenantId, "fields", stored, aad, async () => {
    if (!isSealed(stored)) return stored;
    let ring: SealKeyring | null;
    try { ring = await fieldKeyring(); } catch { ring = null; }
    if (!ring) throw new SealError("a sealed value cannot be opened: this cloud has no usable sealing key (OAUTH_TOKEN_KEY)");
    return unsealWith(ring, "fields", stored, aad);
  });
}

/**
 * A sealed value that opens with no key this cloud has: a security event of its company (one per value and day; its
 * owners see it in Settings, Security) and an error in the log. Never the value. Never throws.
 */
export async function reportUnopenable(sql: Sql, what: { table: string; column: string; tenantId: string; rowId: string; keyId: string | null }, now: Date = new Date()): Promise<void> {
  const day = now.toISOString().slice(0, 10);
  const id = `se_unopen_${what.table}_${what.column}_${what.rowId}_${day}`.replace(/[^A-Za-z0-9_]/g, "x").slice(0, 120);
  logEvent("error", "sealed_value_unopenable", { tenant: what.tenantId, table: what.table, column: what.column, row: what.rowId, key_id: what.keyId });
  try {
    await sql.run("INSERT OR IGNORE INTO security_events (tenant_id, id, at, kind, actor, detail_json) VALUES (?, ?, ?, ?, ?, ?)",
      [what.tenantId, id, now.toISOString(), "sealed.unopenable", "purser", JSON.stringify({ table: what.table, column: what.column, row: what.rowId, sealed_with: what.keyId ?? "unknown",
        what: "a stored secret does not open with this cloud's sealing keys: it is not used; the platform restores OAUTH_TOKEN_KEY_PREVIOUS, or an owner sets it again" })]);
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

/** The OAuth tokens' sealed columns (./connect.ts), each bound to its company, provider and field. */
const TOKEN_TABLES = ["oauth_connections", "books_connections"] as const;
const TOKEN_COLUMNS = { access_sealed: "access", refresh_sealed: "refresh" } as const;

export interface ResealReport {
  /** Rows of each field table written (sealed from plain, or sealed again under the current key). */
  fields: Record<SealedTable, number>;
  /** OAuth token values sealed again under the current key. */
  tokens: number;
  /** Values that open with no key this cloud has: each reported (reportUnopenable). */
  unopenable: number;
  /** Values still sealed under the previous key or in v1 after this run (a row changed meanwhile): 0 means the previous key may go. */
  left: number;
  /** Values of companies with their own key sealed under it (./tenantKeys.ts), finishing what enabling it started. */
  customerKey: number;
}

/**
 * The daily job's step: every field still plain is sealed; every sealed value (fields and OAuth tokens) not under the
 * current key (v1, or the previous key during a rotation) is sealed again under it. One value at a time, written only
 * if the row still holds the value that was read (a value changed meanwhile is left for the next run). A value that does
 * not open is reported, never dropped. Without a usable key nothing changes.
 */
export async function resealAll(sql: Sql, now: Date = new Date()): Promise<ResealReport> {
  const out: ResealReport = { fields: { webhooks: 0, alert_targets: 0, chat_hooks: 0, evidence_sinks: 0 }, tokens: 0, unopenable: 0, left: 0, customerKey: 0 };
  let ring: SealKeyring | null;
  try { ring = await fieldKeyring(); } catch { ring = null; }
  if (!ring) return out;
  // Companies with their own key: their values are moved under it (moveToCustomerKey), never sealed again under this
  // cloud's key; a v3 value is never this job's to open.
  const own = new Map<string, boolean>();
  const ownKey = async (t: string) => { if (!own.has(t)) own.set(t, await hasCustomerKey(t)); return own.get(t)!; };
  for (const table of Object.keys(SEALED_FIELDS) as SealedTable[]) {
    const col = SEALED_FIELDS[table];
    const rows = await sql.all<{ tenant_id: string; id: string; v: string }>(`SELECT tenant_id, id, ${col} AS v FROM ${table}`);
    for (const r of rows) {
      if (typeof r.v !== "string" || isEnvelope(r.v) || (await ownKey(r.tenant_id)) || (isSealed(r.v) && !needsReseal(ring, r.v))) continue;
      const aad = fieldAad(table, r.tenant_id, r.id);
      let plain: string;
      if (!isSealed(r.v)) plain = r.v;
      else {
        try { plain = await unsealWith(ring, "fields", r.v, aad); } catch {
          out.unopenable++;
          await reportUnopenable(sql, { table, column: col, tenantId: r.tenant_id, rowId: r.id, keyId: sealedKeyId(r.v) }, now);
          continue;
        }
      }
      const changed = (await sql.run(`UPDATE ${table} SET ${col} = ? WHERE tenant_id = ? AND id = ? AND ${col} = ?`, [await sealWith(ring, "fields", plain, aad), r.tenant_id, r.id, r.v])).changes;
      out.fields[table] += changed;
      if (!changed && isSealed(r.v)) out.left++;
    }
  }
  for (const table of TOKEN_TABLES) {
    for (const [col, field] of Object.entries(TOKEN_COLUMNS)) {
      let rows: { tenant_id: string; provider: string; v: string | null }[];
      try { rows = await sql.all(`SELECT tenant_id, provider, ${col} AS v FROM ${table} WHERE ${col} IS NOT NULL`); } catch { continue; }
      for (const r of rows) {
        if (!r.v || isEnvelope(r.v) || (await ownKey(r.tenant_id)) || !needsReseal(ring, r.v)) continue;
        const aad = aadOf(r.tenant_id, r.provider, field);
        let plain: string;
        try { plain = await unsealWith(ring, "oauth", r.v, aad); } catch {
          out.unopenable++;
          await reportUnopenable(sql, { table, column: col, tenantId: r.tenant_id, rowId: r.provider, keyId: sealedKeyId(r.v) }, now);
          continue;
        }
        const changed = (await sql.run(`UPDATE ${table} SET ${col} = ? WHERE tenant_id = ? AND provider = ? AND ${col} = ?`, [await sealWith(ring, "oauth", plain, aad), r.tenant_id, r.provider, r.v])).changes;
        out.tokens += changed;
        if (!changed) out.left++;
      }
    }
  }
  for (const [tenantId, has] of own) {
    if (!has) continue;
    try {
      const m = await moveToCustomerKey(sql, tenantId, now);
      out.customerKey += m.moved;
      out.unopenable += m.unopenable;
      if (m.left === 0 && m.unopenable === 0) await enforceCustomerKey(sql, tenantId, now);
    } catch (e) {
      if (!(e instanceof CustomerKeyUnavailable)) throw e;
      logEvent("warn", "customer_key_move_waits", { tenant: tenantId });
    }
  }
  return out;
}

/**
 * Seals every secret of one company that is not yet under its own key (plain, v1 or v2) under it (v3), one value at a
 * time, written only if the row still holds what was read. Values that open with no key here are reported, never
 * dropped. ./tenantKeys.ts setCustomerKey runs it when the key is set; the daily job (resealAll) finishes it.
 */
export async function moveToCustomerKey(sql: Sql, tenantId: string, now: Date = new Date()): Promise<{ moved: number; left: number; unopenable: number }> {
  const out = { moved: 0, left: 0, unopenable: 0 };
  let ring: SealKeyring | null;
  try { ring = await fieldKeyring(); } catch { ring = null; }
  const noPlatform = async () => { throw new SealError("this company seals under its own key"); };
  const move = async (table: string, col: string, keyCol: "id" | "provider", key: string, v: string, purpose: "fields" | "oauth", aad: string) => {
    let plain: string;
    if (purpose === "fields" && !isSealed(v)) plain = v;
    else {
      try {
        if (!ring) throw new SealError("no platform key");
        plain = await unsealWith(ring, purpose, v, aad);
      } catch {
        out.unopenable++;
        await reportUnopenable(sql, { table, column: col, tenantId, rowId: key, keyId: sealedKeyId(v) }, now);
        return;
      }
    }
    const sealed = await sealForTenant(tenantId, purpose, plain, aad, noPlatform);
    const changed = (await sql.run(`UPDATE ${table} SET ${col} = ? WHERE tenant_id = ? AND ${keyCol} = ? AND ${col} = ?`, [sealed, tenantId, key, v])).changes;
    if (changed) out.moved++;
    else out.left++;
  };
  for (const table of Object.keys(SEALED_FIELDS) as SealedTable[]) {
    const col = SEALED_FIELDS[table];
    for (const r of await sql.all<{ id: string; v: string }>(`SELECT id, ${col} AS v FROM ${table} WHERE tenant_id = ?`, [tenantId])) {
      if (typeof r.v === "string" && !isEnvelope(r.v)) await move(table, col, "id", r.id, r.v, "fields", fieldAad(table, tenantId, r.id));
    }
  }
  for (const table of TOKEN_TABLES) {
    for (const [col, field] of Object.entries(TOKEN_COLUMNS)) {
      let rows: { provider: string; v: string | null }[];
      try { rows = await sql.all(`SELECT provider, ${col} AS v FROM ${table} WHERE tenant_id = ? AND ${col} IS NOT NULL`, [tenantId]); } catch { continue; }
      for (const r of rows) if (r.v && !isEnvelope(r.v)) await move(table, col, "provider", r.provider, r.v, "oauth", aadOf(tenantId, r.provider, field));
    }
  }
  return out;
}

/** The fields' part of resealAll (the daily job before rotation existed): rows written per table. */
export async function resealPlaintext(sql: Sql): Promise<Record<SealedTable, number>> {
  return (await resealAll(sql)).fields;
}
