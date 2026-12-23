// /try/negotiate's one route (15 Nov), behind the visitor's session like the demo's other engine routes, added to the
// route table by one line in cloud/src/app.ts and listed in ./gate.ts's TRY_ROUTES:
//   POST /v1/try/negotiate   Purser's Sourcing agent and a simulated supplier's agent (both Claude) negotiate an
//       early-payment discount on Bergtex's test invoice, 2 to 4 turns, every turn through the rails
//       (src/negotiate/rails.ts). Answers the turns, the agreement, its canonical JSON and SHA-256, and the invoice the
//       engine files for the agreed terms (POST /v1/engine/compose), which the visitor then signs as on /try.
// /try's caps hold: the company was started under the per-address start limits; Claude runs only under the switch
// `claude` (the kill switch) and one reservation against the caps (cloud/src/engine/spend.ts), which every turn's worst
// case must fit; at most MAX_TURNS turns of TURN_MAX_TOKENS each; NEGOTIATIONS_PER_COMPANY a company. Claude off,
// capped or failing: the recorded negotiation, labelled as such, never a fake live one.
import { bump } from "../auth.js";
import type { CappedReason, Reservation } from "../../../src/engine/budget.js";
import { actionBudget, claudeSpeak, type Budget } from "../../../src/negotiate/claude.js";
import { d1Spend } from "../engine/spend.js";
import type { Sql } from "../store.js";
import { readSwitches } from "./switches.js";
import { companyClaudeOff } from "../pilotReads.js";
import { isPilotFive, trialSwitches } from "./pilotFiveCompany.js";
import { z } from "zod";
import { negotiate, recordedNegotiation, sceneFromInvoice, sceneOf, type BestOffer, type Negotiation, type Speak, type Turn } from "../../../src/negotiate/negotiate.js";
import type { Scene } from "../../../src/negotiate/rails.js";
import { agreedInvoiceNo, agreementSha256, boundsOf, canonicalAgreement, cents, money, normIban, policyOf, type Agreement } from "../../../src/negotiate/rails.js";
import { chainProblem, offerSha256, type AgentKey, type SignedOffer } from "../../../src/negotiate/offers.js";
import { supplierKey } from "../../../src/config/trySample.js";
import type { EngineKit, EngineRoute } from "../engine/routes.js";
import type { TryEngineCtx } from "./engineRoutes.js";
import { isTryTenant, tryScopes, TryRefused } from "./start.js";

/** Per test company, over its whole life. */
export const NEGOTIATIONS_PER_COMPANY = 3;

/** Claude for one company's negotiation: a reservation under /try's caps, and the turns spending from its budget. */
export interface NegotiateClaude {
  reserve(): Promise<{ ok: true; reservation: Reservation } | { ok: false; reason: CappedReason }>;
  speak(budget: Budget): Speak;
}

/**
 * The Worker's Claude for negotiations (cloud/src/worker.ts): only with ENGINE_CLAUDE "on" and the demo's capped key,
 * the same two the engine's Claude needs (cloud/src/engine/tryClaude.ts). The caps and the kill switch are /try's own:
 * the switch `claude`, cap_action_micros and the company's, address's, pool's and all-time caps (./switches.ts). A
 * switch table that cannot be read keeps Claude off (fail closed), as a missing row does.
 */
export function negotiateClaudeOf(sql: Sql, engineClaude: string | undefined, key: string | undefined, fetcher?: typeof fetch, base?: string): ((tenantId: string) => NegotiateClaude | undefined) | undefined {
  if (engineClaude !== "on" || !key) return undefined;
  return (tenantId) => ({
    reserve: async () => {
      const switches = await readSwitches(sql).catch(() => ({}));
      const scope = await tryScopes(sql, tenantId).catch(() => null);
      // A trial (./pilotFive.ts; re-review, 21 Dec 2026): its own pool and caps, and no Claude at all once its visitor
      // chose "Read without AI". A row that cannot be read: no Claude (the recorded negotiation, labelled).
      let trial: boolean;
      try { trial = await isPilotFive(sql, tenantId); } catch { return { ok: false as const, reason: "company_off" as const }; }
      if (trial) {
        if (await companyClaudeOff(sql, tenantId)) return { ok: false as const, reason: "company_off" as const };
        return d1Spend(sql, trialSwitches(switches), { tenantId, pool: "trial", address: scope?.addr ?? null }).reserve();
      }
      return d1Spend(sql, switches, { tenantId, pool: scope?.pool ?? "smoke", address: scope?.addr ?? null }).reserve();
    },
    // The company's own choice again before every turn, and before a retry (src/lib/aiChain.ts), as the engine's Claude.
    speak: (budget) => claudeSpeak(key, budget, fetcher, undefined, base, async () => ((await companyClaudeOff(sql, tenantId)) ? "company_off" : null)),
  });
}

/** What the route needs of the request's context: /try's engine context, and Claude for the company when it is set up. */
export interface NegotiateCtx extends TryEngineCtx { env: TryEngineCtx["env"] & { negotiateClaude?: (tenantId: string) => NegotiateClaude | undefined; waitUntil?: (p: Promise<unknown>) => void } }

/** Why the recorded negotiation is shown, in words a visitor reads. */
export function reasonWords(reason: CappedReason | "not_set_up" | "failed", detail?: string): string {
  switch (reason) {
    case "switch_off": return "Claude is switched off on the demo right now.";
    case "company_off": return "This company reads without AI, so the recorded negotiation is shown.";
    case "no_key": case "not_set_up": return "Claude is not set up on this deployment.";
    case "busy": return "Claude is busy with other visitors right now.";
    case "failed": return `Claude stopped answering mid-negotiation (${detail ?? "no answer"}).`;
    default: return "The demo's Claude spending cap is reached for now.";
  }
}

export const NEGOTIATE_ROUTE = "POST /v1/try/negotiate";
const Body = z.object({ invoice_id: z.string().min(1).max(80).optional() }).strict();
const Str = (max: number) => z.string().max(max);
// An agent's offer key: Ed25519 alone (before 4 Dec) or hybrid, with its suite, company and ML-DSA public key (an
// ML-DSA-87 key is 3,456 base64url characters). The filing below requires hybrid keys of this company.
const Key = z.object({ agent: Str(40), key_id: Str(40), public_key: Str(200), label: Str(200), suite: Str(80).optional(), tenant: Str(80).optional(), pq_public_key: Str(3_500).optional() }).strict();
const SigCommon = { agent: Str(40), key_id: Str(40), method: Str(40), target: Str(120), body_sha256: Str(64), ts: Str(40), nonce: Str(40), sig: Str(120) };
const SignedOfferBody = z.object({
  offer: z.object({
    schema: z.literal("purser.offer/v1"), negotiation: Str(40), n: Str(4), from: z.enum(["sourcing", "supplier"]), invoice_no: Str(64), currency: z.literal("EUR"),
    invoice_amount: Str(32), amount: Str(32), discount: Str(32), pay_by: Str(32), payee: Str(64), accept: z.boolean(), message_sha256: Str(64), prev: Str(64).nullable(),
  }).strict(),
  signature: z.union([
    z.object({ v: z.literal(1), ...SigCommon }).strict(),
    // Both legs (src/crypto/agentIdentitySuite.ts): the ML-DSA signature is 4,412 base64url characters at -65, 6,170 at -87.
    z.object({ v: z.literal(2), suite: Str(80), tenant: Str(80), ...SigCommon, pq_sig: Str(6_200) }).strict(),
  ]),
}).strict();
const Agreed = z.object({
  invoice_id: z.string().min(1).max(80).optional(),
  turns: z.number().int().min(1).max(4),
  agreement_sha256: z.string().regex(/^[0-9a-f]{64}$/),
  compose: z.object({ supplier_key: z.string().max(40), invoice_no: z.string().max(64), amount: z.string().max(32), issue_date: z.string().max(32), due_date: z.string().max(32), iban: z.string().max(64) }).strict(),
  // 26 Nov review: the agreement as /v1/try/negotiate answered it, the agents' public keys and every signed offer, so
  // the server checks the whole chain before anything is filed, and keeps the agreement and the offers' hashes with it.
  agreement: z.record(z.string().max(40), z.union([Str(200), z.array(Str(40)).max(20)])).refine((a) => Object.keys(a).length <= 24),
  keys: z.object({ sourcing: Key, supplier: Key }).strict(),
  offers: z.array(SignedOfferBody).min(1).max(4),
}).strict();

/** Why the public recording is shown (GET /v1/try/negotiate/recorded?why=): the page's own words, never the caller's. */
export const RECORDED_WHY = {
  limit: "Today's live limit is reached, so the recorded negotiation is shown.",
  paused: "The live demo is paused right now, so the recorded negotiation is shown.",
  start: "A test company could not be started right now, so the recorded negotiation is shown.",
} as const;

/**
 * What /v1/try/negotiate agreed, kept so /agreed files only that (security review, 16 Nov: the hash, the turns and the
 * amount came from the client, so a negotiation that never took place could be filed as agreed). A row in rate_hits
 * under the company's start time, kept as long as the company's other lifetime counters: 1 while it may be filed, 0
 * once it was. The key holds everything the invoice is filed with, so another amount or date is another key.
 */
// The agents' key ids are in it too: the offers' signatures are checked with the keys this negotiation answered, no others.
const agreedKey = (tenant: string, invoiceId: string | null, sha256: string, turns: number, x: { invoice_no: string; amount: string; due_date: string; iban: string }, keys: { sourcing: { key_id: string }; supplier: { key_id: string } }) =>
  `agreed:${tenant}:${invoiceId ?? ""}:${sha256}:${turns}:${x.invoice_no}:${x.amount}:${x.due_date}:${normIban(x.iban)}:${keys.sourcing.key_id}:${keys.supplier.key_id}`;
const bornOf = async (sql: Sql, tenant: string, now: Date) => {
  const row = await sql.first<{ created_at: string }>("SELECT created_at FROM try_companies WHERE tenant_id = ?", [tenant]);
  return Math.floor(Date.parse(row?.created_at ?? now.toISOString()) / 1000);
};

export function tryNegotiateRoutes<C extends NegotiateCtx>(kit: Omit<EngineKit<C>, "legalHold">): EngineRoute<C>[] {
  const { json, err } = kit;
  return [
    { method: "POST", path: "/v1/try/negotiate", summary: "Agents negotiate an early-payment discount on a test invoice (a test company only): Purser's Sourcing agent and a simulated supplier's agent, both Claude, at most 4 signed offers, each checked by the CFO's rails and policy in code. Answers the offers, the outcome (agreed, escalated to the CFO, no deal), the agreement and its SHA-256, and compose. Claude off or capped: the recorded negotiation, labelled. 3 a company.", need: "admin", run: async (c) => {
      const tenant = c.caller!.tenantId;
      if (!isTryTenant(tenant)) return err(403, "only a test company of the hands-on demo negotiates here");
      const born = await bornOf(c.env.sql, tenant, c.now);
      if ((await bump(c.env.sql, `negotiate:${tenant}`, born, 1)) > NEGOTIATIONS_PER_COMPANY)
        throw new TryRefused(429, "limit", `This test company has negotiated ${NEGOTIATIONS_PER_COMPANY} times, its limit. Start a new one to watch again.`);
      const today = c.now.toISOString().slice(0, 10);
      // { invoice_id } (15 Nov, the negotiation inside /try's flow): the visitor's own invoice, if it can be negotiated.
      let scene: Scene = sceneOf(today);
      let invoiceId: string | null = null;
      if ((c.req.headers.get("content-type") ?? "").includes("json")) {
        const b = await kit.body(c, Body, 1_000);
        if (b.invoice_id) {
          invoiceId = b.invoice_id;
          const inv = await c.env.engine?.(tenant)?.invoice(b.invoice_id);
          if (!inv) return err(404, "no invoice");
          const sc = sceneFromInvoice(inv, today);
          if ("refused" in sc) throw new TryRefused(409, "not_negotiable", sc.refused);
          scene = sc;
        }
      }
      const claude = c.env.negotiateClaude?.(tenant);
      // The whole negotiation; onTurn hears each live turn as Claude answers it, and reset that the live turns are dropped.
      const run = async (onTurn?: (t: Turn, best: BestOffer | null) => void, reset?: (reason: string) => void, onLive?: () => void): Promise<Negotiation> => {
        if (!claude) return recordedNegotiation(today, reasonWords("not_set_up"), scene, tenant);
        const got = await claude.reserve();
        if (!got.ok) return recordedNegotiation(today, reasonWords(got.reason), scene, tenant);
        const budget = actionBudget(got.reservation.micros);
        onLive?.();
        try {
          const n = await negotiate({ today, scene, tenant, speak: claude.speak(budget), mode: "live", ...(onTurn ? { onTurn } : {}) });
          await got.reservation.settle(n.micros);
          return n;
        } catch (x) {
          // What the turns may have cost: every sent turn's worst case, as the budget counted it.
          await got.reservation.settle(got.reservation.micros - Math.max(0, budget.left()));
          const reason = reasonWords("failed", x instanceof Error ? x.message.slice(0, 120) : undefined);
          reset?.(reason);
          return recordedNegotiation(today, reason, scene, tenant);
        }
      };
      // An agreement is kept for /agreed, live or recorded alike (both are the terms the rails let stand), and so are terms
      // escalated to the CFO (outside the policy, inside the rails): the agent could not accept them; the CFO may sign them.
      const kept = async (n: Negotiation): Promise<Negotiation> => {
        if (n.outcome !== "no_deal") await c.env.sql.run("INSERT INTO rate_hits (bucket, window_start, count) VALUES (?, ?, 1) ON CONFLICT(bucket, window_start) DO NOTHING", [agreedKey(tenant, invoiceId, n.sha256, n.turns.length, n.compose, n.keys), born]);
        return n;
      };
      if (c.url.searchParams.get("stream") !== "1") return json(200, await kept(await run()));
      // ?stream=1 (15 Nov, the page's chat): one JSON object a line, as it happens. {type: "start", live: true, bounds} once live Claude is reserved, then {type: "turn", turn, best} for each
      // live turn the moment Claude has answered it and the rails have checked it; {type: "reset", reason} when Claude
      // failed mid-way and the live turns are dropped; then {type: "done", negotiation}, the same object as without it.
      const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
      const w = writable.getWriter();
      const enc = new TextEncoder();
      const line = (o: unknown) => { void w.write(enc.encode(`${JSON.stringify(o)}\n`)).catch(() => undefined); };
      const done = run((turn, best) => line({ type: "turn", turn, best }), (reason) => line({ type: "reset", reason }), () => line({ type: "start", live: true, bounds: boundsOf(scene, today), policy: policyOf(scene, today) }))
        .then(kept)
        .then((negotiation) => line({ type: "done", negotiation }), () => line({ type: "error", message: "The negotiation could not finish. Nothing was paid." }))
        .finally(() => { void w.close().catch(() => undefined); });
      c.env.waitUntil?.(done);
      return new Response(readable, { status: 200, headers: { "content-type": "application/x-ndjson; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" } });
    } },
    // 15 Nov (jury run): the agreed terms filed. On the visitor's own invoice the agreed invoice REPLACES it (one payable,
    // one expense); on the page's seeded scene it is filed as the agreed one. Either way what was negotiated is recorded
    // with it, and the proof file carries it beside the signed terms.
    { method: "POST", path: "/v1/try/negotiate/agreed", summary: "File a negotiation's agreed (or escalated) terms, { agreement_sha256, compose, turns, invoice_id?, agreement, keys, offers } as negotiated: the agreed invoice, ready to sign, replacing invoice_id's. Only terms this company negotiated, filed once; the signed offers must form one chain, each signed by its agent's key, ending at the offer the agreement names (409 broken_chain otherwise). The agreement and the offers' hashes are kept with the invoice and carried in its proof. Answers { invoice, superseded }.", need: "admin", run: async (c) => {
      const tenant = c.caller!.tenantId;
      if (!isTryTenant(tenant)) return err(403, "only a test company of the hands-on demo negotiates here");
      const e = c.env.engine?.(tenant);
      if (!e) return err(503, "the demo's engine is not set up");
      // Four hybrid offers (each with its ML-DSA signature) and two hybrid keys: about 30 kB at ML-DSA-65.
      const b = await kit.body(c, Agreed, 48_000);
      const today = c.now.toISOString().slice(0, 10);
      let sc: Scene = sceneOf(today);
      if (b.invoice_id) {
        const inv = await e.invoice(b.invoice_id);
        if (!inv) return err(404, "no invoice");
        const s2 = sceneFromInvoice(inv, today);
        if ("refused" in s2) throw new TryRefused(409, "not_negotiable", s2.refused);
        sc = s2;
      }
      const x = b.compose, amt = cents(x.amount);
      const fits = x.supplier_key === supplierKey(sc.supplier.name) && normIban(x.iban) === normIban(sc.supplier.iban) && x.invoice_no === agreedInvoiceNo(sc, b.agreement_sha256)
        && Number.isFinite(amt) && amt > 0 && amt < sc.amount_cents && /^\d{4}-\d{2}-\d{2}$/.test(x.due_date) && x.due_date >= today && x.due_date <= sc.due_date;
      if (!fits) throw new TryRefused(409, "not_the_agreement", "These terms are not an agreement on this invoice: the same supplier and account, the agreement's reference, less than the invoice, paid by its due date.");
      // The agreement itself: the one hashed, on these terms; and the signed offers behind it, one unbroken chain of this
      // negotiation, each signed by its agent's key, the last the one the agreement names.
      const agreement = b.agreement as Agreement;
      if (agreementSha256(agreement) !== b.agreement_sha256 || agreement.amount !== x.amount || agreement.pay_by !== x.due_date || agreement.invoice_no !== sc.invoice_no)
        throw new TryRefused(409, "not_the_agreement", "These terms are not the agreement whose SHA-256 is named.");
      const offers = b.offers as SignedOffer[];
      const broken = offers.length !== b.turns ? `${offers.length} offers for ${b.turns} turns`
        : await chainProblem({ offers, keys: b.keys as { sourcing: AgentKey; supplier: AgentKey }, head: String(agreement.transcript_sha256 ?? ""), invoice_no: sc.invoice_no, tenant, requireHybrid: true });
      if (broken) throw new TryRefused(409, "broken_chain", `The signed offers do not hold: ${broken}. Nothing was filed.`);
      // The agreement /v1/try/negotiate answered for this company and invoice, not filed yet: taken in one write, so two
      // filings at once cannot both have it. Given back when the filing below does not go through.
      const key = agreedKey(tenant, b.invoice_id ?? null, b.agreement_sha256, b.turns, x, b.keys);
      const born = await bornOf(c.env.sql, tenant, c.now);
      const taken = await c.env.sql.first<{ count: number }>("UPDATE rate_hits SET count = 0 WHERE bucket = ? AND window_start = ? AND count = 1 RETURNING count", [key, born]);
      if (!taken) throw new TryRefused(409, "not_the_agreement", "These terms are not an agreement this company negotiated, or they were filed already.");
      const giveBack = () => c.env.sql.run("UPDATE rate_hits SET count = 1 WHERE bucket = ? AND window_start = ?", [key, born]);
      // One engine action (src/engine/host.ts agreed): the original asked first, then the agreed invoice filed and recorded
      // as replacing it, withdrawn again when it cannot be. A bill never has two payable invoices.
      const done = await e.agreed(x, { original_id: b.invoice_id ?? null, original_invoice_no: sc.invoice_no, original_amount: money(sc.amount_cents), agreement_sha256: b.agreement_sha256, turns: b.turns,
        agreement: canonicalAgreement(agreement), offers: offers.map((o) => offerSha256(o.offer)), keys: { sourcing: b.keys.sourcing.key_id, supplier: b.keys.supplier.key_id } });
      if ("refused" in done) { await giveBack(); return json(400, { error: done.refused.message, code: `invalid_${done.refused.field}`, message: done.refused.message, field: done.refused.field }); }
      if (!done.ok && done.code === "not_ready") { await giveBack(); return json(409, { error: done.reason, code: "not_ready", message: "The agreed invoice could not be filed as ready to pay; the original stands. Pay the invoice as issued instead.", ...(done.invoice ? { invoice: done.invoice } : {}) }); }
      if (!done.ok) { await giveBack(); return json(409, { error: done.reason, code: "not_recorded", message: `The agreed invoice could not replace the original: ${done.reason}. The original stands; nothing else is payable.` }); }
      return json(200, { invoice: done.invoice, superseded: done.superseded });
    } },
  ];
}

/**
 * GET /v1/try/negotiate/recorded (public, the hands-on deployment's /v1/try block): the recorded negotiation on the
 * seeded scene, labelled, for a visitor the live path turned away (a start limit, a pause): no company, no Claude, no
 * cost, nothing signable. ?why= picks one of RECORDED_WHY's sentences.
 */
export function tryNegotiatePublicRoutes<C extends { now: Date; url?: URL; req: Request }>(kit: { json(status: number, body: unknown): Response }, live: (run: (c: C) => Promise<Response>) => (c: C) => Promise<Response>): { method: "GET"; path: string; summary: string; need: "public"; run: (c: C) => Promise<Response> }[] {
  return [
    { method: "GET", path: "/v1/try/negotiate/recorded", summary: "The recorded negotiation (public), labelled, its rails checked live; nothing to sign. ?why=limit|paused|start.", need: "public", run: live(async (c) => {
      const why = new URL(c.req.url).searchParams.get("why");
      const reason = why && why in RECORDED_WHY ? RECORDED_WHY[why as keyof typeof RECORDED_WHY] : RECORDED_WHY.start;
      const today = c.now.toISOString().slice(0, 10);
      const r = kit.json(200, { ...(await recordedNegotiation(today, reason)), signable: false });
      r.headers.set("cache-control", "no-store");
      return r;
    }) },
  ];
}
