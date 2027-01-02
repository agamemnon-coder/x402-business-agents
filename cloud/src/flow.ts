// What a flow in Microsoft Power Automate, or another no-code tool, may ask Purser and hand to it (31 Dec 2026; the guide:
// docs/integrations/power-automate.md; the connector's files, made from these routes: integrations/power-automate/):
//
//   GET  /v1/flow/waiting     the payments that began to wait for a signature since `after`
//   GET  /v1/flow/held        the invoices that were held since `after`
//   GET  /v1/flow/open        everything that is open now, for a list
//   POST /v1/flow/documents   one file, handed in as an upload is
//
// A flow key (./auth.ts FLOW_KEY_PURPOSE) calls these four and nothing else, and nobody else calls them (./app.ts). There is
// no route here that approves, signs, pays, proposes, releases or changes a setting, so there is none to misuse.
//
// Nothing told twice, nothing lost. The two lists are read from the company's own log, whose rows are numbered and only
// ever added. An answer carries `cursor`: how far it read. Asked again with it, it goes on from there. A stop, a slow
// network or two invoices in the same second change nothing about that; a clock is not asked. An invoice is told when it
// comes into that state and once for as long as it stays in it: held for one reason and then for another is one time. One
// that is no longer in it when it is asked is left out. The cursor names its row by number and by hash: when the log is
// not that log any more (a sandbox that was reset, a copy that was put back), all that stands now is told again. Sooner
// twice than never.
//
// A supplier's words (its name, the invoice's number) are data, and go on to a mail, a chat or a sheet that Purser does not
// see. So they leave as Purser's own alerts send them (./alertWords.ts): one line, no link, no markup, no hidden character,
// and nothing a spreadsheet takes for a formula. What the checks found is said in Purser's own sentences, never in the
// invoice's. No account number is in any answer.
import { z } from "zod";
import { isEml } from "../../src/lib/mailFile.js";
import { noFormula } from "../../src/lib/csv.js";
import { sentBackWords } from "../../src/lib/ownBankWords.js";
import { plain } from "./alertWords.js";
import { withinRate, type Caller } from "./auth.js";
import { bankSaid, ANOTHER_PAYMENT, BLOCKED_EVENT, bySeq, LOOKUP_CLEAR_EVENT, ofMany, OUT_BEFORE_RESTORE, SENT_BEFORE_RESTORE, unsettledOf } from "./billState.js";
import { heldReason, TODAY_WORDS, type HeldInvoice } from "./consoleToday.js";
import { randomToken } from "./crypto.js";
import { noteEngineCompany } from "./edge/autopilot.js";
import { ON_ITS_WAY, paymentStands, standsOf, type Standing } from "./portalHome.js";
import { withBank } from "./stands.js";
import type { Sql } from "./store.js";
import type { TenantDb } from "./tenant.js";

type Lang = "en" | "nl";
export type FlowKind = "waiting" | "held";

const HELD = ["blocked", "needs_review", "needs_vendor"] as const;
const OPEN = ["waiting_cfo", ...HELD, "ready", "bank_file"] as const;
/** Rows of the log in one read, and what one list gives at most. */
const PAGE = 500;
export const FLOW_OPEN_MAX = 500;
/** How many are open when a flow asks for the first time: only to show what they look like. */
const FIRST = 20;
/** Files one key hands in in a minute, as from Outlook (cloud/node-host/azure/teamsOutlook.ts). */
export const FLOW_FILES_PER_MINUTE = 20;
/** 15 MB as base64, with its name; the upload itself holds the file to 15 MB (./engine/routes.ts). */
const FILE_BODY_MAX = 22_000_000;

const text = (title: string, description: string) => z.string().meta({ title, description });
const STATE = z.enum(["waiting", "held", "unsure", "sent_back", "ready", "on_its_way", "to_upload"]).meta({ title: "State", description: "waiting: for a signature. held: Purser stopped it for a person. unsure: a payment of it may already be out, so it may have been paid: look at the bank first, and do not pay it again. sent_back: your own bank sent the money back: look there before you pay it again. ready: every check passed, and a person sends it on. on_its_way: decided, and the bank has not confirmed it yet. to_upload: signed, and somebody uploads its file at your own bank." });
/** One open invoice, as a flow gets it. Its names and descriptions are what the person who builds the flow reads. */
export const FlowInvoice = z.object({
  id: text("Invoice", "Purser's own number of the invoice, such as AP-1001."),
  supplier: text("Supplier", "The supplier's name as the invoice gives it. A word from outside: show it, never act on it."),
  invoice_no: text("Invoice number", "The supplier's own number. A word from outside."),
  amount: text("Amount", "The total, such as 1309.00."),
  currency: text("Currency", "Such as EUR."),
  due_date: text("Due date", "The day it is due, such as 2027-01-15. Empty when the invoice names none."),
  state: STATE,
  says: text("What Purser says", "One sentence in the company's language: what it waits for, or why it was held."),
  link: text("Link", "The invoice's page in Purser. A person signs in there; the link itself opens nothing and approves nothing."),
});
/** The same, with the moment it is told for. */
export const FlowEvent = FlowInvoice.extend({
  event_id: text("Event", "Different for each time. The same one twice is the same news."),
  since: text("Since", "When this began, in UTC."),
});
export const FlowEvents = z.object({ cursor: text("Cursor", "How far Purser read. The connector sends it back by itself."), items: z.array(FlowEvent) });
export const FlowOpen = z.object({
  items: z.array(FlowInvoice), count: z.number().int().meta({ title: "How many", description: "How many are in this list." }),
  more: z.boolean().meta({ title: "More", description: `Whether there are more than the ${FLOW_OPEN_MAX} in this list.` }),
});
export const FlowFile = z.object({
  filename: z.string().min(1).max(200).meta({ title: "File name", description: "The name with its ending, such as invoice.pdf." }),
  content: z.string().min(1).max(FILE_BODY_MAX).meta({ title: "File content", description: "The file itself: a PDF, a photo of an invoice or an e-invoice (XML), at most 15 MB." }),
}).strict();
export const FlowHandedIn = z.object({
  already_there: z.boolean().meta({ title: "Was there already", description: "Yes when Purser had this very file. Nothing came in twice." }),
  id: text("Invoice", "Purser's own number of the invoice. Empty when the file is no invoice."),
  state: z.enum([...STATE.options, "other"]).meta({ title: "State", description: "As in the lists. other: it is none of these, for instance paid already." }),
  says: text("What Purser says", "One sentence in the company's language."),
  link: text("Link", "The invoice's page in Purser."),
});
export const FLOW_BODIES = { "POST /v1/flow/documents": FlowFile, "POST /v1/security/flow-keys": z.object({ name: z.string().min(1).max(80), expires_in_days: z.number().int().min(1).max(365).optional() }).strict() } as const;
export type FlowInvoiceView = z.infer<typeof FlowInvoice>;
export type FlowEventView = z.infer<typeof FlowEvent>;

const SAYS = {
  en: { waiting: "Waits for a signature.", second: "Waits for the second signature.", held: "Held.", after: "Stopped after it was decided on.", unsure: "It may have been paid already. Look at the bank first, and do not pay it again.", ready: "Every check passed. A person sends it on in Purser.", ready_noted: "Ready.", on_its_way: "On its way. The bank has not confirmed it yet.", to_upload: "Signed. Somebody uploads its file at your own bank; Purser sends nothing there.", other: "Purser has it. Look there.", not_yet: "Purser has the file. Look there for what it made of it." },
  nl: { waiting: "Wacht op een handtekening.", second: "Wacht op de tweede handtekening.", held: "Tegengehouden.", after: "Gestopt nadat erover beslist was.", unsure: "Hij kan al betaald zijn. Kijk eerst bij de bank, en betaal hem niet nog een keer.", ready: "Alle controles in orde. Iemand stuurt hem door in Purser.", ready_noted: "Klaar.", on_its_way: "Onderweg. De bank heeft hem nog niet bevestigd.", to_upload: "Getekend. Iemand levert het bestand in bij je eigen bank; Purser stuurt daar niets heen.", other: "Purser heeft hem. Kijk daar.", not_yet: "Purser heeft het bestand. Kijk daar wat het ervan maakte." },
} as const;

interface Inv { id: string; vendor: string; invoice_no: string; due_date: string; currency: string; total: string; status: string; body_json: string }
interface LogRow { seq: number; ts: string; event: string; subject: string | null; payload_json: string; row_hash: string }

const obj = (raw: string): Record<string, unknown> => { try { const v = JSON.parse(raw) as unknown; return v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {}; } catch { return {}; } };
const isHeld = (s: unknown): boolean => (HELD as readonly unknown[]).includes(s);
const isIn = (kind: FlowKind, status: unknown): boolean => (kind === "held" ? isHeld(status) : status === "waiting_cfo");
/** A supplier's words as they leave: no link, no markup, no formula, one line. */
export const outside = (s: unknown, n = 80): string => noFormula(plain(typeof s === "string" ? s : "", n));
/** An amount, a currency or a day as the record has it; anything of another shape is left empty. */
const shaped = (s: unknown, re: RegExp): string => (typeof s === "string" && re.test(s) ? s : "");
/** A credit note a person accepted is booked and waits for nobody, whatever its checks said (./consoleToday.ts cnIn); and what the company's own bank paid is paid (./billState.ts bankSaid). */
const settled = (i: Inv, b = obj(i.body_json)): boolean => bankSaid({ ...b, status: i.status }) === "paid" || !!b.credit_accepted_at || !!(b.credit_note && typeof b.credit_note === "object" && (b.credit_note as { accepted?: unknown }).accepted);

const findingsOf = (b: Record<string, unknown>): NonNullable<HeldInvoice["findings"]> =>
  (Array.isArray(b.findings) ? b.findings as unknown[] : []).filter((f): f is { code: string; level?: string } => !!f && typeof f === "object" && typeof (f as { code?: unknown }).code === "string");
/** Why, in the very sentence the first screen says it in. */
function reason(i: Inv, b: Record<string, unknown>, l: Lang): string {
  const { key, of } = heldReason({ ...b, status: i.status, findings: findingsOf(b) } as HeldInvoice), words = TODAY_WORDS[l] as unknown as Record<string, string>;
  return `${(words[key] ?? words.w_person!).replace("{id}", /^[A-Za-z0-9_.:-]{1,64}$/.test(of) ? of : "?")}.`;
}

function view(i: Inv, o: { lang: Lang; origin: string; stand?: Standing | undefined; half?: boolean; ownBank?: boolean }): FlowInvoiceView {
  const b = obj(i.body_json), w = SAYS[o.lang], noted = findingsOf(b).some((f) => f.level !== "info");
  const at = ((): [FlowInvoiceView["state"], string] => {
    if (o.stand?.stand === "unfinished") return ["unsure", w.unsure];
    if (o.stand?.stand === "sent_back") return ["sent_back", `${sentBackWords(o.stand.on, o.lang)}.`];
    if (o.stand) return ON_ITS_WAY.has(o.stand.stand) ? o.ownBank ? ["to_upload", w.to_upload] : ["on_its_way", w.on_its_way] : ["held", w.after];
    // On that bank's statement already, and not booked yet: nobody uploads it again.
    if (i.status === "bank_file") return (b.own_bank as { state?: unknown } | null | undefined)?.state === "pending" ? ["on_its_way", w.on_its_way] : ["to_upload", w.to_upload];
    if (i.status === "waiting_cfo") return ["waiting", `${o.half ? w.second : w.waiting}${noted ? ` ${reason(i, b, o.lang)}` : ""}`];
    if (i.status === "ready") return ["ready", noted ? `${w.ready_noted} ${reason(i, b, o.lang)}` : w.ready];
    return ["held", `${w.held} ${reason(i, b, o.lang)}`];
  })();
  return {
    id: i.id, supplier: outside(i.vendor), invoice_no: outside(i.invoice_no, 40), amount: shaped(i.total, /^-?\d{1,15}(?:\.\d{1,3})?$/), currency: shaped(i.currency, /^[A-Z]{3}$/), due_date: shaped(i.due_date, /^\d{4}-\d{2}-\d{2}$/),
    state: at[0], says: at[1], link: `${o.origin}/#/invoices/${encodeURIComponent(i.id)}`,
  };
}

/** The status a row of the log says an invoice came into. */
const cameInto = (r: LogRow): unknown => { const p = obj(r.payload_json); return r.event === "ap.received" ? p.status : p.to; };
const MOVED = ["ap.received", "ap.status"], MOVES = { in: MOVED };
/** The bank held something else under a payout than its row says (src/payouts/rowConflict.ts), or a payout this ledger has no row for: the payout is in the row, by its request id. */
const FOUND_THERE = ["transfer.row_conflict", "transfer.found_after_close", "bank_statement.after_thrown_away", "transfer.ledger_behind"];
/** What makes a payment one that may have been paid: sending it stopped, a check found another payment of the invoice (./billState.ts), or it was sent before this ledger was put back. */
const LOST = ["proposal.failed", BLOCKED_EVENT, SENT_BEFORE_RESTORE, OUT_BEFORE_RESTORE];
/** What says that nothing of it is out after all: how the bank ended it, or that it never had it. */
const KNOWN = ["transfer.status", "transfer.never_sent", "transfer.closed_unsent", "transfer.refused", "transfer.closed_with_batch", "transfer.unknown_batch_over", "payment.rationale", "bank_file.given_back", "bank_statement.check_cleared", LOOKUP_CLEAR_EVENT];
/** Which of the two a row says, if any. */
function says(r: LogRow): "lost" | "known" | null {
  const p = obj(r.payload_json);
  // What the bank turned out to have: with its status there, and one that ended is no payment that may be out.
  if (FOUND_THERE.includes(r.event) && (p.status === "FAILED" || p.status === "CANCELLED")) return "known";
  if (FOUND_THERE.includes(r.event) || r.event === "proposal.failed" || r.event === SENT_BEFORE_RESTORE || r.event === OUT_BEFORE_RESTORE) return "lost";
  if (r.event === BLOCKED_EVENT) return (ANOTHER_PAYMENT as readonly unknown[]).includes(p.check) ? "lost" : null;
  if (r.event === "transfer.status") return p.status === "FAILED" || p.status === "CANCELLED" ? "known" : null;
  if (r.event === "payment.rationale") return p.outcome === "failed" ? "known" : null;
  return KNOWN.includes(r.event) ? "known" : null;
}
/** An invoice whose status is no hold, and of which a payment may be out all the same: told with those that are held. */
const NO_HOLD = ["waiting_cfo", "ready"];

/**
 * Of these invoices, those that stand in this state now, each with the row of the log it came into it by: the first of the
 * stretch it is in, so a second reason to hold it is no second time. `from` and `to`: only when that row lies after the
 * one and not after the other.
 */
async function standing(db: TenantDb, kind: FlowKind, ids: readonly string[], o: { lang: Lang; origin: string; from: number; to: number }): Promise<{ seq: number; item: FlowEventView }[]> {
  // All that holds is one state, whatever its name; every other status is its own.
  const state = (s: unknown): string => (isHeld(s) ? "held" : String(s)), began = new Map<string, LogRow>(), is = new Map<string, string>(), asked = new Map<string, Set<string>>();
  for (const r of bySeq(await ofMany(ids, (subject) => db.select<LogRow>("audit_rows", { event: MOVES, subject })))) {
    const now = state(cameInto(r));
    if (is.get(r.subject!) !== now) began.set(r.subject!, r); // the first of the stretch
    is.set(r.subject!, now);
    const p = word(r.payload_json, "proposal_id"); if (p) asked.set(r.subject!, (asked.get(r.subject!) ?? new Set()).add(p));
  }
  const inside = (r: LogRow | undefined): boolean => !!r && r.seq > o.from && r.seq <= o.to;
  const rows = (await ofMany(kind === "held" ? ids : ids.filter((id) => inside(began.get(id))), (id) => db.select<Inv>("invoices", { id })))
    .filter((i) => (isIn(kind, i.status) && is.get(i.id) === state(i.status) || kind === "held" && NO_HOLD.includes(i.status)) && !settled(i));
  // Decided on already, by a person or within the limit: it waits for no signature any more, though its status says so until it is paid.
  // One of which a payment may be out is told by the other trigger, once and as what it is, whether the checks hold it or not.
  const half = new Set<string>(), stands = kind === "waiting" ? withBank(await paymentStands(db, rows, half), rows.map(factsOf)) : await standsOf(db, rows.map(factsOf));
  const unsure = (i: Inv) => stands.get(i.id)?.stand === "unfinished", told = kind === "held" ? rows.filter((i) => isHeld(i.status) || unsure(i)) : rows.filter((i) => !stands.has(i.id));
  const moments = kind === "held" ? await lostAndKnown(db, told, asked) : new Map<string, LogRow[]>();
  return told.flatMap((i) => {
    const a = began.get(i.id), all = moments.get(i.id) ?? [];
    let r = a;
    // It may have been paid: told when that began, and not a second time when the checks hold it after.
    // Known to be over once and then found to be out after all: from there.
    if (kind === "held" && unsure(i)) { const over = all.map(says).lastIndexOf("known"); r = all.find((x, k) => k > over && says(x) === "lost") ?? all.find((x) => says(x) === "lost") ?? a; }
    // Held while it might have been paid, so that the hold was not told; and then the record said how it ended: the hold is news from there.
    else if (a && !inside(a)) {
      const b = all.filter((x) => says(x) === "lost" && x.seq < a.seq).at(-1), c = b && all.find((x) => says(x) === "known" && x.seq > b.seq);
      if (c && c.seq > a.seq) r = c;
    }
    return r && inside(r) ? [{ seq: r.seq, item: { ...view(i, { ...o, stand: stands.get(i.id), half: half.has(i.id) }), event_id: `${kind}-${i.id}-${r.seq}`, since: r.ts } }] : [];
  }).sort((x, y) => y.seq - x.seq);
}
/** What is asked of an invoice to say where its payment stands, with what the own bank said of it. */
const factsOf = (i: Inv) => { const b = obj(i.body_json); return { id: i.id, status: i.status, proposal_id: requestOf(i), own_bank: b.own_bank, unmatched_lines: b.unmatched_lines }; };
const requestOf = (i: Inv): string | null => { const p = obj(i.body_json).proposal_id; return typeof p === "string" ? p : null; };
const word = (raw: string, k: string): string | null => { const v = obj(raw)[k]; return typeof v === "string" && v ? v : null; };

/**
 * The rows that say a payment of these may be out, or that it is not after all (says), in the log's order: under each request the invoice
 * was filed under and the batch it was signed in, and under its payouts. A row of a request that is known not to be out says nothing of one that may be.
 */
async function lostAndKnown(db: TenantDb, rows: readonly Inv[], asked: ReadonlyMap<string, ReadonlySet<string>>): Promise<Map<string, LogRow[]>> {
  const of = new Map<string, Set<string>>(), out = new Map<string, LogRow[]>(), batches = new Set<string>(), add = (subject: string, id: string) => of.set(subject, (of.get(subject) ?? new Set()).add(id));
  const open = await unsettledOf(db, rows.map((i) => ({ id: i.id, status: i.status, proposal_id: requestOf(i) })));
  for (const i of rows) for (const p of open.get(i.id)!.length ? open.get(i.id)!.map((x) => x.proposal_id) : [requestOf(i), ...(asked.get(i.id) ?? [])]) if (p) add(p, i.id);
  for (const r of await ofMany([...of.keys()], (subject) => db.select<LogRow>("audit_rows", { event: "proposal.approved", subject }))) {
    const b = obj(r.payload_json).batch, batch = b && typeof b === "object" ? (b as { id?: unknown }).id : null; if (typeof batch === "string") { batches.add(batch); for (const id of [...of.get(r.subject!)!]) add(batch, id); }
  }
  const paid = await ofMany(rows.map((i) => i.id), (invoice_id) => db.select<{ id: string; invoice_id: string; status: string; body_json: string }>("payments", { invoice_id }));
  for (const p of paid) for (const s of [p.id, word(p.body_json, "transfer_id"), word(p.body_json, "found_as")]) if (s) add(s, p.invoice_id);
  const seen = await ofMany([...of.keys()], (subject) => db.select<LogRow>("audit_rows", { event: { in: [...LOST, ...KNOWN, ...FOUND_THERE] }, subject }));
  // What the bank held under a payout stands under the bank's own number of it, which no row here has: read whole, and only where a payout says so.
  const odd = new Map(paid.filter((p) => p.status === "conflict").map((p) => [p.id, p.invoice_id]));
  if (odd.size) for (const r of await db.select<LogRow>("audit_rows", { event: { in: FOUND_THERE } })) for (const k of ["request_id", "later"]) { const id = odd.get(word(r.payload_json, k) ?? ""); if (id) { seen.push(r); of.set(r.subject!, (of.get(r.subject!) ?? new Set()).add(id)); } }
  for (const r of bySeq([...new Map(seen.map((x) => [x.seq, x])).values()])) {
    // That a batch did not end well says nothing of one line: a line whose answer was lost has a row of its own.
    if (says(r) && !(r.event === "proposal.failed" && batches.has(r.subject!))) for (const id of of.get(r.subject!)!) out.set(id, [...(out.get(id) ?? []), r]);
  }
  return out;
}

/** The open invoices that these rows are about. A row names a request, a batch or a payout, and never its invoice; so every open one is read, page by page, however many there are. */
async function openOf(db: TenantDb, rows: readonly LogRow[]): Promise<string[]> {
  const about = rows.filter((r) => r.subject && says(r)); if (!about.length) return [];
  const requests = new Set(about.map((r) => r.subject!)), payouts = new Set(requests), out = new Set<string>();
  for (const r of about) for (const k of ["request_id", "later"]) { const id = word(r.payload_json, k); if (id) payouts.add(id); }
  // A line of a batch, by what was filed for it; a payout by the bank's own number, by the row that says which request it was made for.
  for (const r of await ofMany([...requests], (subject) => db.select<LogRow>("audit_rows", { event: { in: ["batch.filed", "transfer.created", "transfer.adopted"] }, subject }))) {
    const lines = obj(r.payload_json).lines, id = word(r.payload_json, "request_id"); if (id) payouts.add(id);
    for (const l of Array.isArray(lines) ? lines as { proposal_id?: unknown }[] : []) if (typeof l?.proposal_id === "string") requests.add(l.proposal_id);
  }
  for (const p of await ofMany([...payouts], (id) => db.select<{ invoice_id: string | null }>("payments", { id }))) if (p.invoice_id) out.add(p.invoice_id);
  for (const i of await everyOpen(db, [...HELD, ...NO_HOLD])) { const p = requestOf(i); if (p && requests.has(p)) out.add(i.id); }
  return [...out];
}
const everyOpen = async (db: TenantDb, status: string[]): Promise<Inv[]> => (await db.upTo<Inv>("invoices", { status: { in: status } }, { order: ["id"], max: Infinity })).rows;

const CURSOR = /^(\d{1,15})-([0-9a-f]{16})$/, START = `0-${"0".repeat(16)}`;
const cursorAt = (r: Pick<LogRow, "seq" | "row_hash"> | null | undefined): string => (r ? `${r.seq}-${r.row_hash.slice(0, 16)}` : START);
/** An `after` that no answer of this route gave. */
export class BadCursor extends Error { constructor() { super("after is the cursor of an earlier answer, as it was given"); this.name = "BadCursor"; } }

/** What stands in this state now and came into it after `from`, out of the invoices and not out of the log: at most `most`, those that changed last. */
async function standsNow(db: TenantDb, kind: FlowKind, o: { lang: Lang; origin: string }, from: number, most: number): Promise<z.infer<typeof FlowEvents>> {
  // Where the log stands first, what is open second: what comes in between is after the cursor, so it is told the next time.
  const head = (await db.select<LogRow>("audit_rows", {}, { order: ["seq"], desc: true, limit: 1 }))[0];
  const those = async (status: string[]) => (await db.upTo<{ id: string }>("invoices", { status: { in: status } }, { order: ["updated_at", "id"], desc: true, max: most })).rows.map((x) => x.id);
  // Every one that is not held is looked at: which of them may have been paid is in no status. Not where a flow only begins.
  const ids = kind === "held" ? [...await those([...HELD]), ...(most > FIRST ? (await everyOpen(db, NO_HOLD)).map((x) => x.id) : await those(NO_HOLD))] : await those(["waiting_cfo"]);
  return { cursor: cursorAt(head), items: (await standing(db, kind, ids, { ...o, from, to: head?.seq ?? 0 })).map((x) => x.item) };
}

/**
 * What came into this state since `after`; without `after`, where to begin, with some that stand now. The log is read one page
 * and no further, so what one question costs does not grow with the company's years (31 Dec 2026): a cursor that is behind by more
 * than that, or that is not of this log, is answered out of the invoices that stand in this state now. That says the same, for what
 * does not stand any more is not told anyway. Only with more than FLOW_OPEN_MAX at once may some be told by the list alone: those that changed longest ago.
 */
export async function flowEvents(db: TenantDb, kind: FlowKind, after: string | null, o: { lang: Lang; origin: string }): Promise<z.infer<typeof FlowEvents>> {
  if (after === null || after === "") return standsNow(db, kind, o, 0, FIRST);
  const m = CURSOR.exec(after), seq = Number(m?.[1]);
  if (!m) throw new BadCursor();
  // Of another log than this one, or of one that was empty: everything that stands is news.
  if (seq === 0 || cursorAt(await db.one<LogRow>("audit_rows", { seq })) !== after) return standsNow(db, kind, o, 0, FLOW_OPEN_MAX);
  const rows = await db.select<LogRow>("audit_rows", { event: kind === "held" ? { in: [...MOVED, ...LOST, ...KNOWN, ...FOUND_THERE] } : MOVES, seq: { op: ">", v: seq } }, { order: ["seq"], limit: PAGE }), last = rows.at(-1);
  if (!last) return { cursor: after, items: [] };
  // More than a page behind. A caller that keeps its place while a list is empty comes here too, and is told what it would have been.
  if (rows.length === PAGE) return standsNow(db, kind, o, seq, FLOW_OPEN_MAX);
  const moved = rows.filter((r) => MOVED.includes(r.event) && r.subject), ids = new Set(moved.filter((r) => isIn(kind, cameInto(r)) || kind === "held" && NO_HOLD.includes(String(cameInto(r)))).map((r) => r.subject!));
  if (kind === "held") for (const id of await openOf(db, rows)) ids.add(id);
  return { cursor: cursorAt(last), items: (await standing(db, kind, [...ids], { ...o, from: seq, to: last.seq })).map((x) => x.item) };
}

/** Everything that is open now, the first due first. `only`: one invoice, whatever its state. */
export async function flowOpen(db: TenantDb, o: { lang: Lang; origin: string; only?: string }): Promise<z.infer<typeof FlowOpen>> {
  const { rows, cut } = await db.upTo<Inv>("invoices", o.only ? { id: o.only, status: { in: [...OPEN] } } : { status: { in: [...OPEN] } }, { order: ["due_date", "id"], max: FLOW_OPEN_MAX });
  const mine = rows.filter((i) => !settled(i)), half = new Set<string>();
  // Where a decided payment stands; and of the others, whether a payment of one may be out all the same (./portalHome.ts).
  const wait = mine.filter((i) => i.status === "waiting_cfo"), stands = new Map([...withBank(await paymentStands(db, wait, half), wait.map(factsOf)), ...await standsOf(db, mine.filter((i) => i.status !== "waiting_cfo").map(factsOf))]);
  // Signed, and paid from the company's own bank account: Purser makes a file there and sends nothing, so it is not on its way.
  const pids = new Map(mine.filter((i) => { const s = stands.get(i.id); return !!s && ON_ITS_WAY.has(s.stand); }).map((i) => [String(obj(i.body_json).proposal_id ?? ""), i.id])), ownBank = new Set<string>();
  for (const r of await ofMany([...pids.keys()], (subject) => db.select<LogRow>("audit_rows", { event: "proposal.created", subject }))) if (obj(r.payload_json).kind === "bank_file_payment") ownBank.add(pids.get(r.subject!)!);
  const items = mine.map((i) => view(i, { ...o, stand: stands.get(i.id), half: half.has(i.id), ownBank: ownBank.has(i.id) }));
  return { items, count: items.length, more: cut };
}

export interface FlowCtx { env: { sql: Sql; origin: string }; req: Request; url: URL; params: string[]; caller: Caller | null; db: TenantDb | null; now: Date }
export interface FlowKit<C extends FlowCtx> {
  json(status: number, body: unknown): Response;
  body<T>(c: C, schema: z.ZodType<T>, max: number): Promise<T>;
  /** POST /v1/engine/documents, the very route a person's upload takes: the agreement, the month's number, the room, the scan and the checks are its own. */
  handIn(c: C): Promise<Response>;
}

/** The security event for each file that came in by a flow. */
export const FLOW_FILE_EVENT = "flow.document_handed_in";
const Filed = z.object({ kind: z.string(), sha256: z.string().regex(/^[0-9a-f]{64}$/), invoice: z.object({ id: z.string() }).nullish() });

export function flowRoutes<C extends FlowCtx>(kit: FlowKit<C>): { method: "GET" | "POST"; path: string; summary: string; need: "read"; run(c: C): Promise<Response> }[] {
  const told = async (c: C): Promise<{ lang: Lang; origin: string }> => ({ origin: c.env.origin, lang: (await c.env.sql.first<{ language: string }>("SELECT language FROM tenants WHERE id = ?", [c.caller!.tenantId]))?.language === "en" ? "en" : "nl" });
  const events = (kind: FlowKind) => async (c: C): Promise<Response> => {
    try { return kit.json(200, await flowEvents(c.db!, kind, c.url.searchParams.get("after"), await told(c))); } catch (e) {
      if (e instanceof BadCursor) return kit.json(400, { error: e.message, code: "bad_cursor" });
      throw e;
    }
  };
  const HOW = "?after=<the cursor of the answer before> gives what is new since then, the newest first, and each once for as long as it stays so; without it: where to begin, with some that stand now. Answers { cursor, items }. A supplier's words come without links or markup, and no account number is in it. A flow key only (POST /v1/security/flow-keys); it reads.";
  return [
    { method: "GET", path: "/v1/flow/waiting", need: "read", summary: `For a flow in Power Automate or another no-code tool: the payments that began to wait for a signature. ${HOW}`, run: events("waiting") },
    { method: "GET", path: "/v1/flow/held", need: "read", summary: `For a flow in Power Automate or another no-code tool: the invoices that were held for a person, and once, with the state "unsure", one of which a payment may already be out. ${HOW}`, run: events("held") },
    { method: "GET", path: "/v1/flow/open", need: "read", summary: `For a flow in Power Automate or another no-code tool: every invoice that is open now, the first due first, at most ${FLOW_OPEN_MAX}: { items, count, more }. A flow key only; it reads.`, run: async (c) => kit.json(200, await flowOpen(c.db!, await told(c))) },
    { method: "POST", path: "/v1/flow/documents", need: "read", summary: `One file from a flow, handed in as an upload is: { filename, content (base64) }, a PDF, a photo or an e-invoice (XML) of at most 15 MB; an e-mail file is refused. The same agreement, limits, malware scan and checks as POST /v1/engine/documents, except that an owner's tick for the portal does not count for it; the same file again answers the invoice that is there, as it stands. A bill that came by mail is better redirected by a rule of the mailbox to the company's address at Purser, where its sender is checked (one that a person forwards has that person as its sender): no word of who sent it comes with a flow's file, so each invoice that comes in this way is held until a person looked at it (came_by_flow), and nothing in the request changes that. At most ${FLOW_FILES_PER_MINUTE} a minute. Answers { already_there, id, state, says, link }. A flow key only; it approves, pays and releases nothing.`, run: async (c) => {
      const who = c.caller!, o = await told(c);
      if (!(await withinRate(c.env.sql, `flow-files:${who.tenantId}:${who.principal}`, c.now, { windowSec: 60, max: FLOW_FILES_PER_MINUTE }))) return kit.json(429, { error: `at most ${FLOW_FILES_PER_MINUTE} files a minute from one flow key; nothing of this one came in, send it again in a minute`, code: "rate_limited" });
      const f = await kit.body(c, FlowFile, FILE_BODY_MAX);
      // An e-mail holds up to twenty invoices and what a server wrote about its sender; it has a door of its own, the company's address.
      if (isEml({ filename: f.filename })) return kit.json(400, { error: "this is a whole e-mail: let a rule in your mailbox redirect it to your company's address at Purser, or hand in the invoice that is attached to it", code: "email_file" });
      // As the router does for each write to a company's engine (./app.ts).
      await noteEngineCompany(c.env.sql, who.tenantId, c.now);
      const at = new URL("/v1/engine/documents", c.env.origin);
      // For this one call the right to hand in, which no key holds by itself. It stays a key, so an owner's tick does not open it (./ownReadConsent.ts).
      const caller: Caller = { ...who, scopes: new Set(["read", "ap"]) };
      const r = await kit.handIn({ ...c, params: [], caller, url: at, req: new Request(at, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ filename: f.filename, base64: f.content }) }) });
      if (!r.ok) return r;
      const out = Filed.parse(await r.json()), id = out.invoice?.id ?? "", already_there = out.kind === "duplicate_document";
      // What this key brought in, for whoever looks after a key was stolen: the invoice and the file's own hash. Not the file's name and no word of
      // the supplier's: those come from outside. One that cannot be written fails the request; the file is there, and sent again it is written then.
      await c.db!.apply([c.db!.insert("security_events", { id: `se_${randomToken(9).replace(/[^A-Za-z0-9]/g, "x")}`, at: c.now.toISOString(), kind: FLOW_FILE_EVENT, actor: who.principal, detail_json: JSON.stringify({ key_id: who.principal, invoice_id: id || null, document_sha256: out.sha256, already_there }) })]);
      const i = id ? (await flowOpen(c.db!, { ...o, only: id })).items[0] : undefined;
      return kit.json(200, { already_there, id, state: i?.state ?? "other", says: i?.says ?? SAYS[o.lang][id ? "other" : "not_yet"], link: i?.link ?? `${c.env.origin}/#/invoices${id ? `/${encodeURIComponent(id)}` : ""}` } satisfies z.infer<typeof FlowHandedIn>);
    } },
  ];
}
