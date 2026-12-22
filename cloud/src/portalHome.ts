// The console's first screen and its search (21 Dec 2026, owner-directed), each in one answer from the company's own rows:
//   GET /v1/home       what Purser paid by itself and what a person signed, week by week for eight weeks; the invoices its
//                      checks held, by reason; the last payments; the hash of the terms each waiting payment asks to sign
//   GET /v1/search     invoices, suppliers and payments that match a few words, for the search (Ctrl K)
// Every read goes through TenantDb, which puts the company's id on each query (invariant 4). Both only read. Nothing is
// estimated: a week with no payment is a week with none, and a company with no payment has no total.

import { heldByChecks, holdingFindings, type Checked } from "./pilotFigures.js";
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
 * The invoices whose payment a person has signed and that is still on its way out (its waiting time, or the bank): the
 * list calls them waiting_cfo until they are paid, but nothing is asked of anybody (22 Dec 2026). From the audit log: the
 * newest decision about the payment is an approval. A signature that no longer counts (needs_reapproval) asks again.
 */
export async function signedOnTheWay(db: TenantDb, waiting: readonly { id: string; body_json: string }[]): Promise<string[]> {
  const pids = new Map<string, string>(); for (const w of waiting) { const p = str(obj(w.body_json).proposal_id); if (p) pids.set(p, w.id); }
  if (!pids.size) return [];
  const rows = await db.select<{ event: string; subject: string }>("audit_rows", { event: { in: ["proposal.approved", "proposal.executing", "proposal.executed", "proposal.needs_reapproval", "proposal.cancelled", "proposal.expired", "proposal.rejected"] }, subject: { in: [...pids.keys()] } }, { order: ["seq"] });
  const last = new Map<string, string>(); for (const r of rows) last.set(r.subject, r.event);
  return [...last].filter(([, e]) => e === "proposal.approved" || e === "proposal.executing" || e === "proposal.executed").map(([p]) => pids.get(p)!);
}

export async function homeFigures(db: TenantDb, now: Date) {
  const start = monday(now.getTime() - (HOME_WEEKS - 1) * 7 * DAY), from = `${start}T00:00:00.000Z`;
  const rows = await db.select<{ id: string; at: string; body_json: string }>("transactions", { direction: "out", moved: 1, at: { op: ">=", v: from } }, { order: ["sort_key"], desc: true });
  const out = rows.map((r) => ({ id: r.id, at: r.at, b: obj(r.body_json) }));
  const n = new Map<string, number>(); for (const t of out) n.set(str(t.b.currency), (n.get(str(t.b.currency)) ?? 0) + 1);
  const currency = [...n.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "EUR";
  const weeks = Array.from({ length: HOME_WEEKS }, (_x, i) => ({ week: new Date(Date.parse(from) + i * 7 * DAY).toISOString().slice(0, 10), alone: 0, alone_cents: 0, signed: 0, signed_cents: 0 }));
  // Whether a person had to approve is the register's own word for each row (approval.required): never guessed from an amount.
  const signed = (b: Record<string, unknown>) => sub(b.approval).required === true;
  for (const t of out) {
    if (str(t.b.currency) !== currency) continue;
    const w = weeks.find((x) => x.week === monday(Date.parse(t.at))); if (!w) continue;
    if (signed(t.b)) { w.signed++; w.signed_cents += cents(t.b.amount); } else { w.alone++; w.alone_cents += cents(t.b.amount); }
  }

  // The invoices that came in during those weeks and that the checks held for a person, whatever happened next.
  const inv = (await db.select<{ id: string; status: string; body_json: string }>("invoices", { received_at: { op: ">=", v: from } })).map((r) => {
    const f = obj(r.body_json).findings; return { id: r.id, status: r.status, findings: (Array.isArray(f) ? f : []) as (Checked["findings"][number] & { signals?: unknown })[] };
  });
  const held = inv.filter((i) => heldByChecks(i)), why = new Map<string, number>();
  for (const i of held) { const c = heldCode(holdingFindings(i).length ? holdingFindings(i) : i.findings, i.status); why.set(c, (why.get(c) ?? 0) + 1); }

  // The hash of the terms each waiting payment asks a person to sign, and which signatures a paid one carries: the audit
  // log's own rows (proposal.created; pq_leg.signed over the same terms).
  const waiting = await db.select<{ id: string; body_json: string }>("invoices", { status: "waiting_cfo" }, { order: ["due_date"], limit: 20 });
  const pids = new Map<string, string>(); for (const w of waiting) { const p = str(obj(w.body_json).proposal_id); if (p) pids.set(p, w.id); }
  const asks = pids.size ? await db.select<{ subject: string; payload_json: string }>("audit_rows", { event: "proposal.created", subject: { in: [...pids.keys()] } }, { order: ["seq"] }) : [];
  const terms: Record<string, string> = {}; for (const a of asks) { const h = str(obj(a.payload_json).terms_sha256); if (HEX.test(h)) terms[pids.get(a.subject)!] = h; }

  const last = out.filter((t) => t.b.invoice || sub(t.b.approval).required === true).slice(0, 5);
  const lastIds = last.map((t) => str(sub(t.b.approval).proposal_id)).filter(Boolean);
  const pq = new Set((lastIds.length ? await db.select<{ subject: string; payload_json: string }>("audit_rows", { event: "pq_leg.signed", subject: { in: lastIds } }) : []).map((r) => `${r.subject}|${str(obj(r.payload_json).terms_sha256)}`));
  const paid: Paid[] = last.map((t) => {
    const a = sub(t.b.approval), h = str(a.terms_sha256), i = sub(t.b.invoice), by = signed(t.b) ? "signed" as const : "alone" as const;
    return { id: t.id, at: t.at, payee: str(t.b.counterparty) || str(i.vendor), amount: str(t.b.amount), currency: str(t.b.currency), invoice_id: str(i.ap_id) || null, by, settled: str(t.b.status_words).startsWith("paid"),
      terms_sha256: HEX.test(h) ? h : null, signatures: by === "signed" && a.method === "passkey" ? (pq.has(`${str(a.proposal_id)}|${h}`) ? "passkey,pq" : "passkey") : null };
  });
  const sum = (k: "alone" | "signed" | "alone_cents" | "signed_cents") => weeks.reduce((x, w) => x + w[k], 0);
  return {
    currency, from: start, as_of: now.toISOString(), weeks, totals: { alone: sum("alone"), alone_cents: sum("alone_cents"), signed: sum("signed"), signed_cents: sum("signed_cents") },
    other_currencies: [...n.keys()].filter((c) => c && c !== currency),
    held: { total: held.length, waiting: held.filter((i) => ["blocked", "needs_review", "needs_vendor"].includes(i.status)).length, paid: held.filter((i) => i.status === "paid").length, reasons: [...why.entries()].sort((a, b) => b[1] - a[1]).map(([code, count]) => ({ code, count })) },
    terms, signed: await signedOnTheWay(db, waiting), paid,
  };
}

/** The most rows one kind of answer has. */
const HITS = 6;
interface Hit { kind: "invoice" | "supplier" | "payment"; id: string; title: string; detail: string; amount: string | null; currency: string | null; status: string; href: string }

/** What the search finds in this company's own rows for a few words, or null when they are too short or too long. */
export async function searchRows(db: TenantDb, words: string): Promise<Hit[] | null> {
  const q = words.trim(); if (q.length < 2 || q.length > 80) return null;
  const has = { has: q };
  type Inv = { id: string; vendor: string; invoice_no: string; total: string; currency: string; status: string };
  const lists = await Promise.all([
    ...(["vendor", "invoice_no", "id"] as const).map((k) => db.select<Inv>("invoices", { [k]: has }, { order: ["received_at"], desc: true, limit: HITS })),
    /^\d+([.,]\d{1,2})?$/.test(q) ? db.select<Inv>("invoices", { total: Number(q.replace(",", ".")).toFixed(2) }, { order: ["received_at"], desc: true, limit: HITS }) : Promise.resolve([] as Inv[]),
  ]);
  const inv = [...new Map(lists.flat().map((i) => [i.id, i])).values()].slice(0, HITS);
  const sup = await db.select<{ id: string; name: string; status: string }>("vendors", { name: has }, { order: ["name"], limit: HITS });
  // A payment is found by the invoice it pays or by its own number (a transfer's request id).
  const byInvoice = inv.length ? await db.select<{ id: string; invoice_id: string | null; status: string; body_json: string }>("payments", { invoice_id: { in: inv.map((i) => i.id) } }, { limit: HITS }) : [];
  const byId = await db.select<{ id: string; invoice_id: string | null; status: string; body_json: string }>("payments", { id: has }, { limit: HITS });
  const pay = [...new Map([...byInvoice, ...byId].map((p) => [p.id, p])).values()].slice(0, HITS);
  const at = (id: string) => `#/invoices/${encodeURIComponent(id)}`;
  return [
    ...inv.map((i): Hit => ({ kind: "invoice", id: i.id, title: i.vendor || i.id, detail: i.invoice_no, amount: i.total, currency: i.currency, status: i.status, href: at(i.id) })),
    ...sup.map((s): Hit => ({ kind: "supplier", id: s.id, title: s.name, detail: "", amount: null, currency: null, status: s.status, href: "#/suppliers" })),
    ...pay.map((p): Hit => { const b = obj(p.body_json); return { kind: "payment", id: p.id, title: str(b.invoice_no) || p.id, detail: str(b.method), amount: str(b.amount) || null, currency: str(b.currency) || null, status: p.status, href: p.invoice_id ? at(p.invoice_id) : "#/transactions" }; }),
  ];
}

interface HomeCtx { db: TenantDb | null; url: URL; now: Date }
/** `asOf`: the day the figures stand at (the demo company's own end; now for every other). */
export function portalHomeRoutes<C extends HomeCtx>(kit: { json(status: number, body: unknown): Response; asOf(c: C): Date }): { method: "GET"; path: string; summary: string; need: "read"; run: (c: C) => Promise<Response> }[] {
  return [
    { method: "GET", path: "/v1/home", need: "read", summary: "The console's first screen, from the company's own rows: `weeks` (eight, each week's Monday: payments an agent made within its limits, `alone`, and those a person had to sign, `signed`, with integer cents) and `totals` in the currency most payments used (`other_currencies` names the rest); `held` (invoices of those weeks the checks held for a person: total, waiting now, paid later, and by reason: a finding's code); `terms` (the SHA-256 of the exact terms each waiting invoice's payment asks to sign); `paid` (the last five payments: settled says the bank confirmed it, signatures is passkey, or passkey,pq when a post-quantum signature over the same terms is in the audit log). Reads only.",
      run: async (c) => kit.json(200, await homeFigures(c.db!, kit.asOf(c))) },
    { method: "GET", path: "/v1/search", need: "read", summary: "Finds the company's own invoices (supplier, number, id or exact total), suppliers on file and payments by `q` (2 to 80 characters; % and _ are letters): at most six of each, newest first, with the console page each opens. 400 bad_query otherwise. Reads only.",
      run: async (c) => { const items = await searchRows(c.db!, c.url.searchParams.get("q") ?? ""); return items ? kit.json(200, { items }) : kit.json(400, { error: "search for 2 to 80 characters", code: "bad_query" }); } },
  ];
}
