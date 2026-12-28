// Agent passports in Purser Cloud: issue, revoke, list, the company's published trust, Know Your Agent, and the spend
// check a receiving agent calls (12 Dec 2026; src/agentpass/passport.ts, docs/security/agent-passport.md).
//
//   POST /v1/agents/passports/draft         the CFO (signed in) asks for a passport: the body Purser would issue, its
//                                           SHA-256 and the challenge the passkey signs. Stores nothing.
//   POST /v1/agents/passports               the CFO's passkey assertion over that challenge, with the body: checked
//                                           against this signed-in CFO's own enrolled passkey, then the company signs
//                                           and the passport is kept. (A console page that works the challenge out from
//                                           the body it shows, rather than taking the draft's, is still to be built.)
//   GET  /v1/agents/passports               the company's passports (read)
//   GET  /v1/agents/passports/{id}/activity one passport's A2A activity: spends, asks, counter, receipts (read)
//   POST /v1/agents/passports/{id}/revoke   an owner or the CFO, signed in: revoked for good
//   GET  /v1/agents/trust?company=<slug>    public: the company's agent key and its CFO passkeys, for any verifier
//   GET  /v1/kya/{company}/{sha256}         public: the company's signed Know Your Agent card for one passport
//   POST /v1/agents/spend-check             public: a receiver asks whether an agent's signed request is within its
//                                           passport; reserved on Purser's one counter (cloud/src/agentPass.ts)
//   GET  /companies/{company}/did.json      public: the company's did:web document (did:web:<host>:companies:<slug>),
//                                           the issuer of its agents' credentials (20 Dec 2026, src/agentpass/did.ts)
//
// Nothing here approves a payment above a passport: over a limit the answer is needs_cfo, and the CFO signs the exact
// terms with a passkey on Purser (invariant 1). Every company row is read and written through the tenant-scoped data
// layer (invariant 4); the public routes resolve the company by its address first. Every body is parsed with zod first
// (invariant 6). No secret is stored or answered: public keys and signatures only (invariant 7).
import { A2A_ERRORS, NO_TASK_WORDS, readRpc, rpcError } from "./a2aEnvelope.js";
import { ACTION, A2A_SKILLS, CENTS, CHAIN, CHARGE, COUNTERPARTY_SKILLS, HEX64, namedSkill, onlyWords, readSkill, sendData, SLUG } from "./a2aSkills.js";
import { simulatePayment } from "../../src/lib/policySimulator.js";
import { createHash } from "node:crypto";
import { z } from "zod";
import { verifyAssertion } from "../../worker/src/webauthn.js";
import * as passportCore from "../../src/agentpass/passportCore.js";
import { approvalChallengeOf } from "../../src/agentpass/passportCore.js";
import { ap2OpenMandateView } from "../../src/agentpass/ap2View.js";
import { chainShas, chainView, checkAction, checkChainSpend, MAX_DELEGATION_DEPTH, subKyaCard, subPassportSha256, SubPassport, SubPassportBody, verifyChain, type DelegationStatus } from "../../src/agentpass/delegation.js";
import { checkStandardProof, looksLikeSubPassportVc, looksLikeVc, passportFromVc, passportVc, PURSER_CRYPTOSUITE, signStatusEntry, statusListCredential, STATUS_LIST_BITS, subPassportFromVc, subPassportVc, verifyStatusEntry, withStandardProof } from "../../src/agentpass/vc.js";
import { companyDid, companyDidDocument, companyOfDid } from "../../src/agentpass/did.js";
import { EDDSA_JCS_2022 } from "../../src/crypto/dataIntegrity.js";
import { verifierPage } from "./agentPassVerify.js";
import type { SpendRequest, CfoVerify, ChainView, Passport, PassportBody as PassportBodyT, Trust, TrackRecord } from "../../src/agentpass/passportCore.js";
/** The passport core: it loads no passkey checker, so the Worker starts without one (test/cloud-engine-bundle.test.ts). */
const lib = async () => passportCore;

/**
 * Purser Cloud's check of the CFO's assertion on a passport it keeps: the signature itself was verified when the CFO
 * issued it (issue, with ../../worker/src/webauthn.ts, against this CFO's enrolled key and this exact challenge), and
 * the passport is read from the company's own rows, its company signature checked again on every use. Here: the
 * assertion is still over exactly the passport challenge, from this site, by a passkey still enrolled to an active CFO
 * (the core finds it in the trust, which is read from the database each time).
 */
export const issuedHere: CfoVerify = (assertion, _sha, key, challenge) => {
  try {
    const a = z.object({ response: z.object({ clientDataJSON: B64U.max(4000) }).passthrough() }).passthrough().parse(assertion);
    const cd = z.object({ type: z.literal("webauthn.get"), challenge: z.string(), origin: z.string() }).passthrough().parse(JSON.parse(Buffer.from(a.response.clientDataJSON, "base64url").toString("utf8")));
    if (cd.challenge !== challenge) return { ok: false, reason: "the assertion is over another challenge" };
    if (cd.origin !== key.origin) return { ok: false, reason: "the assertion is from another site" };
    return { ok: true };
  } catch { return { ok: false, reason: "the stored assertion cannot be read" }; }
};
import { canonicalJson } from "../../src/lib/canonicalJson.js";
import { readsAsWritten } from "../../src/lib/unseen.js";
import { compositeKeyId, COMPOSITE_SCHEME, type CompositeKey } from "../../src/crypto/compositeSig.js";
import { TRY_TENANT_ID, withinRate, type Caller } from "./auth.js";
import { askedBefore, noSecond } from "./deciders.js";
import { companySigner, companyVerifyKeys } from "./pqSigning.js";
import { d1ChainReserver, d1Reserver } from "./agentPass.js";
import type { EngineApi } from "./engine/api.js";
import { coolingOffMs } from "./engine/routes.js";
import { agentSignerRefusal } from "./keyVouch.js";
import type { Sql } from "./store.js";
import { TenantDb, WriteConflict } from "./tenant.js";
import { stopUnknown } from "./runnerStop.js";
import { dispatchAgentAsk, type AlertProviders } from "./alerts.js";
import type { Outbound } from "./monitor.js";

/** A passport route refused, in words and a code; nothing was written. */
export class AgentPassRefused extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message); }
}

export interface AgentPassCtx { req?: Request; url: URL; params: string[]; db: TenantDb | null; now: Date; caller: Caller | null; env: { sql: Sql; origin: string; rpId: string; outbound?: Outbound; alerts?: AlertProviders; retryDelayMs?: number; engine?: (tenantId: string) => EngineApi; approvalKeyCoolingHours?: number; production?: boolean } }
export interface AgentPassKit<C extends AgentPassCtx> {
  json(status: number, body: unknown): Response;
  body<T>(c: C, schema: z.ZodType<T>, maxBytes?: number): Promise<T>;
  /** The company's emergency stop or alarm pause (cloud/src/app.ts companyStop): why nothing may be spent now, or null. Fails closed. */
  stopped(c: C, tenantId: string): Promise<string | null>;
  /** A person's passkey signed something that was taken (cloud/src/keyUse.ts). Never throws. */
  passkeyUsed?(c: C, kind: "approval" | "agreement", u: { keyId: string; person: string; ref: string }): Promise<void>;
}
export interface AgentPassRoute<C extends AgentPassCtx> { method: "GET" | "POST"; path: string; summary: string; need: "public" | "read"; run: (c: C) => Promise<Response> }

const B64U = z.string().regex(/^[A-Za-z0-9_-]+$/);
const KEY = z.object({ scheme: z.literal(COMPOSITE_SCHEME), key_id: z.string().regex(/^[0-9a-f]{16}$/), ed25519: B64U.max(100), ml_dsa_65: B64U.max(4000) }).strict();
/**
 * The public routes' ?company=, read as a company's address: missing or malformed is the caller's mistake, 400
 * (21 Dec 2026: bots asking GET /v1/agents/trust with no query made a ZodError and a 500 internal_error in the logs).
 */
const companyParam = (u: URL): string => {
  const r = SLUG.safeParse(u.searchParams.get("company") ?? "");
  if (!r.success) throw new AgentPassRefused(400, "company", "?company= must be a company's address (its slug)");
  return r.data;
};

export const DraftBody = z.object({
  agent_id: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/),
  agent_name: z.string().min(1).max(120),
  agent_key: KEY,
  currency: z.string().regex(/^[A-Z]{3}$/),
  per_payment_cents: CENTS, per_day_cents: CENTS, per_month_cents: CENTS,
  /** Payee ids the agent may pay (kept only as their SHA-256); absent: any payee within the limits. */
  payees: z.array(z.string().min(1).max(200)).min(1).max(500).optional(),
  categories: z.array(z.string().regex(/^[a-z0-9][a-z0-9_-]{0,40}$/)).min(1).max(50).optional(),
  /** Named non-money action scopes (read:invoices, propose:payment); an allowed verb, no money word (src/agentpass/passportCore.ts SCOPE_VERBS, MONEY_WORDS). */
  scopes: z.array(z.string().max(92)).min(1).max(50).optional(),
  valid_days: z.number().int().min(1).max(90),
  /** Which of this CFO's own passkeys will sign; absent: the CFO's only one (a CFO with several names one). */
  credential_id: B64U.max(1400).optional(),
}).strict();

const CloudAssertion = z.object({ authenticatorData: B64U.max(4000), clientDataJSON: B64U.max(4000), signature: B64U.max(6000) }).strict();
/** The body is read with the library's PassportBody (zod) in the route, once the library is loaded. */
export const IssueBody = z.object({ body: z.record(z.string(), z.unknown()), assertion: CloudAssertion }).strict();
export const SpendCheckBody = z.object({
  company: SLUG,
  passport_sha256: HEX64,
  request: z.unknown(),
  signature: z.unknown(),
  /** What the receiver is about to charge: the request must be exactly this. */
  charge: CHARGE,
  /** A sub-agent's spend (20 Dec 2026): the sub-passports from the CFO's passport (passport_sha256) down to the agent that signed. */
  chain: CHAIN.optional(),
}).strict();
/** A sub-agent's chain to register under one of the company's passports (src/agentpass/delegation.ts). */
export const DelegationsBody = z.object({ company: SLUG, passport_sha256: HEX64, chain: CHAIN }).strict();
/** Whether an agent holds a non-money action scope, from its own signed request (src/agentpass/delegation.ts checkAction). */
export const PermissionCheckBody = z.object({
  company: SLUG, passport_sha256: HEX64, chain: CHAIN.optional(), request: z.unknown(), signature: z.unknown(),
  /** What the receiver is about to let the agent do: the request must be exactly this. */
  action: ACTION,
}).strict();
/** The verifier page's question: a passport or its credential, the company (a credential names it), and a chain. Nothing is kept. */
export const VerifyBody = z.object({ company: SLUG.optional(), document: z.unknown(), chain: CHAIN.optional() }).strict();

/** An A2A JSON-RPC 2.0 request (protocol 0.3): message/send with one data part naming a skill and its arguments. */
export const A2aBody = z.object({
  jsonrpc: z.literal("2.0"),
  id: z.union([z.string().max(200), z.number().int()]),
  method: z.string().max(100),
  params: z.object({ message: z.object({ role: z.literal("user"), messageId: z.string().max(200), kind: z.literal("message").optional(), parts: z.array(z.object({ kind: z.string().max(20), data: z.unknown().optional(), text: z.string().max(2000).optional() }).passthrough()).min(1).max(4) }).passthrough().optional(), id: z.string().max(200).optional() }).passthrough().optional(),
}).strict();
/** The skills this address answers, by name; their arguments, words and examples are ./a2aSkills.ts. */
export { A2A_SKILLS };

export const ApproveAskBody = z.object({ credential_id: B64U.max(1400), assertion: CloudAssertion }).strict();
export const AGENT_PASS_BODIES: Record<string, z.ZodType> = { "POST /v1/agents/delegations": DelegationsBody, "POST /v1/agents/permission-check": PermissionCheckBody, "POST /v1/agents/verify": VerifyBody, "POST /v1/agents/a2a": A2aBody, "POST /v1/agents/passports/draft": DraftBody, "POST /v1/agents/passports": IssueBody, "POST /v1/agents/spend-check": SpendCheckBody, "POST /v1/agents/asks/{id}/approve": ApproveAskBody };

interface PassportRow { passport_id: string; sha256: string; agent_id: string; body_json: string; company_sig_json: string; cfo_sig_json: string; issued_at: string; issued_by: string; revoked_at: string | null; revoked_by: string | null }
interface CredRow { credential_id: string; user_id: string; x: string; y: string; counter: number; created_at: string }

/** The company's composite key for its agents' passports, KYA cards and receipts (each signed under its own context). */
const agentSigner = (tenantId: string) => companySigner(tenantId, "agentPassport");
const pub = (k: CompositeKey): CompositeKey => ({ scheme: k.scheme, key_id: k.key_id, ed25519: k.ed25519, ml_dsa_65: k.ml_dsa_65 });

/**
 * An enrolled cloud passkey (P-256 x, y) as the COSE key a verifier pins: the CBOR map {1: 2, 3: -7, -1: 1, -2: x, -3: y}
 * (EC2, ES256, P-256), encoded here by hand so the Worker loads no passkey library (test/cloud-engine-bundle.test.ts).
 */
export function coseOf(x: string, y: string): string {
  const X = Buffer.from(x, "base64url"), Y = Buffer.from(y, "base64url");
  if (X.length !== 32 || Y.length !== 32) throw new Error("a P-256 coordinate is 32 bytes");
  const bytes = Buffer.concat([Buffer.from([0xa5, 0x01, 0x02, 0x03, 0x26, 0x20, 0x01, 0x21, 0x58, 0x20]), X, Buffer.from([0x22, 0x58, 0x20]), Y]);
  return bytes.toString("base64url");
}

/** The signed-in CFO, or a refusal: a key never issues a passport, and no other role does. */
function signedInCfo(c: AgentPassCtx): Caller {
  const who = c.caller;
  if (!who || who.kind !== "session" || !who.user) throw new AgentPassRefused(403, "session_only", "a passport is issued by the CFO, signed in with a passkey; an API key cannot");
  if (who.role !== "cfo") throw new AgentPassRefused(403, "cfo_only", "only the CFO issues an agent's passport");
  notInCfoWait(who);
  return who;
}

/**
 * In the 72 hours after the company's last CFO was erased (./cfoGone.ts) nobody signs for an agent either: the owner who
 * erased the CFO could have made the new one. Rejecting an ask and revoking a passport stay open: they only hold back.
 */
function notInCfoWait(who: Caller): void {
  if (who.approvesFrom) throw new AgentPassRefused(403, "cfo_gone_waits", `the company's last CFO was erased: signing for an agent counts from ${who.approvesFrom}`);
}

/**
 * A CFO signs for an agent only once they could sign a payment (24 Dec 2026, ./keyVouch.ts agentSignerRefusal): else an
 * owner who adds a CFO account, or puts a passkey of their own on the CFO's, is both people of a spend by themselves.
 * Asked of the company's engine, which holds the approval keys; an engine that does not answer refuses. Without an engine
 * (never in a deployment: ./worker.ts always gives one) no company has approval keys and nothing is asked.
 */
async function cfoMaySign(c: AgentPassCtx, who: Caller, cred: CredRow): Promise<void> {
  const waitMs = coolingOffMs(c.env, who.tenantId);
  if (who.role !== "cfo" || !c.env.engine || waitMs === 0) return;
  const keys = (await c.env.engine(who.tenantId).status()).passkeys ?? [];
  const no = agentSignerRefusal({ person: who.user!, passkeySince: cred.created_at, keys, waitMs, now: c.now });
  if (no) throw new AgentPassRefused(403, no.code, no.reason);
}

/** The company's CFO passkeys a verifier trusts: every enrolled passkey of a person with the CFO role, not erased or deactivated. */
async function cfoTrust(sql: Sql, tenantId: string, origin: string, rpId: string): Promise<Trust["cfoKeys"]> {
  const rows = await sql.all<CredRow>(`SELECT c.credential_id, c.user_id, c.x, c.y, c.counter, c.created_at FROM credentials c JOIN users u ON u.tenant_id = c.tenant_id AND u.id = c.user_id
    LEFT JOIN people_access p ON p.tenant_id = u.tenant_id AND p.user_id = u.id
    WHERE c.tenant_id = ? AND u.role = 'cfo' AND u.erased_at IS NULL AND p.deactivated_at IS NULL`, [tenantId]);
  return rows.map((r) => ({ credential_id: r.credential_id, public_key: coseOf(r.x, r.y), rp_id: rpId, origin }));
}

/**
 * A company whose agents a stranger may ask about: one that gave an agent a passport, so somebody holds a paper of it. Any
 * other answers as one that does not exist (28 Dec 2026): nobody learns here who is with Purser.
 */
async function companyBySlug(sql: Sql, slug: string): Promise<{ id: string; name: string }> {
  const t = await sql.first<{ id: string; name: string; closed_at: string | null }>("SELECT id, name, closed_at FROM tenants WHERE slug = ?", [slug]);
  const known = await sql.first("SELECT 1 AS x FROM agent_passports WHERE tenant_id = ? LIMIT 1", [t?.id ?? ""]);
  if (!t || t.closed_at || !known) throw new AgentPassRefused(404, "not_found", "no such company");
  return { id: t.id, name: t.name };
}

const passportOf = (r: PassportRow): Passport => ({ body: JSON.parse(r.body_json), company_signature: JSON.parse(r.company_sig_json), cfo_signature: JSON.parse(r.cfo_sig_json) }) as Passport;

const HIDDEN_WORDS = "A name, payee or memo holds hidden characters. Send plain text; nothing was asked.";
/**
 * Whether these words of an agent show a person exactly what they hold (24 Dec 2026): checked at the four doors where
 * something new comes in (draft, issue, delegations, spend check), never where an old signed passport is read. The rule
 * is the approval's own (src/lib/unseen.ts), so what comes in here can also be approved: also a Japanese name's chosen
 * written form is refused, as no one sees it was chosen.
 */
const allPlain = (...words: unknown[]): boolean => words.every((w) => typeof w !== "string" || w === "" || readsAsWritten(w));
function requirePlain(...words: unknown[]): void {
  if (!allPlain(...words)) throw new AgentPassRefused(400, "hidden_characters", HIDDEN_WORDS);
}
/** A passport names this company and this signed-in CFO as they are called now, exactly as draft() fills them (24 Dec 2026). */
async function requireOwnNames(c: AgentPassCtx, who: Caller, body: PassportBodyT): Promise<void> {
  const me = await c.db!.one<{ display_name: string }>("users", { id: who.user! });
  const company = await c.env.sql.first<{ name: string }>("SELECT name FROM tenants WHERE id = ?", [who.tenantId]);
  if (body.company.name !== (company?.name ?? who.tenantId) || body.cfo.name !== (me?.display_name ?? "CFO")) throw new AgentPassRefused(403, "other_names", "The passport names another company or CFO than the one signed in. Ask for a new draft.");
}

/** The draft: the body Purser would issue for this CFO, its hash and the passkey challenge (the page recomputes it). */
export async function draft(c: AgentPassCtx, b: z.infer<typeof DraftBody>) {
  const who = signedInCfo(c), db = c.db!;
  requirePlain(b.agent_name, ...(b.payees ?? []), ...(b.categories ?? []));
  const signer = agentSigner(who.tenantId);
  if (!signer) throw new AgentPassRefused(503, "keys_unavailable", "this deployment has no company keys yet (PURSER_CLOUD_CHECKPOINT_KEY): no passport can be issued");
  if (b.agent_key.key_id !== compositeKeyId(b.agent_key)) throw new AgentPassRefused(400, "agent_key", "the agent key's id does not match the key");
  if (b.scopes && !passportCore.SCOPES.safeParse(b.scopes).success) throw new AgentPassRefused(400, "scope", "an action scope is verb:object in lowercase, named once, and never approves, pays, signs or moves money");
  const mine = await db.select<CredRow>("credentials", { user_id: who.user! }, { limit: 20 });
  const cred = b.credential_id ? mine.find((r) => r.credential_id === b.credential_id) : mine.length === 1 ? mine[0] : undefined;
  if (!cred) throw new AgentPassRefused(b.credential_id ? 403 : 400, b.credential_id ? "not_your_passkey" : "choose_passkey", b.credential_id ? "that passkey is not one of yours" : "name which of your passkeys signs (credential_id)");
  const me = await db.one<{ display_name: string }>("users", { id: who.user! });
  const company = await c.env.sql.first<{ name: string }>("SELECT name FROM tenants WHERE id = ?", [who.tenantId]);
  const now = c.now.getTime();
  const { PassportBody, passportSha256, passportChallenge } = await lib();
  const body = PassportBody.parse({
    schema: "purser.agent-passport/v1",
    passport_id: `ap_${Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("hex")}`,
    company: { name: company?.name ?? who.tenantId, key: pub(signer) },
    agent: { id: b.agent_id, name: b.agent_name, key: b.agent_key },
    mandate: {
      currency: b.currency, per_payment_cents: b.per_payment_cents, per_day_cents: b.per_day_cents, per_month_cents: b.per_month_cents,
      ...(b.payees ? { payees_sha256: [...new Set(b.payees)].map((p) => sha256HexSync(p)) } : {}),
      ...(b.categories ? { categories: b.categories } : {}),
      valid_from: new Date(now).toISOString(), valid_until: new Date(now + b.valid_days * 86_400_000).toISOString(),
    },
    ...(b.scopes ? { scopes: b.scopes } : {}),
    over_mandate: { ask: "cfo", url: `${c.env.origin}/approve` },
    cfo: { name: me?.display_name ?? "CFO", credential_id: cred.credential_id },
    issued_at: new Date(now).toISOString(),
  });
  const sha = passportSha256(body);
  return { body, sha256: sha, challenge: passportChallenge(sha), signs: "SHA-256(\"purser/agent-passport/v1\" || sha256): never a payment approval" };
}

/** SHA-256 hex of a payee id, as src/agentpass/passport.ts hashes it to match payees_sha256. */
const sha256HexSync = (s: string): string => createHash("sha256").update(s).digest("hex");

export async function issue(c: AgentPassCtx, b: z.infer<typeof IssueBody>, stopped: (tenantId: string) => Promise<string | null>) {
  const who = signedInCfo(c), db = c.db!;
  const stop = await stopped(who.tenantId);
  if (stop) throw new AgentPassRefused(409, "emergency_stop", stop);
  const signer = agentSigner(who.tenantId);
  if (!signer) throw new AgentPassRefused(503, "keys_unavailable", "this deployment has no company keys yet: no passport can be issued");
  const { PassportBody, passportSha256, passportChallenge } = await lib();
  const parsed = PassportBody.safeParse(b.body);
  if (!parsed.success) throw new AgentPassRefused(400, "malformed", "the passport body cannot be read");
  const body = parsed.data;
  if (body.company.key.key_id !== signer.key_id || body.company.key.ed25519 !== signer.ed25519 || body.company.key.ml_dsa_65 !== signer.ml_dsa_65) throw new AgentPassRefused(400, "company_key", "the passport names another company key than this company's");
  requirePlain(body.agent.name, ...(body.mandate.categories ?? []));
  await requireOwnNames(c, who, body);
  const issuedAt = Date.parse(body.issued_at);
  if (!(Math.abs(c.now.getTime() - issuedAt) <= 15 * 60_000) || body.mandate.valid_from !== body.issued_at) throw new AgentPassRefused(400, "stale_draft", "the draft is older than fifteen minutes, or its validity does not start when it was drafted: ask for a new one");
  if (Date.parse(body.mandate.valid_until) - issuedAt > 90 * 86_400_000) throw new AgentPassRefused(400, "too_long", "a passport is valid for 90 days at most");
  if (body.over_mandate.url !== `${c.env.origin}/approve`) throw new AgentPassRefused(400, "ask_url", "over the passport, the agent asks this Purser");
  const cred = await db.one<CredRow>("credentials", { credential_id: body.cfo.credential_id });
  if (!cred || cred.user_id !== who.user) throw new AgentPassRefused(403, "not_your_passkey", "the passport names a passkey that is not this CFO's");
  await cfoMaySign(c, who, cred);
  const sha = passportSha256(body);
  const v = await verifyAssertion(b.assertion, { x: cred.x, y: cred.y }, { challenge: passportChallenge(sha), origin: c.env.origin, rpId: c.env.rpId, lastCounter: cred.counter });
  if (!v.ok) throw new AgentPassRefused(403, "cfo_signature", `the CFO's passkey did not sign this passport (${v.why})`);
  const passport: Passport = {
    body,
    company_signature: signer.sign("agentPassport", new TextEncoder().encode(canonicalJson(body))),
    cfo_signature: { id: body.cfo.credential_id, rawId: body.cfo.credential_id, type: "public-key", response: { clientDataJSON: b.assertion.clientDataJSON, authenticatorData: b.assertion.authenticatorData, signature: b.assertion.signature } },
  };
  // The passkey's counter moves on in the same write, as at every other ceremony (cloud/src/auth.ts): a cloned key shows itself.
  const counted = await db.applySigned(cred.credential_id, v.counter, [
    db.insert("agent_passports", { passport_id: body.passport_id, sha256: sha, agent_id: body.agent.id, body_json: JSON.stringify(body), company_sig_json: JSON.stringify(passport.company_signature), cfo_sig_json: JSON.stringify(passport.cfo_signature), issued_at: c.now.toISOString(), issued_by: who.user!, revoked_at: null, revoked_by: null }),
    db.callerGuard(who, c.now.toISOString()),
  ]);
  if (!counted) throw new AgentPassRefused(403, "cfo_signature", "the CFO's passkey did not sign this passport (counter)");
  return { passport, sha256: sha };
}

async function revoke(c: AgentPassCtx, id: string) {
  const who = c.caller, db = c.db!;
  if (!who || who.kind !== "session" || !who.user || (who.role !== "cfo" && who.role !== "owner")) throw new AgentPassRefused(403, "owner_or_cfo", "an owner or the CFO, signed in, revokes a passport");
  if (!/^ap_[A-Za-z0-9]{8,40}$/.test(id)) throw new AgentPassRefused(404, "not_found", "no such passport");
  const row = await db.one<PassportRow>("agent_passports", { passport_id: id });
  if (!row) throw new AgentPassRefused(404, "not_found", "no such passport");
  if (row.revoked_at) return { passport_id: id, revoked_at: row.revoked_at };
  await db.change(db.update("agent_passports", { passport_id: id, revoked_at: null }, { revoked_at: c.now.toISOString(), revoked_by: who.user! }));
  return { passport_id: id, revoked_at: (await db.one<PassportRow>("agent_passports", { passport_id: id }))!.revoked_at };
}

/** Everything a verifier pins for this company's agents: its agent key and its CFO passkeys. Public keys only. */
async function trust(sql: Sql, slug: string, origin: string, rpId: string) {
  const t = await companyBySlug(sql, slug);
  return { company: { slug, agent_keys: companyVerifyKeys(t.id, "agentPassport").map(pub) }, cfo_passkeys: await cfoTrust(sql, t.id, origin, rpId) };
}

export async function kya(c: AgentPassCtx, slug: string, sha: string) {
  await limited(c, "agentkya");
  if (!/^[0-9a-f]{64}$/.test(sha)) throw new AgentPassRefused(404, "not_found", "no such passport");
  const t = await companyBySlug(c.env.sql, slug);
  const db = new TenantDb(c.env.sql, t.id), signer = agentSigner(t.id);
  if (!signer) throw new AgentPassRefused(503, "keys_unavailable", "this deployment has no company keys yet");
  const row = await db.one<PassportRow>("agent_passports", { sha256: sha });
  // A sub-agent's card (20 Dec 2026): its sub-passport's limits, the chain from the CFO's passport down to it, signed.
  if (!row) return subKya(c, db, sha, signer);
  const { PassportBody, kyaCard } = await lib();
  const body = PassportBody.parse(JSON.parse(row.body_json));
  const status = row.revoked_at ? "revoked" : Date.parse(body.mandate.valid_until) <= c.now.getTime() ? "expired" : "active";
  // Counted as reservations (a reserved spend, not yet a confirmed payment), and the CFO's decisions on its asks.
  const reserved = await db.count("agent_spend_nonces", { passport_sha256: sha });
  const approved = await db.count("agent_spend_asks", { passport_sha256: sha, status: "approved" });
  const rejected = await db.count("agent_spend_asks", { passport_sha256: sha, status: "rejected" });
  const cfoApproved = Math.min(approved, reserved);
  const record: TrackRecord = { since: row.issued_at, payments: reserved, within_passport: reserved - cfoApproved, cfo_approved: cfoApproved, refused: rejected, disputes: 0 };
  return kyaCard(body, status, record, c.now.toISOString(), signer);
}

/** The company's asks the CFO decides on: a spend over its passport, one per request. */
interface AskRow { id: string; passport_sha256: string; request_sha256: string; request_json: string; payee: string; amount_cents: number; currency: string; reason: string; status: "waiting" | "first_approved" | "approved" | "rejected"; asked_at: string; first_by: string | null; first_at: string | null; decided_at: string | null; decided_by: string | null }
/**
 * Whether a signature kept on an ask still counts (24 Dec 2026): its signer is in the company, not erased or deactivated,
 * holds one of `roles`, and has a passkey from before they signed (a passkey removed takes back what it signed; one
 * enrolled afterwards did not sign this). The engine voids a leaver's approvals the same way.
 */
async function stillApproves(db: TenantDb, userId: string | null, signedAt: string | null, roles: readonly string[]): Promise<boolean> {
  if (!userId || !signedAt) return false;
  const u = await db.one<{ role: string; erased_at: string | null }>("users", { id: userId });
  if (!u || u.erased_at || !roles.includes(u.role)) return false;
  if ((await db.one<{ deactivated_at: string | null }>("people_access", { user_id: userId }))?.deactivated_at) return false;
  return (await db.count("credentials", { user_id: userId, created_at: { op: "<=", v: signedAt } })) > 0;
}
/** An ask back to the start, waiting for the CFO, unless it moved on meanwhile. */
const reopened = (db: TenantDb, ask: AskRow) => db.update("agent_spend_asks", { id: ask.id, status: ask.status, first_by: ask.first_by, decided_by: ask.decided_by }, { status: "waiting", first_by: null, first_at: null, decided_at: null, decided_by: null });
/**
 * Whether this request may go on its ask's approval: approved, and every person who signed it may still approve it. One
 * who may not any more (left, another role, passkey removed) takes the approval back: the ask waits for the CFO again.
 * A spend already reserved keeps its ask as it was decided (the counter refuses the replay).
 */
async function approvalStands(db: TenantDb, reqSha: string): Promise<boolean> {
  const ask = await db.one<AskRow>("agent_spend_asks", { request_sha256: reqSha });
  if (ask?.status !== "approved") return false;
  if ((await db.count("agent_spend_nonces", { request_sha256: reqSha })) > 0) return true;
  // The CFO signed first; under the hands-on demo's CFO-alone rule there may be no first signature, and the CFO decided.
  // Two people, whatever the row says; only a hands-on test company's CFO alone may be both.
  const two = ask.first_by !== ask.decided_by || TRY_TENANT_ID.test(db.tenantId);
  const cfo = !two ? false : ask.first_by ? await stillApproves(db, ask.first_by, ask.first_at, ["cfo"]) : true;
  if (cfo && (await stillApproves(db, ask.decided_by, ask.decided_at, ask.first_by ? ["cfo", "owner"] : ["cfo"]))) return true;
  await db.apply([reopened(db, ask)]);
  return false;
}
/** Who calls a public route, for its limits: the IPv4 address, or an IPv6 address's /64 (as cloud/src/app.ts edgeKey). */
const callerOf = (c: AgentPassCtx): string => {
  const ip = c.req?.headers.get("cf-connecting-ip") ?? "unknown";
  return ip.includes(":") ? `${ip.split(":").slice(0, 4).join(":").toLowerCase()}::/64` : ip;
};
/** At most this many receipts a minute from one caller (each is a fresh ML-DSA signature). */
export const RECEIPTS_PER_MINUTE = 60;
/** At most this many spend checks per passport per minute (public route): each runs post-quantum signature checks. */
export const SPEND_CHECKS_PER_MINUTE = 60;
/** At most this many asks wait per passport: a misbehaving agent cannot bury the CFO in asks. */
const OPEN_ASKS_MAX = 20;
/** Of those, at most this many for one acting agent (24 Dec 2026): a sub-agent cannot fill the CFO's list for the others. */
export const OPEN_ASKS_PER_AGENT = 5;
const REVOKED_WORDS = "This passport was revoked. The request is closed and was not approved.";

/** Who an ask is from: the acting agent, the main agent it works for (null: it is the main agent), and the standing of its whole chain now. */
interface Asker { id: string; name: string; for: string | null; standing: "active" | "revoked" | "expired" }
/**
 * Reads who asked from the company's own rows (24 Dec 2026): the acting passport is the one the signed request names, its
 * name and chain are what the company registered, never what a request says of itself. A chain that does not read counts
 * as revoked (fail closed). Each passport is read once per looker, so a list costs one read per agent.
 */
function askers(c: AgentPassCtx, db: TenantDb): (a: Pick<AskRow, "passport_sha256" | "request_json">) => Promise<Asker> {
  const seen = new Map<string, Promise<Asker>>();
  const read = async (acting: string, rootSha: string): Promise<Asker> => {
    const nameOf = (json: string) => (JSON.parse(json) as { agent: { id: string; name: string } }).agent;
    if (acting === rootSha) {
      const row = await db.one<PassportRow>("agent_passports", { sha256: rootSha });
      if (row) return { ...pick(nameOf(row.body_json)), for: null, standing: chainStatus({ root: row, links: [] }, c.now) };
    } else {
      const ch = await chainOf(db, acting);
      if (ch && ch.root.sha256 === rootSha) return { ...pick(nameOf(ch.links[ch.links.length - 1]!.body_json)), for: nameOf(ch.root.body_json).name, standing: chainStatus(ch, c.now) };
    }
    return { id: "", name: "", for: null, standing: "revoked" };
  };
  const pick = (a: { id: string; name: string }) => ({ id: a.id, name: a.name });
  return (a) => {
    let acting: string;
    try { acting = String((JSON.parse(a.request_json) as { passport_sha256?: unknown }).passport_sha256); } catch { acting = ""; }
    const key = `${acting}|${a.passport_sha256}`;
    if (!seen.has(key)) seen.set(key, read(acting, a.passport_sha256));
    return seen.get(key)!;
  };
}
const isOpen = (s: string) => s === "waiting" || s === "first_approved";
/** An ask's status as a person reads it: open under a passport revoked since, it is closed (a revoke is for good, so nothing is written). */
const shownStatus = (a: Pick<AskRow, "status">, by: Asker): string => (isOpen(a.status) && by.standing === "revoked" ? "revoked" : a.status);
const euros = (cents: number) => `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;

/** The answer, and, where the company's own runner has been silent, that a stop pulled there since is not known (./runnerStop.ts). */
async function spendCheck(c: AgentPassCtx, b: z.infer<typeof SpendCheckBody>, stopped: (tenantId: string) => Promise<string | null>) {
  const answer = await spendCheckNow(c, b, stopped);
  if (!answer.ok && answer.code !== "needs_cfo") return answer;
  const unknown = await stopUnknown(c.env.sql, (await companyBySlug(c.env.sql, b.company)).id, c.now);
  return unknown ? { ...answer, stop_unknown: unknown } : answer;
}

async function spendCheckNow(c: AgentPassCtx, b: z.infer<typeof SpendCheckBody>, stopped: (tenantId: string) => Promise<string | null>) {
  const t = await companyBySlug(c.env.sql, b.company);
  const db = new TenantDb(c.env.sql, t.id);
  const row = await db.one<PassportRow>("agent_passports", { sha256: b.passport_sha256 });
  if (!row) throw new AgentPassRefused(404, "not_found", "no such passport");
  // A limit per passport on this public route (round 5 review, minor): its checks are post-quantum signature checks.
  let fits: boolean;
  // Keyed by the passport AND the caller (round-6 review): junk from one caller never blocks the agent's real receivers.
  try { fits = await withinRate(c.env.sql, `agentspend:${t.id}:${b.passport_sha256}:${callerOf(c)}`, c.now, { windowSec: 60, max: SPEND_CHECKS_PER_MINUTE }); } catch { fits = false; }
  if (!fits) return { ok: false, code: "rate_limited", reason: `at most ${SPEND_CHECKS_PER_MINUTE} spend checks a minute for one passport; try again in a minute` };
  // The CFO's emergency stop, or an alarm pause, holds every agent's spend as it holds every payment and card.
  const stop = await stopped(t.id);
  if (stop) return { ok: false, code: "emergency_stop", reason: stop };
  const words = z.object({ payee: z.unknown(), memo: z.unknown(), category: z.unknown(), checkout_session_id: z.unknown() }).partial().safeParse(b.request);
  if (!allPlain(b.charge.payee, b.charge.checkout_session_id, ...(words.success ? [words.data.payee, words.data.memo, words.data.category, words.data.checkout_session_id] : []))) return { ok: false, code: "hidden_characters", reason: HIDDEN_WORDS };
  const trust: Trust = { companyKeys: companyVerifyKeys(t.id, "agentPassport"), cfoKeys: await cfoTrust(c.env.sql, t.id, c.env.origin, c.env.rpId) };
  const { checkSpend } = await lib();
  const approved = async (reqSha: string, passSha: string) => passSha === row.sha256 && await approvalStands(db, reqSha);
  const extra = (r: { request_sha256?: string; payee?: string; currency?: string }) => ({ ...(r.request_sha256 ? { request_sha256: r.request_sha256 } : {}), ...(r.payee ? { payee: r.payee } : {}), ...(r.currency ? { currency: r.currency } : {}) });
  let answer: Awaited<ReturnType<typeof checkSpend>> | Awaited<ReturnType<typeof checkChainSpend>>;
  if (b.chain) {
    // A sub-agent's spend (20 Dec 2026): every link registered under this passport and live, counted against every link.
    const regs = await delegationsOf(db, row.sha256, b.chain);
    const parsed = z.array(SubPassport).safeParse(b.chain);
    const rootBody = JSON.parse(row.body_json) as PassportBodyT;
    const links = parsed.success ? [{ passport_sha256: row.sha256, per_day_cents: rootBody.mandate.per_day_cents, per_month_cents: rootBody.mandate.per_month_cents }, ...parsed.data.map((l) => ({ passport_sha256: subPassportSha256(l.body), per_day_cents: l.body.mandate.per_day_cents, per_month_cents: l.body.mandate.per_month_cents }))] : [];
    answer = await checkChainSpend(passportOf(row), b.chain, b.request, b.signature, {
      now: c.now, trust, cfoVerify: issuedHere, revoked: () => row.revoked_at !== null, delegationStatus: statusIn(regs), expect: b.charge, reserveChain: d1ChainReserver(db, () => c.now),
      cfoApproved: {
        approved,
        reserveNonce: async (r) => {
          const iso = c.now.toISOString();
          const x = await db.reserveAgentChain({ links, nonce: r.nonce, amount_cents: r.amount_cents, day: iso.slice(0, 10), month: iso.slice(0, 7), at: iso, totals: false, ...extra(r) });
          return x.result === "reserved" || x.result === "replayed" || x.result === "revoked" ? x.result : "revoked";
        },
      },
    });
  } else {
    answer = await checkSpend(passportOf(row), b.request, b.signature, {
      now: c.now, trust, cfoVerify: issuedHere, revoked: () => row.revoked_at !== null, expect: b.charge, reserve: d1Reserver(db, () => c.now),
      cfoApproved: {
        approved,
        reserveNonce: (r) => db.reserveAgentNonce({ passport_sha256: r.passport_sha256, nonce: r.nonce, amount_cents: r.amount_cents, at: c.now.toISOString(), ...extra(r) }),
      },
    });
  }
  // Over the passport: the ask is kept for the CFO (once per request) and the company's alert targets hear of it.
  if (!answer.ok && answer.code === "needs_cfo" && answer.request_sha256) {
    const existing = await db.one<AskRow>("agent_spend_asks", { request_sha256: answer.request_sha256 });
    if (existing) return { ...answer, ask_id: existing.id, ask_status: existing.status };
    // What still waits, without the ones a revoke closed: at most 20 of the passport, and 5 of the agent that asks now.
    const who = askers(c, db), request_json = JSON.stringify(b.request);
    const acting = await who({ passport_sha256: row.sha256, request_json });
    const actingSha = (b.request as SpendRequest).passport_sha256;
    const open: AskRow[] = [];
    for (const a of await db.select<AskRow>("agent_spend_asks", { passport_sha256: row.sha256, status: { in: ["waiting", "first_approved"] } }, { order: ["asked_at"], desc: true, limit: 500 })) if ((await who(a)).standing !== "revoked") open.push(a);
    if (open.filter((a) => (JSON.parse(a.request_json) as SpendRequest).passport_sha256 === actingSha).length >= OPEN_ASKS_PER_AGENT) return { ...answer, ask_status: "too_many_open", reason: `${OPEN_ASKS_PER_AGENT} requests of this agent already wait for the CFO. Wait for an answer; nothing was added.` };
    if (open.length >= OPEN_ASKS_MAX) return { ...answer, ask_status: "too_many_open", reason: `${answer.reason}; ${OPEN_ASKS_MAX} asks of this passport already wait for the CFO` };
    const id = `ask_${Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("hex")}`;
    const memo = (b.request as SpendRequest).memo;
    try {
      await db.apply([db.insert("agent_spend_asks", { id, passport_sha256: row.sha256, request_sha256: answer.request_sha256, request_json, payee: b.charge.payee, amount_cents: b.charge.amount_cents, currency: b.charge.currency, reason: answer.reason, status: "waiting", asked_at: c.now.toISOString(), first_by: null, first_at: null, decided_at: null, decided_by: null })]);
    } catch { return answer; }
    try {
      await dispatchAgentAsk({ sql: c.env.sql, tenantId: t.id, now: c.now, out: c.env.outbound, providers: c.env.alerts, retryDelayMs: c.env.retryDelayMs ?? 500, origin: c.env.origin },
        { ask_id: id, agent: acting.for ? `${acting.name}, for ${acting.for}` : acting.name, payee: b.charge.payee, amount: euros(b.charge.amount_cents), currency: b.charge.currency, why: answer.reason, test_money: c.env.alerts?.testMoney ?? true, ...(memo ? { memo } : {}) });
    } catch { /* a failed alert is recorded by dispatch; the ask keeps waiting for the CFO */ }
    return { ...answer, ask_id: id, ask_status: "waiting" };
  }
  return answer;
}

/**
 * Two people for one ask, by the rule of everything that takes a second person (./deciders.ts noSecond, 24 Dec 2026): the
 * first approver as who asked, the second with the passkey that signs. Neither an account, a passkey, a role nor a name of
 * less than a day counts, in either order. A first approval nobody could add a second one to is refused at once. A test
 * company of the hands-on demo lives a day at most, so there only two accounts or one name are one person.
 */
async function twoPeople(c: AgentPassCtx, ask: AskRow, me: string, passkey: string): Promise<void> {
  const t = c.db!.tenantId, sql = c.env.sql;
  const why = ask.status === "first_approved"
    ? await noSecond(sql, t, { person: me, passkey: { id: passkey }, asker: ask.first_by, then: [], asked: new Date(ask.first_at ?? 0) })
    : (await askedBefore(sql, t, me, c.now)) ? null : "first_new";
  if (why === "own_change") throw new AgentPassRefused(403, "same_person", "the second approval is a different person's (two accounts under one name are one person)");
  if (why === null || TRY_TENANT_ID.test(t)) return;
  throw new AgentPassRefused(409, why, {
    first_new: "you are new here, or your name or a passkey of yours is. You can approve this first when that is a day old; another CFO can do it now",
    too_new: "you are new here, or your passkey or your name is. The second approval is by someone who was here a day before the first one",
    asker_new: "who approved this first was here for less than a day, so nobody can approve it as the second person. Reject it and let the agent ask again",
    asker_renamed: "the name of who approved this first changed, so nobody can approve it as the second person. Reject it and let the agent ask again",
  }[why]);
}

/**
 * An ask approved with the passkey over SHA-256("purser/approve/v1" || the request's SHA-256): exactly that request. The
 * CFO approves first, and a second, different person always signs it too: an owner or another CFO, each with their own
 * passkey (money-path review, 12 Dec, rounds 5 and 6). Always, so that neither four eyes nor two people for an unusual
 * amount is ever weaker for an agent's ask than for an invoice. Two accounts under one person's name are one person, as
 * the engine's four eyes counts them (src/policy/samePeople.ts).
 */
/**
 * The rule an ask is approved under: two people (every company, always), or, for a test company of the hands-on demo
 * only (t_try_...), the CFO alone, after its visitor switched that test company's rule (cloud/src/try/agentsDemo.ts
 * POST /v1/try/agents/rule, kept in try_ask_rules). The product route never passes cfoAlone.
 */
export interface AskRule { cfoAlone?: boolean }

export async function approveAsk(c: AgentPassCtx, id: string, readBody: () => Promise<z.infer<typeof ApproveAskBody>>, stopped: (tenantId: string) => Promise<string | null>, rule: AskRule = {}) {
  const who = c.caller, db = c.db!;
  if (!who || who.kind !== "session" || !who.user) throw new AgentPassRefused(403, "session_only", "an ask is approved by a person signed in with a passkey; an API key cannot");
  if (who.role !== "cfo" && who.role !== "owner") throw new AgentPassRefused(403, "cfo_only", "the CFO approves an agent's ask (an owner may be the second person)");
  // The CFO alone only ever in a test company of the hands-on demo, and only for its CFO: everywhere else, two people.
  const alone = rule.cfoAlone === true;
  if (alone && (!TRY_TENANT_ID.test(who.tenantId) || db.tenantId !== who.tenantId || who.role !== "cfo")) throw new AgentPassRefused(403, "four_eyes", "a second, different person approves every ask; only a hands-on test company's CFO may be set to approve alone");
  if (!/^ask_[0-9a-f]{32}$/.test(id)) throw new AgentPassRefused(404, "not_found", "no such ask");
  const ask = await db.one<AskRow>("agent_spend_asks", { id });
  if (!ask) throw new AgentPassRefused(404, "not_found", "no such ask");
  if (ask.status !== "waiting" && ask.status !== "first_approved") throw new AgentPassRefused(409, "decided", `this ask was ${ask.status} already`);
  if (ask.status === "waiting" && who.role !== "cfo") throw new AgentPassRefused(403, "cfo_only", "the CFO approves an agent's ask first");
  notInCfoWait(who);
  // The first signature counts only while its signer may still approve: else the ask starts again with the CFO.
  if (ask.status === "first_approved") await firstSignerStands(db, who, ask, c.now);
  const stop = await stopped(who.tenantId);
  if (stop) throw new AgentPassRefused(409, "emergency_stop", stop);
  if (!readsAsWritten(ask.payee)) throw new AgentPassRefused(409, "payee_unseen", "the payee is written with characters no one sees, so it may read as another name; reject this ask");
  // Read once who asks and the ask are known: another company's or a missing ask is 404 whatever the body.
  const b = await readBody();
  // Asked again: a body may take its time, and the first signer may have left meanwhile.
  if (ask.status === "first_approved") await firstSignerStands(db, who, ask, c.now);
  const cred = await db.one<CredRow>("credentials", { credential_id: b.credential_id });
  if (!cred || cred.user_id !== who.user) throw new AgentPassRefused(403, "not_your_passkey", "that passkey is not one of yours");
  await cfoMaySign(c, who, cred);
  // Under the CFO-alone rule, the CFO who approved first may complete the ask with a new signature: one person, recorded as one.
  if (!alone || (ask.status === "first_approved" && ask.first_by !== who.user)) await twoPeople(c, ask, who.user, cred.credential_id);
  const v = await verifyAssertion(b.assertion, { x: cred.x, y: cred.y }, { challenge: approvalChallengeOf(ask.request_sha256), origin: c.env.origin, rpId: c.env.rpId, lastCounter: cred.counter });
  if (!v.ok) throw new AgentPassRefused(403, "cfo_signature", `the passkey did not sign this request (${v.why})`);
  // The whole chain once more, last before anything is stored: a revoke that landed since wins (and a spend under it is refused whatever an ask says).
  const by = await askers(c, db)(ask);
  if (by.standing === "revoked") throw new AgentPassRefused(409, "revoked", REVOKED_WORDS);
  if (by.standing === "expired") throw new AgentPassRefused(409, "expired", "This passport has ended. The request is closed and was not approved.");
  const needsTwo = !alone;
  const at = c.now.toISOString();
  const next = ask.status === "waiting" && needsTwo
    ? db.update("agent_spend_asks", { id, status: "waiting" }, { status: "first_approved", first_by: who.user, first_at: at })
    // The signer it was checked against, by name: an ask that went back to the CFO meanwhile may be signed first by someone
    // else, this same person included, and is another ask than the one read above.
    : db.update("agent_spend_asks", { id, status: ask.status, first_by: ask.first_by, first_at: ask.first_at }, { status: "approved", decided_at: at, decided_by: who.user });
  try {
    // The counter goes with what it signs (./tenant.ts applySigned): both are written, or neither.
    const taken = await db.applySigned(cred.credential_id, v.counter, [
      next,
      db.callerGuard(who, at),
      ...(ask.status === "first_approved" ? [db.firstSignerGuard(ask.first_by!, at)] : []),
    ]);
    if (!taken) throw new AgentPassRefused(403, "cfo_signature", "the passkey did not sign this request (counter)");
  } catch (e) {
    // Their access or role changed between the check above and this write: said as such, and the ask starts over.
    if (e instanceof WriteConflict && ask.status === "first_approved") await firstSignerStands(db, who, ask, c.now);
    throw e;
  }
  const after = await db.one<AskRow>("agent_spend_asks", { id });
  const want = ask.status === "waiting" && needsTwo ? "first_approved" : "approved";
  if (after?.status !== want || (want === "approved" ? after.decided_by : after.first_by) !== who.user) throw new AgentPassRefused(409, "decided", "this ask was decided by someone else meanwhile");
  return { ask_id: id, status: want, request_sha256: ask.request_sha256, ...(want === "first_approved" ? { needs: "a second person (an owner or another CFO) approves it too: the company's four-eyes limit" } : {}), ...(alone ? { rule: "cfo_alone", approved_by: [who.user] } : {}) };
}

/**
 * Two people sign an ask, both of them people of the company who may (24 Dec 2026): when the first signer lost their
 * access, the CFO role or the passkey since, their signature counts no more, and the ask waits for a CFO's first one
 * again. Only that signature is taken back (reopened names its signer): a newer one, by someone else, stands.
 */
async function firstSignerStands(db: TenantDb, who: Caller, ask: AskRow, now: Date): Promise<void> {
  if (await stillApproves(db, ask.first_by, ask.first_at, ["cfo"])) return;
  await db.apply([db.callerGuard(who, now.toISOString()), reopened(db, ask)]);
  throw new AgentPassRefused(409, "first_lapsed", "the person who approved first may no longer approve (they left, changed role or lost their passkey): the CFO approves this ask first again");
}
/** The company's asks, newest first, each with who really asks and its standing now. */
async function listAsks(c: AgentPassCtx) {
  const db = c.db!, askerOf = askers(c, db);
  const rows = await db.select<AskRow>("agent_spend_asks", {}, { order: ["asked_at"], desc: true, limit: 200 });
  return { asks: await Promise.all(rows.map(async ({ request_json, ...a }) => { const by = await askerOf({ passport_sha256: a.passport_sha256, request_json }); return { ...a, status: shownStatus(a, by), agent: { id: by.id, name: by.name, for: by.for }, request: JSON.parse(request_json) as unknown }; })) };
}

async function rejectAsk(c: AgentPassCtx, id: string) {
  const who = c.caller, db = c.db!;
  if (!who || who.kind !== "session" || !who.user || (who.role !== "cfo" && who.role !== "owner")) throw new AgentPassRefused(403, "owner_or_cfo", "an owner or the CFO, signed in, rejects an ask");
  if (!/^ask_[0-9a-f]{32}$/.test(id)) throw new AgentPassRefused(404, "not_found", "no such ask");
  const ask = await db.one<AskRow>("agent_spend_asks", { id });
  if (ask && isOpen(ask.status) && (await askers(c, db)(ask)).standing === "revoked") throw new AgentPassRefused(409, "revoked", REVOKED_WORDS);
  let n = await db.change(db.update("agent_spend_asks", { id, status: "waiting" }, { status: "rejected", decided_at: c.now.toISOString(), decided_by: who.user }));
  if (n !== 1) n = await db.change(db.update("agent_spend_asks", { id, status: "first_approved" }, { status: "rejected", decided_at: c.now.toISOString(), decided_by: who.user }));
  if (n !== 1) throw new AgentPassRefused(409, "decided", "no waiting ask with that id");
  return { ask_id: id, status: "rejected" };
}

/**
 * The paying company's receipt for one reserved spend (agent-to-agent receipts): who paid (the passport and its agent),
 * whom, how much, the request's SHA-256 as the terms, the spend's id, and who allowed it (the passport, or the CFO's
 * passkey over an ask), signed by the company (Ed25519 + ML-DSA-65, context purser.agent-receipt/v1). Found by the
 * passport's and the request's SHA-256, which only the agent and the receiver know. Check it with verifyReceipt against
 * GET /v1/agents/trust. It says the spend was reserved within Purser's controls, not that a merchant was paid.
 */
async function receipt(c: AgentPassCtx, slug: string, passSha: string, reqSha: string) {
  if (!/^[0-9a-f]{64}$/.test(passSha) || !/^[0-9a-f]{64}$/.test(reqSha)) throw new AgentPassRefused(404, "not_found", "no such spend");
  let fits: boolean;
  try { fits = await withinRate(c.env.sql, `agentreceipt:${callerOf(c)}`, c.now, { windowSec: 60, max: RECEIPTS_PER_MINUTE }); } catch { fits = false; }
  if (!fits) throw new AgentPassRefused(429, "rate_limited", `at most ${RECEIPTS_PER_MINUTE} receipts a minute; try again in a minute`);
  const t = await companyBySlug(c.env.sql, slug);
  const db = new TenantDb(c.env.sql, t.id), signer = agentSigner(t.id);
  if (!signer) throw new AgentPassRefused(503, "keys_unavailable", "this deployment has no company keys yet");
  const spend = await db.one<{ nonce: string; amount_cents: number; at: string; payee: string | null; currency: string | null; approved_by: "passport" | "cfo_passkey" | null }>("agent_spend_nonces", { passport_sha256: passSha, request_sha256: reqSha });
  if (!spend || !spend.payee || !spend.currency || !spend.approved_by) throw new AgentPassRefused(404, "not_found", "no such spend");
  const row = await db.one<PassportRow>("agent_passports", { sha256: passSha });
  // A sub-agent's spend (20 Dec 2026) is reserved under its sub-passport: the receipt names that payer and carries the
  // chain from the CFO's passport down to it, inside what the company signs.
  let payer: string, chain: ChainView | undefined;
  if (row) payer = (JSON.parse(row.body_json) as PassportBodyT).agent.id;
  else {
    const ch = await chainOf(db, passSha);
    if (!ch) throw new AgentPassRefused(404, "not_found", "no such spend");
    chain = viewOf(ch);
    payer = chain[chain.length - 1]!.agent_id;
  }
  const { issueReceipt } = await lib();
  return issueReceipt({ schema: "purser.agent-receipt/v1", payer_passport_sha256: passSha, payer_agent: payer, payee: spend.payee, amount_cents: spend.amount_cents, currency: spend.currency,
    terms_sha256: reqSha, payout_id: `spend:${spend.nonce}`, approved_by: spend.approved_by, at: spend.at, ...(chain ? { chain } : {}) }, signer);
}

/** A reserved spend on Purser's counter, as agent_spend_nonces keeps it (tenant-scoped). */
interface SpendRow { passport_sha256: string; nonce: string; amount_cents: number; at: string; request_sha256: string | null; payee: string | null; currency: string | null; approved_by: "passport" | "cfo_passkey" | null }

/**
 * One passport's agent-to-agent activity, for the console (13 Dec 2026, Max: "bring A2A into it"): its reserved spends
 * (each a signed request another agent checked and Purser reserved once), its asks to the CFO and how each was decided,
 * today's and this month's counter, and where its KYA card, its receipts and the A2A endpoint are. Read only, from this
 * company's own rows through the tenant-scoped data layer (invariant 4): another company's passport id is 404. A spend
 * check Purser refused is answered to the receiver and not kept, so it is not listed; the asks the CFO rejected are.
 */
export async function passportActivity(c: AgentPassCtx, id: string) {
  const db = c.db, who = c.caller;
  if (!db || !who) throw new AgentPassRefused(401, "unauthorized", "sign in first");
  if (!/^ap_[A-Za-z0-9]{8,40}$/.test(id)) throw new AgentPassRefused(404, "not_found", "no such passport");
  const row = await db.one<PassportRow>("agent_passports", { passport_id: id });
  if (!row) throw new AgentPassRefused(404, "not_found", "no such passport");
  const body = JSON.parse(row.body_json) as PassportBodyT;
  const sha = row.sha256;
  const [spends, asks, issuer, company] = await Promise.all([
    db.select<SpendRow>("agent_spend_nonces", { passport_sha256: sha }, { order: ["at"], desc: true, limit: 200 }),
    db.select<AskRow>("agent_spend_asks", { passport_sha256: sha }, { order: ["asked_at"], desc: true, limit: 200 }),
    db.one<{ display_name: string }>("users", { id: row.issued_by }),
    c.env.sql.first<{ slug: string }>("SELECT slug FROM tenants WHERE id = ?", [who.tenantId]),
  ]);
  const day = c.now.toISOString().slice(0, 10), month = c.now.toISOString().slice(0, 7);
  const [today, thisMonth] = await Promise.all([
    db.one<{ cents: number; limit_cents: number }>("agent_spend_days", { passport_sha256: sha, day }),
    db.one<{ cents: number; limit_cents: number }>("agent_spend_months", { passport_sha256: sha, month }),
  ]);
  const slug = company?.slug ?? "", askerOf = askers(c, db);
  const askRows = await Promise.all(asks.map(async (a) => { const by = await askerOf(a); return { a, by, status: shownStatus(a, by) }; }));
  const q = (o: Record<string, string>) => new URLSearchParams(o).toString();
  const status = row.revoked_at ? "revoked" : Date.parse(body.mandate.valid_until) <= c.now.getTime() ? "expired" : "active";
  return {
    passport_id: row.passport_id, sha256: sha, status, issued_at: row.issued_at, issued_by: issuer?.display_name ?? null, revoked_at: row.revoked_at,
    agent: { id: body.agent.id, name: body.agent.name, key_id: body.agent.key.key_id, scheme: body.agent.key.scheme },
    company_key: { key_id: body.company.key.key_id, scheme: body.company.key.scheme },
    mandate: body.mandate,
    counter: { day, today_cents: today?.cents ?? 0, month, month_cents: thisMonth?.cents ?? 0 },
    spends: spends.map((r) => ({ nonce: r.nonce, at: r.at, payee: r.payee, amount_cents: r.amount_cents, currency: r.currency, request_sha256: r.request_sha256, approved_by: r.approved_by,
      receipt: r.request_sha256 && r.payee && r.currency && r.approved_by && slug ? `/v1/agents/receipts?${q({ company: slug, passport_sha256: sha, request_sha256: r.request_sha256 })}` : null })),
    asks: askRows.map(({ a, by, status: standing }) => ({ id: a.id, asked_at: a.asked_at, agent: { id: by.id, name: by.name, for: by.for }, payee: a.payee, amount_cents: a.amount_cents, currency: a.currency, reason: a.reason, status: standing, request_sha256: a.request_sha256, decided_at: a.decided_at })),
    links: { kya: slug ? `/v1/kya/${slug}/${sha}` : null, trust: slug ? `/v1/agents/trust?${q({ company: slug })}` : null, a2a: "/v1/agents/a2a" },
    refused_checks_kept: false,
  };
}

/** A passport as Google AP2's open mandate, in Purser's view (src/agentpass/ap2View.ts ap2OpenMandateView): not AP2's wire format. */
async function ap2Mandate(c: AgentPassCtx, slug: string, passSha: string) {
  if (!/^[0-9a-f]{64}$/.test(passSha)) throw new AgentPassRefused(404, "not_found", "no such passport");
  const t = await companyBySlug(c.env.sql, slug);
  const row = await new TenantDb(c.env.sql, t.id).one<PassportRow>("agent_passports", { sha256: passSha });
  if (!row) throw new AgentPassRefused(404, "not_found", "no such passport");
  const until = Date.parse((JSON.parse(row.body_json) as PassportBodyT).mandate.valid_until);
  return { ...ap2OpenMandateView(passportOf(row)), passport_sha256: passSha, status: row.revoked_at ? "revoked" : until <= c.now.getTime() ? "expired" : "active" };
}

/**
 * A2A task messaging (JSON-RPC 2.0, message/send): another agent asks one of its skills (A2A_SKILLS) in a data part, and gets the
 * answer as a data part of Purser's message. The same functions as the routes, nothing more: a spend check reserves on
 * the same counter and needs the agent's own signature; nothing here approves a payment.
 */
export async function a2a(c: AgentPassCtx, b: z.infer<typeof A2aBody>, stopped: (tenantId: string) => Promise<string | null>) {
  const rpc = (result: unknown) => ({ jsonrpc: "2.0", id: b.id, result });
  const fail = (code: number, message: string) => ({ jsonrpc: "2.0", id: b.id, error: { code, message } });
  // A2A 0.3's own errors (21 Dec 2026, cloud/src/a2aCounterparty.ts): this endpoint keeps no task (every skill answers one
  // message with one message), so tasks/get and tasks/cancel find none; streaming and push are not offered.
  if (b.method === "tasks/get" || b.method === "tasks/cancel") return fail(-32001, "no such task: this public endpoint keeps none (each skill answers one message with one message); a supplier's agent's invoice tasks are at POST /v1/a2a, with its key");
  if (b.method === "message/stream" || b.method === "tasks/resubscribe") return fail(-32004, "streaming is not offered (capabilities.streaming: false): use message/send");
  if (b.method.startsWith("tasks/pushNotificationConfig/")) return fail(-32003, "push notifications are not offered (capabilities.pushNotifications: false)");
  if (b.method === "agent/getAuthenticatedExtendedCard") return rpcError(b.id, A2A_ERRORS.methodNotFound, "supplier_key_needed", "The extended card is answered at POST /v1/a2a, with a supplier's agent key a company made.", { url: `${c.env.origin}/v1/a2a` });
  if (b.method !== "message/send") return fail(-32601, "only message/send: Purser answers one message with one message");
  // A message that names a task goes on with it, and this endpoint has none (24 Dec 2026): never answered as a new one.
  if (b.params?.message?.taskId !== undefined) return rpcError(b.id, A2A_ERRORS.taskNotFound, "task_not_found", NO_TASK_WORDS);
  const parts = b.params?.message?.parts ?? [], part = parts.find((p) => p.kind === "data");
  // Words alone are asked for data; what they say is neither followed nor given to a model.
  if (parts.length && onlyWords(parts)) return rpc(sendData("payment_simulate", A2A_SKILLS));
  const named = namedSkill(part?.data);
  if (named && (COUNTERPARTY_SKILLS as readonly string[]).includes(named)) return rpcError(b.id, A2A_ERRORS.invalidParams, "supplier_key_needed", `${named} is a supplier's agent's skill: send it to POST /v1/a2a with the supplier's agent key the company made. Nothing was filed.`, { skill: named, url: `${c.env.origin}/v1/a2a` });
  const read = readSkill(part?.data, A2A_SKILLS);
  if ("refused" in read) return rpcError(b.id, read.refused.rpc, read.refused.word, read.refused.message, read.refused.data);
  let data: unknown;
  try {
    const q = read.ask;
    if (q.skill === "payment_simulate") data = simulatePayment({ amount_eur: q.amount_eur, payee: q.payee, first_payment: q.first_payment, alone_limit_eur: q.alone_limit_eur, emergency_stop: q.emergency_stop });
    else if (q.skill === "agent_trust") data = await trust(c.env.sql, q.company, c.env.origin, c.env.rpId);
    else if (q.skill === "agent_receipt") data = await receipt(c, q.company, q.passport_sha256, q.request_sha256);
    else if (q.skill === "agent_ap2_mandate") data = await ap2Mandate(c, q.company, q.passport_sha256);
    else if (q.skill === "agent_kya") data = await kya(c, q.company, q.passport_sha256);
    else if (q.skill === "agent_permission_check") data = await permissionCheck(c, { company: q.company, passport_sha256: q.passport_sha256, request: q.request, signature: q.signature, action: q.action, ...(q.chain ? { chain: q.chain } : {}) }, stopped);
    else if (q.skill === "agent_verify") data = await verifyDocument(c, { document: q.document, ...(q.company ? { company: q.company } : {}), ...(q.chain ? { chain: q.chain } : {}) });
    else if (q.skill === "agent_status_list") data = await companyStatusList(c, q.company);
    else data = await spendCheck(c, { company: q.company, passport_sha256: q.passport_sha256, request: q.request, signature: q.signature, charge: q.charge, ...(q.chain ? { chain: q.chain } : {}) }, stopped);
  } catch (e) {
    if (e instanceof AgentPassRefused) data = { ok: false, code: e.code, reason: e.message };
    else throw e;
  }
  return rpc({ kind: "message", role: "agent", messageId: `msg_${Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("hex")}`, parts: [{ kind: "data", data }] });
}

// --- Delegation, action scopes, the VC view, the status list and the verifier (20 Dec 2026) -------------------------
// src/agentpass/delegation.ts and vc.ts, docs/security/agent-passport.md. Every company row through the tenant-scoped
// data layer (invariant 4), every body parsed with zod first (invariant 6); nothing here approves a payment.

interface DelegationRow { sha256: string; root_sha256: string; parent_sha256: string; depth: number; agent_id: string; body_json: string; sig_json: string; registered_at: string; revoked_at: string | null; revoked_by: string | null }
/** At most this many sub-passports registered under one passport. */
export const DELEGATIONS_PER_PASSPORT = 50;
/** At most this many registrations, permission checks or verifications a minute from one caller (each runs post-quantum checks). */
export const AGENT_CHECKS_PER_MINUTE = 30;

/** The company's registrations of a chain's links under one root passport (none when the chain does not read). */
async function delegationsOf(db: TenantDb, rootSha: string, chain: unknown): Promise<DelegationRow[]> {
  const shas = chainShas(chain);
  return shas ? db.select<DelegationRow>("agent_delegations", { root_sha256: rootSha, sha256: { in: shas } }, { limit: 10 }) : [];
}
/** Each link's status from its registration: unregistered is unknown (refused), revoked is revoked. */
const statusIn = (regs: DelegationRow[]) => (sha: string): DelegationStatus => { const r = regs.find((x) => x.sha256 === sha); return !r ? "unknown" : r.revoked_at ? "revoked" : "live"; };

/** A registered sub-passport's chain from the company's own rows: the CFO's passport and every link down to it, in order. */
interface RowChain { root: PassportRow; links: DelegationRow[] }
/**
 * The chain of a registered sub-passport, read up from it through the tenant-scoped data layer (invariant 4): every link
 * under one root passport, depths 1 to n in order, each cut from the one above it. Null when the hash is not a registered
 * sub-passport of this company, or its rows do not form one chain (fail closed: nothing is shown for a broken chain).
 */
async function chainOf(db: TenantDb, sha: string): Promise<RowChain | null> {
  if (!/^[0-9a-f]{64}$/.test(sha)) return null;
  const links: DelegationRow[] = [];
  let cur = await db.one<DelegationRow>("agent_delegations", { sha256: sha });
  const rootSha = cur?.root_sha256;
  for (let n = 0; cur && n < MAX_DELEGATION_DEPTH; n++) {
    if (cur.root_sha256 !== rootSha) return null;
    links.unshift(cur);
    if (cur.depth <= 1) break;
    cur = await db.one<DelegationRow>("agent_delegations", { sha256: cur.parent_sha256 });
  }
  if (!rootSha || !links.length || links.some((l, i) => l.depth !== i + 1 || l.parent_sha256 !== (i === 0 ? rootSha : links[i - 1]!.sha256))) return null;
  const root = await db.one<PassportRow>("agent_passports", { sha256: rootSha });
  return root ? { root, links } : null;
}
/** The chain as a receipt and a KYA card show it (src/agentpass/delegation.ts chainView, which checks every link's hash). */
function viewOf(ch: RowChain): ChainView {
  try { return chainView({ sha256: ch.root.sha256, agent_id: (JSON.parse(ch.root.body_json) as PassportBodyT).agent.id }, ch.links.map((l) => ({ sha256: l.sha256, body: SubPassportBody.parse(JSON.parse(l.body_json)) }))); }
  catch { throw new AgentPassRefused(409, "chain_unreadable", "this sub-passport's chain cannot be read from the company's records"); }
}
/** A chain's status: revoked when its passport or any link is, expired when any window has ended, else active. */
function chainStatus(ch: RowChain, now: Date): "active" | "revoked" | "expired" {
  if (ch.root.revoked_at || ch.links.some((l) => l.revoked_at)) return "revoked";
  const untils = [(JSON.parse(ch.root.body_json) as PassportBodyT).mandate.valid_until, ...ch.links.map((l) => (JSON.parse(l.body_json) as { mandate: { valid_until: string } }).mandate.valid_until)];
  return untils.some((u) => !(Date.parse(u) > now.getTime())) ? "expired" : "active";
}

/**
 * Know Your Agent for a sub-agent: the company's signed card for one registered sub-passport, with the chain from the
 * CFO's passport down to it. Its record: the spends reserved under it (within its limits, or the CFO's passkey over the
 * exact request) and the asks the CFO rejected for it (kept under the root passport, found by the request's passport).
 */
async function subKya(c: AgentPassCtx, db: TenantDb, sha: string, signer: NonNullable<ReturnType<typeof agentSigner>>) {
  const ch = await chainOf(db, sha);
  if (!ch) throw new AgentPassRefused(404, "not_found", "no such passport");
  viewOf(ch);
  const { PassportBody } = await lib();
  const rootBody = PassportBody.parse(JSON.parse(ch.root.body_json));
  const leaf = ch.links[ch.links.length - 1]!;
  const reserved = await db.count("agent_spend_nonces", { passport_sha256: sha });
  const cfo = Math.min(reserved, await db.count("agent_spend_nonces", { passport_sha256: sha, approved_by: "cfo_passkey" }));
  const rejected = (await db.select<AskRow>("agent_spend_asks", { passport_sha256: ch.root.sha256, status: "rejected" }, { limit: 500 }))
    .filter((a) => { try { return (JSON.parse(a.request_json) as { passport_sha256?: unknown }).passport_sha256 === sha; } catch { return false; } }).length;
  const record: TrackRecord = { since: leaf.registered_at, payments: reserved, within_passport: reserved - cfo, cfo_approved: cfo, refused: rejected, disputes: 0 };
  return subKyaCard({ sha256: ch.root.sha256, body: rootBody }, ch.links.map((l) => ({ sha256: l.sha256, body: SubPassportBody.parse(JSON.parse(l.body_json)) })), chainStatus(ch, c.now), record, c.now.toISOString(), signer);
}

async function limited(c: AgentPassCtx, key: string): Promise<void> {
  let fits: boolean;
  try { fits = await withinRate(c.env.sql, `${key}:${callerOf(c)}`, c.now, { windowSec: 60, max: AGENT_CHECKS_PER_MINUTE }); } catch { fits = false; }
  if (!fits) throw new AgentPassRefused(429, "rate_limited", `at most ${AGENT_CHECKS_PER_MINUTE} a minute; try again in a minute`);
}
const trustOf = async (c: AgentPassCtx, tenantId: string): Promise<Trust> => ({ companyKeys: companyVerifyKeys(tenantId, "agentPassport"), cfoKeys: await cfoTrust(c.env.sql, tenantId, c.env.origin, c.env.rpId) });
const rootRow = async (db: TenantDb, sha: string): Promise<PassportRow> => {
  const row = await db.one<PassportRow>("agent_passports", { sha256: sha });
  if (!row) throw new AgentPassRefused(404, "not_found", "no such passport");
  return row;
};

/**
 * A sub-agent's chain registered under one of the company's passports (public: the parent agents' signatures and the
 * CFO's passport are the proof). The passport must verify and be live; every link must verify against its parent and be
 * no wider; links already registered must be live. New links are kept, each with its status index. Grants nothing above
 * the passport: a spend under the chain is still counted against every link, and over a limit the CFO decides.
 */
export async function registerDelegations(c: AgentPassCtx, b: z.infer<typeof DelegationsBody>) {
  const t = await companyBySlug(c.env.sql, b.company);
  const db = new TenantDb(c.env.sql, t.id);
  const row = await rootRow(db, b.passport_sha256);
  await limited(c, `agentdeleg:${t.id}`);
  const names = z.array(SubPassport).safeParse(b.chain);
  if (names.success) requirePlain(...names.data.map((l) => l.body.agent.name));
  const { verifyPassport } = await lib();
  const v = verifyPassport(passportOf(row), { now: c.now, trust: await trustOf(c, t.id), cfoVerify: issuedHere, revoked: () => row.revoked_at !== null });
  if (!v.ok) throw new AgentPassRefused(409, v.code, `the passport: ${v.reason}`);
  const regs = await delegationsOf(db, row.sha256, b.chain);
  const ch = verifyChain({ sha256: v.sha256, body: v.body }, b.chain, { now: c.now, delegationStatus: (sha) => (regs.find((r) => r.sha256 === sha)?.revoked_at ? "revoked" : "live") });
  if (!ch.ok) throw new AgentPassRefused(ch.code === "revoked" ? 409 : 400, ch.code, ch.reason);
  const fresh = ch.links.filter((l) => !regs.some((r) => r.sha256 === l.sha256));
  const parsed = z.array(SubPassport).parse(b.chain);
  const at = c.now.toISOString();
  const signer = agentSigner(t.id);
  if (!signer) throw new AgentPassRefused(503, "keys_unavailable", "this deployment has no company keys yet");
  // The cap, checked before any index is drawn (review, 20 Dec: a passport at its cap must not take indexes with every
  // refused registration); it is checked again inside the inserting transaction below, for concurrent registrations.
  if (fresh.length && (await db.count("agent_delegations", { root_sha256: row.sha256 })) + fresh.length > DELEGATIONS_PER_PASSPORT) throw new AgentPassRefused(409, "too_many", `at most ${DELEGATIONS_PER_PASSPORT} sub-passports under one passport`);
  // Every new link's status index next (money-path re-review, 20 Dec): no sub-passport is registered without a place in
  // the status list. A full list (or a failed draw) refuses the registration before anything is inserted.
  const drawn: string[] = [];
  try {
    for (const l of fresh) {
      if ((await db.agentStatusIndex(l.sha256, "delegation", at)) === null) throw new AgentPassRefused(503, "status_list_full", "the company's status list has no free index: no sub-passport can be registered");
      drawn.push(l.sha256);
    }
  } catch (e) { await db.dropOrphanAgentStatusIndexes(drawn).catch(() => undefined); throw e; }
  // The cap is checked inside the same transaction as the inserts (cloud/src/tenant.ts insertAgentDelegations): two
  // concurrent registrations cannot both pass it.
  const put = await db.insertAgentDelegations(fresh.map((l) => ({ sha256: l.sha256, root_sha256: row.sha256, parent_sha256: l.body.parent_sha256, depth: l.depth, agent_id: l.body.agent.id, body_json: JSON.stringify(l.body), sig_json: JSON.stringify(parsed[l.depth - 1]!.parent_signature), registered_at: at })), DELEGATIONS_PER_PASSPORT);
  // Not inserted (refused at the cap, or rolled back after a lost race): the indexes drawn for links with no row go again.
  if (put !== "inserted") await db.dropOrphanAgentStatusIndexes(drawn);
  if (put === "too_many") throw new AgentPassRefused(409, "too_many", `at most ${DELEGATIONS_PER_PASSPORT} sub-passports under one passport`);
  // Read back what is registered now, under this passport: an entry is signed only for a link with a live row (after a
  // lost race the batch was rolled back, and a link another request did not insert has none).
  const live = await delegationsOf(db, row.sha256, b.chain);
  const out = [];
  for (const l of ch.links) {
    const r = live.find((x) => x.sha256 === l.sha256);
    if (!r || r.revoked_at) { out.push({ sha256: l.sha256, depth: l.depth, agent_id: l.body.agent.id, status: r ? "revoked" : "not_registered" }); continue; }
    const index = await db.agentStatusIndex(l.sha256, "delegation", at);
    // The company's signed statement of where this link's status sits (src/agentpass/vc.ts revokedInList checks it).
    out.push({ sha256: l.sha256, depth: l.depth, agent_id: l.body.agent.id, status: "live", status_index: index, ...(index === null ? {} : { status_entry: signStatusEntry(signer, { sha256: l.sha256, kind: "delegation", list: listOf(c, b.company), index }) }) });
  }
  return { root_sha256: row.sha256, chain: out, registered: put === "conflict" ? [] : fresh.map((l) => l.sha256) };
}

/** Whether a delegation (or a passport above it) is revoked: walked up from the link to the root. */
function revokedChain(sha: string, byHash: Map<string, DelegationRow>, rootRevoked: (root: string) => boolean): boolean {
  for (let r = byHash.get(sha), n = 0; r && n <= 4; r = byHash.get(r.parent_sha256), n++) {
    if (r.revoked_at) return true;
    if (r.depth === 1) return rootRevoked(r.root_sha256);
  }
  return true; // a broken walk is revoked: fail closed
}

async function listDelegations(c: AgentPassCtx) {
  const db = c.db!;
  const rows = await db.select<DelegationRow>("agent_delegations", {}, { order: ["registered_at"], desc: true, limit: 500 });
  const roots = await db.select<PassportRow>("agent_passports", { sha256: { in: [...new Set(rows.map((r) => r.root_sha256))] } }, { limit: 500 });
  const byHash = new Map(rows.map((r) => [r.sha256, r]));
  const rootRevoked = (sha: string) => roots.find((p) => p.sha256 === sha)?.revoked_at != null;
  // 20 Dec 2026 (the console's chains): expired once its window, or its passport's, has ended; revoked wins over expired.
  const ended = (until: unknown) => !(Date.parse(String(until)) > c.now.getTime());
  const rootEnded = (sha: string) => { const p = roots.find((x) => x.sha256 === sha); return !p || ended((JSON.parse(p.body_json) as PassportBodyT).mandate.valid_until); };
  return { delegations: rows.map((r) => { const body = JSON.parse(r.body_json) as { agent: { name: string }; mandate: { valid_until: string }; scopes?: string[] }; return { sha256: r.sha256, root_sha256: r.root_sha256, parent_sha256: r.parent_sha256, depth: r.depth, agent_id: r.agent_id, agent_name: body.agent.name, mandate: body.mandate, scopes: body.scopes ?? [], registered_at: r.registered_at, revoked_at: r.revoked_at, status: revokedChain(r.sha256, byHash, rootRevoked) ? "revoked" : ended(body.mandate.valid_until) || rootEnded(r.root_sha256) ? "expired" : "live" }; }) };
}

/** An owner or the CFO revokes a sub-passport for good: it, and every link below it, is refused from then on. */
async function revokeDelegation(c: AgentPassCtx, sha: string) {
  const who = c.caller, db = c.db!;
  if (!who || who.kind !== "session" || !who.user || (who.role !== "cfo" && who.role !== "owner")) throw new AgentPassRefused(403, "owner_or_cfo", "an owner or the CFO, signed in, revokes a sub-passport");
  if (!/^[0-9a-f]{64}$/.test(sha)) throw new AgentPassRefused(404, "not_found", "no such sub-passport");
  const row = await db.one<DelegationRow>("agent_delegations", { sha256: sha });
  if (!row) throw new AgentPassRefused(404, "not_found", "no such sub-passport");
  if (!row.revoked_at) await db.change(db.update("agent_delegations", { sha256: sha, revoked_at: null }, { revoked_at: c.now.toISOString(), revoked_by: who.user }));
  return { sha256: sha, revoked_at: (await db.one<DelegationRow>("agent_delegations", { sha256: sha }))!.revoked_at };
}

/** Public: whether an agent (the passport's own, or a sub-agent with its chain) holds a non-money action scope. Never a payment approval. */
export async function permissionCheck(c: AgentPassCtx, b: z.infer<typeof PermissionCheckBody>, stopped: (tenantId: string) => Promise<string | null>) {
  const t = await companyBySlug(c.env.sql, b.company);
  const db = new TenantDb(c.env.sql, t.id);
  const row = await rootRow(db, b.passport_sha256);
  await limited(c, `agentperm:${t.id}:${b.passport_sha256}`);
  // The emergency stop holds every agent: its actions as well as its spends.
  const stop = await stopped(t.id);
  if (stop) return { ok: false, code: "emergency_stop", reason: stop };
  const regs = b.chain ? await delegationsOf(db, row.sha256, b.chain) : [];
  return checkAction(passportOf(row), b.chain, b.request, b.signature, { now: c.now, trust: await trustOf(c, t.id), cfoVerify: issuedHere, revoked: () => row.revoked_at !== null, delegationStatus: statusIn(regs), expect: b.action });
}

/** The issuer of the company's credentials: its DID (did:web:<host>:companies:<slug>), served at GET /companies/{company}/did.json. */
const issuerOf = (c: AgentPassCtx, slug: string) => companyDid(c.env.origin, slug);
const listOf = (c: AgentPassCtx, slug: string) => `${c.env.origin}/v1/agents/status-list?company=${encodeURIComponent(slug)}`;

/** Public: one passport as a W3C VC 2.0 credential, with its entry in the company's status list (given once, here). */
export async function passportCredential(c: AgentPassCtx, slug: string, sha: string) {
  if (!/^[0-9a-f]{64}$/.test(sha)) throw new AgentPassRefused(404, "not_found", "no such passport");
  const t = await companyBySlug(c.env.sql, slug);
  const db = new TenantDb(c.env.sql, t.id);
  const signer = agentSigner(t.id);
  if (!signer) throw new AgentPassRefused(503, "keys_unavailable", "this deployment has no company keys yet");
  const row = await db.one<PassportRow>("agent_passports", { sha256: sha });
  if (!row) {
    // A registered sub-passport as its own VC (20 Dec 2026): the parent agent's signature is the proof, the links above
    // it ride as evidence, and its status entry is the company's signed statement for exactly it (kind delegation).
    const ch = await chainOf(db, sha);
    if (!ch) throw new AgentPassRefused(404, "not_found", "no such passport");
    viewOf(ch);
    const linkOf = (r: DelegationRow) => SubPassport.parse({ body: JSON.parse(r.body_json), parent_signature: JSON.parse(r.sig_json) });
    const index = await db.agentStatusIndex(sha, "delegation", c.now.toISOString());
    if (index === null) throw new AgentPassRefused(503, "status_list_full", "the company's status list is full: no credential can be given");
    // The company issues it (its DID), as it registered it: the parent agent's signature stays Purser's proof of what is
    // granted, and the company's standard proof (eddsa-jcs-2022) is what an off-the-shelf verifier checks.
    // The issuer's name is the company's as its CFO's passport names it (signed), never today's tenant name: a renamed
    // company's sub-passport credentials keep verifying against the passport above them (vc.ts verifySubPassportVc).
    const rootName = (JSON.parse(ch.root.body_json) as PassportBodyT).company.name;
    const vc = subPassportVc(linkOf(ch.links[ch.links.length - 1]!), { above: ch.links.slice(0, -1).map(linkOf), issuer: { id: issuerOf(c, slug), name: rootName }, status: signStatusEntry(signer, { sha256: sha, kind: "delegation", list: listOf(c, slug), index }) });
    return withStandardProof(vc, signer, c.now);
  }
  const index = await db.agentStatusIndex(sha, "passport", c.now.toISOString());
  // No credential without a status entry the company signed: a verifier refuses one (src/agentpass/vc.ts).
  if (index === null) throw new AgentPassRefused(503, "status_list_full", "the company's status list is full: no credential can be given");
  return withStandardProof(passportVc(passportOf(row), { issuer: issuerOf(c, slug), status: signStatusEntry(signer, { sha256: sha, kind: "passport", list: listOf(c, slug), index }) }), signer, c.now);
}

/**
 * Public: the company's Bitstring Status List, signed, valid ten minutes: bit i set when the passport or sub-passport with
 * status index i is revoked (itself, or a passport above it). Built from the revoked rows only; a list that would not fit
 * one read is refused (503) rather than shown with a bit missing.
 */
export async function companyStatusList(c: AgentPassCtx, slug: string) {
  // Public and built from several reads and a fresh signature: limited per caller, as receipts are.
  let fits: boolean;
  try { fits = await withinRate(c.env.sql, `agentstatus:${callerOf(c)}`, c.now, { windowSec: 60, max: RECEIPTS_PER_MINUTE }); } catch { fits = false; }
  if (!fits) throw new AgentPassRefused(429, "rate_limited", `at most ${RECEIPTS_PER_MINUTE} status lists a minute; try again in a minute`);
  const t = await companyBySlug(c.env.sql, slug);
  const db = new TenantDb(c.env.sql, t.id), signer = agentSigner(t.id);
  if (!signer) throw new AgentPassRefused(503, "keys_unavailable", "this deployment has no company keys yet");
  const MAX = 1000, full = (n: number) => { if (n >= MAX) throw new AgentPassRefused(503, "list_too_large", "the status list is too large to build in one read"); };
  const revokedPassports = await db.select<PassportRow>("agent_passports", { revoked_at: { op: "<>", v: "" } }, { limit: MAX });
  full(revokedPassports.length);
  const revokedLinks = await db.select<DelegationRow>("agent_delegations", { revoked_at: { op: "<>", v: "" } }, { limit: MAX });
  full(revokedLinks.length);
  const roots = [...new Set([...revokedPassports.map((p) => p.sha256), ...revokedLinks.map((d) => d.root_sha256)])];
  const under: DelegationRow[] = [];
  for (let i = 0; i < roots.length; i += 50) under.push(...await db.select<DelegationRow>("agent_delegations", { root_sha256: { in: roots.slice(i, i + 50) } }, { limit: MAX }));
  full(under.length);
  const byHash = new Map(under.map((r) => [r.sha256, r]));
  const deadRoots = new Set(revokedPassports.map((p) => p.sha256));
  const revoked = [...revokedPassports.map((p) => p.sha256), ...under.filter((d) => revokedChain(d.sha256, byHash, (r) => deadRoots.has(r))).map((d) => d.sha256)];
  const idx: number[] = [];
  for (let i = 0; i < revoked.length; i += 50) idx.push(...(await db.select<{ idx: number }>("agent_status_entries", { sha256: { in: revoked.slice(i, i + 50) } }, { limit: MAX })).map((e) => e.idx));
  return withStandardProof(await statusListCredential({ url: listOf(c, slug), issuer: issuerOf(c, slug), issuerName: t.name, revoked: idx.filter((i) => i < STATUS_LIST_BITS), now: c.now, signer }), signer, c.now);
}

/** Whether a path is a company's did:web document (/companies/<address>/did.json): served by the API, not the console. */
export const isCompanyDidPath = (p: string): boolean => /^\/companies\/[^/]{1,120}\/did\.json$/.test(p);

/** How long a verifier may keep a company's DID document: its keys change only at a rotation, when both are listed. */
export const DID_MAX_AGE_SEC = 300;

/**
 * Public: the company's did:web document (src/agentpass/did.ts), at the path did:web resolves did:web:<host>:companies:
 * <slug> to. The company is found by its slug alone (no sign-in); only its agent keys' public halves are listed (the
 * current one, and during a rotation the previous one). Limited per caller as the status list is; cacheable for five
 * minutes, readable from any origin (a browser verifier resolves it).
 */
export async function companyDidDocumentResponse(c: AgentPassCtx, slugIn: string): Promise<Response> {
  const headers = { "content-type": "application/did+ld+json", "access-control-allow-origin": "*", "x-content-type-options": "nosniff" };
  const fail = (status: number, code: string, error: string) => new Response(JSON.stringify({ error, code }), { status, headers: { ...headers, "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
  let fits: boolean;
  try { fits = await withinRate(c.env.sql, `agentdid:${callerOf(c)}`, c.now, { windowSec: 60, max: RECEIPTS_PER_MINUTE }); } catch { fits = false; }
  if (!fits) return fail(429, "rate_limited", `at most ${RECEIPTS_PER_MINUTE} DID documents a minute; try again in a minute`);
  const slug = SLUG.safeParse(slugIn);
  if (!slug.success) return fail(404, "not_found", "no such company");
  let t: { id: string; name: string };
  try { t = await companyBySlug(c.env.sql, slug.data); } catch (e) { if (e instanceof AgentPassRefused) return fail(e.status, e.code, e.message); throw e; }
  const keys = companyVerifyKeys(t.id, "agentPassport");
  if (!keys.length) return fail(503, "keys_unavailable", "this deployment has no company keys yet");
  return new Response(JSON.stringify(companyDidDocument(issuerOf(c, slug.data), keys)), { status: 200, headers: { ...headers, "cache-control": `public, max-age=${DID_MAX_AGE_SEC}` } });
}

/** What the verifier page says of each proof of a credential: Purser's own, and the standard one. */
type ProofLine = { cryptosuite: string; result: "passed" | "failed" | "absent"; why?: string };

/**
 * The verifier page's check (public, nothing stored): a passport, or its VC, against the company's published keys and
 * its own records, with an optional chain; what it says, in plain terms. Signatures are checked before anything is
 * shown as valid; a refusal says why.
 */
export async function verifyDocument(c: AgentPassCtx, b: z.infer<typeof VerifyBody>) {
  await limited(c, "agentverify");
  const invalid = (reason: string) => ({ status: "invalid", reason });
  let passport: unknown = b.document, slug = b.company, chainIn: unknown[] | undefined = b.chain;
  let vcStatus: unknown = null, subStatus: { entry: unknown; sha256: string; body: SubPassportBody } | null = null;
  // A credential carries Purser's proof (required) and may carry the standard one (eddsa-jcs-2022): both are checked,
  // and the answer says which passed. A bare passport has Purser's signatures only.
  const isVc = looksLikeVc(b.document);
  let purser: ProofLine = { cryptosuite: PURSER_CRYPTOSUITE, result: "passed" };
  let standard: ProofLine | null = null;
  const proofsNow = () => (isVc ? { proofs: [purser, ...(standard ? [standard] : [])] } : {});
  const refuse = (reason: string) => ({ ...invalid(reason), ...proofsNow() });
  if (looksLikeSubPassportVc(b.document)) {
    // A sub-passport's credential (20 Dec 2026): its company is the one whose status list it names; the CFO's passport
    // is that company's own row (by the root hash the sub-passport names); the chain is the links it carries.
    if (b.chain) return invalid("a sub-passport's credential carries its own chain: paste it alone");
    const x = subPassportFromVc(b.document);
    if (!x.ok) return invalid(x.reason);
    let u: URL;
    try { u = new URL(x.status.list); } catch { return invalid("the credential's status list cannot be read"); }
    const from = SLUG.safeParse(u.searchParams.get("company"));
    if (u.origin !== c.env.origin || u.pathname !== "/v1/agents/status-list" || !from.success) return invalid("the credential was issued under another site: verify it there");
    if (slug && slug !== from.data) return invalid("the credential names another company");
    slug = from.data;
    // Its issuer is that company's DID (src/agentpass/did.ts): never another company's.
    if (companyOfDid(x.issuer.id, c.env.origin) !== slug) return invalid("the credential's issuer is not the company whose status list it names");
    let co: { id: string; name: string };
    try { co = await companyBySlug(c.env.sql, slug); } catch { return invalid("no such company"); }
    const root = await new TenantDb(c.env.sql, co.id).one<PassportRow>("agent_passports", { sha256: x.subPassport.body.root_sha256 });
    if (!root) return invalid("the sub-passport is not cut from one of the company's passports");
    passport = passportOf(root);
    chainIn = [...x.above, x.subPassport];
    subStatus = { entry: x.status, sha256: x.sha256, body: x.subPassport.body };
  } else if (looksLikeVc(b.document)) {
    const x = passportFromVc(b.document);
    if (!x.ok) return invalid(x.reason);
    // The issuer is a company's DID on this Purser (did:web:<host>:companies:<slug>).
    const from = companyOfDid(x.issuer, c.env.origin);
    if (!from) return invalid("the credential was issued by another site, or by no company's DID: verify it there");
    if (slug && slug !== from) return invalid("the credential names another company");
    slug = from;
    passport = x.passport;
    vcStatus = x.status;
  }
  if (!slug) return invalid("name the company's address: a passport is checked against its company's published keys");
  let t: { id: string; name: string };
  try { t = await companyBySlug(c.env.sql, slug); } catch { return invalid("no such company"); }
  const db = new TenantDb(c.env.sql, t.id);
  const p = passportCore.Passport.safeParse(passport);
  if (!p.success) return invalid("this is not an agent passport");
  const { verifyPassport, passportSha256 } = await lib();
  const v = verifyPassport(p.data, { now: c.now, trust: await trustOf(c, t.id), cfoVerify: issuedHere });
  // The window and revocation are checked after every signature: expired or not yet valid means the signatures held.
  if (!v.ok && v.code !== "expired" && v.code !== "not_yet_valid") {
    if (!subStatus) purser = { ...purser, result: "failed", why: v.reason };
    return refuse(v.reason);
  }
  const body = p.data.body, sha = passportSha256(body);
  // A credential's status entry must be the company's own statement for this passport (src/agentpass/vc.ts): a forged
  // or moved credentialStatus is shown as not valid, never as active.
  if (vcStatus !== null) {
    const st = verifyStatusEntry(vcStatus, companyVerifyKeys(t.id, "agentPassport"), { sha256: sha, kind: "passport" });
    if (!st.ok) return refuse(`the credential's status entry: ${st.reason}`);
  }
  // A sub-passport credential's entry: the company's own statement for exactly that sub-passport (kind delegation).
  if (subStatus !== null) {
    const st = verifyStatusEntry(subStatus.entry, companyVerifyKeys(t.id, "agentPassport"), { sha256: subStatus.sha256, kind: "delegation" });
    if (!st.ok) return refuse(`the credential's status entry: ${st.reason}`);
  }
  // Then the standard proof, when the credential carries one: by one of this company's published keys, over every field.
  if (isVc) {
    const s = checkStandardProof(b.document, companyVerifyKeys(t.id, "agentPassport"));
    standard = { cryptosuite: EDDSA_JCS_2022, result: s.result, ...(s.result === "failed" ? { why: s.why } : {}) };
    if (s.result === "failed") return refuse(`the eddsa-jcs-2022 proof: ${s.why}`);
  }
  const row = await db.one<PassportRow>("agent_passports", { sha256: sha });
  if (!row) return refuse("this is not one of the company's passports");
  let status: string = row.revoked_at ? "revoked" : v.ok ? "active" : v.code;
  let reason: string | undefined = row.revoked_at ? `revoked at ${row.revoked_at}` : undefined;
  const m = body.mandate;
  const chain: { depth: number; agent: string; sha256: string; status: string }[] = [];
  if (chainIn) {
    const regs = await delegationsOf(db, sha, chainIn);
    const parsed = z.array(SubPassport).min(1).safeParse(chainIn);
    const ch = verifyChain({ sha256: sha, body }, chainIn, { now: c.now, delegationStatus: statusIn(regs) });
    chain.push({ depth: 0, agent: body.agent.name, sha256: sha, status });
    if (parsed.success) for (const [i, l] of parsed.data.entries()) { const h = subPassportSha256(l.body); const r = regs.find((x) => x.sha256 === h); chain.push({ depth: i + 1, agent: l.body.agent.name, sha256: h, status: !r ? "unregistered" : r.revoked_at ? "revoked" : "active" }); }
    if (!ch.ok && status === "active") { status = ch.code === "revoked" ? "revoked" : ch.code === "expired" ? "expired" : "invalid"; reason = `the chain: ${ch.reason}`; }
    // A sub-passport credential's own proof is the parent agents' signatures down the chain.
    if (!ch.ok && subStatus && /^(delegation_|broken_link|chain_malformed)/.test(ch.code)) purser = { ...purser, result: "failed", why: ch.reason };
  }
  // A sub-passport's credential is about the sub-agent (money-path review, 20 Dec): the block shows the leaf's agent and
  // its own, narrower limits, and names the CFO's passport it was issued under, never the root's wider limits as its own.
  const shown = subStatus ? { sha256: subStatus.sha256, agent: subStatus.body.agent, scopes: subStatus.body.scopes, mandate: subStatus.body.mandate } : { sha256: sha, agent: body.agent, scopes: body.scopes, mandate: m };
  const sm = shown.mandate;
  return {
    status, ...(reason ? { reason } : {}), checked_at: c.now.toISOString(),
    authorized_by: { company: body.company.name, company_key_id: body.company.key.key_id, cfo: body.cfo.name, cfo_passkey: body.cfo.credential_id },
    ...(subStatus ? { kind: "sub_passport", issued_under: { cfo_passport_sha256: sha, label: `issued under CFO passport ${sha}` } } : {}),
    passport: { sha256: shown.sha256, agent: { id: shown.agent.id, name: shown.agent.name, key_id: shown.agent.key.key_id }, scopes: shown.scopes ?? [],
      mandate: { currency: sm.currency, per_payment_cents: sm.per_payment_cents, per_day_cents: sm.per_day_cents, per_month_cents: sm.per_month_cents, payees: sm.payees_sha256 ? `${sm.payees_sha256.length} named` : "Any", categories: sm.categories ?? [], valid_from: sm.valid_from, valid_until: sm.valid_until } },
    ...(chain.length ? { chain } : {}),
    ...proofsNow(),
    above_limits: "the CFO approves each payment with a passkey over its exact terms",
  };
}

function refused(kit: { json(status: number, body: unknown): Response }, e: unknown): Response {
  if (e instanceof AgentPassRefused) return kit.json(e.status, { error: e.message, code: e.code });
  throw e;
}

export function agentPassRoutes<C extends AgentPassCtx>(kit: AgentPassKit<C>): AgentPassRoute<C>[] {
  const go = (f: (c: C) => Promise<unknown>, status = 200) => async (c: C) => { try { return kit.json(status, await f(c)); } catch (e) { return refused(kit, e); } };
  return [
    { method: "POST", path: "/v1/agents/passports/draft", summary: "The CFO, signed in (session only: a key is refused, 403; another role, 403), asks for an agent's passport: { agent_id, agent_name, agent_key (the agent's own composite public key: Purser never holds an agent's secret), currency, per_payment_cents, per_day_cents, per_month_cents (integer cents, each at most the next), payees? (ids, kept as SHA-256), categories?, valid_days (1 to 90), credential_id (one of this CFO's own passkeys) }. The answer is the body Purser would issue, its SHA-256 and the challenge the passkey signs: SHA-256(\"purser/agent-passport/v1\" || sha256), never a payment approval. Stores nothing.", need: "read", run: go(async (c) => draft(c, await kit.body(c, DraftBody, 16_000))) },
    { method: "POST", path: "/v1/agents/passports", summary: "Issues a passport: { body (exactly a draft from the last fifteen minutes), assertion (this CFO's passkey over the passport challenge the page works out from the body) }. Checked against this signed-in CFO's own enrolled passkey; then the company signs the body (Ed25519 + ML-DSA-65) and the passport is kept. Above the passport the agent still needs the CFO's signature over the exact terms of each payment.", need: "read", run: go(async (c) => {
      const b = await kit.body(c, IssueBody, 64_000), out = await issue(c, b, (t) => kit.stopped(c, t));
      await kit.passkeyUsed?.(c, "agreement", { keyId: (b.body.cfo as { credential_id: string }).credential_id, person: c.caller!.user!, ref: String(b.body.passport_id) });
      return out;
    }, 201) },
    { method: "GET", path: "/v1/agents/passports", summary: "The company's agent passports: each one's id, SHA-256, agent, limits, validity, who issued it and when, and whether it was revoked. Reads only.", need: "read", run: go(async (c) => ({ passports: (await c.db!.select<PassportRow>("agent_passports", {}, { order: ["issued_at"], desc: true, limit: 200 })).map((r) => ({ passport_id: r.passport_id, sha256: r.sha256, agent_id: r.agent_id, mandate: (JSON.parse(r.body_json) as PassportBodyT).mandate, issued_at: r.issued_at, issued_by: r.issued_by, revoked_at: r.revoked_at })) })) },
    { method: "GET", path: "/v1/agents/passports/{id}/activity", summary: "One passport's agent-to-agent activity in this company: its reserved spends (newest first, at most 200; each the agent's signed request a receiving agent checked, with who allowed it, passport or cfo_passkey, and the address of its signed receipt), its asks to the CFO and how each was decided, today's and this month's counter, and the addresses of its KYA card, the company's trust and the A2A endpoint. Refused spend checks are answered to the receiver and not kept. Reads only; another company's passport is 404.", need: "read", run: go(async (c) => passportActivity(c, c.params[0] ?? "")) },
    { method: "POST", path: "/v1/agents/passports/{id}/revoke", summary: "Revokes a passport for good: an owner or the CFO, signed in (a key is refused, 403). From then on every spend check under it is refused (revoked) and its KYA card says so. A revoked passport is never restored: a new one is issued instead.", need: "read", run: go(async (c) => revoke(c, c.params[0] ?? "")) },
    { method: "GET", path: "/v1/agents/trust", summary: "Public: what a verifier pins for one company's agents (?company=<its address>): the company's agent keys (composite Ed25519 + ML-DSA-65, the current one and during a rotation the previous one) and its CFO passkeys (COSE, with the site they are bound to). Public keys only.", need: "public", run: go(async (c) => {
      let fits: boolean; try { fits = await withinRate(c.env.sql, `agenttrust:${callerOf(c)}`, c.now, { windowSec: 60, max: RECEIPTS_PER_MINUTE }); } catch { fits = false; }
      if (!fits) throw new AgentPassRefused(429, "rate_limited", "too many questions from this address; wait a minute");
      return trust(c.env.sql, companyParam(c.url), c.env.origin, c.env.rpId);
    }) },
    { method: "GET", path: "/v1/kya/{company}/{sha256}", summary: "Public: Know Your Agent. The company's signed card for one passport (by its SHA-256, which only those the agent showed it to know): the agent and its key id, the owner, the passport's status (active, revoked or expired), currency, per-payment limit and end, and its record of payments reserved within it. For a registered sub-passport's SHA-256, the sub-agent's card: its own limits and end, its status (revoked when it or a passport above it was), and the chain from the CFO's passport down to it (depth, SHA-256, agent), signed with the rest. Check it against GET /v1/agents/trust.", need: "public", run: go(async (c) => kya(c, c.params[0] ?? "", c.params[1] ?? "")) },
    { method: "POST", path: "/v1/agents/spend-check", summary: "Public: a receiver asks whether an agent's signed spend request is within its passport, for exactly what it is about to charge: { company, passport_sha256, request, signature (the agent's own, Ed25519 + ML-DSA-65), charge: { payee, amount_cents, currency, checkout_session_id? }, chain? (a sub-agent's registered sub-passports from this passport down to the agent that signed: counted against every link and the passport) }. Within: ok, reserved once on Purser's counter for the passport (one count across every receiver), with what is left today and this month. Over a limit: needs_cfo, with where the agent asks; the CFO signs the exact terms with a passkey on Purser. Refused, with a code: a revoked or expired passport, another charge, a stale or replayed request, a payee or category not allowed; at most 60 checks a minute per passport (rate_limited).", need: "public", run: go(async (c) => spendCheck(c, await kit.body(c, SpendCheckBody, 64_000), (t) => kit.stopped(c, t))) },
    { method: "POST", path: "/v1/agents/delegations", summary: "Public: a sub-agent's chain registered under one of the company's passports: { company, passport_sha256 (the CFO's passport), chain (1 to 3 sub-passports, each signed by the agent above it, purser.agent-delegation/v1) }. The passport must verify and be live; every link must be no wider than its parent (limits, currency, payees, categories, validity, action scopes), or it is refused by the field's name; at most 50 under one passport. A spend under the chain (POST /v1/agents/spend-check with chain) is accepted only for registered, live links and counted against every link and the passport; over a limit the CFO signs. At most 30 a minute per caller.", need: "public", run: go(async (c) => registerDelegations(c, await kit.body(c, DelegationsBody, 64_000))) },
    { method: "GET", path: "/v1/agents/delegations", summary: "The company's registered sub-passports (newest first, at most 500): each one's SHA-256, its root and parent passports, depth, sub-agent, mandate, action scopes, when registered, and its status (live; revoked when it or a passport above it was revoked; expired when its window or its passport's has ended). Reads only.", need: "read", run: go(async (c) => listDelegations(c)) },
    { method: "POST", path: "/v1/agents/delegations/{sha256}/revoke", summary: "Revokes a sub-passport for good: an owner or the CFO, signed in (a key is refused, 403). Every link below it is refused from then on, and the company's status list says so.", need: "read", run: go(async (c) => revokeDelegation(c, c.params[0] ?? "")) },
    { method: "POST", path: "/v1/agents/permission-check", summary: "Public: whether an agent holds a non-money action scope (read:invoices, propose:payment): { company, passport_sha256, chain? (for a sub-agent), request (the agent's own, purser.agent-action/v1: passport_sha256 of the acting passport, scope, resource?, nonce, at), signature (Ed25519 + ML-DSA-65), action: { scope, resource? } (what the receiver is about to allow) }. allowed, or refused with a code (scope_not_granted, no_scopes, revoked, stale, another action). Never approves a payment (approves_payment: false): no scope names a money verb. Refused under the emergency stop. At most 30 a minute per passport and caller.", need: "public", run: go(async (c) => permissionCheck(c, await kit.body(c, PermissionCheckBody, 64_000), (t) => kit.stopped(c, t))) },
    { method: "GET", path: "/v1/agents/vc", summary: "Public: one passport as a W3C Verifiable Credential (VC Data Model 2.0) (?company=<address>&passport_sha256=): the signed passport as credentialSubject.passport, the CFO's passkey assertion as evidence, its entry in the company's Bitstring Status List, and a proof set of two: the company's composite signature (cryptosuite purser-ed25519-mldsa65-2026, Purser's own: not a registered Data Integrity suite; Purser's verifier requires it), then a W3C Data Integrity eddsa-jcs-2022 proof over the whole credential by the Ed25519 half of the same company key, which an off-the-shelf verifier checks. The issuer is the company's DID (did:web:<host>:companies:<company>, GET /companies/{company}/did.json). For a registered sub-passport's SHA-256, the sub-passport as its own credential, issued by the company that registered it: the parent agent's signature as Purser's proof (the parent named in credentialSubject.delegatedBy), the company's eddsa-jcs-2022 proof beside it, the links between the CFO's passport and it as evidence, and its own status entry (kind delegation), signed by the company. Check it against GET /v1/agents/trust or the DID document. No proof or credential approves a payment.", need: "public", run: go(async (c) => passportCredential(c, companyParam(c.url), c.url.searchParams.get("passport_sha256") ?? "")) },
    { method: "GET", path: "/v1/agents/status-list", summary: "Public: the company's Bitstring Status List of revoked passports and sub-passports (?company=<address>), a BitstringStatusListCredential issued by the company's DID and signed by it twice (Ed25519 + ML-DSA-65, Purser's suite; and eddsa-jcs-2022, the standard one), valid ten minutes: bit i is set when the credential with status index i is revoked, itself or by a passport above it. A verifier checks revocation without asking about one passport.", need: "public", run: go(async (c) => companyStatusList(c, companyParam(c.url))) },
    { method: "GET", path: "/companies/{company}/did.json", summary: "Public: the company's DID document (did:web), at the path did:web resolves did:web:<host>:companies:<company> to: the issuer of its agents' credentials. Lists both halves of each of the company's agent keys (the current one, and during a rotation the previous one): the Ed25519 half as a Multikey (publicKeyMultibase), under assertionMethod, which the credentials' eddsa-jcs-2022 proofs name (#<key id>-ed25519); the ML-DSA-65 half (FIPS 204) as a JsonWebKey (kty AKP, alg ML-DSA-65; #<key id>-ml-dsa-65), not under assertionMethod: no registered Data Integrity cryptosuite signs with it yet; and their composite (#<key id>, type PurserCompositeKey2026 defined in the document's own @context, compositeOf naming both halves, no key material of its own), under assertionMethod, which Purser's own proof (purser-ed25519-mldsa65-2026) names, so every company proof's verificationMethod resolves. No sign-in, public keys only, cacheable five minutes; at most 60 a minute per caller. Approves nothing.", need: "public", run: (c) => companyDidDocumentResponse(c, c.params[0] ?? "") },
    { method: "GET", path: "/v1/agents/verify", summary: "Public: the passport verifier page. Paste an agent passport or its credential: who authorized it, what it may do, when it ends, its chain, and whether it is revoked. No sign-in; nothing pasted is kept.", need: "public", run: async () => verifierPage() },
    { method: "POST", path: "/v1/agents/verify", summary: "Public: the verifier page's check, nothing stored: { company? (a credential names it), document (a passport, its VC, or a sub-passport's VC, which carries its own chain), chain? }. For a sub-passport's VC the passport block is the sub-agent's own (its agent and narrower limits), with kind sub_passport and issued_under naming the CFO's passport. Answers status (active, revoked, expired, not_yet_valid or invalid with why), who authorized it (company, CFO), the agent, its limits, action scopes and validity, and the chain's links with their status. For a credential, proofs: each proof and whether it passed (purser-ed25519-mldsa65-2026, required; eddsa-jcs-2022, passed or absent; a standard proof that fails makes the credential invalid). At most 30 a minute per caller.", need: "public", run: go(async (c) => verifyDocument(c, await kit.body(c, VerifyBody, 64_000))) },
    { method: "POST", path: "/v1/agents/a2a", summary: "Public: A2A task messaging (JSON-RPC 2.0, protocol 0.3). method message/send, one data part naming a skill: agent_spend_check { company, passport_sha256, request, signature, charge, chain? } (as POST /v1/agents/spend-check: reserved once on Purser's counter, needs_cfo over a limit), agent_kya { company, passport_sha256 } (as GET /v1/kya/{company}/{sha256}), agent_trust { company } (as GET /v1/agents/trust), payment_simulate { amount_eur, payee?, first_payment?, alone_limit_eur?, emergency_stop? } (a dry run of Purser Cloud's default rules: who must act before a payment is paid, and why; nothing is read, stored or paid), agent_receipt and agent_ap2_mandate, agent_permission_check { company, passport_sha256, chain?, request, signature, action } (as POST /v1/agents/permission-check: a non-money scope, never a payment), agent_verify { company?, document, chain? } (as POST /v1/agents/verify, nothing stored), agent_status_list { company } (as GET /v1/agents/status-list). The answer is Purser's message with one data part; another method is -32601, a part that does not read is -32602, a body that is not JSON -32700, a wrong envelope -32600 (each with HTTP 200). Nothing here approves a payment.", need: "public", run: go(async (c) => {
      const got = await readRpc(kit, c, 64_000);
      if ("refused" in got) return got.refused;
      const b = A2aBody.safeParse(got.ask);
      if (!b.success) return rpcError(got.ask.id, A2A_ERRORS.invalidParams, "invalid_params", "params: { message: { role: user, messageId, parts: [one data part naming a skill] } }");
      return a2a(c, b.data, (t) => kit.stopped(c, t));
    }) },
    { method: "GET", path: "/v1/agents/receipts", summary: "Public: the paying company's signed receipt for one reserved agent spend (?company=<address>&passport_sha256=&request_sha256=): the payer's passport and agent, the payee, the amount (integer cents), the currency, the request's SHA-256 as the terms, the spend's id, and who allowed it (passport, or cfo_passkey over an ask); for a sub-agent's spend (passport_sha256 its sub-passport's), the chain from the CFO's passport down to it. Signed with the company's composite key (Ed25519 + ML-DSA-65); check it against GET /v1/agents/trust. It says the spend was reserved within the company's controls, not that a merchant was paid.", need: "public", run: go(async (c) => receipt(c, companyParam(c.url), c.url.searchParams.get("passport_sha256") ?? "", c.url.searchParams.get("request_sha256") ?? "")) },
    { method: "GET", path: "/v1/agents/asks", summary: "The company's agent asks: spends over an agent's passport waiting for the CFO, and the decided ones (newest first, at most 200): the passport, the request's SHA-256, payee, amount (integer cents), currency, why it is over, the acting agent (its name as the company registered it, and for: the main agent a sub-agent works for), status (waiting, first_approved, approved, rejected, or revoked: its passport was revoked while it waited), who decided and when. Reads only.", need: "read", run: go(listAsks) },
    { method: "POST", path: "/v1/agents/asks/{id}/approve", summary: "The CFO, signed in (a key, or another role, is refused, 403), approves one agent ask with the passkey, then a second, different person always approves it too (an owner or another CFO; two accounts under one name are one person, and an account, role, name or passkey of less than a day counts for neither, 409): { credential_id (one of this CFO's own passkeys), assertion over SHA-256(\"purser/approve/v1\" || the request's SHA-256) }, Purser's approval tag over exactly that request. The agent then sends the same request again: it is accepted once (its nonce reserved), cfo_approved. Refused under the emergency stop.", need: "read", run: go(async (c) => {
      let key = "";
      const out = await approveAsk(c, c.params[0] ?? "", async () => { const b = await kit.body(c, ApproveAskBody, 16_000); key = b.credential_id; return b; }, (t) => kit.stopped(c, t));
      if (key) await kit.passkeyUsed?.(c, "approval", { keyId: key, person: c.caller!.user!, ref: c.params[0] ?? "" });
      return out;
    }) },
    { method: "POST", path: "/v1/agents/asks/{id}/reject", summary: "An owner or the CFO, signed in, rejects a waiting agent ask: the agent's request is never accepted.", need: "read", run: go(async (c) => rejectAsk(c, c.params[0] ?? "")) },
  ];
}
