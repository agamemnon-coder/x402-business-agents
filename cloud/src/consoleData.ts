// The console's newer reads (Purser Cloud, enterprise pass, 13 Nov), every figure from the company's own rows or a
// record in docs/runs:
//   agents        each agent the company's records name: its job, its Claude model as its own runs recorded it, what it
//                 may and may not do, its card limits as issued, the rails its money moved on, its status, and its newest
//                 decisions with who decided (Claude, or Purser's code when no model answered)
//   tokenisation  the invoice token on Alta testnet (mint, finance, settle), the agents' Airwallex cards and the Visa
//                 credential via Airi, each labelled exactly as its record labels it, with record links (a testnet hash as text: the network no longer returns it, src/ui/testnetNote.ts)
//   bookings      which ledger entries book each supplier invoice (its accrual, and the payment that settled it)
// Read only. Nothing here pauses, revokes, approves or writes.

import { agentName, AGENT_DISPLAY, AP_AGENT_DISPLAY } from "../../src/config/brand.js";
import { PAPER_ROSTER } from "./agentRoster.js";
import { TEAM_DAYS, teamOf } from "./agentTeam.js";
import { agentOf, feedLine } from "./dashboard.js";
import { casesFromAudit, factsFrom, learningOf, precedentOf } from "./learning.js";
import type { TenantDb } from "./tenant.js";
import TOKENIZE from "../../docs/runs/2026-11-12-tokenize.json" with { type: "json" };
import CARDS from "../../docs/runs/airwallex-cards-2026-11-06.json" with { type: "json" };
// The latest Visa credential run via Airi (vic-5, 14 Nov; vic-4 of 13 Nov before it): the panel shows the latest.
import VIC from "../../docs/runs/2026-11-14-vic-5.json" with { type: "json" };
import { tokenLifeOf } from "./tokenLife.js";

type Json = Record<string, unknown>;
interface Audit { seq: number; ts: string; actor: string; event: string; subject: string | null; payload_json: string; row_hash: string }
const payload = (r: Audit): Json => { try { return JSON.parse(r.payload_json) as Json; } catch { return {}; } };
const REPO = "https://github.com/agamemnon-coder/x402-business-agents/blob/main/";

/** What each agent may and may not do, as Purser's code enforces it (src/policy, src/agents). */
export const AGENT_CAN: Record<string, { may: string[]; may_not: string[] }> = {
  sourcing: { may: ["Buy upstream data and the warehouse software on its own card, within its limits", "Ask the CFO for a higher limit"], may_not: ["Raise its own limit", "Pay a supplier invoice", "Pay a merchant outside its card's categories"] },
  support: { may: ["Refund customers when a dispute holds", "Pay the helpdesk software on its own card, within its limits"], may_not: ["Raise its own limit", "Pay a supplier invoice", "Pay a merchant outside its card's categories"] },
  treasury: { may: ["Watch spending and sweep final earnings to Airwallex", "Propose a supplier invoice's payment for the CFO", "Pay small software costs on its own card, within its limits"], may_not: ["Pay any supplier invoice without the CFO's Face ID over its exact terms", "Change a limit or the policy", "Add a supplier"] },
  checker: { may: ["Decide what happens to each supplier invoice: pay, ask the CFO, hold or reject"], may_not: ["Loosen code's own checks (it can only make them stricter)", "Pay anything"] },
  payer: { may: ["Propose how and when a checked invoice is paid: rail, day and currency"], may_not: ["Pay without the CFO's Face ID over the exact terms", "Break a treasury floor"] },
};
export const AGENT_ROLE: Record<string, string> = { sourcing: "Sourcing", support: "Support", treasury: "Treasury", checker: "Payables (checker)", payer: "Payables (payer)" };
const KNOWN = new Set([...Object.keys(AGENT_DISPLAY), ...Object.keys(AP_AGENT_DISPLAY)]);

/** What the reader, the second reader, the Coder and the Caseworker did, as one line of their record says it: the feed has no line for it. */
export const PAPER_DID = { reader: "Read an invoice", second_reader: "Read a scan once more", coder: "Chose a ledger account", caseworker: "Worked out an invoice that waits" } as const;
export type PaperAgent = keyof typeof PAPER_DID;
/** What these may and may not do; their Dutch is in ./consoleNl.ts PAPER_NL, and comes with the Agents page alone. */
export const PAPER_CAN: Readonly<Record<PaperAgent, { may: string[]; may_not: string[] }>> = {
  reader: { may: ["Read what an invoice says"], may_not: ["Have a reading used that does not match the document", "Pay anything"] },
  second_reader: { may: ["Read a scan once more, without seeing the first reading"], may_not: ["Decide which of two readings is right", "Pay anything"] },
  coder: { may: ["Choose the ledger account and the VAT of an invoice"], may_not: ["Book what does not add up to the invoice", "Pay anything"] },
  caseworker: { may: ["Say what an invoice that waits needs next: one step, with what it rests on"], may_not: ["Do that step itself: a person presses", "Look at an invoice held for fraud, its account or its sender", "Pay anything"] },
};
const READING = /^(?:claude|azure|own)(?:_ai)?\.(read|fallback|asking|capped|model_unexpected)$/;
/**
 * Whose work a row is, where the log writes it under the Treasury agent's name (31 Dec 2026): a reading is told by its task
 * (src/ap/read.ts, scan.ts, secondReader.ts, classify.ts), the Coder's run by its role (src/ap/coderAgent.ts) and its coding by
 * where it came from. Null: whoever the row itself names. A row is one agent's, never two agents'.
 */
export function workerOf(r: Pick<Audit, "event" | "subject" | "payload_json">): PaperAgent | null {
  const s = r.subject ?? "";
  if (/^ap\.code\./.test(s)) return "coder";
  if (r.event === "ap.case_made" || /^ap\.case\./.test(s)) return "caseworker";
  if (READING.test(r.event)) return /^ap\.scan:second:/.test(s) ? "second_reader" : /^ap\.(?:classify|read|reread|scan):/.test(s) ? "reader" : null;
  if (r.event === "ap.reading_escalated" || r.event === "ap.reading_not_used" || r.event === "ap.scan_read" || r.event === "ap.ai_hold") return "reader";
  if (r.event === "ap.scan_second_read") return "second_reader";
  if (r.event !== "ap.coded") return null;
  const p = payload(r as Audit);
  return p["source"] === "claude" || p["overridden_by"] ? "coder" : null;
}
/** A case that came to a step: "cannot tell" is a good answer, and nothing that was worked out. */
export const workedOut = (p: Json): boolean => typeof p["step"] === "string" && p["step"] !== "cannot_tell";
/** The rows that show what it did: a model's own reading, or a coding that was the agent's. A call that failed or was never sent is none. */
const did = (r: Audit): boolean => READING.exec(r.event)?.[1] === "read" || r.event === "ap.coded" || (r.event === "ap.case_made" && workedOut(payload(r)));

/** The most invoices one kind of disagreement lists. */
const MONTH_LIST = 10;
/**
 * How often the team did not agree in the month the log stands at (31 Dec 2026): a reading was done again, two readers read a
 * scan differently, code was stricter than the Checker, the Payer's plan was not used. Each with the newest invoices it is about.
 * Null when there was none. From the rows alone; a decision that was only used again is not counted twice.
 */
function monthOf(audit: readonly Audit[], invoices: readonly { id: string; vendor: string }[], month: string): Json | null {
  const byDoc = new Map<string, string>(), vendor = new Map(invoices.map((i) => [i.id, i.vendor])), kinds = { again: [] as string[], differed: [] as string[], stricter: [] as string[], own_plan: [] as string[] };
  for (const r of audit) if (r.event === "ap.received" && r.subject) { const d = payload(r)["doc_sha256"]; if (typeof d === "string") { byDoc.set(d, r.subject); byDoc.set(d.slice(0, 16), r.subject); } }
  for (const r of audit) {
    if (!r.ts.startsWith(month)) continue;
    const s = r.subject ?? "", put = (k: keyof typeof kinds, id: string | undefined) => { if (id && vendor.has(id)) kinds[k].push(id); };
    // Written once the stronger model answered: that it was asked (ap.reading_escalated) is no reading yet.
    if (s.startsWith("ap.reread:") && READING.exec(r.event)?.[1] === "read") put("again", byDoc.get(s.slice(10)));
    else if (r.event === "ap.scan_second_read") { const p = payload(r); if (p["agreed"] === false && typeof p["model"] === "string" && Array.isArray(p["differ"]) && (p["differ"] as unknown[]).some((d) => d !== "second_reader_answer" && d !== "second_reader_model")) put("differed", byDoc.get(s)); }
    else if (r.event === "ap.checker_decided") { const p = payload(r); if (p["source"] === "claude" && p["overridden"] === true && p["reused"] !== true) put("stricter", s); }
    else if (r.event === "ap.payer_proposed") { const p = payload(r); if (p["source"] === "claude" && (p["overridden"] === true || p["plan_stands"] === true)) put("own_plan", s); }
  }
  if (!Object.values(kinds).some((x) => x.length)) return null;
  return { month, ...Object.fromEntries(Object.entries(kinds).map(([k, ids]) => [k, { n: ids.length, invoices: [...new Set([...ids].reverse())].slice(0, MONTH_LIST).map((id) => ({ id, vendor: vendor.get(id)! })) }])) };
}

interface Tx { at: string; direction: string; rail: string; rail_label?: string; amount: string; currency: string; moved: boolean; description: string; approval: { authority: string; required: boolean }; invoice: { ap_id: string | null } | null; booking: { entry_ids: number[] } | null }

/**
 * What a decision came to, for a badge a CFO reads at a glance (Agents, 14 Nov): paid within the card's limit, declined
 * by Airwallex, the CFO asked (a proposal), or a plain note.
 */
export function outcomeOf(r: Pick<Audit, "event" | "payload_json">): "paid" | "declined" | "asked" | "note" {
  if (r.event === "card.charge_approved") return "paid";
  if (r.event === "card.charge_declined") return "declined";
  if (r.event === "proposal.created" || (r.event === "card.decline_met" && typeof payload(r as Audit).proposal_id === "string") || (r.event === "ap.status" && payload(r as Audit).to === "waiting_cfo")) return "asked";
  return "note";
}

/** Each agent the company's records name, newest decisions first. */
export async function agentsOf(db: TenantDb, now?: Date): Promise<Json> {
  const audit = await db.select<Audit>("audit_rows", {}, { order: ["seq"] });
  const txs = (await db.select<{ body_json: string }>("transactions", {}, { order: ["sort_key"] })).map((r) => JSON.parse(r.body_json) as Tx);
  // The month the records stand at: the newest movement's (the demo company's simulated month ends in November).
  const asOfMonth = txs.reduce((m, t) => (t.at > m ? t.at : m), "").slice(0, 7);
  // What the agents learn from: every proposal and what the CFO did with it, every lock's refusal, every override.
  const invoices = (await db.select<{ id: string; vendor: string; total: string; currency: string; body_json: string }>("invoices", {}, { order: ["received_at"] }))
    .map((i) => ({ id: i.id, vendor: i.vendor, total: i.total, currency: i.currency, proposal_id: (() => { try { const v = (JSON.parse(i.body_json) as { proposal_id?: unknown }).proposal_id; return typeof v === "string" ? v : null; } catch { return null; } })() }));
  const cases = casesFromAudit(audit, factsFrom(txs as never, invoices));
  const newestAudit = audit.reduce((m, r) => (r.ts > m ? r.ts : m), "").slice(0, 7);
  const learnMonth = asOfMonth || newestAudit;
  const ids = new Set<string>();
  for (const r of audit) {
    const w = workerOf(r);
    if (w) { if (did(r) || r.event === "agent.run") ids.add(w); continue; }
    if (KNOWN.has(r.actor)) ids.add(r.actor);
    const a = payload(r).agent;
    if (r.event === "card.issued" && typeof a === "string" && KNOWN.has(a)) ids.add(a);
  }
  // The newest policy.changed row per key (its subject): what the CFO's policy says now.
  const policyNow = new Map<string, Audit>();
  for (const r of audit) if (r.event === "policy.changed" && r.subject) policyNow.set(r.subject, r);
  const order = ["reader", "second_reader", ...Object.keys(AGENT_DISPLAY), ...Object.keys(AP_AGENT_DISPLAY), "coder"], paper = new Map(PAPER_ROSTER.map((a) => [a.id, a]));
  const agents = [...ids].sort((x, y) => order.indexOf(x) - order.indexOf(y)).map((id) => {
    const own = paper.get(id), can = own ? PAPER_CAN[id as PaperAgent] : AGENT_CAN[id];
    const mine = audit.filter((r) => { const w = workerOf(r); return w || own ? w === id : r.actor === id || payload(r).agent === id || (r.event.startsWith("card.") && r.subject === id); });
    const issued = [...mine].reverse().find((r) => r.event === "card.issued");
    const ip = issued ? payload(issued) : {};
    const [perPurchase, perMonth] = String(ip.limits ?? "").split("/").map((s) => s.trim());
    const raised = [...mine].reverse().find((r) => r.event === "card.limit_changed");
    // A card resting frozen between approved purchases (src/policy/cards.ts, frozen by default) is not a paused agent.
    const statusRow = [...mine].reverse().find((r) => ["card.frozen", "card.thawed", "card.closed"].includes(r.event) && !(r.event === "card.frozen" && /^frozen by default/.test(String(payload(r).why ?? ""))));
    // The CFO's pause or stop of this agent, or the emergency stop, as the newest synced policy row says (words
    // only: whether a card may spend is asked in ./app.ts companyStop): a pause writes no card event when the card already rests frozen (review 153).
    const held = [`pause.${id}`, `stop.${id}`, "freeze"].map((k) => policyNow.get(k)).filter((r): r is Audit => !!r && payload(r).to === "on");
    const cardStatus = statusRow?.event === "card.closed" ? "revoked" : statusRow?.event === "card.frozen" ? "paused" : "active";
    const status = cardStatus === "active" && held.length ? "paused" : cardStatus;
    const since = cardStatus === "active" && held.length ? held.map((r) => r.ts).sort()[0]! : statusRow?.ts ?? issued?.ts ?? null;
    const models = new Set<string>();
    for (const r of mine) { const m = payload(r).model; if (typeof m === "string" && m.startsWith("claude-")) models.add(m); }
    const moved = txs.filter((t) => t.direction === "out" && !t.invoice && agentOf(t) === id);
    const rails = [...new Set(moved.map((t) => t.rail_label ?? t.rail))];
    const decisions = mine.map((r) => ({ r, f: own ? (did(r) ? { text: PAPER_DID[id as PaperAgent] } : null) : feedLine(r) })).filter((x) => x.f !== null).reverse().slice(0, 5).map(({ r, f }) => {
      const p = payload(r);
      const by = p.source === "fallback" ? "Purser's code (fallback: no model answered)" : p.source === "claude" ? `Claude${typeof p.model === "string" ? ` (${p.model})` : ""}` : null;
      return { at: r.ts, text: f!.text, decided_by: by, seq: r.seq, outcome: outcomeOf(r), precedent: precedentOf(cases, r, p) };
    });
    // Spent on its own card in the month the company's records stand at (its newest movement), against the monthly limit.
    const spentMonth = moved.filter((t) => t.moved && t.at.slice(0, 7) === asOfMonth && t.currency === String(ip.currency ?? "EUR")).reduce((n, t) => n + Math.round(Number(t.amount) * 100), 0);
    const runs = mine.filter((r) => r.event === "agent.run").map(payload), reads = mine.map((r) => READING.exec(r.event)?.[1]).filter((k) => k === "read" || k === "fallback");
    const fallbackRuns = runs.filter((p) => Array.isArray(p.claude_calls) && (p.claude_calls as unknown[]).length === 0).length + (own ? reads.filter((k) => k === "fallback").length : 0);
    return {
      id, name: own?.name ?? agentName(id), role: own?.role ?? AGENT_ROLE[id] ?? id,
      job: own?.job ?? (AGENT_DISPLAY as Record<string, { job: string }>)[id]?.job ?? (AP_AGENT_DISPLAY as Record<string, { job: string }>)[id]?.job ?? "",
      models: [...models].sort(),
      may: can?.may ?? [], may_not: can?.may_not ?? [],
      card: issued ? { last4: String(ip.last4 ?? ""), currency: String(ip.currency ?? "EUR"), per_purchase: (raised && typeof payload(raised).per_purchase === "string" ? String(payload(raised).per_purchase) : perPurchase) ?? null, per_month: perMonth ?? null, pays_for: String(ip.nickname ?? "").replace(/^[a-z]+ agent:\s*/i, "").replace(/\s*\([^)]*\)\s*$/, ""), issued_at: issued.ts, month: asOfMonth || null, spent_month: asOfMonth ? (spentMonth / 100).toFixed(2) : null } : null,
      rails, spent: moved.filter((t) => t.moved).length, declined: moved.filter((t) => !t.moved).length,
      status, status_since: since,
      runs: { total: runs.length + (own ? reads.length : 0), without_model: fallbackRuns },
      decisions,
      learning: learnMonth ? learningOf(cases, id, learnMonth, issued && perPurchase ? [{ key: `card.${id}.per_tx`, label: `${agentName(id)}'s card: most per purchase`, value: (raised && typeof payload(raised).per_purchase === "string" ? String(payload(raised).per_purchase) : perPurchase) }] : [], agentName) : null,
    };
  });
  return { agents, team: teamOf(audit, invoices, new Date((now?.getTime() ?? Date.parse(audit.at(-1)?.ts ?? "2000-01-01T00:00:00Z")) - TEAM_DAYS * 86_400_000).toISOString()), team_days: TEAM_DAYS, month: newestAudit ? monthOf(audit, invoices, newestAudit) : null, controls: "Pausing or revoking an agent is the CFO's decision, signed with Face ID on the company's runner; this view shows the state its records report." };
}

/** Records and their labels, word for word as each record carries them. */
export function tokenisation(): Json {
  const t = TOKENIZE as unknown as { labels: Json; recorded_at: string; invoice: { invoice_no: string; amount: string; currency: string; proposal_id: string; terms_sha256: string; approval: { approved_at: string } }; face_value: { amount: string; unit: string }; discount: { bps: number; price: string }; contract: string; token_id: string; transactions: { key: string; what: string; hash: string; explorer?: string; status: string; at: string }[]; verify: { ok: boolean; settled_on_chain?: boolean } };
  const step = (keys: string[]) => t.transactions.filter((x) => keys.includes(x.key)).map((x) => ({ key: x.key, what: x.what, status: x.status, at: x.at, hash: x.hash }));
  // The token's life in five stages (Tokenisation, 14 Nov), each the record's own transactions; on chain when every one succeeded.
  const stage = (key: string, label: string, keys: string[]) => { const txs = step(keys); return { key, label, at: txs[txs.length - 1]?.at ?? null, on_chain: txs.length > 0 && txs.every((x) => x.status === "success"), txs }; };
  const c = CARDS as unknown as { read_at: string; method: string; test_money: boolean; cards: { last4: string; nick_name: string; card_status: string; brand: string; form_factor: string; controls: { transaction_limits?: { currency: string; limits: { amount: number; interval: string }[] }; allowed_merchant_categories?: string[] } }[] };
  const v = VIC as unknown as { run: string; mode: string; label: string; started_at: string; credential_deleted: boolean; purchases: { step: string; what: string; request: { amount: string; currency: string }; outcome?: { status?: string; reason?: string; refusal?: string } | null; mandate_id: string | null; payment_intent_id: string | null }[] };
  return {
    // One purchase, one token (23 Nov): Airi's single-use credential's life (vic-5) and Purser's agent tokens, from their run records.
    token_life: tokenLifeOf(),
    invoice_token: {
      label: [t.labels.prototype ? "prototype" : null, String(t.labels.network ?? "").replace(/^Metal\b/, "Alta") /* the record's own words; Alta since 14 Nov */, t.labels.test_money ? "test money" : null, t.labels.financier === "simulated" ? "financier simulated" : null].filter(Boolean).join(" · "),
      recorded_at: t.recorded_at, invoice: { invoice_no: t.invoice.invoice_no, amount: t.invoice.amount, currency: t.invoice.currency, proposal_id: t.invoice.proposal_id, terms_sha256: t.invoice.terms_sha256, approved_at: t.invoice.approval.approved_at },
      face_value: `${t.face_value.amount} ${t.face_value.unit} (the invoice's amount scaled down by ${String(t.labels.face_value_scaled_by ?? "")})`, discount: `${t.discount.bps / 100}% (price ${t.discount.price})`,
      contract: t.contract, token_id: t.token_id,
      facts: { face_value: { amount: t.face_value.amount, unit: t.face_value.unit, scaled_by: Number(t.labels.face_value_scaled_by ?? 0) || null }, discount: { percent: t.discount.bps / 100, price: t.discount.price } },
      stages: [
        stage("minted", "Minted", ["deploy", "mint"]),
        stage("offered", "Offered", ["offer"]),
        stage("financed", "Financed", ["financier-approve", "accept"]),
        stage("approved", "Debtor approved", ["payer-approve"]),
        stage("settled", "Settled and burned", ["settle"]),
      ],
      steps: [
        { step: "mint", label: "Minted to the creditor", txs: step(["deploy", "mint"]) },
        { step: "finance", label: "Financed: offered, approved and accepted by the financier", txs: step(["offer", "financier-approve", "accept"]) },
        { step: "settle", label: "Settled by the debtor: face value to the holder, token burned", txs: step(["payer-approve", "settle"]) },
      ],
      verified: !!t.verify.ok && !!t.verify.settled_on_chain,
      record: `${REPO}docs/runs/2026-11-12-tokenize.json`, story: `${REPO}docs/runs/2026-11-12-tokenize.md`,
    },
    agent_cards: {
      label: `Airwallex sandbox · ${c.test_money ? "test money" : ""}`.replace(/ · $/, ""), read_at: c.read_at, method: c.method,
      cards: c.cards.map((x) => ({ last4: x.last4, holder: x.nick_name.replace(/\s*\([^)]*\)\s*$/, ""), status: x.card_status, brand: x.brand, form: x.form_factor, limits: (x.controls.transaction_limits?.limits ?? []).map((l) => `${x.controls.transaction_limits!.currency} ${l.amount.toFixed(2)} ${l.interval === "PER_TRANSACTION" ? "a purchase" : l.interval.toLowerCase()}`),
        limit_values: { currency: x.controls.transaction_limits?.currency ?? null, per_purchase: x.controls.transaction_limits?.limits.find((l) => l.interval === "PER_TRANSACTION")?.amount.toFixed(2) ?? null, monthly: x.controls.transaction_limits?.limits.find((l) => l.interval === "MONTHLY")?.amount.toFixed(2) ?? null }, merchant_categories: x.controls.allowed_merchant_categories ?? [] })),
      record: `${REPO}docs/runs/airwallex-cards-2026-11-06.json`,
    },
    visa_credential: {
      label: v.label, run: v.run, mode: v.mode, at: v.started_at, credential_deleted: v.credential_deleted,
      purchases: v.purchases.map((p) => ({ step: p.step, what: p.what, amount: `${p.request.currency} ${p.request.amount}`, outcome: p.outcome?.status ?? null, reason: p.outcome?.reason ?? p.outcome?.refusal ?? null, mandate: p.mandate_id, payment_intent: p.payment_intent_id })),
      record: `${REPO}docs/runs/2026-11-14-vic-5.json`, story: `${REPO}docs/runs/2026-11-14-vic-5.md`,
    },
  };
}

/** For each supplier invoice, the ledger entries that book it: its accrual (ap-accrual|<id>), each entry that took one back and the one after it (ap-accrual|<id>@v2: a booking a person changed), and the payment that settled it. */
export async function bookingsOf(db: TenantDb): Promise<Record<string, number[]>> {
  const out: Record<string, number[]> = {};
  const accrualOf = new Map<number, string>();
  const add = (id: string, e: number) => { const l = (out[id] ??= []); if (!l.includes(e)) l.push(e); };
  for (const e of await db.select<{ entry_id: number; entry_json: string }>("ledger_entries", {}, { order: ["entry_id"] })) {
    const { source_key: key, reverses } = JSON.parse(e.entry_json) as { source_key?: string | null; reverses?: number | null };
    const id = /^ap-accrual\|([A-Za-z0-9_.:-]+?)(?:@v\d+)?$/.exec(key ?? "")?.[1] ?? (reverses ? accrualOf.get(reverses) : undefined);
    if (id) { accrualOf.set(e.entry_id, id); add(id, e.entry_id); }
  }
  for (const r of await db.select<{ body_json: string }>("transactions", {}, { order: ["sort_key"] })) {
    const t = JSON.parse(r.body_json) as Tx;
    if (t.invoice?.ap_id) for (const e of t.booking?.entry_ids ?? []) add(t.invoice.ap_id, e);
  }
  for (const l of Object.values(out)) l.sort((a, b) => a - b);
  return out;
}

/** The ledger entries that book one of the company's invoices, with their lines; null when it has no such invoice. */
export async function journalOf(db: TenantDb, invoiceId: string): Promise<unknown[] | null> {
  if (!(await db.one("invoices", { id: invoiceId }))) return null;
  const ids = (await bookingsOf(db))[invoiceId] ?? [];
  if (!ids.length) return [];
  const rows = await db.select<{ entry_id: number; entry_json: string }>("ledger_entries", { entry_id: { in: ids } }, { order: ["entry_id"] });
  return rows.map((r) => JSON.parse(r.entry_json) as unknown);
}
