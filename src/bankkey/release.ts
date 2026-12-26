// The bank key, released per payment by the notary quorum (docs/security/bank-key-quorum.md). Purser holds no usable
// Airwallex payout credential: the ledger holds the manifest only, each notary one share sealed to its own key. For one
// approved payout, execute() (src/executors/index.ts) asks here, before the executor runs:
//
//   1. a one-use X-Wing key pair and a 32-byte nonce are made in memory; the executor's two pinned identity keys (Ed25519
//      and ML-DSA-65, named in the manifest) both sign the same bytes, the one-use key with the nonce, the terms hash,
//      the request id and the time (purser.bank-key.release/v3; a notary refuses a request either half is missing from);
//   2. each notary the manifest names, in order, is sent the exact canonical terms, the CFO's stored passkey assertions
//      and the notaries' stored co-signatures (askNotaries got them), until k have released; each checks it all itself
//      (notary/src/bankKey.ts) and answers its share sealed to the one-use key, bound to these terms, this request id,
//      this nonce and a not-after a minute or two ahead, with its release record signed (Ed25519 AND ML-DSA-65);
//   3. each answer is untrusted until verified: parsed with zod, every bound field compared with what was asked, both
//      signature halves checked against the notary's keys pinned in the notary policy, the share opened (a share for
//      other terms, another request or another nonce does not open) and found to be that notary's share of this set;
//      each release is appended to the company's release log (RFC 9162 leaves, its root in the audit row);
//   4. with k shares: the credential is rebuilt (checked against the set's commitment), the shares wiped, the release
//      recorded for the execution guard (src/bankkey/vault.ts bankKeyRefusal); fewer: all wiped, and the payment WAITS
//      (BankKeyWaiting). Nothing here falls back to a key the host holds.
//   The same payment may ask again, on this approval or a new one: a notary releases for it again once its last share no
//   longer opens, MAX_RELEASES times at most (its own rule). So a notary is not asked before that, nor while the others
//   cannot make up k with it, and nobody is asked once the payout began on a released key (bankKeyUsedRefusal).
//
// The rebuilt credential is a HeldBankKey: used once, for one Airwallex login (POST /authentication/login, the only
// call that takes the key; Airwallex answers a bearer token valid 30 minutes), then wiped. The payout runs on that
// token alone (quorumAccessToken), which this process forgets when the payment ends. Neither the key nor the token is
// written anywhere: not the ledger, not a log, not the audit (hashes and ids only).

import { sign, type KeyObject, createPrivateKey, createPublicKey } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { z } from "zod";
import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { canonicalTerms, termsHash, type Terms } from "../lib/terms.js";
import { signedHashRefusal } from "../policy/hashFirst.js";
import { approvalSignatureRefusal } from "../policy/signedApproval.js";
import { hybridProblem, loadNotaryPq } from "../notary/cosignature.js";
import { notaryTransportOf, type NotaryTransport } from "../notary/client.js";
import { legAssertionsFor } from "../passkey/pqLeg.js";
import { pqAskedFor } from "../passkey/pqLegGuard.js";
import { notaryRequirement } from "../notary/guard.js";
import { leafHashOf, rootOf } from "../keylog/merkle.js";
import { secureRandomBytes } from "../crypto/random.js";
import type { AirwallexAccessToken } from "../airwallex/client.js";
import { SANDBOX_BASE } from "../airwallex/client.js";
import { apiVersionHeader } from "../airwallex/apiVersion.js";
import { BANK_KEY_KINDS, BANK_KEY_REFUSED, bankKeyManifest, bankKeyUsedRefusal, ensureBankKeyTables } from "./vault.js";

import {
  b64u, BANK_KEY_RELEASE_V2, BANK_KEY_RELEASE_V3, canonicalJson, combineShareBytes, decodeAirwallexCredential, EXECUTOR_CONTEXT, executorKeyMessage, executorKeyMessageV3, oneUseKem, openBound, RELEASE_CONTEXT,
  releaseBinding, releaseMessage, sha256Hex, shareHeader, wipe,
} from "./wire.js";

// The release request's wire version (./wire.ts, notary/src/bankKey.ts): v3, both CFO legs and the hybrid requirement
// (as v2), and the executor's signature by both of its pinned identity keys. v2 (Ed25519 alone) is sent only for a
// manifest sealed before the executor's ML-DSA-65 key was pinned; such a manifest is no longer adopted.

/** A payment that waits for the notaries: nothing was sent to the bank, and the same approval runs once they answer. */
export class BankKeyWaiting extends Error {
  constructor(message: string) { super(`${BANK_KEY_REFUSED}: ${message}`); this.name = "BankKeyWaiting"; }
}

/**
 * The host that rebuilds the key: its name in the manifest and its identity keys (secrets of that host): Ed25519, and
 * the 32-byte seed of its ML-DSA-65 key (FIPS 204 keygen), both of which sign every release request.
 */
export interface BankKeyExecutor { name: string; identity: KeyObject; mlDsaSeed?: Uint8Array }

/** The executor's ML-DSA-65 key from its seed. A dynamic import: the engine bundle never loads ML-DSA code statically (test/passkey-pq.test.ts). */
async function executorMlDsa(seed: Uint8Array): Promise<{ publicKey: Uint8Array; sign: (m: Uint8Array) => Uint8Array; wipe: () => void }> {
  const { ml_dsa65 } = await import("@noble/post-quantum/ml-dsa.js");
  const k = ml_dsa65.keygen(seed);
  return { publicKey: k.publicKey, sign: (m) => ml_dsa65.sign(m, k.secretKey, { context: new TextEncoder().encode(EXECUTOR_CONTEXT) }), wipe: () => k.secretKey.fill(0) };
}

/** A minute for the notary's clock beside this one; the most a notary releases for one payment (notary/src/bankKey.ts). */
const CLOCK_MS = 60_000;
const MAX_RELEASES = 5;

/** What each notary released under this request id so far, from the company's release log: how often, and until when the last opens. */
function releasedBefore(db: DB, requestId: string): Map<string, { times: number; last: number }> {
  const out = new Map<string, { times: number; last: number }>();
  const rows = db.prepare("SELECT json_extract(leaf_json, '$.key_id') AS key_id, json_extract(leaf_json, '$.not_after') AS at FROM bank_key_release_log WHERE json_extract(leaf_json, '$.request_id') = ?").all(requestId) as { key_id: string; at: string }[];
  for (const r of rows) { const b = out.get(r.key_id) ?? { times: 0, last: 0 }; out.set(r.key_id, { times: b.times + 1, last: Math.max(b.last, Date.parse(r.at)) }); }
  return out;
}

const HEX64 = /^[0-9a-f]{64}$/;
const releaseAnswer = z.union([
  z.strictObject({
    ok: z.literal(true),
    release: z.strictObject({
      scheme: z.literal("ed25519+ml-dsa-65"), key_id: z.string().regex(/^[0-9a-f]{16}$/), company: z.string().max(64), manifest_sha256: z.string().regex(HEX64),
      terms_sha256: z.string().regex(HEX64), request_id: z.string().max(128), nonce: z.string().max(64), executor_kid: z.string().regex(HEX64),
      sealed: z.strictObject({ enc: z.string().max(2000), ct: z.string().max(4000) }), sealed_sha256: z.string().regex(HEX64),
      released_at: z.string().max(40), not_after: z.string().max(40), ed25519: z.string().max(200), ml_dsa_65: z.string().max(6000),
    }),
    log: z.strictObject({ seq: z.string().max(20), head_sha256: z.string().regex(HEX64) }),
  }),
  z.object({ ok: z.literal(false), code: z.string().max(60), reason: z.string().max(400).optional() }),
]);

/**
 * The rebuilt credential: its bytes, used once and then wiped. A JavaScript string cannot be wiped, so the two strings
 * the login header needs are made inside `useOnce` and dropped when it returns; every byte buffer is zeroed.
 */
export class HeldBankKey {
  private used = false;
  constructor(private readonly bytes: Uint8Array, private readonly onWipe: () => void) {}
  async useOnce<T>(fn: (c: { clientId: string; apiKey: string }) => Promise<T>): Promise<T> {
    if (this.used) throw new Error("the released bank key was used once already: a new release is needed");
    this.used = true;
    try {
      return await fn(decodeAirwallexCredential(this.bytes));
    } finally {
      wipe(this.bytes);
      this.onWipe();
    }
  }
  /** Drops the key unused (the payment stopped before the login). */
  discard(): void { if (!this.used) { this.used = true; wipe(this.bytes); this.onWipe(); } }
  /** Whether every byte of the rebuilt key is zero now (the tests ask). */
  isWiped(): boolean { return this.bytes.every((b) => b === 0); }
}

/** Appends a release to the company's release log (RFC 9162 leaves); its index and the root after it. */
function logRelease(db: DB, leaf: Record<string, string>): { index: number; root: string } {
  const json = canonicalJson(leaf);
  const hash = leafHashOf(new TextEncoder().encode(json));
  const index = (db.prepare("SELECT COUNT(*) AS n FROM bank_key_release_log").get() as { n: number }).n;
  db.prepare("INSERT INTO bank_key_release_log (seq, leaf_json, leaf_hash) VALUES (?, ?, ?)").run(index, json, hash);
  const leaves = (db.prepare("SELECT leaf_hash FROM bank_key_release_log ORDER BY seq").all() as { leaf_hash: string }[]).map((r) => r.leaf_hash);
  return { index, root: rootOf(leaves) };
}

/** The release log's size and root, for an auditor or the console to compare with the notaries' own logs. */
export function bankKeyReleaseLog(db: DB): { size: number; root: string | null } {
  ensureBankKeyTables(db);
  const leaves = (db.prepare("SELECT leaf_hash FROM bank_key_release_log ORDER BY seq").all() as { leaf_hash: string }[]).map((r) => r.leaf_hash);
  return { size: leaves.length, root: leaves.length ? rootOf(leaves) : null };
}

/**
 * Asks the notary quorum for the bank key of one approved payout; the rebuilt key, or BankKeyWaiting (too few released:
 * notaries down, refused, or answers that do not verify). Throws a plain Error for a payment that is not runnable.
 */
export async function releaseBankKey(db: DB, proposalId: string, o: { executor: BankKeyExecutor; transport?: NotaryTransport; now?: () => Date }): Promise<HeldBankKey> {
  const now = o.now ?? (() => new Date());
  ensureBankKeyTables(db);
  const vault = bankKeyManifest(db);
  if (!vault) throw new BankKeyWaiting("no sealed bank key is on record for this company (run the ceremony); payouts wait, never on a stored key");
  const m = vault.manifest;
  const s = notaryRequirement(db);
  if (!s || s.problem) throw new BankKeyWaiting(`no notary policy stands (${s?.problem ?? "none is on record"}), so no notary is asked`);
  const p = db.prepare("SELECT terms_json, status FROM proposals WHERE proposal_id = ?").get(proposalId) as { terms_json: string; status: string } | undefined;
  if (!p) throw new Error(`no proposal ${proposalId}`);
  if (p.status !== "APPROVED" && p.status !== "FAILED") throw new Error(`${proposalId} is ${p.status}: no bank key is released for it`);
  const tampered = signedHashRefusal(db, proposalId) ?? approvalSignatureRefusal(db, proposalId);
  if (tampered) throw new Error(`${proposalId}: ${tampered}; no bank key is asked for`);
  const terms = JSON.parse(p.terms_json) as Terms & { transfer_request_id?: unknown };
  if (!BANK_KEY_KINDS.has(String(terms.kind))) throw new BankKeyWaiting(`a ${String(terms.kind)} is not released a bank key; pay it as single payments`);
  if (typeof terms.transfer_request_id !== "string") throw new Error(`${proposalId}: the terms name no request id`);
  const over = bankKeyUsedRefusal(db, proposalId, terms.transfer_request_id);
  if (over) throw new BankKeyWaiting(over);
  const ex = m.executors.find((e) => e.name === o.executor.name);
  const mine = Buffer.from(createPublicKey(o.executor.identity).export({ format: "jwk" }).x ?? "", "base64url").toString("base64url");
  if (!ex || ex.ed25519 !== mine) throw new BankKeyWaiting(`this host (${o.executor.name}) is not an executor the bank-key manifest pins: no notary releases to it`);
  let pq: Awaited<ReturnType<typeof executorMlDsa>> | null = null;
  if (ex.ml_dsa_65 !== undefined) {
    if (!o.executor.mlDsaSeed) throw new BankKeyWaiting(`this host (${o.executor.name}) holds no ML-DSA-65 identity key, and the manifest pins one: a release request is signed with both keys (PURSER_BANK_KEY_IDENTITY_PQ)`);
    pq = await executorMlDsa(o.executor.mlDsaSeed);
    if (Buffer.from(pq.publicKey).toString("base64url") !== ex.ml_dsa_65) { pq.wipe(); throw new BankKeyWaiting(`this host's ML-DSA-65 identity key is not the one the bank-key manifest pins for ${o.executor.name}: no notary releases to it`); }
  }
  await loadNotaryPq();
  const sha = termsHash(terms);
  const rid = terms.transfer_request_id;
  // As the notarize request (src/notary/client.ts, PAP-1 section 9.3, D1): each CFO signature, its bound post-quantum
  // leg's beside it over the same challenge, and the company's hybrid requirement, so the notary checks both legs here too.
  const passkeySigs = (db.prepare("SELECT assertion_json FROM passkey_assertions WHERE proposal_id = ? AND terms_sha256 = ? AND outcome = 'APPROVED' ORDER BY verified_at").all(proposalId, sha) as { assertion_json: string }[])
    .map((r) => JSON.parse(r.assertion_json) as { id?: unknown });
  const assertions: unknown[] = [...passkeySigs, ...legAssertionsFor(db, proposalId, sha, passkeySigs.map((a) => String(a.id)))];
  const hybridRequired = pqAskedFor(db, proposalId, now());
  let cosignatures: unknown[] = [];
  try { cosignatures = (db.prepare("SELECT cosignature_json FROM notary_cosignatures WHERE proposal_id = ? AND terms_sha256 = ? AND request_id = ?").all(proposalId, sha, rid) as { cosignature_json: string }[]).map((r) => JSON.parse(r.cosignature_json) as unknown); } catch { /* none */ }

  // Who can release now. A notary that did for this payment waits first; one that never did goes first, so that an
  // earlier one is not used up while the others are still off.
  const before = releasedBefore(db, rid);
  const waits = m.notaries.flatMap((n) => {
    const b = before.get(n.key_id);
    if (!b) return [];
    if (b.times >= MAX_RELEASES) return [{ n, why: `${n.name} released ${MAX_RELEASES} times for this payment already: a person settles it` }];
    return b.last + CLOCK_MS > now().getTime() ? [{ n, why: `${n.name} released already and can release again for this payment after ${new Date(b.last + CLOCK_MS).toISOString()}` }] : [];
  });
  const askable = m.notaries.filter((n) => s.urls[n.name] && !waits.some((x) => x.n === n)).sort((a, b) => (before.get(a.key_id)?.last ?? 0) - (before.get(b.key_id)?.last ?? 0));
  if (waits.length && askable.length < Number(m.k)) {
    pq?.wipe();
    throw new BankKeyWaiting(`${m.k} notaries must release their share for this payment, and ${askable.length === 0 ? "none" : `only ${askable.map((n) => n.name).join(" and ")}`} can now (${waits.map((x) => x.why).join("; ")}); nobody was asked and nothing was sent`);
  }

  const kem = oneUseKem();
  const nonceBytes = secureRandomBytes(32);
  const nonce = b64u(nonceBytes);
  wipe(nonceBytes);
  const nonceSha = sha256Hex(nonce);
  const sentAt = now().toISOString();
  const signed = { company: m.company, manifest_sha256: vault.sha256, terms_sha256: sha, request_id: rid, nonce, executor: ex.name, executor_kid: kem.kid, sent_at: sentAt };
  // Both executor keys over the same bytes (v3); v2's Ed25519 alone only for a manifest that pins no ML-DSA-65 key.
  const signedBytes = pq ? executorKeyMessageV3(signed) : executorKeyMessage(signed);
  let executorSigs: { executor_sig: string; executor_sig_ml_dsa_65?: string };
  try {
    executorSigs = { executor_sig: sign(null, signedBytes, o.executor.identity).toString("base64url"), ...(pq ? { executor_sig_ml_dsa_65: Buffer.from(pq.sign(signedBytes)).toString("base64url") } : {}) };
  } finally { pq?.wipe(); }
  const body = JSON.stringify({
    v: pq ? BANK_KEY_RELEASE_V3 : BANK_KEY_RELEASE_V2, company: m.company, manifest_sha256: vault.sha256, terms: canonicalTerms(terms), terms_sha256: sha, request_id: rid, assertions, hybrid_required: hybridRequired, cosignatures,
    nonce, executor: ex.name, executor_key: b64u(kem.publicKey), ...executorSigs, sent_at: sentAt,
  });
  // The link when the environment configures it, installed at this point of use if no entry point did; never plaintext.
  let send: NotaryTransport;
  try { send = o.transport ?? notaryTransportOf(db); } catch (e) { throw new BankKeyWaiting((e as Error).message.slice(0, 300)); }
  const record = (event: string, payload: Record<string, string>) => audit(db, "system", event, proposalId, { terms_sha256: sha, request_id: rid, nonce_sha256: nonceSha, ...payload }, now());
  record("bank_key.release_asked", { manifest_sha256: vault.sha256, executor: ex.name, k: m.k });
  const shares: Uint8Array[] = [];
  const released: string[] = [];
  const said: string[] = [];
  try {
    const order = before.size ? [...askable, ...m.notaries.filter((n) => !askable.includes(n))] : m.notaries;
    for (const [i, n] of order.entries()) {
      if (shares.length >= Number(m.k)) break;
      const waiting = waits.find((x) => x.n === n);
      if (waiting) { said.push(waiting.why); continue; }
      if (before.has(n.key_id) && shares.length + (askable.length - i) < Number(m.k)) { said.push(`${n.name}: not asked again, as too few others can release now`); continue; }
      const url = s.urls[n.name];
      const pinned = s.doc.quorum.notaries.find((x) => x.key_id === n.key_id && x.name === n.name);
      if (!pinned) { said.push(`${n.name}: not pinned in the notary policy in force`); continue; }
      if (!url) { said.push(`${n.name}: no URL (offline)`); continue; }
      let res: { status: number; text: string };
      try {
        res = await send(`${url}/v1/bank-key/release`, body);
      } catch (e) {
        const detail = `could not be reached: ${(e as Error).message.slice(0, 160)}`;
        record("bank_key.unreachable", { notary: n.name, detail });
        said.push(`${n.name}: ${detail}`);
        continue;
      }
      let a: z.infer<typeof releaseAnswer>;
      try { a = releaseAnswer.parse(JSON.parse(res.text)); } catch {
        record("bank_key.bad_answer", { notary: n.name, detail: `HTTP ${res.status}, unreadable` });
        said.push(`${n.name}: an answer that cannot be read (HTTP ${res.status})`);
        continue;
      }
      if (!a.ok) {
        const detail = `${a.code}: ${(a.reason ?? "").slice(0, 300)}`;
        record("bank_key.release_refused", { notary: n.name, code: a.code, detail });
        said.push(`${n.name} refused (${detail})`);
        continue;
      }
      const r = a.release;
      const bad = (why: string) => { record("bank_key.bad_answer", { notary: n.name, detail: why }); said.push(`${n.name}: ${why}`); };
      if (r.key_id !== n.key_id || r.company !== m.company || r.manifest_sha256 !== vault.sha256 || r.terms_sha256 !== sha || r.request_id !== rid || r.nonce !== nonce || r.executor_kid !== kem.kid) { bad("the release names other terms, another payout, another nonce or another key"); continue; }
      if (!(Date.parse(r.not_after) > now().getTime())) { bad("the release's window is over"); continue; }
      if (sha256Hex(canonicalJson(r.sealed)) !== r.sealed_sha256) { bad("the sealed share is not the one the release names"); continue; }
      const why = hybridProblem(releaseMessage(r), r, pinned, RELEASE_CONTEXT, "release");
      if (why) { bad(why); continue; }
      const share = openBound(kem.secretKey, kem.publicKey, r.sealed, releaseBinding({ company: m.company, manifest_sha256: vault.sha256, terms_sha256: sha, request_id: rid, nonce, not_after: r.not_after, notary_key_id: n.key_id, executor_kid: kem.kid }));
      if (!share) { bad("the share does not open for this payment"); continue; }
      const h = shareHeader(share);
      if (!h || h.setId !== m.set_id || h.commitment !== m.commitment || String(h.x) !== n.x) { wipe(share); bad(`the share is not ${n.name}'s share of the sealed bank key`); continue; }
      shares.push(share);
      released.push(n.name);
      const releaseSha = sha256Hex(canonicalJson({ ...r, sealed: r.sealed_sha256 }));
      const log = logRelease(db, { manifest_sha256: vault.sha256, notary: n.name, key_id: n.key_id, terms_sha256: sha, request_id: rid, nonce_sha256: nonceSha, release_sha256: releaseSha, released_at: r.released_at, not_after: r.not_after, notary_log_seq: a.log.seq, notary_log_head: a.log.head_sha256 });
      record("bank_key.released", { notary: n.name, key_id: n.key_id, release_sha256: releaseSha, released_at: r.released_at, not_after: r.not_after, notary_log_seq: a.log.seq, notary_log_head: a.log.head_sha256, log_index: String(log.index), log_root: log.root });
      said.push(`${n.name} released`);
    }
  } finally {
    wipe(kem.secretKey);
  }
  if (shares.length < Number(m.k)) {
    wipe(...shares);
    const detail = `${m.k} of ${m.notaries.map((n) => n.name).join(", ")} must release their share for exactly these terms, and ${released.length === 0 ? "none did" : `only ${released.join(" and ")} did`} (${said.join("; ").slice(0, 600)}); the payment waits, and never falls back to a stored key`;
    record("bank_key.waiting", { detail: detail.slice(0, 800) });
    throw new BankKeyWaiting(detail);
  }
  let key: Uint8Array;
  try {
    key = combineShareBytes(shares, { setId: m.set_id, commitment: m.commitment, k: Number(m.k) });
  } catch (e) {
    record("bank_key.waiting", { detail: (e as Error).message.slice(0, 300) });
    throw new BankKeyWaiting((e as Error).message);
  } finally {
    wipe(...shares);
  }
  db.prepare("INSERT INTO bank_key_releases (nonce_sha256, proposal_id, terms_sha256, request_id, manifest_sha256, notaries, released_at, status) VALUES (?, ?, ?, ?, ?, ?, ?, 'RELEASED')")
    .run(nonceSha, proposalId, sha, rid, vault.sha256, released.join(","), now().toISOString());
  record("bank_key.rebuilt", { notaries: released.join(","), set_id: m.set_id });
  return new HeldBankKey(key, () => record("bank_key.wiped", { notaries: released.join(",") }));
}

/** An Airwallex login with the released key: the only call the key is ever sent in. The token and its expiry. */
export type BankKeyLogin = (c: { clientId: string; apiKey: string }) => Promise<{ token: string; expiresAt: number }>;

/** The real login (Airwallex's POST /api/v1/authentication/login; the token is valid 30 minutes, per Airwallex's docs). */
export const airwallexLogin = (o: { fetchImpl?: typeof fetch; now?: () => number } = {}): BankKeyLogin => async (c) => {
  const f = o.fetchImpl ?? fetch;
  const res = await f(`${SANDBOX_BASE}/authentication/login`, {
    method: "POST", headers: { "x-client-id": c.clientId, "x-api-key": c.apiKey, "content-type": "application/json", ...apiVersionHeader("/authentication/login") }, signal: AbortSignal.timeout(30_000),
  });
  const body = (await res.json().catch(() => ({}))) as { token?: unknown; expires_at?: unknown };
  if (!res.ok || typeof body.token !== "string") throw new BankKeyWaiting(`Airwallex refused the released key's login (HTTP ${res.status}); nothing was sent`);
  const at = typeof body.expires_at === "string" ? Date.parse(body.expires_at) : NaN;
  const now = (o.now ?? Date.now)();
  return { token: body.token, expiresAt: Number.isFinite(at) ? Math.min(at, now + 30 * 60_000) : now + 30 * 60_000 };
};

/**
 * Logs in once with the released key (then wiped), and hands the payout the token alone. The token is refused once it
 * is within a minute of its end or after a 401 (invalidate): a new release is needed then, never a stored key.
 */
export async function quorumAccessToken(held: HeldBankKey, login: BankKeyLogin, now: () => number = Date.now): Promise<AirwallexAccessToken & { forget(): void }> {
  let t: { token: string; expiresAt: number } | null = await held.useOnce(login);
  return {
    async token() {
      if (!t || t.expiresAt - 60_000 <= now()) { t = null; throw new BankKeyWaiting("the token from the released key is over; a new release is needed"); }
      return t.token;
    },
    invalidate() { t = null; },
    forget() { t = null; },
  };
}


/**
 * This host's executor identity from its environment: PURSER_BANK_KEY_EXECUTOR (its name in the manifest),
 * PURSER_BANK_KEY_IDENTITY (an Ed25519 private key, PKCS#8 PEM, mode 0600) and PURSER_BANK_KEY_IDENTITY_PQ (its
 * ML-DSA-65 key's 32-byte seed in hex, mode 0600), both made by npm run bank-key -- executor-key. Null when the name or
 * the Ed25519 key is unset: then a payout under the quorum waits on this host (as it does without the ML-DSA-65 key,
 * when the manifest pins one).
 */
export function bankKeyExecutorFromEnv(env: NodeJS.ProcessEnv = process.env): BankKeyExecutor | null {
  const name = env.PURSER_BANK_KEY_EXECUTOR;
  const file = env.PURSER_BANK_KEY_IDENTITY;
  if (!name || !file) return null;
  if (!/^[A-Za-z0-9][A-Za-z0-9_-]{0,15}$/.test(name)) throw new Error("PURSER_BANK_KEY_EXECUTOR is a short name, as in the bank-key manifest");
  const privateFile = (f: string) => { if (process.platform !== "win32" && (statSync(f).mode & 0o077) !== 0) throw new Error(`${f} is readable by others; chmod 600 it`); };
  privateFile(file);
  const identity = createPrivateKey(readFileSync(file));
  if (identity.asymmetricKeyType !== "ed25519") throw new Error(`${file} is not an Ed25519 key`);
  const pqFile = env.PURSER_BANK_KEY_IDENTITY_PQ;
  if (!pqFile) return { name, identity };
  privateFile(pqFile);
  const hex = readFileSync(pqFile, "utf8").trim();
  if (!/^[0-9a-f]{64}$/.test(hex)) throw new Error(`${pqFile} is not an ML-DSA-65 seed (32 bytes, hex)`);
  return { name, identity, mlDsaSeed: new Uint8Array(Buffer.from(hex, "hex")) };
}
