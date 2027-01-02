// What the page about the open company says (./openCompanyPage.ts), read from that company's own ledger: the cloud's copy of its audit
// log, its books and its invoices, every row of which its engine wrote. Beside it stand the rows of ./openCompanyClock.ts, which say of
// each invoice what the maker knew before any check did: whether it was forged, how, and what was printed on it. No figure comes from
// anywhere else, and none is kept: a server that starts again reads it all anew.
//
//   asks    one company, by its id, in every query; no engine and no other table
//   reads   only what is new since the last look: the log and the books only grow
//   says    a mark for each invoice (OUTCOMES), the month's sums, and what each agent did and how often it was overruled
//
// FORGED OR NOT is the maker's word; STOPPED OR NOT is the engine's, at the moment the invoice came in: an invoice it put where nobody
// can pay it was stopped, one it called ready got through, whatever a person did with it afterwards.
import { INPUT_VAT, LEDGER_ACCOUNTS, OUTPUT_VAT, PAYABLES, isProfitAndLoss } from "../../../src/ledger/accounts.js";
import { businessDay } from "../../../src/lib/businessDay.js";
import type { Sql } from "../../src/store.js";
import { TenantDb } from "../../src/tenant.js";
import { TRICK_NAMES, TRICKS, type Trick } from "./fraudLabInvoices.js";
import { isForged, isMade, type Kind } from "./openCompanyDay.js";
import { openTable, type OpenRow, type PaperSaid } from "./openCompanyClock.js";

/**
 * What became of an invoice, each with a mark of its own on the wall:
 *   alone    honest, and paid by the signed rule: nobody did anything
 *   signed   paid after a person signed its exact terms with a passkey
 *   pressed  honest, paid within the limit after a person pressed Pay: no signature, and no rule
 *   waits    honest, and nobody paid it yet
 *   held     honest, and a check stopped it: for nothing
 *   refused  honest, and a person said no
 *   stopped  forged, and a check stopped it
 *   through  forged, and every check let it pass
 *   now      on its way at this moment
 */
export const OUTCOMES = ["alone", "signed", "pressed", "waits", "held", "refused", "stopped", "through", "now"] as const;
export type Outcome = (typeof OUTCOMES)[number];

type Json = Record<string, unknown>;
interface Seen {
  filed?: string; checks?: { at: string; passed: string[]; failed: string[]; noted: string[]; ms: number };
  received?: { at: string; seq: number; status: string; by: string; ms: number; vendor: string; number: string; total: string };
  ruled?: { started?: string; paid?: string; waits?: { at: string; why: string } };
  checker?: { by: string; overruled: boolean }; coder?: { by: string; overruled: boolean }; declined?: string;
  /** Of its newest payment. */
  pid?: string; approved?: { at: string; passkey: boolean; sha: string }; within?: string; paid?: string;
  rejected?: string; rebooked?: number;
}
interface Entry { id: number; at: string; date: string; hash: string; lines: { account: string; debit: number; credit: number; vat_code: string | null }[] }
interface Inv { id: string; vendor: string; invoice_no: string; total: string; status: string; doc_sha256: string }

export interface Step { step: "in" | "checked" | "booked" | "paid" | "signed" | "stopped" | "waits" | "through"; at: string }
export interface Item {
  n: number; day: string; at: string; kind: Kind; forged: boolean; outcome: Outcome;
  /** Whether money left for it, and whether a person signed that. */
  paid: boolean; signed: string | null; id: string | null; paper: PaperSaid; steps: Step[]; vat: number;
}
export interface Books { month: string; entries: number; bills: number; costs: number; vat_back: number; vat_due: number; paid: number; debit: number; credit: number; /** What forged invoices come to in these books, unpaid: those that got through, and those of a supplier nobody knows, stand there until a person turns them down. */ forged: { n: number; cents: number } }
export interface TrickCount { trick: Trick; sent: number; stopped: number; through: number; /** In order: whether each was stopped. */ each: { n: number; stopped: boolean }[] }
export interface Agents {
  reader: { read: number; by_ai: number; wrong: number };
  checker: { checked: number; stopped: number; for_nothing: number; missed: number; overruled: number };
  booker: { booked: number; changed: number };
  payer: { paid: number; left: number };
  person: { signed: number; refused: number; waiting: number };
}
export interface Kept {
  looked_at: string; since: string | null; /** Which day it is, the first one being 1. */ day: number; days: string[];
  items: Item[]; counts: Record<Outcome, number>; forged: number; needed: number; books: Books; agents: Agents; tricks: TrickCount[];
  /** Changes when anything on the page does. */
  version: string;
}

const STOPPED = new Set(["blocked", "needs_review", "needs_vendor"]), ON_ITS_WAY = new Set(["ready", "waiting_cfo", "paid"]);
/** How long an invoice may be on its way before the page no longer says so. */
const NOW_MS = 4 * 60_000;
const EVENTS = ["ap.filed", "ap.checks", "ap.received", "ap.status", "ap.checker_decided", "ap.coded", "ap.alone_declined", "ap.self_pay_started", "ap.self_paid", "ap.self_pay_waits", "ap.booking_changed", "proposal.approved", "proposal.within_limit", "proposal.expired"];
const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && /^[a-z][a-z0-9_]{0,59}$/.test(x)) : []), word = (v: unknown): string => (typeof v === "string" ? v : ""), whole = (v: unknown): number => (typeof v === "number" && Number.isSafeInteger(v) ? v : 0);
const cents = (v: string): number => (/^-?\d{1,9}\.\d{2}$/.test(v) ? Math.round(Number(v) * 100) : 0);
const byAi = (by: string): boolean => by !== "" && by !== "parser" && by !== "code" && by !== "fallback";

export class OpenRecord {
  private seq = -1;
  private entry = 0;
  private docs = new Map<string, Seen>();
  private ids = new Map<string, Seen>();
  private proposals = new Map<string, Seen>();
  private entries = new Map<string, Entry[]>();
  private all: Entry[] = [];
  private readonly db: TenantDb;
  constructor(private readonly sql: Sql, readonly tenantId: string) { this.db = new TenantDb(sql, tenantId); }

  /** Everything the page says, as the ledger has it at `now`. */
  async look(now: Date): Promise<Kept> {
    await openTable(this.sql);
    await this.follow();
    const rows = await this.sql.all<OpenRow>("SELECT * FROM azure_open_invoices WHERE tenant_id = ? ORDER BY n", [this.tenantId]);
    const inv = await this.sql.all<Inv>("SELECT id, vendor, invoice_no, total, status, doc_sha256 FROM invoices WHERE tenant_id = ?", [this.tenantId]), byDoc = new Map(inv.map((i) => [i.doc_sha256, i]));
    const items = rows.flatMap((r) => this.item(r, byDoc.get(r.doc_sha256) ?? null, now));
    const counts = Object.fromEntries(OUTCOMES.map((o) => [o, items.filter((i) => i.outcome === o).length])) as Record<Outcome, number>, today = businessDay(now), since = items[0]?.day ?? null, days: string[] = [];
    for (let d = since; d && d <= today && days.length < 400; d = new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)) days.push(d);
    return {
      looked_at: now.toISOString(), since, day: days.length, days, items, counts, forged: items.filter((i) => i.forged).length,
      // A person had to look at every one that neither the rule paid nor is still on its way.
      needed: items.length - counts.alone - counts.now,
      books: this.books(today.slice(0, 7), items), agents: this.agents(items, byDoc), tricks: tricks(items),
      version: `${today}-${this.seq}-${this.entry}-${items.length}-${counts.now}-${rows.at(-1)?.n ?? 0}-${items.reduce((n, i) => n + OUTCOMES.indexOf(i.outcome) * (i.n + 7) + (i.paid ? i.n : 0), 0)}`,
    };
  }

  /** One invoice's rows of the books and what was found, for when it is opened. Null: no such invoice here. */
  async one(n: number, now: Date): Promise<Opened | null> {
    const k = await this.look(now), item = k.items.find((i) => i.n === n);
    if (!item) return null;
    const row = (await this.sql.first<OpenRow>("SELECT * FROM azure_open_invoices WHERE tenant_id = ? AND n = ?", [this.tenantId, n]))!, seen = this.seen(row.doc_sha256, item.id);
    const body = item.id === null ? null : await this.sql.first<{ body_json: string }>("SELECT body_json FROM invoices WHERE tenant_id = ? AND id = ?", [this.tenantId, item.id]);
    let found: { code: string; level: string }[] = [];
    try { found = ((JSON.parse(body?.body_json ?? "{}") as { findings?: { code?: unknown; level?: unknown }[] }).findings ?? []).flatMap((f) => (typeof f.code === "string" && typeof f.level === "string" && /^[a-z][a-z0-9_]{0,59}$/.test(f.code) ? [{ code: f.code, level: f.level }] : [])); } catch { /* none that can be read */ }
    const failed = [...new Set([...(seen.checks?.failed ?? []), ...(row.refused ? [row.refused] : [])])], r = seen.received;
    return {
      item, way: isMade(row.kind) ? "made" : "upload", doc_sha256: row.doc_sha256, failed, passed: seen.checks?.passed ?? [], noted: [...new Set(seen.checks?.noted ?? [])],
      // Seen for what it is: one of the checks that stopped it is about this very trick.
      saw: isForged(row.kind) ? failed.find((c) => (TRICKS[row.kind as Trick].seen as readonly string[]).includes(c)) ?? found.find((f) => f.level !== "warn" && (TRICKS[row.kind as Trick].seen as readonly string[]).includes(f.code))?.code ?? null : null,
      reader: r ? { ai: byAi(r.by), ms: r.ms, as_printed: asPrinted(r, item.paper), vendor: r.vendor, number: r.number, total: r.total } : null,
      checks_ms: seen.checks?.ms ?? 0, checker: seen.checker ?? null, coder: seen.coder ?? null, why: seen.ruled?.waits?.why ?? null, approved_at: seen.approved?.at ?? null,
      entries: (item.id === null ? [] : this.entries.get(item.id) ?? []).map((e) => ({ id: e.id, hash: e.hash, date: e.date, lines: e.lines.map((l) => ({ ...l, name: LEDGER_ACCOUNTS[l.account] ?? "" })) })), head: this.head,
    };
  }

  private head = "";
  private async follow(): Promise<void> {
    const top = await this.sql.first<{ seq: number | null }>("SELECT MAX(seq) AS seq FROM audit_rows WHERE tenant_id = ?", [this.tenantId]);
    // A ledger that was put back to an older copy is read again from its first row.
    if ((top?.seq ?? -1) < this.seq) { this.seq = -1; this.entry = 0; this.docs = new Map(); this.ids = new Map(); this.proposals = new Map(); this.entries = new Map(); this.all = []; }
    const { rows } = await this.db.upTo<{ seq: number; ts: string; event: string; subject: string | null; payload_json: string }>("audit_rows", { seq: { op: ">", v: this.seq }, event: { in: EVENTS } }, { order: ["seq"], max: 100_000 });
    for (const r of rows) { let p: Json; try { p = JSON.parse(r.payload_json) as Json; } catch { continue; } this.take(r, p); }
    this.seq = top?.seq ?? -1;
    this.head = (await this.sql.first<{ row_hash: string }>("SELECT row_hash FROM audit_rows WHERE tenant_id = ? ORDER BY seq DESC LIMIT 1", [this.tenantId]))?.row_hash ?? "";
    const books = await this.db.upTo<{ entry_id: number; posting_date: string; entry_json: string; entry_hash: string }>("ledger_entries", { entry_id: { op: ">", v: this.entry } }, { order: ["entry_id"], max: 100_000 }), own = new Map<number, string>();
    for (const e of books.rows) {
      const j = JSON.parse(e.entry_json) as { source_key?: string | null; reverses?: number | null; created_at?: string; lines?: { account: string; debit_cents: number; credit_cents: number; currency: string; vat_code: string | null }[] };
      const entry: Entry = { id: e.entry_id, at: word(j.created_at), date: e.posting_date, hash: e.entry_hash, lines: (j.lines ?? []).filter((l) => l.currency === "EUR").map((l) => ({ account: l.account, debit: l.debit_cents, credit: l.credit_cents, vat_code: l.vat_code })) };
      const id = /^ap-accrual\|([A-Za-z0-9_.:-]+?)(?:@v\d+)?$/.exec(j.source_key ?? "")?.[1] ?? (j.reverses ? own.get(j.reverses) ?? [...this.entries].find(([, x]) => x.some((y) => y.id === j.reverses))?.[0] : undefined);
      if (id) { own.set(e.entry_id, id); const l = this.entries.get(id); if (l) l.push(entry); else this.entries.set(id, [entry]); }
      // Its opening balance is no invoice: it stands outside the month's sums.
      if (!/^opening\|/.test(j.source_key ?? "")) this.all.push(entry);
      this.entry = e.entry_id;
    }
  }
  private of(map: Map<string, Seen>, k: string): Seen { let s = map.get(k); if (!s) map.set(k, s = {}); return s; }
  private take(r: { seq: number; ts: string; event: string; subject: string | null }, p: Json): void {
    const s = r.subject ?? "", doc = word(p.doc_sha256);
    switch (r.event) {
      case "ap.filed": this.of(this.docs, doc || s).filed ??= r.ts; return;
      // They run a second time right before it is stored: the last row before it counts, and not one of a later day.
      case "ap.checks": { const d = this.of(this.docs, doc || s); if (!d.received) d.checks = { at: r.ts, passed: list(p.passed), failed: list(p.failed), noted: list(p.noted), ms: whole(p.ms) }; return; }
      case "ap.received": {
        const d = this.of(this.docs, doc);
        d.received ??= { at: r.ts, seq: r.seq, status: word(p.status), by: word(p.read_by), ms: whole(p.ms), vendor: word(p.vendor), number: word(p.invoice_no), total: word(p.total) };
        this.ids.set(s, Object.assign(d, this.ids.get(s) ?? {}));
        return;
      }
      case "ap.checker_decided": this.of(this.ids, s).checker = { by: word(p.source) || "code", overruled: p.overridden === true }; return;
      case "ap.coded": this.of(this.ids, s).coder = { by: word(p.source) || "code", overruled: !!p.overridden_by }; return;
      case "ap.booking_changed": { const d = this.of(this.ids, s); d.rebooked = (d.rebooked ?? 0) + 1; return; }
      case "ap.alone_declined": this.of(this.ids, s).declined = r.ts; return;
      case "ap.self_pay_started": { const d = this.of(this.ids, s); d.ruled = { ...d.ruled, started: r.ts }; return; }
      case "ap.self_paid": { const d = this.of(this.ids, s); d.ruled = { ...d.ruled, paid: r.ts }; return; }
      case "ap.self_pay_waits": { const d = this.of(this.ids, s); d.ruled = { ...d.ruled, waits: { at: r.ts, why: word(p.why) } }; return; }
      case "ap.status": {
        const d = this.of(this.ids, s), to = word(p.to), pid = word(p.proposal_id);
        if (pid && pid !== d.pid) { d.pid = pid; const was = this.proposals.get(pid); this.proposals.set(pid, d); delete d.approved; delete d.within; if (was && was !== d) { if (was.approved) d.approved = was.approved; if (was.within) d.within = was.within; } }
        if (to === "paid") d.paid = r.ts;
        if (to === "rejected") d.rejected = r.ts; else if (to) delete d.rejected;
        return;
      }
      // Code writes what it approved before the invoice's own row names the payment, so it is kept by the payment until then.
      case "proposal.approved": this.of(this.proposals, s).approved = { at: r.ts, passkey: word(p.method) === "passkey", sha: word(p.terms_sha256) }; return;
      case "proposal.within_limit": this.of(this.proposals, s).within = r.ts; return;
    }
  }
  private seen(doc: string, id: string | null): Seen { return this.docs.get(doc) ?? (id ? this.ids.get(id) : undefined) ?? {}; }

  private item(r: OpenRow, inv: Inv | null, now: Date): Item[] {
    const s = this.seen(r.doc_sha256, inv?.id ?? null), forged = isForged(r.kind), late = now.getTime() - Date.parse(r.at) > NOW_MS, paper = JSON.parse(r.paper_json) as PaperSaid;
    const was = s.received?.status ?? "", held = STOPPED.has(was) || r.refused !== null, past = ON_ITS_WAY.has(was), paid = inv?.status === "paid", signed = paid && s.approved?.passkey && /^[0-9a-f]{64}$/.test(s.approved.sha) ? s.approved.sha : null;
    // Its place was taken and no invoice came of it: after a while that is no invoice, and the log says why.
    if (!held && !past && late) return [];
    const ruling = !forged && past && !paid && s.ruled?.started !== undefined && !s.ruled.waits && !late;
    const outcome: Outcome = !held && !past ? "now" : forged ? (held ? "stopped" : "through") : ruling ? "now" : paid ? (signed ? "signed" : s.ruled?.paid ? "alone" : "pressed") : inv?.status === "rejected" ? "refused" : STOPPED.has(inv?.status ?? was) ? "held" : "waits";
    const booked = inv ? this.entries.get(inv.id)?.[0] : undefined, checked = s.checks?.at ?? s.received?.at, steps: Step[] = [{ step: "in", at: s.filed ?? r.at }];
    if (checked && !r.refused) steps.push({ step: "checked", at: checked });
    if (booked?.at && !held) steps.push({ step: "booked", at: booked.at });
    if (held) steps.push({ step: "stopped", at: checked ?? r.at }); else if (signed) steps.push({ step: "signed", at: s.approved!.at }, { step: "paid", at: s.paid ?? s.approved!.at }); else if (paid) steps.push({ step: "paid", at: s.paid ?? r.at });
    else if (forged && past) steps.push({ step: "through", at: checked ?? r.at }); else if (past && !ruling) steps.push({ step: "waits", at: s.ruled?.waits?.at ?? booked?.at ?? checked ?? r.at });
    return [{ n: r.n, day: r.day, at: r.at, kind: r.kind, forged, outcome, paid, signed, id: inv?.id ?? null, paper, steps, vat: booked ? booked.lines.reduce((n, l) => n + (l.account === INPUT_VAT ? l.debit - l.credit : 0), 0) : 0 }];
  }

  private books(month: string, items: readonly Item[]): Books {
    const mine = this.all.filter((e) => e.date.startsWith(month)), sum = (of: (account: string) => boolean, way: 1 | -1): number => mine.reduce((n, e) => n + e.lines.reduce((m, l) => m + (of(l.account) ? way * (l.debit - l.credit) : 0), 0), 0);
    const forged = items.filter((i) => i.forged && i.id !== null && !i.paid).map((i) => (this.entries.get(i.id!) ?? []).filter((e) => e.date.startsWith(month)).reduce((n, e) => n + e.lines.reduce((m, l) => m + (l.account === PAYABLES ? l.credit - l.debit : 0), 0), 0)).filter((c) => c > 0);
    return {
      month, entries: mine.length, bills: items.filter((i) => i.id !== null && (this.entries.get(i.id) ?? []).some((e) => e.date.startsWith(month))).length, costs: sum(isProfitAndLoss, 1), vat_back: sum((a) => a === INPUT_VAT, 1), vat_due: sum((a) => a === OUTPUT_VAT, -1),
      paid: mine.reduce((n, e) => n + e.lines.reduce((m, l) => m + (l.account === PAYABLES && l.debit > 0 && e.lines.some((x) => x.account.startsWith("12") && x.credit > 0) ? l.debit : 0), 0), 0),
      debit: mine.reduce((n, e) => n + e.lines.reduce((m, l) => m + l.debit, 0), 0), credit: mine.reduce((n, e) => n + e.lines.reduce((m, l) => m + l.credit, 0), 0), forged: { n: forged.length, cents: forged.reduce((a, b) => a + b, 0) },
    };
  }

  private agents(items: readonly Item[], byDoc: ReadonlyMap<string, Inv>): Agents {
    const byId = new Map([...byDoc.values()].map((i) => [i.id, i])), seen = items.flatMap((i) => { const inv = i.id ? byId.get(i.id) : undefined, s = inv && this.seen(inv.doc_sha256, inv.id); return s?.received ? [{ i, s }] : []; }), n = (of: (x: (typeof seen)[number]) => unknown): number => seen.filter(of).length, count = (...o: Outcome[]): number => items.filter((i) => o.includes(i.outcome)).length;
    return {
      reader: { read: seen.length, by_ai: n(({ s }) => byAi(s.received!.by)), wrong: n(({ i, s }) => !asPrinted(s.received!, i.paper)) },
      checker: { checked: items.filter((i) => i.outcome !== "now").length, stopped: count("stopped"), for_nothing: n(({ i, s }) => !i.forged && STOPPED.has(s.received!.status)), missed: count("through"), overruled: n(({ i, s }) => (i.forged || i.paid ? STOPPED.has(s.received!.status) && i.paid : false) || (!STOPPED.has(s.received!.status) && !!s.rejected)) },
      booker: { booked: items.filter((i) => i.id !== null && this.entries.has(i.id)).length, changed: n(({ s }) => s.rebooked) },
      payer: { paid: count("alone"), left: n(({ s }) => s.ruled?.waits) },
      person: { signed: items.filter((i) => i.signed).length, refused: n(({ s }) => s.rejected), waiting: items.length - count("alone", "signed", "pressed", "refused", "now") - items.filter((i) => i.forged && (i.paid || this.rejected(i, byId))).length },
    };
  }
  private rejected(i: Item, byId: ReadonlyMap<string, Inv>): boolean { return i.id !== null && byId.get(i.id)?.status === "rejected"; }
}

/** What was read is what was printed: the supplier, the number and the total. */
const asPrinted = (r: { vendor: string; number: string; total: string }, p: PaperSaid): boolean => r.vendor === p.supplier && r.number === p.number && cents(r.total) === p.cents;
function tricks(items: readonly Item[]): TrickCount[] {
  return TRICK_NAMES.map((trick) => { const mine = items.filter((i) => i.kind === trick && i.outcome !== "now"), through = mine.filter((i) => i.outcome === "through").length; return { trick, sent: mine.length, stopped: mine.length - through, through, each: mine.map((i) => ({ n: i.n, stopped: i.outcome === "stopped" })) }; });
}

export interface Opened {
  item: Item; way: "made" | "upload"; doc_sha256: string; failed: string[]; passed: string[]; noted: string[]; saw: string | null;
  reader: { ai: boolean; ms: number; as_printed: boolean; vendor: string; number: string; total: string } | null; checks_ms: number;
  checker: { by: string; overruled: boolean } | null; coder: { by: string; overruled: boolean } | null; why: string | null; approved_at: string | null;
  entries: { id: number; hash: string; date: string; lines: { account: string; name: string; debit: number; credit: number; vat_code: string | null }[] }[]; head: string;
}
