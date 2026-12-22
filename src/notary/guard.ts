// The approval notaries, on Purser's side (docs/security/approval-notary.md): independent co-signers outside Purser
// Cloud's Cloudflare account. The CFO's passkey approval (and its post-quantum leg, when enrolled) is ALWAYS required and
// is never one of the counted notaries; on top of it, by amount, the company's notary policy asks for co-signatures:
//
//   at or below the first tier (the CFO's solo limit)   no notary
//   tier B, above the solo limit                       the CFO and any 1 of N1 (the Windows VPS), N2 (the Linux node)
//   tier C, above a higher threshold                   the CFO and 2 distinct of N1, N2, N3 (the offline recovery
//                                                      notary, brought online in a recovery ceremony)
//
// (the defaults; the tiers, k and the pinned notaries are the company's own). Each notary is pinned by its own hybrid
// key and counts once, however many co-signatures it gave. The policy is the company's enrolment with the notaries
// (src/notary/enrolment.ts), kept as a chain of versions that the guard verifies in full at every payment from a
// genesis pin held OUTSIDE the database (src/notary/policyChain.ts; money-path review, 4 Dec, finding 1): each later
// version approved by the CFO passkeys and recorded by the online notaries the version before it pinned. Each notary
// names the hash of the policy it holds in every co-signature, so a co-signature counts only under the version in force.
// A policy written into Purser's database alone (lowered k, its own notary keys and receipts, even a hash-chained audit
// row) does not chain to the pin, and refuses every payment out.
//
// The hook in the execution guard is one call: notaryRefusal, beside approvalSignatureRefusal, in beginExecution (inside
// the write lock) and hashFirst (before any outside call), and for a replacement payout. It is synchronous: it reads
// co-signatures stored before (askNotaries, src/notary/client.ts, asks from execute() before the executor runs) and
// verifies them here and now. Fail closed: too few distinct pinned notaries co-signing exactly these terms, this
// request id, under this policy, with both halves valid, and the payment is refused as unsigned: no money moves.
// Off unless a notary policy is in the database or a genesis pin is set (adoptNotaryPolicy); below the first tier nothing
// changes.
//
//   kinds the notaries co-sign (a transfer to one payee under one request id): invoice_payment, supplier_payment;
//   kinds that move no money out (exempt): a policy change, a payee change or addition, an agent onboarding, a mandate
//     replacement, a firewall call that changes a payee, the notary enrolment itself, a conversion between the company's
//     own balances;
//   any other kind (a batch, refunds, a bank file, a card or a purchase, a firewall call that moves money out): paid at
//     or below the first tier as before, by its amount in the policy's currency; above it, or with no amount the guard
//     can read, refused while a notary policy is in force (no notary co-signs those kinds).

import { createHash } from "node:crypto";
import { audit, type Actor } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { termsHash, type Terms } from "../lib/terms.js";
import { verifyCosignature, type Cosignature, type PolicyReceipt } from "./cosignature.js";
import { cents, genesisPins, readPolicyDoc, verifyChain, type NotaryPolicyDoc, type PolicyLink, type QuorumTier } from "./policyChain.js";
import { bandOf, countedPartnerOperators, notaryKeyLog, partnerTierOf, PARTNER_ENROLMENT_KIND, type NotaryKeyLog, type PartnerEntry, type PartnerReceipt, type PartnerStanding, type PartnerTier } from "./partners.js";

export { readPolicyDoc, type NotaryPolicyDoc, type QuorumTier };

export const NOTARIZED_KINDS: ReadonlySet<string> = new Set(["invoice_payment", "supplier_payment"]);
export const NO_MONEY_OUT_KINDS: ReadonlySet<string> = new Set(["policy_change", "payee_change", "payee_add", "agent_onboard", "mandate_replace", "mcp_firewall_call", "notary_enrolment", PARTNER_ENROLMENT_KIND, "fx_conversion"]);
/** The firewall's held call (src/mcpFirewall/firewall.ts FIREWALL_KIND): exempt only when it changes a payee, never when it moves money. */
const FIREWALL_KIND = "mcp_firewall_call";

/**
 * Whether terms move no money out, so no notary tier applies (4 Dec review, B2): their kind is one of NO_MONEY_OUT_KINDS,
 * except a firewall call whose signed action is anything but a payee change ("money_out", or one that cannot be read):
 * that one forwards a transfer to the upstream, and is tiered by its amount like any payment.
 */
export function movesNoMoneyOut(terms: { kind?: unknown; action?: unknown }): boolean {
  const kind = String(terms.kind);
  if (kind === FIREWALL_KIND) return terms.action === "payee_change";
  return NO_MONEY_OUT_KINDS.has(kind);
}

export const NOTARY_TABLES = `
CREATE TABLE IF NOT EXISTS notary_policy_links (
  version INTEGER PRIMARY KEY, policy_terms TEXT NOT NULL, policy_sha256 TEXT NOT NULL,
  assertions_json TEXT NOT NULL, receipts_json TEXT NOT NULL, adopted_at TEXT NOT NULL, adopted_by TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS notary_urls (name TEXT PRIMARY KEY, url TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS notary_cosignatures (
  cosignature_sha256 TEXT PRIMARY KEY, proposal_id TEXT NOT NULL, terms_sha256 TEXT NOT NULL, request_id TEXT NOT NULL,
  key_id TEXT NOT NULL, cosignature_json TEXT NOT NULL, received_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS notary_partner_cosignatures (
  cosignature_sha256 TEXT PRIMARY KEY, proposal_id TEXT NOT NULL, terms_sha256 TEXT NOT NULL, request_id TEXT NOT NULL,
  key_id TEXT NOT NULL, cosignature_json TEXT NOT NULL, received_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS notary_key_revocations (
  key_id TEXT PRIMARY KEY, device TEXT NOT NULL, revoked_at TEXT NOT NULL, report_sha256 TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS notary_device_revocations (device TEXT PRIMARY KEY, revoked_at TEXT NOT NULL, report_sha256 TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS notary_device_keys (key_id TEXT PRIMARY KEY, device TEXT NOT NULL, registered_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS notary_device_attestations (
  device TEXT PRIMARY KEY, ok INTEGER NOT NULL, attested_at TEXT NOT NULL, max_age_seconds INTEGER NOT NULL, reason TEXT
);`;

const MONEY = /^(0|[1-9]\d{0,14})\.\d{2}$/;
/** A clock difference a notary's time may be ahead of Purser's by. */
const SKEW_MS = 5 * 60_000;

/**
 * The company's notary policy as Purser keeps it: the last version of the chain, verified from the genesis pin held
 * outside the database (src/notary/policyChain.ts), or why it does not stand (`problem`), and where each notary is.
 */
export interface NotarySetting {
  company: string; policyTerms: string; policySha256: string; doc: NotaryPolicyDoc; receipts: PolicyReceipt[]; urls: Record<string, string>;
  /** When the online notaries let the last version count. */
  activeFrom: string;
  /** Why the chain does not stand (no pin, a link that does not verify); null when it does. */
  problem: string | null;
  /** The active partner notaries of the version in force, each with when it counts (./partners.ts). */
  partners: PartnerStanding[];
  /** The notary-key log of the chain (RFC 9162; every notary key registered or revoked); null when it does not stand. */
  keyLog: NotaryKeyLog | null;
  /** The verified versions before the one in force: each one's hash and the owner notaries it pinned (none when it does not stand). */
  earlier: { sha256: string; notaries: NotaryPolicyDoc["quorum"]["notaries"] }[];
  /** Every partner entry a verified version named, the since revoked ones too (none when it does not stand). */
  pastPartners: PartnerEntry[];
  /** Every partner band a verified version's tiers gave (none when it does not stand). */
  pastBands: string[];
}

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");
const brokenDoc = (): NotaryPolicyDoc => ({ kind: "notary_enrolment", company: "?", version: "1", passkeys: [], policy: { currency: "XXX", min_people: "2" }, quorum: { notaries: [], tiers: [{ above: "0.00", k: "5", from: ["unreadable"] }] } });

function linksOf(db: DB): PolicyLink[] {
  try {
    return db.prepare("SELECT version, policy_terms, policy_sha256, assertions_json, receipts_json FROM notary_policy_links ORDER BY version").all() as PolicyLink[];
  } catch {
    return []; // the table was never made
  }
}

function urlsOf(db: DB): Record<string, string> {
  try {
    return Object.fromEntries((db.prepare("SELECT name, url FROM notary_urls").all() as { name: string; url: string }[]).map((r) => [r.name, r.url]));
  } catch {
    return {};
  }
}

/**
 * The policy in force, or null when the company has none: no version in the database AND no genesis pin outside it
 * (the default: off). A version without a pin, a pin without a version, or a chain that does not verify is a policy
 * that refuses (`problem`), never one that is off.
 */
export function notaryRequirement(db: DB): NotarySetting | null {
  const links = linksOf(db);
  const pins = genesisPins(db);
  if (links.length === 0 && pins.length === 0) return null;
  return settingOf(verifyChain(links, pins), urlsOf(db));
}

function settingOf(c: ReturnType<typeof verifyChain>, urls: Record<string, string>): NotarySetting {
  if (!c.ok) return { company: "?", policyTerms: "", policySha256: "", doc: brokenDoc(), receipts: [], urls, activeFrom: "1970-01-01T00:00:00.000Z", problem: c.reason, partners: [], keyLog: null, earlier: [], pastPartners: [], pastBands: [] };
  return { company: c.doc.company, policyTerms: c.terms, policySha256: c.sha256, doc: c.doc, receipts: c.receipts, urls, activeFrom: c.activeFrom, problem: null, partners: c.partners, keyLog: notaryKeyLog(c.genesis, c.keyEvents), earlier: c.earlier, pastPartners: c.pastPartners, pastBands: c.pastBands };
}

/** Why the policy in force does not stand at `now`, or null: its chain verifies from the genesis pin, and it counts by now. */
export function policyRefusal(s: NotarySetting, now = new Date()): string | null {
  if (s.problem) return s.problem;
  if (Date.parse(s.activeFrom) > now.getTime()) return `the notary policy counts at the notaries only from ${s.activeFrom}`;
  return null;
}

/** The tier a payment falls in: by its amount in the policy's currency, else (another currency, unreadable) the strictest. */
export function tierOf(s: NotarySetting, terms: { amount?: unknown; currency?: unknown }): QuorumTier | null {
  const tiers = s.doc.quorum.tiers;
  if (typeof terms.amount !== "string" || !MONEY.test(terms.amount) || terms.currency !== s.doc.policy.currency) return tiers.at(-1) ?? null;
  const a = cents(terms.amount);
  let found: QuorumTier | null = null;
  for (const t of tiers) if (a > cents(t.above)) found = t;
  return found;
}

/**
 * Whether terms of this kind and amount need the notaries under `s`: null (they do not), or the words why they do. A
 * kind that moves no money out never does; an amount in the policy's currency at or below the first tier never does.
 */
export function notaryNeed(s: NotarySetting, terms: { kind?: unknown; action?: unknown; amount?: unknown; currency?: unknown }): string | null {
  if (movesNoMoneyOut(terms)) return null;
  const cur = s.doc.policy.currency;
  if (!tierOf(s, terms)) return null;
  const { amount, currency } = terms;
  const what = typeof amount === "string" && typeof currency === "string" ? `${currency} ${amount}` : "an amount the guard cannot read";
  return typeof currency === "string" && currency !== cur
    ? `${what} is in another currency than the notary policy (${cur}), so it counts as its highest tier`
    : `${what} is above ${cur} ${tierOf(s, terms)!.above}`;
}

/** The co-signatures on record for these terms and request id. */
function storedCosignatures(db: DB, proposalId: string, sha: string, rid: string): string[] {
  try {
    return (db.prepare("SELECT cosignature_json FROM notary_cosignatures WHERE proposal_id = ? AND terms_sha256 = ? AND request_id = ? ORDER BY received_at").all(proposalId, sha, rid) as { cosignature_json: string }[]).map((r) => r.cosignature_json);
  } catch {
    return [];
  }
}

/** The notaries (by name) whose stored co-signature verifies for these terms and count in `tier`, and the first problem. */
export function countedNotaries(s: NotarySetting, stored: string[], tier: QuorumTier, expected: { terms_sha256: string; request_id: string; expires_at: string }, now: Date): { names: Set<string>; problem: string | null; forged: boolean } {
  const names = new Set<string>();
  let problem: string | null = null;
  // A co-signature that cannot be read, is from a key no verified version of the chain ever pinned, does not verify, or is
  // dated in the future: a forgery or a tamper (Sentinel Guard's signed-terms-tamper counts it, critical: review C4).
  // One made under an EARLIER verified version of the policy, by a key that version pinned, and verifying there, is old,
  // not forged (sentinel-notary): after a policy change a notary that was offline may still hold the old version. It does
  // not count either way; the payment waits for enough co-signatures under the policy in force.
  let forged = false;
  /** An old co-signature: under an earlier verified version, from a key it pinned, verifying under it. */
  const old = (c: Cosignature): string | null => {
    const v = s.earlier.find((e) => e.sha256 === c.policy_sha256);
    const n = v?.notaries.find((x) => x.key_id === c.key_id);
    if (!v || !n) return null;
    return verifyCosignature(c, n, { terms_sha256: expected.terms_sha256, request_id: expected.request_id, policy_sha256: v.sha256 }).ok ? n.name : null;
  };
  for (const json of stored) {
    let c: Cosignature;
    try { c = JSON.parse(json) as Cosignature; } catch { problem ??= "a stored co-signature cannot be read"; forged = true; continue; }
    const n = s.doc.quorum.notaries.find((x) => x.key_id === c.key_id);
    if (!n) {
      const was = old(c);
      if (was) { problem ??= `${was}'s co-signature is under an earlier version of the notary policy: not enough co-signatures under the one in force yet`; continue; }
      problem ??= `a co-signature is from notary key ${String(c.key_id).slice(0, 16)}, which is not in the pinned set`; forged = true; continue;
    }
    if (!tier.from.includes(n.name)) { problem ??= `${n.name} does not count above ${s.doc.policy.currency} ${tier.above}`; continue; }
    const v = verifyCosignature(c, n, { terms_sha256: expected.terms_sha256, request_id: expected.request_id, policy_sha256: s.policySha256 });
    if (!v.ok) {
      if (c.policy_sha256 !== s.policySha256 && old(c)) { problem ??= `${n.name}'s co-signature is under an earlier version of the notary policy: not enough co-signatures under the one in force yet`; continue; }
      problem ??= `${n.name}: ${v.reason}`; forged = true; continue;
    }
    const at = Date.parse(c.notarized_at);
    if (!(at <= now.getTime() + SKEW_MS)) { problem ??= `${n.name}'s co-signature is dated in the future`; forged = true; continue; }
    if (!(at < Date.parse(expected.expires_at))) { problem ??= `${n.name} co-signed after the terms expired`; continue; }
    names.add(n.name); // once per notary (one pinned key each), however many co-signatures it gave
  }
  return { names, problem, forged };
}

/**
 * The key log and the devices' attestation as the guard reads them (src/notary/revocation.ts, src/attest/): the
 * notary keys revoked by a lost-laptop report, the devices reported lost (every report, whatever keys it names), and the
 * notary keys that live on a laptop (N2) with that laptop's latest attestation verdict. Unreadable tables are an empty
 * log (a fresh database has none).
 */
interface DeviceTrust { revoked: Map<string, string>; lost: Set<string>; deviceOf: Map<string, string>; attested: Map<string, { ok: boolean; at: string; max: number; reason: string | null }> }
function deviceTrust(db: DB): DeviceTrust {
  const t: DeviceTrust = { revoked: new Map(), lost: new Set(), deviceOf: new Map(), attested: new Map() };
  // Each table on its own (approval review, 4 Dec): a table that is missing (a ledger from before it existed) only ever
  // means "nothing of that kind", never that the others go unread. One try around all four let a missing later table
  // skip every pin read after it, so a pinned, unattested key counted again: fail open. A missing pin table means no key
  // is pinned (as before); a missing attestation table means no laptop attested (its pinned key does not count).
  const each = <R>(sql: string, take: (r: R) => void): void => {
    let rows: R[];
    try { rows = db.prepare(sql).all() as R[]; } catch { return; /* no such table yet */ }
    for (const r of rows) take(r);
  };
  each<{ key_id: string; device: string }>("SELECT key_id, device FROM notary_key_revocations", (r) => { t.revoked.set(r.key_id, r.device); t.lost.add(r.device); });
  each<{ device: string }>("SELECT device FROM notary_device_revocations", (r) => t.lost.add(r.device));
  each<{ key_id: string; device: string }>("SELECT key_id, device FROM notary_device_keys", (r) => t.deviceOf.set(r.key_id, r.device));
  each<{ device: string; ok: number; attested_at: string; max_age_seconds: number; reason: string | null }>("SELECT device, ok, attested_at, max_age_seconds, reason FROM notary_device_attestations", (r) => t.attested.set(r.device, { ok: r.ok === 1, at: r.attested_at, max: r.max_age_seconds, reason: r.reason }));
  return t;
}

/** Why a notary key's co-signature may not count now, or null. A revoked key never; a laptop's key only while that
 *  laptop's latest attestation passed within its max age and the laptop was not reported lost by any report, whatever
 *  keys the report named (fail closed). */
function deviceRefusal(t: DeviceTrust, keyId: string, now: Date): string | null {
  if (t.revoked.has(keyId)) return `key ${keyId.slice(0, 16)} was revoked (its device ${t.revoked.get(keyId)} was reported lost)`;
  const device = t.deviceOf.get(keyId);
  if (device === undefined) return null;
  if (t.lost.has(device)) return `key ${keyId.slice(0, 16)} is on ${device}, which was reported lost`;
  const a = t.attested.get(device);
  if (!a) return `key ${keyId.slice(0, 16)} is on ${device}, which has not attested`;
  if (!a.ok) return `key ${keyId.slice(0, 16)} is on ${device}, whose attestation failed${a.reason ? ` (${a.reason.slice(0, 80)})` : ""}`;
  const age = (now.getTime() - Date.parse(a.at)) / 1000;
  if (!(age >= 0 && age <= a.max)) return `key ${keyId.slice(0, 16)} is on ${device}, whose attestation is ${Math.round(age)} s old, over ${a.max}`;
  return null;
}

/**
 * countedNotaries with the key log and the devices' attestation applied: a revoked key's co-signature, or one by a
 * laptop's key while that laptop is unattested, is not counted (and is named as the problem). What notaryRefusal and
 * the notary client count.
 */
export function countedQuorum(db: DB, s: NotarySetting, stored: string[], tier: QuorumTier, expected: { terms_sha256: string; request_id: string; expires_at: string }, now: Date): { names: Set<string>; problem: string | null; forged: boolean } {
  const t = deviceTrust(db);
  let problem: string | null = null;
  const kept = stored.filter((json) => {
    let id = "";
    try { id = String((JSON.parse(json) as { key_id?: unknown }).key_id ?? ""); } catch { return true; }
    const why = deviceRefusal(t, id, now);
    if (!why) return true;
    const n = s.doc.quorum.notaries.find((x) => x.key_id === id);
    problem ??= `${n?.name ?? "a notary"}'s co-signature does not count: ${why}`;
    return false;
  });
  const r = countedNotaries(s, kept, tier, expected, now);
  return { names: r.names, problem: problem ?? r.problem, forged: r.forged };
}

const DEVICE_NAME = /^[a-z0-9-]{1,64}$/;

/**
 * Record a verified lost-laptop report (the engine's notaryRevoke): the notary keys it names, and the DEVICE itself for
 * every report, whatever keys it names (one that names only vault keys, or none, still stops that laptop's N2 key from
 * counting, and its attestation feed). `lost` carries the report's device when it names no key at all. Never un-revokes.
 * Returns the notary keys newly revoked.
 */
export function recordNotaryRevocations(db: DB, revocations: readonly { key_id: string; kind: string; device: string; revoked_at: string; report_sha256: string }[], lost?: { device: string; revoked_at: string; report_sha256: string }): number {
  db.exec(NOTARY_TABLES);
  let n = 0;
  const ins = db.prepare("INSERT INTO notary_key_revocations (key_id, device, revoked_at, report_sha256) VALUES (?, ?, ?, ?) ON CONFLICT(key_id) DO NOTHING");
  const dev = db.prepare("INSERT INTO notary_device_revocations (device, revoked_at, report_sha256) VALUES (?, ?, ?) ON CONFLICT(device) DO NOTHING");
  db.transaction(() => {
    for (const r of [...revocations, ...(lost ? [lost] : [])]) if (DEVICE_NAME.test(r.device)) dev.run(r.device, r.revoked_at, r.report_sha256);
    for (const r of revocations) if (r.kind === "notary" && /^[0-9a-f]{16,64}$/.test(r.key_id)) n += ins.run(r.key_id, r.device, r.revoked_at, r.report_sha256).changes;
  })();
  return n;
}

/** Why `device` may no longer attest or have its key counted: a lost-laptop report named it (any report), or null. */
export function deviceLostRefusal(db: DB, device: string): string | null {
  const t = deviceTrust(db);
  return t.lost.has(device) ? `${device} was reported lost: it attests nothing and its notary key counts for nothing` : null;
}

/** Pin a notary key to the laptop it lives on: from then on it counts only while that laptop attests. */
export function registerDeviceKey(db: DB, keyId: string, device: string, now: Date): void {
  if (!/^[0-9a-f]{16,64}$/.test(keyId) || !DEVICE_NAME.test(device)) throw new Error("a key id is hex and a device name a-z0-9-");
  db.exec(NOTARY_TABLES);
  db.prepare("INSERT INTO notary_device_keys (key_id, device, registered_at) VALUES (?, ?, ?) ON CONFLICT(key_id) DO NOTHING").run(keyId, device, now.toISOString());
}

/** A laptop's latest attestation verdict (src/attest/linkAttestation.ts, as N1 checked it). */
export function recordDeviceAttestation(db: DB, a: { device: string; ok: boolean; at: string; max_age_seconds: number; reason?: string | null }): void {
  db.exec(NOTARY_TABLES);
  db.prepare("INSERT INTO notary_device_attestations (device, ok, attested_at, max_age_seconds, reason) VALUES (?, ?, ?, ?, ?) ON CONFLICT(device) DO UPDATE SET ok = excluded.ok, attested_at = excluded.attested_at, max_age_seconds = excluded.max_age_seconds, reason = excluded.reason")
    .run(a.device, a.ok ? 1 : 0, a.at, a.max_age_seconds, a.reason ?? null);
}

/**
 * Why `proposalId` may not run for want of the notaries' co-signatures, or null when it may (no notary policy, at or
 * below the first tier, or k distinct pinned notaries of its tier co-signed exactly these terms, this request id, under
 * the policy in force). `replacement`: a second payout of the same terms, which no notary co-signed. Writes nothing.
 */
export function notaryRefusal(db: DB, proposalId: string, now = new Date(), o: { replacement?: boolean } = {}): string | null {
  return notaryRefusalDetail(db, proposalId, now, o)?.reason ?? null;
}

/**
 * The refusal of notaryRefusal with its check code (review C4): `notary_unsigned` when the notaries simply have not
 * co-signed (none on record, too few, not yet counting: an outage looks the same), `notary_tampered` when something on
 * record is wrong (the policy chain does not stand, stored terms cannot be read, a co-signature from an unpinned key, one
 * that does not verify or is dated in the future). Sentinel Guard counts the second as tampering, never the first.
 */
export type NotaryCheck = "notary_unsigned" | "notary_tampered";
export function notaryRefusalDetail(db: DB, proposalId: string, now = new Date(), o: { replacement?: boolean } = {}): { reason: string; check: NotaryCheck } | null {
  const U = (reason: string) => ({ reason, check: "notary_unsigned" as const });
  const T = (reason: string) => ({ reason, check: "notary_tampered" as const });
  const s = notaryRequirement(db);
  if (!s) return null;
  const p = db.prepare("SELECT kind, terms_json FROM proposals WHERE proposal_id = ?").get(proposalId) as { kind: string; terms_json: string } | undefined;
  if (!p) return T(`${proposalId}: no such proposal`);
  let terms: Terms & { action?: unknown; amount?: unknown; currency?: unknown; transfer_request_id?: unknown };
  let sha: string;
  try {
    terms = JSON.parse(p.terms_json) as typeof terms;
    sha = termsHash(terms);
  } catch {
    return T(`${proposalId}: the stored terms cannot be read, so the notaries' co-signatures cannot be checked`);
  }
  const kind = String(terms.kind);
  if (movesNoMoneyOut(terms)) return null;
  // A policy on record that does not stand decides nothing, not even that a payment is below its tiers: fail closed.
  const policy = policyRefusal(s, now);
  if (policy) { const r = `${proposalId}: a notary policy is on record, and ${policy}; no payment out runs until it stands, and no notary co-signature counts`; return s.problem ? T(r) : U(r); }
  const need = notaryNeed(s, terms);
  if (!need) return null;
  if (!NOTARIZED_KINDS.has(kind)) return U(`${proposalId}: ${need}, where the notaries must co-sign these exact terms, and no notary co-signs a ${kind}; pay it as single payments, or below the first tier`);
  if (o.replacement) return U(`${proposalId}: ${need}: the notaries co-signed the first payout only (its request id), so a replacement above the first tier is a person's decision`);
  const rid = terms.transfer_request_id;
  if (typeof rid !== "string") return T(`${proposalId}: the terms name no request id for the notaries to co-sign`);
  const tier = tierOf(s, terms)!;
  const stored = storedCosignatures(db, proposalId, sha, rid);
  const { names, problem, forged } = countedQuorum(db, s, stored, tier, { terms_sha256: sha, request_id: rid, expires_at: terms.expires_at }, now);
  if (names.size < Number(tier.k)) {
    const did = names.size === 0 ? "none did" : `only ${[...names].sort().join(" and ")} did`;
    const r = `${proposalId}: ${need}, where ${tier.k} distinct notar${tier.k === "1" ? "y" : "ies"} of ${tier.from.join(", ")} must co-sign these exact terms (request ${rid}), and ${did}${stored.length === 0 ? " (none is on record: they were not asked, refused, or could not be reached)" : problem ? ` (${problem})` : ""}`;
    return forged ? T(r) : U(r);
  }
  return partnerRefusal(db, s, proposalId, terms, sha, rid, now);
}

/** The partner tier and band these terms need under `s`, or null (no partner tier, or at or below its first threshold). */
export function partnerNeed(s: NotarySetting, terms: { amount?: unknown; currency?: unknown }): { tier: PartnerTier; band: string } | null {
  const t = partnerTierOf(s.doc.quorum.partners, s.doc.policy.currency, terms);
  return t ? { tier: t, band: bandOf(s.doc.policy.currency, t) } : null;
}

/** The partner co-signatures on record for these terms and request id. */
export function storedPartnerCosignatures(db: DB, proposalId: string, sha: string, rid: string): string[] {
  try {
    return (db.prepare("SELECT cosignature_json FROM notary_partner_cosignatures WHERE proposal_id = ? AND terms_sha256 = ? AND request_id = ? ORDER BY received_at").all(proposalId, sha, rid) as { cosignature_json: string }[]).map((r) => r.cosignature_json);
  } catch {
    return [];
  }
}

/** The words the guard, the CLI and the console show when partners are short: the payment waits, never falls back. */
export const PARTNER_LIVENESS = "the payment waits until enough partner notaries co-sign: the policy never falls back to fewer signers";

/**
 * Above a partner tier's threshold, on top of the owner notaries: k distinct OPERATORS among the tier's partners must
 * have co-signed exactly these terms (./partners.ts countedPartnerOperators). Why not, or null.
 */
function partnerRefusal(db: DB, s: NotarySetting, proposalId: string, terms: { amount?: unknown; currency?: unknown; expires_at: string }, sha: string, rid: string, now: Date): { reason: string; check: NotaryCheck } | null {
  const need = partnerNeed(s, terms);
  if (!need) return null;
  const stored = storedPartnerCosignatures(db, proposalId, sha, rid);
  const { operators, problem, forged } = countedPartnerOperators(s.partners, stored, need.tier, { terms_sha256: sha, request_id: rid, band: need.band, expires_at: terms.expires_at }, now, { entries: s.pastPartners, bands: s.pastBands });
  if (operators.size >= Number(need.tier.k)) return null;
  const did = operators.size === 0 ? "none did" : `only ${[...operators].sort().join(" and ")} did`;
  const reason = `${proposalId}: above the partner threshold (${need.band}), ${need.tier.k} distinct partner operator${need.tier.k === "1" ? "" : "s"} of ${need.tier.from.join(", ")} must also co-sign these exact terms (request ${rid}), and ${did}${stored.length === 0 ? " (none is on record: they were not asked, refused, or could not be reached)" : problem ? ` (${problem})` : ""}; ${PARTNER_LIVENESS}`;
  return { reason, check: forged ? "notary_tampered" : "notary_unsigned" };
}

/**
 * Adopts a version of the notary policy: its exact canonical terms, the CFO's passkey assertions over them and the
 * notaries' receipts. It is adopted only when the chain with it verifies from the genesis pin (src/notary/policyChain.ts):
 * the first version must be the pinned one; a later one approved by the CFO's passkeys and recorded by the online
 * notaries both of the version before it and its own; and it counts by `now`. `urls`: where Purser reaches each notary
 * by name (not a trust anchor: a notary is its pinned key).
 */
export function adoptNotaryPolicy(db: DB, a: { terms: string; assertions: unknown[]; receipts: (PolicyReceipt | PartnerReceipt)[]; urls: Record<string, string> }, by: Actor, now = new Date()): void {
  const doc = readPolicyDoc(a.terms);
  for (const [name, url] of Object.entries(a.urls)) {
    if (!pinnedNames(doc).includes(name)) throw new Error(`a URL is given for ${name}, which the policy does not pin`);
    if (!/^https:\/\/[A-Za-z0-9.-]+(:\d{1,5})?$/.test(url)) throw new Error(`${name}'s URL is https://host[:port], with no path`);
  }
  const link: PolicyLink = { version: Number(doc.version), policy_terms: a.terms, policy_sha256: sha256(a.terms), assertions_json: JSON.stringify(a.assertions), receipts_json: JSON.stringify(a.receipts) };
  const links = linksOf(db);
  if (links.some((l) => l.version >= link.version)) throw new Error(`the notary policy is not adopted: version ${doc.version} is not above the versions on record`);
  const chain = verifyChain([...links, link], genesisPins(db));
  if (!chain.ok) throw new Error(`the notary policy is not adopted: ${chain.reason}`);
  if (Date.parse(chain.activeFrom) > now.getTime()) throw new Error(`the notary policy is not adopted: it counts at the notaries only from ${chain.activeFrom}`);
  db.exec(NOTARY_TABLES);
  db.transaction(() => {
    db.prepare("INSERT INTO notary_policy_links (version, policy_terms, policy_sha256, assertions_json, receipts_json, adopted_at, adopted_by) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(link.version, link.policy_terms, link.policy_sha256, link.assertions_json, link.receipts_json, now.toISOString(), by);
    for (const [name, url] of Object.entries(a.urls)) db.prepare("INSERT INTO notary_urls (name, url) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET url = excluded.url").run(name, url);
    audit(db, by, "notary.policy_adopted", doc.company, {
      policy_sha256: link.policy_sha256, version: doc.version,
      notaries: doc.quorum.notaries.map((n) => `${n.name} ${n.key_id}${n.online === "no" ? " (offline)" : ""}`),
      tiers: doc.quorum.tiers.map((t) => `above ${doc.policy.currency} ${t.above}: ${t.k} of ${t.from.join(", ")}`),
      ...(doc.quorum.partners ? {
        partners: doc.quorum.partners.notaries.map((n) => `${n.name} ${n.key_id} (${n.operator}, ${n.status})`),
        partner_tiers: doc.quorum.partners.tiers.map((t) => `above ${doc.policy.currency} ${t.above}: ${t.k} distinct operators of ${t.from.join(", ")}`),
        notary_key_log_root: chain.ok ? notaryKeyLog(chain.genesis, chain.keyEvents).root : null,
      } : {}),
    }, now);
  })();
}

/** Where Purser reaches a notary (a recovery ceremony brings N3 online; a moved notary keeps its key). Not a trust anchor. */
export function setNotaryUrl(db: DB, name: string, url: string | null, by: Actor, now = new Date()): void {
  const s = notaryRequirement(db);
  if (!s || s.problem) throw new Error(`no notary policy stands: ${s?.problem ?? "none is in force"}`);
  if (!pinnedNames(s.doc).includes(name)) throw new Error(`${name} is not pinned in the notary policy`);
  if (url !== null && !/^https:\/\/[A-Za-z0-9.-]+(:\d{1,5})?$/.test(url)) throw new Error("a notary's URL is https://host[:port], with no path");
  if (url === null) db.prepare("DELETE FROM notary_urls WHERE name = ?").run(name);
  else db.prepare("INSERT INTO notary_urls (name, url) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET url = excluded.url").run(name, url);
  audit(db, by, "notary.url_set", name, { url }, now);
}

/** Every notary name the policy pins: the owner's and the partners'. */
const pinnedNames = (doc: NotaryPolicyDoc): string[] => [...doc.quorum.notaries.map((n) => n.name), ...(doc.quorum.partners?.notaries ?? []).map((n) => n.name)];

/** The stored co-signature's own hash: its row id. */
export const cosignatureSha256 = (json: string): string => sha256(json);
