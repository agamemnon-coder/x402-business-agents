// The sealed bank key (docs/security/bank-key-quorum.md): the Airwallex payout credential, split k of n and each share
// sealed to one approval notary, so that no single party (Purser Cloud's Cloudflare account, the runner, one notary)
// holds a usable credential at rest. This file is Purser's side of it:
//
//   - the ceremony (sealBankKey): where the owner holds the credential (offline), split it with Shamir over GF(2^8) and
//     seal share x to notary x's X-Wing key (./wire.ts); out come a manifest (public: who holds which share, the set's
//     commitment, who may receive a release, the window) and one sealed share per notary, which the owner installs on
//     that notary's console (notary/src/bankKey.ts installBankKey) together with the manifest. The credential is wiped;
//     the owner then deletes the key from every host and, at Airwallex, regenerates it if it was ever stored before;
//   - the ledger's record of the manifest (adoptBankKeyManifest): the manifest only, never a share, sealed or not;
//   - the company's setting (bankKeyQuorumOn: bank_key.quorum, ./rule.ts, or a pin outside the ledger);
//   - the execution guard's question (bankKeyRefusal, beside the measured engine's in src/policy/approvals.ts): with the
//     quorum on, an Airwallex payout begins only on a release for exactly its terms, recorded by ./release.ts, recent,
//     used once. A host that holds no release cannot begin one, whatever key it may hold.
//
// The manifest is canonical JSON with strings only. Its hash binds every sealed share and every release to it.

import { z } from "zod";
import { audit, type Actor } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { notaryRequirement, NO_MONEY_OUT_KINDS } from "../notary/guard.js";
import { BANK_KEY_QUORUM_DEFAULT, BANK_KEY_QUORUM_KEY } from "./rule.js";
import { BANK_KEY_FORMAT, canonicalJson, kemKid, sealBound, sha256Hex, splitCredential, storeBinding, wipe, type Sealed } from "./wire.js";

export { BANK_KEY_QUORUM_KEY };

/** The kinds that pay out with the Airwallex payout key: the quorum releases a key for these only. */
export const BANK_KEY_KINDS: ReadonlySet<string> = new Set(["invoice_payment", "supplier_payment"]);
/** How long a release stands before the execution guard uses it. Older: ask the notaries again. */
export const BANK_KEY_RELEASE_TTL_MS = 5 * 60_000;
/** How every refusal for want of a release begins: a wait, not a block (the notaries answer, and it runs). */
export const BANK_KEY_REFUSED = "bank-key quorum";

const NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,15}$/;
const HEX = (n: number) => z.string().regex(new RegExp(`^[0-9a-f]{${n}}$`));
const B64U = z.string().regex(/^[A-Za-z0-9_-]+$/);
const MONEY = /^(0|[1-9]\d{0,14})\.\d{2}$/;

export const manifestSchema = z.strictObject({
  format: z.literal(BANK_KEY_FORMAT),
  company: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/),
  rail: z.literal("airwallex"),
  /** What is sealed: an Airwallex scoped API key with the payout role's scopes, IP-allowlisted to the executors. */
  credential: z.literal("airwallex-scoped-api-key"),
  currency: z.string().regex(/^[A-Z]{3}$/),
  set_id: HEX(32),
  commitment: HEX(64),
  k: z.enum(["2", "3", "4", "5"]),
  n: z.enum(["2", "3", "4", "5"]),
  /** Share x is sealed to notaries[x-1]: its signing key id (pinned in the notary policy) and its X-Wing key id. */
  notaries: z.array(z.strictObject({ name: z.string().regex(NAME), key_id: HEX(16), kem_kid: HEX(64), x: z.enum(["1", "2", "3", "4", "5"]) })).min(2).max(5),
  /** Who may receive a release: each executor host's Ed25519 identity key (raw, base64url). Nobody else is answered. */
  executors: z.array(z.strictObject({ name: z.string().regex(NAME), ed25519: B64U })).min(1).max(5),
  /** How long a released share opens for, in seconds. */
  window_seconds: z.enum(["60", "120", "300"]),
  /** What payments at or below the notary policy's first tier (approved by code, no passkey) may total per UTC day, per notary. */
  alone_day_max: z.string().regex(MONEY),
  created_at: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/),
}).refine((m) => Number(m.k) <= Number(m.n) && m.notaries.length === Number(m.n), { message: "k of n, with one notary per share" })
  .refine((m) => m.notaries.every((x, i) => x.x === String(i + 1)), { message: "share x goes to notaries[x-1]" })
  .refine((m) => new Set(m.notaries.map((x) => x.key_id)).size === m.notaries.length && new Set(m.notaries.map((x) => x.name)).size === m.notaries.length, { message: "each notary once" });
export type BankKeyManifest = z.infer<typeof manifestSchema>;

export const manifestText = (m: BankKeyManifest): string => canonicalJson(m);
export const manifestSha256 = (m: BankKeyManifest): string => sha256Hex(manifestText(m));

/** A share as it leaves the ceremony for one notary's console: sealed to that notary's key, bound to the manifest. */
export interface SealedShareFile { format: typeof BANK_KEY_FORMAT; company: string; manifest_sha256: string; notary: string; key_id: string; kem_kid: string; sealed: Sealed }

export interface CeremonyNotary { name: string; key_id: string; kemPublic: Uint8Array }

/**
 * The ceremony. `credential` is wiped before this returns, whatever happens; so is every share. What comes out holds
 * nothing that opens without k notaries' own secret keys.
 */
export function sealBankKey(credential: Uint8Array, o: {
  company: string; currency: string; k: number; notaries: readonly CeremonyNotary[];
  executors: readonly { name: string; ed25519: string }[]; windowSeconds?: "60" | "120" | "300"; aloneDayMax?: string; now?: Date;
}): { manifest: BankKeyManifest; manifest_sha256: string; shares: SealedShareFile[] } {
  let split: ReturnType<typeof splitCredential> | null = null;
  try {
    split = splitCredential(credential, o.k, o.notaries.length);
    const manifest = manifestSchema.parse({
      format: BANK_KEY_FORMAT, company: o.company, rail: "airwallex", credential: "airwallex-scoped-api-key", currency: o.currency,
      set_id: split.setId, commitment: split.commitment, k: String(o.k), n: String(o.notaries.length),
      notaries: o.notaries.map((n, i) => ({ name: n.name, key_id: n.key_id, kem_kid: kemKid(n.kemPublic), x: String(i + 1) })),
      executors: o.executors.map((e) => ({ name: e.name, ed25519: e.ed25519 })), window_seconds: o.windowSeconds ?? "120",
      alone_day_max: o.aloneDayMax ?? "0.00", created_at: (o.now ?? new Date()).toISOString(),
    });
    const sha = manifestSha256(manifest);
    const shares = o.notaries.map((n, i): SealedShareFile => {
      const kid = kemKid(n.kemPublic);
      return { format: BANK_KEY_FORMAT, company: o.company, manifest_sha256: sha, notary: n.name, key_id: n.key_id, kem_kid: kid, sealed: sealBound(n.kemPublic, split!.shares[i]!, storeBinding({ company: o.company, manifest_sha256: sha, notary_key_id: n.key_id, kem_kid: kid })) };
    });
    return { manifest, manifest_sha256: sha, shares };
  } finally {
    wipe(credential, ...(split?.shares ?? []));
  }
}

// --- The ledger's side --------------------------------------------------------------------------------------------------

export const BANK_KEY_TABLES = `
CREATE TABLE IF NOT EXISTS bank_key_manifests (
  manifest_sha256 TEXT PRIMARY KEY, manifest_json TEXT NOT NULL, adopted_at TEXT NOT NULL, adopted_by TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS bank_key_releases (
  nonce_sha256 TEXT PRIMARY KEY, proposal_id TEXT NOT NULL, terms_sha256 TEXT NOT NULL, request_id TEXT NOT NULL,
  manifest_sha256 TEXT NOT NULL, notaries TEXT NOT NULL, released_at TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('RELEASED', 'CONSUMED'))
);
CREATE TABLE IF NOT EXISTS bank_key_release_log (
  seq INTEGER PRIMARY KEY, leaf_json TEXT NOT NULL, leaf_hash TEXT NOT NULL
);`;
export function ensureBankKeyTables(db: DB): void { db.exec(BANK_KEY_TABLES); }

/** A vault pin held outside the ledger (the runner's PURSER_BANK_KEY_PIN; tests set one per ledger). */
const pins = new WeakMap<DB, string>();
export function useBankKeyPin(db: DB, manifestSha: string | null): void {
  if (manifestSha === null) pins.delete(db);
  else pins.set(db, manifestSha);
}
const pinOf = (db: DB): string | null => {
  const p = pins.get(db) ?? process.env.PURSER_BANK_KEY_PIN ?? "";
  return /^[0-9a-f]{64}$/.test(p) ? p : null;
};

/** The manifest in force: the pinned one when a pin is set (absent from the ledger: null), else the latest adopted. */
export function bankKeyManifest(db: DB): { manifest: BankKeyManifest; sha256: string } | null {
  let rows: { manifest_sha256: string; manifest_json: string }[];
  try { rows = db.prepare("SELECT manifest_sha256, manifest_json FROM bank_key_manifests ORDER BY adopted_at DESC, rowid DESC").all() as typeof rows; } catch { rows = []; }
  const pin = pinOf(db);
  const row = pin ? rows.find((r) => r.manifest_sha256 === pin) : rows[0];
  if (!row) return null;
  const parsed = manifestSchema.safeParse(JSON.parse(row.manifest_json));
  if (!parsed.success || manifestSha256(parsed.data) !== row.manifest_sha256) return null;
  return { manifest: parsed.data, sha256: row.manifest_sha256 };
}

/** Records a manifest (never a share). Its notaries must be the ones the notary policy in force pins, by key id. */
export function adoptBankKeyManifest(db: DB, raw: unknown, by: Actor, now = new Date()): string {
  const m = manifestSchema.parse(raw);
  const s = notaryRequirement(db);
  if (!s || s.problem) throw new Error(`the bank key is not adopted: no notary policy stands (${s?.problem ?? "none is on record"})`);
  if (m.company !== s.company) throw new Error("the bank key is not adopted: it is sealed for another company");
  for (const n of m.notaries) if (!s.doc.quorum.notaries.some((p) => p.key_id === n.key_id && p.name === n.name)) throw new Error(`the bank key is not adopted: ${n.name} (${n.key_id}) is not a notary the policy pins`);
  const sha = manifestSha256(m);
  ensureBankKeyTables(db);
  db.prepare("INSERT OR IGNORE INTO bank_key_manifests (manifest_sha256, manifest_json, adopted_at, adopted_by) VALUES (?, ?, ?, ?)").run(sha, manifestText(m), now.toISOString(), by);
  audit(db, by, "bank_key.manifest_adopted", m.company, { manifest_sha256: sha, set_id: m.set_id, k: m.k, n: m.n, notaries: m.notaries.map((n) => `${n.name} ${n.key_id}`), executors: m.executors.map((e) => e.name), window_seconds: m.window_seconds }, now);
  return sha;
}

const settingValue = (db: DB): string => {
  try { return (db.prepare("SELECT value FROM settings WHERE key = ?").get(BANK_KEY_QUORUM_KEY) as { value: string } | undefined)?.value ?? BANK_KEY_QUORUM_DEFAULT; } catch { return BANK_KEY_QUORUM_DEFAULT; }
};

/**
 * Whether Airwallex payouts need a release from the notary quorum. On with a pin outside the ledger (whatever the
 * ledger says), with the setting "on", or with "auto" (the default) once a notary policy and a manifest are on record.
 * Anything unreadable in the setting counts as on.
 */
export function bankKeyQuorumOn(db: DB): boolean {
  if (pinOf(db)) return true;
  const v = settingValue(db);
  if (v === "off") return false;
  if (v !== "auto") return true;
  return notaryRequirement(db) !== null && bankKeyManifest(db) !== null;
}

/** The kind inside the signed terms (the column is a copy). */
function signedKind(db: DB, proposalId: string): string | null {
  const p = db.prepare("SELECT kind, terms_json FROM proposals WHERE proposal_id = ?").get(proposalId) as { kind: string; terms_json: string } | undefined;
  if (!p) return null;
  try { return String((JSON.parse(p.terms_json) as { kind?: unknown }).kind ?? p.kind); } catch { return p.kind; }
}

/**
 * The kinds that pay out with the Airwallex payout key: the single payouts the quorum releases a key for, and a batch of
 * them (refused while the quorum is on). Other rails hold other credentials (a bank file holds none; Alta's are on-chain
 * keys; cards use the issuing key) and are not changed by this setting.
 */
export const AIRWALLEX_PAYOUT_KINDS: ReadonlySet<string> = new Set([...BANK_KEY_KINDS, "payment_batch"]);

/** Whether this proposal pays out with the bank key under the quorum (so a release must stand before it begins). */
export function bankKeyApplies(db: DB, proposalId: string): boolean {
  if (!bankKeyQuorumOn(db)) return false;
  const kind = signedKind(db, proposalId);
  return kind !== null && !NO_MONEY_OUT_KINDS.has(kind) && AIRWALLEX_PAYOUT_KINDS.has(kind);
}

/**
 * The execution guard's question, inside its write lock: with the quorum on, a payout with the bank key begins only on a
 * release for exactly these terms, at most BANK_KEY_RELEASE_TTL_MS old, not used before; it is used up here (the
 * guard's transaction rolls that back when a later check refuses). A kind that does not pay out with the Airwallex
 * payout key never needs one; a batch of payouts is refused while the quorum is on: pay its lines. Null: it may run.
 */
export function bankKeyRefusal(db: DB, proposalId: string, termsSha256: string, now = new Date()): string | null {
  if (!bankKeyApplies(db, proposalId)) return null;
  const kind = signedKind(db, proposalId)!;
  if (!BANK_KEY_KINDS.has(kind)) return `${BANK_KEY_REFUSED}: a ${kind} is not released a bank key; pay it as single payments`;
  ensureBankKeyTables(db);
  const rows = db.prepare("SELECT nonce_sha256, terms_sha256, released_at FROM bank_key_releases WHERE proposal_id = ? AND status = 'RELEASED' ORDER BY released_at DESC").all(proposalId) as { nonce_sha256: string; terms_sha256: string; released_at: string }[];
  const usable = rows.find((r) => r.terms_sha256 === termsSha256 && now.getTime() - Date.parse(r.released_at) <= BANK_KEY_RELEASE_TTL_MS && Date.parse(r.released_at) <= now.getTime() + 60_000);
  if (!usable) {
    const why = rows.length ? "the notaries' release is for other terms, or older than five minutes" : "the approval notaries have released no bank key for this payment";
    return `${BANK_KEY_REFUSED}: ${why}; nothing runs until a quorum of them does, and never on a stored key (docs/security/bank-key-quorum.md)`;
  }
  db.prepare("UPDATE bank_key_releases SET status = 'CONSUMED' WHERE nonce_sha256 = ?").run(usable.nonce_sha256);
  audit(db, "system", "bank_key.release_used", proposalId, { terms_sha256: termsSha256, nonce_sha256: usable.nonce_sha256 }, now);
  return null;
}

/**
 * A restart's resume of a payout under the quorum (src/policy/saga.ts resumeInterrupted) is refused: it would run on
 * whatever key the host holds, and the notaries release one key per payout. The payout's row stays SUBMITTING and the
 * reconciliation looks it up by its request id and adopts it, reading only (src/payouts/reconcileOpen.ts). Null: may resume.
 */
export function bankKeyResumeRefusal(db: DB, proposalId: string): string | null {
  if (!bankKeyApplies(db, proposalId)) return null;
  return `${BANK_KEY_REFUSED}: a payout under the bank-key quorum is not resumed after a restart (the notaries release one key per payout, and this host holds none); the reconciliation looks it up by request id and adopts it, reading only`;
}
