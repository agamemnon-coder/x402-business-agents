// Asking the approval notaries (docs/security/approval-notary.md): before an approved payment above the first tier of
// the company's notary policy runs, execute() (src/executors/index.ts) asks the notaries its tier names, in the
// policy's order (N1, N2, then N3 when a recovery ceremony brought it online and gave it a URL), until enough distinct
// notaries co-signed. Each is sent the exact canonical terms, their hash, the request id they name and the CFO's stored
// passkey assertions over them; each checks everything itself, against its own pinned keys and policy. An answer is
// untrusted until verified: parsed with zod, then both halves checked against that notary's pinned keys, over exactly
// these terms, this request id and the policy in force, and only then stored. Nothing here decides: whatever happens
// (unreachable, refused, a bad answer) the execution guard (notaryRefusal) refuses the payment unless enough verifying
// co-signatures are stored. Never throws for a notary reason; each step is in the audit log (hashes and ids only).

import { z } from "zod";
import { audit } from "../audit/log.js";
import type { DB } from "../db/open.js";
import { canonicalTerms, termsHash, type Terms } from "../lib/terms.js";
import { hashFirst, signedHashRefusal } from "../policy/hashFirst.js";
import { loadNotaryPq, verifyCosignature } from "./cosignature.js";
import { cosignatureSha256, countedQuorum, NOTARIZED_KINDS, NOTARY_TABLES, notaryNeed, notaryRefusal, notaryRequirement, partnerNeed, policyRefusal, storedPartnerCosignatures, tierOf, type NotarySetting } from "./guard.js";
import { countedPartnerOperators, partnerRequest, verifyPartnerCosignature } from "./partners.js";
import { legAssertionsFor } from "../passkey/pqLeg.js";
import { pqAskedFor } from "../passkey/pqLegGuard.js";

/** The notarize request's wire version (notary/src/notarize.ts NOTARIZE_V): a notary that predates it refuses, cleanly. */
export const NOTARIZE_V = "purser.notarize/v2";

/** POSTs `body` (JSON) to `url`; the notary's status and body text. A fake in tests (no network). */
export type NotaryTransport = (url: string, body: string) => Promise<{ status: number; text: string }>;

/** The real transport: fetch over HTTPS with a timeout, no redirects. */
export const fetchTransport = (timeoutMs = 8_000): NotaryTransport => async (url, body) => {
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body, signal: AbortSignal.timeout(timeoutMs), redirect: "error" });
  return { status: r.status, text: (await r.text()).slice(0, 64 * 1024) };
};

const transports = new WeakMap<DB, NotaryTransport>();
/** The transport this ledger's notary calls go through (tests: in-process notaries). */
export function useNotaryTransport(db: DB, t: NotaryTransport): void {
  transports.set(db, t);
}

/** This host's environment, or none (the engine's Worker has no process). */
const hostEnv = (): NodeJS.ProcessEnv => (typeof process === "undefined" ? {} : process.env);

/**
 * The transport this ledger's notary calls go through (the co-signature asks and the bank-key release alike), decided
 * at the point of use: the one installed for it; else, when the environment configures the post-quantum link, the link
 * from the environment, installed now (useNotaryLinkFromEnv: a half, empty or malformed configuration refuses every
 * call); and only when nothing configures the link, HTTPS. So no entry point that forgot to install the link (the
 * autopilot, the approvals page, a switch-on) ever sends in plaintext while the link is configured.
 */
export function notaryTransportOf(db: DB, env: NodeJS.ProcessEnv = hostEnv()): NotaryTransport {
  const installed = transports.get(db);
  if (installed) return installed;
  if (notaryLinkConfigured(env)) {
    useNotaryLinkFromEnv(db, env);
    const link = transports.get(db);
    if (!link) throw new Error("the notary link is configured but could not be installed: nothing is sent");
    return link;
  }
  return fetchTransport();
}

/**
 * Whether the environment configures the post-quantum notary link (./linkSetup.ts): its names only, nothing is read.
 * A name that is set counts, even empty: an empty PURSER_NOTARY_LINK_SEED= is a misconfiguration the link refuses, never
 * "no link" (which would send in plaintext).
 */
export const notaryLinkConfigured = (env: NodeJS.ProcessEnv = hostEnv()): boolean => env.PURSER_NOTARY_LINK_SEED !== undefined || env.PURSER_NOTARY_LINK_PINS !== undefined;

/**
 * The runner's and the engine's notary transport (docs/security/bank-key-quorum.md): when the environment configures
 * the link, this ledger's co-signature asks and bank-key releases go over it (`link`); otherwise nothing is installed
 * and the notaries are reached over HTTPS as before (`plaintext`). The link's code (X-Wing, ML-DSA-65) is loaded on the
 * first call, so a host without the link, and the engine's bundle, never load it. Fail closed: a half or malformed
 * configuration refuses every notary call (each is recorded as unreachable and the payment waits), never plaintext.
 */
export function useNotaryLinkFromEnv(db: DB, env: NodeJS.ProcessEnv = hostEnv(), inner: NotaryTransport = fetchTransport()): "link" | "plaintext" {
  if (!notaryLinkConfigured(env)) return "plaintext";
  let made: Promise<NotaryTransport> | null = null;
  useNotaryTransport(db, async (url, body) => {
    made ??= import("./linkSetup.js").then((m) => {
      const s = m.notaryLinkFromEnv(env);
      if (!s) throw new Error("the notary link is not configured"); // set but read as none: refused, never plaintext
      return s.wrap(inner);
    });
    let send: NotaryTransport;
    try { send = await made; } catch (e) { throw new Error(`the notary link is misconfigured, nothing is sent: ${(e as Error).message.slice(0, 200)}`, { cause: e }); }
    return send(url, body);
  });
  return "link";
}

const answerSchema = z.union([
  z.object({
    ok: z.literal(true),
    again: z.boolean(),
    cosignature: z.object({
      scheme: z.string().max(40), key_id: z.string().max(40), terms_sha256: z.string().max(64), policy_sha256: z.string().max(64),
      request_id: z.string().max(128), notarized_at: z.string().max(40), ed25519: z.string().max(200), ml_dsa_65: z.string().max(6000),
    }).strict(),
  }),
  z.object({ ok: z.literal(false), code: z.string().max(60), reason: z.string().max(400).optional() }),
]);

const partnerAnswerSchema = z.union([
  z.object({
    ok: z.literal(true),
    again: z.boolean(),
    cosignature: z.object({
      scheme: z.string().max(40), key_id: z.string().max(40), tenant: z.string().max(64), terms_sha256: z.string().max(64), enrolment_sha256: z.string().max(64),
      band: z.string().max(40), request_id: z.string().max(128), expires_at: z.string().max(40), notarized_at: z.string().max(40), ed25519: z.string().max(200), ml_dsa_65: z.string().max(6000),
    }).strict(),
  }),
  z.object({ ok: z.literal(false), code: z.string().max(60), reason: z.string().max(400).optional() }),
]);

export type AskOutcome = "not_needed" | "not_runnable" | "on_record" | "cosigned" | "short" | "policy_not_in_force";

/**
 * Asks the notaries for `proposalId` when its tier needs them and too few verifying co-signatures are stored. `short`:
 * not enough notaries co-signed; `detail` says what each answered.
 *
 * Nothing leaves Purser for a proposal the execution guard would refuse anyway (money-path review, 4 Dec, finding 2):
 * only an APPROVED proposal, or a FAILED run of one, that passes the executor's whole hashFirst but the notaries' own
 * check (src/policy/hashFirst.ts): the stored terms hash to the approved hash, the approval stands on verifying
 * signatures, no canary holds it, its cancel window is over, and the payee check the CFO signed stands. Such a refusal
 * is `not_runnable` with `refused` set: hashFirst's own error, recorded as hashFirst records it, which execute() throws
 * as it is. Never for an EXECUTING one: a restart's resume was checked when it began, and adopts what it sent.
 */
export async function askNotaries(db: DB, proposalId: string, o: { transport?: NotaryTransport; now?: () => Date } = {}): Promise<{ outcome: AskOutcome; detail?: string; refused?: Error }> {
  const now = o.now ?? (() => new Date());
  const s = notaryRequirement(db);
  if (!s) return { outcome: "not_needed" };
  const p = db.prepare("SELECT terms_json, status FROM proposals WHERE proposal_id = ?").get(proposalId) as { terms_json: string; status: string } | undefined;
  if (!p) return { outcome: "not_needed" };
  if (p.status !== "APPROVED" && p.status !== "FAILED") return { outcome: "not_runnable", detail: `${proposalId} is ${p.status}` };
  const tampered = signedHashRefusal(db, proposalId);
  if (tampered) return { outcome: "not_runnable", detail: tampered };
  let terms: Terms & { transfer_request_id?: unknown; amount?: unknown; currency?: unknown };
  try { terms = JSON.parse(p.terms_json) as typeof terms; } catch { return { outcome: "not_runnable", detail: "the stored terms cannot be read" }; }
  // A kind the notaries do not co-sign is refused by the guard; nothing to ask.
  if (!notaryNeed(s, terms) || !NOTARIZED_KINDS.has(String(terms.kind)) || typeof terms.transfer_request_id !== "string") return { outcome: "not_needed" };
  const policy = policyRefusal(s, now());
  if (policy) return { outcome: "policy_not_in_force", detail: policy };
  // The executor's whole hashFirst, but for the co-signatures this is about to ask for: before anything leaves Purser.
  try {
    hashFirst(db, proposalId, now(), { notaries: false });
  } catch (e) {
    return { outcome: "not_runnable", detail: (e as Error).message, refused: e as Error };
  }
  await loadNotaryPq();
  if (notaryRefusal(db, proposalId, now()) === null) return { outcome: "on_record" };
  const sha = termsHash(terms);
  const rid = terms.transfer_request_id;
  const tier = tierOf(s, terms)!;
  // Each CFO signature, and beside it its bound post-quantum leg's over the same challenge (PAP-1 section 9.3, D1).
  const passkeySigs = (db.prepare("SELECT assertion_json FROM passkey_assertions WHERE proposal_id = ? AND terms_sha256 = ? AND outcome = 'APPROVED' ORDER BY verified_at").all(proposalId, sha) as { assertion_json: string }[])
    .map((r) => JSON.parse(r.assertion_json) as { id?: unknown });
  const assertions: unknown[] = [...passkeySigs, ...legAssertionsFor(db, proposalId, sha, passkeySigs.map((a) => String(a.id)))];
  const hybridRequired = pqAskedFor(db, proposalId, now());
  const body = JSON.stringify({ v: NOTARIZE_V, company: s.company, terms: canonicalTerms(terms), terms_sha256: sha, request_id: rid, assertions, hybrid_required: hybridRequired });
  // The link when the environment configures it, installed here if no entry point did; never plaintext instead.
  let send: NotaryTransport;
  try { send = o.transport ?? notaryTransportOf(db); } catch (e) { return { outcome: "short", detail: (e as Error).message.slice(0, 300) }; }
  const said: string[] = [];
  const stored = () => (db.prepare("SELECT cosignature_json FROM notary_cosignatures WHERE proposal_id = ? AND terms_sha256 = ? AND request_id = ?").all(proposalId, sha, rid) as { cosignature_json: string }[]).map((r) => r.cosignature_json);
  db.exec(NOTARY_TABLES);
  // For Sentinel Guard (src/guard/, notary-trouble): which notaries co-signed and which refused these same terms. Codes only.
  const agreed: string[] = [], disagreed: { notary: string; code: string }[] = [];
  for (const name of tier.from) {
    const n = s.doc.quorum.notaries.find((x) => x.name === name)!;
    const url = s.urls[name];
    const counted = countedQuorum(db, s, stored(), tier, { terms_sha256: sha, request_id: rid, expires_at: terms.expires_at }, now()).names;
    if (counted.size >= Number(tier.k)) break;
    if (counted.has(name)) continue; // one co-signature per notary counts; asking it again adds nothing
    if (!url) { said.push(`${name}: no URL (offline)`); continue; }
    const record = (event: string, payload: Record<string, string>) => audit(db, "system", event, proposalId, { notary: name, terms_sha256: sha, request_id: rid, ...payload }, now());
    let res: { status: number; text: string };
    try {
      res = await send(`${url}/v1/notarize`, body);
    } catch (e) {
      const detail = `could not be reached: ${(e as Error).message.slice(0, 160)}`;
      record("notary.unreachable", { detail });
      unavailable(db, proposalId, name, "unreachable", now());
      said.push(`${name}: ${detail}`);
      continue;
    }
    if (res.status >= 500) unavailable(db, proposalId, name, `http_${res.status}`, now());
    let answer: z.infer<typeof answerSchema>;
    try { answer = answerSchema.parse(JSON.parse(res.text)); } catch {
      record("notary.bad_answer", { detail: `HTTP ${res.status}, unreadable` });
      said.push(`${name}: an answer that cannot be read (HTTP ${res.status})`);
      continue;
    }
    if (!answer.ok) {
      const detail = `${answer.code}: ${(answer.reason ?? "").slice(0, 300)}`;
      record("notary.refused", { code: answer.code, detail });
      disagreed.push({ notary: name, code: codeOf(answer.code) });
      said.push(`${name} refused (${detail})`);
      continue;
    }
    const v = verifyCosignature(answer.cosignature, n, { terms_sha256: sha, request_id: rid, policy_sha256: s.policySha256 });
    if (!v.ok) {
      record("notary.bad_answer", { detail: v.reason });
      disagreed.push({ notary: name, code: "bad_cosignature" });
      said.push(`${name}: ${v.reason}`);
      continue;
    }
    const json = JSON.stringify(answer.cosignature);
    db.prepare("INSERT OR IGNORE INTO notary_cosignatures (cosignature_sha256, proposal_id, terms_sha256, request_id, key_id, cosignature_json, received_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(cosignatureSha256(json), proposalId, sha, rid, answer.cosignature.key_id, json, now().toISOString());
    record("notary.cosigned", { key_id: answer.cosignature.key_id, notarized_at: answer.cosignature.notarized_at });
    agreed.push(name);
    said.push(`${name} co-signed`);
  }
  // Notaries that saw the same terms and answered differently: one co-signed while another refused or answered with a
  // co-signature that does not verify. Ids and codes only.
  if (agreed.length && disagreed.length) {
    audit(db, "system", "notary.disagreement", proposalId, { terms_sha256: sha, request_id: rid, cosigned: agreed.join(" "), refused: disagreed.map((d) => d.notary).join(" "), code: disagreed[0]!.code }, now());
  }
  // The partners, only once the owner's notaries of this tier co-signed (a partner is asked on top of them, never instead).
  if (countedQuorum(db, s, stored(), tier, { terms_sha256: sha, request_id: rid, expires_at: terms.expires_at }, now()).names.size >= Number(tier.k)) {
    await askPartners(db, s, proposalId, { terms, sha, rid, assertions, hybridRequired }, send, now, said);
  }
  return notaryRefusal(db, proposalId, now()) === null ? { outcome: "cosigned", detail: said.join("; ") } : { outcome: "short", detail: said.join("; ") };
}

/** A notary's answer code as Sentinel Guard keeps it: a plain code, or "other" (a notary's words are not carried). */
const codeOf = (c: string): string => (/^[a-z0-9_.-]{1,60}$/i.test(c) ? c.toLowerCase() : "other");

/** A notary that could not answer (unreachable, or a server error): for Sentinel Guard's notary-trouble, ids and a code only. */
function unavailable(db: DB, proposalId: string, notary: string, code: string, at: Date): void {
  audit(db, "system", "notary.unavailable", proposalId, { notary, code }, at);
}

/**
 * Asks the partner notaries of the payment's partner tier, in the policy's order, until k distinct operators co-signed.
 * Each is sent only partnerRequest's fields (./partners.ts): never the terms, the payee or the amount. Its answer is
 * verified against its pinned key, tenant reference, enrolment, band, request id and expiry before it is stored.
 */
async function askPartners(db: DB, s: NotarySetting, proposalId: string, p: { terms: { amount?: unknown; currency?: unknown; expires_at: string }; sha: string; rid: string; assertions: unknown[]; hybridRequired: boolean }, send: NotaryTransport, now: () => Date, said: string[]): Promise<void> {
  const need = partnerNeed(s, p.terms);
  if (!need) return;
  const expected = { terms_sha256: p.sha, request_id: p.rid, band: need.band, expires_at: p.terms.expires_at };
  for (const name of need.tier.from) {
    const counted = countedPartnerOperators(s.partners, storedPartnerCosignatures(db, proposalId, p.sha, p.rid), need.tier, expected, now()).operators;
    if (counted.size >= Number(need.tier.k)) break;
    const partner = s.partners.find((x) => x.name === name);
    if (!partner) { said.push(`${name}: revoked, not asked`); continue; }
    if (counted.has(partner.operator)) continue; // its operator already counts: another of its keys adds nothing
    if (now().getTime() < Date.parse(partner.counts_from)) { said.push(`${name}: in its cooling-off until ${partner.counts_from}, not asked`); continue; }
    const url = s.urls[name];
    if (!url) { said.push(`${name}: no URL`); continue; }
    const record = (event: string, payload: Record<string, string>) => audit(db, "system", event, proposalId, { notary: name, operator: partner.operator, terms_sha256: p.sha, request_id: p.rid, ...payload }, now());
    const body = partnerRequest({ tenant: partner.tenant, terms_sha256: p.sha, request_id: p.rid, band: need.band, expires_at: p.terms.expires_at, sent_at: now().toISOString(), assertions: p.assertions, hybrid_required: p.hybridRequired });
    let res: { status: number; text: string };
    try {
      res = await send(`${url}/v1/partner/cosign`, body);
    } catch (e) {
      const detail = `could not be reached: ${(e as Error).message.slice(0, 160)}`;
      record("notary.partner_unreachable", { detail });
      unavailable(db, proposalId, name, "partner_unreachable", now());
      said.push(`${name}: ${detail}`);
      continue;
    }
    let answer: z.infer<typeof partnerAnswerSchema>;
    try { answer = partnerAnswerSchema.parse(JSON.parse(res.text)); } catch {
      record("notary.partner_bad_answer", { detail: `HTTP ${res.status}, unreadable` });
      said.push(`${name}: an answer that cannot be read (HTTP ${res.status})`);
      continue;
    }
    if (!answer.ok) {
      const detail = `${answer.code}: ${(answer.reason ?? "").slice(0, 300)}`;
      record("notary.partner_refused", { code: answer.code, detail });
      said.push(`${name} refused (${detail})`);
      continue;
    }
    const v = verifyPartnerCosignature(answer.cosignature, partner, { ...expected, tenant: partner.tenant, enrolment_sha256: partner.enrolment_sha256 });
    if (!v.ok) {
      record("notary.partner_bad_answer", { detail: v.reason });
      said.push(`${name}: ${v.reason}`);
      continue;
    }
    const json = JSON.stringify(answer.cosignature);
    db.prepare("INSERT OR IGNORE INTO notary_partner_cosignatures (cosignature_sha256, proposal_id, terms_sha256, request_id, key_id, cosignature_json, received_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(cosignatureSha256(json), proposalId, p.sha, p.rid, answer.cosignature.key_id, json, now().toISOString());
    record("notary.partner_cosigned", { key_id: answer.cosignature.key_id, notarized_at: answer.cosignature.notarized_at });
    said.push(`${name} (${partner.operator}) co-signed`);
  }
}
