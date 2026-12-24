// After the pilot (24 Dec 2026, the owner: "think about the CTA after the pilot like report, contact with Max, everything").
// What a pilot company sees on its closing page, and what it can ask there:
//
//   the figures   its own records only (./savings.ts, one rule for every page): its own invoices and the practice ones apart
//   go on, talk   a short form: what they want next, mail or phone, a time that suits, one question. Kept for that company
//                 (pilot_next, the contact sealed), read by the platform's owner on the Companies page. The owner's phone
//                 gets the company and the kind, never how to reach them. Nothing is mailed to the company, nothing is
//                 sold and nothing is switched on: the pilot goes on only when the platform's owner extends it.
//   the desk      a note in the Pilot desk (POST /v1/feedback) is a request too when it is a question, or when the pilot is in
//                 its last week, over, or out of invoices (deskAsk): a firm that writes there is not closed unread either
//   three answers would you miss it, what was missing, may we quote you (no unless they say yes; a yes only means the
//                 owner may ask: a quote is published on a separate written yes, never on this one)
//   stop          the ways that exist already: Settings, Your data (./offboardingView.ts), or doing nothing (./pilotEnd.ts)
//
// Only a signed-in owner or CFO of a pilot company fills in the form or answers: a key, an agent and any other role are
// refused there (a note in the desk may come from anyone of the company; all it does is wait, at most WAIT_DAYS). At
// most ASKS_A_DAY requests a company a day, counted in the same statement that writes. Every query names its company, but
// for the owner's own list (GET /v1/admin/pilot/ends, a platform admin only).
import { z } from "zod";
import type { Caller } from "./auth.js";
import { randomToken } from "./crypto.js";
import { logEvent } from "./log.js";
import { companyMode, PilotRefused } from "./pilot.js";
import { agreementOf, ownInvoicesState } from "./pilotAgreement.js";
import { closedDays, LAST_WEEK, phaseOf, pilotDates, type PilotDates } from "./pilotEnd.js";
import { kybOf } from "./pilotKyb.js";
import { PILOT_ROLES } from "./pilotProgram.js";
import { pilotWindow } from "./pilotWindow.js";
import { closingSavings, savedHeadline, type Savings } from "./savings.js";
import { openFieldOrNull, sealField } from "./sealedFields.js";
import type { Sql } from "./store.js";
import { TenantDb, type Stmt } from "./tenant.js";
import { BACKUP_DAYS } from "./yourData.js";

export const ASKS_A_DAY = 5;
export const WANTS = ["own_invoices", "more_time", "bookkeeper", "unsure"] as const;

/** One line of a person's own words: no control or invisible characters. */
const words = (max: number) => z.string().max(max * 2).transform((s) => s.replace(/[\p{Cc}\p{Cf}]/gu, " ").replace(/\s+/g, " ").trim()).pipe(z.string().max(max));
const Mail = z.string().trim().max(200).email();
/** A phone number as people write it: 8 to 15 digits, with +, spaces, dots, dashes or brackets. */
const Phone = z.string().trim().max(30).regex(/^\+?[0-9 ().-]+$/).refine((s) => { const n = s.replace(/\D/g, "").length; return n >= 8 && n <= 15; });

const how = { contact: z.string().max(200), reach: z.enum(["mail", "phone"]), suits: words(120).default(""), question: words(1000).default("") };
export const NextAsk = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("go_on"), want: z.enum(WANTS), ...how }).strict(),
  z.object({ kind: z.literal("talk"), ...how }).strict(),
]).superRefine((b, x) => { if (!(b.reach === "mail" ? Mail : Phone).safeParse(b.contact).success) x.addIssue({ code: "custom", path: ["contact"], message: b.reach === "mail" ? "that is not an e-mail address" : "that is not a phone number" }); });
export type NextAsk = z.infer<typeof NextAsk>;
export const Answers = z.object({ miss: z.enum(["very", "bit", "not"]).nullable().default(null), missing: words(1000).default(""), quote_ok: z.boolean().default(false) }).strict();
export type Answers = z.infer<typeof Answers>;

/** A signed-in owner or CFO of a pilot company, never a key or an agent; answers their id. */
async function asker(sql: Sql, caller: Caller): Promise<string> {
  if (caller.kind !== "session" || !caller.user || !mayAsk(caller)) throw new PilotRefused(403, "pilot_role", "only a signed-in owner or CFO of the company asks this; nothing was sent");
  if (!(await companyMode(sql, caller.tenantId))?.pilot) throw new PilotRefused(403, "not_pilot", "this company is not a pilot company; nothing was sent");
  return caller.user;
}
const mayAsk = (c: Caller): boolean => c.kind === "session" && (PILOT_ROLES as readonly string[]).includes(c.role ?? "");

export async function saveAsk(sql: Sql, tenantId: string, by: string, b: NextAsk, now: Date): Promise<string> {
  const id = `pn_${randomToken(12).replace(/[^A-Za-z0-9]/g, "x")}`, at = now.toISOString();
  const contact = await sealField("pilot_next", tenantId, id, b.contact.trim());
  const put = await sql.run(`INSERT INTO pilot_next (tenant_id, id, kind, want, reach, contact, suits, question, by_user, at)
    SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM pilot_next WHERE tenant_id = ? AND kind <> 'desk' AND at > ?) < ?`,
  [tenantId, id, b.kind, b.kind === "go_on" ? b.want : null, b.reach, contact, b.suits, b.question, by, at, tenantId, new Date(now.getTime() - 86_400_000).toISOString(), ASKS_A_DAY]);
  if (put.changes !== 1) throw new PilotRefused(429, "pilot_asked", `your company asked ${ASKS_A_DAY} times today already; every one of them is read`);
  return id;
}

/**
 * A note in the Pilot desk that waits for an answer as a request does; null when it holds nothing: another company's kind, or
 * a remark while the pilot simply runs. The statement goes in the same write as the note. The address is the one the
 * person signs in with, sealed; without one, or without a sealing key, it is empty and the note waits all the same.
 */
export async function deskAsk(sql: Sql, tenantId: string, n: { id: string; user: string | null; actor: string; text: string; question: boolean }, now: Date): Promise<Stmt | null> {
  const w = await pilotWindow(sql, tenantId, now, { open: false });
  if (!w || !(n.question || w.ended || phaseOf(w.ends_at, now) !== "running")) return null;
  const db = new TenantDb(sql, tenantId), email = n.user ? (await db.one<{ email: string | null }>("users", { id: n.user }))?.email : null;
  let contact = "";
  if (email) try { contact = await sealField("pilot_next", tenantId, n.id, email); } catch { logEvent("warn", "pilot_desk_contact_not_kept", { tenant: tenantId }, now); }
  return db.insert("pilot_next", { id: n.id, kind: "desk", reach: "mail", contact, suits: "", question: n.text, by_user: n.user ?? n.actor, at: now.toISOString() });
}

/** Keeps the three answers, the newest in place of the older; true the first time. */
export async function saveAnswers(sql: Sql, tenantId: string, by: string, a: Answers, now: Date): Promise<boolean> {
  const at = now.toISOString(), row = [a.miss, a.missing, a.quote_ok ? 1 : 0, by, at];
  if ((await sql.run("INSERT OR IGNORE INTO pilot_answers (tenant_id, id, miss, missing, quote_ok, by_user, at) VALUES (?, 'main', ?, ?, ?, ?, ?)", [tenantId, ...row])).changes === 1) return true;
  await sql.run("UPDATE pilot_answers SET miss = ?, missing = ?, quote_ok = ?, by_user = ?, at = ? WHERE tenant_id = ? AND id = 'main'", [...row, tenantId]);
  return false;
}
async function readAnswers(db: TenantDb): Promise<{ miss: string | null; missing: string; quote_ok: boolean; at: string } | null> {
  const r = await db.one<{ miss: string | null; missing: string; quote_ok: number; at: string }>("pilot_answers", { id: "main" });
  return r && { miss: r.miss, missing: r.missing, quote_ok: r.quote_ok === 1, at: r.at };
}

type AskKind = "go_on" | "talk" | "desk";
interface AskRow { id: string; kind: AskKind; want: string | null; reach: "mail" | "phone"; contact: string; suits: string; question: string; at: string; handled_at: string | null }
/** The requests nobody answered yet, then the answered ones, each the newest first: none that waits is ever out of reach. */
const asksOf = async (db: TenantDb): Promise<AskRow[]> => [...(await db.select<AskRow>("pilot_next", { handled_at: null }, { order: ["at"], desc: true, limit: 200 })), ...(await db.select<AskRow>("pilot_next", { handled_at: { op: "<>", v: "" } }, { order: ["at"], desc: true, limit: 50 }))];

export interface Closing {
  dates: PilotDates;
  /** Its own invoices and the practice ones, apart (./savings.ts). */
  own: Savings["own"]; practice: Savings["seen"] & { stopped: number };
  /** The practice invoices finished: what the hours a month are projected from. */
  counted: number;
  /** Whether those are enough to project a month from (MIN_FINISHED). */
  enough: boolean;
  /** The hours a month, projected from those; null until it answered the two questions and MIN_FINISHED were finished. */
  hours_minutes: number | null;
  tried: { questions: boolean; practice: boolean; signed: boolean; own: boolean };
  /** Nothing of its own went in, and no practice invoice was paid or fewer than MIN_FINISHED were finished: too little to judge Purser on, and the page says so. */
  little: boolean;
}

/** Fewer finished practice invoices than this say nothing about a whole month. */
export const MIN_FINISHED = 5;

/** Where a pilot company stands at its end, from its own records; null for any other company. */
export async function closingOf(sql: Sql, tenantId: string, now: Date, o: { open?: boolean } = {}): Promise<Closing | null> {
  const dates = await pilotDates(sql, tenantId, now, o);
  if (!dates) return null;
  const db = new TenantDb(sql, tenantId), { told, s } = await closingSavings(db, sql), counted = s.seen.alone + s.seen.signed + s.seen.held, enough = counted >= MIN_FINISHED;
  return {
    dates, own: s.own, practice: { ...s.seen, stopped: s.stopped.n }, counted, enough,
    hours_minutes: told && enough && s.month && s.month.saved_minutes > 0 ? s.month.saved_minutes : null,
    tried: { questions: told, practice: s.seen.total > 0, signed: (await db.count("audit_rows", { event: "proposal.approved" })) > 0, own: s.own.total > 0 },
    little: s.own.total === 0 && (s.seen.alone + s.seen.signed === 0 || !enough),
  };
}

// ---- What the owner reads and sends -----------------------------------------------------------------------------------

export type Todo = "answer_go_on" | "answer_talk" | "answer_desk" | "reach_owner" | "send_after" | "send_before" | "done";
/** An answer stands in for the text of the last week or of the end this many days, or when it was given since that began. */
const ANSWER_STANDS_DAYS = 7;
/** What the owner does next for one company: an open request first, then somebody nobody could tell, then the text. An answer from before does not hide what came after it. */
export function todoOf(open: readonly { kind: AskKind }[], answeredAt: string | null, d: PilotDates, now: Date): Todo {
  for (const kind of ["go_on", "talk", "desk"] as const) if (open.some((x) => x.kind === kind)) return `answer_${kind}`;
  const over = d.phase === "over";
  if (over && !d.closes_on) return "reach_owner";
  const since = Date.parse(d.ends_on) - (over ? 0 : LAST_WEEK * 86_400_000), at = answeredAt ? Date.parse(answeredAt) : null;
  if (at !== null && (d.phase === "running" || at >= since || now.getTime() - at <= ANSWER_STANDS_DAYS * 86_400_000)) return "done";
  return over ? "send_after" : "send_before";
}

const MONTHS = { en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"], nl: ["januari", "februari", "maart", "april", "mei", "juni", "juli", "augustus", "september", "oktober", "november", "december"] };
const day = (iso: string, lang: "en" | "nl") => `${Number(iso.slice(8, 10))} ${MONTHS[lang][Number(iso.slice(5, 7)) - 1]} ${iso.slice(0, 4)}`;
const line = (s: string, max: number) => s.replace(/[\p{Cc}\p{Cf}]/gu, " ").replace(/\s+/g, " ").trim().slice(0, max);

/**
 * The text a person sends to a company by hand: made by this code from the company's own state, in its language. Counts
 * and days only: no supplier, no amount, no price and no promise. Nothing here sends it.
 */
export function followUp(o: { lang: "en" | "nl"; to: string; company: string; closing: Closing; asked: AskKind | null; suits?: string; closed?: boolean }): { subject: string; text: string } {
  const { lang, closing: c, closed } = o, d = c.dates, nl = lang === "nl", to = line(o.to, 40).split(" ")[0] ?? "", company = line(o.company, 80), over = d.phase === "over", n = c.own.total, bad = c.own.stopped;
  const suits = line(o.suits ?? "", 120);
  const h = c.hours_minutes === null ? null : savedHeadline(c.hours_minutes, lang), hours = h && `${h.figure} ${h.unit}`.trim();
  const ends = day(d.ends_on, lang), out: string[] = [];
  if (nl) {
    out.push(`Hoi${to ? ` ${to}` : ""},`, over ? `Jullie pilot van Purser bij ${company} is op ${ends} geëindigd.` : `Jullie pilot van Purser bij ${company} loopt tot en met ${ends}.`);
    if (c.little) out.push("Er is nog weinig geprobeerd. Dat geeft niet, maar het is te weinig om Purser op te beoordelen.");
    else out.push([n ? `Er gingen ${n} eigen ${n === 1 ? "factuur" : "facturen"} in${bad ? `. Bij ${bad} zag Purser mogelijke fraude of een dubbele factuur` : ""}.` : "Er gingen nog geen eigen facturen in.",
      hours ? `Doorgerekend uit ${c.counted} oefenfacturen scheelt Purser je ongeveer ${hours} per maand. Op je eigen facturen is dat nog niet gemeten.` : ""].filter(Boolean).join(" "));
    out.push(o.asked && suits ? `Je vroeg om ${o.asked === "go_on" ? "verder te gaan" : "een gesprek"}. Je schreef wanneer het uitkomt: ${suits}. Past dat nog?` : o.asked === "go_on" ? "Je vroeg om verder te gaan. Wanneer komt het uit om dat samen door te nemen?" : o.asked === "talk" ? "Je vroeg om een gesprek. Wanneer komt het uit?" : o.asked === "desk" ? "Je schreef me in de Pilotdesk. Wanneer komt het uit om het daarover te hebben?"
      : c.little ? "Zullen we er samen tien minuten naar kijken, met één factuur van jullie zelf? Of wil je liever stoppen? Allebei prima." : "Zullen we tien minuten praten over hoe je verder wilt? Of wil je liever stoppen? Allebei prima.");
    if (closed && d.closes_on && d.deletes_on) out.push(`Purser heeft jullie account op ${day(d.closes_on, lang)} gesloten en verwijdert de gegevens na ${day(d.deletes_on, lang)}.`);
    else if (over && d.closes_on) out.push(`Hoor ik niets, dan sluit Purser op ${day(d.closes_on, lang)} jullie account en verwijdert het de gegevens 30 dagen later. Je overzicht staat tot die tijd in Purser, op Home.`);
    else if (!over) out.push("Je overzicht staat in Purser, op Home.");
    out.push("Groet,\nMax");
  } else {
    out.push(`Hi${to ? ` ${to}` : ""},`, over ? `Your pilot of Purser at ${company} ended on ${ends}.` : `Your pilot of Purser at ${company} runs until ${ends}.`);
    if (c.little) out.push("Not much was tried yet. That is fine, but it is too little to judge Purser on.");
    else out.push([n ? `${n} of your own invoices went in${bad ? `. In ${bad} Purser saw possible fraud or a double bill` : ""}.` : "None of your own invoices went in yet.",
      hours ? `Projected from ${c.counted} practice invoices, Purser saves you about ${hours} a month. On your own invoices that is not measured yet.` : ""].filter(Boolean).join(" "));
    out.push(o.asked && suits ? `You asked to ${o.asked === "go_on" ? "go on" : "talk"}. You wrote when it suits you: ${suits}. Does that still work?` : o.asked === "go_on" ? "You asked to go on. When suits you to go through it together?" : o.asked === "talk" ? "You asked to talk. When suits you?" : o.asked === "desk" ? "You wrote to me in the Pilot desk. When suits you to talk about it?"
      : c.little ? "Shall we look at it together for ten minutes, with one invoice of your own? Or would you rather stop? Both are fine." : "Shall we talk for ten minutes about what you want next? Or would you rather stop? Both are fine.");
    if (closed && d.closes_on && d.deletes_on) out.push(`Purser closed your account on ${day(d.closes_on, lang)} and deletes its data after ${day(d.deletes_on, lang)}.`);
    else if (over && d.closes_on) out.push(`If I hear nothing, Purser closes your account on ${day(d.closes_on, lang)} and deletes its data 30 days later. Until then your report is in Purser, on Home.`);
    else if (!over) out.push("Your report is in Purser, on Home.");
    out.push("Best,\nMax");
  }
  // One that runs on is not almost over: its subject is the question, or only the pilot.
  const subject = over ? (nl ? "Je Purser-pilot, en hoe nu verder" : "Your Purser pilot, and what next") : d.phase !== "running" ? (nl ? "Je Purser-pilot loopt bijna af" : "Your Purser pilot is almost over")
    : o.asked ? (nl ? "Je vraag over Purser" : "Your question about Purser") : nl ? "Je Purser-pilot" : "Your Purser pilot";
  return { subject, text: out.join("\n\n") };
}

type PilotRow = { id: string; slug: string; name: string; language: string | null; closed_at: string | null; owner: string | null };

/** One pilot on the owner's list, or null while it runs and nobody asked anything. */
async function endOf(sql: Sql, t: PilotRow, now: Date) {
  const db = new TenantDb(sql, t.id), at = await pilotDates(sql, t.id, now, { open: false }), closed = !!t.closed_at;
  if (!at) return null;
  // Closed at the upper limit with a request nobody answered: the days it really closed and is deleted.
  const dates = closed ? { ...at, ...(await closedDays(sql, t.id)) } : at;
  const asks = await asksOf(db), answers = await readAnswers(db);
  if (dates.phase === "running" && !asks.length && !answers) return null;
  const closing = (await closingOf(sql, t.id, now, { open: false }))!, open = asks.filter((a) => !a.handled_at), lang = t.language === "nl" ? "nl" : "en";
  // The text answers the same request as the line above it: going on first, then a talk, then a note; each the newest.
  const first = open.find((a) => a.kind === "go_on") ?? open.find((a) => a.kind === "talk") ?? open[0];
  // Its days are the ones that hold once this text, the answer, is sent.
  const then = first && !closed ? (await pilotDates(sql, t.id, now, { open: false, answered: true }))! : dates;
  return {
    tenant_id: t.id, slug: t.slug, name: t.name, lang, ...dates, closed, own: closing.own.total, practice: closing.practice.total, little: closing.little,
    todo: todoOf(open, asks.map((a) => a.handled_at).filter((x) => x !== null).sort().at(-1) ?? null, dates, now),
    requests: await Promise.all(asks.slice(0, 10).map(async (a) => ({ id: a.id, kind: a.kind, want: a.want, reach: a.reach, contact: a.contact && (await openFieldOrNull("pilot_next", t.id, a.id, a.contact, sql)), suits: a.suits, question: a.question, at: a.at, handled_at: a.handled_at }))),
    answers, draft: followUp({ lang, to: t.owner ?? "", company: t.name, closed, closing: { ...closing, dates: then }, asked: first?.kind ?? null, suits: first?.suits ?? "" }),
  };
}

/** The pilots at their end, every pilot that asked or answered something, and one closed with a request still open, for the platform's owner. */
export async function pilotEnds(sql: Sql, now: Date) {
  const rows = await sql.all<PilotRow>(`SELECT t.id, t.slug, t.name, t.language, t.closed_at,
      (SELECT u.display_name FROM users u WHERE u.tenant_id = t.id AND u.role = 'owner' AND u.erased_at IS NULL ORDER BY u.created_at, u.id LIMIT 1) AS owner
    FROM tenants t JOIN company_modes m ON m.tenant_id = t.id AND m.id = 'main' AND m.pilot = 1 JOIN pilot_window w ON w.tenant_id = t.id
    WHERE t.closed_at IS NULL OR EXISTS (SELECT 1 FROM pilot_next n WHERE n.tenant_id = t.id AND n.handled_at IS NULL) ORDER BY w.ends_at LIMIT 200`);
  const items: NonNullable<Awaited<ReturnType<typeof endOf>>>[] = [];
  for (const t of rows) { const x = await endOf(sql, t, now); if (x) items.push(x); }
  // Who asked comes first, the oldest question on top; then the ends, the nearest first.
  const asked = (x: (typeof items)[number]) => x.requests.filter((r) => !r.handled_at).map((r) => r.at).sort()[0] ?? "~";
  return items.sort((a, b) => (asked(a) < asked(b) ? -1 : asked(a) > asked(b) ? 1 : a.ends_on < b.ends_on ? -1 : 1));
}

// ---- The routes -------------------------------------------------------------------------------------------------------

interface Ctx { env: { sql: Sql }; now: Date; params: string[]; caller: Caller | null; audit: { admin?: string | null; detail?: Record<string, unknown> } }
export function pilotNextRoutes<C extends Ctx>(kit: {
  json(status: number, body: unknown): Response;
  body<T>(c: C, schema: z.ZodType<T>, maxBytes?: number): Promise<T>;
  /** The owner's phone: the company and the kind, never more (./app.ts operatorPing). */
  ping(c: C, kind: string): Promise<void>;
}): { method: "GET" | "POST"; path: string; summary: string; need: "read" | "platform"; run: (c: C) => Promise<Response> }[] {
  return [
    { method: "GET", path: "/v1/pilot/closing", need: "read", summary: `A pilot company's closing page: { pilot, phase (running, week, day, last, over), ends_on, days_left, closes_on (null while no owner could be told), deletes_on, waits (a request of theirs has no answer yet: it is not closed before one, at the latest on latest_on), latest_on, copies_gone_on, own and practice (its invoices, apart: counts), counted (its finished practice invoices), enough (whether that is ${MIN_FINISHED} or more), hours_minutes (a month, projected from those; null under ${MIN_FINISHED} of them), tried, little, kept (whether an agreement and a company check are on record, which stay seven years), own_open, may_ask, requests (this company's own: kind (go_on, talk, or desk: a note in the Pilot desk that waits for an answer), when, whether it was answered), answers }. { pilot: false } for any other company. Reads only.`, run: async (c) => {
      const t = c.caller!.tenantId, x = await closingOf(c.env.sql, t, c.now);
      if (!x) return kit.json(200, { pilot: false });
      const db = new TenantDb(c.env.sql, t), { dates, ...rest } = x;
      return kit.json(200, { pilot: true, ...dates, copies_gone_on: dates.deletes_on && new Date(Date.parse(dates.deletes_on) + BACKUP_DAYS * 86_400_000).toISOString().slice(0, 10), ...rest, kept: { agreement: !!(await agreementOf(c.env.sql, t)), check: !!(await kybOf(c.env.sql, t)) }, own_open: (await ownInvoicesState(c.env.sql, t, c.now)) === "open", may_ask: mayAsk(c.caller!),
        requests: (await asksOf(db)).map((a) => ({ kind: a.kind, reach: a.reach, at: a.at, answered: !!a.handled_at })), answers: await readAnswers(db) });
    } },
    { method: "POST", path: "/v1/pilot/next", need: "read", summary: `A pilot company only; a signed-in owner or CFO, never a key: { kind: go_on, want (${WANTS.join(", ")}) } or { kind: talk }, with { reach (mail or phone), contact, suits?, question? }. Kept for this company, the contact sealed; the platform's owner reads it and answers in person. Nothing is mailed, bought or switched on by it. At most ${ASKS_A_DAY} a day a company (429 pilot_asked); 403 pilot_role or not_pilot.`, run: async (c) => {
      const by = await asker(c.env.sql, c.caller!), b = await kit.body(c, NextAsk, 5_000);
      const id = await saveAsk(c.env.sql, c.caller!.tenantId, by, b, c.now);
      await kit.ping(c, b.kind === "go_on" ? "request to go on" : "request to talk");
      return kit.json(201, { received: true, id });
    } },
    { method: "POST", path: "/v1/pilot/answers", need: "read", summary: "A pilot company only; a signed-in owner or CFO, never a key: the three questions at the end, each optional: { miss (very, bit, not or null), missing (at most 1,000 characters), quote_ok (false unless they say yes; a yes only means Purser may ask, never that a quote is published) }. Answered again, the new answers replace the old ones.", run: async (c) => {
      const by = await asker(c.env.sql, c.caller!), b = await kit.body(c, Answers, 5_000);
      if (await saveAnswers(c.env.sql, c.caller!.tenantId, by, b, c.now)) await kit.ping(c, "set of answers");
      return kit.json(200, { saved: true });
    } },
    { method: "GET", path: "/v1/admin/pilot/ends", need: "platform", summary: "For the platform operator: the pilots in their last week or over, every pilot that asked or answered, and one closed at the upper limit with a request nobody answered: { items: [{ tenant_id, slug, name, lang, phase, ends_on, days_left, closes_on, deletes_on, waits, latest_on, closed, own, practice, little, todo, requests (kind, want, reach, contact (empty: none was given, or the person was erased; null: it does not open), suits, question, at, handled_at), answers, draft: { subject, text } }] }. The draft is made by code from the company's own counts, in its language; a person sends it. Reads only.", run: async (c) =>
      kit.json(200, { items: await pilotEnds(c.env.sql, c.now) }) },
    { method: "POST", path: "/v1/admin/tenants/{id}/pilot/next/{request}/done", need: "platform", summary: "For the platform operator: one request of a pilot company was answered; it leaves the list of what to do. 404 when there is no such open request at that company.", run: async (c) => {
      const [t, id] = c.params as [string, string];
      const r = await c.env.sql.run("UPDATE pilot_next SET handled_at = ?, handled_by = ? WHERE tenant_id = ? AND id = ? AND handled_at IS NULL", [c.now.toISOString(), `platform:${c.audit.admin ?? "legacy"}`, t, id]);
      return r.changes === 1 ? kit.json(200, { done: true }) : kit.json(404, { error: "no such open request", code: "not_found" });
    } },
  ];
}
