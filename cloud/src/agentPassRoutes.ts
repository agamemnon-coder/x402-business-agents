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
//
// Nothing here approves a payment above a passport: over a limit the answer is needs_cfo, and the CFO signs the exact
// terms with a passkey on Purser (invariant 1). Every company row is read and written through the tenant-scoped data
// layer (invariant 4); the public routes resolve the company by its address first. Every body is parsed with zod first
// (invariant 6). No secret is stored or answered: public keys and signatures only (invariant 7).
import { SimulateQuery, simulatePayment } from "../../src/lib/policySimulator.js";
import { createHash } from "node:crypto";
import { z } from "zod";
import { verifyAssertion } from "../../worker/src/webauthn.js";
import * as passportCore from "../../src/agentpass/passportCore.js";
import { approvalChallengeOf } from "../../src/agentpass/passportCore.js";
import { ap2OpenMandateView } from "../../src/agentpass/ap2View.js";
import { personName, samePerson } from "../../src/lib/personName.js";
import type { CfoVerify, Passport, PassportBody as PassportBodyT, Trust, TrackRecord } from "../../src/agentpass/passportCore.js";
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
import { compositeKeyId, COMPOSITE_SCHEME, type CompositeKey } from "../../src/crypto/compositeSig.js";
import { TRY_TENANT_ID, withinRate, type Caller } from "./auth.js";
import { companySigner, companyVerifyKeys } from "./pqSigning.js";
import { d1Reserver } from "./agentPass.js";
import type { Sql } from "./store.js";
import { TenantDb } from "./tenant.js";
import { dispatchAgentAsk, type AlertProviders } from "./alerts.js";
import type { Outbound } from "./monitor.js";

/** A passport route refused, in words and a code; nothing was written. */
export class AgentPassRefused extends Error {
  constructor(readonly status: number, readonly code: string, message: string) { super(message); }
}

export interface AgentPassCtx { req?: Request; url: URL; params: string[]; db: TenantDb | null; now: Date; caller: Caller | null; env: { sql: Sql; origin: string; rpId: string; outbound?: Outbound; alerts?: AlertProviders; retryDelayMs?: number } }
export interface AgentPassKit<C extends AgentPassCtx> {
  json(status: number, body: unknown): Response;
  body<T>(c: C, schema: z.ZodType<T>, maxBytes?: number): Promise<T>;
  /** The company's emergency stop or alarm pause (cloud/src/app.ts companyStop): why nothing may be spent now, or null. Fails closed. */
  stopped(c: C, tenantId: string): Promise<string | null>;
}
export interface AgentPassRoute<C extends AgentPassCtx> { method: "GET" | "POST"; path: string; summary: string; need: "public" | "read"; run: (c: C) => Promise<Response> }

const B64U = z.string().regex(/^[A-Za-z0-9_-]+$/);
const KEY = z.object({ scheme: z.literal(COMPOSITE_SCHEME), key_id: z.string().regex(/^[0-9a-f]{16}$/), ed25519: B64U.max(100), ml_dsa_65: B64U.max(4000) }).strict();
const CENTS = z.number().int().min(1).max(100_000_000_000);
/**
 * A company's address: its slug, or a visitor's test company of the hands-on demo, whose address is its id (t_try_ and
 * 16 hex, cloud/src/try/start.ts), so another agent can ask about the demo's agent as about any other (12 Dec 2026).
 */
const SLUG = z.string().regex(/^(?:[a-z0-9][a-z0-9-]{1,62}|t_try_[0-9a-f]{16})$/);
const HEX64 = z.string().regex(/^[0-9a-f]{64}$/);

export const DraftBody = z.object({
  agent_id: z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/),
  agent_name: z.string().min(1).max(120),
  agent_key: KEY,
  currency: z.string().regex(/^[A-Z]{3}$/),
  per_payment_cents: CENTS, per_day_cents: CENTS, per_month_cents: CENTS,
  /** Payee ids the agent may pay (kept only as their SHA-256); absent: any payee within the limits. */
  payees: z.array(z.string().min(1).max(200)).min(1).max(500).optional(),
  categories: z.array(z.string().regex(/^[a-z0-9][a-z0-9_-]{0,40}$/)).min(1).max(50).optional(),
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
  charge: z.object({ payee: z.string().min(1).max(200), amount_cents: CENTS, currency: z.string().regex(/^[A-Z]{3}$/), checkout_session_id: z.string().min(1).max(200).optional() }).strict(),
}).strict();

/** An A2A JSON-RPC 2.0 request (protocol 0.3): message/send with one data part naming a skill and its arguments. */
export const A2aBody = z.object({
  jsonrpc: z.literal("2.0"),
  id: z.union([z.string().max(200), z.number().int()]),
  method: z.string().max(100),
  params: z.object({ message: z.object({ role: z.literal("user"), messageId: z.string().max(200), kind: z.literal("message").optional(), parts: z.array(z.object({ kind: z.string().max(20), data: z.unknown().optional(), text: z.string().max(2000).optional() }).passthrough()).min(1).max(4) }).passthrough() }).passthrough().optional(),
}).strict();
/** The skills A2A messaging answers: the same as the routes, each by name. */
const A2aSkill = z.discriminatedUnion("skill", [
  z.object({ skill: z.literal("agent_spend_check"), company: SLUG, passport_sha256: HEX64, request: z.unknown(), signature: z.unknown(), charge: SpendCheckBody.shape.charge }).strict(),
  z.object({ skill: z.literal("agent_kya"), company: SLUG, passport_sha256: HEX64 }).strict(),
  z.object({ skill: z.literal("agent_trust"), company: SLUG }).strict(),
  z.object({ skill: z.literal("agent_receipt"), company: SLUG, passport_sha256: HEX64, request_sha256: HEX64 }).strict(),
  z.object({ skill: z.literal("agent_ap2_mandate"), company: SLUG, passport_sha256: HEX64 }).strict(),
  // 13 Dec 2026: the dry run (src/lib/policySimulator.ts): Purser Cloud's default rules on the facts given; reads no
  // company's data and pays nothing.
  SimulateQuery.extend({ skill: z.literal("payment_simulate") }).strict(),
]);

export const ApproveAskBody = z.object({ credential_id: B64U.max(1400), assertion: CloudAssertion }).strict();
export const AGENT_PASS_BODIES: Record<string, z.ZodType> = { "POST /v1/agents/a2a": A2aBody, "POST /v1/agents/passports/draft": DraftBody, "POST /v1/agents/passports": IssueBody, "POST /v1/agents/spend-check": SpendCheckBody, "POST /v1/agents/asks/{id}/approve": ApproveAskBody };

interface PassportRow { passport_id: string; sha256: string; agent_id: string; body_json: string; company_sig_json: string; cfo_sig_json: string; issued_at: string; issued_by: string; revoked_at: string | null; revoked_by: string | null }
interface CredRow { credential_id: string; user_id: string; x: string; y: string; counter: number }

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
  return who;
}

/** The company's CFO passkeys a verifier trusts: every enrolled passkey of a person with the CFO role, not erased or deactivated. */
async function cfoTrust(sql: Sql, tenantId: string, origin: string, rpId: string): Promise<Trust["cfoKeys"]> {
  const rows = await sql.all<CredRow>(`SELECT c.credential_id, c.user_id, c.x, c.y, c.counter FROM credentials c JOIN users u ON u.tenant_id = c.tenant_id AND u.id = c.user_id
    LEFT JOIN people_access p ON p.tenant_id = u.tenant_id AND p.user_id = u.id
    WHERE c.tenant_id = ? AND u.role = 'cfo' AND u.erased_at IS NULL AND p.deactivated_at IS NULL`, [tenantId]);
  return rows.map((r) => ({ credential_id: r.credential_id, public_key: coseOf(r.x, r.y), rp_id: rpId, origin }));
}

async function companyBySlug(sql: Sql, slug: string): Promise<{ id: string; name: string }> {
  const t = await sql.first<{ id: string; name: string; closed_at: string | null }>("SELECT id, name, closed_at FROM tenants WHERE slug = ?", [slug]);
  if (!t || t.closed_at) throw new AgentPassRefused(404, "not_found", "no such company");
  return { id: t.id, name: t.name };
}

const passportOf = (r: PassportRow): Passport => ({ body: JSON.parse(r.body_json), company_signature: JSON.parse(r.company_sig_json), cfo_signature: JSON.parse(r.cfo_sig_json) }) as Passport;

/** The draft: the body Purser would issue for this CFO, its hash and the passkey challenge (the page recomputes it). */
export async function draft(c: AgentPassCtx, b: z.infer<typeof DraftBody>) {
  const who = signedInCfo(c), db = c.db!;
  const signer = agentSigner(who.tenantId);
  if (!signer) throw new AgentPassRefused(503, "keys_unavailable", "this deployment has no company keys yet (PURSER_CLOUD_CHECKPOINT_KEY): no passport can be issued");
  if (b.agent_key.key_id !== compositeKeyId(b.agent_key)) throw new AgentPassRefused(400, "agent_key", "the agent key's id does not match the key");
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
  const issuedAt = Date.parse(body.issued_at);
  if (!(Math.abs(c.now.getTime() - issuedAt) <= 15 * 60_000) || body.mandate.valid_from !== body.issued_at) throw new AgentPassRefused(400, "stale_draft", "the draft is older than fifteen minutes, or its validity does not start when it was drafted: ask for a new one");
  if (Date.parse(body.mandate.valid_until) - issuedAt > 90 * 86_400_000) throw new AgentPassRefused(400, "too_long", "a passport is valid for 90 days at most");
  if (body.over_mandate.url !== `${c.env.origin}/approve`) throw new AgentPassRefused(400, "ask_url", "over the passport, the agent asks this Purser");
  const cred = await db.one<CredRow>("credentials", { credential_id: body.cfo.credential_id });
  if (!cred || cred.user_id !== who.user) throw new AgentPassRefused(403, "not_your_passkey", "the passport names a passkey that is not this CFO's");
  const sha = passportSha256(body);
  const v = await verifyAssertion(b.assertion, { x: cred.x, y: cred.y }, { challenge: passportChallenge(sha), origin: c.env.origin, rpId: c.env.rpId, lastCounter: cred.counter });
  if (!v.ok) throw new AgentPassRefused(403, "cfo_signature", `the CFO's passkey did not sign this passport (${v.why})`);
  const passport: Passport = {
    body,
    company_signature: signer.sign("agentPassport", new TextEncoder().encode(canonicalJson(body))),
    cfo_signature: { id: body.cfo.credential_id, rawId: body.cfo.credential_id, type: "public-key", response: { clientDataJSON: b.assertion.clientDataJSON, authenticatorData: b.assertion.authenticatorData, signature: b.assertion.signature } },
  };
  await db.apply([
    db.insert("agent_passports", { passport_id: body.passport_id, sha256: sha, agent_id: body.agent.id, body_json: JSON.stringify(body), company_sig_json: JSON.stringify(passport.company_signature), cfo_sig_json: JSON.stringify(passport.cfo_signature), issued_at: c.now.toISOString(), issued_by: who.user!, revoked_at: null, revoked_by: null }),
    db.callerGuard(who, c.now.toISOString()),
    // The passkey's counter moves on, as at every other ceremony (cloud/src/auth.ts): a cloned key shows itself.
    db.update("credentials", { credential_id: cred.credential_id, counter: { op: "<=", v: v.counter } }, { counter: v.counter }),
  ]);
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
  return { company: { slug, name: t.name, agent_keys: companyVerifyKeys(t.id, "agentPassport").map(pub) }, cfo_passkeys: await cfoTrust(sql, t.id, origin, rpId) };
}

export async function kya(c: AgentPassCtx, slug: string, sha: string) {
  if (!/^[0-9a-f]{64}$/.test(sha)) throw new AgentPassRefused(404, "not_found", "no such passport");
  const t = await companyBySlug(c.env.sql, slug);
  const db = new TenantDb(c.env.sql, t.id), signer = agentSigner(t.id);
  if (!signer) throw new AgentPassRefused(503, "keys_unavailable", "this deployment has no company keys yet");
  const row = await db.one<PassportRow>("agent_passports", { sha256: sha });
  if (!row) throw new AgentPassRefused(404, "not_found", "no such passport");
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
const euros = (cents: number) => `${Math.floor(cents / 100)}.${String(cents % 100).padStart(2, "0")}`;

async function spendCheck(c: AgentPassCtx, b: z.infer<typeof SpendCheckBody>, stopped: (tenantId: string) => Promise<string | null>) {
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
  const trust: Trust = { companyKeys: companyVerifyKeys(t.id, "agentPassport"), cfoKeys: await cfoTrust(c.env.sql, t.id, c.env.origin, c.env.rpId) };
  const { checkSpend } = await lib();
  const answer = await checkSpend(passportOf(row), b.request, b.signature, {
    now: c.now, trust, cfoVerify: issuedHere, revoked: () => row.revoked_at !== null, expect: b.charge, reserve: d1Reserver(db, () => c.now),
    cfoApproved: {
      approved: async (reqSha, passSha) => (await db.one<AskRow>("agent_spend_asks", { request_sha256: reqSha }))?.status === "approved" && passSha === row.sha256,
      reserveNonce: (r) => db.reserveAgentNonce({ passport_sha256: r.passport_sha256, nonce: r.nonce, amount_cents: r.amount_cents, at: c.now.toISOString(), ...(r.request_sha256 ? { request_sha256: r.request_sha256 } : {}), ...(r.payee ? { payee: r.payee } : {}), ...(r.currency ? { currency: r.currency } : {}) }),
    },
  });
  // Over the passport: the ask is kept for the CFO (once per request) and the company's alert targets hear of it.
  if (!answer.ok && answer.code === "needs_cfo" && answer.request_sha256) {
    const existing = await db.one<AskRow>("agent_spend_asks", { request_sha256: answer.request_sha256 });
    if (existing) return { ...answer, ask_id: existing.id, ask_status: existing.status };
    const open = await db.count("agent_spend_asks", { passport_sha256: row.sha256, status: { in: ["waiting", "first_approved"] } });
    if (open >= OPEN_ASKS_MAX) return { ...answer, ask_status: "too_many_open", reason: `${answer.reason}; ${OPEN_ASKS_MAX} asks of this passport already wait for the CFO` };
    const id = `ask_${Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("hex")}`;
    const body = (JSON.parse(row.body_json) as PassportBodyT);
    try {
      await db.apply([db.insert("agent_spend_asks", { id, passport_sha256: row.sha256, request_sha256: answer.request_sha256, request_json: JSON.stringify(b.request), payee: b.charge.payee, amount_cents: b.charge.amount_cents, currency: b.charge.currency, reason: answer.reason, status: "waiting", asked_at: c.now.toISOString(), first_by: null, first_at: null, decided_at: null, decided_by: null })]);
    } catch { return answer; }
    try {
      await dispatchAgentAsk({ sql: c.env.sql, tenantId: t.id, now: c.now, out: c.env.outbound, providers: c.env.alerts, retryDelayMs: c.env.retryDelayMs ?? 500, origin: c.env.origin },
        { ask_id: id, agent: body.agent.name, payee: b.charge.payee, amount: euros(b.charge.amount_cents), currency: b.charge.currency, why: answer.reason, test_money: c.env.alerts?.testMoney ?? true });
    } catch { /* a failed alert is recorded by dispatch; the ask keeps waiting for the CFO */ }
    return { ...answer, ask_id: id, ask_status: "waiting" };
  }
  return answer;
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
  // Under the CFO-alone rule, the CFO who approved first may complete the ask with a new signature: one person, recorded as one.
  if (ask.status === "first_approved" && !(alone && ask.first_by === who.user)) {
    const names = await db.select<{ id: string; display_name: string }>("users", { id: { in: [ask.first_by ?? "", who.user] } }, { limit: 2 });
    const nameOf = (id: string | null) => personName(names.find((u) => u.id === id)?.display_name ?? "");
    if (ask.first_by === who.user || !ask.first_by || samePerson(nameOf(ask.first_by), nameOf(who.user))) throw new AgentPassRefused(403, "same_person", "the second approval is a different person's (two accounts under one name are one person)");
  }
  const stop = await stopped(who.tenantId);
  if (stop) throw new AgentPassRefused(409, "emergency_stop", stop);
  // Read once who asks and the ask are known: another company's or a missing ask is 404 whatever the body.
  const b = await readBody();
  const cred = await db.one<CredRow>("credentials", { credential_id: b.credential_id });
  if (!cred || cred.user_id !== who.user) throw new AgentPassRefused(403, "not_your_passkey", "that passkey is not one of yours");
  const v = await verifyAssertion(b.assertion, { x: cred.x, y: cred.y }, { challenge: approvalChallengeOf(ask.request_sha256), origin: c.env.origin, rpId: c.env.rpId, lastCounter: cred.counter });
  if (!v.ok) throw new AgentPassRefused(403, "cfo_signature", `the passkey did not sign this request (${v.why})`);
  const needsTwo = !alone;
  const at = c.now.toISOString();
  const next = ask.status === "waiting" && needsTwo
    ? db.update("agent_spend_asks", { id, status: "waiting" }, { status: "first_approved", first_by: who.user, first_at: at })
    : db.update("agent_spend_asks", { id, status: ask.status }, { status: "approved", decided_at: at, decided_by: who.user });
  await db.apply([
    next,
    db.callerGuard(who, at),
    db.update("credentials", { credential_id: cred.credential_id, counter: { op: "<=", v: v.counter } }, { counter: v.counter }),
  ]);
  const after = await db.one<AskRow>("agent_spend_asks", { id });
  const want = ask.status === "waiting" && needsTwo ? "first_approved" : "approved";
  if (after?.status !== want) throw new AgentPassRefused(409, "decided", "this ask was decided by someone else meanwhile");
  return { ask_id: id, status: want, request_sha256: ask.request_sha256, ...(want === "first_approved" ? { needs: "a second person (an owner or another CFO) approves it too: the company's four-eyes limit" } : {}), ...(alone ? { rule: "cfo_alone", approved_by: [who.user] } : {}) };
}

async function rejectAsk(c: AgentPassCtx, id: string) {
  const who = c.caller, db = c.db!;
  if (!who || who.kind !== "session" || !who.user || (who.role !== "cfo" && who.role !== "owner")) throw new AgentPassRefused(403, "owner_or_cfo", "an owner or the CFO, signed in, rejects an ask");
  if (!/^ask_[0-9a-f]{32}$/.test(id)) throw new AgentPassRefused(404, "not_found", "no such ask");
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
  const row = await db.one<PassportRow>("agent_passports", { sha256: passSha });
  if (!spend || !row || !spend.payee || !spend.currency || !spend.approved_by) throw new AgentPassRefused(404, "not_found", "no such spend");
  const body = JSON.parse(row.body_json) as PassportBodyT;
  const { issueReceipt } = await lib();
  return issueReceipt({ schema: "purser.agent-receipt/v1", payer_passport_sha256: passSha, payer_agent: body.agent.id, payee: spend.payee, amount_cents: spend.amount_cents, currency: spend.currency,
    terms_sha256: reqSha, payout_id: `spend:${spend.nonce}`, approved_by: spend.approved_by, at: spend.at }, signer);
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
  const slug = company?.slug ?? "";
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
    asks: asks.map((a) => ({ id: a.id, asked_at: a.asked_at, payee: a.payee, amount_cents: a.amount_cents, currency: a.currency, reason: a.reason, status: a.status, request_sha256: a.request_sha256, decided_at: a.decided_at })),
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
 * A2A task messaging (JSON-RPC 2.0, message/send): another agent asks one of three skills in a data part, and gets the
 * answer as a data part of Purser's message. The same functions as the routes, nothing more: a spend check reserves on
 * the same counter and needs the agent's own signature; nothing here approves a payment.
 */
export async function a2a(c: AgentPassCtx, b: z.infer<typeof A2aBody>, stopped: (tenantId: string) => Promise<string | null>) {
  const rpc = (result: unknown) => ({ jsonrpc: "2.0", id: b.id, result });
  const fail = (code: number, message: string) => ({ jsonrpc: "2.0", id: b.id, error: { code, message } });
  if (b.method !== "message/send") return fail(-32601, "only message/send: Purser answers one message with one message");
  const part = b.params?.message.parts.find((p) => p.kind === "data");
  const ask = A2aSkill.safeParse(part?.data);
  if (!ask.success) return fail(-32602, "one data part naming a skill: agent_spend_check, agent_kya, agent_trust, agent_receipt, agent_ap2_mandate or payment_simulate, with its arguments");
  let data: unknown;
  try {
    const q = ask.data;
    if (q.skill === "payment_simulate") data = simulatePayment(SimulateQuery.parse({ amount_eur: q.amount_eur, payee: q.payee, first_payment: q.first_payment, alone_limit_eur: q.alone_limit_eur, emergency_stop: q.emergency_stop }));
    else if (q.skill === "agent_trust") data = await trust(c.env.sql, q.company, c.env.origin, c.env.rpId);
    else if (q.skill === "agent_receipt") data = await receipt(c, q.company, q.passport_sha256, q.request_sha256);
    else if (q.skill === "agent_ap2_mandate") data = await ap2Mandate(c, q.company, q.passport_sha256);
    else if (q.skill === "agent_kya") data = await kya(c, q.company, q.passport_sha256);
    else data = await spendCheck(c, { company: q.company, passport_sha256: q.passport_sha256, request: q.request, signature: q.signature, charge: q.charge }, stopped);
  } catch (e) {
    if (e instanceof AgentPassRefused) data = { ok: false, code: e.code, reason: e.message };
    else throw e;
  }
  return rpc({ kind: "message", role: "agent", messageId: `msg_${Buffer.from(crypto.getRandomValues(new Uint8Array(16))).toString("hex")}`, parts: [{ kind: "data", data }] });
}

function refused(kit: { json(status: number, body: unknown): Response }, e: unknown): Response {
  if (e instanceof AgentPassRefused) return kit.json(e.status, { error: e.message, code: e.code });
  throw e;
}

export function agentPassRoutes<C extends AgentPassCtx>(kit: AgentPassKit<C>): AgentPassRoute<C>[] {
  const go = (f: (c: C) => Promise<unknown>, status = 200) => async (c: C) => { try { return kit.json(status, await f(c)); } catch (e) { return refused(kit, e); } };
  return [
    { method: "POST", path: "/v1/agents/passports/draft", summary: "The CFO, signed in (session only: a key is refused, 403; another role, 403), asks for an agent's passport: { agent_id, agent_name, agent_key (the agent's own composite public key: Purser never holds an agent's secret), currency, per_payment_cents, per_day_cents, per_month_cents (integer cents, each at most the next), payees? (ids, kept as SHA-256), categories?, valid_days (1 to 90), credential_id (one of this CFO's own passkeys) }. The answer is the body Purser would issue, its SHA-256 and the challenge the passkey signs: SHA-256(\"purser/agent-passport/v1\" || sha256), never a payment approval. Stores nothing.", need: "read", run: go(async (c) => draft(c, await kit.body(c, DraftBody, 16_000))) },
    { method: "POST", path: "/v1/agents/passports", summary: "Issues a passport: { body (exactly a draft from the last fifteen minutes), assertion (this CFO's passkey over the passport challenge the page works out from the body) }. Checked against this signed-in CFO's own enrolled passkey; then the company signs the body (Ed25519 + ML-DSA-65) and the passport is kept. Above the passport the agent still needs the CFO's signature over the exact terms of each payment.", need: "read", run: go(async (c) => issue(c, await kit.body(c, IssueBody, 64_000), (t) => kit.stopped(c, t)), 201) },
    { method: "GET", path: "/v1/agents/passports", summary: "The company's agent passports: each one's id, SHA-256, agent, limits, validity, who issued it and when, and whether it was revoked. Reads only.", need: "read", run: go(async (c) => ({ passports: (await c.db!.select<PassportRow>("agent_passports", {}, { order: ["issued_at"], desc: true, limit: 200 })).map((r) => ({ passport_id: r.passport_id, sha256: r.sha256, agent_id: r.agent_id, mandate: (JSON.parse(r.body_json) as PassportBodyT).mandate, issued_at: r.issued_at, issued_by: r.issued_by, revoked_at: r.revoked_at })) })) },
    { method: "GET", path: "/v1/agents/passports/{id}/activity", summary: "One passport's agent-to-agent activity in this company: its reserved spends (newest first, at most 200; each the agent's signed request a receiving agent checked, with who allowed it, passport or cfo_passkey, and the address of its signed receipt), its asks to the CFO and how each was decided, today's and this month's counter, and the addresses of its KYA card, the company's trust and the A2A endpoint. Refused spend checks are answered to the receiver and not kept. Reads only; another company's passport is 404.", need: "read", run: go(async (c) => passportActivity(c, c.params[0] ?? "")) },
    { method: "POST", path: "/v1/agents/passports/{id}/revoke", summary: "Revokes a passport for good: an owner or the CFO, signed in (a key is refused, 403). From then on every spend check under it is refused (revoked) and its KYA card says so. A revoked passport is never restored: a new one is issued instead.", need: "read", run: go(async (c) => revoke(c, c.params[0] ?? "")) },
    { method: "GET", path: "/v1/agents/trust", summary: "Public: what a verifier pins for one company's agents (?company=<its address>): the company's agent keys (composite Ed25519 + ML-DSA-65, the current one and during a rotation the previous one) and its CFO passkeys (COSE, with the site they are bound to). Public keys only.", need: "public", run: go(async (c) => trust(c.env.sql, SLUG.parse(c.url.searchParams.get("company") ?? ""), c.env.origin, c.env.rpId)) },
    { method: "GET", path: "/v1/kya/{company}/{sha256}", summary: "Public: Know Your Agent. The company's signed card for one passport (by its SHA-256, which only those the agent showed it to know): the agent and its key id, the owner, the passport's status (active, revoked or expired), currency, per-payment limit and end, and its record of payments reserved within it. Check it against GET /v1/agents/trust.", need: "public", run: go(async (c) => kya(c, c.params[0] ?? "", c.params[1] ?? "")) },
    { method: "POST", path: "/v1/agents/spend-check", summary: "Public: a receiver asks whether an agent's signed spend request is within its passport, for exactly what it is about to charge: { company, passport_sha256, request, signature (the agent's own, Ed25519 + ML-DSA-65), charge: { payee, amount_cents, currency, checkout_session_id? } }. Within: ok, reserved once on Purser's counter for the passport (one count across every receiver), with what is left today and this month. Over a limit: needs_cfo, with where the agent asks; the CFO signs the exact terms with a passkey on Purser. Refused, with a code: a revoked or expired passport, another charge, a stale or replayed request, a payee or category not allowed; at most 60 checks a minute per passport (rate_limited).", need: "public", run: go(async (c) => spendCheck(c, await kit.body(c, SpendCheckBody, 64_000), (t) => kit.stopped(c, t))) },
    { method: "POST", path: "/v1/agents/a2a", summary: "Public: A2A task messaging (JSON-RPC 2.0, protocol 0.3). method message/send, one data part naming a skill: agent_spend_check { company, passport_sha256, request, signature, charge } (as POST /v1/agents/spend-check: reserved once on Purser's counter, needs_cfo over a limit), agent_kya { company, passport_sha256 } (as GET /v1/kya/{company}/{sha256}), agent_trust { company } (as GET /v1/agents/trust), payment_simulate { amount_eur, payee?, first_payment?, alone_limit_eur?, emergency_stop? } (a dry run of Purser Cloud's default rules: who must act before a payment is paid, and why; nothing is read, stored or paid). The answer is Purser's message with one data part; another method is -32601, a part that does not read is -32602. Nothing here approves a payment.", need: "public", run: go(async (c) => a2a(c, await kit.body(c, A2aBody, 64_000), (t) => kit.stopped(c, t))) },
    { method: "GET", path: "/v1/agents/receipts", summary: "Public: the paying company's signed receipt for one reserved agent spend (?company=<address>&passport_sha256=&request_sha256=): the payer's passport and agent, the payee, the amount (integer cents), the currency, the request's SHA-256 as the terms, the spend's id, and who allowed it (passport, or cfo_passkey over an ask). Signed with the company's composite key (Ed25519 + ML-DSA-65); check it against GET /v1/agents/trust. It says the spend was reserved within the company's controls, not that a merchant was paid.", need: "public", run: go(async (c) => receipt(c, SLUG.parse(c.url.searchParams.get("company") ?? ""), c.url.searchParams.get("passport_sha256") ?? "", c.url.searchParams.get("request_sha256") ?? "")) },
    { method: "GET", path: "/v1/agents/asks", summary: "The company's agent asks: spends over an agent's passport waiting for the CFO, and the decided ones (newest first, at most 200): the passport, the request's SHA-256, payee, amount (integer cents), currency, why it is over, status (waiting, approved, rejected), who decided and when. Reads only.", need: "read", run: go(async (c) => ({ asks: (await c.db!.select<AskRow>("agent_spend_asks", {}, { order: ["asked_at"], desc: true, limit: 200 })).map(({ request_json, ...a }) => ({ ...a, request: JSON.parse(request_json) as unknown })) })) },
    { method: "POST", path: "/v1/agents/asks/{id}/approve", summary: "The CFO, signed in (a key, or another role, is refused, 403), approves one agent ask with the passkey, then a second, different person always approves it too (an owner or another CFO; two accounts under one name are one person): { credential_id (one of this CFO's own passkeys), assertion over SHA-256(\"purser/approve/v1\" || the request's SHA-256) }, Purser's approval tag over exactly that request. The agent then sends the same request again: it is accepted once (its nonce reserved), cfo_approved. Refused under the emergency stop.", need: "read", run: go(async (c) => approveAsk(c, c.params[0] ?? "", () => kit.body(c, ApproveAskBody, 16_000), (t) => kit.stopped(c, t))) },
    { method: "POST", path: "/v1/agents/asks/{id}/reject", summary: "An owner or the CFO, signed in, rejects a waiting agent ask: the agent's request is never accepted.", need: "read", run: go(async (c) => rejectAsk(c, c.params[0] ?? "")) },
  ];
}
