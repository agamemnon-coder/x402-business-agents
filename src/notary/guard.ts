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
// (src/notary/enrolment.ts): signed by the CFO's passkey, recorded by every online notary, whose signed receipts
// Purser keeps beside it and re-verifies at every payment; and each notary names the hash of the policy it holds in
// every co-signature, so a co-signature counts only under the policy every online notary recorded. A policy written
// into Purser's database alone (lowered k, other keys) has no receipts and none of the notaries' co-signatures name it.
//
// The hook in the execution guard is one call: notaryRefusal, beside approvalSignatureRefusal, in beginExecution (inside
// the write lock) and hashFirst (before any outside call), and for a replacement payout. It is synchronous: it reads
// co-signatures stored before (askNotaries, src/notary/client.ts, asks from execute() before the executor runs) and
// verifies them here and now. Fail closed: too few distinct pinned notaries co-signing exactly these terms, this
// request id, under this policy, with both halves valid, and the payment is refused as unsigned: no money moves.
// Off unless the company adopted a notary policy (adoptNotaryPolicy); below the first tier nothing changes.
//
//   kinds the notaries co-sign (a transfer to one payee under one request id): invoice_payment, supplier_payment;
//   kinds that move no money out (exempt): a policy change, a payee change or addition, an agent onboarding, a mandate
//     replacement, a firewall call, the notary enrolment itself, a conversion between the company's own balances;
//   any other kind (a batch, refunds, a bank file, a card or a purchase): paid at or below the first tier as before;
//     above it, or with no amount the guard can read, refused while a notary policy is in force.

import { createHash } from "node:crypto";
import { z } from "zod";
import { audit, type Actor } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { termsHash, type Terms } from "../lib/terms.js";
import { pinnedProblem, verifyCosignature, verifyReceipt, type Cosignature, type PolicyReceipt } from "./cosignature.js";

export const NOTARIZED_KINDS: ReadonlySet<string> = new Set(["invoice_payment", "supplier_payment"]);
export const NO_MONEY_OUT_KINDS: ReadonlySet<string> = new Set(["policy_change", "payee_change", "payee_add", "agent_onboard", "mandate_replace", "mcp_firewall_call", "notary_enrolment", "fx_conversion"]);

export const NOTARY_TABLES = `
CREATE TABLE IF NOT EXISTS notary_settings (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  company TEXT NOT NULL, policy_terms TEXT NOT NULL, policy_sha256 TEXT NOT NULL, receipts_json TEXT NOT NULL,
  urls_json TEXT NOT NULL, set_at TEXT NOT NULL, set_by TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS notary_cosignatures (
  cosignature_sha256 TEXT PRIMARY KEY, proposal_id TEXT NOT NULL, terms_sha256 TEXT NOT NULL, request_id TEXT NOT NULL,
  key_id TEXT NOT NULL, cosignature_json TEXT NOT NULL, received_at TEXT NOT NULL
);`;

const MONEY = /^(0|[1-9]\d{0,14})\.\d{2}$/;
const cents = (s: string): bigint => { const [w, f] = s.split(".") as [string, string]; return BigInt(w) * 100n + BigInt(f); };
/** A clock difference a notary's time may be ahead of Purser's by. */
const SKEW_MS = 5 * 60_000;

const NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,15}$/;
const policyDoc = z.object({
  kind: z.literal("notary_enrolment"),
  company: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/),
  version: z.string().regex(/^[1-9]\d{0,8}$/),
  policy: z.object({ currency: z.string().regex(/^[A-Z]{3}$/) }).passthrough(),
  quorum: z.object({
    notaries: z.array(z.object({ name: z.string().regex(NAME), key_id: z.string(), ed25519: z.string(), ml_dsa_65: z.string(), online: z.enum(["yes", "no"]) })).min(1).max(5),
    tiers: z.array(z.object({ above: z.string().regex(MONEY), k: z.enum(["1", "2", "3", "4", "5"]), from: z.array(z.string().regex(NAME)).min(1).max(5) })).min(1).max(4),
  }),
}).passthrough();
export type NotaryPolicyDoc = z.infer<typeof policyDoc>;
export type QuorumTier = NotaryPolicyDoc["quorum"]["tiers"][number];

/** The company's notary policy as Purser keeps it: the signed enrolment, its hash, the notaries' receipts, their URLs. */
export interface NotarySetting {
  company: string; policyTerms: string; policySha256: string; doc: NotaryPolicyDoc; receipts: PolicyReceipt[]; urls: Record<string, string>;
  /** The policy hash the audit log's last notary.policy_adopted names (null: none on record, as for a candidate). */
  adopted?: string | null;
}

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

/** Reads a policy document; throws when it is not one. */
export function readPolicyDoc(text: string): NotaryPolicyDoc {
  const doc = policyDoc.parse(JSON.parse(text));
  for (const n of doc.quorum.notaries) { const why = pinnedProblem(n); if (why) throw new Error(`${n.name}: ${why}`); }
  return doc;
}

/** The policy on record, or null when the company has none (the default: no row, or no table yet). Not yet verified. */
export function notaryRequirement(db: DB): NotarySetting | null {
  let r: { company: string; policy_terms: string; policy_sha256: string; receipts_json: string; urls_json: string } | undefined;
  try {
    r = db.prepare("SELECT company, policy_terms, policy_sha256, receipts_json, urls_json FROM notary_settings WHERE id = 1").get() as typeof r;
  } catch {
    r = undefined; // the table was never made
  }
  const adopted = adoptedOnRecord(db);
  if (!r) {
    // No policy row: off, unless the audit log says one was adopted (the row was deleted): then it refuses, never off.
    return adopted === null ? null : { ...settingOf({ company: "?", policy_terms: "", policy_sha256: "", receipts_json: "[]", urls_json: "{}" }), adopted };
  }
  return { ...settingOf(r), adopted };
}

/**
 * The policy adopted last, by the hash-chained audit log (notary.policy_adopted), or null when none ever was. The audit
 * chain and its signed checkpoints are checked before every payment (src/audit/intact.ts, src/audit/checkpointer.ts), so
 * a policy row deleted or replaced in the database alone no longer matches it.
 */
function adoptedOnRecord(db: DB): string | null {
  try {
    const row = db.prepare("SELECT payload_json FROM audit_log WHERE event = 'notary.policy_adopted' ORDER BY seq DESC LIMIT 1").get() as { payload_json: string } | undefined;
    if (!row) return null;
    const sha = (JSON.parse(row.payload_json) as { policy_sha256?: unknown }).policy_sha256;
    return typeof sha === "string" ? sha : "unreadable";
  } catch {
    return null;
  }
}

function settingOf(r: { company: string; policy_terms: string; policy_sha256: string; receipts_json: string; urls_json: string }): NotarySetting {
  let doc: NotaryPolicyDoc | null;
  let receipts: PolicyReceipt[] = [];
  let urls: Record<string, string> = {};
  try { doc = readPolicyDoc(r.policy_terms); receipts = JSON.parse(r.receipts_json) as PolicyReceipt[]; urls = JSON.parse(r.urls_json) as Record<string, string>; } catch { doc = null; }
  // A row that cannot be read is still a policy in force: it refuses (policyRefusal), it never switches the notaries off.
  return { company: r.company, policyTerms: r.policy_terms, policySha256: r.policy_sha256, doc: doc ?? brokenDoc(r.company), receipts: Array.isArray(receipts) ? receipts : [], urls };
}

const brokenDoc = (company: string): NotaryPolicyDoc => ({ kind: "notary_enrolment", company, version: "1", policy: { currency: "XXX" }, quorum: { notaries: [], tiers: [{ above: "0.00", k: "5", from: ["unreadable"] }] } });

/**
 * Why the policy on record does not stand, or null: its document hashes to its hash, names this company, and every
 * online notary it pins recorded exactly it (a receipt verifying with that notary's key), in force by `now`.
 */
export function policyRefusal(s: NotarySetting, now = new Date()): string | null {
  if (s.policyTerms === "") return "the notary policy adopted on record is missing from the database";
  if (sha256(s.policyTerms) !== s.policySha256) return "the notary policy on record does not hash to its hash";
  if (s.adopted !== undefined && s.adopted !== null && s.adopted !== s.policySha256) return "the notary policy on record is not the one the audit log says was adopted last";
  if (s.adopted === null) return "no adoption of the notary policy on record is in the audit log";
  if (s.doc.company !== s.company || s.doc.quorum.notaries.length === 0) return "the notary policy on record cannot be read";
  for (const n of s.doc.quorum.notaries.filter((x) => x.online === "yes")) {
    const own = s.receipts.filter((r) => r && r.key_id === n.key_id);
    const good = own.find((r) => verifyReceipt(r, n, { company: s.company, policy_sha256: s.policySha256 }).ok);
    if (!good) return `${n.name} has not recorded the notary policy on record (no receipt of it verifies with ${n.name}'s pinned key)`;
    if (Date.parse(good.active_from) > now.getTime()) return `the notary policy is in force at ${n.name} only from ${good.active_from}`;
  }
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
export function notaryNeed(s: NotarySetting, terms: { kind?: unknown; amount?: unknown; currency?: unknown }): string | null {
  if (NO_MONEY_OUT_KINDS.has(String(terms.kind))) return null;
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
export function countedNotaries(s: NotarySetting, stored: string[], tier: QuorumTier, expected: { terms_sha256: string; request_id: string; expires_at: string }, now: Date): { names: Set<string>; problem: string | null } {
  const names = new Set<string>();
  let problem: string | null = null;
  for (const json of stored) {
    let c: Cosignature;
    try { c = JSON.parse(json) as Cosignature; } catch { problem ??= "a stored co-signature cannot be read"; continue; }
    const n = s.doc.quorum.notaries.find((x) => x.key_id === c.key_id);
    if (!n) { problem ??= `a co-signature is from notary key ${String(c.key_id).slice(0, 16)}, which is not in the pinned set`; continue; }
    if (!tier.from.includes(n.name)) { problem ??= `${n.name} does not count above ${s.doc.policy.currency} ${tier.above}`; continue; }
    const v = verifyCosignature(c, n, { terms_sha256: expected.terms_sha256, request_id: expected.request_id, policy_sha256: s.policySha256 });
    if (!v.ok) { problem ??= `${n.name}: ${v.reason}`; continue; }
    const at = Date.parse(c.notarized_at);
    if (!(at <= now.getTime() + SKEW_MS)) { problem ??= `${n.name}'s co-signature is dated in the future`; continue; }
    if (!(at < Date.parse(expected.expires_at))) { problem ??= `${n.name} co-signed after the terms expired`; continue; }
    names.add(n.name); // once per notary (one pinned key each), however many co-signatures it gave
  }
  return { names, problem };
}

/**
 * Why `proposalId` may not run for want of the notaries' co-signatures, or null when it may (no notary policy, at or
 * below the first tier, or k distinct pinned notaries of its tier co-signed exactly these terms, this request id, under
 * the policy in force). `replacement`: a second payout of the same terms, which no notary co-signed. Writes nothing.
 */
export function notaryRefusal(db: DB, proposalId: string, now = new Date(), o: { replacement?: boolean } = {}): string | null {
  const s = notaryRequirement(db);
  if (!s) return null;
  const p = db.prepare("SELECT kind, terms_json FROM proposals WHERE proposal_id = ?").get(proposalId) as { kind: string; terms_json: string } | undefined;
  if (!p) return `${proposalId}: no such proposal`;
  let terms: Terms & { amount?: unknown; currency?: unknown; transfer_request_id?: unknown };
  let sha: string;
  try {
    terms = JSON.parse(p.terms_json) as typeof terms;
    sha = termsHash(terms);
  } catch {
    return `${proposalId}: the stored terms cannot be read, so the notaries' co-signatures cannot be checked`;
  }
  const kind = String(terms.kind);
  if (NO_MONEY_OUT_KINDS.has(kind)) return null;
  // A policy on record that does not stand decides nothing, not even that a payment is below its tiers: fail closed.
  const policy = policyRefusal(s, now);
  if (policy) return `${proposalId}: a notary policy is on record, and ${policy}; no payment out runs until it stands, and no notary co-signature counts`;
  const need = notaryNeed(s, terms);
  if (!need) return null;
  if (!NOTARIZED_KINDS.has(kind)) return `${proposalId}: ${need}, where the notaries must co-sign these exact terms, and no notary co-signs a ${kind}; pay it as single payments, or below the first tier`;
  if (o.replacement) return `${proposalId}: ${need}: the notaries co-signed the first payout only (its request id), so a replacement above the first tier is a person's decision`;
  const rid = terms.transfer_request_id;
  if (typeof rid !== "string") return `${proposalId}: the terms name no request id for the notaries to co-sign`;
  const tier = tierOf(s, terms)!;
  const stored = storedCosignatures(db, proposalId, sha, rid);
  const { names, problem } = countedNotaries(s, stored, tier, { terms_sha256: sha, request_id: rid, expires_at: terms.expires_at }, now);
  if (names.size >= Number(tier.k)) return null;
  const did = names.size === 0 ? "none did" : `only ${[...names].sort().join(" and ")} did`;
  return `${proposalId}: ${need}, where ${tier.k} distinct notar${tier.k === "1" ? "y" : "ies"} of ${tier.from.join(", ")} must co-sign these exact terms (request ${rid}), and ${did}${stored.length === 0 ? " (none is on record: they were not asked, refused, or could not be reached)" : problem ? ` (${problem})` : ""}`;
}

/**
 * Adopts a notary policy: the signed enrolment (its exact canonical terms) and the notaries' receipts of it. It stands
 * only when every online notary it pins recorded it; a CHANGE also needs the receipts of every online notary of the
 * policy in force, with the keys pinned there (so neither a database writer nor a single notary can lower it), and a
 * higher version. `urls`: where Purser reaches each notary by name (not a trust anchor: a notary is its pinned key).
 */
export function adoptNotaryPolicy(db: DB, a: { terms: string; receipts: PolicyReceipt[]; urls: Record<string, string> }, by: Actor, now = new Date()): void {
  const doc = readPolicyDoc(a.terms);
  for (const [name, url] of Object.entries(a.urls)) {
    if (!doc.quorum.notaries.some((n) => n.name === name)) throw new Error(`a URL is given for ${name}, which the policy does not pin`);
    if (!/^https:\/\/[A-Za-z0-9.-]+(:\d{1,5})?$/.test(url)) throw new Error(`${name}'s URL is https://host[:port], with no path`);
  }
  const candidate: NotarySetting = { company: doc.company, policyTerms: a.terms, policySha256: sha256(a.terms), doc, receipts: a.receipts, urls: a.urls };
  const why = policyRefusal(candidate, now);
  if (why) throw new Error(`the notary policy is not adopted: ${why}`);
  const current = notaryRequirement(db);
  if (current && current.policySha256 !== candidate.policySha256) {
    if (current.company !== doc.company) throw new Error("the notary policy is not adopted: it is another company's");
    if (Number(doc.version) <= Number(current.doc.version)) throw new Error(`the notary policy is not adopted: version ${doc.version} is not above version ${current.doc.version} in force`);
    for (const n of current.doc.quorum.notaries.filter((x) => x.online === "yes")) {
      if (!a.receipts.some((r) => r && r.key_id === n.key_id && verifyReceipt(r, n, { company: doc.company, policy_sha256: candidate.policySha256 }).ok)) {
        throw new Error(`the notary policy is not adopted: ${n.name} of the policy in force has not recorded the change (both online notaries must, with the CFO's signature they verify themselves)`);
      }
    }
  }
  db.exec(NOTARY_TABLES);
  db.prepare(`INSERT INTO notary_settings (id, company, policy_terms, policy_sha256, receipts_json, urls_json, set_at, set_by) VALUES (1, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(id) DO UPDATE SET company = excluded.company, policy_terms = excluded.policy_terms, policy_sha256 = excluded.policy_sha256,
    receipts_json = excluded.receipts_json, urls_json = excluded.urls_json, set_at = excluded.set_at, set_by = excluded.set_by`)
    .run(doc.company, a.terms, candidate.policySha256, JSON.stringify(a.receipts), JSON.stringify(a.urls), now.toISOString(), by);
  audit(db, by, "notary.policy_adopted", doc.company, {
    policy_sha256: candidate.policySha256, version: doc.version,
    notaries: doc.quorum.notaries.map((n) => `${n.name} ${n.key_id}${n.online === "no" ? " (offline)" : ""}`),
    tiers: doc.quorum.tiers.map((t) => `above ${doc.policy.currency} ${t.above}: ${t.k} of ${t.from.join(", ")}`),
  }, now);
}

/** Where Purser reaches a notary (a recovery ceremony brings N3 online; a moved notary keeps its key). Not a trust anchor. */
export function setNotaryUrl(db: DB, name: string, url: string | null, by: Actor, now = new Date()): void {
  const s = notaryRequirement(db);
  if (!s) throw new Error("no notary policy is in force");
  if (!s.doc.quorum.notaries.some((n) => n.name === name)) throw new Error(`${name} is not pinned in the notary policy`);
  if (url !== null && !/^https:\/\/[A-Za-z0-9.-]+(:\d{1,5})?$/.test(url)) throw new Error("a notary's URL is https://host[:port], with no path");
  const urls = { ...s.urls };
  if (url === null) delete urls[name]; else urls[name] = url;
  db.prepare("UPDATE notary_settings SET urls_json = ? WHERE id = 1").run(JSON.stringify(urls));
  audit(db, by, "notary.url_set", name, { url }, now);
}

/** The stored co-signature's own hash: its row id. */
export const cosignatureSha256 = (json: string): string => sha256(json);
