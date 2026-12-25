// The execution guard's half of the post-quantum leg (src/passkey/pqLeg.ts): whether the company requires it, how a
// leg verified its user, and the re-check of a stored ML-DSA signature over the exact terms before any transfer. Kept
// apart from pqLeg.ts so the guard (src/policy/signedApproval.ts) imports no enrolment code (and no import cycle).

import { createHash } from "node:crypto";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { isoBase64URL, parseAuthenticatorData } from "@simplewebauthn/server/helpers";
import type { DB } from "../db/open.js";
import { verifyStoredSignature } from "./storedSignature.js";
import { fromCents } from "../lib/money.js";
import { keyLogAlarm, keyLogLegNotCfos } from "../keylog/log.js";
import { audit } from "../audit/log.js";
import { isLarge, largeLimitOf } from "../policy/pqLarge.js";
import { PQ_LARGE_KEY, PQ_PIN_FALLBACK_KEY, PQ_REQUIRED_KEY } from "../policy/pqPolicyRule.js";
import { policyChangeRecords, type PolicyChangeRecord } from "../policy/signedPolicyValue.js";
import type { RuleAtApproval } from "../policy/ruleAtApproval.js";
import { SYSTEM_DEFAULT_EVENT } from "../policy/companyDefaults.js";

/**
 * A credential that carries the passkey's PRF output (clientExtensionResults.prf.results, which toJSON() includes,
 * WebAuthn L3 10.1.4): the key to a worker leg's wrapped seed (the hybrid post-quantum approval's default). It never
 * leaves the browser; one that does is refused, never stored.
 */
export const PRF_OUTPUT_SENT = "the credential carries the passkey's PRF output (clientExtensionResults.prf.results): that is the key to the post-quantum key and never leaves the browser; nothing was stored";
export function carriesPrfOutput(credential: unknown): boolean {
  const r = (credential as { clientExtensionResults?: { prf?: { results?: unknown } } } | null)?.clientExtensionResults;
  return !!r && typeof r === "object" && !!r.prf && typeof r.prf === "object" && r.prf.results !== undefined;
}

/** The authenticator extension in the signed authenticator data that says how the leg verified its user. */
export const UV_EXTENSION = "purser-uv";

export interface PqLegRow {
  credential_id: string;
  partner_credential_id: string;
  public_key: string;
  spki_sha256: string;
  alg: number;
  aaguid: string | null;
  counter: number;
  rp_id: string;
  origin: string;
  label: string;
  binding_json: string;
  enrolled_at: string;
  status: "ACTIVE" | "REVOKED";
  revoked_at: string | null;
}

const hasTable = (db: DB, name: string): boolean => db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name) !== undefined;

/**
 * The place in the audit log an approval was given at, and the policy in force there (src/policy/ruleAtApproval.ts). For
 * a paid payment's dossier only (src/policy/signedApproval.ts asApproved): the execution guard never passes one, and
 * everything below then reads today's rules.
 */
type Then = Pick<RuleAtApproval, "seq" | "at" | "value">;

type RequirementEvent = { seq: number; ts: string; on: boolean; signed: boolean; how: "default" | "system" | "policy" | "legacy" };

/** A `policy.system_default` row of approval.pq_required: the value and label its engine's defaults wrote, or null. */
function systemDefaultOf(payloadJson: string): { value: string; label: string } | null {
  try {
    const p = JSON.parse(payloadJson) as { key?: unknown; value?: unknown; label?: unknown };
    return p.key === PQ_REQUIRED_KEY && typeof p.value === "string" ? { value: p.value, label: typeof p.label === "string" ? p.label : "" } : null;
  } catch {
    return null;
  }
}

/**
 * The audit rows that say what the requirement is, in audit order (4 Dec review, M1). Since X-PLAN-029 (10 Dec) also
 * Purser Cloud's default for a real company (src/policy/companyDefaults.ts, a `policy.system_default` row of "on"):
 * it only tightens, so it counts; a default row of anything else lifts nothing (only a signed change does). `then`: the
 * rows before that place only.
 */
function requirementEvents(db: DB, then: Then | null = null): RequirementEvent[] {
  const out: RequirementEvent[] = [];
  try {
    const rows = db.prepare("SELECT seq, ts, event, payload_json FROM audit_log WHERE event IN ('pq_policy.require_hybrid_on', 'pq_leg.enrolled') OR (event = ? AND subject = ?) ORDER BY seq").all(SYSTEM_DEFAULT_EVENT, PQ_REQUIRED_KEY) as { seq: number; ts: string; event: string; payload_json: string }[];
    for (const r of rows) {
      if (r.event === "pq_policy.require_hybrid_on") { out.push({ seq: r.seq, ts: r.ts, on: true, signed: false, how: "default" }); continue; }
      if (r.event === SYSTEM_DEFAULT_EVENT) {
        if (systemDefaultOf(r.payload_json)?.value === "on") out.push({ seq: r.seq, ts: r.ts, on: true, signed: false, how: "system" });
        continue;
      }
      // A leg bound before the requirement was a signed policy (its enrolment row names no `requirement`) switched it
      // on as it was bound: those ledgers keep it, until a signed change says otherwise.
      let pl: { requirement?: unknown };
      try { pl = JSON.parse(r.payload_json) as typeof pl; } catch { pl = {}; }
      if (pl.requirement === undefined) out.push({ seq: r.seq, ts: r.ts, on: true, signed: false, how: "legacy" });
    }
  } catch { /* no audit log here */ }
  for (const c of policyChangeRecords(db, PQ_REQUIRED_KEY)) out.push({ seq: c.seq, ts: c.ts, on: c.to === "on", signed: c.to === "on" ? c.signed : loosenedInFull(db, c), how: "policy" });
  return out.filter((e) => !then || e.seq < then.seq).sort((a, b) => a.seq - b.seq);
}

/**
 * Whether the company's policy requires hybrid approvals (4 Dec review, M1): "on" for a new company by default, or by
 * a CFO-signed policy change of approval.pq_required. Switched off only by such a change whose passkey signature
 * verifies, recorded after every "on": deleting the settings row, the policy rows or writing an unsigned
 * `policy.changed` row lifts nothing. An unsigned "on" (the settings row) counts: it only tightens. `then`: whether it
 * did at that approval, by the same rule over the rows before it.
 */
export function pqPolicyOn(db: DB, then: Then | null = null): boolean {
  let on = false;
  for (const e of requirementEvents(db, then)) {
    if (e.on) on = true;
    else if (e.signed) on = false;
  }
  if (!on && then) on = then.value(PQ_REQUIRED_KEY) === "on";
  else if (!on) {
    try { on = (db.prepare("SELECT value FROM settings WHERE key = ?").get(PQ_REQUIRED_KEY) as { value: string } | undefined)?.value === "on"; } catch { /* no settings */ }
  }
  // An older ledger's own rows (before this was a signed policy): in force since its first leg, as it was.
  if (!on && hasTable(db, "pq_policy") && db.prepare("SELECT 1 FROM pq_policy WHERE key = 'required_since'").get()) {
    on = !requirementEvents(db, then).some((e) => e.how === "policy" && e.signed && !e.on);
  }
  return on;
}

/**
 * The post-quantum legs the company has ever bound that turn hybrid approvals on, as their records say (the audit log's
 * pq_leg.enrolled rows and the legs table; oldest first), and whether it has any leg at all. Where the company's key log
 * is on, a leg bound to a key the CFO did not stand behind (enrolled on an operator's word: cosigned, recovery, restart)
 * does not count (formal/ApprovalGuard.tla, TenantHybrid: only a hybrid key the CFO endorsed makes the tenant hybrid).
 * Fail closed: a record counts unless the verified log POSITIVELY shows its leg was bound to such a key
 * (keyLogLegNotCfos), so a log that is off, does not verify, is behind the ledger or lacks the leg or its passkey, a
 * record naming no passkey, and one with a time that cannot be read, all count. Any one counting record is enough:
 * changing or removing another lifts nothing. `then`: only the legs bound by then, by either record (one whose time
 * cannot be read was).
 */
function countingLegs(db: DB, then: Then | null = null): { any: boolean; counting: { leg: string; at: string }[] } {
  const records: { leg: string; partner: string | null; at: string }[] = [];
  try {
    for (const r of db.prepare("SELECT seq, subject, ts, payload_json FROM audit_log WHERE event = 'pq_leg.enrolled' ORDER BY seq").all() as { seq: number; subject: string; ts: string; payload_json: string }[]) {
      if (then && r.seq > then.seq) continue;
      let partner: unknown;
      try { partner = (JSON.parse(r.payload_json) as { partner?: unknown }).partner; } catch { partner = null; }
      records.push({ leg: r.subject, partner: typeof partner === "string" ? partner : null, at: r.ts });
    }
  } catch { /* no audit log */ }
  if (hasTable(db, "pq_legs")) {
    for (const r of db.prepare("SELECT credential_id, partner_credential_id, enrolled_at FROM pq_legs").all() as { credential_id: string; partner_credential_id: string | null; enrolled_at: string }[]) {
      if (then && Date.parse(r.enrolled_at) > then.at.getTime()) continue;
      records.push({ leg: r.credential_id, partner: r.partner_credential_id, at: r.enrolled_at });
    }
  }
  if (records.length === 0) return { any: false, counting: [] };
  const notCfos = keyLogLegNotCfos(db);
  const counting = records.filter((r) => notCfos === null || r.partner === null || !Number.isFinite(Date.parse(r.at)) || !notCfos(r.leg, r.partner));
  return { any: true, counting: counting.sort((a, b) => (Date.parse(a.at) || 0) - (Date.parse(b.at) || 0)) };
}

/** The audit row written when the company's policy requires hybrid approvals but none of its legs turns them on. */
export const HYBRID_NOT_ON = "pq_policy.legs_not_counted";

/**
 * Whether the company has ever bound a post-quantum leg that turns hybrid approvals on (countingLegs). Asked only while
 * its policy requires hybrid approvals (pqRequired). When it has legs and none counts (a tenant whose only legs belong to keys enrolled on an
 * operator's word, as one bound before this rule), it is classical: that is recorded once for those legs (an audit row)
 * and the key log's host is told (an alarm for the owners). `then`: whether it had by then; that records nothing.
 */
function legEverBound(db: DB, then: Then | null): boolean {
  const { any, counting } = countingLegs(db, then);
  if (counting.length > 0) return true;
  if (any && !then) noteHybridNotOn(db);
  return false;
}

function noteHybridNotOn(db: DB): void {
  try {
    const legs = [...new Set([
      ...(db.prepare("SELECT subject FROM audit_log WHERE event = 'pq_leg.enrolled'").all() as { subject: string }[]).map((r) => r.subject),
      ...(hasTable(db, "pq_legs") ? (db.prepare("SELECT credential_id FROM pq_legs").all() as { credential_id: string }[]).map((r) => r.credential_id) : []),
    ])].sort();
    const detail = `the company requires hybrid approvals, but its post-quantum legs (${legs.map((l) => l.slice(0, 8)).join(", ")}) are bound only to keys enrolled on an operator's word, which never turn them on: it approves as a classical company until a key the CFO endorsed binds a leg`;
    keyLogAlarm(db, { kind: "hybrid_not_on", detail });
    // Recorded once per set of legs, known by the SHA-256 of their sorted ids (the payload may be redacted; the hash is not).
    const legsSha256 = createHash("sha256").update(legs.join("\n")).digest("hex");
    const last = db.prepare("SELECT payload_json FROM audit_log WHERE event = ? ORDER BY seq DESC LIMIT 1").get(HYBRID_NOT_ON) as { payload_json: string } | undefined;
    if (last && (JSON.parse(last.payload_json) as { legs_sha256?: unknown }).legs_sha256 === legsSha256) return;
    audit(db, "system", HYBRID_NOT_ON, "approval.pq_required", { legs_sha256: legsSha256, legs: legs.length, why: "legs bound only to keys enrolled on an operator's word do not turn hybrid approvals on" });
  } catch { /* telling never fails the check */ }
}

/**
 * Whether this company requires the post-quantum leg now: its policy requires hybrid approvals (pqPolicyOn) and it has
 * bound a first leg. From then on it stays: revoking every leg, or a recovery (src/passkey/pqLegRecovery.ts), never
 * lifts it; only a CFO-signed policy change does. `then`: whether it did at that approval.
 */
export function pqRequired(db: DB, then: Then | null = null): boolean {
  return pqPolicyOn(db, then) && legEverBound(db, then);
}

/**
 * Whether a leg verified by PIN counts in this company (default: no; 4 Dec review, L1). Only the CFO's signed policy
 * change of approval.pq_pin_fallback to "on" (src/policy/pqPolicyRule.ts, a loosening: Face ID) allows it, and only
 * while the settings row still says so: a row written into the database allows nothing. Any recorded "off" after it,
 * signed or not, ends it: that only tightens. `then`: whether it did at that approval, by the changes before it and the
 * policy recorded with it.
 */
export function pinFallbackAllowed(db: DB, then: Then | null = null): boolean {
  let row: string | undefined;
  if (then) row = then.value(PQ_PIN_FALLBACK_KEY);
  else try { row = (db.prepare("SELECT value FROM settings WHERE key = ?").get(PQ_PIN_FALLBACK_KEY) as { value: string } | undefined)?.value; } catch { row = undefined; }
  if (row !== "on") return false;
  let allowed = false;
  for (const c of policyChangeRecords(db, PQ_PIN_FALLBACK_KEY)) {
    if (then && c.seq >= then.seq) break;
    if (c.to !== "on") allowed = false;
    else if (c.signed) allowed = true;
  }
  return allowed;
}

/** How the leg verified its user, from the signed authenticator data: "prf", "pin" or null (not said). */
export function uvMethodOf(authenticatorData: string): string | null {
  try {
    const a = parseAuthenticatorData(isoBase64URL.toBuffer(authenticatorData));
    const v = (a.extensionsData as Record<string, unknown> | undefined)?.[UV_EXTENSION];
    return typeof v === "string" ? v : null;
  } catch {
    return null;
  }
}

/**
 * The AAGUIDs of Purser's own post-quantum legs, by kind; each says how it unlocked (purser-uv):
 *   pq-authenticator  the Purser PQ Authenticator browser extension (pq-authenticator/), "prf" (or "pin" where allowed)
 *   pq-key-host       its native key host, the key sealed in the TPM, "tpm"
 *   console-worker    Purser Cloud's console, the key in a Web Worker wrapped under the passkey's PRF output, "prf"
 *   app-enclave       Purser's iOS app, the key in the Secure Enclave behind biometry, "secure-enclave"; bound only
 *                     through Apple App Attest (src/passkey/appEnclave.ts), never through a WebAuthn registration
 *   purser-key-cardputer the Purser Key firmware on an M5Stack Cardputer (ESP32-S3, screen and keyboard): a development
 *                     kit, keys in encrypted flash without a secure element. Reserved: the port is not built yet
 *   purser-key-solo2  the Purser Key app on a SoloKeys Solo 2 Hacker (LPC55S69): no screen, so the host shows the terms
 *                     and the device does not hold "what you see is what you sign" (hardware/purser-key/firmware/
 *                     targets/solo2). All of these are self-asserted (attestation "none"): an AAGUID labels a leg, it
 *                     proves nothing
 *   purser-key-emulator  the Purser Key's firmware run as software (hardware/purser-key/firmware/purser-key-emulator), so
 *                     its credentials are software keys; it signs both legs (ES256 and ML-DSA) and says "pin". The
 *                     device itself gets its own AAGUID when it exists, so a server can tell the two apart
 * One more kind has no AAGUID of Purser's: `security-key` (src/passkey/pqSecurityKeyLeg.ts), a hardware key whose AAGUID
 * is its maker's, recognised by its verified attestation against the FIDO Metadata Service (pq_leg_attestations), not
 * by this list. legKindOf answers null for it, as for any other authenticator.
 */
export const PQ_LEG_KINDS = [
  { kind: "pq-authenticator", aaguid: "8f5c3a61-4d2e-4b7a-9c3e-2a6d5f1b0e47" },
  { kind: "pq-key-host", aaguid: "3b9e0c27-7f41-4d58-a2c6-91e4d7b0f5a3" },
  { kind: "console-worker", aaguid: "42b68eaf-284d-4e0a-a383-f0e7e8885558" },
  { kind: "app-enclave", aaguid: "d0bf99f4-c203-41ca-a9f4-e3fcb7d76f11" },
  { kind: "purser-key-emulator", aaguid: "6c1a7e4d-2f83-4b95-a0d7-5e9c3b18f2a6" },
  { kind: "purser-key-cardputer", aaguid: "6b025f82-4b65-42c3-9780-775578eaf1e6" },
  { kind: "purser-key-solo2", aaguid: "b7e32be4-9f7b-4120-affa-7eb8bafd3f2a" },
] as const;
export type PqLegKind = (typeof PQ_LEG_KINDS)[number]["kind"];
/** Purser's legs' AAGUIDs, in PQ_LEG_KINDS' order. */
export const PURSER_PQ_AAGUIDS: readonly string[] = PQ_LEG_KINDS.map((k) => k.aaguid);
/** The app-enclave leg's AAGUID (Purser's iOS app; apps/ios/PurserApproveKit holds the same value). */
const aaguidOf = (kind: PqLegKind): string => PQ_LEG_KINDS.find((k) => k.kind === kind)!.aaguid;
export const APP_ENCLAVE_AAGUID: string = aaguidOf("app-enclave");
/** The console worker leg's AAGUID (src/passkey/pqWorker.ts). */
export const PQ_PRF_WORKER_AAGUID: string = aaguidOf("console-worker");
/** The Purser Key emulator's AAGUID (hardware/purser-key/firmware; scripts/purser-key/emulate.ts). */
export const PURSER_KEY_EMULATOR_AAGUID: string = aaguidOf("purser-key-emulator");
/** The Purser Key firmware on its two development devices (purser-key-ports). */
export const PURSER_KEY_CARDPUTER_AAGUID: string = aaguidOf("purser-key-cardputer");
export const PURSER_KEY_SOLO2_AAGUID: string = aaguidOf("purser-key-solo2");
/** What an app-enclave leg says in purser-uv: the Secure Enclave released the key after biometry (.biometryCurrentSet). */
export const UV_SECURE_ENCLAVE = "secure-enclave";

/** A leg's kind by its AAGUID; null: another ML-DSA authenticator (a security key, a password manager). */
export function legKindOf(aaguid: string | null): PqLegKind | null {
  return PQ_LEG_KINDS.find((k) => k.aaguid === aaguid)?.kind ?? null;
}

/**
 * The company's "require hybrid approvals" (4 Dec, the owner's decision; a signed policy since the 4 Dec review, M1), in
 * words for the console: on for a new company (its first approval key enrolled from this version on), or by the CFO's
 * signed policy change of approval.pq_required; in force (pqRequired) from the company's first leg that turns it on.
 * Reads, but for the one audit row pqRequired writes when the company's legs turn nothing on (legEverBound).
 */
export function hybridPolicyOf(db: DB): { on: boolean; enforced: boolean; how: string; since: string | null; large_above: string | null } {
  const enforced = pqRequired(db);
  const on = pqPolicyOn(db);
  const events = requirementEvents(db);
  const fresh = events.some((e) => e.how === "default");
  // Purser Cloud's default for a real company (X-PLAN-029), when nothing the company signed has said otherwise since.
  const lastSigned = [...events].reverse().find((e) => e.how === "policy" && e.signed);
  const cloud = events.some((e) => e.how === "system" && (!lastSigned || e.seq > lastSigned.seq));
  // Since the first leg that turned hybrid approvals on (countingLegs), not the first leg of any key.
  let since: string | null = enforced ? countingLegs(db).counting[0]?.at ?? null : null;
  if (!since && hasTable(db, "pq_policy")) since = (db.prepare("SELECT value FROM pq_policy WHERE key = 'required_since'").get() as { value: string } | undefined)?.value ?? null;
  const how = !on ? "off: the CFO switches it on with a signed policy change (approval.pq_required)"
    : cloud ? (enforced ? "on by Purser Cloud's default for a company; in force since its first post-quantum leg; off only by the CFO's signed policy change" : "on by Purser Cloud's default for a company: in force from its first post-quantum leg")
    : enforced ? (fresh ? "on for a new company; in force since its first post-quantum leg" : "required by the CFO's signed policy; in force since the company's first post-quantum leg")
    : fresh ? "on for a new company: in force from its first post-quantum leg" : "required by the CFO's signed policy: in force from the company's first post-quantum leg";
  return { on, enforced, since: enforced ? since : null, how, large_above: pqLargeAbove(db) };
}

/**
 * The ledgers of the public demo (a /try visitor's test company), marked by the engine that opened them from the tenant
 * id alone (src/policy/companyDefaults.ts isDemoCompany, through src/engine/host.ts EngineDeps.demoCompany), in this
 * process: nothing written in a ledger (a label, a row) makes it a demo's. It only keeps a new demo company from
 * starting with the requirement on; it lifts nothing (pqPolicyOn lifts only on a signed "off").
 */
const DEMO_LEDGERS = new WeakSet<object>();
export function markDemoLedger(db: DB): void {
  DEMO_LEDGERS.add(db);
}

/**
 * A new company (the ledger's first approval key is being enrolled): "require hybrid approvals" on, as its starting
 * policy (approval.pq_required "on", and the audit row recordPasskey writes beside it). Called by recordPasskey
 * (src/passkey/ledger.ts) before it inserts the key; a ledger that had keys is left as it is, and so is the public
 * demo's (X-PLAN-029: a /try visitor's test company keeps it off). True when set.
 */
export function markNewCompanyHybrid(db: DB, now: Date): boolean {
  if (db.prepare("SELECT 1 FROM passkeys LIMIT 1").get()) return false;
  if (DEMO_LEDGERS.has(db)) return false;
  db.exec("CREATE TABLE IF NOT EXISTS pq_policy (key TEXT PRIMARY KEY, value TEXT NOT NULL, at TEXT NOT NULL)");
  const fresh = db.prepare("INSERT OR IGNORE INTO pq_policy (key, value, at) VALUES ('require_hybrid', 'on', ?)").run(now.toISOString()).changes === 1;
  if (fresh) {
    try {
      db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, 'on', ?) ON CONFLICT(key) DO NOTHING").run(PQ_REQUIRED_KEY, now.toISOString());
    } catch { /* a ledger without settings keeps the audit row */ }
  }
  return fresh;
}

/**
 * Why this leg's user verification does not count here, or null. Purser's own authenticator (its AAGUID) must say how
 * it unlocked (purser-uv); another ML-DSA authenticator (a security key, a password manager, Chrome's) verified the
 * person by its own means, which the UV flag (checked by the verifiers) states, as for any passkey.
 */
export function uvRefusal(db: DB, authenticatorData: string, aaguid: string | null, then: Then | null = null): string | null {
  const uv = uvMethodOf(authenticatorData);
  // The app-enclave leg says "secure-enclave" and nothing else; no other authenticator may say it.
  if (aaguid === APP_ENCLAVE_AAGUID) return uv === UV_SECURE_ENCLAVE ? null : "the app's post-quantum key does not say the Secure Enclave verified you with biometry (purser-uv secure-enclave)";
  if (uv === UV_SECURE_ENCLAVE) return "only Purser's app, bound through App Attest, says the Secure Enclave verified you: this key is not that app's";
  if (uv === null && !PURSER_PQ_AAGUIDS.includes(aaguid ?? "")) return null;
  // prf: the platform passkey's PRF output unwrapped the key; tpm: the native PQ key host's TPM-enforced PIN (with the
  // TPM's dictionary-attack lockout) released a TPM-sealed key. Both are enforced by hardware; a software PIN is not.
  if (uv === "prf" || uv === "tpm") return null;
  if (uv === "pin") return pinFallbackAllowed(db, then) ? null : "the post-quantum key was unlocked with a PIN, which this company does not accept (a PIN is weaker than the platform passkey's PRF): unlock it with Face ID, Touch ID or Windows Hello";
  return "the post-quantum key does not say how it verified you (authenticator extension purser-uv)";
}

/**
 * Whether a signed change that loosens the post-quantum rules carries every signature it needed: the passkey's, and
 * where the company already had a post-quantum leg that leg's too. A change with the passkey's alone counts for nothing
 * then, so whoever can forge that one signature (and write the log) does not switch the other off.
 */
function loosenedInFull(db: DB, c: PolicyChangeRecord): boolean {
  if (!c.signed || c.proposal_id === null) return c.signed;
  const then: Then = { seq: c.seq, at: new Date(c.ts), value: () => "on" }; // the PIN fallback: as its own changes say
  if (countingLegs(db, then).counting.length === 0) return true;
  try {
    const p = db.prepare("SELECT terms_sha256 FROM proposals WHERE proposal_id = ?").get(c.proposal_id) as { terms_sha256: string } | undefined;
    return !!p && legMissing(db, signedAs(db, c.proposal_id, p.terms_sha256), false, then) === null;
  } catch {
    return false; // its records cannot be read: nothing is loosened by it
  }
}

/** The amount above which a payment needs the leg, in cents, as the policy says (src/policy/pqLarge.ts); null: off. */
function largeLimit(db: DB, then: Then | null = null): number | null {
  const before = <T extends { seq: number }>(xs: T[]) => xs.filter((x) => !then || x.seq < then.seq);
  let defaults: { seq: number; payload_json: string }[] = [], row: string | undefined;
  try { defaults = before(db.prepare("SELECT seq, payload_json FROM audit_log WHERE event = ? AND subject = ?").all(SYSTEM_DEFAULT_EVENT, PQ_LARGE_KEY) as typeof defaults); } catch { /* no audit log here */ }
  if (then) row = then.value(PQ_LARGE_KEY);
  else try { row = (db.prepare("SELECT value FROM settings WHERE key = ?").get(PQ_LARGE_KEY) as { value: string } | undefined)?.value; } catch { /* no settings */ }
  const changes = before(policyChangeRecords(db, PQ_LARGE_KEY));
  return largeLimitOf({
    changes: changes.map((c) => ({ ...c, signed: loosenedInFull(db, c) })), row,
    defaults: defaults.flatMap((d) => { try { const v = (JSON.parse(d.payload_json) as { value?: unknown }).value; return typeof v === "string" ? [v] : []; } catch { return []; } }),
  });
}

/** Whether the company bound a post-quantum leg that counts (countingLegs), whatever its rules ask today. */
export const hasCountingLeg = (db: DB): boolean => countingLegs(db).counting.length > 0;

/** The amount above which this company's payments need the leg now ("10000.00"), or null: off, or no leg bound yet. */
export function pqLargeAbove(db: DB): string | null {
  const limit = largeLimit(db);
  return limit !== null && countingLegs(db).counting.length > 0 ? fromCents(limit) : null;
}

/** The amount the policy says, in force or waiting for the company's first leg: what the payment's page offers it above. */
export function pqLargeOffer(db: DB, p: { kind: string; terms_json: string }, now: Date): string | null {
  const limit = largeLimit(db);
  return limit !== null && p.kind !== "policy_change" && isLarge(db, p, limit, now) ? fromCents(limit) : null;
}

/**
 * Whether these terms need the post-quantum leg's signature beside the passkey: "all", every approval of this company
 * does (pqRequired); "large", these do (a payment above approval.pq_large_eur, or a change that would let one pass
 * without it); null, they do not. Null too while the company has no leg that counts: nobody is locked out. `ran`: the
 * payment began, so its payee's earlier payments are not weighed once more.
 */
export function pqAsked(db: DB, p: { kind: string; terms_json: string } | null, now = new Date(), then: Then | null = null, ran = false): "all" | "large" | null {
  if (pqRequired(db, then)) return "all";
  const limit = p ? largeLimit(db, then) : null;
  if (!p || limit === null || countingLegs(db, then).counting.length === 0) return null;
  return isLarge(db, p, limit, now, ran || then ? { parts: false } : {}) ? "large" : null;
}

const proposalRow = (db: DB, id: string) => (db.prepare("SELECT kind, terms_json FROM proposals WHERE proposal_id = ?").get(id) as { kind: string; terms_json: string } | undefined) ?? null;
/** pqAsked of a stored proposal (or of the signed batch it is a line of), for what a notary is told. */
export function pqAskedFor(db: DB, proposalId: string, now: Date): boolean {
  const sha = (db.prepare("SELECT terms_sha256 FROM proposals WHERE proposal_id = ?").get(proposalId) as { terms_sha256: string } | undefined)?.terms_sha256;
  return pqAsked(db, proposalRow(db, sha ? signedAs(db, proposalId, sha).proposalId : proposalId), now) !== null;
}

interface SignedAs { asked: string; proposalId: string; termsSha256: string; signers: string[] }
/** What the passkeys signed for this proposal: its own terms, or for a line of a signed batch the batch's. */
function signedAs(db: DB, proposalId: string, termsSha256: string): SignedAs {
  const signersOf = (id: string, sha: string) => (db.prepare("SELECT DISTINCT credential_id FROM passkey_assertions WHERE proposal_id = ? AND terms_sha256 = ?").all(id, sha) as { credential_id: string }[]).map((r) => r.credential_id);
  const own = signersOf(proposalId, termsSha256);
  if (!own.length) {
    const b = db.prepare("SELECT l.batch_id AS id, p.terms_sha256 AS sha FROM batch_lines l JOIN proposals p ON p.proposal_id = l.batch_id WHERE l.proposal_id = ? AND l.terms_sha256 = ? ORDER BY l.batch_id DESC LIMIT 1").get(proposalId, termsSha256) as { id: string; sha: string } | undefined;
    if (b) return { asked: proposalId, proposalId: b.id, termsSha256: b.sha, signers: signersOf(b.id, b.sha) };
  }
  return { asked: proposalId, proposalId, termsSha256, signers: own };
}

/**
 * The execution guard's post-quantum half: when the company requires the leg (or these terms do: pqAsked), every
 * hardware key whose signature is stored for these terms must have a stored signature of its bound leg over the very same terms that verifies now
 * (synchronously, @noble/post-quantum), by a leg that is still active while nothing has run (`live`). A line of a
 * signed batch is held to its batch's. Null: nothing missing. `then` (a paid payment's dossier, never the guard): whether
 * the leg was required, and whether a PIN unlocked it well enough, as the rules stood at the approval.
 */
export function pqLegRefusal(db: DB, proposalId: string, termsSha256: string, live: boolean, then: Then | null = null): string | null {
  const s = signedAs(db, proposalId, termsSha256);
  const asked = pqAsked(db, proposalRow(db, s.proposalId), new Date(), then, !live);
  return asked === null ? null : legMissing(db, s, live, then, asked === "large" ? "for a payment above its limit for one (approval.pq_large_eur)" : undefined);
}

/** Why the legs of the passkeys that signed do not all stand behind what they signed, or null when they do. */
function legMissing(db: DB, s: SignedAs, live: boolean, then: Then | null, rule = "beside every passkey (approval.pq_required)"): string | null {
  const { asked: proposalId, signers } = s, target = s;
  if (!signers.length) return `${proposalId}: this company requires the post-quantum signature beside the passkey, and no passkey signature is stored for its terms`;
  for (const partner of signers) {
    const rows = db.prepare("SELECT a.assertion_json, l.* FROM pq_leg_assertions a JOIN pq_legs l ON l.credential_id = a.credential_id WHERE a.proposal_id = ? AND a.terms_sha256 = ? AND a.partner_credential_id = ? AND l.partner_credential_id = ?")
      .all(target.proposalId, target.termsSha256, partner, partner) as (PqLegRow & { assertion_json: string })[];
    // An approver with no post-quantum key at all is refused with that reason (X-PLAN-029), never a silent fallback.
    const hasLeg = hasTable(db, "pq_legs") && db.prepare("SELECT 1 FROM pq_legs WHERE partner_credential_id = ? LIMIT 1").get(partner) !== undefined;
    let why = `no post-quantum signature of the key bound to passkey ${partner.slice(0, 8)} is stored for these terms`;
    if (!hasLeg && !rows.length) why += `: passkey ${partner.slice(0, 8)} has no post-quantum key bound, and this company requires one ${rule}; bind one, or the CFO switches the requirement off with a signed policy change`;
    const ok = rows.some((row) => {
      if (live && row.status !== "ACTIVE") { why = "the post-quantum key that signed was removed since: nothing it signed runs before it is signed again"; return false; }
      let r: AuthenticationResponseJSON;
      try { r = JSON.parse(row.assertion_json) as AuthenticationResponseJSON; } catch { why = "the stored post-quantum signature cannot be read"; return false; }
      const v = verifyStoredSignature(r, target.termsSha256, row);
      if (!v.ok) { why = `the stored post-quantum signature does not verify over the exact terms (${v.reason})`; return false; }
      const uv = uvRefusal(db, String(r?.response?.authenticatorData ?? ""), row.aaguid, then);
      if (uv) { why = uv; return false; }
      return true;
    });
    if (!ok) return `${proposalId}: approved by passkey, but ${why}`;
  }
  return null;
}
