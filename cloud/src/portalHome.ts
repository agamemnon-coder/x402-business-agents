// The console's first screen and its search (21 Dec 2026, owner-directed), each in one answer from the company's own rows:
//   GET /v1/home       what Purser paid by itself and what a person signed, week by week for eight weeks; the invoices its
//                      checks held, by reason; the last payments; the hash of the terms each waiting payment asks to sign
//   GET /v1/search     invoices, suppliers and payments that match a few words, for the search (Ctrl K)
// Every read goes through TenantDb, which puts the company's id on each query (invariant 4). Both only read. Nothing is
// estimated: a week with no payment is a week with none, and a company with no payment has no total.

import { heldByChecks, holdingFindings, type Checked } from "./pilotFigures.js";
import type { Caller } from "./auth.js";
import { unsettledOf } from "./billState.js";
import { answeredAt } from "./noteAnswers.js";
import type { Sql } from "./store.js";
import type { TenantDb } from "./tenant.js";

const DAY = 86_400_000;
export const HOME_WEEKS = 8;
const cents = (a: unknown): number => (typeof a === "string" && /^\d+(\.\d{1,2})?$/.test(a) ? Math.round(Number(a) * 100) : 0);
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const obj = (raw: string): Record<string, unknown> => { try { const v = JSON.parse(raw) as unknown; return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {}; } catch { return {}; } };
const sub = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
const HEX = /^[0-9a-f]{64}$/;
/** The Monday of a moment's week (UTC), as a day. */
const monday = (ms: number): string => { const d = new Date(ms); return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((d.getUTCDay() + 6) % 7))).toISOString().slice(0, 10); };

/** Why the checks held an invoice: one finding's code, the most serious first; a changed bank account before the rest. */
export function heldCode(findings: readonly { code?: unknown; level?: unknown; signals?: unknown }[], status: string): string {
  const hold = findings.filter((f) => f && f.level !== "warn" && f.level !== "info"), all = hold.length ? hold : findings;
  const signals = all.flatMap((f) => (Array.isArray(f.signals) ? (f.signals as { code?: unknown }[]) : [])).map((s) => s?.code);
  if (signals.includes("bank_details_changed")) return "bank_details_changed";
  return str(all[0]?.code) || (status === "needs_vendor" ? "new_supplier" : "");
}

/** One payment of the register (src/money/register.ts) as the first screen shows it. */
interface Paid { id: string; at: string; payee: string; amount: string; currency: string; invoice_id: string | null; by: "alone" | "signed"; settled: boolean; terms_sha256: string | null; signatures: "passkey" | "passkey,pq" | null }

/**
 * Where the payment of an invoice that is not paid yet stands, once somebody decided on it (22 Dec 2026); the list calls
 * all of these waiting_cfo. From the audit log alone. An invoice not in the answer still needs its signature.
 *   signed       a person signed it (proposal.approved) and it is on its way out: its waiting time, or the bank
 *   alone        Purser pays it alone, within the company's limit on record: nobody signed it, and it is never called signed
 *   running      it began, and the record shows neither a signature nor that limit: said to be on its way, no more
 *   no_channel   signed, and held: no alert channel could tell what was signed. The approver lets it go once more
 *   guard        held by Sentinel Guard: an owner decides in the security centre
 *   blocked      decided, and a check refused it before it began (src/policy/blocked.ts; `check`: which). Nothing was paid
 *   unfinished   a payment of this invoice may be out, and nobody knows: sending it failed, its answer was lost, or another
 *                request of the invoice may have paid it (./billState.ts)
 *   refused_there  rejected, recalled or blocked in Airwallex's own approval workflow: not paid; a person cancels or resubmits it there
 */
export type Stand = "signed" | "alone" | "running" | "no_channel" | "guard" | "blocked" | "unfinished" | "refused_there";
export interface Standing { stand: Stand; check?: string }
/** On its way: nothing more is asked of anybody. The other stands wait for a person. */
export const ON_ITS_WAY: ReadonlySet<Stand> = new Set(["signed", "alone", "running"]);
const STAND_EVENTS = ["proposal.cosigned", "proposal.approved", "proposal.within_limit", "proposal.executing", "proposal.executed", "proposal.failed", "proposal.needs_reapproval", "proposal.cancelled", "proposal.expired", "proposal.rejected",
  "payment.held_unconfirmed", "payment.hold_released", "guard.hold_set", "guard.hold_lifted", "execution.blocked", "transfer.refused_at_airwallex", "transfer.refusal_ended_at_airwallex"];
interface Seen { half: boolean; signed: boolean; alone: boolean; run: boolean; failed: boolean; untold: boolean; guarded: boolean; refused: boolean; check: string | null; byGuard: boolean; batch: string | null }

/** Rows about many proposals, some at a time: D1 takes at most 100 values in one query. */
async function ofSubjects<T>(ids: string[], read: (subject: { in: string[] }) => Promise<T[]>): Promise<T[]> {
  const out: T[] = []; for (let i = 0; i < ids.length; i += 60) out.push(...await read({ in: ids.slice(i, i + 60) }));
  return out;
}

/** What the audit log's rows say of each proposal, in their order. */
async function seenOf(db: TenantDb, ids: string[]): Promise<Map<string, Seen>> {
  const fresh = (): Seen => ({ half: false, signed: false, alone: false, run: false, failed: false, untold: false, guarded: false, refused: false, check: null, byGuard: false, batch: null }), of = new Map<string, Seen>();
  for (const { event, subject, payload_json } of await ofSubjects(ids, (subject) => db.select<{ event: string; subject: string; payload_json: string }>("audit_rows", { event: { in: STAND_EVENTS }, subject }, { order: ["seq"] }))) {
    const s = of.get(subject) ?? fresh(); of.set(subject, s);
    if (event === "guard.hold_set") s.guarded = true;
    // What was refused only because the guard held it is asked for again at once (cloud/src/engine/object.ts).
    else if (event === "guard.hold_lifted") { s.guarded = false; if (s.byGuard) { s.check = null; s.byGuard = false; } }
    // One of the two people a payment needs: it still waits, for the second.
    else if (event === "proposal.cosigned") s.half = true;
    else if (event === "proposal.approved") { s.signed = true; s.batch = str(sub(obj(payload_json).batch).id) || null; }
    else if (event === "proposal.within_limit") s.alone = true;
    else if (event === "payment.held_unconfirmed") s.untold = true;
    else if (event === "payment.hold_released") s.untold = false;
    else if (event === "execution.blocked") { s.check = str(obj(payload_json).check) || "other"; s.byGuard = s.guarded; }
    else if (event === "transfer.refused_at_airwallex" || event === "transfer.refusal_ended_at_airwallex") s.refused = event === "transfer.refused_at_airwallex";
    else if (event === "proposal.failed") { s.failed = true; s.check = null; }
    else if (event === "proposal.executing" || event === "proposal.executed") { s.run = true; s.failed = false; s.check = null; }
    // Decided against, or a signature that no longer counts: it starts over.
    else Object.assign(s, fresh(), { guarded: s.guarded });
  }
  return of;
}

/** Where each stands; `half`, when given, gets the invoices one of two people signed: nobody decided on those yet. */
export async function paymentStands(db: TenantDb, waiting: readonly { id: string; body_json: string }[], half?: Set<string>): Promise<Map<string, Standing>> {
  const pids = new Map<string, string>(); for (const w of waiting) { const p = str(obj(w.body_json).proposal_id); if (p) pids.set(p, w.id); }
  const out = new Map<string, Standing>(); if (!pids.size) return out;
  const of = await seenOf(db, [...pids.keys()]);
  // A line of a signed batch is told, held, stopped and let go with its batch, whose rows carry the batch's own id.
  const batches = await seenOf(db, [...new Set([...of.values()].map((s) => s.batch).filter((b): b is string => !!b))]);
  const open = await unsettledOf(db, [...pids].map(([p, id]) => ({ id, status: "waiting_cfo", proposal_id: p })));
  for (const [p, id] of pids) {
    const u = open.get(id)!, s = of.get(p), decided = !!s && (s.signed || s.alone || s.run);
    // Never a request to sign, nor "on its way", over another payment of the same invoice, or over this one once it began. One
    // that began and failed with no proof that nothing is out is not certain, whatever holds it since.
    if (u.some((x) => x.why === "another" || (x.why === "sent" || x.why === "out") && (x.proposal_id !== p || !decided || s.failed))) { out.set(id, { stand: "unfinished" }); continue; }
    if (!s) continue;
    if (!s.signed && !s.alone && !s.run && !s.refused) { if (s.half) half?.add(pids.get(p)!); continue; }
    const b = s.run || !s.batch ? undefined : batches.get(s.batch), left = s.run && !s.failed, check = s.check ?? b?.check ?? null;
    const stand: Stand = s.refused ? "refused_there" : left ? (s.signed ? "signed" : s.alone ? "alone" : "running")
      : s.guarded || b?.guarded ? "guard" : s.untold || b?.untold ? "no_channel" : check ? "blocked" : s.failed || b?.failed ? "unfinished" : s.signed ? "signed" : "alone";
    out.set(pids.get(p)!, { stand, ...(stand === "blocked" ? { check: check! } : {}) });
  }
  return out;
}

/** The same for invoices of any status, as every answer in words needs it: one that is not paid, and does not wait for a
 *  signature, is `unfinished` when a payment of it may be out. A file for the company's own bank says its own state. */
export async function standsOf(db: TenantDb, items: readonly { id: string; status?: string; proposal_id?: string | null }[]): Promise<Map<string, Standing>> {
  const out = await paymentStands(db, items.filter((i) => i.status === "waiting_cfo").map((i) => ({ id: i.id, body_json: JSON.stringify({ proposal_id: i.proposal_id ?? null }) })));
  const rest = items.filter((i) => i.status !== "waiting_cfo" && i.status !== "paid"), at = new Map(rest.map((i) => [i.id, i]));
  for (const [id, u] of await unsettledOf(db, rest.map((i) => ({ id: i.id, status: i.status ?? "", proposal_id: i.proposal_id ?? null })))) {
    const i = at.get(id)!; if (u.some((x) => !(i.status === "bank_file" && x.proposal_id === i.proposal_id))) out.set(id, { stand: "unfinished" });
  }
  return out;
}

export async function homeFigures(db: TenantDb, now: Date) {
  const start = monday(now.getTime() - (HOME_WEEKS - 1) * 7 * DAY), from = `${start}T00:00:00.000Z`;
  const rows = await db.select<{ id: string; at: string; body_json: string }>("transactions", { direction: "out", moved: 1, at: { op: ">=", v: from } }, { order: ["sort_key"], desc: true });
  const out = rows.map((r) => ({ id: r.id, at: r.at, b: obj(r.body_json) }));
  const n = new Map<string, number>(); for (const t of out) n.set(str(t.b.currency), (n.get(str(t.b.currency)) ?? 0) + 1);
  const currency = [...n.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "EUR";
  const weeks = Array.from({ length: HOME_WEEKS }, (_x, i) => ({ week: new Date(Date.parse(from) + i * 7 * DAY).toISOString().slice(0, 10), alone: 0, alone_cents: 0, alone_invoices: 0, signed: 0, signed_cents: 0 }));
  // Whether a person had to approve is the register's own word for each row (approval.required): never guessed from an amount.
  const signed = (b: Record<string, unknown>) => sub(b.approval).required === true;
  for (const t of out) {
    if (str(t.b.currency) !== currency) continue;
    const w = weeks.find((x) => x.week === monday(Date.parse(t.at))); if (!w) continue;
    if (signed(t.b)) { w.signed++; w.signed_cents += cents(t.b.amount); } else { w.alone++; w.alone_cents += cents(t.b.amount); if (t.b.invoice) w.alone_invoices++; } // an agent's purchase on its card is no invoice
  }

  // The invoices that came in during those weeks and that the checks held for a person, whatever happened next.
  const inv = (await db.select<{ id: string; status: string; body_json: string }>("invoices", { received_at: { op: ">=", v: from } })).map((r) => {
    const f = obj(r.body_json).findings; return { id: r.id, status: r.status, findings: (Array.isArray(f) ? f : []) as (Checked["findings"][number] & { signals?: unknown })[] };
  });
  const held = inv.filter((i) => heldByChecks(i)), why = new Map<string, number>();
  for (const i of held) { const c = heldCode(holdingFindings(i).length ? holdingFindings(i) : i.findings, i.status); why.set(c, (why.get(c) ?? 0) + 1); }

  // The hash of the terms each waiting payment asks a person to sign, and which signatures a paid one carries: the audit
  // log's own rows (proposal.created; pq_leg.signed over the same terms).
  const waiting = await db.select<{ id: string; body_json: string }>("invoices", { status: "waiting_cfo" }, { order: ["due_date"], limit: 200 });
  const pids = new Map<string, string>(); for (const w of waiting) { const p = str(obj(w.body_json).proposal_id); if (p) pids.set(p, w.id); }
  const asks = await ofSubjects([...pids.keys()], (subject) => db.select<{ subject: string; payload_json: string }>("audit_rows", { event: "proposal.created", subject }, { order: ["seq"] }));
  // Signed for a file of the company's own bank: Purser sends it nowhere, so the page never says it is on its way.
  const files = new Set(asks.filter((a) => str(obj(a.payload_json).kind) === "bank_file_payment").map((a) => pids.get(a.subject)!));
  const terms: Record<string, string> = {}; for (const a of asks) { const h = str(obj(a.payload_json).terms_sha256); if (HEX.test(h)) terms[pids.get(a.subject)!] = h; }

  const last = out.filter((t) => t.b.invoice || sub(t.b.approval).required === true).slice(0, 5);
  const lastIds = last.map((t) => str(sub(t.b.approval).proposal_id)).filter(Boolean);
  const pq = new Set((lastIds.length ? await db.select<{ subject: string; payload_json: string }>("audit_rows", { event: "pq_leg.signed", subject: { in: lastIds } }) : []).map((r) => `${r.subject}|${str(obj(r.payload_json).terms_sha256)}`));
  const paid: Paid[] = last.map((t) => {
    const a = sub(t.b.approval), h = str(a.terms_sha256), i = sub(t.b.invoice), by = signed(t.b) ? "signed" as const : "alone" as const;
    return { id: t.id, at: t.at, payee: str(t.b.counterparty) || str(i.vendor), amount: str(t.b.amount), currency: str(t.b.currency), invoice_id: str(i.ap_id) || null, by, settled: str(t.b.status_words).startsWith("paid"),
      terms_sha256: HEX.test(h) ? h : null, signatures: by === "signed" && a.method === "passkey" ? (pq.has(`${str(a.proposal_id)}|${h}`) ? "passkey,pq" : "passkey") : null };
  });
  const half = new Set<string>(), stands = [...await paymentStands(db, waiting, half)];
  for (const [id, x] of stands) if (x.stand === "unfinished") delete terms[id];
  const sum = (k: "alone" | "signed" | "alone_cents" | "signed_cents") => weeks.reduce((x, w) => x + w[k], 0);
  return {
    currency, from: start, as_of: now.toISOString(), weeks, totals: { alone: sum("alone"), alone_cents: sum("alone_cents"), signed: sum("signed"), signed_cents: sum("signed_cents") },
    other_currencies: [...n.keys()].filter((c) => c && c !== currency),
    held: { total: held.length, waiting: held.filter((i) => ["blocked", "needs_review", "needs_vendor"].includes(i.status)).length, paid: held.filter((i) => i.status === "paid").length, reasons: [...why.entries()].sort((a, b) => b[1] - a[1]).map(([code, count]) => ({ code, count })) },
    terms, half: [...half], stands: Object.fromEntries(stands.map(([id, x]) => [id, x.stand === "signed" && files.has(id) ? "file" : x.stand])), stopped_by: Object.fromEntries(stands.flatMap(([id, x]) => (x.check ? [[id, x.check]] : []))), paid,
  };
}

/** The most rows one kind of answer has. */
const HITS = 6;
interface Hit { kind: "invoice" | "supplier" | "payment"; id: string; title: string; detail: string; amount: string | null; currency: string | null; status: string; href: string }

/** An amount as a person types it or a page prints it, Dutch or English, with or without its currency; null for anything else. */
function amountIn(words: string): Record<string, string> | null {
  const m = /^(€|[a-z]{3})?\s*(\d[\d.,\s]*?)\s*(€|[a-z]{3})?$/i.exec(words);
  if (!m || (m[1] && m[3])) return null;
  const code = m[1] ?? m[3], n = m[2]!, grouped = /^(\d{1,3}(?:([.,\s])\d{3})(?:\2\d{3})*)(?:(?!\2)[.,](\d{1,2}))?$/.exec(n), plain = /^(\d+)(?:[.,](\d{1,2}))?$/.exec(n);
  const whole = grouped ? grouped[1]!.replace(/\D/g, "") : plain?.[1], cents = grouped ? grouped[3] : plain?.[2];
  return whole === undefined ? null : { total: `${whole.replace(/^0+(?=\d)/, "")}.${(cents ?? "").padEnd(2, "0")}`, ...(code ? { currency: code === "€" ? "EUR" : code.toUpperCase() } : {}) };
}

/** What the search finds in this company's own rows for a few words, or null when they are too short or too long. */
export async function searchRows(db: TenantDb, words: string): Promise<Hit[] | null> {
  const q = words.trim(); if (q.length < 2 || q.length > 80) return null;
  const has = { has: q }, sum = amountIn(q);
  type Inv = { id: string; vendor: string; invoice_no: string; total: string; currency: string; status: string; body_json: string };
  const lists = await Promise.all([
    ...(["vendor", "invoice_no", "id"] as const).map((k) => db.select<Inv>("invoices", { [k]: has }, { order: ["received_at"], desc: true, limit: HITS })),
    sum ? db.select<Inv>("invoices", sum, { order: ["received_at"], desc: true, limit: HITS }) : Promise.resolve([] as Inv[]),
  ]);
  const inv = [...new Map(lists.flat().map((i) => [i.id, i])).values()].slice(0, HITS);
  const sup = await db.select<{ id: string; name: string; status: string }>("vendors", { name: has }, { order: ["name"], limit: HITS });
  // A payment is found by the invoice it pays or by its own number (a transfer's request id).
  const byInvoice = inv.length ? await db.select<{ id: string; invoice_id: string | null; status: string; body_json: string }>("payments", { invoice_id: { in: inv.map((i) => i.id) } }, { limit: HITS }) : [];
  const byId = await db.select<{ id: string; invoice_id: string | null; status: string; body_json: string }>("payments", { id: has }, { limit: HITS });
  const pay = [...new Map([...byInvoice, ...byId].map((p) => [p.id, p])).values()].slice(0, HITS);
  const at = (id: string) => `#/invoices/${encodeURIComponent(id)}`;
  return [
    ...inv.map((i): Hit => ({ kind: "invoice", id: i.id, title: i.vendor || i.id, detail: i.invoice_no, // A credit note is money owed back.
      amount: i.total && obj(i.body_json).doc_kind === "credit_note" ? `-${i.total}` : i.total, currency: i.currency, status: i.status, href: at(i.id) })),
    ...sup.map((s): Hit => ({ kind: "supplier", id: s.id, title: s.name, detail: "", amount: null, currency: null, status: s.status, href: "#/suppliers" })),
    ...pay.map((p): Hit => { const b = obj(p.body_json); return { kind: "payment", id: p.id, title: str(b.invoice_no) || p.id, detail: str(b.method), amount: str(b.amount) || null, currency: str(b.currency) || null, status: p.status, href: p.invoice_id ? at(p.invoice_id) : "#/transactions" }; }),
  ];
}

interface HomeCtx { db: TenantDb | null; url: URL; now: Date; caller: Caller | null; env: { sql: Sql } }
/** `asOf`: the day the figures stand at (the demo company's own end; now for every other). */
export function portalHomeRoutes<C extends HomeCtx>(kit: { json(status: number, body: unknown): Response; asOf(c: C): Date }): { method: "GET"; path: string; summary: string; need: "read"; run: (c: C) => Promise<Response> }[] {
  return [
    { method: "GET", path: "/v1/home", need: "read", summary: "The console's first screen, from the company's own rows: `weeks` (eight, each week's Monday: payments an agent made within its limits, `alone` (`alone_invoices`: those that paid an invoice, not a purchase on a card), and those a person had to sign, `signed`, with integer cents) and `totals` in the currency most payments used (`other_currencies` names the rest); `held` (invoices of those weeks the checks held for a person: total, waiting now, paid later, and by reason: a finding's code); `terms` (the SHA-256 of the exact terms each waiting invoice's payment asks to sign); `stands` (where a payment somebody decided on stands, by invoice: signed, alone (Purser pays it within the limit, nobody signed), no_channel (signed, held until the approver lets it go), guard (held by Sentinel Guard), blocked (stopped after the decision, by the check in `stopped_by`), running (on its way) or unfinished; a line of a batch stands where its batch does; an invoice not in it still needs its signature); `paid` (the last five payments: settled says the bank confirmed it, signatures is passkey, or passkey,pq when a post-quantum signature over the same terms is in the audit log); `answered_at` (when a note the signed-in person sent Purser was last answered, or null; GET /v1/feedback has the words). Reads only.",
      run: async (c) => { const who = c.caller!; const [home, answered_at] = await Promise.all([homeFigures(c.db!, kit.asOf(c)), answeredAt(c.env.sql, who.tenantId, who.kind === "session" ? who.user : null)]); return kit.json(200, { ...home, answered_at }); } },
    { method: "GET", path: "/v1/search", need: "read", summary: "Finds the company's own invoices (supplier, number, id or exact total), suppliers on file and payments by `q` (2 to 80 characters; % and _ are letters): at most six of each, newest first, with the console page each opens. 400 bad_query otherwise. Reads only.",
      run: async (c) => { const items = await searchRows(c.db!, c.url.searchParams.get("q") ?? ""); return items ? kit.json(200, { items }) : kit.json(400, { error: "search for 2 to 80 characters", code: "bad_query" }); } },
  ];
}
