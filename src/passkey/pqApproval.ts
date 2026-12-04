// Hybrid post-quantum approval (passkey + ML-DSA-87 by default, or ML-DSA-65), the server's half, 4 Dec.
// src/passkey/pqShared.ts says what is signed; src/passkey/pqClient.ts and pqWorker.ts are the browser's half. Nothing
// here weakens the passkey: an approval still needs the passkey's signature over SHA-256("purser/approve/v1" ‖
// terms_sha256), checked exactly as before (invariant 1), and the execution guard still re-checks it (invariant 2). This
// adds a second leg, per passkey:
//
//   - Enrolment (enrolPqKey): the passkey's assertion and an ML-DSA signature, both over a binding of the ML-DSA public
//     key's SHA-256, the credential id, the company's id and the key type. The server keeps the public key and the
//     wrapped seed it cannot open. A passkey has at most one ACTIVE key; a key id is never enrolled twice (a replayed
//     enrolment cannot bring a removed key back).
//   - Approval (approvalLeg, in processAssertion): once a passkey has an ACTIVE key, an approval it signs needs the
//     ML-DSA leg over "purser/approve-pq/v1" ‖ the same signed hash, by that key: a missing leg is refused (no
//     downgrade), as is a leg over other terms or by another key. While the company requires hybrid approvals, a
//     classical key approves nothing (src/passkey/pqLegs.ts).
//   - Execution (storedLegRefusal, in src/policy/signedApproval.ts verifiedSigners): before any transfer the stored leg
//     is verified again over the exact terms, with the key enrolled for that passkey when it signed.
//   - Removal (removePqKey) and the company's "require hybrid approvals" (setRequireHybrid): only a request both legs
//     signed. A forged classical signature alone can neither strip the leg nor turn the requirement off.
//
// What this is not: the ML-DSA key is a software key in the browser, protected by the passkey's PRF (and so by Face ID
// or the device's PIN), not a key inside the Secure Enclave or a security key. docs/security/post-quantum.md says what
// that leaves open.

import { z } from "zod";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { passkeyById, type PasskeyRow } from "./ledger.js";
import { loadPasskeyMlDsa } from "./mlDsa.js";
import {
  activePqKey, afterPqEnrolment, bytes, hybridPolicy, NO_LIB, pqCompanyId, PqEnrolBody, PqPolicyBody, PqRemoveBody, pqVerifies, PRF_OUTPUT_SENT, sha256, writeHybridPolicy,
  type PqKeyRow,
} from "./pqLegs.js";
import {
  CLASSICAL_WORDS, enrolBindingInput, hybridWords, policyBindingInput, PQ_ENROL_TAG, PQ_IV_BYTES, PQ_POLICY_TAG, PQ_REMOVE_TAG, PQ_VERSION, PQ_WRAPPED_BYTES, pqAlg,
  removeBindingInput,
} from "./pqShared.js";
import { sealRefusal } from "./seal.js";
import { assertionSha256 } from "./storedSignature.js";
import { verifyApprovalSignature } from "./webauthn.js";

export * from "./pqLegs.js";

type Done = { ok: true; key_id: string; credential_id: string; policy_on?: boolean } | { ok: false; reason: string; code?: "pq_enrol_refused" | "pq_remove_refused" | "pq_policy_refused" | "malformed" | "prf_output_sent" };

function parsed<T>(schema: z.ZodType<T>, body: unknown): { ok: true; v: T } | { ok: false; reason: string; code: "malformed" | "prf_output_sent" } {
  const r = schema.safeParse(body);
  if (r.success) return { ok: true, v: r.data };
  const prf = r.error.issues.some((i) => i.message === PRF_OUTPUT_SENT);
  return prf ? { ok: false, reason: PRF_OUTPUT_SENT, code: "prf_output_sent" } : { ok: false, reason: "malformed submission", code: "malformed" };
}

/** The passkey that signs a request about its own key: active and sealed by the enrolment ceremony. */
function signer(db: DB, credentialId: string): PasskeyRow | string {
  const pk = passkeyById(db, credentialId);
  if (!pk) return "this passkey is not enrolled";
  if (pk.status !== "ACTIVE") return "this passkey was revoked";
  return sealRefusal(db, pk) ?? pk;
}

const hex = (b: Uint8Array) => sha256(b).toString("hex");

/**
 * Enrols a passkey's post-quantum approval key (ML-DSA-87 by default, or ML-DSA-65): the passkey's assertion and the
 * key's proof of possession, both over the binding of this key, this passkey and this company, verify; the passkey has
 * no active key; the key id is new. The company is armed (its first key), and an existing company whose every approval
 * key is now hybrid turns "require hybrid approvals" on.
 */
export async function enrolPqKey(db: DB, body: unknown, now = new Date()): Promise<Done> {
  const no = (reason: string): Done => ({ ok: false, reason, code: "pq_enrol_refused" });
  const p = parsed(PqEnrolBody, body);
  if (!p.ok) return p;
  const b = p.v;
  const params = pqAlg(b.alg)!;
  const pk = signer(db, b.credential.id);
  if (typeof pk === "string") return no(pk);
  if (activePqKey(db, pk.credential_id)) return no("this passkey already has a post-quantum approval key: remove it first (a request both legs sign), then enrol another");
  if (db.prepare("SELECT 1 FROM pq_approval_keys WHERE key_id = ?").get(b.key_id)) return no("this post-quantum approval key was enrolled before; a key is never enrolled twice");
  const pub = bytes(b.public_key);
  if (pub.length !== params.publicKey) return no(`an ${params.name} public key is ${params.publicKey} bytes, not ${pub.length}`);
  if (hex(pub) !== b.key_id) return no("the key id is not SHA-256 of the public key");
  if (bytes(b.wrapped_seed).length !== PQ_WRAPPED_BYTES || bytes(b.iv).length !== PQ_IV_BYTES) return no("the wrapped seed is not a 32-byte seed under AES-256-GCM with a 96-bit IV");
  if (bytes(b.pop_signature).length !== params.signature) return no(`an ${params.name} signature is ${params.signature} bytes`);
  const company = pqCompanyId(db, now);
  const binding = hex(enrolBindingInput(sha256(pub), pk.credential_id, company, b.alg));
  const v = await verifyApprovalSignature(b.credential as AuthenticationResponseJSON, binding, pk);
  if (!v.ok) return no(`the passkey's signature over the new key does not verify: ${v.reason}`);
  if (!(await loadPasskeyMlDsa())) return no(NO_LIB);
  if (!pqVerifies({ public_key: b.public_key, alg: b.alg }, PQ_ENROL_TAG, binding, b.pop_signature)) return no(`the ${params.name} proof of possession does not verify over this key, this passkey and this company`);
  db.transaction(() => {
    db.prepare("UPDATE passkeys SET counter = ? WHERE credential_id = ? AND counter <= ?").run(v.newCounter, pk.credential_id, v.newCounter);
    db.prepare(`INSERT INTO pq_approval_keys (key_id, credential_id, company_id, alg, version, public_key, wrapped_seed, iv, enrol_assertion_json, pop_signature, enrolled_at, status)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ACTIVE')`).run(b.key_id, pk.credential_id, company, b.alg, PQ_VERSION, b.public_key, b.wrapped_seed, b.iv, JSON.stringify(b.credential), b.pop_signature, now.toISOString());
    audit(db, "human", "pq_key.enrolled", pk.credential_id, { key_id: b.key_id, alg: params.name, label: pk.label, binding, assertion_sha256: assertionSha256(b.credential as AuthenticationResponseJSON), kind: hybridWords(params.name) }, now);
    if (afterPqEnrolment(db, now).turnedOn) audit(db, "system", "pq_policy.require_hybrid_on", null, { how: "every approval key of the company is hybrid", by_key: b.key_id }, now);
  }).immediate();
  return { ok: true, key_id: b.key_id, credential_id: pk.credential_id, policy_on: hybridPolicy(db).on };
}

/**
 * Removes a passkey's post-quantum approval key: only with both legs over the removal binding of this key, this passkey
 * and this company, and never while the company requires hybrid approvals (the passkey could approve nothing afterwards;
 * turn the requirement off first, with both legs). From then on the passkey is classical again, and what the key signed
 * that has not begun does not run.
 */
export async function removePqKey(db: DB, body: unknown, now = new Date()): Promise<Done> {
  const no = (reason: string): Done => ({ ok: false, reason, code: "pq_remove_refused" });
  const p = parsed(PqRemoveBody, body);
  if (!p.ok) return p;
  const b = p.v;
  const key = db.prepare("SELECT * FROM pq_approval_keys WHERE key_id = ?").get(b.key_id) as PqKeyRow | undefined;
  if (!key || key.status !== "ACTIVE") return no("this is not an active post-quantum approval key; nothing changed");
  if (key.credential_id !== b.credential.id) return no("only the passkey this key belongs to signs its removal; nothing changed");
  const pk = signer(db, key.credential_id);
  if (typeof pk === "string") return no(pk);
  const binding = hex(removeBindingInput(key.key_id, key.credential_id, pqCompanyId(db, now)));
  const v = await verifyApprovalSignature(b.credential as AuthenticationResponseJSON, binding, pk);
  if (!v.ok) return no(`the passkey's signature over the removal does not verify: ${v.reason}; nothing changed`);
  if (!(await loadPasskeyMlDsa())) return no(NO_LIB);
  const name = pqAlg(key.alg)?.name ?? "ML-DSA";
  if (!pqVerifies(key, PQ_REMOVE_TAG, binding, b.signature)) return no(`removing a post-quantum approval key needs its own ${name} signature too (both legs); it does not verify, nothing changed`);
  if (hybridPolicy(db).enforced) return no("this company requires hybrid approvals: without its post-quantum key this passkey could approve nothing. Turn \"require hybrid approvals\" off first (a change both legs sign); nothing changed");
  db.transaction(() => {
    db.prepare("UPDATE passkeys SET counter = ? WHERE credential_id = ? AND counter <= ?").run(v.newCounter, pk.credential_id, v.newCounter);
    db.prepare("UPDATE pq_approval_keys SET status = 'REVOKED', revoked_at = ?, removal_json = ? WHERE key_id = ? AND status = 'ACTIVE'")
      .run(now.toISOString(), JSON.stringify({ credential: b.credential, signature: b.signature, binding }), key.key_id);
    audit(db, "human", "pq_key.removed", pk.credential_id, { key_id: key.key_id, label: pk.label, binding, assertion_sha256: assertionSha256(b.credential as AuthenticationResponseJSON), kind: CLASSICAL_WORDS }, now);
  }).immediate();
  return { ok: true, key_id: key.key_id, credential_id: pk.credential_id };
}

/**
 * Turns the company's "require hybrid approvals" on or off: only with both legs of a hybrid key (the passkey's assertion
 * and its ML-DSA signature) over the binding of on/off, the policy's next version and the company, so a forged classical
 * signature can neither turn it off nor replay an old change (the version moves on with every change).
 */
export async function setRequireHybrid(db: DB, body: unknown, now = new Date()): Promise<Done> {
  const no = (reason: string): Done => ({ ok: false, reason, code: "pq_policy_refused" });
  const p = parsed(PqPolicyBody, body);
  if (!p.ok) return p;
  const b = p.v;
  const key = db.prepare("SELECT * FROM pq_approval_keys WHERE key_id = ?").get(b.key_id) as PqKeyRow | undefined;
  if (!key || key.status !== "ACTIVE" || key.credential_id !== b.credential.id) return no("a change of \"require hybrid approvals\" is signed by a hybrid approval key: this passkey and post-quantum key are not one; nothing changed");
  const pk = signer(db, key.credential_id);
  if (typeof pk === "string") return no(pk);
  const current = hybridPolicy(db);
  if (b.version !== current.version + 1) return no(`this change names policy version ${b.version}, and the next is ${current.version + 1} (a replayed or stale change); nothing changed`);
  if (current.on === b.on) return no(`"require hybrid approvals" is already ${b.on ? "on" : "off"}; nothing changed`);
  const binding = hex(policyBindingInput(b.on, b.version, pqCompanyId(db, now)));
  const v = await verifyApprovalSignature(b.credential as AuthenticationResponseJSON, binding, pk);
  if (!v.ok) return no(`the passkey's signature over the change does not verify: ${v.reason}; nothing changed`);
  if (!(await loadPasskeyMlDsa())) return no(NO_LIB);
  if (!pqVerifies(key, PQ_POLICY_TAG, binding, b.signature)) return no("a change of \"require hybrid approvals\" needs the key's ML-DSA signature too (both legs); it does not verify, nothing changed");
  db.transaction(() => {
    db.prepare("UPDATE passkeys SET counter = ? WHERE credential_id = ? AND counter <= ?").run(v.newCounter, pk.credential_id, v.newCounter);
    writeHybridPolicy(db, b.on, `${b.on ? "turned on" : "turned off"} by ${pk.label} with both legs`, now);
    audit(db, "human", b.on ? "pq_policy.require_hybrid_on" : "pq_policy.require_hybrid_off", null, { by: pk.label, key_id: key.key_id, version: b.version, binding, assertion_sha256: assertionSha256(b.credential as AuthenticationResponseJSON), signature_sha256: hex(bytes(b.signature)) }, now);
  }).immediate();
  return { ok: true, key_id: key.key_id, credential_id: pk.credential_id, policy_on: b.on };
}

/**
 * `npm run verify`: every post-quantum approval key's enrolment (both legs over its binding) and removal checked again
 * from what is stored. Every ML-DSA leg of an approval is checked with its approval (reverifyPasskeyApprovals).
 */
export async function reverifyPqKeys(db: DB): Promise<{ ok: boolean; what: string; detail: string }[]> {
  const rows = db.prepare("SELECT * FROM pq_approval_keys ORDER BY enrolled_at").all() as PqKeyRow[];
  if (rows.length && !(await loadPasskeyMlDsa())) return rows.map((k) => ({ ok: false, what: `post-quantum approval key ${k.key_id.slice(0, 8)}`, detail: NO_LIB }));
  const out: { ok: boolean; what: string; detail: string }[] = [];
  for (const k of rows) {
    const what = `post-quantum approval key ${k.key_id.slice(0, 8)}`;
    const pk = passkeyById(db, k.credential_id);
    const fail = (detail: string) => out.push({ ok: false, what, detail });
    const name = pqAlg(k.alg)?.name;
    if (!pk) { fail("bound to a passkey that is not enrolled"); continue; }
    if (!name) { fail(`COSE alg ${k.alg} is not ML-DSA-65 or ML-DSA-87`); continue; }
    if (hex(bytes(k.public_key)) !== k.key_id) { fail("its key id is not SHA-256 of its public key"); continue; }
    const binding = hex(enrolBindingInput(sha256(bytes(k.public_key)), k.credential_id, k.company_id, k.alg));
    const enrol = await verifyApprovalSignature(JSON.parse(k.enrol_assertion_json) as AuthenticationResponseJSON, binding, pk, 0);
    if (!enrol.ok) { fail(`its enrolment's passkey signature does not verify: ${enrol.reason}`); continue; }
    if (!pqVerifies(k, PQ_ENROL_TAG, binding, k.pop_signature)) { fail("its proof of possession does not verify"); continue; }
    if (k.status === "REVOKED") {
      const r = (() => { try { return JSON.parse(k.removal_json ?? "null") as { credential?: AuthenticationResponseJSON; signature?: string } | null; } catch { return null; } })();
      const rb = hex(removeBindingInput(k.key_id, k.credential_id, k.company_id));
      const classical = r?.credential ? await verifyApprovalSignature(r.credential, rb, pk, 0) : { ok: false as const, reason: "no removal is stored" };
      if (!classical.ok || typeof r?.signature !== "string" || !pqVerifies(k, PQ_REMOVE_TAG, rb, r.signature)) { fail("removed without a request both legs signed"); continue; }
    }
    out.push({ ok: true, what, detail: `${name}, bound to ${pk.label}'s passkey ${k.credential_id.slice(0, 8)}: enrolment signed by both legs${k.status === "REVOKED" ? "; removed by a request both legs signed" : ", active"}` });
  }
  return out;
}
