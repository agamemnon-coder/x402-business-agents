// Each company's own data encryption keys (P04-003, ASVS V6.4.2; docs/security/key-management.md): envelope encryption
// with the key encryption key (KEK) and the data keys (DEK) apart. Before this, the Worker secret OAUTH_TOKEN_KEY sealed
// every company's secrets itself (./sealed.ts v1/v2, a subkey per purpose). Now:
//
//   KEK   the Worker secret OAUTH_TOKEN_KEY (and OAUTH_TOKEN_KEY_PREVIOUS during its rotation), never in the database.
//         Its HKDF subkey "purpose:dek-wrap" (./sealed.ts KeyEntry.wrap) only wraps data keys; it seals no value.
//   DEK   32 random bytes per company and purpose ('oauth': its OAuth tokens and PKCE verifiers; 'fields': its webhook
//         secret, alert targets, chat hooks and evidence sink credential), made on the company's first sealed value,
//         stored only wrapped (AES-256-GCM under the KEK's wrap subkey, bound to the company, the purpose, the key's
//         id and version) in tenant_deks with the id of the KEK that wrapped it (cloud/migrations/0023_tenant_deks.sql).
//         Unwrapped only in memory, as a non-extractable WebCrypto key; the raw bytes are zeroed once imported.
//   v4    a value sealed under a company's DEK: v4.<dek id>.<iv>.<ciphertext and tag>, base64url; AES-256-GCM, a fresh
//         96-bit random IV per value, the additional data naming the company, the purpose, the DEK and what the value
//         belongs to (./sealedFields.ts fieldAad: table, column, company, row; ./sealed.ts aadOf: company, provider,
//         field). A value copied into another company's row finds no DEK of that company with its id (and would not
//         open under one); moved to another column or row, its additional data differs: it does not open.
//
// Fail closed: a missing DEK, a wrapping that does not open, or a KEK this cloud no longer has: DekUnavailable (a
// SealError), nothing opens, and nothing is sealed under another key (no second DEK is made while one is active).
//
// Rotation:
//   a company's DEK  rotateTenantDek: the active one is retired and the next version made, in one batch. A retired DEK
//                    still opens what it sealed; the daily job (./sealedFields.ts resealAll) seals those values again
//                    under the active one, and deletes a retired DEK a day after its retirement once no stored value
//                    names it (what it sealed is then gone with it). The daily job also rotates any DEK older than
//                    DEK_MAX_AGE_DAYS.
//   the KEK          the new secret becomes OAUTH_TOKEN_KEY, the old one OAUTH_TOKEN_KEY_PREVIOUS: rewrapDeks (the daily
//                    job) unwraps each DEK with the previous secret and wraps it again under the current one. No value
//                    is sealed again; once none is left under the previous secret, it is deleted.
//
// Values sealed under the single key before (v1, v2) still open with the keyring (openPlatform); the daily job seals
// each again under the company's DEK (read old, write new). A company with its own key in its KMS (./tenantKeys.ts,
// v3) seals under that instead; its values under a DEK are moved there like any other platform-sealed value.
//
// Every statement names the company (tenant_id = ?), but the daily job's lists of every company's DEKs, which are the
// platform's; each write those lists lead to names the company again.

import { secureRandomBytes } from "../../src/crypto/random.js";
import { fromB64, toB64u } from "./crypto.js";
import { logEvent } from "./log.js";
import { formatAllowed, SealError, unsealWith, type KeyEntry, type SealKeyring, type SealPurpose } from "./sealed.js";
import type { Sql } from "./store.js";

const enc = new TextEncoder();
export const V4 = "v4";
const SHAPE = /^v4\.[A-Za-z0-9_-]{8}\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22,}$/;
const TENANT = /^t_[A-Za-z0-9_-]{6,64}$/;
const WRAP = "w1";
/** A DEK is rotated by the daily job once it is this old (docs/security/key-management.md: at least yearly). */
export const DEK_MAX_AGE_DAYS = 365;
/** A retired DEK is deleted no sooner than this after its retirement (a request that sealed under it just before has long ended). */
export const DEK_RETIRED_GRACE_MS = 86_400_000;

/** The company's data key cannot be used (missing, its wrapping does not open, or its KEK is gone): nothing opens or is sealed. */
export class DekUnavailable extends SealError {
  constructor(message: string) { super(message); this.name = "DekUnavailable"; }
}

export interface DekRow {
  tenant_id: string; id: string; purpose: SealPurpose; version: number; wrapped: string; kek_id: string;
  state: "active" | "retired"; created_at: string; retired_at: string | null;
}

/** Whether a stored value is sealed under a company's DEK (the v4 shape). */
export const isDekSealed = (v: string): boolean => SHAPE.test(v);
/** The id of the DEK a v4 value names, null for anything else. */
export const dekIdOf = (v: string): string | null => (isDekSealed(v) ? v.split(".")[1]! : null);

const COLS = "tenant_id, id, purpose, version, wrapped, kek_id, state, created_at, retired_at";
const wrapAad = (r: Pick<DekRow, "tenant_id" | "purpose" | "id" | "version">) => enc.encode(`purser.dek-wrap/v1|${r.tenant_id}|${r.purpose}|${r.id}|${r.version}`);
const valueAad = (tenantId: string, purpose: SealPurpose, dekId: string, aad: string) => enc.encode(`purser.dek/v4|${tenantId}|${purpose}|${dekId}|${aad}`);

function company(tenantId: string): string {
  if (!TENANT.test(tenantId)) throw new SealError("not a company id");
  return tenantId;
}

async function wrap(kek: KeyEntry, raw: Uint8Array<ArrayBuffer>, r: Pick<DekRow, "tenant_id" | "purpose" | "id" | "version">): Promise<string> {
  const iv = secureRandomBytes(12);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: wrapAad(r) }, kek.wrap, raw));
  return `${WRAP}.${toB64u(iv)}.${toB64u(ct)}`;
}

/** The KEK entry that wrapped a DEK: the current secret, or the previous one during a rotation; none: DekUnavailable. */
function kekOf(ring: SealKeyring, r: DekRow): KeyEntry {
  if (r.kek_id === ring.current.id) return ring.current;
  if (ring.previous && r.kek_id === ring.previous.id) return ring.previous;
  throw new DekUnavailable("the company's data key was wrapped by a key this cloud no longer has (set OAUTH_TOKEN_KEY_PREVIOUS during a rotation)");
}

/** The DEK's raw bytes (the caller zeroes them): only to import it or wrap it again. */
async function unwrapRaw(ring: SealKeyring, r: DekRow): Promise<Uint8Array<ArrayBuffer>> {
  const kek = kekOf(ring, r);
  const [w, iv, ct, extra] = r.wrapped.split(".");
  if (w !== WRAP || !iv || !ct || extra !== undefined) throw new DekUnavailable("the company's data key is not stored in a form this cloud reads");
  let raw: Uint8Array<ArrayBuffer>;
  try {
    raw = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromB64(iv), additionalData: wrapAad(r) }, kek.wrap, fromB64(ct)));
  } catch {
    throw new DekUnavailable("the company's data key does not unwrap (tampered, or another company's or purpose's)");
  }
  if (raw.byteLength !== 32) { raw.fill(0); throw new DekUnavailable("the company's data key is not 32 bytes"); }
  return raw;
}

// Unwrapped DEKs of this isolate, non-extractable, by everything that names them (a new wrapping or KEK is a new entry).
// Used only after the KEK that wrapped the DEK is found in the keyring, and only for a row read from the database now:
// a DEK deleted, re-wrapped or wrapped under a KEK no longer configured is never opened from here.
const MAX_KEPT = 512;
const kept = new Map<string, Promise<CryptoKey>>();

async function dekKey(ring: SealKeyring, r: DekRow): Promise<CryptoKey> {
  kekOf(ring, r);
  const k = `${r.tenant_id}|${r.purpose}|${r.id}|${r.version}|${r.kek_id}|${r.wrapped}`;
  let p = kept.get(k);
  if (!p) {
    p = (async () => {
      const raw = await unwrapRaw(ring, r);
      try { return await crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]); } finally { raw.fill(0); }
    })();
    kept.set(k, p);
    p.catch(() => kept.delete(k));
    while (kept.size > MAX_KEPT) kept.delete(kept.keys().next().value!);
  }
  return p;
}

const activeRow = (sql: Sql, tenantId: string, purpose: SealPurpose) =>
  sql.first<DekRow>(`SELECT ${COLS} FROM tenant_deks WHERE tenant_id = ? AND purpose = ? AND state = 'active'`, [tenantId, purpose]);
const rowById = (sql: Sql, tenantId: string, id: string) =>
  sql.first<DekRow>(`SELECT ${COLS} FROM tenant_deks WHERE tenant_id = ? AND id = ?`, [tenantId, id]);

/** A new DEK row (its next version), wrapped under the current KEK; the raw key never leaves this function. */
async function newRow(sql: Sql, ring: SealKeyring, tenantId: string, purpose: SealPurpose, now: Date): Promise<DekRow> {
  const last = await sql.first<{ v: number | null }>("SELECT MAX(version) AS v FROM tenant_deks WHERE tenant_id = ? AND purpose = ?", [tenantId, purpose]);
  const r = { tenant_id: tenantId, id: toB64u(secureRandomBytes(6)), purpose, version: (last?.v ?? 0) + 1 };
  const raw = secureRandomBytes(32);
  let wrapped: string;
  try { wrapped = await wrap(ring.current, raw, r); } finally { raw.fill(0); }
  return { ...r, wrapped, kek_id: ring.current.id, state: "active", created_at: now.toISOString(), retired_at: null };
}

const insertOf = (r: DekRow) => ({
  sql: "INSERT INTO tenant_deks (tenant_id, id, purpose, version, wrapped, kek_id, state, created_at, retired_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
  params: [r.tenant_id, r.id, r.purpose, r.version, r.wrapped, r.kek_id, r.state, r.created_at, r.retired_at],
});

/** The company's active DEK for the purpose, made on first use; two requests making it at once both end with the one stored. */
async function activeDek(sql: Sql, ring: SealKeyring, tenantId: string, purpose: SealPurpose): Promise<DekRow> {
  const cur = await activeRow(sql, tenantId, purpose);
  if (cur) return cur;
  const r = await newRow(sql, ring, tenantId, purpose, new Date());
  try {
    const i = insertOf(r);
    await sql.run(i.sql, i.params);
    logEvent("info", "tenant_dek_created", { tenant: tenantId, purpose, dek: r.id, version: r.version });
    return r;
  } catch (e) {
    const won = await activeRow(sql, tenantId, purpose);
    if (won) return won;
    throw e;
  }
}

/** Seals `plain` under the company's DEK for the purpose: v4.<dek id>.<iv>.<ct>. A DEK that cannot be used: DekUnavailable. */
export async function sealUnderDek(sql: Sql, ring: SealKeyring, tenantId: string, purpose: SealPurpose, plain: string, aad: string): Promise<string> {
  formatAllowed(V4);
  const dek = await activeDek(sql, ring, company(tenantId), purpose);
  const key = await dekKey(ring, dek);
  const iv = secureRandomBytes(12); // 96-bit random nonce, new for every value sealed
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: valueAad(tenantId, purpose, dek.id, aad) }, key, enc.encode(plain)));
  return `${V4}.${dek.id}.${toB64u(iv)}.${toB64u(ct)}`;
}

/** Opens a v4 value of the company with the DEK it names (active or retired); anything else, or what does not open, throws SealError. */
export async function openUnderDek(sql: Sql, ring: SealKeyring, tenantId: string, purpose: SealPurpose, sealed: string, aad: string): Promise<string> {
  if (!isDekSealed(sealed)) throw new SealError("not a value sealed under a company's data key");
  formatAllowed(V4);
  const [, id, iv, ct] = sealed.split(".") as [string, string, string, string];
  const row = TENANT.test(tenantId) ? await rowById(sql, tenantId, id) : null;
  if (!row || row.purpose !== purpose) throw new DekUnavailable("no data key of this company opens this value (deleted, another company's or another purpose's)");
  const key = await dekKey(ring, row);
  try {
    return new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromB64(iv), additionalData: valueAad(tenantId, purpose, id, aad) }, key, fromB64(ct)));
  } catch {
    throw new SealError("a sealed value does not open for this company, purpose and field");
  }
}

/**
 * Opens a value sealed under this cloud's keys: v4 with the company's DEK; v1/v2 (sealed under the single key before
 * the DEKs) with the keyring, current secret then previous (./sealed.ts unsealWith).
 */
export async function openPlatform(sql: Sql, ring: SealKeyring, tenantId: string, purpose: SealPurpose, sealed: string, aad: string): Promise<string> {
  if (isDekSealed(sealed)) return openUnderDek(sql, ring, tenantId, purpose, sealed, aad);
  return unsealWith(ring, purpose, sealed, aad);
}

/** The id of the company's active DEK for the purpose, or null when it has none yet. */
export async function activeDekId(sql: Sql, tenantId: string, purpose: SealPurpose): Promise<string | null> {
  return (await activeRow(sql, company(tenantId), purpose))?.id ?? null;
}

/**
 * Rotates the company's DEK for the purpose: the active one is retired (it still opens what it sealed) and the next
 * version, a new random key wrapped under the current KEK, seals from now on. One batch: a rotation that lost a race
 * to another changes nothing and throws.
 */
export async function rotateTenantDek(sql: Sql, ring: SealKeyring, tenantId: string, purpose: SealPurpose, now: Date): Promise<{ id: string; version: number }> {
  const cur = await activeRow(sql, company(tenantId), purpose);
  const next = await newRow(sql, ring, tenantId, purpose, now);
  await sql.batch([
    ...(cur ? [{ sql: "UPDATE tenant_deks SET state = 'retired', retired_at = ? WHERE tenant_id = ? AND id = ? AND state = 'active'", params: [now.toISOString(), tenantId, cur.id] }] : []),
    insertOf(next),
  ]);
  logEvent("info", "tenant_dek_rotated", { tenant: tenantId, purpose, dek: next.id, version: next.version, retired: cur?.id ?? null });
  return { id: next.id, version: next.version };
}

/** The daily job's step: rotates every active DEK older than DEK_MAX_AGE_DAYS. Returns how many were rotated. */
export async function rotateAgedDeks(sql: Sql, ring: SealKeyring, now: Date): Promise<number> {
  const cutoff = new Date(now.getTime() - DEK_MAX_AGE_DAYS * 86_400_000).toISOString();
  const due = await sql.all<Pick<DekRow, "tenant_id" | "id" | "purpose">>("SELECT tenant_id, id, purpose FROM tenant_deks WHERE state = 'active' AND created_at < ?", [cutoff]);
  let n = 0;
  for (const d of due) {
    try { await rotateTenantDek(sql, ring, d.tenant_id, d.purpose, now); n++; } catch (e) {
      logEvent("warn", "tenant_dek_rotation_waits", { tenant: d.tenant_id, purpose: d.purpose, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" });
    }
  }
  return n;
}

/**
 * The KEK's rotation (the daily job): every DEK wrapped under another secret than the current one is unwrapped with
 * the previous secret and wrapped again under the current one, written only if its row still holds what was read. No
 * value is sealed again. left: DEKs still under the previous secret (a row changed meanwhile); unopenable: DEKs whose
 * KEK this cloud does not have, or whose wrapping does not open (each logged; their values do not open).
 */
export async function rewrapDeks(sql: Sql, ring: SealKeyring): Promise<{ rewrapped: number; left: number; unopenable: number }> {
  const out = { rewrapped: 0, left: 0, unopenable: 0 };
  const rows = await sql.all<DekRow>(`SELECT ${COLS} FROM tenant_deks WHERE kek_id <> ?`, [ring.current.id]);
  for (const r of rows) {
    let raw: Uint8Array<ArrayBuffer>;
    try { raw = await unwrapRaw(ring, r); } catch {
      out.unopenable++;
      logEvent("error", "tenant_dek_unwrappable", { tenant: r.tenant_id, purpose: r.purpose, dek: r.id, kek_id: r.kek_id });
      continue;
    }
    let wrapped: string;
    try { wrapped = await wrap(ring.current, raw, r); } finally { raw.fill(0); }
    const changed = (await sql.run("UPDATE tenant_deks SET wrapped = ?, kek_id = ? WHERE tenant_id = ? AND id = ? AND wrapped = ?", [wrapped, ring.current.id, r.tenant_id, r.id, r.wrapped])).changes;
    if (changed) out.rewrapped++;
    else out.left++;
  }
  return out;
}

/**
 * Deletes each retired DEK retired more than DEK_RETIRED_GRACE_MS ago that no stored value names (`inUse`: "<tenant
 * id>|<dek id>" of every v4 value the daily job saw, after it sealed what it could again). Returns how many went.
 */
export async function destroyRetiredDeks(sql: Sql, inUse: ReadonlySet<string>, now: Date): Promise<number> {
  const before = new Date(now.getTime() - DEK_RETIRED_GRACE_MS).toISOString();
  const rows = await sql.all<Pick<DekRow, "tenant_id" | "id" | "purpose">>("SELECT tenant_id, id, purpose FROM tenant_deks WHERE state = 'retired' AND retired_at < ?", [before]);
  let n = 0;
  for (const r of rows) {
    if (inUse.has(`${r.tenant_id}|${r.id}`)) continue;
    const gone = (await sql.run("DELETE FROM tenant_deks WHERE tenant_id = ? AND id = ? AND state = 'retired'", [r.tenant_id, r.id])).changes;
    if (gone) { n++; logEvent("info", "tenant_dek_destroyed", { tenant: r.tenant_id, purpose: r.purpose, dek: r.id }); }
  }
  return n;
}
