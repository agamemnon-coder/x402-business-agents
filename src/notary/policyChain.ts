// The company's notary policy as a chain of signed versions, anchored OUTSIDE the database (money-path review, 4 Dec,
// finding 1). A database writer could otherwise write a policy of their own (their own notary keys, self-issued
// receipts, even a correctly hash-chained audit row) and co-sign their own payments. Now the policy in force is the last
// link of a chain that the execution guard verifies in full, at every payment, from a GENESIS pin held outside the
// ledger:
//
//   genesis   PURSER_NOTARY_GENESIS (the runner's environment, one company), or in Purser Cloud the company's own entry
//             of the Worker secret PURSER_NOTARY_GENESIS_BY_TENANT ({"<tenant id>": ["<sha256>", ...]}), which the engine
//             host hands to its ledger with useNotaryGenesis (src/engine/host.ts, notaryGenesisFor below); an engine
//             ledger never reads the process's environment, which every company in the isolate shares, and a company
//             with no entry has no pin: the SHA-256 of the first policy version the owner adopted. Version 1's document
//             must hash to it, carry the CFO's passkey approval by the keys it pins, and the receipts of every online
//             notary it pins.
//   change    version n+1 must carry the CFO's passkey approval verifying against the CFO keys pinned in version n
//             (with version n's rule: people, and the post-quantum leg), the receipts of every online notary of
//             version n (with the keys pinned in version n), and those of its own online notaries; a higher version,
//             the same company.
//
// So a writer of the ledger alone cannot introduce a key: every link is signed by keys the previous link pinned, back to
// a hash the database does not hold. A policy row without a pin, a pin without a policy, or any link that does not verify
// refuses every payment out (never switches the notaries off). What this does not stop: whoever can change the pin
// itself (the runner's environment, or the Cloudflare account's secrets and code) as well as the ledger.
//
// The documents are read strictly (finding 3): notary names and key material each pinned once, every key id derived
// from its keys (so a co-signature cannot be relabelled as another notary's), tiers strictly ascending, each tier's
// notaries pinned and no more than it names; and no CFO passkey credential id or public key pinned twice, under one
// person or two (so one signature cannot be relabelled as a second person's). The CFO's assertions are checked with Purser's own stored-signature
// verifier (src/passkey/storedSignature.ts) against COSE keys rebuilt from the pinned SubjectPublicKeyInfo.

import { createHash, createPublicKey } from "node:crypto";
import type { AuthenticationResponseJSON } from "@simplewebauthn/server";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import { z } from "zod";
import type { DB } from "../db/open.js";
import { verifyStoredSignature } from "../passkey/storedSignature.js";
import { pinnedProblem, verifyReceipt, type PolicyReceipt } from "./cosignature.js";
import { bandOf, NotaryKeyHistory, partnersDocSchema, partnersProblem, type NotaryKeyEvent, type PartnerEntry, type PartnerStanding } from "./partners.js";

const MONEY = /^(0|[1-9]\d{0,14})\.\d{2}$/;
const NAME = /^[A-Za-z0-9][A-Za-z0-9_-]{0,15}$/;
const B64URL = /^[A-Za-z0-9_-]+$/;
const HEX64 = /^[0-9a-f]{64}$/;
export const cents = (s: string): bigint => { const [w, f] = s.split(".") as [string, string]; return BigInt(w) * 100n + BigInt(f); };
const sha256 = (s: string | Uint8Array) => createHash("sha256").update(s).digest("hex");

const policyDoc = z.object({
  kind: z.literal("notary_enrolment"),
  company: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/),
  version: z.string().regex(/^[1-9]\d{0,8}$/),
  passkeys: z.array(z.object({
    credential_id: z.string().regex(B64URL).max(512), alg: z.enum(["ES256", "ML-DSA-44", "ML-DSA-65", "ML-DSA-87"]),
    spki: z.string().regex(B64URL).max(4096), rp_id: z.string().min(1).max(253), origin: z.string().max(300), person: z.string().min(1).max(120),
    /** A post-quantum leg: the pinned ES256 passkey it is bound to (PAP-1 section 7.4). */
    bound_to: z.string().regex(B64URL).max(512).optional(),
  }).passthrough()).min(1).max(20),
  policy: z.object({ currency: z.string().regex(/^[A-Z]{3}$/), min_people: z.enum(["1", "2"]), hybrid: z.literal("required").optional() }).passthrough(),
  quorum: z.object({
    notaries: z.array(z.object({ name: z.string().regex(NAME), key_id: z.string(), ed25519: z.string(), ml_dsa_65: z.string(), online: z.enum(["yes", "no"]) }).strict()).min(1).max(5),
    tiers: z.array(z.object({ above: z.string().regex(MONEY), k: z.enum(["1", "2", "3", "4", "5"]), from: z.array(z.string().regex(NAME)).min(1).max(5) }).strict()).min(1).max(4),
    /** Partner notaries, run by independent organisations (./partners.ts; docs/security/partner-notaries.md). */
    partners: partnersDocSchema.optional(),
  }).strict(),
}).passthrough();
export type NotaryPolicyDoc = z.infer<typeof policyDoc>;
export type QuorumTier = NotaryPolicyDoc["quorum"]["tiers"][number];

/** Why a quorum is not well formed, or null (the notary checks the same: notary/src/enrolment.ts quorumProblem). */
export function quorumProblem(q: NotaryPolicyDoc["quorum"]): string | null {
  const names = new Set(q.notaries.map((n) => n.name));
  if (names.size !== q.notaries.length) return "a notary is named twice";
  if (new Set(q.notaries.map((n) => n.ed25519)).size !== q.notaries.length || new Set(q.notaries.map((n) => n.ml_dsa_65)).size !== q.notaries.length) return "the same notary key material is pinned twice";
  if (new Set(q.notaries.map((n) => n.key_id)).size !== q.notaries.length) return "a notary key id is pinned twice";
  for (const n of q.notaries) {
    const why = pinnedProblem(n);
    if (why) return `${n.name}: ${why}`;
    const derived = sha256(Buffer.concat([Buffer.from(n.ed25519, "base64url"), Buffer.from(n.ml_dsa_65, "base64url")])).slice(0, 16);
    if (derived !== n.key_id) return `${n.name}'s key id is not the one its keys give (${derived})`;
  }
  if (!q.notaries.some((n) => n.online === "yes")) return "no notary is online";
  let last = -1n;
  for (const t of q.tiers) {
    if (cents(t.above) <= last) return "the tiers must rise strictly";
    last = cents(t.above);
    if (new Set(t.from).size !== t.from.length) return "a tier names a notary twice";
    if (t.from.some((n) => !names.has(n))) return "a tier names a notary that is not pinned";
    if (Number(t.k) > t.from.length) return "a tier asks for more notaries than it names";
  }
  return q.partners ? partnersProblem(q.partners, q.notaries, q.tiers[0]?.above) : null;
}

/**
 * Why the pinned CFO passkeys are not well formed, or null (4 Dec review, finding 3): no credential id and no public key
 * pinned twice, under one person or two. A WebAuthn assertion's `id` is not signed, so with one key pinned under two
 * credential ids (or two names) one signature, relabelled, would count as two people. Both are compared as the bytes
 * they decode to, the key as the COSE key Purser verifies with (an ES256 key by its point, however its SPKI encodes it).
 */
export function passkeysProblem(passkeys: NotaryPolicyDoc["passkeys"]): string | null {
  const ids = new Set<string>();
  const keys = new Set<string>();
  for (const k of passkeys) {
    const id = Buffer.from(k.credential_id, "base64url").toString("hex");
    if (ids.has(id)) return "a passkey credential id is pinned twice";
    ids.add(id);
    let key: string;
    try { key = coseOfSpki(k.alg, k.spki); } catch { key = `${k.alg}:${Buffer.from(k.spki, "base64url").toString("hex")}`; }
    if (keys.has(key)) return "the same passkey public key is pinned twice";
    keys.add(key);
  }
  return null;
}

/** Reads a policy document strictly; throws saying why it is not one. */
export function readPolicyDoc(text: string): NotaryPolicyDoc {
  const doc = policyDoc.parse(JSON.parse(text));
  const keys = passkeysProblem(doc.passkeys);
  if (keys) throw new Error(`the CFO's passkeys: ${keys}`);
  const why = quorumProblem(doc.quorum);
  if (why) throw new Error(`the notary quorum: ${why}`);
  return doc;
}

/** The ML-DSA SubjectPublicKeyInfo heads (RFC 9881) and their COSE algorithms. */
const ML_DSA: Record<string, { head: string; alg: number }> = {
  "ML-DSA-44": { head: "30820532300b06096086480165030403110382052100", alg: -48 },
  "ML-DSA-65": { head: "308207b2300b0609608648016503040312038207a100", alg: -49 },
  "ML-DSA-87": { head: "30820a32300b060960864801650304031303820a2100", alg: -50 },
};

/** The COSE key (base64url) of a pinned passkey's SPKI, as Purser's stored-signature verifier reads keys. */
export function coseOfSpki(alg: string, spki: string): string {
  const der = Buffer.from(spki, "base64url");
  if (alg === "ES256") {
    const jwk = createPublicKey({ key: der, format: "der", type: "spki" }).export({ format: "jwk" });
    if (jwk.crv !== "P-256" || !jwk.x || !jwk.y) throw new Error("an ES256 key is a P-256 key");
    return Buffer.from(isoCBOR.encode(new Map<number, number | Uint8Array>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, "base64url")], [-3, Buffer.from(jwk.y, "base64url")]]))).toString("base64url");
  }
  const p = ML_DSA[alg];
  if (!p) throw new Error(`no COSE key for ${alg}`);
  const head = Buffer.from(p.head, "hex");
  if (!der.subarray(0, head.length).equals(head)) throw new Error(`the ${alg} key is not its RFC 9881 SubjectPublicKeyInfo`);
  return Buffer.from(isoCBOR.encode(new Map<number, number | Uint8Array>([[1, 7], [3, p.alg], [-1, der.subarray(head.length)]]))).toString("base64url");
}

/**
 * Whether `assertions` are the CFO's approval of `hashHex` under `signer`'s pinned passkeys and rule, the notaries' own
 * rule (notary/src/enrolment.ts passkeysApprove): every signature a pinned key's, once, and verifying; a passkey with a
 * pinned post-quantum leg counts only with that leg's signature, and a leg only beside its passkey's; with
 * policy.hybrid "required", a passkey with no pinned leg approves nothing; a standalone ML-DSA passkey keeps the older rule
 * (an ML-DSA and an ES256 signature); enough different people (a leg adds none).
 */
export function cfoApproval(signer: NotaryPolicyDoc, hashHex: string, assertions: unknown[]): string | null {
  if (!Array.isArray(assertions) || assertions.length === 0) return "no CFO passkey signature is on record for it";
  const people = new Set<string>();
  const seen = new Set<string>();
  let pq = false, classical = false;
  for (const raw of assertions) {
    const a = raw as AuthenticationResponseJSON;
    const key = signer.passkeys.find((k) => k.credential_id === a?.id);
    if (!key) return "a CFO signature is from a passkey the previous version does not pin";
    if (seen.has(key.credential_id)) return "the same passkey signed twice";
    seen.add(key.credential_id);
    let cose: string;
    try { cose = coseOfSpki(key.alg, key.spki); } catch (e) { return `${key.person}'s pinned passkey cannot be read: ${(e as Error).message}`; }
    const v = verifyStoredSignature(a, hashHex, { credential_id: key.credential_id, public_key: cose, rp_id: key.rp_id, origin: key.origin });
    if (!v.ok) return `${key.person}'s signature: ${v.reason}`;
    if (key.bound_to === undefined) people.add(key.person);
    if (key.alg === "ES256") classical = true; else pq = true;
  }
  for (const id of seen) {
    const key = signer.passkeys.find((k) => k.credential_id === id)!;
    if (key.bound_to !== undefined) {
      if (!seen.has(key.bound_to)) return "a post-quantum leg signed without its passkey: a leg approves nothing alone";
      continue;
    }
    if (key.alg !== "ES256") continue;
    const leg = signer.passkeys.find((k) => k.bound_to === id);
    if (leg && !seen.has(leg.credential_id)) return `${key.person}'s passkey has a post-quantum leg pinned: both the ML-DSA and the ES256 legs must sign`;
    if (!leg && signer.policy.hybrid === "required") return `the company requires hybrid approvals, and ${key.person}'s passkey has no post-quantum leg pinned: ES256 alone approves nothing`;
  }
  if (people.size < Number(signer.policy.min_people)) return `needs ${signer.policy.min_people} different people's passkeys, and ${people.size} signed`;
  if (signer.passkeys.some((k) => k.alg !== "ES256" && k.bound_to === undefined) && !(pq && classical)) return "a post-quantum passkey is pinned: both the ML-DSA and the ES256 legs must sign";
  return null;
}

/** One stored version of the policy. */
export interface PolicyLink { version: number; policy_terms: string; policy_sha256: string; assertions_json: string; receipts_json: string }

/** The verified policy in force, or why the chain does not stand. */
export type ChainResult =
  | {
    ok: true; doc: NotaryPolicyDoc; terms: string; sha256: string; receipts: PolicyReceipt[]; activeFrom: string;
    /** The partner notaries of the last version that are active, each with when it counts (./partners.ts). */
    partners: PartnerStanding[];
    /** Every notary key registered or revoked along the chain, for the notary-key log (./partners.ts notaryKeyLog). */
    keyEvents: Omit<NotaryKeyEvent, "log" | "seq" | "v">[];
    /** The genesis pin the chain starts from. */
    genesis: string;
    /**
     * Every verified version before the last: its hash and the owner notaries it pinned (sentinel-notary: a co-signature
     * under one of these, from a key it pinned, is old, not forged).
     */
    earlier: { sha256: string; notaries: NotaryPolicyDoc["quorum"]["notaries"] }[];
    /**
     * Every partner entry a verified version named (each key with each enrolment it had), and every partner band a verified
     * version's tiers gave: to tell an old co-signature (a since revoked partner, a renewed enrolment, a moved threshold)
     * from a forged one.
     */
    pastPartners: PartnerEntry[];
    pastBands: string[];
  }
  | { ok: false; reason: string };

/** The receipts of `notaries` (their online ones) over (`company`, `sha`): the latest active_from, or why one is missing. */
function receiptsOf(notaries: NotaryPolicyDoc["quorum"]["notaries"], receipts: PolicyReceipt[], company: string, sha: string, whose: string): { from: string } | { problem: string } {
  let from = "1970-01-01T00:00:00.000Z";
  for (const n of notaries.filter((x) => x.online === "yes")) {
    const good = receipts.find((r) => r && r.key_id === n.key_id && verifyReceipt(r, n, { company, policy_sha256: sha }).ok);
    if (!good) return { problem: `${n.name} of ${whose} has not recorded it (no receipt verifies with ${n.name}'s key pinned there)` };
    if (Date.parse(good.active_from) > Date.parse(from)) from = good.active_from;
  }
  return { from };
}

const verified = new Map<string, ChainResult>();

/**
 * Verifies the chain of policy versions from the genesis pins (any of `genesis`, SHA-256 hex) to its last link. Pure;
 * memoised by content (the signatures are checked once per distinct chain), the time is the caller's (activeFrom).
 */
export function verifyChain(links: PolicyLink[], genesis: string[]): ChainResult {
  const key = sha256(JSON.stringify([genesis, links]));
  const known = verified.get(key);
  if (known) return known;
  const out = verifyChainOnce(links, genesis);
  if (verified.size > 64) verified.clear();
  verified.set(key, out);
  return out;
}

function verifyChainOnce(links: PolicyLink[], genesis: string[]): ChainResult {
  const no = (reason: string): ChainResult => ({ ok: false, reason });
  if (genesis.length === 0) return no("no genesis pin of the notary policy is held outside the database (PURSER_NOTARY_GENESIS)");
  if (links.length === 0) return no("a genesis pin is set, and no notary policy is in the database");
  let prev: NotaryPolicyDoc | null = null;
  let last: ChainResult | null = null;
  let first = "";
  const history = new NotaryKeyHistory();
  const earlier: { sha256: string; notaries: NotaryPolicyDoc["quorum"]["notaries"] }[] = [];
  const pastPartners = new Map<string, PartnerEntry>();
  const pastBands = new Set<string>();
  let lastSha = "";
  for (const l of [...links].sort((a, b) => a.version - b.version)) {
    const at = `version ${l.version}`;
    let doc: NotaryPolicyDoc;
    try { doc = readPolicyDoc(l.policy_terms); } catch (e) { return no(`${at} cannot be read: ${(e as Error).message.slice(0, 200)}`); }
    const sha = sha256(l.policy_terms);
    if (sha !== l.policy_sha256 || !HEX64.test(sha)) return no(`${at} does not hash to its hash`);
    if (String(l.version) !== doc.version) return no(`${at} is filed under another version than it says`);
    let assertions: unknown[], receipts: PolicyReceipt[];
    try { assertions = JSON.parse(l.assertions_json) as unknown[]; receipts = JSON.parse(l.receipts_json) as PolicyReceipt[]; } catch { return no(`${at}'s signatures cannot be read`); }
    if (!Array.isArray(receipts)) return no(`${at}'s receipts cannot be read`);
    if (prev === null) {
      if (!genesis.includes(sha)) return no(`${at} is not the genesis policy pinned outside the database`);
      first = sha;
    } else {
      if (doc.company !== prev.company) return no(`${at} is another company's`);
      if (Number(doc.version) <= Number(prev.version)) return no(`${at} is not above the version before it`);
    }
    const signer = prev ?? doc;
    const cfo = cfoApproval(signer, sha, assertions);
    if (cfo) return no(`${at} is not approved by the CFO's passkeys pinned in ${prev ? `version ${prev.version}` : "it"}: ${cfo}`);
    const before = prev ? receiptsOf(prev.quorum.notaries, receipts, doc.company, sha, `version ${prev.version}`) : { from: "1970-01-01T00:00:00.000Z" };
    if ("problem" in before) return no(`${at}: ${before.problem}`);
    const own = receiptsOf(doc.quorum.notaries, receipts, doc.company, sha, at);
    if ("problem" in own) return no(`${at}: ${own.problem}`);
    const from = Date.parse(before.from) > Date.parse(own.from) ? before.from : own.from;
    // Partners: each active one's receipt of its own enrolment, its cooling-off from first registration, no revoked key back.
    const partnerProblem = history.step(doc, sha, from, receipts);
    if (partnerProblem) return no(partnerProblem);
    if (prev !== null) earlier.push({ sha256: lastSha, notaries: prev.quorum.notaries });
    for (const e of doc.quorum.partners?.notaries ?? []) if (e.status !== "revoked") pastPartners.set(`${e.key_id}|${e.enrolment_sha256}`, e);
    for (const t of doc.quorum.partners?.tiers ?? []) pastBands.add(bandOf(doc.policy.currency, t));
    last = { ok: true, doc, terms: l.policy_terms, sha256: sha, receipts, activeFrom: from, partners: history.standing, keyEvents: history.events, genesis: first, earlier: [...earlier], pastPartners: [...pastPartners.values()], pastBands: [...pastBands] };
    prev = doc;
    lastSha = sha;
  }
  return last!;
}

/**
 * One company's genesis pins from Purser Cloud's per-company secret (PURSER_NOTARY_GENESIS_BY_TENANT: a JSON object of
 * tenant id to SHA-256 hex pins), or null when it names none for this company. A secret that cannot be read names none:
 * a company with a policy in its ledger then has no pin and refuses every payment out (fail closed); one without stays off.
 */
export function notaryGenesisFor(secret: string | undefined, tenantId: string): string[] | null {
  if (!secret) return null;
  let map: unknown;
  try { map = JSON.parse(secret); } catch { return null; }
  const parsed = z.record(z.string(), z.array(z.string().regex(HEX64)).min(1).max(8)).safeParse(map);
  if (!parsed.success || !Object.prototype.hasOwnProperty.call(parsed.data, tenantId)) return null;
  return parsed.data[tenantId]!;
}

const genesisOverride = new WeakMap<DB, string[] | null>();
/** The genesis pins for this ledger (Purser Cloud's engine hands the company's own, or null for none; tests set their own). */
export function useNotaryGenesis(db: DB, pins: string[] | null): void {
  genesisOverride.set(db, pins);
}

/** The genesis pins: set for this ledger, else PURSER_NOTARY_GENESIS (comma-separated SHA-256 hex), else none. */
export function genesisPins(db: DB): string[] {
  if (genesisOverride.has(db)) return genesisOverride.get(db) ?? [];
  const env = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.PURSER_NOTARY_GENESIS ?? "";
  return env.split(",").map((s) => s.trim().toLowerCase()).filter((s) => HEX64.test(s));
}
