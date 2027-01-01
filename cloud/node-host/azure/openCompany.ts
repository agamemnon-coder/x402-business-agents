// The open company (1 Jan 2027; infra/azure/services/openCompany.md): a made-up company that does its own administration where anybody can
// watch. ./openCompanyClock.ts makes an invoice at each moment of the day and hands it to the company's engine; this answers what the page
// shows of it, and is all that the page can ask. Off unless AZURE_OPEN_COMPANY names the company (./openCompanySettings.ts), and the page
// about the sandbox is on.
//
//   GET /v1/azure/open                         the figures, as data
//   GET /v1/azure/open/page?lang=&v=           what the page shows, in pieces; nothing but "v" while nothing changed
//   GET /v1/azure/open/invoices/{n}?lang=      one of its invoices, opened
//
// Public, and only reading: of this one company's own rows, by its id. No account but its country and last four, no address of a mail, and no
// word of a document but what the maker itself printed on it. What is asked is looked up once in three seconds for everybody together, so a
// thousand who watch cost what one costs; the server's limit for each address stands before it (../../src/app.ts). The Worker on
// Cloudflare never loads this.
import { z } from "zod";
import { ROUTES } from "../../src/app.js";
import { logEvent } from "../../src/log.js";
import type { Sql } from "../../src/store.js";
import { OpenClock, type ClockOptions, type Still } from "./openCompanyClock.js";
import { KEPT } from "./openCompanyDay.js";
import { openedTree, viewOf, type OpenView } from "./openCompanyPage.js";
import { OpenRecord, type Kept } from "./openCompanyRecord.js";
import type { Tree } from "./openCompanyTree.js";
import type { Lang } from "./openCompanyWords.js";

type Route = (typeof ROUTES)[number];
export const OPEN_PATH = "/v1/azure/open";
/** Why nothing comes in, or when the next one does. */
export interface Standing { still: Still | null; next: string | null }

/** How often the clock looks whether an invoice is due. */
const EVERY_MS = 10_000;
/** How long an answer serves everybody, and how many opened invoices are kept for as long. */
const LOOK_AGAIN_MS = 3_000, OPENED_MOST = 200;

/** The figures, for whoever wants to count with them: fixed words and numbers, and no free text at all. */
export interface OpenCompanyState {
  looked_at: string; made_up_company: true; test_money_only: true; since: string | null; day: number; invoices: number; most: number;
  forged: number; stopped: number; got_through: number; honest: number; paid_alone: number; paid_signed: number; paid_pressed: number; waiting: number; held_for_nothing: number; turned_down: number; on_its_way: number; needed_a_person: number;
  next: string | null; still: Still | null;
  books: { month: string; entries: number; costs_cents: number; vat_back_cents: number; vat_due_cents: number; paid_cents: number; debit_cents: number; credit_cents: number };
  tricks: { trick: string; sent: number; stopped: number; got_through: number }[];
  now: { invoice: number; steps: { step: string; at: string }[] } | null;
}
export function stateOf(k: Kept, st: Standing): OpenCompanyState {
  const c = k.counts, b = k.books, last = k.items.at(-1);
  return {
    looked_at: k.looked_at, made_up_company: true, test_money_only: true, since: k.since, day: k.day, invoices: k.items.length, most: KEPT,
    forged: k.forged, stopped: c.stopped, got_through: c.through, honest: k.items.length - k.forged, paid_alone: c.alone, paid_signed: c.signed, paid_pressed: c.pressed, waiting: c.waits, held_for_nothing: c.held, turned_down: c.refused, on_its_way: c.now, needed_a_person: k.needed,
    next: st.next, still: st.still, books: { month: b.month, entries: b.entries, costs_cents: b.costs, vat_back_cents: b.vat_back, vat_due_cents: b.vat_due, paid_cents: b.paid, debit_cents: b.debit, credit_cents: b.credit },
    tricks: k.tricks.map((t) => ({ trick: t.trick, sent: t.sent, stopped: t.stopped, got_through: t.through })), now: last ? { invoice: last.n, steps: last.steps.map((s) => ({ step: s.step, at: s.at })) } : null,
  };
}

/** What the page has of it. Null: there is nothing of ours to show (the company is gone, closed, or not what it has to be), and the page is as it is without this. */
export interface OpenOnPage { view: OpenView; at: { n: number; tree: Tree } | null }

const Lng = z.enum(["en", "nl"]).catch("en"), Asked = z.string().regex(/^[1-9]\d{0,2}$/).transform(Number).refine((n) => n <= KEPT), Version = z.string().max(200).catch("");

/** One look for everybody: what was seen, kept for three seconds or until the clock says that something changed. */
export class OpenWindow {
  private record: OpenRecord | null = null;
  private had: { until: number; kept: Kept; standing: Standing } | null = null;
  private looking: Promise<{ kept: Kept; standing: Standing } | null> | null = null;
  private views = new Map<string, { of: Kept; view: OpenView }>();
  private opened = new Map<string, { until: number; tree: Tree | null }>();
  constructor(private readonly o: { sql: Sql; clock: Pick<OpenClock, "standing">; now: () => Date }) {}

  changed(): void { this.had = null; this.opened.clear(); }
  async look(): Promise<{ kept: Kept; standing: Standing } | null> {
    if (this.had && this.o.now().getTime() < this.had.until) return this.had;
    return (this.looking ??= this.fresh().finally(() => { this.looking = null; }));
  }
  private async fresh(): Promise<{ kept: Kept; standing: Standing } | null> {
    const s = await this.o.clock.standing();
    if (!s) { this.had = null; return null; }
    if (this.record?.tenantId !== s.id) this.record = new OpenRecord(this.o.sql, s.id);
    const now = this.o.now(), kept = await this.record.look(now);
    this.had = { until: now.getTime() + LOOK_AGAIN_MS, kept, standing: { still: s.still, next: s.next } };
    return this.had;
  }
  async view(l: Lang): Promise<OpenView | null> {
    const s = await this.look();
    if (!s) return null;
    const had = this.views.get(l);
    if (had && had.of === s.kept) return had.view;
    const view = viewOf(s.kept, s.standing, l);
    this.views.set(l, { of: s.kept, view });
    return view;
  }
  async one(n: number, l: Lang): Promise<Tree | null> {
    if (!(await this.look()) || !this.record) return null;
    const key = `${l}${n}`, now = this.o.now(), had = this.opened.get(key);
    if (had && now.getTime() < had.until) return had.tree;
    const x = await this.record.one(n, now), tree = x && openedTree(l, x);
    if (this.opened.size >= OPENED_MOST) this.opened.clear();
    this.opened.set(key, { until: now.getTime() + LOOK_AGAIN_MS * 5, tree });
    return tree;
  }
}

const json = (status: number, body: unknown, seconds = 0): Response => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": seconds ? `public, max-age=${seconds}` : "no-store", "x-robots-tag": "noindex" } });
const gone = (): Response => json(404, { error: "there is no open company here now", code: "not_found" });

export function openRoutes(w: OpenWindow): Route[] {
  return [
    { method: "GET", path: OPEN_PATH, summary: "The open company of this sandbox as figures: a made-up company with test money that gets made-up invoices, forged ones among them. How many came, were stopped, got through, were paid by the signed rule or by a person's signature, and needed a person; the month's books; when the next one comes. Nothing of any other company.", need: "public", run: async () => { const s = await w.look(); return s ? json(200, stateOf(s.kept, s.standing), 3) : gone(); } },
    { method: "GET", path: `${OPEN_PATH}/page`, summary: "What the page about the open company shows, in pieces: ?lang=en or nl, and v, the version the page has. The same v: { v } alone.", need: "public", run: async (c) => {
      const v = await w.view(Lng.parse(c.url.searchParams.get("lang")));
      return !v ? gone() : Version.parse(c.url.searchParams.get("v") ?? "") === v.v ? json(200, { v: v.v }, 3) : json(200, v, 3);
    } },
    { method: "GET", path: `${OPEN_PATH}/invoices/{n}`, summary: "One invoice of the open company, by its number on the wall: what was printed on it, who said what, its place in the books and its fingerprints. ?lang=en or nl.", need: "public", run: async (c) => {
      const n = Asked.safeParse(c.params[0]);
      if (!n.success) return json(400, { error: `an invoice is a whole number from 1 to ${KEPT}`, code: "bad_request" });
      const tree = await w.one(n.data, Lng.parse(c.url.searchParams.get("lang")));
      return tree ? json(200, { n: n.data, tree }, 3) : json(404, { error: "no such invoice", code: "not_found" });
    } },
  ];
}

/** Adds the three to the Worker's routes and starts the clock. Called once, before the first request and before the page (./about.ts). */
export function startOpenCompany(o: Omit<ClockOptions, "changed"> & { everyMs?: number }): { stop(): Promise<void>; onPage(l: Lang, asked: string | null): Promise<OpenOnPage | null>; clock: OpenClock } {
  if (ROUTES.some((r) => r.path === OPEN_PATH)) throw new Error("the open company has its routes already");
  const clock: OpenClock = new OpenClock({ ...o, changed: () => { window.changed(); } }), window = new OpenWindow({ sql: o.sql, clock, now: o.now ?? (() => new Date()) }), mine = openRoutes(window);
  ROUTES.push(...mine);
  clock.begin(o.everyMs ?? EVERY_MS);
  return {
    clock,
    // The page stands also when this cannot be read: then it is the page without it, and the log says so.
    onPage: async (l, asked) => { try { const view = await window.view(l), n = Asked.safeParse(asked ?? ""); if (!view) return null; const tree = n.success ? await window.one(n.data, l) : null; return { view, at: tree && n.success ? { n: n.data, tree } : null }; } catch (e) { logEvent("error", "azure_open_company_not_shown", { error: e }); return null; } },
    stop: async () => { for (const r of mine) { const at = ROUTES.indexOf(r); if (at >= 0) ROUTES.splice(at, 1); } await clock.stop(); },
  };
}
