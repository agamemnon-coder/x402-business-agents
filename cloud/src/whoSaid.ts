// Who said what about an invoice (31 Dec 2026; docs/who-said-what.md): what the reader, the checks, the Checker, the Coder, the
// Payer and a person each said, in order, from the company's own log, and who has to do something now.
//   GET /v1/invoices/{id}/who-said     ?lang=en|nl, else the company's language
// It only reads, and nothing in the engine reads it. Every event passes publicEvent (src/engine/events.ts) before it goes
// into the rules (src/ui/whoSaid.ts): the raw rows hold whole account numbers and what a model wrote, and neither is ever
// sent or logged. People stand by their role: a key gets the very answer a person gets, and no name is in it.
//
// Which rows are about an invoice: those with its own id; those with its document's SHA-256 (or with the first 16 of it,
// behind the reader's task), which is taken from the invoice's own ap.received row; and those of its payment's proposal.
import { bankSaid } from "./billState.js";
import { publicEvent, type EventRow } from "../../src/engine/events.js";
import { whoSaid, type Lang, type SaidOptions, type Signer, type WhoSaid } from "../../src/ui/whoSaid.js";
import { companyHasCfo, type Caller } from "./auth.js";
import { heldReason, TODAY_WORDS, type HeldInvoice } from "./consoleToday.js";
import type { EngineApi } from "./engine/api.js";
import { ON_ITS_WAY, standsOf } from "./portalHome.js";
import { askedTurns } from "./questions.js";
import type { Sql } from "./store.js";
import type { TenantDb } from "./tenant.js";

export interface WhoSaidCtx { db: TenantDb | null; now: Date; url: URL; params: string[]; caller: Caller | null; env: { sql: Sql; engine?: (tenantId: string) => Pick<EngineApi, "invoice"> } }

/** Who has to do something now. `role`: which person, where that is known. `since`: when the supplier was asked. `at`: the company's own bank has the payment and has not booked it yet. */
export interface Ball { who: "purser" | "person" | "supplier" | "nobody"; role?: "owner" | "cfo"; since?: string; at?: "bank" }
export type WhoSaidAnswer = WhoSaid & { ball: Ball };

/** The most rows of the log one answer reads: the last ones. */
export const SAID_ROWS = 500;
const READER_ROWS = ["claude", "azure", "azure_ai", "own", "own_ai"].flatMap((x) => [`${x}.read`, `${x}.fallback`]);
const OF_INVOICE = ["ap.received", "ap.checker_decided", "ap.coded", "ap.payer_proposed", "ap.corrected", "ap.hold_cleared", "ap.hold_clearance_ended", "ap.do_not_pay", "ap.status"];
const OF_DOCUMENT = ["ap.checks", "ap.reading_escalated", "ap.reading_not_used", ...READER_ROWS];
const OF_PAYMENT = ["proposal.approved", "proposal.rejected", "proposal.cancelled", "proposal.expired", "proposal.needs_reapproval"];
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

/**
 * In which role each payment was signed. The row names the key and its person as they were called then (src/passkey/process.ts);
 * that name is compared here and goes no further. One person of this company with that name, who was given no other role since:
 * their role. Anything else, such as an approval on a company's own runner, is "a person": never a guess.
 */
async function signers(db: TenantDb, rows: readonly EventRow[]): Promise<(seq: number) => Signer> {
  const signed = rows.filter((r) => r.event === "proposal.approved" || r.event === "proposal.rejected").at(-1), name = signed && /^(.+) \((?:passkey|security key) [^ ()]+\)$/.exec(String(obj(signed.payload_json)["approver"]))?.[1];
  if (!signed || !name) return () => "person";
  const [people, moved] = await Promise.all([db.select<{ id: string; role: string }>("users", { display_name: name }), db.select<{ detail_json: string }>("security_events", { kind: "person.role_changed", at: { op: ">=", v: signed.ts } })]);
  const p = people.length === 1 && !moved.some((m) => obj(m.detail_json)["person"] === people[0]!.id) ? people[0]! : null, role: Signer = p && (p.role === "cfo" || p.role === "owner") ? p.role : "person";
  return (seq) => (seq === signed.seq ? role : "person");
}

type Found = { code: string; level?: string; detail?: unknown };
/** The invoice's findings as they stand, by their codes. Null: not known. */
const findingsOf = (body: Record<string, unknown>): Found[] | null => (Array.isArray(body["findings"]) ? (body["findings"] as unknown[]).filter((f): f is Found => !!f && typeof f === "object" && typeof (f as Found).code === "string") : null);
/** What holds it now: by code, in the first screen's own words (as ./flow.ts says them), and by the Checker's own word, also one an owner carried on over. */
function nowOf(i: { status: string; body: Record<string, unknown> }, found: Found[], words: Record<string, string>): NonNullable<SaidOptions["now"]> {
  const own = (f: Found) => f.code === "checker_hold" || f.code === "checker_reject", code = found.filter((f) => !own(f) && f.level !== "warn" && f.level !== "info"), h = heldReason({ ...i.body, status: i.status, findings: code } as HeldInvoice);
  return { codes: [...new Set(code.map((f) => (/^[a-z][a-z_]{1,39}$/.test(f.code) ? f.code : "other")))], why: (words[h.key] ?? words["w_person"]!).replace("{id}", /^[A-Za-z0-9_.:-]{1,64}$/.test(h.of) ? h.of : "?"), checker: found.some(own) };
}

/** Who has to do something now, from the invoice as it stands, the question to its supplier and the payment's own log. */
async function ballOf(c: WhoSaidCtx, i: { id: string; status: string; body: Record<string, unknown> }): Promise<Ball> {
  const db = c.db!, credit = i.body["credit_note"], pid = i.body["proposal_id"];
  if (DONE.has(i.status) || i.body["credit_accepted_at"] || (credit && typeof credit === "object" && (credit as { accepted?: unknown }).accepted)) return { who: "nobody" };
  // What the company's own bank paid is paid, whatever the checks say of the invoice (./billState.ts bankSaid).
  const { own_bank, unmatched_lines } = i.body;
  if (bankSaid({ status: i.status, own_bank, unmatched_lines }) === "paid") return { who: "nobody" };
  const signs = async (): Promise<Ball> => ({ who: "person", role: await companyHasCfo(c.env.sql, c.caller!.tenantId) ? "cfo" : "owner" });
  if (HELD.has(i.status)) {
    const asked = (await askedTurns(db, c.now, { ids: [i.id] })).get(i.id);
    if (asked?.turn === "supplier") return { who: "supplier", since: asked.since };
    // It takes the place of one that was refused: only an owner ends that, with the passkey.
    return heldReason({ ...i.body, id: i.id, status: i.status, findings: findingsOf(i.body) ?? [] } as HeldInvoice).key === "w_instead" ? { who: "person", role: "owner" } : { who: "person" };
  }
  // Paid from the company's own bank (src/payouts/ownBank.ts): the read model says bank_file until the invoice is paid, whatever
  // became of the file. A person uploads it, and never once more while that bank has it or booked it.
  const own = i.body["own_bank"] && typeof i.body["own_bank"] === "object" ? (i.body["own_bank"] as { state?: unknown }).state : null;
  if (own === "pending") return { who: "nobody", at: "bank" };
  if (i.status !== "waiting_cfo") return { who: "person" };
  const stand = (await standsOf(db, [{ id: i.id, status: i.status, proposal_id: typeof pid === "string" ? pid : null, own_bank, unmatched_lines }])).get(i.id);
  // Decided on: on its way it is Purser's; stopped after that a person looks. The Sentinel's stop is an owner's to end.
  if (stand && ON_ITS_WAY.has(stand.stand)) {
    // Signed for such a file: Purser makes it and sends nothing (./flow.ts, ./portalHome.ts).
    const asks = await db.select<{ payload_json: string }>("audit_rows", { event: "proposal.created", subject: String(pid) });
    return asks.some((r) => obj(r.payload_json)["kind"] === "bank_file_payment") ? { who: "person" } : { who: "purser" };
  }
  return !stand ? signs() : stand.stand === "guard" ? { who: "person", role: "owner" } : stand.stand === "no_channel" ? signs() : { who: "person" };
}

export interface WhoSaidRoute<C> { method: "GET"; path: string; summary: string; need: "read"; run: (c: C) => Promise<Response> }
export function whoSaidRoutes<C extends WhoSaidCtx>(kit: { json(status: number, body: unknown): Response }): WhoSaidRoute<C>[] {
  return [
    { method: "GET", path: "/v1/invoices/{id}/who-said", need: "read", summary: "What each agent, Purser's checks and a person said of one invoice, from the company's own log: { recorded (false: the log holds none of it), agreed (every voice said yes), disputed (something was overruled, or two readings differed), lines: [{ who, verdict, name and word (the same in words, in the language of ?lang=en or nl), says, used (false: it did not count), overruled_by, rule, own_words (a model's own reason, as data), times (when it was asked more than once), at }], ball: { who: purser, person, supplier or nobody, role, since, at (bank: the company's own bank has the payment) } (who has to do something now) }. People stand by their role, never by name. It only reads.",
      run: async (c) => {
        const id = c.params[0]!, db = c.db!, row = await db.one<{ id: string; status: string; body_json: string }>("invoices", { id }), there = row ? null : await c.env.engine?.(c.caller!.tenantId).invoice(id) ?? null;
        if (!row && !there) return kit.json(404, { error: "no such invoice in this company", code: "not_found" });
        const asked = c.url.searchParams.get("lang"), lang: Lang = asked === "en" || asked === "nl" ? asked : (await c.env.sql.first<{ language: string }>("SELECT language FROM tenants WHERE id = ?", [c.caller!.tenantId]))?.language === "en" ? "en" : "nl";
        const body = row ? obj(row.body_json) : { proposal_id: there!.proposal?.id, findings: there!.findings }, status = row?.status ?? there!.status, words = TODAY_WORDS[lang] as unknown as Record<string, string>;
        // The scan's finding is Purser's own sentence: it names the fields two readers read differently.
        const found = findingsOf(body), scan = found?.find((f) => f.code === "read_from_scan")?.detail;
        const [rows, ball] = await Promise.all([rowsOf(db, id), ballOf(c, { id, status, body })]), signer = await signers(db, rows);
        const said = whoSaid(rows.map(publicEvent), { lang, signer, reason: (codes) => words[heldReason({ findings: codes.map((code) => ({ code })) }).key] ?? words["w_person"]!, ...(found ? { now: nowOf({ status, body }, found, words) } : {}), ...(typeof scan === "string" ? { scan } : {}) });
        return kit.json(200, { ...said, ball } satisfies WhoSaidAnswer);
      } },
  ];
}
