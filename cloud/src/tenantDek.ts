// Each company's own data encryption keys (P04-003, ASVS V6.4.2; docs/security/key-management.md): envelope encryption
// with the key encryption key (KEK) and the data keys (DEK) apart. Before this, the Worker secret OAUTH_TOKEN_KEY sealed
// every company's secrets itself (./sealed.ts v1/v2, a subkey per purpose). Now:
//
//   KEK   the Worker secret OAUTH_TOKEN_KEY (and OAUTH_TOKEN_KEY_PREVIOUS during its rotation), never in the database.
//         Its HKDF subkey "purpose:dek-wrap" (./sealed.ts KeyEntry.wrap) only wraps data keys; it seals no value.
//   DEK   32 random bytes per company and purpose ('oauth': its OAuth tokens and PKCE verifiers; 'fields': its webhook
//         secret, alert targets, chat hooks and evidence sink credential), made on the company's first sealed value,
//         stored only wrapped (AES-256-GCM under the KEK's wrap subkey, bound to the company, the purpose, the key's
//         id and version) in tenant_deks with the id of the KEK that wrapped it (cloud/migrations/0024_tenant_deks.sql).
//         Unwrapped only in memory, as a non-extractable WebCrypto key; the raw bytes are zeroed once imported.
//   v4    a value sealed under a company's DEK: v4.<dek id>.<iv>.<ciphertext and tag>, base64url; AES-256-GCM, a fresh
//         96-bit random IV per value, the additional data naming the company, the purpose, the DEK and what the value
//         belongs to (./sealedFields.ts fieldAad: table, column, company, row; ./sealed.ts aadOf: company, provider,
//         field). A value copied into another company's row finds no DEK of that company with its id (and would not
//         open under one); moved to another column or row, its additional data differs: it does not open.
//
// The wrong secret (22 Dec 2026): while tenant_deks names a sealing key this cloud does not have, no new data key is made
// (foreignSealingKeys): a secret exchanged by mistake must not seal what is lost once the right one is put back. The way out
// is that key, set again; or, where it is lost for good, the operator's own setting PURSER_SEALING_KEYS_LOST naming it.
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
//   planned          (25 Dec 2026; ./sealingChange.ts) without the old value at hand: the next secret stands beside the
//                    current one, and the daily job moves REWRAP_PER_RUN data keys a day. It moves none while the
//                    database names a key this cloud does not have. Every new wrapping is opened again and compared
//                    before it takes the old one's place, here and in the rotation above.
//
// Values sealed under the single key before (v1, v2) still open with the keyring (openPlatform); the daily job seals
// each again under the company's DEK (read old, write new). A company with its own key in its KMS (./tenantKeys.ts,
// v3) seals under that instead; its values under a DEK are moved there like any other platform-sealed value.
//
// The hybrid wrap (12 Dec 2026; docs/security/post-quantum.md, "Purser Cloud's own records"): with the Worker secret
// PURSER_DEK_PQ_KEY (32 random bytes, base64: an X-Wing decapsulation key, X25519 + ML-KEM-768, FIPS 203), a DEK is
// wrapped twice, w2.<pq key id>.<X-Wing ciphertext>.<iv>.<iv>.<ciphertext>: inside, AES-256-GCM under a key derived
// (HKDF-SHA256) from a fresh X-Wing encapsulation to that key; outside, AES-256-GCM under the KEK's wrap subkey, as w1.
// Unwrapping needs both secrets. AES-256 is not itself threatened by a known quantum attack: what the layer adds is a
// second, independent secret with a post-quantum KEM (a leak of OAUTH_TOKEN_KEY alone no longer opens a DEK), and the
// format to keep DEKs under an ML-KEM layer whatever happens to the outer key.
//   migration    new DEKs are wrapped w2 as soon as the key is set; a w1 DEK is wrapped again w2 when it is next used
//                (re-wrapped on read) and by the daily job (hybridWrapDeks), which also moves w2 DEKs off a previous PQ
//                key (PURSER_DEK_PQ_KEY_PREVIOUS, during its rotation). The daily job marks a company hybrid once none
//                of its DEKs is w1 (only the job marks: a deploy's old isolates, which still wrap w1, are gone by then)
//                and rotates its DEKs then, so what it seals next is under a DEK that never had a classical-only
//                wrapping; resealAll moves its values over. Copies of the old w1 wrappings stay in the database's
//                backups (D1 Time Travel, 30 days) until those expire: with OAUTH_TOKEN_KEY, a backup opens what the
//                old DEK sealed then.
//   no downgrade the anchor is outside the database: the Worker setting PURSER_DEK_CLASSICAL_REFUSED=1, which the
//                owner sets once the job reports no w1 DEK left (tenant_deks_hybrid_wrapped, left 0): from then on a
//                w1 wrapping is refused for every company, read or written, whatever the database holds. The mark
//                in the database (tenant_pq_policy) refuses a w1 wrapping for that company too, but it is defence in
//                depth only: a writer of the database (with OAUTH_TOKEN_KEY leaked) can delete the row, plant a w1
//                DEK, and see it re-wrapped. Without the PQ key, a marked company (or every company under the
//                setting) gets no new DEK rather than a classical-only one.
//   a bad key    a PURSER_DEK_PQ_KEY that is not 32 bytes of base64 fails only what needs it (wrapping a new DEK,
//                opening a w2 one: DekUnavailable, logged), never every request.
//
// Every statement names the company (tenant_id = ?), but the daily job's lists of every company's DEKs, which are the
// platform's, and the one question whether this cloud's sealing key is the one its data knows (foreignSealingKeys, the
// keys' public ids only); each write those lists lead to names the company again.

import { oncePerDb } from "./oncePerDb.js";
import { xwingDecap, xwingEncap, xwingKeygen } from "../../src/crypto/xwingLean.js";
import { secureRandomBytes } from "../../src/crypto/random.js";
import { fromB64, sha256Hex, toB64u } from "./crypto.js";
import { noteSealingKeyUse } from "./keyUse.js";
import { logEvent } from "./log.js";
import { recordFinding } from "./securityLog.js";
import { formatAllowed, NEXT_REFUSED, SealError, unsealWith, type KeyEntry, type SealKeyring, type SealPurpose } from "./sealed.js";
import type { Sql } from "./store.js";

const enc = new TextEncoder();
export const V4 = "v4";
const SHAPE = /^v4\.[A-Za-z0-9_-]{8}\.[A-Za-z0-9_-]{16}\.[A-Za-z0-9_-]{22,}$/;
const TENANT = /^t_[A-Za-z0-9_-]{6,64}$/;
const WRAP = "w1";
const WRAP_PQ = "w2";
/** A DEK is rotated by the daily job once it is this old (docs/security/key-management.md: at least yearly). */
export const DEK_MAX_AGE_DAYS = 365;
/** In a planned change (./sealingChange.ts) the daily job wraps this many data keys again a run, no more. */
export const REWRAP_PER_RUN = 200;
/** A retired DEK is deleted no sooner than this after its retirement (a request that sealed under it just before has long ended). */
export const DEK_RETIRED_GRACE_MS = 86_400_000;

/** The company's data key cannot be used (missing, its wrapping does not open, or its KEK is gone): nothing opens or is sealed. */
export class DekUnavailable extends SealError {
  constructor(message: string) { super(message); this.name = "DekUnavailable"; }
}
/** A sealing key of this cloud's own is not here (unset, exchanged, taken away too early, or set to something that is no key). What it wrapped is whole, and opens once it is back. */
export class SealingKeyAway extends DekUnavailable {
  constructor(message: string) { super(message); this.name = "SealingKeyAway"; }
}
/** No new data key is made while the database names one wrapped by a key this cloud does not have (foreignSealingKeys). */
export class SealingKeyMismatch extends SealingKeyAway {
  constructor(message: string) { super(message); this.name = "SealingKeyMismatch"; }
}
/** The data key was wrapped by a key the operator declared lost for good (PURSER_SEALING_KEYS_LOST): what it sealed does not open. */
export class DekLost extends DekUnavailable {
  constructor(message: string) { super(message); this.name = "DekLost"; }
}

/** The company has no data key with the id a value names (deleted, or another company's or purpose's value): it does not open here. */
export class DekGone extends DekUnavailable {
  constructor(message: string) { super(message); this.name = "DekGone"; }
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
const wrapAadPq = (r: Pick<DekRow, "tenant_id" | "purpose" | "id" | "version">, kid: string) => enc.encode(`purser.dek-wrap/v2|${r.tenant_id}|${r.purpose}|${r.id}|${r.version}|${kid}`);

// --- The post-quantum layer's key (the Worker secret PURSER_DEK_PQ_KEY, and its previous one during a rotation) -----

interface PqKek { kid: string; publicKey: Uint8Array; secretKey: Uint8Array }
interface PqKeys { current: PqKek; previous: PqKek | null; planned: boolean; refused: string | null }
let pqSeeds: { current: Uint8Array; previous: Uint8Array | null; next: Uint8Array | null; nextId: string | null; nextRefused: string | null } | null = null;
let pqKeys: PqKeys | null = null;
/** A PQ key that is set but unusable: what fails is only what needs it (never every request). */
let pqBroken: string | null = null;
/** PURSER_DEK_CLASSICAL_REFUSED: no w1 wrapping is read or written for any company (the anchor outside the database). */
let classicalRefused = false;

function seedOf(b64: string | null | undefined, name: string): Uint8Array | null {
  if (!b64 || !b64.trim()) return null;
  let raw: Uint8Array;
  try { raw = fromB64(b64.trim()); } catch { throw new Error(`${name} is not base64`); }
  if (raw.byteLength !== 32) throw new Error(`${name} must be 32 random bytes in base64 (openssl rand -base64 32), not ${raw.byteLength} bytes`);
  return raw;
}

/**
 * The post-quantum layer's key for this isolate (the Worker's PURSER_DEK_PQ_KEY), and the one before it during its
 * rotation. One that is not 32 bytes of base64 is logged and fails closed where it is needed; this never throws.
 */
export function useDekPqKey(b64: string | null | undefined, previous: string | null = null, planned: { next: string | null; nextId: string | null } = { next: null, nextId: null }): void {
  pqKeys = null;
  try {
    const current = seedOf(b64, "PURSER_DEK_PQ_KEY");
    // A next key that does not read never harms the one in use: it is only not used, and said (pqKeysOf).
    let next: Uint8Array | null = null, nextRefused: string | null = null;
    try { next = seedOf(planned.next, "PURSER_DEK_PQ_KEY_NEXT"); } catch { nextRefused = NEXT_REFUSED.unread; }
    pqSeeds = current ? { current, previous: seedOf(previous, "PURSER_DEK_PQ_KEY_PREVIOUS"), next, nextId: planned.nextId?.trim() || null, nextRefused } : null;
    pqBroken = null;
  } catch (e) {
    pqSeeds = null;
    pqBroken = e instanceof Error ? e.message : "PURSER_DEK_PQ_KEY is unusable";
    logEvent("error", "dek_pq_key_unusable", { reason: pqBroken });
  }
}

/** The Worker setting PURSER_DEK_CLASSICAL_REFUSED ("1"): from then on no classical-only (w1) wrapping, for any company. */
export function useDekClassicalRefused(on: boolean): void {
  classicalRefused = on;
}

let lostKeys: ReadonlySet<string> = new Set();
let lostSetting = ""; // read once per value: the Worker sets it on every request
/**
 * The Worker setting PURSER_SEALING_KEYS_LOST: the ids (as the alarm and tenant_deks.kek_id give them, comma separated) of
 * sealing keys the operator declares lost for good. Only this lets a new data key be made beside those a missing key
 * wrapped. A key this cloud has is never lost, whatever it says.
 */
export function useLostSealingKeys(ids: string | null | undefined): void {
  if ((ids ?? "") === lostSetting) return;
  lostSetting = ids ?? "";
  const named = lostSetting.split(",").map((x) => x.trim()).filter(Boolean);
  const read = named.filter((x) => /^[A-Za-z0-9_-]{8}$/.test(x));
  if (read.length !== named.length) logEvent("error", "sealing_keys_lost_not_read", { setting: "PURSER_SEALING_KEYS_LOST", ignored: named.length - read.length });
  lostKeys = new Set(read);
}

/** Whether new DEKs are wrapped hybrid here (the PQ key is set and usable). */
export const dekPqReady = (): boolean => pqSeeds !== null;
/** Whether this cloud refuses every classical-only wrapping (PURSER_DEK_CLASSICAL_REFUSED). */
export const dekClassicalRefused = (): boolean => classicalRefused;

async function pqKeysOf(): Promise<PqKeys | null> {
  if (pqBroken) throw new SealingKeyAway(`no data key is wrapped or opened hybrid here: ${pqBroken}`);
  if (!pqSeeds) return null;
  const seeds = pqSeeds;
  if (pqKeys) return pqKeys;
  const of = async (seed: Uint8Array): Promise<PqKek> => { const k = xwingKeygen(seed); return { kid: (await sha256Hex(k.publicKey)).slice(0, 8), publicKey: k.publicKey, secretKey: k.secretKey }; };
  let keys: PqKeys = { current: await of(seeds.current), previous: seeds.previous ? await of(seeds.previous) : null, planned: false, refused: seeds.nextRefused };
  if (seeds.next) {
    // As OAUTH_TOKEN_KEY_NEXT (./sealed.ts plannedKeyring): used only when it is the key whose id the owner made, and no other rotation is open.
    const next = await of(seeds.next);
    if (next.kid !== keys.current.kid) {
      const refused = next.kid !== seeds.nextId ? NEXT_REFUSED.id : keys.previous ? NEXT_REFUSED.previous : null;
      keys = refused ? { ...keys, refused } : { current: next, previous: keys.current, planned: true, refused: null };
    }
  }
  if (keys.refused) logEvent("error", "sealing_key_next_not_used", { setting: "PURSER_DEK_PQ_KEY_NEXT", why: keys.refused });
  if (pqSeeds === seeds) pqKeys = keys; // not where another key was set meanwhile
  return keys;
}

/** The post-quantum keys' public ids as they stand, for the report of a planned change (./sealingChange.ts); null without one. */
export async function dekPqIds(): Promise<{ current: string; previous: string | null; planned: boolean; refused: string | null } | null> {
  const k = await pqKeysOf();
  return k && { current: k.current.kid, previous: k.previous?.kid ?? null, planned: k.planned, refused: k.refused };
}
/** The public id of a post-quantum key (32 bytes, base64), as PURSER_DEK_PQ_KEY_NEXT_ID names it. X-Wing must be loaded. */
export async function dekPqKeyId(b64: string): Promise<string> {
  const seed = seedOf(b64, "the key");
  if (!seed) throw new Error("the key is empty");
  return (await sha256Hex(xwingKeygen(seed).publicKey)).slice(0, 8);
}

/** The PQ layer's key id of a w2 wrapping, or null for any other. */
export const pqKidOf = (wrapped: string): string | null => (wrapped.startsWith(`${WRAP_PQ}.`) ? wrapped.split(".")[1] ?? null : null);

/** The AES-256-GCM key of the inner layer: HKDF-SHA256 over X-Wing's shared secret, bound to the DEK and the PQ key. */
async function innerKey(sharedSecret: Uint8Array, aad: Uint8Array): Promise<CryptoKey> {
  const ikm = await crypto.subtle.importKey("raw", new Uint8Array(sharedSecret), "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: enc.encode("purser.dek-wrap/v2"), info: new Uint8Array(aad) }, ikm, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

// --- Which companies are hybrid (no downgrade) -----------------------------------------------------------------------

/** Also in cloud/migrations/0033_cloud_pq.sql and 0001_init.sql, for a database made before. */
export const TENANT_PQ_POLICY_TABLE = "CREATE TABLE IF NOT EXISTS tenant_pq_policy (tenant_id TEXT NOT NULL, id TEXT NOT NULL, deks_hybrid_at TEXT NOT NULL, set_by TEXT NOT NULL, PRIMARY KEY (tenant_id, id))";
const policyTable = oncePerDb([TENANT_PQ_POLICY_TABLE]);

/** Since when the company's data keys are all hybrid (no classical-only wrapping opens for it), or null. */
export async function dekHybridSince(sql: Sql, tenantId: string): Promise<string | null> {
  await policyTable(sql);
  return (await sql.first<{ deks_hybrid_at: string }>("SELECT deks_hybrid_at FROM tenant_pq_policy WHERE tenant_id = ? AND id = 'main'", [company(tenantId)]))?.deks_hybrid_at ?? null;
}

/** Marks the company hybrid once it has data keys and none is wrapped classically only. Never unmarks. */
async function markIfHybrid(sql: Sql, tenantId: string, by: string, now = new Date()): Promise<boolean> {
  const n = await sql.first<{ all: number; classical: number }>(`SELECT COUNT(*) AS "all", SUM(CASE WHEN wrapped LIKE 'w1.%' THEN 1 ELSE 0 END) AS classical FROM tenant_deks WHERE tenant_id = ?`, [tenantId]);
  if (!n || !n.all || (n.classical ?? 0) > 0) return false;
  await policyTable(sql);
  const r = await sql.run("INSERT INTO tenant_pq_policy (tenant_id, id, deks_hybrid_at, set_by) VALUES (?, 'main', ?, ?) ON CONFLICT(tenant_id, id) DO NOTHING", [tenantId, now.toISOString(), by]);
  if (r.changes) logEvent("info", "tenant_dek_hybrid", { tenant: tenantId, by });
  return r.changes === 1;
}

/** The company's data keys by wrapping, for GET /v1/pq: how many hybrid (w2) and classical-only (w1), and the mark. */
export async function dekWrapState(sql: Sql, tenantId: string): Promise<{ hybrid: number; classical: number; hybrid_since: string | null; pq_key: boolean }> {
  const rows = await sql.all<{ wrapped: string }>("SELECT wrapped FROM tenant_deks WHERE tenant_id = ?", [company(tenantId)]);
  const hybrid = rows.filter((r) => r.wrapped.startsWith(`${WRAP_PQ}.`)).length;
  return { hybrid, classical: rows.length - hybrid, hybrid_since: await dekHybridSince(sql, tenantId), pq_key: dekPqReady() };
}
const valueAad = (tenantId: string, purpose: SealPurpose, dekId: string, aad: string) => enc.encode(`purser.dek/v4|${tenantId}|${purpose}|${dekId}|${aad}`);

function company(tenantId: string): string {
  if (!TENANT.test(tenantId)) throw new SealError("not a company id");
  return tenantId;
}

/** w1: AES-256-GCM under the KEK's wrap subkey alone (classical only; what every DEK was before 12 Dec 2026). */
async function wrapClassical(kek: KeyEntry, raw: Uint8Array<ArrayBuffer>, r: Pick<DekRow, "tenant_id" | "purpose" | "id" | "version">): Promise<string> {
  const iv = secureRandomBytes(12);
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: wrapAad(r) }, kek.wrap, raw));
  return `${WRAP}.${toB64u(iv)}.${toB64u(ct)}`;
}

/** w2: inside, AES-256-GCM under X-Wing's fresh shared secret (HKDF); outside, AES-256-GCM under the KEK's wrap subkey. */
async function wrapHybrid(kek: KeyEntry, pq: PqKek, raw: Uint8Array<ArrayBuffer>, r: Pick<DekRow, "tenant_id" | "purpose" | "id" | "version">): Promise<string> {
  const aad = wrapAadPq(r, pq.kid);
  const { enc: kemCt, sharedSecret } = xwingEncap(pq.publicKey, secureRandomBytes(64));
  const iv1 = secureRandomBytes(12), iv2 = secureRandomBytes(12);
  let inner: Uint8Array<ArrayBuffer>;
  try { inner = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: iv1, additionalData: aad }, await innerKey(sharedSecret, aad), raw)); } finally { sharedSecret.fill(0); }
  const outer = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: iv2, additionalData: aad }, kek.wrap, inner));
  return `${WRAP_PQ}.${pq.kid}.${toB64u(kemCt)}.${toB64u(iv1)}.${toB64u(iv2)}.${toB64u(outer)}`;
}

/** A DEK's wrapping under the current keys: hybrid when the PQ key is set; classical only otherwise, refused for a hybrid company. */
async function wrap(sql: Sql, kek: KeyEntry, raw: Uint8Array<ArrayBuffer>, r: Pick<DekRow, "tenant_id" | "purpose" | "id" | "version">): Promise<string> {
  const pq = await pqKeysOf();
  if (pq) return wrapHybrid(kek, pq.current, raw, r);
  if (classicalRefused) throw new SealingKeyAway("this cloud refuses classical-only data keys (PURSER_DEK_CLASSICAL_REFUSED) and has no post-quantum key (PURSER_DEK_PQ_KEY): no data key is wrapped");
  const since = await dekHybridSince(sql, r.tenant_id);
  if (since) throw new SealingKeyAway(`this company's data keys are hybrid post-quantum since ${since}, and this cloud has no post-quantum key (PURSER_DEK_PQ_KEY): no data key is wrapped classically only for it`);
  return wrapClassical(kek, raw, r);
}

/** The KEK entry that wrapped a DEK: the current secret, or the previous one during a rotation; none: DekUnavailable. */
function kekOf(ring: SealKeyring, r: DekRow): KeyEntry {
  if (r.kek_id === ring.current.id) return ring.current;
  if (ring.previous && r.kek_id === ring.previous.id) return ring.previous;
  if (lostKeys.has(r.kek_id)) throw new DekLost("the company's data key was wrapped by a sealing key declared lost (PURSER_SEALING_KEYS_LOST): what it sealed does not open");
  throw new SealingKeyAway("the company's data key was wrapped by a key this cloud no longer has (set OAUTH_TOKEN_KEY_PREVIOUS during a rotation)");
}
const pqAway = (kid: string): DekUnavailable => (lostKeys.has(kid)
  ? new DekLost(`the company's data key was wrapped under post-quantum key ${kid}, declared lost (PURSER_SEALING_KEYS_LOST): what it sealed does not open`)
  : new SealingKeyAway(`the company's data key is wrapped under post-quantum key ${kid}, which this cloud does not have (set PURSER_DEK_PQ_KEY, and PURSER_DEK_PQ_KEY_PREVIOUS during its rotation)`));

/**
 * The ids of sealing keys that wrapped a stored data key, of any company, and are neither the current nor the previous
 * secret here (nor, with a post-quantum key set, that one or its previous), without those declared lost. Not empty: this
 * cloud was given another secret than the one its data was sealed with, by mistake or by a rotation that forgot the
 * previous one. What it sealed now under new data keys would be gone once the right secret is put back, so none is made
 * (newRow) and no older plain file is encrypted (./sealedFiles.ts seal, ./engine/fileKey.ts). Read of every company's rows
 * at once, and only the keys' public ids: whether the secret is the right one is a question about this cloud, not a company.
 * With no data key stored at all there is nothing to compare with.
 */
export async function foreignSealingKeys(sql: Sql, ring: SealKeyring): Promise<string[]> {
  const pq = await pqKeysOf();
  const rows = await sql.all<{ kek_id: string; pq_kid: string | null }>("SELECT DISTINCT kek_id, CASE WHEN wrapped LIKE 'w2.%' THEN substr(wrapped, 4, 8) END AS pq_kid FROM tenant_deks");
  const out = new Set<string>();
  for (const r of rows) {
    if (r.kek_id !== ring.current.id && r.kek_id !== ring.previous?.id) out.add(r.kek_id);
    if (pq && r.pq_kid && r.pq_kid !== pq.current.kid && r.pq_kid !== pq.previous?.kid) out.add(r.pq_kid);
  }
  return [...out].filter((id) => !lostKeys.has(id)).sort();
}

/** The operator told: an error in the log each time, and an alarm when it is new, then once a day (./securityLog.ts recordFinding). */
export async function raiseSealingKeyMismatch(sql: Sql, ring: SealKeyring, missing: string[], now = new Date()): Promise<void> {
  const ids = { missing: missing.join(","), current: ring.current.id, previous: ring.previous?.id ?? null };
  logEvent("error", "sealing_key_mismatch", { ...ids, do: "put the secret back that was exchanged (as OAUTH_TOKEN_KEY, or OAUTH_TOKEN_KEY_PREVIOUS in a rotation); docs/security/key-management.md, The sealing key" });
  await recordFinding(sql, { tenant: "platform", what: "sealing_key_mismatch", key: ids, event: { kind: "integrity.alarm", actor: "purser", detail: { what: "sealing_key_mismatch", ...ids } } }, now);
}

/** The DEK's raw bytes (the caller zeroes them): only to import it or wrap it again. A w1 wrapping of a hybrid company is refused. */
async function unwrapRaw(sql: Sql, ring: SealKeyring, r: DekRow): Promise<Uint8Array<ArrayBuffer>> {
  const kek = kekOf(ring, r);
  const parts = r.wrapped.split(".");
  let raw: Uint8Array<ArrayBuffer>;
  if (parts[0] === WRAP) {
    const [, iv, ct, extra] = parts;
    if (!iv || !ct || extra !== undefined) throw new DekUnavailable("the company's data key is not stored in a form this cloud reads");
    if (classicalRefused) {
      logEvent("error", "tenant_dek_downgrade_refused", { tenant: r.tenant_id, purpose: r.purpose, dek: r.id, by: "PURSER_DEK_CLASSICAL_REFUSED" });
      throw new DekUnavailable("the company's data key is wrapped classically only, and this cloud refuses every classical-only wrapping (PURSER_DEK_CLASSICAL_REFUSED): refused (no downgrade)");
    }
    const since = await dekHybridSince(sql, r.tenant_id);
    if (since) {
      logEvent("error", "tenant_dek_downgrade_refused", { tenant: r.tenant_id, purpose: r.purpose, dek: r.id });
      throw new DekUnavailable(`the company's data key is wrapped classically only, but its data keys are hybrid post-quantum since ${since}: refused (no downgrade)`);
    }
    try {
      raw = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromB64(iv), additionalData: wrapAad(r) }, kek.wrap, fromB64(ct)));
    } catch {
      throw new DekUnavailable("the company's data key does not unwrap (tampered, or another company's or purpose's)");
    }
  } else if (parts[0] === WRAP_PQ) {
    const [, kid, kemCt, iv1, iv2, ct, extra] = parts;
    if (!kid || !kemCt || !iv1 || !iv2 || !ct || extra !== undefined) throw new DekUnavailable("the company's data key is not stored in a form this cloud reads");
    const keys = await pqKeysOf();
    const pq = keys?.current.kid === kid ? keys.current : keys?.previous?.kid === kid ? keys.previous : null;
    if (!pq) throw pqAway(kid);
    const aad = wrapAadPq(r, kid);
    try {
      const inner = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromB64(iv2), additionalData: aad }, kek.wrap, fromB64(ct)));
      const ss = xwingDecap(fromB64(kemCt), pq.secretKey);
      try { raw = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromB64(iv1), additionalData: aad }, await innerKey(ss, aad), inner)); } finally { ss.fill(0); inner.fill(0); }
    } catch {
      throw new DekUnavailable("the company's data key does not unwrap (tampered, or another company's or purpose's)");
    }
  } else {
    throw new DekUnavailable("the company's data key is not stored in a form this cloud reads");
  }
  if (raw.byteLength !== 32) { raw.fill(0); throw new DekUnavailable("the company's data key is not 32 bytes"); }
  return raw;
}

// Unwrapped DEKs of this isolate, non-extractable, by everything that names them (a new wrapping or KEK is a new entry).
// Used only after the KEK that wrapped the DEK is found in the keyring, and only for a row read from the database now:
// a DEK deleted, re-wrapped or wrapped under a KEK no longer configured is never opened from here.
const MAX_KEPT = 512;
const kept = new Map<string, CryptoKey>();

async function dekKey(sql: Sql, ring: SealKeyring, r: DekRow): Promise<CryptoKey> {
  kekOf(ring, r);
  // A classical-only wrapping is checked against the company's mark on every use, kept or not (no downgrade).
  if (r.wrapped.startsWith(`${WRAP}.`) && kept.has(`${r.tenant_id}|${r.purpose}|${r.id}|${r.version}|${r.kek_id}|${r.wrapped}`)) {
    if (classicalRefused) throw new DekUnavailable("the company's data key is wrapped classically only, and this cloud refuses every classical-only wrapping (PURSER_DEK_CLASSICAL_REFUSED): refused (no downgrade)");
    const since = await dekHybridSince(sql, r.tenant_id);
    if (since) throw new DekUnavailable(`the company's data key is wrapped classically only, but its data keys are hybrid post-quantum since ${since}: refused (no downgrade)`);
  }
  // A hybrid wrapping opens only while this cloud has its post-quantum key, kept or not (as the KEK, kekOf above).
  const kid = pqKidOf(r.wrapped);
  if (kid !== null) {
    const keys = await pqKeysOf();
    if (!keys || (keys.current.kid !== kid && keys.previous?.kid !== kid)) throw pqAway(kid);
  }
  const k = `${r.tenant_id}|${r.purpose}|${r.id}|${r.version}|${r.kek_id}|${r.wrapped}`;
  const had = kept.get(k);
  if (had) return had;
  const raw = await unwrapRaw(sql, ring, r);
  let key: CryptoKey;
  try { key = await crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["encrypt", "decrypt"]); } finally { raw.fill(0); }
  kept.set(k, key);
  await noteSealingKeyUse(sql, r.tenant_id, r.kek_id);
  while (kept.size > MAX_KEPT) kept.delete(kept.keys().next().value!);
  return key;
}

const activeRow = (sql: Sql, tenantId: string, purpose: SealPurpose) =>
  sql.first<DekRow>(`SELECT ${COLS} FROM tenant_deks WHERE tenant_id = ? AND purpose = ? AND state = 'active'`, [tenantId, purpose]);
const rowById = (sql: Sql, tenantId: string, id: string) =>
  sql.first<DekRow>(`SELECT ${COLS} FROM tenant_deks WHERE tenant_id = ? AND id = ?`, [tenantId, id]);

/** A new DEK row (its next version), wrapped under the current KEK; the raw key never leaves this function. Refused (SealingKeyMismatch) while the database names a sealing key this cloud does not have. */
async function newRow(sql: Sql, ring: SealKeyring, tenantId: string, purpose: SealPurpose, now: Date): Promise<DekRow> {
  const missing = await foreignSealingKeys(sql, ring);
  if (missing.length) {
    await raiseSealingKeyMismatch(sql, ring, missing, now);
    throw new SealingKeyMismatch("this cloud's sealing key is not the one its data was sealed with: no new data key is made and nothing was stored, until that key is back (OAUTH_TOKEN_KEY, or OAUTH_TOKEN_KEY_PREVIOUS during a rotation)");
  }
  const last = await sql.first<{ v: number | null }>("SELECT MAX(version) AS v FROM tenant_deks WHERE tenant_id = ? AND purpose = ?", [tenantId, purpose]);
  const r = { tenant_id: tenantId, id: toB64u(secureRandomBytes(6)), purpose, version: (last?.v ?? 0) + 1 };
  const raw = secureRandomBytes(32);
  let wrapped: string;
  try { wrapped = await wrap(sql, ring.current, raw, r); } finally { raw.fill(0); }
  return { ...r, wrapped, kek_id: ring.current.id, state: "active", created_at: now.toISOString(), retired_at: null };
}

const insertOf = (r: DekRow) => ({
  sql: "INSERT INTO tenant_deks (tenant_id, id, purpose, version, wrapped, kek_id, state, created_at, retired_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
  params: [r.tenant_id, r.id, r.purpose, r.version, r.wrapped, r.kek_id, r.state, r.created_at, r.retired_at],
});

/** Whether the DEK was wrapped by a key declared lost, and not one this cloud has. */
async function isLost(ring: SealKeyring, r: DekRow): Promise<boolean> {
  if (!lostKeys.size) return false;
  if (r.kek_id !== ring.current.id && r.kek_id !== ring.previous?.id && lostKeys.has(r.kek_id)) return true;
  const kid = pqKidOf(r.wrapped), pq = await pqKeysOf();
  return kid !== null && kid !== pq?.current.kid && kid !== pq?.previous?.kid && lostKeys.has(kid);
}

/**
 * Marks a data key replaced because its sealing key was declared lost: the daily job never deletes it, also once that key is
 * found and it is wrapped again like any other. What it wrapped may stand where no query sees it: an engine's old file key is
 * in the engine's own object (./engine/fileKey.ts). It goes with the company (cloud/src/privacy.ts).
 */
const lostMark = (tenantId: string, id: string, now: Date) => ({ sql: "UPDATE tenant_deks SET lost_at = COALESCE(lost_at, ?) WHERE tenant_id = ? AND id = ?", params: [now.toISOString(), tenantId, id] });
/** lostMark for the data key a value names (v4); a value that names none of the company's: SealError. */
export async function keepLostDek(sql: Sql, tenantId: string, sealed: string, now: Date): Promise<void> {
  const id = dekIdOf(sealed), m = lostMark(company(tenantId), id ?? "", now);
  if (!id || (await sql.run(m.sql, m.params)).changes !== 1) throw new SealError("the data key of a value declared lost is not in the database: it is left as it is");
}

const retire = (tenantId: string, id: string, now: Date) => ({ sql: "UPDATE tenant_deks SET state = 'retired', retired_at = ? WHERE tenant_id = ? AND id = ? AND state = 'active'", params: [now.toISOString(), tenantId, id] });

/** The company's active DEK for the purpose, made on first use, or in the place of one whose key was declared lost (kept, retired); two requests making it at once both end with the one stored. */
async function activeDek(sql: Sql, ring: SealKeyring, tenantId: string, purpose: SealPurpose): Promise<DekRow> {
  const cur = await activeRow(sql, tenantId, purpose);
  if (cur && !(await isLost(ring, cur))) return cur;
  const r = await newRow(sql, ring, tenantId, purpose, new Date());
  try {
    const i = insertOf(r);
    if (cur) {
      await sql.batch([retire(tenantId, cur.id, new Date()), lostMark(tenantId, cur.id, new Date()), i]);
      logEvent("error", "tenant_dek_replaced_after_loss", { tenant: tenantId, purpose, lost: cur.id, kek_id: cur.kek_id });
    } else await sql.run(i.sql, i.params);
    logEvent("info", "tenant_dek_created", { tenant: tenantId, purpose, dek: r.id, version: r.version, wrap: r.wrapped.slice(0, 2) });
    return r;
  } catch (e) {
    const won = await activeRow(sql, tenantId, purpose);
    if (won && won.id !== cur?.id) return won;
    throw e;
  }
}

/** Seals `plain` under the company's DEK for the purpose: v4.<dek id>.<iv>.<ct>. A DEK that cannot be used: DekUnavailable. */
export async function sealUnderDek(sql: Sql, ring: SealKeyring, tenantId: string, purpose: SealPurpose, plain: string, aad: string): Promise<string> {
  formatAllowed(V4);
  const dek = await activeDek(sql, ring, company(tenantId), purpose);
  const key = await dekKey(sql, ring, dek);
  await upgradeOnRead(sql, ring, dek);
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
  if (!row || row.purpose !== purpose) throw new DekGone("no data key of this company opens this value (deleted, another company's or another purpose's)");
  const key = await dekKey(sql, ring, row);
  let plain: string;
  try {
    plain = new TextDecoder().decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromB64(iv), additionalData: valueAad(tenantId, purpose, id, aad) }, key, fromB64(ct)));
  } catch {
    throw new SealError("a sealed value does not open for this company, purpose and field");
  }
  await upgradeOnRead(sql, ring, row);
  return plain;
}

/** A new wrapping is written only once it opened again to the same key: a wrapping that would not open never replaces one that does. */
async function opensAgain(sql: Sql, ring: SealKeyring, r: DekRow, wrapped: string, raw: Uint8Array): Promise<void> {
  const back = await unwrapRaw(sql, ring, { ...r, wrapped, kek_id: ring.current.id });
  let diff = 0;
  for (let i = 0; i < 32; i++) diff |= back[i]! ^ raw[i]!;
  back.fill(0);
  if (diff !== 0) throw new DekUnavailable("the company's data key wrapped again does not open to the same key: the stored one stays");
}

/**
 * Re-wrapped on read: a DEK this cloud just used, still wrapped classically only (w1), or hybrid under a previous PQ
 * key, is wrapped again hybrid under the current one, written only if its row still holds what was read (the daily
 * job marks the company). Best effort: the request it rides on is never failed by it.
 */
async function upgradeOnRead(sql: Sql, ring: SealKeyring, r: DekRow): Promise<void> {
  try {
    const pq = await pqKeysOf();
    if (!pq || pqKidOf(r.wrapped) === pq.current.kid) return;
    await rewrapOne(sql, ring, r, pq.current);
  } catch (e) {
    logEvent("warn", "tenant_dek_upgrade_waits", { tenant: r.tenant_id, purpose: r.purpose, dek: r.id, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" });
  }
}

/** One DEK unwrapped and wrapped again hybrid under the current KEK and PQ key, if its row is unchanged; true when written. */
async function rewrapOne(sql: Sql, ring: SealKeyring, r: DekRow, pq: PqKek): Promise<boolean> {
  const raw = await unwrapRaw(sql, ring, r);
  let wrapped: string;
  try { wrapped = await wrapHybrid(ring.current, pq, raw, r); await opensAgain(sql, ring, r, wrapped, raw); } finally { raw.fill(0); }
  return (await sql.run("UPDATE tenant_deks SET wrapped = ?, kek_id = ? WHERE tenant_id = ? AND id = ? AND wrapped = ?", [wrapped, ring.current.id, r.tenant_id, r.id, r.wrapped])).changes === 1;
}

/**
 * The daily job's sweep to the hybrid wrap: every DEK wrapped classically only (w1), or hybrid under a PQ key that is
 * not the current one, is wrapped again hybrid under the current keys; each company left with no w1 DEK is marked
 * hybrid, and its active DEKs rotated (rotated: how many), so that what it seals from now on is under a DEK that never
 * had a classical-only wrapping (the caller then runs resealAll). Nothing without the PQ key. unopenable: DEKs that do
 * not unwrap (each logged). classical_left: w1 DEKs still stored after the run, for every company: 0 is when the owner
 * may set PURSER_DEK_CLASSICAL_REFUSED.
 */
export async function hybridWrapDeks(sql: Sql, ring: SealKeyring, now = new Date()): Promise<{ wrapped: number; left: number; unopenable: number; marked: number; rotated: number; classical_left: number }> {
  const out = { wrapped: 0, left: 0, unopenable: 0, marked: 0, rotated: 0, classical_left: 0 };
  const pq = await pqKeysOf();
  if (!pq) return out;
  // A planned change moves nothing while the database names a key this cloud does not have, and few at a time.
  const stopped = pq.planned && (await foreignSealingKeys(sql, ring)).length > 0;
  const rows = await sql.all<DekRow>(`SELECT ${COLS} FROM tenant_deks WHERE wrapped NOT LIKE ?`, [`${WRAP_PQ}.${pq.current.kid}.%`]);
  const companies = new Set<string>();
  for (const r of rows) {
    companies.add(r.tenant_id);
    if (await isLost(ring, r)) continue;
    if (stopped || (pq.planned && out.wrapped >= REWRAP_PER_RUN)) { out.left++; continue; }
    let done: boolean;
    try { done = await rewrapOne(sql, ring, r, pq.current); } catch {
      out.unopenable++;
      logEvent("error", "tenant_dek_unwrappable", { tenant: r.tenant_id, purpose: r.purpose, dek: r.id, kek_id: r.kek_id });
      continue;
    }
    if (done) out.wrapped++;
    else out.left++;
  }
  // A company whose DEKs were all hybrid already (made after the key was set) is marked too.
  for (const t of (await sql.all<{ tenant_id: string }>(`SELECT DISTINCT tenant_id FROM tenant_deks WHERE wrapped LIKE ?`, [`${WRAP_PQ}.%`]))) companies.add(t.tenant_id);
  for (const t of companies) {
    if (!(await markIfHybrid(sql, t, "sweep", now))) continue;
    out.marked++;
    for (const d of await sql.all<Pick<DekRow, "purpose">>("SELECT purpose FROM tenant_deks WHERE tenant_id = ? AND state = 'active'", [t])) {
      try { await rotateTenantDek(sql, ring, t, d.purpose, now); out.rotated++; } catch (e) {
        logEvent("warn", "tenant_dek_rotation_waits", { tenant: t, purpose: d.purpose, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" });
      }
    }
  }
  out.classical_left = (await sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM tenant_deks WHERE wrapped LIKE ?", [`${WRAP}.%`]))?.n ?? 0;
  return out;
}

/**
 * Opens a value sealed under this cloud's keys: v4 with the company's DEK; v1/v2 (sealed under the single key before
 * the DEKs) with the keyring, current secret then previous (./sealed.ts unsealWith).
 */
export async function openPlatform(sql: Sql, ring: SealKeyring, tenantId: string, purpose: SealPurpose, sealed: string, aad: string): Promise<string> {
  if (isDekSealed(sealed)) return openUnderDek(sql, ring, tenantId, purpose, sealed, aad);
  if (purpose === "documents") throw new SealError("a file's key is sealed under the company's data key only");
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
    ...(cur ? [retire(tenantId, cur.id, now)] : []),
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
  // A planned change moves nothing while the database names a key this cloud does not have, and few at a time.
  const missing = ring.planned ? await foreignSealingKeys(sql, ring) : [];
  if (missing.length) await raiseSealingKeyMismatch(sql, ring, missing);
  const rows = await sql.all<DekRow>(`SELECT ${COLS} FROM tenant_deks WHERE kek_id <> ?`, [ring.current.id]);
  for (const r of rows) {
    if (await isLost(ring, r)) continue; // declared lost: nothing of it waits, and no rotation waits for it
    if (missing.length || (ring.planned && out.rewrapped >= REWRAP_PER_RUN)) { out.left++; continue; }
    let raw: Uint8Array<ArrayBuffer>;
    try { raw = await unwrapRaw(sql, ring, r); } catch {
      out.unopenable++;
      logEvent("error", "tenant_dek_unwrappable", { tenant: r.tenant_id, purpose: r.purpose, dek: r.id, kek_id: r.kek_id });
      continue;
    }
    let wrapped: string;
    try { wrapped = await wrap(sql, ring.current, raw, r); await opensAgain(sql, ring, r, wrapped, raw); } catch {
      out.unopenable++;
      logEvent("error", "tenant_dek_unwrappable", { tenant: r.tenant_id, purpose: r.purpose, dek: r.id, kek_id: r.kek_id });
      continue;
    } finally { raw.fill(0); }
    const changed = (await sql.run("UPDATE tenant_deks SET wrapped = ?, kek_id = ? WHERE tenant_id = ? AND id = ? AND wrapped = ?", [wrapped, ring.current.id, r.tenant_id, r.id, r.wrapped])).changes;
    if (changed) out.rewrapped++;
    else out.left++;
  }
  return out;
}

/**
 * Deletes each retired DEK retired more than DEK_RETIRED_GRACE_MS ago that no stored value names (`inUse`: "<tenant
 * id>|<dek id>" of every v4 value the daily job saw, after it sealed what it could again), but none that was replaced
 * after a loss (lostMark). Returns how many went.
 */
export async function destroyRetiredDeks(sql: Sql, inUse: ReadonlySet<string>, now: Date): Promise<number> {
  const before = new Date(now.getTime() - DEK_RETIRED_GRACE_MS).toISOString();
  const rows = await sql.all<Pick<DekRow, "tenant_id" | "id" | "purpose" | "kek_id" | "wrapped">>("SELECT tenant_id, id, purpose, kek_id, wrapped FROM tenant_deks WHERE state = 'retired' AND lost_at IS NULL AND retired_at < ?", [before]);
  let n = 0;
  for (const r of rows) {
    if (inUse.has(`${r.tenant_id}|${r.id}`)) continue;
    // Wrapped by a key declared lost: kept, so that what it sealed opens if the key is found after all.
    if (lostKeys.has(r.kek_id) || lostKeys.has(pqKidOf(r.wrapped) ?? "")) continue;
    // A data key of files (./sealedFiles.ts) still wraps a file's key, or the engine's: kept until the daily job wrapped it again.
    if (r.purpose === "documents" && (await sql.first<{ x: number }>("SELECT 1 AS x FROM sealed_files WHERE tenant_id = ? AND substr(wrapped, 1, ?) = ? UNION ALL SELECT 1 AS x FROM engine_file_keys WHERE tenant_id = ? AND substr(wrapped, 1, ?) = ? LIMIT 1",
      [r.tenant_id, `v4.${r.id}.`.length, `v4.${r.id}.`, r.tenant_id, `v4.${r.id}.`.length, `v4.${r.id}.`]))) continue;
    const gone = (await sql.run("DELETE FROM tenant_deks WHERE tenant_id = ? AND id = ? AND state = 'retired'", [r.tenant_id, r.id])).changes;
    if (gone) { n++; logEvent("info", "tenant_dek_destroyed", { tenant: r.tenant_id, purpose: r.purpose, dek: r.id }); }
  }
  return n;
}
