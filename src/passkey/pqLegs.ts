// Hybrid post-quantum approval (passkey + ML-DSA-87, or ML-DSA-65): the ledger's keys, the company's "require hybrid
// approvals" policy and the ML-DSA leg of each approval, checked synchronously (the execution guard is one transaction)
// and at intake. Imports nothing that verifies a passkey, so the guard (src/policy/signedApproval.ts) and the ledger
// (src/passkey/ledger.ts) can use it without a cycle; src/passkey/pqApproval.ts enrols and removes keys and changes the
// policy. src/passkey/pqShared.ts says what is signed.
//
// "Require hybrid approvals" (per company): on for a company whose first approval key is enrolled from now on (a new
// company), off for one that had keys before (an existing company) until every one of its approval keys is hybrid, when
// it turns on by itself. It takes effect ("armed") once the company has had a post-quantum approval key: a new company
// whose authenticators give no PRF output keeps approving with classical keys (labelled), and the requirement starts the
// day one of its keys becomes hybrid. Armed and on, an approval by a classical key is refused at intake and at execution,
// and the last way back is a change both legs sign (pqApproval.ts setRequireHybrid).

import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import type { DB } from "../db/open.js";
import { loadPasskeyMlDsa, ML_DSA_COSE, mlDsaVerifies, type MlDsaKey } from "./mlDsa.js";
import {
  CLASSICAL_WORDS, HYBRID_WORDS, hybridWords, PQ_APPROVE_TAG, PQ_IV_BYTES, PQ_PUBLIC_KEY_BYTES, PQ_SIGNATURE_BYTES, PQ_VERSION, PQ_WRAPPED_BYTES, pqAlg,
  pqContext, pqMessage,
} from "./pqShared.js";

export { CLASSICAL_WORDS, HYBRID_WORDS };

export const HEX64 = /^[0-9a-f]{64}$/;
export const B64URL = /^[A-Za-z0-9_-]+$/;
export const b64len = (bytes: number) => Math.ceil((bytes * 4) / 3);
export const sha256 = (b: Uint8Array | string) => createHash("sha256").update(b).digest();
export const bytes = (s: string) => new Uint8Array(Buffer.from(s, "base64url"));

export interface PqKeyRow {
  key_id: string; credential_id: string; company_id: string; alg: number; version: number; public_key: string; wrapped_seed: string; iv: string;
  enrol_assertion_json: string; pop_signature: string; enrolled_at: string; status: "ACTIVE" | "REVOKED"; revoked_at: string | null; removal_json: string | null;
}

/** The ML-DSA leg an approval carries: which key, and its signature (base64url). */
export const PqLeg = z.object({ key_id: z.string().regex(HEX64), signature: z.string().regex(B64URL).max(b64len(PQ_SIGNATURE_BYTES)) }).strict();
export type PqLegBody = z.infer<typeof PqLeg>;

/**
 * A passkey assertion as a page sends it (the same shape process.ts accepts), with one rule more: no PRF output. toJSON()
 * puts the PRF output in clientExtensionResults (WebAuthn L3 10.1.4); it is the key to the wrapped seed and must never
 * leave the browser, so a credential that carries one is refused, never stored.
 */
export const PRF_OUTPUT_SENT = "the credential carries the passkey's PRF output (clientExtensionResults.prf.results): that is the key to the post-quantum approval key and never leaves the browser; nothing was stored";
export function carriesPrfOutput(credential: unknown): boolean {
  const r = (credential as { clientExtensionResults?: { prf?: { results?: unknown } } } | null)?.clientExtensionResults;
  return !!r && typeof r === "object" && !!r.prf && typeof r.prf === "object" && r.prf.results !== undefined;
}
const Assertion = z.object({
  id: z.string().regex(B64URL).max(1024), rawId: z.string().regex(B64URL).max(1024), type: z.literal("public-key"),
  clientExtensionResults: z.record(z.string(), z.unknown()), authenticatorAttachment: z.enum(["platform", "cross-platform"]).optional(),
  response: z.object({ clientDataJSON: z.string().regex(B64URL).max(8192), authenticatorData: z.string().regex(B64URL).max(8192), signature: z.string().regex(B64URL).max(8192), userHandle: z.string().regex(B64URL).max(512).optional() }),
}).refine((c) => !carriesPrfOutput(c), { message: PRF_OUTPUT_SENT });

export const PqEnrolBody = z.object({
  credential: Assertion,
  version: z.literal(PQ_VERSION), alg: z.union([z.literal(-50), z.literal(-49)]),
  key_id: z.string().regex(HEX64),
  public_key: z.string().regex(B64URL).max(b64len(PQ_PUBLIC_KEY_BYTES)),
  wrapped_seed: z.string().regex(B64URL).max(b64len(PQ_WRAPPED_BYTES)),
  iv: z.string().regex(B64URL).max(b64len(PQ_IV_BYTES)),
  pop_signature: z.string().regex(B64URL).max(b64len(PQ_SIGNATURE_BYTES)),
}).strict();
export const PqRemoveBody = z.object({ credential: Assertion, key_id: z.string().regex(HEX64), signature: z.string().regex(B64URL).max(b64len(PQ_SIGNATURE_BYTES)) }).strict();
/** A change of "require hybrid approvals": on or off, the policy's next version, both legs over its binding. */
export const PqPolicyBody = z.object({ on: z.boolean(), version: z.number().int().min(1).max(1_000_000), credential: Assertion, key_id: z.string().regex(HEX64), signature: z.string().regex(B64URL).max(b64len(PQ_SIGNATURE_BYTES)) }).strict();

interface CompanyRow { company_id: string; require_hybrid: number | null; require_version: number; require_since: string | null; require_how: string | null; armed_at: string | null }

function companyRow(db: DB, now: Date): CompanyRow {
  const get = () => db.prepare("SELECT company_id, require_hybrid, require_version, require_since, require_how, armed_at FROM pq_company WHERE one = 1").get() as CompanyRow | undefined;
  const row = get();
  if (row) return row;
  db.prepare("INSERT OR IGNORE INTO pq_company (one, company_id, created_at) VALUES (1, ?, ?)").run(`co_${randomBytes(16).toString("base64url")}`, now.toISOString());
  return get()!;
}

/** The company's id in every binding and wrapping: made once, at random, the first time it is asked for. */
export function pqCompanyId(db: DB, now = new Date()): string {
  return companyRow(db, now).company_id;
}

/** The company's "require hybrid approvals": on or off, whether it is armed (a post-quantum key existed), how it was set, its version. */
export interface HybridPolicy { on: boolean; armed: boolean; enforced: boolean; how: string; since: string | null; version: number }
export function hybridPolicy(db: DB): HybridPolicy {
  // Read only: a ledger whose company row was never made has the defaults (off, not armed).
  const r = (db.prepare("SELECT company_id, require_hybrid, require_version, require_since, require_how, armed_at FROM pq_company WHERE one = 1").get() as CompanyRow | undefined)
    ?? { company_id: "", require_hybrid: null, require_version: 0, require_since: null, require_how: null, armed_at: null };
  const on = r.require_hybrid === 1;
  return { on, armed: r.armed_at !== null, enforced: on && r.armed_at !== null, how: r.require_how ?? "existing company: off until every approval key is hybrid", since: r.require_since, version: r.require_version };
}

/** Sets the policy (inside the caller's transaction). */
export function writeHybridPolicy(db: DB, on: boolean, how: string, now: Date): void {
  companyRow(db, now);
  db.prepare("UPDATE pq_company SET require_hybrid = ?, require_version = require_version + 1, require_since = ?, require_how = ? WHERE one = 1").run(on ? 1 : 0, now.toISOString(), how.slice(0, 200));
}

/**
 * A new company's default (the ledger's first approval key ever is being enrolled): "require hybrid approvals" on. Called
 * by recordPasskey before it inserts the key; an existing company (keys before) is left off. True when it set it.
 */
export function defaultHybridPolicyForNewCompany(db: DB, now: Date): boolean {
  if (db.prepare("SELECT 1 FROM passkeys LIMIT 1").get()) return false;
  const r = companyRow(db, now);
  if (r.require_hybrid !== null) return false;
  writeHybridPolicy(db, true, "new company: on by default", now);
  return true;
}

/** Marks the company armed (its first post-quantum key), and turns an existing company's policy on once every key is hybrid. */
export function afterPqEnrolment(db: DB, now: Date): { turnedOn: boolean } {
  const r = companyRow(db, now);
  if (r.armed_at === null) db.prepare("UPDATE pq_company SET armed_at = ? WHERE one = 1").run(now.toISOString());
  const classical = (db.prepare("SELECT credential_id FROM passkeys WHERE status = 'ACTIVE'").all() as { credential_id: string }[]).filter((k) => !activePqKey(db, k.credential_id));
  if (r.require_hybrid === null && classical.length === 0) {
    writeHybridPolicy(db, true, "existing company: on since every approval key became hybrid", now);
    return { turnedOn: true };
  }
  return { turnedOn: false };
}

export const REQUIRE_HYBRID = "this company requires hybrid approvals (passkey + ML-DSA), and this approval key is classical (no post-quantum leg): add post-quantum protection to it with a passkey that supports PRF, or approve with a hybrid key; nothing was approved";

/** The passkey's ACTIVE post-quantum approval key, or null (a classical passkey). */
export function activePqKey(db: DB, credentialId: string): PqKeyRow | null {
  return (db.prepare("SELECT * FROM pq_approval_keys WHERE credential_id = ? AND status = 'ACTIVE'").get(credentialId) as PqKeyRow | undefined) ?? null;
}

/** The key that was ACTIVE for the passkey at `at` (enrolled by then and not yet removed), or null. */
function pqKeyAt(db: DB, credentialId: string, at: string): PqKeyRow | null {
  const t = Date.parse(at);
  const rows = db.prepare("SELECT * FROM pq_approval_keys WHERE credential_id = ? ORDER BY enrolled_at").all(credentialId) as PqKeyRow[];
  return rows.find((k) => Date.parse(k.enrolled_at) <= t && (k.revoked_at === null || Date.parse(k.revoked_at) > t)) ?? null;
}

/** Whether any passkey of this ledger has an ACTIVE post-quantum approval key (a Worker then loads the ML-DSA code). */
export function hasPqApprovalKey(db: DB): boolean {
  return !!db.prepare("SELECT 1 FROM pq_approval_keys WHERE status = 'ACTIVE' LIMIT 1").get();
}

/** Each active passkey and whether it is hybrid or classical, for the console and the status. */
export function approvalKeyKinds(db: DB): { credential_id: string; label: string; kind: "hybrid" | "classical"; words: string; pq_key_id: string | null; pq_alg: string | null; pq_enrolled_at: string | null }[] {
  const keys = db.prepare("SELECT credential_id, label FROM passkeys WHERE status = 'ACTIVE' ORDER BY enrolled_at, credential_id").all() as { credential_id: string; label: string }[];
  return keys.map((k) => {
    const pq = activePqKey(db, k.credential_id);
    const name = pq ? pqAlg(pq.alg)?.name ?? null : null;
    return { credential_id: k.credential_id, label: k.label, kind: pq ? "hybrid" as const : "classical" as const, words: pq ? hybridWords(name ?? undefined) : CLASSICAL_WORDS, pq_key_id: pq?.key_id ?? null, pq_alg: name, pq_enrolled_at: pq?.enrolled_at ?? null };
  });
}

/** What a page needs to unwrap and use the keys of these passkeys: never the seed, which the server does not have. */
export function pqKeyRecords(db: DB, credentialIds: string[], now = new Date()): { company_id: string; policy: HybridPolicy; keys: { key_id: string; credential_id: string; company_id: string; version: number; alg: number; wrapped_seed: string; iv: string; enrolled_at: string }[] } {
  const company = pqCompanyId(db, now);
  const keys = credentialIds.map((id) => activePqKey(db, id)).filter((k): k is PqKeyRow => !!k)
    .map((k) => ({ key_id: k.key_id, credential_id: k.credential_id, company_id: k.company_id, version: k.version, alg: k.alg, wrapped_seed: k.wrapped_seed, iv: k.iv, enrolled_at: k.enrolled_at }));
  return { company_id: company, policy: hybridPolicy(db), keys };
}

/** The ML-DSA key of a row (its alg's parameters, src/passkey/mlDsa.ts), or an Error. */
export function keyOf(row: Pick<PqKeyRow, "public_key" | "alg">): MlDsaKey | Error {
  const params = pqAlg(row.alg) ? ML_DSA_COSE[row.alg] : undefined;
  if (!params) return new Error(`a post-quantum approval key is ML-DSA-65 (-49) or ML-DSA-87 (-50), not COSE alg ${String(row.alg)}`);
  const pub = bytes(row.public_key);
  if (pub.length !== params.publicKey) return new Error(`an ${params.name} public key is ${params.publicKey} bytes, not ${pub.length}`);
  return { alg: row.alg, params, pub };
}

/** Whether `signature` is the key's ML-DSA signature over `tag` ‖ hash, context `tag`. Throws when the library is not loaded. */
export function pqVerifies(row: Pick<PqKeyRow, "public_key" | "alg">, tag: string, hashHex: string, signature: string): boolean {
  if (!B64URL.test(signature)) return false;
  const key = keyOf(row);
  if (key instanceof Error) return false;
  return mlDsaVerifies(key, pqMessage(tag, hashHex), bytes(signature), pqContext(tag));
}

const nameOf = (row: Pick<PqKeyRow, "alg">) => pqAlg(row.alg)?.name ?? "ML-DSA";
export const NO_LIB = "a hybrid approval key cannot be checked here: @noble/post-quantum (ML-DSA) is not available; nothing was approved";
export const PQ_LEG_MISSING = "this passkey has a post-quantum approval key (hybrid post-quantum approval): an approval needs its ML-DSA signature over the same terms as well; nothing was approved";

export type LegVerdict = { ok: true; key: PqKeyRow | null } | { ok: false; code: "pq_leg_missing" | "pq_leg_invalid"; reason: string };

/**
 * The ML-DSA leg of an approval the passkey `credentialId` signed over `signedSha256`, checked at intake: required once
 * the passkey has an ACTIVE key, refused when it has none; and a classical key approves nothing while the company's
 * "require hybrid approvals" is in force. The caller has verified the passkey's own signature.
 */
export async function approvalLeg(db: DB, credentialId: string, signedSha256: string, leg: PqLegBody | undefined): Promise<LegVerdict> {
  const key = activePqKey(db, credentialId);
  if (!key) {
    if (leg) return { ok: false, code: "pq_leg_invalid", reason: "this passkey has no post-quantum approval key enrolled (it is classical), yet a post-quantum signature came with it; nothing was approved" };
    return hybridPolicy(db).enforced ? { ok: false, code: "pq_leg_missing", reason: REQUIRE_HYBRID } : { ok: true, key: null };
  }
  if (!leg) return { ok: false, code: "pq_leg_missing", reason: PQ_LEG_MISSING };
  if (leg.key_id !== key.key_id) return { ok: false, code: "pq_leg_invalid", reason: "the post-quantum signature names another key than this passkey's post-quantum approval key; nothing was approved" };
  if (!(await loadPasskeyMlDsa())) return { ok: false, code: "pq_leg_invalid", reason: NO_LIB };
  try {
    return pqVerifies(key, PQ_APPROVE_TAG, signedSha256, leg.signature) ? { ok: true, key }
      : { ok: false, code: "pq_leg_invalid", reason: `the post-quantum (${nameOf(key)}) signature does not verify over these exact terms with this passkey's key; nothing was approved` };
  } catch {
    return { ok: false, code: "pq_leg_invalid", reason: NO_LIB };
  }
}

/** Stores the verified leg beside the passkey assertion it went with (call inside the approval's transaction). */
export function storePqLeg(db: DB, a: { assertionSha256: string; proposalId: string; key: PqKeyRow; signedSha256: string; signature: string }, now = new Date()): void {
  db.prepare("INSERT INTO pq_approval_signatures (assertion_sha256, proposal_id, key_id, signed_sha256, signature, verified_at) VALUES (?, ?, ?, ?, ?, ?)")
    .run(a.assertionSha256, a.proposalId, a.key.key_id, a.signedSha256, a.signature, now.toISOString());
}

/**
 * The execution guard's and `npm run verify`'s re-check of one stored passkey signature's ML-DSA leg: why it does not
 * stand, or null. Synchronous (the guard is one transaction). `signed` is the hash recomputed from the stored terms;
 * `live`: the proposal has not begun, so the key must still be ACTIVE, and while "require hybrid approvals" is in force a
 * signature without a leg does not count.
 */
export function storedLegRefusal(db: DB, s: { assertion_sha256: string; credential_id: string; verified_at: string }, signed: string, live: boolean): string | null {
  const who = s.credential_id.slice(0, 8);
  const leg = db.prepare("SELECT * FROM pq_approval_signatures WHERE assertion_sha256 = ?").get(s.assertion_sha256) as
    { key_id: string; signed_sha256: string; signature: string } | undefined;
  const required = pqKeyAt(db, s.credential_id, s.verified_at);
  if (!leg) {
    if (required) return `passkey ${who} signed without its post-quantum leg, though it had a post-quantum approval key then (hybrid approval needs both)`;
    if (live && hybridPolicy(db).enforced) return `passkey ${who}'s signature has no post-quantum leg, and this company requires hybrid approvals: a classical signature does not count before the payment begins`;
    return null;
  }
  const key = db.prepare("SELECT * FROM pq_approval_keys WHERE key_id = ?").get(leg.key_id) as PqKeyRow | undefined;
  if (!key || key.credential_id !== s.credential_id) return `the post-quantum leg of passkey ${who}'s signature names a key that is not that passkey's`;
  if (required && required.key_id !== key.key_id) return `the post-quantum leg of passkey ${who}'s signature is by another key than the one enrolled for it then`;
  if (live && key.status !== "ACTIVE") return `the post-quantum key of passkey ${who} was removed before the payment began: its leg counts only while the key is active`;
  if (leg.signed_sha256 !== signed) return `the post-quantum leg of passkey ${who} signed other terms`;
  try {
    return pqVerifies(key, PQ_APPROVE_TAG, signed, leg.signature) ? null : `the post-quantum (${nameOf(key)}) leg of passkey ${who} does not verify over the exact terms`;
  } catch (e) {
    return (e as Error).message.slice(0, 240);
  }
}
