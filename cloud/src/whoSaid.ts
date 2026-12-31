// Who said what about an invoice (31 Dec 2026; docs/who-said-what.md): what the reader, the checks, the Checker, the Coder, the
// Payer and a person each said, in order, from the company's own log, and who has to do something now.
//   GET /v1/invoices/{id}/who-said     ?lang=en|nl, else the company's language
// It only reads, and nothing in the engine reads it. Every event passes publicEvent (src/engine/events.ts) before it goes
// into the rules (src/ui/whoSaid.ts): the raw rows hold whole account numbers and what a model wrote, and neither is ever
// sent or logged. People stand by their role: a key gets the very answer a person gets, and no name is in it.
//
// Which rows are about an invoice: those with its own id; those with its document's SHA-256 (or with the first 16 of it,
// behind the reader's task), which is taken from the invoice's own ap.received row; and those of its payment's proposal.
import { publicEvent, type EventRow } from "../../src/engine/events.js";
import { whoSaid, type Lang, type Signer, type WhoSaid } from "../../src/ui/whoSaid.js";
import { companyHasCfo, type Caller } from "./auth.js";
import { heldReason, TODAY_WORDS } from "./consoleToday.js";
import type { EngineApi } from "./engine/api.js";
import { ON_ITS_WAY, standsOf } from "./portalHome.js";
import type { Sql } from "./store.js";
import type { TenantDb } from "./tenant.js";

export interface WhoSaidCtx { db: TenantDb | null; now: Date; url: URL; params: string[]; caller: Caller | null; env: { sql: Sql; engine?: (tenantId: string) => Pick<EngineApi, "invoice"> } }

/** Who has to do something now. `role`: which person, where that is known. `since`: when the supplier was asked. */
export interface Ball { who: "purser" | "person" | "supplier" | "nobody"; role?: "owner" | "cfo"; since?: string }
export type WhoSaidAnswer = WhoSaid & { ball: Ball };

/** The most rows of the log one answer reads: the last ones. */
export const SAID_ROWS = 500;
const READER_ROWS = ["claude", "azure", "azure_ai", "own", "own_ai"].flatMap((x) => [`${x}.read`, `${x}.fallback`]);
const OF_INVOICE = ["ap.received", "ap.checker_decided", "ap.coded", "ap.payer_proposed", "ap.corrected", "ap.hold_cleared", "ap.hold_clearance_ended", "ap.do_not_pay", "ap.status"];
const OF_DOCUMENT = ["ap.checks", "ap.reading_escalated", "ap.reading_not_used", ...READER_ROWS];
const OF_PAYMENT = ["proposal.approved", "proposal.rejected"];
const HELD: ReadonlySet<string> = new Set(["blocked", "needs_review", "needs_vendor"]), DONE: ReadonlySet<string> = new Set(["paid", "paid_elsewhere", "rejected"]);

const obj = (raw: string): Record<string, unknown> => { try { const v = JSON.parse(raw) as unknown; return v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {}; } catch { return {}; } };

/** The rows of the log that are about this invoice, in their order. */
async function rowsOf(db: TenantDb, id: string): Promise<EventRow[]> {
  const some = async (event: string[], subject: string[]) => (subject.length ? db.select<EventRow>("audit_rows", { event: { in: event }, subject: { in: subject } }, { order: ["seq"], desc: true, limit: SAID_ROWS }) : []);
  const mine = await some(OF_INVOICE, [id]), payloads = mine.map((r) => ({ event: r.event, p: obj(r.payload_json) }));
  const sha = payloads.map(({ event, p }) => (event === "ap.received" ? p["doc_sha256"] : null)).find((x): x is string => typeof x === "string" && /^[0-9a-f]{64}$/.test(x)), d = sha?.slice(0, 16);
  // The one payment that was asked last; an earlier one that lapsed is no word about this one. D1 takes at most 100 values in a query.
  const pay = payloads.map(({ event, p }) => (event === "ap.status" && typeof p["proposal_id"] === "string" ? p["proposal_id"] : null)).find((x): x is string => !!x);
  const [doc, paid] = await Promise.all([
    some(OF_DOCUMENT, sha ? [sha, `ap.read:${d}`, `ap.reread:${d}`, `ap.scan:forward:${d}`, `ap.scan:reverse:${d}`, `ap.scan:second:${d}`, `ap.scan:second:${d}:again`] : []),
    some(OF_PAYMENT, pay ? [pay] : []),
  ]);
  return [...mine, ...doc, ...paid].sort((a, b) => b.seq - a.seq).slice(0, SAID_ROWS).reverse();
}

/** In which role a payment was signed: the CFO where the company had one then; its owner where it never had one; else only "a person". */
async function signers(db: TenantDb): Promise<(at: string) => Signer> {
  const people = await db.select<{ role: string; created_at: string }>("users", { role: { in: ["cfo", "owner"] } }), cfos = people.filter((p) => p.role === "cfo");
  return (at) => (cfos.some((p) => p.created_at <= at) ? "cfo" : !cfos.length && people.some((p) => p.created_at <= at) ? "owner" : "person");
}

/** Who has to do something now, from the invoice as it stands, the question to its supplier and the payment's own log. */
async function ballOf(c: WhoSaidCtx, i: { id: string; status: string; body: Record<string, unknown> }): Promise<Ball> {
  const db = c.db!, credit = i.body["credit_note"], pid = i.body["proposal_id"];
  if (DONE.has(i.status) || i.body["credit_accepted_at"] || (credit && typeof credit === "object" && (credit as { accepted?: unknown }).accepted)) return { who: "nobody" };
  const signs = async (): Promise<Ball> => ({ who: "person", role: await companyHasCfo(c.env.sql, c.caller!.tenantId) ? "cfo" : "owner" });
  if (HELD.has(i.status)) {
    const asked = (await db.select<{ asked_at: string }>("supplier_questions", { invoice_id: i.id, closed_at: null, answer_invoice_id: null }, { order: ["n"], desc: true, limit: 1 }))[0];
    return asked ? { who: "supplier", since: asked.asked_at } : { who: "person" };
  }
  if (i.status !== "waiting_cfo") return { who: "person" };
  const stand = (await standsOf(db, [{ id: i.id, status: i.status, proposal_id: typeof pid === "string" ? pid : null }])).get(i.id);
  // Decided on: on its way it is Purser's; stopped after that a person looks. The Sentinel's stop is an owner's to end.
  return !stand ? signs() : ON_ITS_WAY.has(stand.stand) ? { who: "purser" } : stand.stand === "guard" ? { who: "person", role: "owner" } : stand.stand === "no_channel" ? signs() : { who: "person" };
}

export interface WhoSaidRoute<C> { method: "GET"; path: string; summary: string; need: "read"; run: (c: C) => Promise<Response> }
export function whoSaidRoutes<C extends WhoSaidCtx>(kit: { json(status: number, body: unknown): Response }): WhoSaidRoute<C>[] {
  return [
    { method: "GET", path: "/v1/invoices/{id}/who-said", need: "read", summary: "What each agent, Purser's checks and a person said of one invoice, from the company's own log: { recorded (false: the log holds none of it), lines: [{ who, verdict, says, used (false: it did not count), overruled_by, rule, own_words (a model's own reason, as data), at }], ball: { who: purser, person, supplier or nobody, role, since } (who has to do something now) }. People stand by their role, never by name. It only reads.",
      run: async (c) => {
        const id = c.params[0]!, db = c.db!, row = await db.one<{ id: string; status: string; body_json: string }>("invoices", { id }), there = row ? null : await c.env.engine?.(c.caller!.tenantId).invoice(id) ?? null;
        if (!row && !there) return kit.json(404, { error: "no such invoice in this company", code: "not_found" });
        const asked = c.url.searchParams.get("lang"), lang: Lang = asked === "en" || asked === "nl" ? asked : (await c.env.sql.first<{ language: string }>("SELECT language FROM tenants WHERE id = ?", [c.caller!.tenantId]))?.language === "en" ? "en" : "nl";
        const body = row ? obj(row.body_json) : { proposal_id: there!.proposal?.id }, status = row?.status ?? there!.status, words = TODAY_WORDS[lang] as unknown as Record<string, string>;
        // The scan's finding is Purser's own sentence: it names the fields two readers read differently.
        const scan = (Array.isArray(body["findings"]) ? body["findings"] as { code?: unknown; detail?: unknown }[] : []).find((f) => f?.code === "read_from_scan")?.detail;
        const [rows, signer, ball] = await Promise.all([rowsOf(db, id), signers(db), ballOf(c, { id, status, body })]);
        const said = whoSaid(rows.map(publicEvent), { lang, signer, reason: (codes) => words[heldReason({ findings: codes.map((code) => ({ code })) }).key] ?? words["w_person"]!, ...(typeof scan === "string" ? { scan } : {}) });
        return kit.json(200, { ...said, ball } satisfies WhoSaidAnswer);
      } },
  ];
}
