// The company's own record of data breaches (24 Dec 2026, GDPR Art. 33). A company writes down what happened, when it
// knew, whose data and what was done (Art. 33(5): every breach is documented). From the moment it knew it has 72 hours to
// tell the authority (Art. 33(1)): that clock runs here until a person says "reported", with the reference, or "not
// reported", with the reason. The text the authority's form asks for (Art. 33(3)) stands ready to copy, in English and
// Dutch. Purser sends nothing to the authority: that is the company's own decision.
//
// Append-only, in the database itself: a trigger refuses to change a line, or to delete one while the company is open.
// A correction is a new line. What people wrote is sealed under the company's data key (./sealedFields.ts), the times,
// kinds and rough numbers are not (the clock and the list need them). The daily job may seal the words again under a
// newer key, so the one column the trigger lets change is that sealed one.
//
// Who: a signed-in owner or CFO with their passkey. No key, no other role, no sign-in at Google and the like.
//
// The other way round (Art. 33(2)): when a breach at Purser touches a company's data, the platform writes it here for
// that company and tells its owners in the words of docs/compliance/incident-response.md, "Template: telling an affected
// company". The clock of such an entry starts at the notice: that is when the company knows. What the breach desk shows a
// company (./breach/desk.ts) goes in the same entry, under the case's number (purser_ref): one record and one clock,
// however Purser told it.
import { z } from "zod";
import { stateOf } from "../../src/breach/cases.js";
import { CONTACT, type Shown } from "../../src/breach/papers.js";
import { AuthError, type Caller } from "./auth.js";
import { append, caseIdsOf, readCase } from "./breach/store.js";
import { randomToken } from "./crypto.js";
import { logEvent } from "./log.js";
import { oncePerDb } from "./oncePerDb.js";
import { tellEveryOwner, type NoticeResult, type OwnerNoticeEnv } from "./ownerNotice.js";
import { openFieldOrNull, sealField } from "./sealedFields.js";
import type { Sql } from "./store.js";

/** Art. 33(1) GDPR: the hours a company has to tell the authority after it became aware. The one place this number is. */
export const NOTIFY_HOURS = 72;
const HOUR = 3_600_000;
/** Lines read at once: a company with more than this many has other problems than a list. */
const MAX_LINES = 2_000;

const COLUMNS = "tenant_id, id, incident_id, seq, at, by_user, kind, source, aware_at, people_about, records_about, data_kinds, people_kinds, reported_at, purser_ref";
/** The table and the triggers that keep it append-only, one statement each (also cloud/migrations/0067_incidents.sql). */
export const INCIDENT_SCHEMA = [
  "CREATE TABLE IF NOT EXISTS incident_entries (tenant_id TEXT NOT NULL, id TEXT NOT NULL, incident_id TEXT NOT NULL, seq INTEGER NOT NULL, at TEXT NOT NULL, by_user TEXT NOT NULL, kind TEXT NOT NULL, source TEXT NOT NULL, aware_at TEXT, people_about INTEGER, records_about INTEGER, data_kinds TEXT NOT NULL, people_kinds TEXT NOT NULL, reported_at TEXT, purser_ref TEXT, words TEXT NOT NULL, PRIMARY KEY (tenant_id, id), UNIQUE (tenant_id, incident_id, seq))",
  `CREATE TRIGGER IF NOT EXISTS incident_entries_no_update BEFORE UPDATE OF ${COLUMNS} ON incident_entries BEGIN SELECT RAISE(ABORT, 'incident_entries is append-only: write a new line'); END`,
  "CREATE TRIGGER IF NOT EXISTS incident_entries_keep BEFORE DELETE ON incident_entries WHEN substr(OLD.tenant_id, 1, 6) <> 't_try_' AND EXISTS (SELECT 1 FROM tenants WHERE id = OLD.tenant_id AND closed_at IS NULL) BEGIN SELECT RAISE(ABORT, 'incident_entries rows are kept while the company is open'); END",
] as const;
export const incidentTable = oncePerDb(INCIDENT_SCHEMA);

export const DATA_KINDS = ["name", "contact", "bank", "invoice", "login", "identity", "special", "other"] as const;
export const PEOPLE_KINDS = ["staff", "suppliers", "customers", "other"] as const;
export type LineKind = "opened" | "added" | "reported" | "not_reported";

/** What a person wrote, as it is sealed. */
interface Words { what?: string; effects?: string; done?: string; reason?: string; reference?: string; late_reason?: string; propose?: string; unknown?: string; purser_aware_at?: string }
interface Row { id: string; incident_id: string; seq: number; at: string; by_user: string; kind: LineKind; source: "company" | "purser"; aware_at: string | null; people_about: number | null; records_about: number | null; data_kinds: string; people_kinds: string; reported_at: string | null; purser_ref: string | null; words: string }

export interface IncidentLine extends Words { id: string; at: string; by: string; kind: LineKind; aware_at: string | null; people_about: number | null; records_about: number | null; data: string[]; people: string[]; reported_at: string | null; /** Its words do not open here (the key is away): said, never shown empty. */ unreadable?: true }
export interface Incident {
  id: string; source: "company" | "purser"; purser_ref: string | null; status: "running" | "reported" | "not_reported";
  /** Purser sent more after the company wrote "not reported": that choice is open again. */ again?: true;
  aware_at: string; due_at: string; /** Past the 72 hours without a decision, or reported after them. */ late: boolean;
  lines: IncidentLine[]; notice_text: { en: string; nl: string };
}

/** What a person asked for that is not taken, with why. */
export class IncidentRefused extends Error {
  constructor(readonly status: 400 | 404 | 409, readonly code: string, message: string) { super(message); this.name = "IncidentRefused"; }
}

const text = (max = 4000) => z.string().trim().min(3).max(max);
const Kinds = { data: z.array(z.enum(DATA_KINDS)).max(DATA_KINDS.length).optional(), people: z.array(z.enum(PEOPLE_KINDS)).max(PEOPLE_KINDS.length).optional(), people_about: z.number().int().min(0).max(1e9).optional(), records_about: z.number().int().min(0).max(1e9).optional() };
const when = z.string().datetime({ offset: true });
export const OpenBody = z.object({ aware_at: when, what: text(), effects: text().optional(), done: text().optional(), ...Kinds }).strict();
export const LineBody = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("added"), what: text(), aware_at: when.optional(), late_reason: text(2000).optional(), effects: text().optional(), done: text().optional(), ...Kinds }).strict(),
  z.object({ kind: z.literal("reported"), reported_at: when, reference: z.string().trim().min(2).max(200), late_reason: text(2000).optional() }).strict(),
  z.object({ kind: z.literal("not_reported"), reason: text(2000) }).strict(),
]);
export const BreachBody = z.object({
  confirm_name: z.string().min(1).max(200), reference: z.string().trim().regex(/^(?:BR|INC)-\d{4}-\d{3,6}$/, "the number of the case in the breach desk, as BR-2026-001; without a case, the id of the incident record, as INC-2026-001"), aware_at: when, what: text(),
  effects: text().optional(), done: text().optional(), propose: text().optional(), unknown: text().optional(), contact: text(300).optional(), incident: z.string().regex(/^inc_[A-Za-z0-9]{8,40}$/).optional(), ...Kinds,
}).strict();
export const INCIDENT_BODIES: Record<string, z.ZodType> = { "POST /v1/incidents": OpenBody, "POST /v1/incidents/{id}/lines": LineBody };

/** Only a signed-in owner or CFO, with their passkey, reads or writes the record; in an export too (./privacy.ts). */
export const readsRecord = (c: Caller): boolean => c.kind === "session" && !c.via && (c.role === "owner" || c.role === "cfo");
export function mayRecord(c: Caller): void {
  if (!readsRecord(c)) throw new AuthError(403, "only a signed-in owner or CFO reads or writes the record of data breaches");
}

const newId = (p: string) => `${p}_${randomToken(12).replace(/[^A-Za-z0-9]/g, "x")}`;
const iso = (s: string) => new Date(s).toISOString();
const wordsOf = (w: Words): Words => Object.fromEntries(Object.entries(w).filter(([, v]) => v !== undefined && v !== "")) as Words;

async function rowsOf(sql: Sql, tenantId: string, incident?: string): Promise<Row[]> {
  await incidentTable(sql);
  return sql.all<Row>(`SELECT id, incident_id, seq, at, by_user, kind, source, aware_at, people_about, records_about, data_kinds, people_kinds, reported_at, purser_ref, words FROM incident_entries WHERE tenant_id = ?${incident ? " AND incident_id = ?" : ""} ORDER BY at DESC, seq DESC LIMIT ?`, [tenantId, ...(incident ? [incident] : []), MAX_LINES]);
}

/** A line Purser's platform wrote in a company's record (Art. 33(2)); a person's id never looks like this. */
const fromPurser = (r: Row) => r.by_user.startsWith("platform:");

/**
 * Where an incident stands by its lines: the last aware time any line gave, and the last decision. When Purser sends more
 * after the company wrote "not reported", that choice was made without it: the clock shows again until a person decides.
 */
function standing(rows: Row[], now: Date): { status: Incident["status"]; aware_at: string; due_at: string; late: boolean; decided?: Row; again?: true } {
  const lines = [...rows].sort((a, b) => a.seq - b.seq);
  const aware_at = lines.filter((r) => r.aware_at).at(-1)!.aware_at!;
  const due = Date.parse(aware_at) + NOTIFY_HOURS * HOUR;
  const decided = lines.filter((r) => r.kind === "reported" || r.kind === "not_reported").at(-1);
  const again = decided?.kind === "not_reported" && lines.some((r) => r.seq > decided.seq && fromPurser(r));
  const status = decided && !again ? (decided.kind as "reported" | "not_reported") : "running";
  return { status, aware_at, due_at: new Date(due).toISOString(), late: status === "running" ? now.getTime() > due : status === "reported" && Date.parse(decided!.reported_at!) > due, ...(decided ? { decided } : {}), ...(again ? { again: true as const } : {}) };
}

const grouped = (rows: Row[]) => { const m = new Map<string, Row[]>(); for (const r of rows) m.set(r.incident_id, [...(m.get(r.incident_id) ?? []), r]); return m; };

async function openWords(sql: Sql, tenantId: string, r: { id: string; words: string }): Promise<Words | null> {
  const plain = await openFieldOrNull("incident_entries", tenantId, r.id, r.words, sql);
  if (plain === null) return null;
  try { return JSON.parse(plain) as Words; } catch { return null; }
}

/** The company's incidents, the newest first, each with its lines, its clock and the text for the authority. */
export async function incidentsOf(sql: Sql, tenantId: string, now: Date): Promise<Incident[]> {
  const out: Incident[] = [];
  for (const [id, rows] of grouped(await rowsOf(sql, tenantId))) {
    const lines: IncidentLine[] = [];
    for (const r of [...rows].sort((a, b) => a.seq - b.seq)) {
      const w = await openWords(sql, tenantId, r);
      lines.push({ id: r.id, at: r.at, by: r.by_user, kind: r.kind, aware_at: r.aware_at, people_about: r.people_about, records_about: r.records_about, data: r.data_kinds ? r.data_kinds.split(" ") : [], people: r.people_kinds ? r.people_kinds.split(" ") : [], reported_at: r.reported_at, ...(w ?? { unreadable: true as const }) });
    }
    const s = standing(rows, now);
    out.push({ id, source: rows[0]!.source, purser_ref: rows.find((r) => r.purser_ref)?.purser_ref ?? null, status: s.status, ...(s.again ? { again: true as const } : {}), aware_at: s.aware_at, due_at: s.due_at, late: s.late, lines, notice_text: { en: authorityText(lines, s.aware_at, "en"), nl: authorityText(lines, s.aware_at, "nl") } });
  }
  return out;
}

/** The incidents whose clock still runs, without a word of what happened: what Home asks. */
export async function runningClocks(sql: Sql, tenantId: string, now: Date): Promise<{ id: string; due_at: string; source: string; again?: true }[]> {
  return [...grouped(await rowsOf(sql, tenantId))].map(([id, rows]) => ({ id, source: rows[0]!.source, ...standing(rows, now) })).filter((x) => x.status === "running").map((x) => ({ id: x.id, due_at: x.due_at, source: x.source, ...(x.again ? { again: true as const } : {}) })).sort((a, b) => a.due_at.localeCompare(b.due_at));
}

/** What an export says in place of the words when a key makes it: a leaked key must not read about its own leak. */
const WITHHELD = "the words are only in an export that a signed-in owner or CFO makes";
/** The company's lines for its own export (./privacy.ts exportExtraRows): with their words open, or for a key without them. */
export async function openIncidentRows(sql: Sql, tenantId: string, rows: Record<string, unknown>[], words_open: boolean): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  for (const r of rows) {
    const { words, ...rest } = r;
    if (!words_open) { out.push({ ...rest, text: null, withheld: WITHHELD }); continue; }
    const w = await openWords(sql, tenantId, { id: String(r.id), words: String(words) });
    out.push({ ...rest, text: w ? JSON.stringify(w) : null });
  }
  return out;
}

interface NewLine { tenantId: string; incident: string; seq: number; by: string; kind: LineKind; source: "company" | "purser"; now: Date; aware_at?: string | null; reported_at?: string | null; purser_ref?: string | null; people_about?: number | undefined; records_about?: number | undefined; data?: readonly string[] | undefined; people?: readonly string[] | undefined; words: Words }
async function write(sql: Sql, l: NewLine): Promise<void> {
  await incidentTable(sql);
  const id = newId("ie");
  const sealed = await sealField("incident_entries", l.tenantId, id, JSON.stringify(wordsOf(l.words)));
  try {
    await sql.run(`INSERT INTO incident_entries (${COLUMNS}, words) VALUES (${Array(16).fill("?").join(", ")})`,
      [l.tenantId, id, l.incident, l.seq, l.now.toISOString(), l.by, l.kind, l.source, l.aware_at ?? null, l.people_about ?? null, l.records_about ?? null, [...new Set(l.data ?? [])].join(" "), [...new Set(l.people ?? [])].join(" "), l.reported_at ?? null, l.purser_ref ?? null, sealed]);
  } catch (e) {
    if (/unique|constraint/i.test(e instanceof Error ? e.message : String(e))) throw new IncidentRefused(409, "written_meanwhile", "someone else just wrote in this incident: look at it again, then write your line");
    throw e;
  }
}

const notFuture = (t: string, now: Date, what: string) => { if (Date.parse(t) > now.getTime()) throw new IncidentRefused(400, "in_the_future", `${what} cannot be in the future`); };

export async function openIncident(sql: Sql, caller: Caller, b: z.infer<typeof OpenBody>, now: Date): Promise<{ id: string; due_at: string }> {
  notFuture(b.aware_at, now, "when you knew");
  const id = newId("inc"), aware = iso(b.aware_at);
  await write(sql, { tenantId: caller.tenantId, incident: id, seq: 1, by: caller.principal, kind: "opened", source: "company", now, aware_at: aware, people_about: b.people_about, records_about: b.records_about, data: b.data, people: b.people, words: { what: b.what, ...(b.effects ? { effects: b.effects } : {}), ...(b.done ? { done: b.done } : {}) } });
  return { id, due_at: new Date(Date.parse(aware) + NOTIFY_HOURS * HOUR).toISOString() };
}

/** One more line in an incident of this company: more is known, or the decision. Never a change of a line before it. */
export async function addLine(sql: Sql, caller: Caller, incident: string, b: z.infer<typeof LineBody>, now: Date): Promise<{ id: string; status: Incident["status"]; /** The clock moved: what it was and what it is. */ moved?: { was: string; now: string } }> {
  const rows = await rowsOf(sql, caller.tenantId, incident);
  if (!rows.length) throw new IncidentRefused(404, "not_found", "no such incident");
  const s = standing(rows, now);
  const base = { tenantId: caller.tenantId, incident, seq: Math.max(...rows.map((r) => r.seq)) + 1, by: caller.principal, source: rows[0]!.source, now };
  if (b.kind === "added") {
    if (b.aware_at) notFuture(b.aware_at, now, "when you knew");
    const due = b.aware_at ? new Date(Date.parse(b.aware_at) + NOTIFY_HOURS * HOUR).toISOString() : s.due_at;
    const reported = s.status === "reported" ? Date.parse(s.decided!.reported_at!) : null;
    if (b.aware_at && reported !== null && Date.parse(b.aware_at) > reported) throw new IncidentRefused(400, "before_aware", "it was reported before that time: you knew of it by then");
    const late = reported !== null && reported > Date.parse(due);
    if (late && !s.late && !b.late_reason) throw new IncidentRefused(400, "late_reason", `with this time it was reported after the ${NOTIFY_HOURS} hours: say why it was late (Art. 33(1) GDPR asks for it)`);
    if (b.late_reason && !late) throw new IncidentRefused(400, "not_late", "a reason for being late goes with a report that came after the hours");
    await write(sql, { ...base, kind: "added", aware_at: b.aware_at ? iso(b.aware_at) : null, people_about: b.people_about, records_about: b.records_about, data: b.data, people: b.people, words: { what: b.what, ...(b.effects ? { effects: b.effects } : {}), ...(b.done ? { done: b.done } : {}), ...(b.late_reason ? { late_reason: b.late_reason } : {}) } });
    return { id: incident, status: s.status, ...(due !== s.due_at ? { moved: { was: s.due_at, now: due } } : {}) };
  }
  if (s.status === "reported") throw new IncidentRefused(409, "already_reported", "this one is reported already: what was sent stays sent. Add a line if there is more to say");
  if (b.kind === "not_reported") {
    if (s.status === "not_reported") throw new IncidentRefused(409, "already_decided", "that was already written down. Add a line if there is more to say");
    await write(sql, { ...base, kind: "not_reported", words: { reason: b.reason } });
    return { id: incident, status: "not_reported" };
  }
  notFuture(b.reported_at, now, "when it was reported");
  if (Date.parse(b.reported_at) < Date.parse(s.aware_at)) throw new IncidentRefused(400, "before_aware", "it cannot be reported before you knew of it: correct when you knew first");
  if (Date.parse(b.reported_at) > Date.parse(s.due_at) && !b.late_reason) throw new IncidentRefused(400, "late_reason", `it was reported after the ${NOTIFY_HOURS} hours: say why it is late (Art. 33(1) GDPR asks for it)`);
  await write(sql, { ...base, kind: "reported", reported_at: iso(b.reported_at), words: { reference: b.reference, ...(b.late_reason ? { late_reason: b.late_reason } : {}) } });
  return { id: incident, status: "reported" };
}

// ---- The text for the authority (Art. 33(3)) --------------------------------------------------------------------------

export const KIND_WORDS = {
  en: { data: { name: "names", contact: "contact details", bank: "bank account numbers", invoice: "invoices", login: "sign-in details", identity: "identity papers or numbers", special: "health or other special data", other: "other data" }, people: { staff: "staff", suppliers: "suppliers", customers: "customers", other: "others" } },
  nl: { data: { name: "namen", contact: "contactgegevens", bank: "rekeningnummers", invoice: "facturen", login: "inloggegevens", identity: "identiteitsbewijzen of -nummers", special: "gezondheid of andere bijzondere gegevens", other: "andere gegevens" }, people: { staff: "medewerkers", suppliers: "leveranciers", customers: "klanten", other: "anderen" } },
} as const;

const stamp = (s: string) => `${s.slice(0, 16).replace("T", " ")} UTC`;

/** The four points of Art. 33(3) GDPR from the company's own lines; what no line says is left open, marked. */
export function authorityText(lines: IncidentLine[], awareAt: string, lang: "en" | "nl"): string {
  const w = KIND_WORDS[lang], en = lang === "en";
  const last = <T>(f: (l: IncidentLine) => T | null | undefined): T | undefined => lines.map(f).filter((x): x is T => x !== null && x !== undefined).at(-1);
  const all = (f: (l: IncidentLine) => string | undefined) => lines.map(f).filter(Boolean).join("\n");
  const open = (s: string) => `[${en ? "fill in" : "vul in"}: ${s}]`;
  const set = (k: "data" | "people") => [...new Set(lines.flatMap((l) => l[k]))].map((x) => (w[k] as Record<string, string>)[x] ?? x).join(", ");
  const n = last((l) => l.people_about), r = last((l) => l.records_about);
  const what = all((l) => (l.kind === "opened" || l.kind === "added" ? l.what : undefined));
  const late = last((l) => l.late_reason);
  const who = set("people"), data = set("data");
  return (en ? [
    `We became aware of this on ${stamp(awareAt)}.`, "",
    "1. What happened", what || open("what happened, when it began and ended"),
    n === undefined ? open("about how many people") : `About ${n} people${who ? ` (${who})` : ""}.`,
    r === undefined ? open("about how many records") : `About ${r} records.`,
    data ? `Kinds of data: ${data}.` : open("which kinds of data"), "",
    "2. Whom to contact", open("name, e-mail and phone number of the person the authority can reach"), "",
    "3. What it may lead to", all((l) => l.effects) || open("what it may mean for the people"), "",
    "4. What we did and will do", all((l) => l.done) || open("what you did, and what you will do to limit it"),
    ...(late ? ["", `Why this report is later than ${NOTIFY_HOURS} hours`, late] : []),
  ] : [
    `Wij weten hiervan sinds ${stamp(awareAt)}.`, "",
    "1. Wat er is gebeurd", what || open("wat er gebeurde, wanneer het begon en stopte"),
    n === undefined ? open("ongeveer hoeveel mensen") : `Ongeveer ${n} mensen${who ? ` (${who})` : ""}.`,
    r === undefined ? open("ongeveer hoeveel gegevens") : `Ongeveer ${r} records.`,
    data ? `Soorten gegevens: ${data}.` : open("welke soorten gegevens"), "",
    "2. Met wie u contact kunt opnemen", open("naam, e-mail en telefoonnummer van wie de toezichthouder kan bereiken"), "",
    "3. Wat de gevolgen kunnen zijn", all((l) => l.effects) || open("wat het voor de mensen kan betekenen"), "",
    "4. Wat wij deden en gaan doen", all((l) => l.done) || open("wat u deed, en wat u doet om de gevolgen te beperken"),
    ...(late ? ["", `Waarom deze melding later is dan ${NOTIFY_HOURS} uur`, late] : []),
  ]).join("\n");
}

// ---- Purser tells an affected company (Art. 33(2)) ----------------------------------------------------------------------

/** What a further notice says of the clock: it runs, or ran, from the first one, and what the company already decided. */
function clockWords(f: { first: string; due_at: string; status: Incident["status"] }, now: Date): string {
  const over = Date.parse(f.due_at) < now.getTime();
  return [
    `The ${NOTIFY_HOURS} hours of Art. 33 in your record ${over ? "ended" : "end"} on ${stamp(f.due_at)}. They were counted from our first notice or the time you wrote down since; this e-mail does not start them again.`,
    f.status === "reported" ? "You already reported it: tell the authority what is new, if it changes your report (Art. 33(4))."
      : f.status === "not_reported" ? "You wrote down that you would not report it. That was before this news, so we opened that choice again: please look at it and decide again."
      : over ? "If you have not told the authority yet, do it now and say why it is late (Art. 33(1))." : "If you tell the authority, do it before that time.",
  ].join(" ");
}

/** docs/compliance/incident-response.md, "Template: telling an affected company", filled in; `more`: a further notice. */
export function noticeToCompany(name: string, b: z.infer<typeof BreachBody>, now: Date, more?: { first: string; due_at: string; status: Incident["status"] }): string {
  const w = KIND_WORDS.en, none = "not known yet";
  const data = (b.data ?? []).map((x) => w.data[x]).join(", "), people = (b.people ?? []).map((x) => w.people[x]).join(", ");
  return [
    `${more ? "More about the personal data breach" : "Personal data breach"} in Purser Cloud affecting ${name} (${b.reference})`, "",
    ...(more ? [`We first told you of it on ${stamp(more.first)}. This is what we know now.`, ""] : []),
    "We are writing under clause 8 of our data processing agreement to tell you of a personal data breach that affects your data in Purser Cloud. You are the controller: whether to notify the Autoriteit Persoonsgegevens (Art. 33) and the people concerned (Art. 34) is your decision; we will give you what you need for it.", "",
    `When we became aware: ${stamp(iso(b.aware_at))}`, `What happened: ${b.what}`,
    `Your data affected: ${data || none}; about ${b.records_about ?? "(not known yet)"} records`, `People affected: ${people || none}; about ${b.people_about ?? "(not known yet)"} people`,
    `Likely consequences: ${b.effects ?? none}`, `What we have done: ${b.done ?? none}`, `What we propose: ${b.propose ?? none}`, `Not known yet: ${b.unknown ?? "nothing more to look into"}`,
    `Our contact: ${b.contact ?? "answer this e-mail"}`, "",
    `It stands in your own record too: sign in to Purser Cloud, Records, Incidents. ${more ? clockWords(more, now) : `The ${NOTIFY_HOURS} hours of Art. 33 are counted there from this notice.`}`, "", "Purser",
  ].join("\n");
}

/** The entry in a company's record that stands under this number, or null. */
const entryOf = async (sql: Sql, tenantId: string, reference: string): Promise<string | null> =>
  (await sql.first<{ incident_id: string }>("SELECT incident_id FROM incident_entries WHERE tenant_id = ? AND purser_ref = ? LIMIT 1", [tenantId, reference]))?.incident_id ?? null;

/** What the breach desk shows a company stands in its own record too: the first time as a new entry whose hours run from now, after that as a line in it. */
export async function recordShown(sql: Sql, tenantId: string, n: Shown, awareAt: string | null, by: string, now: Date): Promise<void> {
  await incidentTable(sql);
  const lang = (await sql.first<{ language: string | null }>("SELECT language FROM tenants WHERE id = ?", [tenantId]))?.language === "nl" ? "nl" : "en", w = n.words[lang];
  const had = await entryOf(sql, tenantId, n.case), rows = had ? await rowsOf(sql, tenantId, had) : [];
  await write(sql, { tenantId, incident: had ?? newId("inc"), seq: Math.max(0, ...rows.map((r) => r.seq)) + 1, by: `platform:${by}`, kind: had ? "added" : "opened", source: "purser", now, purser_ref: n.case, ...(had ? {} : { aware_at: now.toISOString() }),
    words: { what: [[w.happened, ...w.facts, w.period].join(" "), ...w.data].join("\n"), done: w.did.join("\n"), unknown: w.unknown.join("\n"), ...(awareAt ? { purser_aware_at: awareAt } : {}) } });
}

/** What Purser told the company by notice that no page of the breach desk shows it (./breach/desk.ts GET /v1/incident), newest first: the number and when, no words. */
export async function toldInRecords(sql: Sql, tenantId: string): Promise<{ reference: string; at: string }[]> {
  await incidentTable(sql);
  return sql.all<{ reference: string; at: string }>(`SELECT MIN(purser_ref) AS reference, MIN(at) AS at FROM incident_entries WHERE tenant_id = ? AND source = 'purser' AND incident_id NOT IN
    (SELECT incident_id FROM incident_entries WHERE tenant_id = ? AND purser_ref IN (SELECT case_id FROM breach_notices WHERE tenant_id = ?)) GROUP BY incident_id ORDER BY MIN(at) DESC`, [tenantId, tenantId, tenantId]);
}

/** The desk's case a notice belongs to, or null for a number outside it. While the company is in an open case, that case's number is the one to use: another one would start a second clock. */
async function caseFor(sql: Sql, tenantId: string, b: z.infer<typeof BreachBody>): Promise<{ id: string; told: boolean } | null> {
  if (!b.reference.startsWith("BR-")) {
    if (!b.incident) for (const id of await caseIdsOf(sql, tenantId)) {
      const s = stateOf(id, (await readCase(sql, id))!.events);
      if (!s.drill && !s.closed && !s.no_breach) throw new IncidentRefused(409, "use_case", `this company is in ${id} of the breach desk: send it with that number, so that it has one record and one clock`);
    }
    return null;
  }
  const c = await readCase(sql, b.reference), s = c && stateOf(b.reference, c.events);
  if (!s || !s.companies.includes(tenantId)) throw new IncidentRefused(404, "no_case", "the breach desk has no case with this number and this company in it: add the company there first");
  if (s.closed) throw new IncidentRefused(409, "case_closed", "this case is closed: reopen it in the breach desk first, with the reason");
  return { id: b.reference, told: !!s.told[tenantId] };
}

export async function breachNotice(env: OwnerNoticeEnv, tenant: { id: string; name: string }, b: z.infer<typeof BreachBody>, by: string, now: Date): Promise<{ incident: string; due_at: string; told: NoticeResult; note?: string }> {
  if (b.confirm_name !== tenant.name) throw new IncidentRefused(400, "confirm_name", "type the company's name exactly as it stands: this tells its owners at once");
  notFuture(b.aware_at, now, "when Purser became aware");
  await incidentTable(env.sql);
  const inCase = await caseFor(env.sql, tenant.id, b);
  const words: Words = { what: b.what, ...(b.effects ? { effects: b.effects } : {}), ...(b.done ? { done: b.done } : {}), ...(b.propose ? { propose: b.propose } : {}), ...(b.unknown ? { unknown: b.unknown } : {}), purser_aware_at: iso(b.aware_at) };
  const line = { tenantId: tenant.id, by, source: "purser" as const, now, purser_ref: b.reference, people_about: b.people_about, records_about: b.records_about, data: b.data, people: b.people, words };
  let incident = b.incident, aware = now.toISOString(), more: Parameters<typeof noticeToCompany>[3];
  if (incident) {
    const rows = (await rowsOf(env.sql, tenant.id, incident)).filter((r) => r.source === "purser");
    if (!rows.length) throw new IncidentRefused(404, "not_found", "no such incident from Purser at this company");
    const other = inCase && rows.find((r) => r.purser_ref?.startsWith("BR-") && r.purser_ref !== inCase.id);
    if (other) throw new IncidentRefused(409, "other_case", `that entry is about ${other.purser_ref}, not ${b.reference}: leave incident out`);
    const s = standing(rows, now);
    aware = s.aware_at;
    more = { first: rows.reduce((a, x) => (x.at < a ? x.at : a), rows[0]!.at), due_at: s.due_at, status: s.again ? "not_reported" : s.status };
    await write(env.sql, { ...line, incident, seq: Math.max(...rows.map((r) => r.seq)) + 1, kind: "added" });
  } else {
    const had = await entryOf(env.sql, tenant.id, b.reference);
    if (had) throw new IncidentRefused(409, "already_told", `this company was already told of ${b.reference}: send what is new with incident: ${had}`);
    incident = newId("inc");
    await write(env.sql, { ...line, incident, seq: 1, kind: "opened", aware_at: aware });
  }
  const told = await tellEveryOwner(env, tenant.id, { kind: more ? "incident.breach_more" : "incident.breach_notice", actor: by, hook: more ? "incident.breach_more" : "incident.breach_notice", detail: { incident, reference: b.reference }, say: noticeToCompany(tenant.name, b, now, more), mail: { replyTo: CONTACT } }, now);
  logEvent("warn", "breach_notice_sent", { tenant: tenant.id, reference: b.reference, by, mailed: told.emails.filter((e) => e.status === "sent").length }, now);
  let note = notTold(told);
  // The case says who was told, once an owner really got the e-mail (./breach/desk.ts "told").
  if (inCase && !inCase.told && told.emails.some((e) => e.status === "sent")) {
    try { await append(env.sql, inCase.id, by.replace(/^platform:/, ""), now, { kind: "told", who: "company", tenant: tenant.id, when: now.toISOString(), how: "mail", ref: null }); } catch {
      note = [note, `${inCase.id} does not say yet that this company was told: write it there`].filter(Boolean).join("; ");
    }
  }
  if (note) logEvent("error", "breach_notice_not_told", { tenant: tenant.id, reference: b.reference, by, note }, now);
  return { incident, due_at: new Date(Date.parse(aware) + NOTIFY_HOURS * HOUR).toISOString(), told, ...(note ? { note } : {}) };
}

/**
 * What the operator must still do, or null when every owner got the e-mail and the event stands. tellEveryOwner never
 * throws: when the owners cannot be read it answers with nobody, which must not look like "everybody was told".
 */
function notTold(told: NoticeResult): string | null {
  const sent = told.emails.filter((e) => e.status === "sent").length, n = told.owners.length;
  const mail = !n ? "Nobody got an e-mail: no owner was found, or the owners could not be read" : !sent ? `Nobody got an e-mail (${n} ${n === 1 ? "owner" : "owners"})` : sent < n ? `${n - sent} of ${n} owners got no e-mail` : null;
  const event = told.recorded === true ? null : "the notice is not in the company's security log";
  return mail ? `${mail}: reach them another way now${event ? `; ${event}` : ""}` : event ? `Every owner got the e-mail, but ${event}` : null;
}

// ---- The routes -------------------------------------------------------------------------------------------------------

interface Ctx { url: URL; now: Date; params: string[]; caller: Caller | null; env: OwnerNoticeEnv; audit: { admin?: string | null | undefined; detail?: Record<string, unknown> | undefined } }
interface Kit<C extends Ctx> { json(status: number, body: unknown): Response; body<T>(c: C, schema: z.ZodType<T>, maxBytes?: number): Promise<T>; /** A test or demo company, which no real breach notice goes to. */ madeUp(tenantId: string): boolean }
interface Route<C extends Ctx> { method: "GET" | "POST"; path: string; summary: string; need: "read" | "platform"; run: (c: C) => Promise<Response> }

export function incidentRoutes<C extends Ctx>(kit: Kit<C>): Route<C>[] {
  const guard = (run: (c: C) => Promise<Response>) => async (c: C) => {
    try { return await run(c); } catch (e) {
      if (e instanceof IncidentRefused) return kit.json(e.status, { error: e.message, code: e.code });
      throw e;
    }
  };
  const tell = (c: C, kind: string, incident: string, more: Record<string, string> = {}) => tellEveryOwner(c.env, c.caller!.tenantId, { kind, actor: c.caller!.principal, hook: kind, detail: { incident, ...more } }, c.now);
  return [
    { method: "GET", path: "/v1/incidents", summary: `The company's own record of data breaches, newest first (a signed-in owner or CFO only; a key is refused): each with its lines, whether the ${NOTIFY_HOURS} hours to tell the authority still run, and the text for the authority ready to copy, in English and Dutch. ?running=1: only the clocks that run, without a word of what happened. Purser sends nothing to the authority.`, need: "read", run: guard(async (c) => {
      mayRecord(c.caller!);
      if (c.url.searchParams.get("running") === "1") return kit.json(200, { hours: NOTIFY_HOURS, running: await runningClocks(c.env.sql, c.caller!.tenantId, c.now) });
      return kit.json(200, { hours: NOTIFY_HOURS, items: await incidentsOf(c.env.sql, c.caller!.tenantId, c.now) });
    }) },
    { method: "POST", path: "/v1/incidents", summary: `Write down a data breach (a signed-in owner or CFO; a key is refused): { aware_at (when the company knew; never in the future), what, effects?, done?, data?, people?, people_about?, records_about? }. The ${NOTIFY_HOURS} hours run from aware_at. The words are kept sealed. Every owner is told that one was opened, not what it says.`, need: "read", run: guard(async (c) => {
      mayRecord(c.caller!);
      const r = await openIncident(c.env.sql, c.caller!, await kit.body(c, OpenBody, 20_000), c.now);
      c.audit.detail = { ...(c.audit.detail ?? {}), incident: r.id };
      await tell(c, "incident.opened", r.id);
      return kit.json(201, r);
    }) },
    { method: "POST", path: "/v1/incidents/{id}/lines", summary: `Add a line to an incident (a signed-in owner or CFO; a key is refused): { kind: added, what, aware_at?, … } when more is known or something was wrong (another aware_at moves the hours, and every owner is told the old and the new end; when that makes a report late, late_reason is asked); { kind: reported, reported_at, reference, late_reason? } when the authority was told (after ${NOTIFY_HOURS} hours the reason is asked); { kind: not_reported, reason }. A line is never changed or removed. 404 for another company's.`, need: "read", run: guard(async (c) => {
      mayRecord(c.caller!);
      const b = await kit.body(c, LineBody, 20_000);
      const { moved, ...r } = await addLine(c.env.sql, c.caller!, c.params[0]!, b, c.now);
      c.audit.detail = { ...(c.audit.detail ?? {}), incident: r.id, line: b.kind };
      if (b.kind !== "added") await tell(c, "incident.decided", r.id);
      // Another time of knowing moves the hours to tell the authority: no one does that unseen by the owners.
      else if (moved) await tell(c, "incident.clock_moved", r.id, { due_was: moved.was, due_now: moved.now });
      return kit.json(201, r);
    }) },
    { method: "POST", path: "/v1/admin/tenants/{id}/breach-notice", summary: "For the platform operator: tell a company of a data breach at Purser that touches its data (Art. 33(2) GDPR): { confirm_name (its name, typed), reference (the case in the breach desk, BR-2026-001; INC-2026-001 for one without a case), aware_at, what, effects?, done?, propose?, unknown?, contact?, data?, people?, people_about?, records_about?, incident? (a further notice on the same one) }. Opens an entry in the company's own record and tells every owner in the words of the incident plan; the answer says who got the e-mail, with a note when not every owner did, or nobody.", need: "platform", run: guard(async (c) => {
      const b = await kit.body(c, BreachBody, 30_000);
      const id = c.params[0]!;
      const t = /^t_[A-Za-z0-9_-]{6,64}$/.test(id) && !kit.madeUp(id) ? await c.env.sql.first<{ name: string }>("SELECT name FROM tenants WHERE id = ? AND name <> '[purged]'", [id]) : null;
      if (!t) return kit.json(404, { error: "no such company" });
      const r = await breachNotice(c.env, { id, name: t.name }, b, `platform:${c.audit.admin ?? "legacy"}`, c.now);
      c.audit.detail = { ...(c.audit.detail ?? {}), company: id, incident: r.incident, reference: b.reference };
      return kit.json(201, { incident: r.incident, due_at: r.due_at, owners: r.told.owners, emails: r.told.emails, ...(r.note ? { note: r.note } : {}) });
    }) },
  ];
}
