// A company's own key (docs/security/byok.md): Settings, Security, "Your own key". An owner names a key in the
// company's AWS KMS or Google Cloud KMS; from then on every secret Purser Cloud keeps for the company (OAuth tokens,
// webhook secret, alert targets, chat hooks, evidence sink credentials) is sealed in the v3 format (./envelope.ts):
// a fresh data key per value, wrapped by that key, bound to the company and the value's purpose. Purser holds no key
// that opens them; the company can take that away at any time in its KMS (crypto-shredding), and Purser then refuses
// cleanly: the value is not used, each refusal names the company's key, nothing falls back to Purser's own key.
//
// Two modes, both with the key in the company's KMS:
//   byok  an unwrapped data key may be kept, non-extractable, for a minute (fewer KMS calls; a revocation takes effect
//         within that minute);
//   hyok  nothing is kept beyond the request: every read asks the company's KMS (pair it with AWS KMS External Key
//         Store or Cloud EKM to keep the key outside the cloud provider too).
//
// No way back: once a company has its own key, switching to Purser's key is refused (byok_downgrade_refused), and once
// its values are all under its key (enforced_at) a value sealed under Purser's key, or a plain one, is refused when
// read: a row written behind Purser's back with a platform-sealed value does not open for that company.
//
// Since 22 Dec 2026 the keys of the company's files too (./sealedFiles.ts, purpose 'documents').
//
// Every query is scoped by the tenant id (./tenant.ts TenantDb). Which KMS this cloud can reach (Purser's own
// credentials there) is set by the Worker (useTenantKeys), as the sealing key is (./sealedFields.ts useFieldKey).

import { z } from "zod";
import { awsKmsKek, AWS_KEY_ARN } from "../../src/crypto/kek/awsKmsKek.js";
import { gcpKmsKek, GCP_KEY_NAME } from "../../src/crypto/kek/gcpKmsKek.js";
import { KekError, type Kek } from "../../src/crypto/kek/kek.js";
import { secureRandomHex } from "../../src/crypto/random.js";
import type { AwsCredentials, Fetch } from "../../src/crypto/signer/awsKms.js";
import { dekCache, EnvelopeError, isEnvelope, kekRefId, openEnvelope, sealEnvelope, type TenantKek } from "./envelope.js";
import { logEvent } from "./log.js";
import { SealError, SealFormatOff, type SealPurpose } from "./sealed.js";
import type { Sql } from "./store.js";
import { TenantDb } from "./tenant.js";

export type CustomerKeyMode = "byok" | "hyok";
export type KmsProvider = "aws-kms" | "gcp-kms";

export interface CustomerKeyRow {
  id: string; mode: CustomerKeyMode; provider: KmsProvider; key_ref: string; kref: string; enabled_at: string; enabled_by: string;
  enforced_at: string | null; checked_at: string | null; unavailable_since: string | null; last_error: string | null;
}

/** The company's key cannot be used now (revoked, access removed, deleted): the value stays sealed, nothing falls back. */
export class CustomerKeyUnavailable extends SealError {
  constructor(message: string) { super(message); this.name = "CustomerKeyUnavailable"; }
}
/** A value sealed under Purser's key (or plain) for a company whose values must all be under its own key. */
export class CustomerKeyDowngrade extends SealError {
  constructor(message: string) { super(message); this.name = "CustomerKeyDowngrade"; }
}
/** A setting refused: nothing changed. */
export class CustomerKeyRefused extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message); this.name = "CustomerKeyRefused"; }
}

/** How this cloud reaches companies' KMS: Purser's own credentials per provider (absent: that provider is not offered). */
export interface KmsAccess {
  aws?: { credentials: () => Promise<AwsCredentials>; endpoint?: (region: string) => string };
  gcp?: { accessToken: () => Promise<string>; endpoint?: string };
  fetch?: Fetch;
  now?: () => Date;
}

let store: { sql: Sql; access: KmsAccess } | null = null;
const cache = dekCache();

/**
 * The database and KMS access for this isolate: the Worker sets them on each start (./worker.ts); the test cloud
 * sets them too. Without them (no database at all) every company is on Purser's key, as before this feature.
 */
export function useTenantKeys(sql: Sql | null, access: KmsAccess = {}): void {
  store = sql ? { sql, access } : null;
}

/**
 * The database this isolate keeps companies' keys in: the setting here, and each company's data keys (./tenantDek.ts,
 * which ./sealedFields.ts seals under). Null without a database.
 */
export function tenantKeySql(): Sql | null {
  return store?.sql ?? null;
}

const TENANT = /^t_[A-Za-z0-9_-]{6,64}$/;

async function rowOf(tenantId: string): Promise<CustomerKeyRow | null> {
  if (!store || !TENANT.test(tenantId)) return null;
  try {
    return await new TenantDb(store.sql, tenantId).one<CustomerKeyRow>("tenant_keys", { id: "main" });
  } catch (e) {
    // A database made before the table existed (ensureSchema adds it on first use): no company has its own key there.
    if (e instanceof Error && /no such table/i.test(e.message)) return null;
    throw e;
  }
}

function kekOf(access: KmsAccess, provider: KmsProvider, keyRef: string): Kek | null {
  if (provider === "aws-kms" && access.aws) {
    const region = AWS_KEY_ARN.exec(keyRef)?.[1] ?? "";
    return awsKmsKek({ keyArn: keyRef, credentials: access.aws.credentials, ...(access.fetch ? { fetch: access.fetch } : {}), ...(access.now ? { now: access.now } : {}), ...(access.aws.endpoint ? { endpoint: access.aws.endpoint(region) } : {}) });
  }
  if (provider === "gcp-kms" && access.gcp) {
    return gcpKmsKek({ keyName: keyRef, accessToken: access.gcp.accessToken, ...(access.fetch ? { fetch: access.fetch } : {}), ...(access.gcp.endpoint ? { endpoint: access.gcp.endpoint } : {}) });
  }
  return null;
}

function tenantKek(row: CustomerKeyRow, tenantId: string, purpose: SealPurpose): TenantKek {
  const kek = store ? kekOf(store.access, row.provider, row.key_ref) : null;
  if (!kek) throw new CustomerKeyUnavailable(`this company's values are sealed under its own key in ${row.provider === "aws-kms" ? "AWS KMS" : "Google Cloud KMS"}, which this cloud cannot reach (no credentials for it are configured)`);
  return { kek, kref: row.kref, ctx: { tenantId, purpose }, cache: row.mode === "byok" ? cache : null };
}

/** Records that the company's key failed (once per day as a security event) or works again. Never throws. */
async function noteKeyState(tenantId: string, row: CustomerKeyRow, failure: EnvelopeError | null, now = new Date()): Promise<void> {
  if (!store) return;
  try {
    const db = new TenantDb(store.sql, tenantId);
    if (!failure) {
      if (row.unavailable_since) await db.change(db.update("tenant_keys", { id: "main" }, { unavailable_since: null, last_error: null, checked_at: now.toISOString() }));
      return;
    }
    const reason = failure.message.slice(0, 300);
    if (!row.unavailable_since || row.last_error !== reason) await db.change(db.update("tenant_keys", { id: "main" }, { unavailable_since: row.unavailable_since ?? now.toISOString(), last_error: reason }));
    logEvent("warn", "customer_key_unavailable", { tenant: tenantId, provider: row.provider, kref: row.kref, code: failure.kek ?? failure.code });
    const day = now.toISOString().slice(0, 10);
    await store.sql.run("INSERT OR IGNORE INTO security_events (tenant_id, id, at, kind, actor, detail_json) VALUES (?, ?, ?, ?, ?, ?)", [tenantId, `se_ckey_unavail_${day}`.replace(/[^A-Za-z0-9_]/g, "x"), now.toISOString(), "customer_key.unavailable", "purser",
      JSON.stringify({ provider: row.provider, key: row.kref, code: failure.kek ?? failure.code, what: "the company's own key refused Purser: its sealed secrets are not used until the key is usable again (or they are set again)" })]);
  } catch { /* the request's own refusal stands */ }
}

/** Whether every file key of the company is under its own key (./sealedFiles.ts marks it), so one under Purser's is refused. */
async function fileKeysEnforced(tenantId: string): Promise<boolean> {
  if (!store) return false;
  return (await store.sql.first<{ at: string | null }>("SELECT customer_key_at AS at FROM file_seal_state WHERE tenant_id = ? AND id = 'main'", [tenantId]))?.at != null;
}

/** Whether the company seals under its own key (any state). */
export async function hasCustomerKey(tenantId: string): Promise<boolean> {
  return (await rowOf(tenantId)) !== null;
}

/**
 * Seals a value of the company: under its own key (v3) when it has one, else with `platform` (Purser's key, ./sealed.ts
 * v2). A company whose key cannot be used gets CustomerKeyUnavailable: nothing is sealed, nothing falls back.
 */
export async function sealForTenant(tenantId: string, purpose: SealPurpose, plain: string, aad: string, platform: () => Promise<string>): Promise<string> {
  const row = await rowOf(tenantId);
  if (!row) return platform();
  try {
    const out = await sealEnvelope(tenantKek(row, tenantId, purpose), plain, aad);
    await noteKeyState(tenantId, row, null);
    return out;
  } catch (e) {
    if (!(e instanceof EnvelopeError)) throw e;
    // v3 switched off (the crypto-agility switch): nothing is stored, and the company's key is not to blame.
    if (e.code !== "format_disabled") await noteKeyState(tenantId, row, e);
    throw new CustomerKeyUnavailable(`nothing was stored: ${e.message}`);
  }
}

/**
 * Opens a stored value of the company: a v3 value with its own key; any other (platform-sealed, or plain) with
 * `platform`, unless the company's values are all under its own key already (enforced): then CustomerKeyDowngrade.
 * A file's key (purpose 'documents') has a mark of its own (file_seal_state.customer_key_at): the daily job moves the
 * files' keys in batches (./sealedFiles.ts), so they may still be under Purser's key when the secrets no longer are. So
 * have its papers (`enforced`, ./sealedFields.ts openContentField).
 */
export async function openForTenant(tenantId: string, purpose: SealPurpose, stored: string, aad: string, platform: () => Promise<string>, enforced?: () => Promise<boolean>): Promise<string> {
  const row = await rowOf(tenantId);
  if (!isEnvelope(stored)) {
    const refused = row && (enforced ? await enforced() : purpose === "documents" ? await fileKeysEnforced(tenantId) : row.enforced_at !== null);
    if (refused) throw new CustomerKeyDowngrade("this company's secrets are sealed under its own key; a value under Purser's key (or plain) is refused");
    return platform();
  }
  if (!row) throw new SealError("a value sealed under a company's own key, for a company that has none configured");
  try {
    const out = await openEnvelope(tenantKek(row, tenantId, purpose), stored, aad);
    await noteKeyState(tenantId, row, null);
    return out;
  } catch (e) {
    if (!(e instanceof EnvelopeError)) throw e;
    if (e.code === "unavailable" || e.code === "kms_error") {
      await noteKeyState(tenantId, row, e);
      throw new CustomerKeyUnavailable(e.message);
    }
    throw e.code === "format_disabled" ? new SealFormatOff(e.message) : new SealError(e.message);
  }
}

// --- The setting ---------------------------------------------------------------------------------------------------------

export const SetCustomerKey = z.object({
  mode: z.enum(["byok", "hyok", "platform"]),
  provider: z.enum(["aws-kms", "gcp-kms"]).optional(),
  key: z.string().trim().min(1).max(600).optional(),
}).strict();

export interface CustomerKeyView {
  mode: "platform" | CustomerKeyMode;
  provider: KmsProvider | null;
  key: string | null;
  key_id: string | null;
  /** platform; migrating (being sealed again under the company's key); enforced (all of it; nothing under Purser's key opens). */
  state: "platform" | "migrating" | "enforced";
  enabled_at: string | null;
  enabled_by: string | null;
  checked_at: string | null;
  unavailable_since: string | null;
  last_error: string | null;
  /** The KMS this cloud can reach. */
  offered: KmsProvider[];
}

const offeredOf = (a: KmsAccess | undefined): KmsProvider[] => [...(a?.aws ? ["aws-kms" as const] : []), ...(a?.gcp ? ["gcp-kms" as const] : [])];

/** The company's setting: never a key's material (there is none here), only which key. */
export async function customerKeyOf(tenantId: string): Promise<CustomerKeyView> {
  const row = await rowOf(tenantId);
  return {
    mode: row?.mode ?? "platform", provider: row?.provider ?? null, key: row?.key_ref ?? null, key_id: row?.kref ?? null,
    state: !row ? "platform" : row.enforced_at ? "enforced" : "migrating", enabled_at: row?.enabled_at ?? null, enabled_by: row?.enabled_by ?? null,
    checked_at: row?.checked_at ?? null, unavailable_since: row?.unavailable_since ?? null, last_error: row?.last_error ?? null, offered: offeredOf(store?.access),
  };
}

/** A data key made and unwrapped again under the company's key, bound to it: the proof Purser can use it. */
async function roundTrip(kek: Kek, tenantId: string): Promise<void> {
  const ctx = { tenantId, purpose: "check" };
  try {
    const dk = await kek.generateDataKey(ctx);
    const back = await kek.unwrap(dk.wrapped, ctx);
    const same = back.length === dk.plaintext.length && back.every((b, i) => b === dk.plaintext[i]);
    dk.plaintext.fill(0);
    back.fill(0);
    if (!same) throw new KekError("bad_answer", "the KMS unwrapped another data key than it made");
  } catch (e) {
    const why = e instanceof KekError ? `${e.code}: ${e.message}` : "the KMS did not answer";
    throw new CustomerKeyRefused(409, "customer_key_unusable", `Purser cannot use this key (${why}); grant Purser's principal GenerateDataKey and Decrypt on it (see docs/security/byok.md), then try again. Nothing changed.`);
  }
}

/**
 * 4 Dec review (BYOK): an AWS KMS key whose policy lets Purser's principal use it under ANOTHER company's tenant id is
 * refused. Purser's principal is one for every company, so without the condition kms:EncryptionContext:purser:tenant
 * naming this company, the key would also serve whichever company named it, and its owner could not tell their own
 * use from another's. Checked by asking, as KMS checks a key policy before any cryptography: GenerateDataKey and
 * Decrypt under a made-up tenant id must both be refused as AccessDenied. A Decrypt that gets as far as the ciphertext
 * (InvalidCiphertext: the context did not match the wrapping) means the policy let the call through. Anything else
 * cannot be told apart, and is refused too. Cloud KMS cannot be checked this way: its IAM conditions cannot name the
 * additional authenticated data, so there the binding is the AAD alone (docs/security/byok.md).
 */
async function tenantContextEnforced(kek: Kek, tenantId: string): Promise<void> {
  const probe = { tenantId: `purser-probe:${secureRandomHex(12)}`, purpose: "check" };
  const notEnforced = (what: string) => new CustomerKeyRefused(409, "customer_key_context_not_enforced", `the key's policy lets Purser's principal ${what} under another company's tenant id; add the condition "kms:EncryptionContext:purser:tenant": "${tenantId}" to the statement that allows Purser (see docs/security/byok.md), then try again. Nothing changed.`);
  const unclear = (e: unknown) => new CustomerKeyRefused(409, "customer_key_unusable", `Purser could not confirm that the key's policy names this company's tenant id (${e instanceof KekError ? `${e.code}: ${e.message}` : "the KMS did not answer"}); nothing changed.`);
  let generated: { plaintext: Uint8Array; wrapped: Uint8Array } | null = null;
  try {
    generated = await kek.generateDataKey(probe);
  } catch (e) {
    if (!(e instanceof KekError && e.code === "denied")) throw unclear(e);
  }
  if (generated) { generated.plaintext.fill(0); throw notEnforced("make data keys"); }
  const own = await kek.generateDataKey({ tenantId, purpose: "check" });
  own.plaintext.fill(0);
  let opened: Uint8Array;
  try {
    opened = await kek.unwrap(own.wrapped, probe);
  } catch (e) {
    if (e instanceof KekError && e.code === "denied") return;
    if (e instanceof KekError && e.code === "context_mismatch") throw notEnforced("decrypt");
    throw unclear(e);
  }
  opened.fill(0);
  throw notEnforced("decrypt");
}

/** Moves the company's existing secrets under its key: what is left under Purser's key, and what does not open. */
export type MigrateTenant = (tenantId: string, now: Date) => Promise<{ moved: number; left: number; unopenable: number }>;

/**
 * Sets the company's key (owner only; the route checks the session and the fresh passkey). Refuses a key Purser cannot
 * use (a round trip under the company's context first), a key of another provider or name once one is set (rotate
 * inside the KMS instead: the name stays), and any way back to Purser's key (byok_downgrade_refused). Then seals the
 * company's existing secrets under the key (`migrate`) and, once none is left under Purser's key, enforces it. A move that
 * is cut off (the database, the KMS) does not take the setting back, and is not lost: the answer says `migrating`, with
 * moved and left null because they are not known, and the daily job goes on.
 */
export async function setCustomerKey(sql: Sql, tenantId: string, b: z.infer<typeof SetCustomerKey>, by: string, now: Date, migrate: MigrateTenant): Promise<CustomerKeyView & { moved: number | null; left: number | null }> {
  if (!store || store.sql !== sql) useTenantKeys(sql, store?.access ?? {});
  const db = new TenantDb(sql, tenantId);
  const row = await rowOf(tenantId);
  if (b.mode === "platform") {
    if (row) throw new CustomerKeyRefused(409, "byok_downgrade_refused", "this company seals its secrets under its own key; going back to Purser's key is refused. To end it, revoke the key in your KMS (its secrets become unreadable) or close the company.");
    return { ...(await customerKeyOf(tenantId)), moved: 0, left: 0 };
  }
  if (!b.provider || !b.key) throw new CustomerKeyRefused(400, "bad_request", "name the provider (aws-kms or gcp-kms) and the key");
  if (b.provider === "aws-kms" && !AWS_KEY_ARN.test(b.key)) throw new CustomerKeyRefused(400, "bad_request", "an AWS KMS key is named by its ARN: arn:aws:kms:<region>:<account>:key/<id> (not an alias)");
  if (b.provider === "gcp-kms" && !GCP_KEY_NAME.test(b.key)) throw new CustomerKeyRefused(400, "bad_request", "a Cloud KMS key is named projects/<p>/locations/<l>/keyRings/<r>/cryptoKeys/<k> (no version)");
  if (row && (row.provider !== b.provider || row.key_ref !== b.key)) {
    throw new CustomerKeyRefused(409, "customer_key_change_refused", "this company already seals under another key; rotate it inside your KMS (AWS automatic rotation, a new Cloud KMS primary version): its name stays and Purser follows");
  }
  const kek = kekOf(store!.access, b.provider, b.key);
  if (!kek) throw new CustomerKeyRefused(409, "provider_not_offered", `this cloud does not reach ${b.provider === "aws-kms" ? "AWS KMS" : "Google Cloud KMS"} yet (Purser's credentials for it are not configured)`);
  await roundTrip(kek, tenantId);
  // AWS KMS only: the key policy must name this company's tenant id (the code cannot check this for Cloud KMS).
  if (b.provider === "aws-kms" && !row) await tenantContextEnforced(kek, tenantId);
  const iso = now.toISOString();
  const kref = await kekRefId(b.provider, b.key);
  if (!row) await db.apply([db.insert("tenant_keys", { id: "main", mode: b.mode, provider: b.provider, key_ref: b.key, kref, enabled_at: iso, enabled_by: by, enforced_at: null, checked_at: iso, unavailable_since: null, last_error: null })]);
  else await db.change(db.update("tenant_keys", { id: "main" }, { mode: b.mode, checked_at: iso, unavailable_since: null, last_error: null }));
  cache.drop(tenantId);
  let m: Awaited<ReturnType<MigrateTenant>>;
  try { m = await migrate(tenantId, now); } catch (e) {
    logEvent("warn", "customer_key_move_waits", { tenant: tenantId, error: e instanceof Error ? e.message.slice(0, 200) : "unknown" });
    return { ...(await customerKeyOf(tenantId)), moved: null, left: null };
  }
  if (m.left === 0 && m.unopenable === 0) await enforceCustomerKey(sql, tenantId, now);
  return { ...(await customerKeyOf(tenantId)), moved: m.moved, left: m.left + m.unopenable };
}

/** Marks the company's values as all under its own key (once): from then on a value under Purser's key is refused. */
export async function enforceCustomerKey(sql: Sql, tenantId: string, now: Date): Promise<void> {
  const db = new TenantDb(sql, tenantId);
  const row = await db.one<CustomerKeyRow>("tenant_keys", { id: "main" });
  if (row && !row.enforced_at) await db.change(db.update("tenant_keys", { id: "main" }, { enforced_at: now.toISOString() }));
}

/** Checks the company's key now (a round trip); records the outcome. Owners use it after restoring Purser's access. */
export async function checkCustomerKey(sql: Sql, tenantId: string, now: Date): Promise<CustomerKeyView> {
  if (!store || store.sql !== sql) useTenantKeys(sql, store?.access ?? {});
  const row = await rowOf(tenantId);
  if (!row) throw new CustomerKeyRefused(404, "not_found", "this company seals under Purser's key; there is no key of its own to check");
  const kek = kekOf(store!.access, row.provider, row.key_ref);
  const db = new TenantDb(sql, tenantId);
  try {
    if (!kek) throw new CustomerKeyRefused(409, "provider_not_offered", "this cloud cannot reach the company's KMS (no credentials configured)");
    await roundTrip(kek, tenantId);
    await db.change(db.update("tenant_keys", { id: "main" }, { checked_at: now.toISOString(), unavailable_since: null, last_error: null }));
  } catch (e) {
    if (!(e instanceof CustomerKeyRefused)) throw e;
    cache.drop(tenantId);
    await db.change(db.update("tenant_keys", { id: "main" }, { checked_at: now.toISOString(), unavailable_since: row.unavailable_since ?? now.toISOString(), last_error: e.message.slice(0, 300) }));
  }
  return customerKeyOf(tenantId);
}

