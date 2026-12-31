// Headless Purser in the cloud (docs/headless.md): asks from an AI (MCP, POST /v1/headless/asks, POST /v1/talk), a
// chat (Slack, Teams), an e-mail or an ACP checkout. An ask is a pending row with exact terms and their SHA-256 and a
// signing link for the CFO's app; nothing else happens when one is made.
//
// What makes it real is the signed-in CFO: fileAsk turns a waiting ask into the company engine's own proposal (an
// invoice's payment, the emergency stop, a limit as a policy change), and the CFO approves THAT with the passkey over
// its exact terms through the existing approval route (POST /v1/engine/proposals/{id}/approve, the /approve/{id}
// screen). No ask, model, chat message, key or tool approves (invariant 1). Every row is read and written through the
// tenant-scoped data layer (invariant 4); every term is parsed with zod (invariant 6); nothing secret is stored. The
// terms and their hash stand sealed in the database (24 Dec 2026, ../sealedContent.ts): a supplier's bank account may be
// among them, and could be guessed back from a readable hash. An ask that does not open is listed as such, can be
// rejected, and is never filed.
//
// While only the key is away nothing new is asked or filed either (KEY_AWAY), but for one thing: the stop of the agents
// needs no key. It is then kept as a fixed text (./stopAsk.ts), and one that waited already is filed as the stop it is.

import { randomBytes } from "node:crypto";
import { ASK_KINDS, ASK_SOURCES, askTermsSha256, parseTerms, type AskKind, type AskSource } from "../../../src/headless/terms.js";
import { whyNotProposed } from "../a2aCorrections.js";
import { withinRate, type Caller } from "../auth.js";
import type { EngineApi } from "../engine/api.js";
import type { Sql } from "../store.js";
import { requireOwnInvoicesOpen } from "../pilotAgreement.js";
import { keyIsAway } from "../sealedFields.js";
import { DekUnavailable } from "../tenantDek.js";
import { TenantDb } from "../tenant.js";
import { CustomerKeyUnavailable } from "../tenantKeys.js";
import { stopTerms } from "./stopAsk.js";

/** How long an ask waits for the CFO before it lapses (nothing happens when it does). */
export const ASK_DAYS = 7;
/** Asks a minute per key, token or channel, and an hour per company: past either, nothing is written (429). */
export const ASKS_PER_MINUTE = 30;
export const ASKS_PER_HOUR_PER_COMPANY = 300;

export class HeadlessRefused extends Error {
  /** retryAfter: how many seconds until a refused request may be sent again (a 429's Retry-After). */
  constructor(readonly status: number, readonly code: string, message: string, readonly retryAfter = 60) { super(message); }
}

export interface AskRow {
  id: string; kind: AskKind; source: AskSource; terms_json: string; terms_sha256: string; status: "waiting" | "filed" | "rejected"; proposed_by: string;
  proposed_at: string; expires_at: string; filed_by: string | null; filed_at: string | null; engine_proposal_id: string | null; decided_by: string | null; decided_at: string | null;
}

/** An ask opened: its terms and their hash, both null when either does not open here (reported, ../sealedContent.ts); key_away: only the key is away. */
export type OpenedAsk = Omit<AskRow, "terms_json" | "terms_sha256"> & { terms_json: string | null; terms_sha256: string | null; key_away?: true };

/** The codes of a refusal because the key to the company's papers is away: a chat says it, and nothing was asked. */
export const KEY_AWAY = ["customer_key_unavailable", "sealing_key_unavailable"] as const;
export const isKeyAwayRefusal = (e: unknown): e is HeadlessRefused => e instanceof HeadlessRefused && (KEY_AWAY as readonly string[]).includes(e.code);

export const askIdOk = (id: string): boolean => /^hk_[0-9a-f]{32}$/.test(id);
const statusOf = (r: Pick<AskRow, "status" | "expires_at">, now: Date): string => (r.status === "waiting" && Date.parse(r.expires_at) <= now.getTime() ? "expired" : r.status);

/** The CFO app's page for one ask: the exact terms and their hash, then the Face ID step on the engine's proposal. */
export const signingLink = (origin: string, id: string): string => `${origin}/app#ask/${id}`;

/**
 * What was filed where it is not what was asked: a stop filed while its terms were locked away is the stop of all agents
 * (fileAsk), also when it named one. With its terms read, fileAsk files no ask for one agent, so a filed one is that.
 */
export const filedAs = (r: Pick<OpenedAsk, "kind" | "status" | "terms_json">): { filed_as?: { agent: "all" } } =>
  (r.kind === "pause_agent" && r.status === "filed" && r.terms_json !== null && (JSON.parse(r.terms_json) as { agent?: unknown }).agent !== "all" ? { filed_as: { agent: "all" } } : {});

/** What an ask shows: its terms and their hash, where it came from, where it stands, and the CFO's next step. Never a challenge. */
export function askView<T extends OpenedAsk>(r: T, origin: string, now: Date) {
  return {
    id: r.id, kind: r.kind, source: r.source, status: statusOf(r, now), terms: r.terms_json === null ? null : JSON.parse(r.terms_json) as unknown, terms_sha256: r.terms_sha256 as T["terms_sha256"], ...(r.terms_json === null ? { does_not_open: true as const } : {}), ...(r.key_away ? { key_away: true as const } : {}), ...filedAs(r),
    proposed_by: r.proposed_by, proposed_at: r.proposed_at, expires_at: r.expires_at, filed_at: r.filed_at, engine_proposal_id: r.engine_proposal_id,
    decided_at: r.decided_at, signing_link: signingLink(origin, r.id), approve_link: r.engine_proposal_id ? `${origin}/approve/${encodeURIComponent(r.engine_proposal_id)}` : null,
    executed: false as const, money: "test money only (Airwallex sandbox, Alta testnet)",
  };
}

/** What an ask of each standing waits for, in words for the person the agent tells. */
const ASK_WORDS: Record<string, string> = { waiting: "Waiting for a person to file it", filed: "Filed: the CFO decides", rejected: "Rejected; nothing was paid", expired: "Expired; nothing was paid" };
/** Where a filed payment stands, as the engine says now: the code and its words. Only `paid` is money that left (test money). */
export const PAYMENT_WORDS = {
  waiting_for_cfo: "Waiting for the CFO's Face ID", being_paid: "Signed, being paid", paid: "Paid (test money)", rejected: "Rejected; nothing was paid", expired: "Expired; nothing was paid",
  cancelled: "Cancelled; nothing was paid on this request", failed: "The payment failed; a person looks at it", unknown: "Not known now, ask again",
} as const;
const MAY_BE_PAID = "A payment may already be out: it may have been paid. A person looks at the bank before it is paid any other way";
export type PaymentStatus = keyof typeof PAYMENT_WORDS;
export interface AskPayment { proposal_id: string; status: PaymentStatus; status_words: string; /** null: not known now, which never means "not paid". */ paid: boolean | null; checked_at: string }

/**
 * One ask with where its payment stands (24 Dec 2026), read from this company's own engine now; null before a person
 * filed it, and for an ask that pays nothing. Paid only when the engine holds both the proposal as executed and the
 * invoice as paid. One that was signed and cancelled, or replaced, is "cancelled" only once the engine gave its invoice
 * back (src/ap/pay.ts syncPayments does so only when no payout of it can still be live); before that nobody knows, so it is
 * "unknown". An engine that cannot be read is "unknown", never "not paid". The list of asks does not ask the engine.
 */
export async function askNow(r: Parameters<typeof askView>[0], origin: string, now: Date, engine: EngineApi | null) {
  const view = askView(r, origin, now);
  let payment: AskPayment | null = null;
  if (r.kind === "payment" && r.engine_proposal_id) {
    let status: PaymentStatus = "unknown", lost = false;
    try {
      const invoiceId = (JSON.parse(r.terms_json ?? "{}") as { invoice_id?: unknown }).invoice_id;
      const p = engine ? await engine.proposal(r.engine_proposal_id) : null, pay = async () => (typeof invoiceId === "string" ? engine!.invoice(invoiceId) : null);
      // The engine's own word goes before the status: its answer was lost, or the bank holds something else under it. Whatever the status says, it may have been paid.
      lost = p?.again?.state === "unknown" || p?.again?.state === "mismatch";
      if (lost) status = "unknown";
      else if (p?.again?.state === "at_bank") status = "being_paid";
      else if (p?.status === "PENDING_APPROVAL") status = "waiting_for_cfo";
      else if (p?.status === "APPROVED" || p?.status === "EXECUTING") status = "being_paid";
      else if (p?.status === "REJECTED") status = "rejected";
      else if (p?.status === "EXPIRED") status = "expired";
      else if (p?.status === "FAILED") status = "failed";
      else if (p?.status === "EXECUTED") status = (await pay())?.status === "paid" ? "paid" : "being_paid";
      else if (p?.status === "NEEDS_REAPPROVAL" || p?.status === "SUPERSEDED") {
        const v = await pay();
        if (v && v.proposal?.id !== r.engine_proposal_id) status = "cancelled";
        else if (v?.status === "paid") status = "paid";
      }
    } catch { status = "unknown"; }
    payment = { proposal_id: r.engine_proposal_id, status, status_words: lost ? MAY_BE_PAID : PAYMENT_WORDS[status], paid: status === "unknown" ? null : status === "paid", checked_at: now.toISOString() };
  }
  return { ...view, status_words: payment?.status_words ?? ASK_WORDS[view.status] ?? view.status, payment };
}

/** Who made an ask, for its row and its rate bucket: a key's or token's id, a person, or a channel's verified sender. */
export const proposerOf = (caller: Caller | null, channel?: string): string => (caller ? `${caller.kind}:${caller.principal}` : `channel:${channel ?? "unknown"}`).slice(0, 120);

/**
 * Whether an ask brings in what an invoice of the company's own says: its extracted terms, a merchant's checkout, or a
 * new supplier with its bank account. A payment by the id of an invoice already here, a limit, a rule and the stop do not.
 */
export const bringsOwnInvoice = (kind: AskKind, terms: Record<string, unknown>): boolean => kind === "supplier" || (kind === "payment" && typeof terms.invoice_id !== "string");

/**
 * A new ask: its terms parsed for its kind, hashed, stored waiting with its expiry; nothing else. Rate-limited per
 * proposer and per company (429, nothing written). Terms from the company's own invoice are a way in like an upload: 403
 * (PilotRefused) until its agreement is recorded (../pilotAgreement.ts). While the key to the company's papers is away: 409 and
 * nothing is stored, but for a stop, kept with a fixed reason. The answer carries the signing link and says nothing executed.
 */
export async function createAsk(sql: Sql, a: { tenantId: string; kind: AskKind; terms: unknown; source: AskSource; by: string; now: Date; origin: string }) {
  if (!(ASK_KINDS as readonly string[]).includes(a.kind)) throw new HeadlessRefused(400, "bad_kind", `an ask is one of ${ASK_KINDS.join(", ")}`);
  if (!(ASK_SOURCES as readonly string[]).includes(a.source)) throw new HeadlessRefused(400, "bad_source", "unknown channel");
  let terms: Record<string, unknown>;
  try { terms = parseTerms(a.kind, a.terms); } catch (e) { throw new HeadlessRefused(400, "invalid_terms", e instanceof Error ? e.message : "the terms do not fit"); }
  if (!(await withinRate(sql, `headless:${a.tenantId}:${a.by}`, a.now, { windowSec: 60, max: ASKS_PER_MINUTE }))) throw new HeadlessRefused(429, "rate_limited", `at most ${ASKS_PER_MINUTE} asks a minute from one key or channel; nothing was proposed`, 60 - (Math.floor(a.now.getTime() / 1000) % 60));
  if (!(await withinRate(sql, `headless-co:${a.tenantId}`, a.now, { windowSec: 3600, max: ASKS_PER_HOUR_PER_COMPANY }))) throw new HeadlessRefused(429, "rate_limited", `at most ${ASKS_PER_HOUR_PER_COMPANY} asks an hour for one company; nothing was proposed`, 3600 - (Math.floor(a.now.getTime() / 1000) % 3600));
  if (bringsOwnInvoice(a.kind, terms)) await requireOwnInvoicesOpen(sql, a.tenantId, a.now);
  const db = new TenantDb(sql, a.tenantId);
  let row: AskRow = {
    id: `hk_${randomBytes(16).toString("hex")}`, kind: a.kind, source: a.source, terms_json: JSON.stringify(terms), terms_sha256: askTermsSha256(a.kind, terms), status: "waiting",
    proposed_by: a.by, proposed_at: a.now.toISOString(), expires_at: new Date(a.now.getTime() + ASK_DAYS * 86_400_000).toISOString(),
    filed_by: null, filed_at: null, engine_proposal_id: null, decided_by: null, decided_at: null,
  };
  let stored: { terms_json: string; terms_sha256: string };
  try {
    stored = { terms_json: await db.sealPaper("headless_asks", "terms_json", row.id, row.terms_json), terms_sha256: await db.sealPaper("headless_asks", "terms_sha256", row.id, row.terms_sha256) };
  } catch (e) {
    if (!keyIsAway(e) && !(e instanceof DekUnavailable)) throw e;
    if (a.kind !== "pause_agent") {
      const own = e instanceof CustomerKeyUnavailable;
      throw new HeadlessRefused(409, own ? "customer_key_unavailable" : "sealing_key_unavailable", `Nothing was asked and nothing was stored: ${own ? "your company's own key refuses Purser now" : "the key to this company's papers is not available now"}, and an ask is only kept encrypted. Ask again once the key is back. Stopping the agents works without it.`);
    }
    terms = stopTerms(terms);
    stored = { terms_json: JSON.stringify(terms), terms_sha256: askTermsSha256(a.kind, terms) };
    row = { ...row, ...stored };
  }
  await db.apply([db.insert("headless_asks", { ...row, ...stored })]);
  return askView(row, a.origin, a.now);
}

export async function listAsks(db: TenantDb, origin: string, now: Date, status?: string) {
  const rows = await db.select<AskRow>("headless_asks", {}, { order: ["proposed_at"], desc: true, limit: 200 });
  const wanted = rows.filter((r) => !status || statusOf(r, now) === status);
  return (await openAsks(db, wanted)).map((r) => askView(r, origin, now));
}

/** The rows with their terms and hash opened: one of which either does not open has neither. */
export async function openAsks(db: TenantDb, rows: AskRow[]): Promise<OpenedAsk[]> {
  const terms = await db.openPapersEach("headless_asks", "terms_json", rows.map((r) => ({ id: r.id, v: r.terms_json })));
  const shas = await db.openPapersEach("headless_asks", "terms_sha256", rows.map((r) => ({ id: r.id, v: r.terms_sha256 })));
  return rows.map((r, i) => {
    const t = terms[i]!, s = shas[i]!;
    if (t.text !== null && s.text !== null) return { ...r, terms_json: t.text, terms_sha256: s.text };
    // Away only when nothing of it is broken: whatever did not open waits for the key.
    const away = (t.text !== null || t.away) && (s.text !== null || s.away);
    return { ...r, terms_json: null, terms_sha256: null, ...(away ? { key_away: true as const } : {}) };
  });
}

/** The newest waiting asks without their terms, for a chat: nothing is opened. */
export async function waitingAsks(db: TenantDb, origin: string, now: Date, most: number) {
  const rows = await db.select<AskRow>("headless_asks", { status: "waiting" }, { order: ["proposed_at"], desc: true, limit: 200 });
  return rows.filter((r) => statusOf(r, now) === "waiting").slice(0, most).map((r) => ({ id: r.id, kind: r.kind, source: r.source, signing_link: signingLink(origin, r.id) }));
}

/** The ask as stored, its terms still sealed. */
async function storedAsk(db: TenantDb, id: string): Promise<AskRow> {
  if (!askIdOk(id)) throw new HeadlessRefused(404, "not_found", "no such ask");
  const r = await db.one<AskRow>("headless_asks", { id });
  if (!r) throw new HeadlessRefused(404, "not_found", "no such ask");
  return r;
}

/** One ask with its terms; refused when they do not open: nobody reads or files terms Purser cannot show. */
export async function oneAsk(db: TenantDb, id: string): Promise<AskRow> {
  const o = await askOrStop(db, id);
  if (o.terms_json === null) throw new HeadlessRefused(409, "ask_key_away", AWAY_WHY);
  return o;
}

const AWAY_WHY = "the key to this company's papers is not available now, so this ask's terms cannot be shown and it cannot be filed; it can be once the key is back";

/** The same, but a stop whose terms wait for a key that is only away comes without them: it asks to stop, and that needs no key. */
export async function askOrStop(db: TenantDb, id: string): Promise<AskRow | (Omit<AskRow, "terms_json" | "terms_sha256"> & { terms_json: null; terms_sha256: null; key_away: true })> {
  const r = await storedAsk(db, id);
  const [o] = await openAsks(db, [r]);
  if (o!.terms_json !== null && o!.terms_sha256 !== null) return { ...o!, terms_json: o!.terms_json, terms_sha256: o!.terms_sha256 };
  if (o!.key_away && r.kind === "pause_agent") return { ...r, terms_json: null, terms_sha256: null, key_away: true };
  if (o!.key_away) throw new HeadlessRefused(409, "ask_key_away", AWAY_WHY);
  throw new HeadlessRefused(409, "ask_does_not_open", "this ask's terms do not open with the keys in use: they are not shown and it cannot be filed; it can be rejected, and asked again");
}

/** Only the CFO (or an owner of a company with no CFO: the approve scope), signed in with a passkey session; never a key. */
function approver(caller: Caller | null, what: string): Caller & { user: string } {
  if (!caller || caller.kind !== "session" || !caller.user) throw new HeadlessRefused(403, "session_only", `${what} is the signed-in CFO's; an API key, a token, a chat or a model cannot`);
  if (!caller.scopes.has("approve")) throw new HeadlessRefused(403, "cfo_only", `${what} is the CFO's (or an owner's, in a company with no CFO)`);
  return caller as Caller & { user: string };
}

/** beforePay: the same gates as the console's Pay (cloud/src/engine/routes.ts): Sentinel Guard (a paused payer, a hold)
 * and a pilot company's test-money caps; throws with the reason, and nothing is filed. */
export interface FileEnv { engine?: (tenantId: string) => EngineApi; freshPasskey: () => Promise<boolean>; displayName: string; stopped: () => Promise<string | null>; beforePay: (totals: string[]) => Promise<void> }

/**
 * The CFO files a waiting ask into the company's engine, where it becomes the engine's own proposal: an invoice's
 * payment (as the console's Pay), the emergency stop (stop all agents), or a limit as a policy change. The answer is
 * that proposal (its terms' hash, never a passkey's means) and the approval screen's link: nothing is approved here.
 * Refused, with why, for what the engine does not take from an ask (a payment from terms with no invoice Purser has
 * read, a new supplier, one agent's pause, a rule the grammar did not map); those stay waiting for a person. A stop whose
 * terms wait for a key that is away is filed as what this engine knows a stop to be: all agents. The CFO reads that, and
 * signs it or not.
 */
export async function fileAsk(sql: Sql, caller: Caller | null, id: string, now: Date, origin: string, f: FileEnv) {
  // Filing is the CFO's (the route needs the approve scope); the owner's decision, 13 Dec 2026: only the CFO approves.
  const who = approver(caller, "filing an ask for approval");
  const db = new TenantDb(sql, who.tenantId);
  const r = await askOrStop(db, id);
  const st = statusOf(r, now);
  if (st !== "waiting") throw new HeadlessRefused(409, st === "expired" ? "expired" : "decided", `this ask is ${st}`);
  if (!f.engine) throw new HeadlessRefused(409, "runner_only", "this company's payments are filed on its own computer (its runner), not in the cloud; nothing was filed");
  const e = f.engine(who.tenantId);
  const locked = r.terms_json === null;
  const terms = locked ? { agent: "all" } : JSON.parse(r.terms_json!) as Record<string, unknown>;
  // The terms filed are the terms asked: a row whose terms no longer give its own fingerprint is filed by nobody.
  if (!locked && askTermsSha256(r.kind, terms) !== r.terms_sha256) throw new HeadlessRefused(409, "ask_altered", "this ask's terms are not the ones that were asked (their SHA-256 differs): it cannot be filed; it can be rejected, and asked again");
  let proposal: { id: string; terms_sha256: string; status: string } | null = null;
  const no = (code: string, why: string): never => { throw new HeadlessRefused(409, code, why); };
  if (r.kind === "payment") {
    if (terms.acp) no("acp_not_payable", "an ACP checkout is a proposal source only: Purser holds no delegated payment token and pays suppliers against invoices it has read; the CFO sees the checkout here, and a person completes it with the merchant");
    if (typeof terms.invoice_id !== "string") no("needs_invoice", "Purser pays a supplier only against an invoice it has read and checked: send the invoice to the company's Purser inbox (e-mail in) or upload it, then pay that invoice; these extracted terms stay as the AI sent them");
    const stop = await f.stopped();
    if (stop) no("emergency_stop", stop);
    const inv = await e.invoice(terms.invoice_id as string);
    if (!inv) no("no_invoice", "no such invoice in this company's engine");
    await f.beforePay([inv!.total]);
    // Its own supplier says this invoice is wrong (../a2aCorrections.ts): a person decides first.
    const corrected = await whyNotProposed(db, e, now, [inv!.id]);
    if (corrected) no("correction_open", corrected);
    // An AI's ask is outside (claims review, 22 Dec 2026): filed for the CFO's Face ID, never paid alone, whatever the
    // limit; the ask's id is recorded as who asked.
    const out = await e.propose(terms.invoice_id as string, { channel: "ask", key_id: id });
    if (!out.ok) no("engine_refused", `the engine did not file it: ${out.reason}`);
    proposal = out.ok ? out.proposal : null;
  } else if (r.kind === "pause_agent") {
    if (terms.agent !== "all") no("one_agent", "the cloud engine stops all agents at once (the emergency stop); one agent's pause is set in the console's agent settings");
    const out = await e.emergencyStop(true, f.displayName, who.user);
    if (!out.ok) no("engine_refused", out.reason);
    proposal = out.ok ? out.proposal : null;
  } else if (r.kind === "limit_change" || r.kind === "rule") {
    const draft = r.kind === "rule" ? (terms.draft as { kind: string; key?: string; to?: string }) : { kind: "limit", key: terms.key as string, to: terms.to as string };
    if (draft.kind !== "limit") no("unmapped_rule", "this rule did not map to a limit Purser knows; write it in the console's Security settings");
    const out = await e.changeSecurity([{ key: draft.key!, to: draft.to! }], { by: f.displayName, byId: who.user, freshPasskey: await f.freshPasskey() });
    if (!out.ok) no(out.code === "fresh_passkey_required" ? "fresh_passkey" : "engine_refused", out.reason);
    if (out.ok && !out.proposal) {
      // A tightening applies at once in the engine (the stricter limit stands; audited there). Recorded as filed.
      await db.change(db.update("headless_asks", { id, status: "waiting" }, { status: "filed", filed_by: who.user, filed_at: now.toISOString() }));
      return { ask: askView({ ...r, status: "filed", filed_by: who.user, filed_at: now.toISOString() }, origin, now), proposal: null, applied: out.applied, note: "a stricter limit applies at once; nothing loosened, nothing to sign" };
    }
    proposal = out.ok ? out.proposal : null;
  } else {
    no("person_only", "a new supplier is added by a person in the console, after the bank details are confirmed on a call to a number already on file; Purser never adds one from an AI's or a chat's word");
  }
  const p = proposal!;
  const n = await db.change(db.update("headless_asks", { id, status: "waiting" }, { status: "filed", filed_by: who.user, filed_at: now.toISOString(), engine_proposal_id: p.id }));
  if (n !== 1) no("decided", "this ask was filed or rejected by someone else meanwhile");
  const after = { ...r, status: "filed" as const, filed_by: who.user, filed_at: now.toISOString(), engine_proposal_id: p.id };
  return { ask: askView(after, origin, now), proposal: { id: p.id, status: p.status, terms_sha256: p.terms_sha256 }, approve_link: `${origin}/approve/${encodeURIComponent(p.id)}`,
    ...(locked ? { note: "the key to this company's papers is away, so the words of this ask are not shown; what is filed is the stop of all agents, and only that is signed" } : {}),
    next: "Approve these exact terms with Face ID on the approval screen; nothing is paid or changed until then." };
}

export async function rejectAsk(sql: Sql, caller: Caller | null, id: string, now: Date, origin: string) {
  const who = approver(caller, "rejecting an ask");
  const db = new TenantDb(sql, who.tenantId);
  const [r] = await openAsks(db, [await storedAsk(db, id)]);
  const n = await db.change(db.update("headless_asks", { id, status: "waiting" }, { status: "rejected", decided_by: who.user, decided_at: now.toISOString() }));
  if (n !== 1) throw new HeadlessRefused(409, "decided", "no waiting ask with that id");
  return { ask: askView({ ...r!, status: "rejected", decided_by: who.user, decided_at: now.toISOString() }, origin, now) };
}

/** What waits for the CFO, counted: the asks and the engine's own proposals waiting for a passkey. No amounts. */
export async function waitingCount(db: TenantDb, now: Date, engine?: EngineApi | null): Promise<{ asks: number; proposals: number; total: number }> {
  const asks = (await db.select<AskRow>("headless_asks", { status: "waiting" }, { limit: 500 })).filter((r) => Date.parse(r.expires_at) > now.getTime()).length;
  let proposals = 0;
  if (engine) {
    try { proposals = (await engine.invoices()).filter((i) => i.proposal?.status === "PENDING_APPROVAL").length; } catch { proposals = 0; }
  }
  return { asks, proposals, total: asks + proposals };
}
