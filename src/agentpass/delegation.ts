// Delegation with attenuation, and non-money action scopes (20 Dec 2026; docs/security/agent-passport.md).
//
//   Sub-passport  an agent holding a passport delegates part of it to a sub-agent: the same mandate shape, never wider
//                 (a lower or equal limit per payment, day and month; the same currency; a subset of the payees and
//                 categories, where the parent names them; an equal or later start and an equal or earlier end; a subset
//                 of the parent's action scopes, none where the parent has none). Signed by the parent agent's own
//                 composite key (context purser.agent-delegation/v1) and chained to the parent's SHA-256 and the root
//                 passport's. At most MAX_DELEGATION_DEPTH links below the CFO's passport.
//   Chain         verifyChain checks every link: its place, its parent's hash, its signer is the parent's agent key, the
//                 signature, every field against its parent (a widened field is refused, by name), its window, and its
//                 status (revoked, or not registered with Purser, is refused; the caller's callback failing is revoked).
//                 Revoking any link, or the CFO's passport, refuses everything below it.
//   Spend         checkChainSpend is checkSpend for a sub-agent: the request is signed by the leaf's agent, checked
//                 against the leaf's mandate, and reserved in one atomic step against EVERY link's day and month (root
//                 included), so a sub-agent never spends beyond its parent or the CFO's passport. Over a limit: needs_cfo,
//                 and only the CFO's passkey over that exact request approves (invariant 1).
//   Action        checkAction answers whether an agent (root or sub) holds a named non-money scope (read:invoices,
//                 propose:payment), from a request the agent signs (purser.agent-action/v1). It never approves a payment:
//                 a scope's verb is on an allow-list and no part names money (passportCore.ts SCOPE_VERBS, MONEY_WORDS), and checkSpend never reads a scope.
//
// Pure: no clock, store or network but what the caller passes. Every input from outside is parsed with zod first
// (invariant 6); nothing here throws on input: a refusal has a code.

import { createHash } from "node:crypto";
import { z } from "zod";
import { canonicalJson } from "../lib/canonicalJson.js";
import { compositeKeyId, verifyComposite, type CompositeSignature, type CompositeSigner } from "../crypto/compositeSig.js";
import {
  AGENT_ID, ChainView, HEX64, ISO, KEY, KyaBody, Mandate, SCOPE, SCOPES, SIG, SpendRequest, issues, ms, no, safe, signKya, verifyPassport,
  type CfoApproved, type CheckedCharge, type PassportBody, type PassportCheck, type Refusal, type Reservation, type TrackRecord,
} from "./passportCore.js";

const enc = new TextEncoder();
const sha256Hex = (s: string) => createHash("sha256").update(s).digest("hex");

export const DELEGATION_SCHEMA = "purser.agent-delegation/v1" as const;
/** How many links a chain may have below the CFO's passport: a sub-agent, its sub-agent, and one more. */
export const MAX_DELEGATION_DEPTH = 3;

export const SubPassportBody = z.object({
  schema: z.literal(DELEGATION_SCHEMA),
  delegation_id: z.string().regex(/^sp_[A-Za-z0-9]{8,40}$/),
  /** The CFO's passport at the top of the chain. */
  root_sha256: HEX64,
  /** The passport or sub-passport this one is cut from. */
  parent_sha256: HEX64,
  depth: z.number().int().min(1).max(MAX_DELEGATION_DEPTH),
  /** The parent's agent, which signs: its id and key id (the key itself is the parent's, never taken from here). */
  issuer: z.object({ agent_id: AGENT_ID, key_id: z.string().regex(/^[0-9a-f]{16}$/) }).strict(),
  agent: z.object({ id: AGENT_ID, name: z.string().min(1).max(120), key: KEY }).strict(),
  mandate: Mandate,
  scopes: SCOPES.optional(),
  issued_at: ISO,
}).strict().superRefine((b, ctx) => {
  const m = b.mandate;
  if (m.per_payment_cents > m.per_day_cents) ctx.addIssue({ code: "custom", message: "per_payment_cents is above per_day_cents" });
  if (m.per_day_cents > m.per_month_cents) ctx.addIssue({ code: "custom", message: "per_day_cents is above per_month_cents" });
  if (!(ms(m.valid_from) < ms(m.valid_until))) ctx.addIssue({ code: "custom", message: "valid_from is not before valid_until" });
  if (b.agent.key.key_id !== compositeKeyId(b.agent.key)) ctx.addIssue({ code: "custom", message: "the agent key's id does not match the key" });
  if (b.depth === 1 && b.parent_sha256 !== b.root_sha256) ctx.addIssue({ code: "custom", message: "a first link's parent is the root passport" });
});
export type SubPassportBody = z.infer<typeof SubPassportBody>;
export const SubPassport = z.object({ body: SubPassportBody, parent_signature: SIG }).strict();
export type SubPassport = z.infer<typeof SubPassport>;

/** A sub-passport's hash: SHA-256 of its body in canonical JSON (the next link names it as its parent). */
export const subPassportSha256 = (body: SubPassportBody): string => sha256Hex(canonicalJson(body));

/** The parent agent signs a sub-passport with its own key (it holds the secret; Purser never derives an agent's key). */
export function signDelegation(body: SubPassportBody, parentAgent: CompositeSigner): SubPassport {
  const b = SubPassportBody.parse(body);
  if (b.issuer.key_id !== parentAgent.key_id) throw new Error("the sub-passport names another issuer key");
  return SubPassport.parse({ body: b, parent_signature: parentAgent.sign("agentDelegation", enc.encode(canonicalJson(b))) });
}

/** A link's parent, as attenuation compares it: the passport's or the parent sub-passport's mandate and scopes. */
interface Scope { mandate: Mandate; scopes?: readonly string[] | undefined }

/**
 * The first field in which `child` grants more than `parent`, or null. Absent payees or categories mean "any": a child
 * of a parent that names them must name a subset. Absent scopes mean "none": a child of a parent without scopes has none.
 */
export function widenedField(parent: Scope, child: Scope): string | null {
  const p = parent.mandate, c = child.mandate;
  if (c.currency !== p.currency) return "currency";
  if (c.per_payment_cents > p.per_payment_cents) return "per_payment_cents";
  if (c.per_day_cents > p.per_day_cents) return "per_day_cents";
  if (c.per_month_cents > p.per_month_cents) return "per_month_cents";
  if (p.payees_sha256 && (!c.payees_sha256 || !c.payees_sha256.every((x) => p.payees_sha256!.includes(x)))) return "payees_sha256";
  if (p.categories && (!c.categories || !c.categories.every((x) => p.categories!.includes(x)))) return "categories";
  if (ms(c.valid_from) < ms(p.valid_from)) return "valid_from";
  if (ms(c.valid_until) > ms(p.valid_until)) return "valid_until";
  if (child.scopes && (!parent.scopes || !child.scopes.every((x) => parent.scopes!.includes(x)))) return "scopes";
  return null;
}

/** What Purser knows of a sub-passport: registered and live, revoked (itself or by the company), or never registered. */
export type DelegationStatus = "live" | "revoked" | "unknown";
export interface ChainCheck {
  now: Date;
  /** Each link's status at Purser; absent: an offline verifier, which checks the signatures and the windows only. A callback that throws is revoked. */
  delegationStatus?: (sha256: string) => DelegationStatus;
}
export interface ChainLink { sha256: string; depth: number; body: SubPassportBody }
export interface VerifiedChain { ok: true; root_sha256: string; links: ChainLink[]; leaf: { sha256: string; agent: SubPassportBody["agent"] | PassportBody["agent"]; mandate: Mandate; scopes?: readonly string[] | undefined } }

/** The SHA-256 of each link of a chain that reads, in order, or null: so a store can look their status up first. */
export function chainShas(chain: unknown): string[] | null {
  const p = z.array(SubPassport).min(1).max(MAX_DELEGATION_DEPTH).safeParse(chain);
  return p.success ? p.data.map((l) => subPassportSha256(l.body)) : null;
}

/** A chain of sub-passports below a verified passport: every link, its signer, its scope against its parent, its window and status. */
export function verifyChain(root: { sha256: string; body: PassportBody }, chain: unknown, o: ChainCheck): VerifiedChain | Refusal {
  const now = o.now instanceof Date ? o.now.getTime() : NaN;
  if (!Number.isFinite(now)) return no("clock", "the verifier's clock is not a time");
  if (Array.isArray(chain) && chain.length > MAX_DELEGATION_DEPTH) return no("too_deep", `at most ${MAX_DELEGATION_DEPTH} delegations below the CFO's passport`);
  const p = z.array(SubPassport).min(1).safeParse(chain);
  if (!p.success) return no("chain_malformed", `the chain cannot be read: ${issues(p.error)}`);
  let parent: { sha256: string; agent: PassportBody["agent"]; mandate: Mandate; scopes?: readonly string[] | undefined } = { sha256: root.sha256, agent: root.body.agent, mandate: root.body.mandate, scopes: root.body.scopes };
  const links: ChainLink[] = [];
  for (const [i, link] of p.data.entries()) {
    const b = link.body;
    if (b.depth !== i + 1 || b.root_sha256 !== root.sha256 || b.parent_sha256 !== parent.sha256) return no("broken_link", `link ${i + 1} is not cut from the passport above it`);
    if (b.issuer.agent_id !== parent.agent.id || b.issuer.key_id !== parent.agent.key.key_id) return no("broken_link", `link ${i + 1} is not issued by the agent above it`);
    const sig = verifyComposite("agentDelegation", enc.encode(canonicalJson(b)), parent.agent.key, link.parent_signature, { ed25519: parent.agent.key.ed25519, ml_dsa_65: parent.agent.key.ml_dsa_65 });
    if (!sig.ok) return no(`delegation_${sig.code}`, `link ${i + 1}, the parent agent's signature: ${sig.why}`);
    const wide = widenedField(parent, b);
    if (wide) return no("widened", `link ${i + 1} grants more than the passport above it (${wide}): a sub-passport is only ever narrower`);
    const sha = subPassportSha256(b);
    if (now < ms(b.mandate.valid_from)) return no("not_yet_valid", `link ${i + 1} is valid from ${b.mandate.valid_from}`);
    if (now >= ms(b.mandate.valid_until)) return no("expired", `link ${i + 1} expired at ${b.mandate.valid_until}`);
    if (o.delegationStatus) {
      const st = safe<DelegationStatus>(() => o.delegationStatus!(sha), "revoked");
      if (st === "unknown") return no("not_registered", `link ${i + 1} is not registered with the company: register it first (POST /v1/agents/delegations)`);
      if (st !== "live") return no("revoked", `link ${i + 1}, or a passport above it, was revoked`);
    }
    links.push({ sha256: sha, depth: b.depth, body: b });
    parent = { sha256: sha, agent: b.agent, mandate: b.mandate, scopes: b.scopes };
  }
  return { ok: true, root_sha256: root.sha256, links, leaf: { sha256: parent.sha256, agent: parent.agent, mandate: parent.mandate, scopes: parent.scopes } };
}

/** The root passport and, when given, its chain: the agent who acts, its mandate and every link's hash. */
function verifyAll(passport: unknown, chain: unknown, o: PassportCheck & ChainCheck): (VerifiedChain & { root: PassportBody }) | Refusal {
  const v = verifyPassport(passport, o);
  if (!v.ok) return v;
  if (chain === undefined || chain === null) return { ok: true, root: v.body, root_sha256: v.sha256, links: [], leaf: { sha256: v.sha256, agent: v.body.agent, mandate: v.body.mandate, scopes: v.body.scopes } };
  const c = verifyChain({ sha256: v.sha256, body: v.body }, chain, o);
  return c.ok ? { ...c, root: v.body } : c;
}

/**
 * Purser's spend counter across a chain: in one atomic step, the nonce under the leaf (a nonce seen before is
 * replayed), and the amount added to EVERY link's day and month (root first): one link over its limit refuses the
 * whole reservation. One count across every receiver, every sub-agent and the root agent itself.
 */
export type ReserveChain = (r: { links: readonly { passport_sha256: string; per_day_cents: number; per_month_cents: number }[]; nonce: string; amount_cents: number; at: Date; request_sha256?: string; payee?: string; currency?: string }) => Reservation | Promise<Reservation>;

/** Purser's counters in one process (tests, a single receiver): a passport's own spends and its chains' on the same totals. */
export function memoryCounters() {
  const nonces = new Set<string>(), day = new Map<string, number>(), month = new Map<string, number>();
  const reserveChain: ReserveChain = (r) => {
    const leaf = r.links[r.links.length - 1];
    if (!leaf) throw new Error("a reservation names at least one passport");
    const n = `${leaf.passport_sha256}|${r.nonce}`, d = r.at.toISOString().slice(0, 10), m = r.at.toISOString().slice(0, 7);
    if (nonces.has(n)) return { result: "replayed" };
    const next = r.links.map((l) => ({ l, dd: (day.get(`${l.passport_sha256}|${d}`) ?? 0) + r.amount_cents, mm: (month.get(`${l.passport_sha256}|${m}`) ?? 0) + r.amount_cents }));
    if (next.some((x) => x.dd > x.l.per_day_cents)) return { result: "over_day" };
    if (next.some((x) => x.mm > x.l.per_month_cents)) return { result: "over_month" };
    nonces.add(n);
    for (const x of next) { day.set(`${x.l.passport_sha256}|${d}`, x.dd); month.set(`${x.l.passport_sha256}|${m}`, x.mm); }
    return { result: "reserved", left_today_cents: Math.min(...next.map((x) => x.l.per_day_cents - x.dd)), left_month_cents: Math.min(...next.map((x) => x.l.per_month_cents - x.mm)) };
  };
  return {
    reserveChain,
    /** checkSpend's Reserve for the root agent's own spends, on the same totals. */
    reserve: (r: { passport_sha256: string; nonce: string; amount_cents: number; at: Date; per_day_cents: number; per_month_cents: number }) => reserveChain({ links: [{ passport_sha256: r.passport_sha256, per_day_cents: r.per_day_cents, per_month_cents: r.per_month_cents }], nonce: r.nonce, amount_cents: r.amount_cents, at: r.at }),
  };
}

export interface ChainSpendContext extends PassportCheck, ChainCheck {
  expect: { payee: string; amount_cents: number; currency: string; checkout_session_id?: string };
  reserveChain: ReserveChain;
  windowMs?: number;
  /** Over a limit: whether the CFO approved exactly this request (asked with the ROOT passport's hash), and its nonce under the leaf. */
  cfoApproved?: CfoApproved;
}
export type ChainSpendAnswer =
  | { ok: true; decision: "within"; passport_sha256: string; root_sha256: string; chain: string[]; charge: CheckedCharge; left_today_cents: number; left_month_cents: number }
  | { ok: true; decision: "cfo_approved"; passport_sha256: string; root_sha256: string; chain: string[]; charge: CheckedCharge; left_today_cents: null; left_month_cents: null }
  | (Refusal & { ask?: string; request_sha256?: string });

/**
 * A sub-agent's spend request against its chain and what the receiver is about to charge. As checkSpend, with: the
 * request names the leaf's SHA-256 and is signed by the leaf's agent; the leaf's mandate is the one applied (it is the
 * narrowest, as every link was checked against its parent); the reservation counts against every link. Over a limit:
 * needs_cfo, and the ask goes to the CFO with the root passport's hash.
 */
export async function checkChainSpend(passport: unknown, chain: unknown, request: unknown, signature: unknown, o: ChainSpendContext): Promise<ChainSpendAnswer> {
  const v = verifyAll(passport, chain, o);
  if (!v.ok) return v;
  if (!v.links.length) return no("chain_malformed", "a chain spend names at least one sub-passport; the passport's own agent uses checkSpend");
  const r = SpendRequest.safeParse(request);
  if (!r.success) return no("request_malformed", `the request cannot be read: ${issues(r.error)}`);
  const s = SIG.safeParse(signature);
  if (!s.success) return no("request_signature", "the request carries no readable signature");
  const q = r.data, m = v.leaf.mandate, key = v.leaf.agent.key;
  if (q.passport_sha256 !== v.leaf.sha256) return no("other_passport", "the request names another passport than the chain's last link");
  const sig = verifyComposite("agentSpend", enc.encode(canonicalJson(q)), key, s.data, { ed25519: key.ed25519, ml_dsa_65: key.ml_dsa_65 });
  if (!sig.ok) return no(`request_${sig.code}`, `the agent's signature: ${sig.why}`);
  const e = o.expect;
  if (!e || q.payee !== e.payee || q.amount_cents !== e.amount_cents || q.currency !== e.currency || (q.checkout_session_id ?? null) !== (e.checkout_session_id ?? null)) return no("not_this_charge", "the request is not for what this receiver is charging (payee, amount, currency or checkout session)");
  const reqSha = sha256Hex(canonicalJson(q));
  const win = Math.min(o.windowMs ?? 5 * 60_000, 15 * 60_000);
  if (!(Math.abs(ms(q.at) - o.now.getTime()) <= win)) {
    const age = o.now.getTime() - ms(q.at);
    let late = false;
    if (o.cfoApproved && age > 0 && age <= 24 * 3_600_000) { try { late = (await o.cfoApproved.approved(reqSha, v.root_sha256)) === true; } catch { late = false; } }
    if (!late) return no("stale", "the request's time is outside the window");
  }
  if (q.currency !== m.currency) return no("currency", `the passport spends ${m.currency}, not ${q.currency}`);
  if (m.payees_sha256 && !m.payees_sha256.includes(sha256Hex(q.payee))) return no("payee_not_allowed", "the sub-passport does not list this payee");
  if (m.categories && (!q.category || !m.categories.includes(q.category))) return no("category_not_allowed", "the sub-passport does not allow this category");
  const shas = [v.root_sha256, ...v.links.map((l) => l.sha256)];
  const charge: CheckedCharge = { request_sha256: reqSha, payee: q.payee, amount_cents: q.amount_cents, currency: q.currency, nonce: q.nonce, passport_valid_until: m.valid_until, ...(q.checkout_session_id ? { checkout_session_id: q.checkout_session_id } : {}) };
  const ask = v.root.over_mandate.url;
  const over = async (reason: string): Promise<ChainSpendAnswer> => {
    let yes: boolean;
    try { yes = o.cfoApproved ? (await o.cfoApproved.approved(reqSha, v.root_sha256)) === true : false; } catch { yes = false; }
    if (!yes) return { ...no("needs_cfo", reason), ask, request_sha256: reqSha };
    let n: unknown;
    try { n = await o.cfoApproved!.reserveNonce({ passport_sha256: v.leaf.sha256, nonce: q.nonce, amount_cents: q.amount_cents, at: o.now, request_sha256: reqSha, payee: q.payee, currency: q.currency }); } catch { n = null; }
    if (n === "replayed") return no("replayed", "this request was reserved before");
    if (n === "revoked") return no("revoked", "the company revoked a passport of this chain");
    if (n !== "reserved") return no("counter_unavailable", "Purser's spend counter did not answer: nothing is accepted without it");
    return { ok: true, decision: "cfo_approved", passport_sha256: v.leaf.sha256, root_sha256: v.root_sha256, chain: shas, charge, left_today_cents: null, left_month_cents: null };
  };
  if (q.amount_cents > m.per_payment_cents) return over("over the sub-passport's limit for one payment: the CFO signs it on Purser");
  const links = [{ passport_sha256: v.root_sha256, per_day_cents: v.root.mandate.per_day_cents, per_month_cents: v.root.mandate.per_month_cents }, ...v.links.map((l) => ({ passport_sha256: l.sha256, per_day_cents: l.body.mandate.per_day_cents, per_month_cents: l.body.mandate.per_month_cents }))];
  let res: Reservation | null;
  try { res = await o.reserveChain({ links, nonce: q.nonce, amount_cents: q.amount_cents, at: o.now, request_sha256: reqSha, payee: q.payee, currency: q.currency }); } catch { res = null; }
  if (!res || typeof res !== "object") return no("counter_unavailable", "Purser's spend counter did not answer: nothing is accepted without it");
  if (res.result === "replayed") return no("replayed", "this request was reserved before");
  if (res.result === "revoked") return no("revoked", "the company revoked a passport of this chain");
  if (res.result === "over_day") return over("over a daily limit of the chain (the sub-agent's own, or a passport above it): the CFO signs it on Purser");
  if (res.result === "over_month") return over("over a monthly limit of the chain (the sub-agent's own, or a passport above it): the CFO signs it on Purser");
  if (res.result !== "reserved" || !Number.isSafeInteger(res.left_today_cents) || !Number.isSafeInteger(res.left_month_cents) || res.left_today_cents < 0 || res.left_month_cents < 0) return no("counter_unavailable", "Purser's spend counter answered something it cannot mean");
  return { ok: true, decision: "within", passport_sha256: v.leaf.sha256, root_sha256: v.root_sha256, chain: shas, charge, left_today_cents: res.left_today_cents, left_month_cents: res.left_month_cents };
}

/**
 * A chain as a receipt or KYA card shows it (passportCore.ts ChainView): the root passport (depth 0), then each link in
 * order. Throws when the links are not one chain below that root (each cut from the one above it): the caller reads them
 * from the company's own rows, so a broken chain there is a fault, never shown.
 */
export function chainView(root: { sha256: string; agent_id: string }, links: readonly { sha256: string; body: SubPassportBody }[]): ChainView {
  let parent = root.sha256;
  for (const [i, l] of links.entries()) {
    if (l.body.depth !== i + 1 || l.body.root_sha256 !== root.sha256 || l.body.parent_sha256 !== parent || subPassportSha256(l.body) !== l.sha256) throw new Error(`link ${i + 1} is not cut from the passport above it`);
    parent = l.sha256;
  }
  return ChainView.parse([{ depth: 0, sha256: root.sha256, agent_id: root.agent_id }, ...links.map((l) => ({ depth: l.body.depth, sha256: l.sha256, agent_id: l.body.agent.id }))]);
}

/**
 * Know Your Agent for a sub-agent (20 Dec 2026): the card the company signs for a sub-passport, as kyaCard is for a
 * passport. The owner is the root passport's company; the agent, limits and validity are the sub-passport's own (the
 * narrowest of the chain); the chain, root to this link, is part of what is signed. Its status is the chain's: revoked
 * when it or any passport above it is, expired when its window (never wider than its parent's) has ended.
 */
export function subKyaCard(root: { sha256: string; body: PassportBody }, links: readonly { sha256: string; body: SubPassportBody }[], status: "active" | "revoked" | "expired", record: TrackRecord, at: string, company: CompositeSigner) {
  const leaf = links[links.length - 1];
  if (!leaf) throw new Error("a sub-agent's card names at least one sub-passport");
  if (root.body.company.key.key_id !== company.key_id) throw new Error("the passport names another company key");
  const chain = chainView({ sha256: root.sha256, agent_id: root.body.agent.id }, links);
  const m = leaf.body.mandate;
  return signKya(KyaBody.parse({ schema: "purser.agent-kya/v1", agent: { id: leaf.body.agent.id, name: leaf.body.agent.name, key_id: leaf.body.agent.key.key_id },
    owner: { company: root.body.company.name, company_key_id: root.body.company.key.key_id },
    passport: { sha256: leaf.sha256, status, currency: m.currency, per_payment_cents: m.per_payment_cents, valid_until: m.valid_until }, record,
    approvals: "above the passport, the CFO signs the exact terms with a passkey", at, chain }), company);
}

export const ActionRequest = z.object({
  schema: z.literal("purser.agent-action/v1"),
  /** The acting agent's passport: the root's, or the chain's last link. */
  passport_sha256: HEX64,
  scope: SCOPE,
  /** What it acts on, as the receiver names it (an invoice id, a folder): data, never an instruction. */
  resource: z.string().min(1).max(200).optional(),
  nonce: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/),
  at: ISO,
}).strict();
export type ActionRequest = z.infer<typeof ActionRequest>;

/** The agent signs an action request with its own key. */
export function signAction(req: ActionRequest, agent: CompositeSigner): { request: ActionRequest; signature: CompositeSignature } {
  const r = ActionRequest.parse(req);
  return { request: r, signature: agent.sign("agentAction", enc.encode(canonicalJson(r))) };
}

export interface ActionContext extends PassportCheck, ChainCheck {
  /** What the receiver is about to let the agent do: the request must be exactly this. */
  expect: { scope: string; resource?: string };
  windowMs?: number;
}
export type ActionAnswer =
  | { ok: true; decision: "allowed"; scope: string; resource?: string; agent: { id: string; name: string; key_id: string }; passport_sha256: string; root_sha256: string; chain: string[]; valid_until: string; request_sha256: string; approves_payment: false }
  | Refusal;

/**
 * Whether an agent holds a non-money action scope, from its own signed request: the passport (and chain) verify, the
 * request is the agent's, for exactly what the receiver asks, within the window, and the scope is the acting passport's.
 * It never approves a payment (approves_payment: false): money goes through checkSpend and, above it, the CFO's passkey.
 * Nothing is reserved: a receiver that must see a request once keeps its request_sha256.
 */
export function checkAction(passport: unknown, chain: unknown, request: unknown, signature: unknown, o: ActionContext): ActionAnswer {
  const v = verifyAll(passport, chain, o);
  if (!v.ok) return v;
  const r = ActionRequest.safeParse(request);
  if (!r.success) return no("request_malformed", `the request cannot be read: ${issues(r.error)}`);
  const s = SIG.safeParse(signature);
  if (!s.success) return no("request_signature", "the request carries no readable signature");
  const q = r.data, key = v.leaf.agent.key;
  if (q.passport_sha256 !== v.leaf.sha256) return no("other_passport", "the request names another passport than the acting agent's");
  const sig = verifyComposite("agentAction", enc.encode(canonicalJson(q)), key, s.data, { ed25519: key.ed25519, ml_dsa_65: key.ml_dsa_65 });
  if (!sig.ok) return no(`request_${sig.code}`, `the agent's signature: ${sig.why}`);
  const e = o.expect;
  if (!e || q.scope !== e.scope || (q.resource ?? null) !== (e.resource ?? null)) return no("not_this_action", "the request is not for what this receiver is about to allow (scope or resource)");
  const win = Math.min(o.windowMs ?? 5 * 60_000, 15 * 60_000);
  if (!(Math.abs(ms(q.at) - o.now.getTime()) <= win)) return no("stale", "the request's time is outside the window");
  if (!v.leaf.scopes?.length) return no("no_scopes", "this passport grants no action scopes");
  if (!v.leaf.scopes.includes(q.scope)) return no("scope_not_granted", `this passport does not grant ${q.scope}`);
  return { ok: true, decision: "allowed", scope: q.scope, ...(q.resource ? { resource: q.resource } : {}), agent: { id: v.leaf.agent.id, name: v.leaf.agent.name, key_id: key.key_id },
    passport_sha256: v.leaf.sha256, root_sha256: v.root_sha256, chain: [v.root_sha256, ...v.links.map((l) => l.sha256)], valid_until: v.leaf.mandate.valid_until, request_sha256: sha256Hex(canonicalJson(q)), approves_payment: false };
}
