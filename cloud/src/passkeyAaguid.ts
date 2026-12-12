// A company's AAGUID allowlist for its approval keys (P08-006, 12 Dec 2026): optional, off until an owner sets it. Set,
// a new approval passkey (POST /v1/engine/passkey/finish) or a security key for high-risk payments
// (POST /v1/engine/security-key/finish) is enrolled only when the AAGUID in its registration is on the list; any other,
// the all-zero AAGUID, or a registration whose AAGUID cannot be read is refused (403 aaguid_not_allowed) before the
// engine sees it, and every owner is told. Fail closed: a stored list that cannot be read refuses every enrolment too.
//
// What it is, and what it is not (docs/security/pq-passkey.md, "AAGUID allowlist"):
//   - The AAGUID is the authenticator's own claim of its model. Purser asks for attestation "none" for approval passkeys,
//     so nothing proves the claim: a modified or software authenticator can state any AAGUID it likes. The list keeps
//     honest devices of the wrong kind out (a synced password manager where the company wants a hardware key, a
//     colleague's personal phone); it does not stop an attacker who forges the claim. That takes attestation checked
//     against the FIDO Metadata Service, which Purser does for post-quantum security keys (src/passkey/attestation.ts).
//   - Many platform authenticators (iCloud Keychain among them) send the all-zero AAGUID, which names no model: it can
//     never be listed, so a company that sets a list enrols no such passkey.
//   - It applies to keys enrolled after it is set; keys already active stay (an owner revokes them if they must go).
//   - The post-quantum leg (src/passkey/pqLeg.ts) is not under it: its kinds are Purser's own AAGUIDs, with their own
//     attestation rule (legAttestationRequired).
//
// Set by a signed-in owner with a fresh passkey assertion only (POST /v1/security/passkey-aaguids; ./stepUp.ts
// SESSION_ONLY_ROUTES, ASSERTION_ROUTES, CONTROL_ROUTES): a key cannot set or clear it. Every change is told to every
// owner. Every query carries the tenant id (./tenant.ts TenantDb).

import { z } from "zod";
import type { Sql } from "./store.js";
import { TenantDb } from "./tenant.js";

/** How many AAGUIDs a company may list. */
export const MAX_AAGUIDS = 32;
/** What an authenticator sends when it names no model. */
export const ZERO_AAGUID = "00000000-0000-0000-0000-000000000000";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export class AaguidRefused extends Error {
  constructor(readonly status: 400 | 403, readonly code: string, message: string) { super(message); this.name = "AaguidRefused"; }
}

export const AaguidBody = z.object({ aaguids: z.array(z.string().min(1).max(64)).max(MAX_AAGUIDS) }).strict();

/** An AAGUID in its normal form (lower-case UUID); throws AaguidRefused (400) on anything else, and on the all-zero one. */
export function normalAaguid(text: string): string {
  const t = text.trim().toLowerCase();
  if (!UUID.test(t)) throw new AaguidRefused(400, "bad_aaguid", `not an AAGUID (a UUID such as cb69481e-8ff7-4039-93ec-0a2729a154a8): ${text.slice(0, 60)}`);
  if (t === ZERO_AAGUID) throw new AaguidRefused(400, "zero_aaguid", "the all-zero AAGUID names no model (many synced passkeys send it): listing it would let any authenticator in");
  return t;
}

/**
 * The AAGUID a registration (navigator.credentials.create(), as the page sends it) states in its authenticator data, or
 * null when it cannot be read. This reads the same bytes the engine then verifies; it proves nothing about the device.
 */
export async function registrationAaguid(credential: unknown): Promise<string | null> {
  try {
    const att = (credential as { response?: { attestationObject?: unknown } } | null)?.response?.attestationObject;
    if (typeof att !== "string" || att.length > 64_000) return null;
    // Loaded on use: the Worker's static graph holds nothing of the engine's WebAuthn code (test/cloud-engine-bundle.test.ts).
    const { convertAAGUIDToString, decodeAttestationObject, isoBase64URL, parseAuthenticatorData } = await import("@simplewebauthn/server/helpers");
    const authData = decodeAttestationObject(isoBase64URL.toBuffer(att)).get("authData");
    const a = parseAuthenticatorData(authData);
    return a.aaguid ? convertAAGUIDToString(a.aaguid) : null;
  } catch { return null; }
}

interface Row { id: string; aaguids: string; updated_at: string; updated_by: string }

/** The company's list as set ([] when none is). Throws when the stored list cannot be read: the caller fails closed. */
export async function passkeyAaguids(sql: Sql, tenantId: string): Promise<{ aaguids: string[]; updated_at: string | null; updated_by: string | null }> {
  let r: Row | null;
  try {
    r = await new TenantDb(sql, tenantId).one<Row>("passkey_aaguid_policy", { id: "main" });
  } catch (e) {
    // A database made before the table existed (ensureSchema adds it on first use): no company has a list there.
    if (e instanceof Error && /no such table/i.test(e.message)) return { aaguids: [], updated_at: null, updated_by: null };
    throw e;
  }
  if (!r) return { aaguids: [], updated_at: null, updated_by: null };
  const list = JSON.parse(r.aaguids) as unknown;
  if (!Array.isArray(list) || list.some((x) => typeof x !== "string" || !UUID.test(x) || x === ZERO_AAGUID)) throw new Error("the stored AAGUID allowlist is not a list of AAGUIDs");
  return { aaguids: list as string[], updated_at: r.updated_at, updated_by: r.updated_by };
}

/** Sets (or, with [], clears) the list; every AAGUID is checked first and stored in its normal form. */
export async function setPasskeyAaguids(sql: Sql, tenantId: string, aaguids: string[], by: string, now: Date): Promise<{ aaguids: string[] }> {
  const list = [...new Set(aaguids.map(normalAaguid))];
  const db = new TenantDb(sql, tenantId);
  const iso = now.toISOString();
  const had = await db.one("passkey_aaguid_policy", { id: "main" });
  await db.apply([had ? db.update("passkey_aaguid_policy", { id: "main" }, { aaguids: JSON.stringify(list), updated_at: iso, updated_by: by })
    : db.insert("passkey_aaguid_policy", { id: "main", aaguids: JSON.stringify(list), updated_at: iso, updated_by: by })]);
  return { aaguids: list };
}

/**
 * The gate the enrolment routes run before the engine: nothing when the company set no list; otherwise the
 * registration's AAGUID must be on it. Fail closed: a list that cannot be read, or an AAGUID that cannot be.
 * Returns the AAGUID read (null when none could be), for the notice.
 */
export async function requirePasskeyAaguid(sql: Sql, tenantId: string, credential: unknown): Promise<string | null> {
  let list: string[];
  try {
    list = (await passkeyAaguids(sql, tenantId)).aaguids;
  } catch {
    throw new AaguidRefused(403, "aaguid_allowlist_unreadable", "this company's list of allowed passkey models cannot be read: no approval key is enrolled until an owner sets it again");
  }
  const aaguid = await registrationAaguid(credential);
  if (!list.length) return aaguid;
  if (!aaguid) throw new AaguidRefused(403, "aaguid_not_allowed", "this company enrols approval keys of listed models only, and this registration states no readable AAGUID");
  if (!list.includes(aaguid)) {
    throw new AaguidRefused(403, "aaguid_not_allowed", `this company enrols approval keys of listed models only; this authenticator states ${aaguid === ZERO_AAGUID ? "no model (the all-zero AAGUID)" : `AAGUID ${aaguid}`}, which is not one of them (an owner sets them: POST /v1/security/passkey-aaguids)`);
  }
  return aaguid;
}
