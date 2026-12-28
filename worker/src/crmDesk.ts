// The company's records behind /inbox (22 Dec 2026, src/company/crm.ts): one record per company Purser talks to, in the
// pilot desk's own Durable Object. A lead (./growthDesk.ts) and a pilot request (./pilotDesk.ts) stay where they are; this
// file links them and stores only what has no other place: companies and people the owner adds, answers, calls, notes,
// files, a next step, a stage. It sends nothing, and no model reads or writes it.
//
// Sealed at rest (./pilotSeal.ts): every word that names a company or a person sits in `sealed` (a file's bytes in `data`)
// under a key of its own row. In the clear stay random ids, dates and sizes. Search goes by keyed fingerprints of words and
// of their beginnings (crm_index), so a copy of the store cannot be searched for a name. Without a usable PILOT_SEAL_KEY
// nothing is stored here at all. A row that does not open is counted, never shown and never written to.
//
// Kept by src/company/keep.ts and no longer: what is past its time goes on each read and with the hourly run. A stop erases
// the record and leaves only the do-not-contact list's fingerprint. Every record leaves at once only within minutes of a
// new sign-in at Cloudflare Access, and that, each person's copy and each erasure is written down without a name (crm_audit).
import { cappedText } from "../../src/lib/cappedBody.js";
import type { Item } from "../../src/company/api.js";
import {
  askedWords, CRM_FILE_PATH, CRM_PATH, CrmAction, erasedWords, FILE_MAX_BYTES, FILES_MAX, FRESH_MS, mayWrite, proposed, searchWords, SIGNED_IN_HEADER, stageOf, WAYS_OUT,
  type CompanyRecord, type CrmList, type Happened, type NextStep, type PersonView, type RowKind, type Stage, type Stays, type TimelineRow,
} from "../../src/company/crm.js";
import { KEEP, WHY } from "../../src/company/keep.js";
import { callSheet, dayOfPilot, FIRM_QUESTIONS, openQuestions, openWords, pilotHelp, pilotStep, STEP_WORDS, type Agreement, type FirmAnswers, type PilotCounts, type PilotFacts, type Step } from "../../src/company/pilots.js";
import { caseDue, caseItem, caseOf } from "../../src/company/support.js";
import type { Words } from "../../src/company/api.js";
import { DAY_MS } from "../../src/company/when.js";
import type { LeadView } from "../../src/growth/api.js";
import { stopAsked, FREE_MAIL, mailDomain, type Contact, type Sender } from "../../src/growth/rules.js";
import { publicPageUrl } from "../../src/lib/publicUrl.js";
import { COMMON_HEADERS, isJsonType, type Sql } from "./core.js";
import { newId, Refused, type GrowthDesk, type Sent } from "./growthDesk.js";
import type { PilotRow } from "./pilotDesk.js";
import { sealedFileHead, SealRefused, sha256Hex, type PilotSealer, type SealPlace } from "./pilotSeal.js";
import type { SupportDesk } from "./supportDesk.js";
import { countUnder, countUnderMissing, openRow, resealRows, sealRow, type SealedTable } from "./sealedRows.js";

const MAX_BODY = 30_000, MAX_FILE_BODY = 2_100_000, AUDIT_DAYS = 365;

interface Deps {
  sealer: PilotSealer; now: () => Date; log: (l: Record<string, unknown>) => void;
  growth: GrowthDesk;
  /** The pilot requests as the owner reads them; one that does not open says `unreadable`. */
  requests: () => Promise<{ rows: PilotRow[]; unreadable: ReadonlySet<string> }>;
  setRequest: (ref: string, status: "replied" | "done") => void;
  eraseRequest: (ref: string) => void;
  support: SupportDesk; sender: Sender;
}

/** A company's own words; name and host are empty while a lead or a request says them. */
/** `named`: the name is a person's own (a free mailbox, no company), so it goes with that person. */
interface CompanyWords { name: string; host: string; named?: "person" | undefined; next: { text: string; at: string | null } | null; firm?: FirmAnswers; agreement?: Agreement | null }
interface PersonWords extends Contact { name: string; role: string }
interface EventWords { text: string; message?: string; stage?: Stage; day?: string; step?: Step; counts?: PilotCounts }
type EventKind = "answer" | "call" | "note" | "stage" | "pilot_start" | "pilot_end" | "step" | "counts";
interface Event { id: string; at: number; kind: EventKind; w: EventWords }
interface FileRow { id: string; at: number; size: number; name: string }
interface Company {
  id: string; w: CompanyWords; created_at: number; last_at: number; words_fp: string;
  /** On the do-not-contact list; null: that list cannot be read, so nobody may be written to. */
  stopped: boolean | null;
  lead: Awaited<ReturnType<GrowthDesk["forRecords"]>>[number] | null; requests: PilotRow[]; people: { id: string; w: PersonWords }[]; events: Event[]; files: FileRow[];
}

const SEALED = [{ table: "crm_companies", ref: "id" }, { table: "crm_people", ref: "id" }, { table: "crm_events", ref: "id" }, { table: "crm_files", ref: "id" }, { table: "company_ideas", ref: "id" }] as const satisfies readonly SealedTable[];
const GONE = "That company is not here any more.", NO_KEY = "Set PILOT_SEAL_KEY first. Names are stored only sealed.";

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...COMMON_HEADERS, "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const iso = (t: number): string => new Date(t).toISOString();
const same = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();
const isEmail = (a: string): boolean => a.includes("@");
/** The company's own domain in an address; null for a free mailbox. */
const ownDomain = (a: string): string | null => (isEmail(a) && !FREE_MAIL.test(mailDomain(a)) ? mailDomain(a) : null);
const nameOf = (c: Company): string => c.w.name || c.lead?.lead.company || c.requests.map((r) => r.company).find(Boolean) || hostOf(c) || c.requests[0]?.name || "";
/** Whether the owner's own words name this person: the address in them, or the whole name as words of their own. */
const plain = (t: string): string => ` ${t.toLowerCase().replace(/[^\p{L}\p{N}@.+_-]+/gu, " ").replace(/[.\s]+$/, "")} `;
const namesThem = (text: string, names: readonly string[], address: string): boolean => (address !== "" && text.toLowerCase().includes(address.trim().toLowerCase())) || names.some((n) => n.trim() !== "" && plain(text).includes(plain(n)));
/** A name of one word ("Jan") is no proof of who is meant outside the person's own record. */
const wholeName = (n: string): boolean => /\S\s+\S/.test(n.trim());
const hostOf = (c: Company): string => c.w.host || c.lead?.lead.host || c.requests.map((r) => ownDomain(r.email)).find(Boolean) || "";
const FOUND: Record<Contact["found"] | "request", Words> = {
  website: { en: "Their website", nl: "Hun website" }, kvk: { en: "The Dutch trade register", nl: "Het Handelsregister" }, linkedin: { en: "LinkedIn", nl: "LinkedIn" },
  invited: { en: "They asked for contact", nl: "Ze vroegen om contact" }, request: { en: "Their own pilot request", nl: "Hun eigen pilotaanvraag" },
};
const ROW: Record<RowKind, Words> = {
  found: { en: "Found", nl: "Gevonden" }, draft: { en: "A draft waits for you", nl: "Er ligt een concept klaar" }, sent: { en: "You sent a message", nl: "Je stuurde een bericht" },
  answer: { en: "They answered", nl: "Ze antwoordden" }, call: { en: "Call", nl: "Gebeld" }, note: { en: "Note", nl: "Notitie" }, file: { en: "File", nl: "Bestand" },
  request: { en: "They asked for a pilot", nl: "Ze vroegen een pilot aan" }, stage: { en: "You set the stage", nl: "Je koos de fase" },
  pilot_start: { en: "Pilot started", nl: "Pilot gestart" }, pilot_end: { en: "Pilot ended", nl: "Pilot afgelopen" }, step: { en: "Sent", nl: "Verstuurd" }, counts: { en: "Counts you typed", nl: "Aantallen die je invulde" },
};

export class CrmDesk {
  /** One thing at a time: what is read, linked and written belongs together. */
  private turn: Promise<unknown> = Promise.resolve();

  constructor(private readonly sql: Sql, private readonly o: Deps) {
    sql.exec("CREATE TABLE IF NOT EXISTS crm_companies (id TEXT PRIMARY KEY, sealed TEXT NOT NULL, created_at INTEGER NOT NULL, last_at INTEGER NOT NULL, words_fp TEXT NOT NULL)");
    sql.exec("CREATE TABLE IF NOT EXISTS crm_links (kind TEXT NOT NULL, ref TEXT NOT NULL, company_id TEXT NOT NULL, PRIMARY KEY (kind, ref))");
    sql.exec("CREATE TABLE IF NOT EXISTS crm_people (id TEXT PRIMARY KEY, company_id TEXT NOT NULL, sealed TEXT NOT NULL)");
    sql.exec("CREATE TABLE IF NOT EXISTS crm_events (id TEXT PRIMARY KEY, company_id TEXT NOT NULL, kind TEXT NOT NULL, at INTEGER NOT NULL, sealed TEXT NOT NULL)");
    sql.exec("CREATE TABLE IF NOT EXISTS crm_files (id TEXT PRIMARY KEY, company_id TEXT NOT NULL, at INTEGER NOT NULL, size INTEGER NOT NULL, sha256 TEXT NOT NULL, sealed TEXT NOT NULL, data BLOB NOT NULL)");
    sql.exec("CREATE TABLE IF NOT EXISTS crm_index (fp TEXT NOT NULL, company_id TEXT NOT NULL, PRIMARY KEY (fp, company_id))");
    sql.exec("CREATE TABLE IF NOT EXISTS crm_audit (at INTEGER NOT NULL, what TEXT NOT NULL, n INTEGER NOT NULL)");
  }

  private t(): number { return this.o.now().getTime(); }
  private rows<T>(q: string, ...b: (string | number | null)[]): T[] { return this.sql.exec(q, ...b).toArray() as T[]; }
  private alone<T>(run: () => Promise<T>): Promise<T> {
    const mine = this.turn.then(run, run);
    this.turn = mine.catch(() => undefined);
    return mine;
  }
  private audit(what: string, n: number): void { this.sql.exec("INSERT INTO crm_audit (at, what, n) VALUES (?, ?, ?)", this.t(), what, n); }

  // ── Reading: everything that opens, linked ──

  private async load(): Promise<{ companies: Company[]; unreadable: number }> {
    if (!this.o.sealer.on) return { companies: [], unreadable: 0 };
    const [leads, asked] = [await this.o.growth.forRecords(), await this.o.requests()];
    this.dropLoose();
    let unreadable = 0;
    const companies = new Map<string, Company>();
    for (const r of this.rows<{ id: string; sealed: string; created_at: number; last_at: number; words_fp: string }>("SELECT * FROM crm_companies ORDER BY created_at, id")) {
      const w = await openRow<CompanyWords>(this.o.sealer, r.sealed, "crm_companies", r.id);
      if (w) companies.set(r.id, { id: r.id, w, created_at: r.created_at, last_at: r.last_at, words_fp: r.words_fp, stopped: false, lead: null, requests: [], people: [], events: [], files: [] });
      else unreadable++;
    }
    const links = new Map(this.rows<{ kind: string; ref: string; company_id: string }>("SELECT * FROM crm_links").map((l) => [`${l.kind}:${l.ref}`, l.company_id]));
    for (const l of leads) { const id = links.get(`lead:${l.lead.id}`), c = id && companies.get(id); if (c) c.lead = l; }
    // One whose address nobody confirmed is nobody's yet: it changes no record and asks for nothing.
    const requests = asked.rows.filter((r) => r.status !== "spam" && !r.unconfirmed && !asked.unreadable.has(r.reference));
    for (const r of requests) { const id = links.get(`request:${r.reference}`), c = id && companies.get(id); if (c) c.requests.push(r); }
    // What has no record yet: the company with the same site, or a new one.
    const place = async (kind: "lead" | "request", ref: string, host: string | null, at: number): Promise<Company> => {
      let c = host ? [...companies.values()].find((x) => hostOf(x) === host && (kind === "request" || !x.lead)) : undefined;
      if (!c) { c = await this.create({ name: "", host: "", next: null }, at); companies.set(c.id, c); }
      this.sql.exec("INSERT OR IGNORE INTO crm_links (kind, ref, company_id) VALUES (?, ?, ?)", kind, ref, c.id);
      return c;
    };
    for (const l of leads) if (!links.has(`lead:${l.lead.id}`)) (await place("lead", l.lead.id, l.lead.host, l.created_at)).lead = l;
    for (const r of [...requests].reverse()) if (!links.has(`request:${r.reference}`)) (await place("request", r.reference, ownDomain(r.email), Date.parse(r.received_at))).requests.push(r);
    const own = async <R extends { id: string; company_id: string; sealed: string }, W>(table: SealPlace["table"], q: string, put: (c: Company, r: R, w: W) => void) => {
      for (const r of this.rows<R>(q)) {
        const c = companies.get(r.company_id), w = c && await openRow<W>(this.o.sealer, r.sealed, table, r.id);
        // A company that does not open is counted already.
        if (c && w) put(c, r, w); else if (c) unreadable++;
      }
    };
    await own<{ id: string; company_id: string; sealed: string }, PersonWords>("crm_people", "SELECT * FROM crm_people ORDER BY rowid", (c, r, w) => c.people.push({ id: r.id, w }));
    await own<{ id: string; company_id: string; sealed: string; kind: EventKind; at: number }, EventWords>("crm_events", "SELECT * FROM crm_events ORDER BY at, rowid", (c, r, w) => c.events.push({ id: r.id, at: r.at, kind: r.kind, w }));
    await own<{ id: string; company_id: string; sealed: string; at: number; size: number }, string>("crm_files", "SELECT id, company_id, sealed, at, size FROM crm_files ORDER BY at", (c, r, w) => c.files.push({ id: r.id, at: r.at, size: r.size, name: w }));
    for (const c of [...companies.values()]) {
      // Past its time, or put on the do-not-contact list from another part of the desk: gone, before it is shown.
      const until = this.until(c);
      c.stopped = await this.o.growth.isStopped(this.addresses(c), hostOf(c) || null).catch((e: unknown) => { if (e instanceof Refused) return null; throw e; });
      if ((until !== null && until < this.t() && !c.lead && !c.requests.length) || (c.stopped && !c.requests.length)) { this.eraseOwn(c.id); companies.delete(c.id); } else await this.index(c);
    }
    return { companies: [...companies.values()], unreadable };
  }
  /** Links whose lead or request is gone (or spam), then companies that nothing names any more. */
  private dropLoose(): void {
    const loose = this.rows<{ company_id: string }>("SELECT DISTINCT company_id FROM crm_links WHERE (kind = 'lead' AND ref NOT IN (SELECT id FROM growth_leads)) OR (kind = 'request' AND (ref NOT IN (SELECT ref FROM pilot_requests) OR ref IN (SELECT ref FROM pilot_status WHERE status = 'spam')))");
    this.sql.exec("DELETE FROM crm_links WHERE (kind = 'lead' AND ref NOT IN (SELECT id FROM growth_leads)) OR (kind = 'request' AND (ref NOT IN (SELECT ref FROM pilot_requests) OR ref IN (SELECT ref FROM pilot_status WHERE status = 'spam')))");
    // words_fp 'own': the record says its own name, so it stands without them.
    for (const l of loose) if (this.rows("SELECT id FROM crm_companies WHERE id = ? AND words_fp NOT LIKE 'own:%' AND id NOT IN (SELECT company_id FROM crm_links)", l.company_id).length) this.eraseOwn(l.company_id);
  }
  private async create(w: CompanyWords, at: number): Promise<Company> {
    const id = newId("CO"), t = this.t(), words_fp = w.name ? "own:" : "";
    const sealed = await sealRow(this.o.sealer, w, "crm_companies", id);
    this.sql.exec("INSERT INTO crm_companies (id, sealed, created_at, last_at, words_fp) VALUES (?, ?, ?, ?, ?)", id, sealed, at, t, words_fp);
    return { id, w, created_at: at, last_at: t, words_fp, stopped: false, lead: null, requests: [], people: [], events: [], files: [] };
  }
  /** Writes a company's search fingerprints again when its words, or the key, changed. */
  private async index(c: Company): Promise<void> {
    const words = searchWords([nameOf(c), hostOf(c), ...this.people(c).flatMap((p) => [p.name, p.role, p.address])]);
    const fp = `${c.w.name ? "own:" : ""}${(await this.o.sealer.fingerprints(words.join(" "), "crm words"))[0]!}`;
    if (fp === c.words_fp) return;
    const fps = await Promise.all(words.map(async (w) => (await this.o.sealer.fingerprints(w, "crm word"))[0]!));
    if (!this.there(c.id)) return;
    this.sql.exec("DELETE FROM crm_index WHERE company_id = ?", c.id);
    for (const f of fps) this.sql.exec("INSERT OR IGNORE INTO crm_index (fp, company_id) VALUES (?, ?)", f, c.id);
    this.sql.exec("UPDATE crm_companies SET words_fp = ? WHERE id = ?", fp, c.id);
    c.words_fp = fp;
  }
  private there(id: string): boolean { return this.rows("SELECT id FROM crm_companies WHERE id = ?", id).length > 0; }

  // ── What a record says ──

  private happened(c: Company): Happened[] {
    const l = c.lead, out: Happened[] = [];
    if (l) {
      for (const s of l.sent) out.push({ at: s.at, stage: "written" });
      if (l.lead.state === "replied" || l.lead.state === "answered") out.push({ at: l.last_at, stage: "talking" });
      if (l.started_at) out.push({ at: l.started_at, stage: "pilot_runs" });
      if (l.finished_at) out.push({ at: l.finished_at, stage: "pilot_ended" });
      if (l.lead.state === "closed" || l.lead.fit === "no_fit") out.push({ at: l.last_at, stage: "no" });
    }
    for (const r of c.requests) out.push({ at: Date.parse(r.received_at), stage: "pilot_asked" });
    for (const e of c.events) {
      if (e.kind === "answer" || e.kind === "call") out.push({ at: e.at, stage: "talking" });
      if (e.kind === "stage" && e.w.stage) out.push({ at: e.at, stage: e.w.stage, set: true });
      if (e.kind === "pilot_start") out.push({ at: e.at, stage: "pilot_runs" });
      if (e.kind === "pilot_end") out.push({ at: e.at, stage: "pilot_ended" });
    }
    return out;
  }
  private pilot(c: Company): PilotFacts["pilot"] {
    const start = c.events.filter((e) => e.kind === "pilot_start").at(-1), end = c.events.filter((e) => e.kind === "pilot_end").at(-1), l = c.lead;
    if (start) return { started: start.w.day!, ended: end && end.at >= start.at ? end.w.day! : null };
    return l?.started_at ? { started: iso(l.started_at).slice(0, 10), ended: end?.w.day ?? (l.finished_at ? iso(l.finished_at).slice(0, 10) : null) } : null;
  }
  /** The last message, answer, call or change of stage; null when Purser never wrote to or spoke with them. */
  private contact(c: Company): number | null {
    const at = [...(c.lead?.sent.map((s) => s.at) ?? []), ...c.events.filter((e) => e.kind !== "note" && e.kind !== "counts").map((e) => e.at)];
    return at.length ? Math.max(...at) : null;
  }
  /** Until when the record is held, in ms; null while a pilot or a contract runs. */
  private until(c: Company): number | null {
    const stage = stageOf(this.happened(c));
    if (stage === "pilot_runs" || stage === "customer") return null;
    const met = this.contact(c), ends = [...(c.lead ? [Date.parse(c.lead.lead.delete_after)] : []), ...c.requests.map((r) => Date.parse(r.received_at) + KEEP.asked * DAY_MS)];
    // Without a lead or a request it stands on its own name.
    if (c.w.name || !ends.length) ends.push(met !== null ? met + KEEP.written * DAY_MS : c.last_at + KEEP.not_written * DAY_MS);
    return Math.max(...ends);
  }
  private addresses(c: Company): string[] { return [...new Set([c.lead?.lead.contact?.address, ...(c.lead?.sent.map((s) => s.contact) ?? []), ...c.requests.map((r) => r.email), ...c.people.map((p) => p.w.address)].filter((a): a is string => Boolean(a)))]; }
  private people(c: Company): PersonView[] {
    const stage = stageOf(this.happened(c)), runs = stage === "pilot_runs" || stage === "customer", host = hostOf(c), until = this.until(c), met = this.contact(c) !== null, out: PersonView[] = [];
    const held = (why: keyof typeof WHY, at: number | null): PersonView["held"] => (runs ? { why: WHY.runs, until: null } : { why: WHY[why], until: at === null ? null : iso(at) });
    for (const r of c.requests) if (!out.some((p) => same(p.address, r.email))) out.push({ id: `request:${r.reference}`, name: r.name, role: "", address: r.email, channel: "email", found: FOUND.request, found_where: "", may_write: mayWrite(null, host, true, c.stopped === false || r.status !== "done" ? false : c.stopped), held: held("asked", Date.parse(r.received_at) + KEEP.asked * DAY_MS) });
    const lead = c.lead?.lead, contact = lead?.contact;
    if (lead && contact && !out.some((p) => same(p.address, contact.address))) out.push({ id: `lead:${lead.id}`, name: "", role: "", address: contact.address, channel: contact.channel, found: FOUND[contact.found], found_where: contact.found_where, may_write: mayWrite(contact, host, false, c.stopped), held: held(met ? "written" : "not_written", Date.parse(lead.delete_after)) });
    for (const { id, w } of c.people) if (!w.address || !out.some((p) => same(p.address, w.address))) out.push({ id, name: w.name, role: w.role, address: w.address, channel: w.address ? w.channel : null, found: FOUND[w.found], found_where: w.found_where, typed: { found: w.found, legal_form: w.legal_form, quote: w.quote }, may_write: mayWrite(w, host, false, c.stopped), held: held(met ? "written" : "not_written", until) });
    return out;
  }
  private next(c: Company): NextStep | null {
    const n = c.w.next, l = c.lead?.lead, asked = c.requests.filter((r) => r.status === "new").at(-1) ?? null;
    if (n) return { text: { en: n.text, nl: n.text }, at: n.at, by: "owner", group: "person", go: "record" };
    const step = pilotStep(this.facts(c), this.t());
    if (step) return { text: STEP_WORDS[step.step].do, at: iso(step.at), by: "agent", group: "person", go: "record" };
    return proposed({ stage: stageOf(this.happened(c)), waits: l?.waits ?? null, followUpFrom: l?.next?.from ?? null, asked });
  }
  /** What the Pilots agent may see of a company: the first person's name, the days and what the owner typed. */
  private facts(c: Company): PilotFacts {
    const asked = c.requests.filter((r) => r.status === "new").at(-1) ?? c.requests.at(-1), p = this.pilot(c);
    return {
      name: asked?.name ?? this.people(c).find((x) => x.name)?.name ?? "", reference: asked?.reference ?? null, asked: asked ? { at: Date.parse(asked.received_at), answered: asked.status !== "new" } : null,
      pilot: p, counts: c.events.filter((e) => e.kind === "counts").at(-1)?.w.counts ?? null,
      // A pilot that started again begins at its first check-in again.
      done: c.events.filter((e) => e.kind === "step" && e.w.step && (!p || e.w.step === "reply" || e.at >= Date.parse(`${p.started}T00:00:00Z`))).map((e) => e.w.step!),
    };
  }
  /** A request that reports a security problem or asks about somebody's data: the owner's alone, with the law's clock. */
  private caseIn(c: Company): Item | null {
    for (const r of c.requests) {
      const kind = r.status === "new" && r.comments ? caseOf(r.comments) : null, at = Date.parse(r.received_at);
      if (kind) { const { also: _, ...item } = caseItem({ id: `${c.id}:${r.reference}`, kind, at, due: caseDue(kind, at) }); return { ...item, act: { do: "go", to: "record", id: c.id, label: { en: "Open", nl: "Open" } } }; }
    }
    return null;
  }
  /** The names a kept question may not hold. */
  names(): Promise<string[]> { return this.alone(async () => (await this.load()).companies.flatMap((c) => [nameOf(c), ...this.people(c).map((p) => p.name)]).filter(Boolean)); }
  private timeline(c: Company): TimelineRow[] {
    const l = c.lead, out: TimelineRow[] = [];
    const row = (id: string, at: number, kind: RowKind, more: Partial<TimelineRow> = {}) => out.push({ id, at: iso(at), kind, title: ROW[kind], ...more });
    if (l) {
      row(`lead:${l.lead.id}`, l.created_at, "found");
      for (const s of l.sent) row(`sent:${s.kind}`, s.at, "sent", { text: s.subject || s.contact, message: s.text });
      if (l.lead.draft) row("draft", this.t(), "draft", { text: l.lead.draft.subject });
    }
    for (const r of c.requests) row(`request:${r.reference}`, Date.parse(r.received_at), "request", r.comments ? { text: r.comments } : {});
    for (const e of c.events) row(e.id, e.at, e.kind, { ...(e.w.step ? { title: STEP_WORDS[e.w.step].sent } : {}), ...(e.w.text ? { text: e.w.text } : {}), ...(e.w.message ? { message: e.w.message } : {}) });
    for (const f of c.files) row(f.id, f.at, "file", { file: { name: f.name, size: f.size, url: `${CRM_FILE_PATH}?id=${f.id}` } });
    return out.reverse().sort((a, b) => Date.parse(b.at) - Date.parse(a.at));
  }
  private record(c: Company): CompanyRecord {
    const until = this.until(c), p = this.pilot(c), facts = this.facts(c), stage = stageOf(this.happened(c)), mine = c.stopped === false && !this.caseIn(c);
    return {
      help: mine && stage !== "no" ? pilotHelp(facts, this.o.sender, this.t()) : null, call: stage === "pilot_asked" || stage === "talking" ? callSheet(false) : stage === "pilot_runs" ? callSheet(true) : [], counts: facts.counts, firm: c.w.firm ?? {}, agreement: c.w.agreement ?? null,
      id: c.id, name: nameOf(c), stage, next: this.next(c), host: hostOf(c), people: this.people(c), timeline: this.timeline(c), lead: c.lead?.lead.id ?? null, requests: c.requests.map((r) => r.reference), pilot: p && { ...p, day: p.ended ? null : dayOfPilot(p.started, this.t()) }, until: until === null ? null : iso(until) };
  }
  private list(held: { companies: Company[]; unreadable: number }, signedInAt: number, only: ReadonlySet<string> | null = null): CrmList {
    const last = (c: Company) => Math.max(c.last_at, c.lead?.last_at ?? 0, ...c.requests.map((r) => Date.parse(r.received_at)), ...c.events.map((e) => e.at));
    return {
      now: iso(this.t()), seal_key_missing: !this.o.sealer.on, unreadable: held.unreadable,
      companies: held.companies.filter((c) => !only || only.has(c.id)).sort((a, b) => last(b) - last(a)).map((c) => ({ id: c.id, name: nameOf(c), stage: stageOf(this.happened(c)), next: this.next(c) })),
      out_until: this.fresh(signedInAt) ? iso(signedInAt + FRESH_MS) : null,
      audit: this.rows<{ at: number; what: string; n: number }>("SELECT at, what, n FROM crm_audit ORDER BY at DESC, rowid DESC LIMIT 10").map((a) => ({ at: iso(a.at), what: a.what, n: a.n })),
    };
  }
  private fresh(signedInAt: number): boolean { const ago = this.t() - signedInAt; return signedInAt > 0 && ago >= 0 && ago < FRESH_MS; }

  /** For Today: each company somebody waits at or whose day has come, and one line for the Growth desk's own work. */
  items(): Promise<Item[]> {
    return this.alone(async () => {
      const t = this.t(), out: Item[] = [], open: Words = { en: "Open", nl: "Open" };
      let work: { c: Company; n: NextStep } | null = null;
      for (const c of (await this.load()).companies) {
        const n = this.next(c), name = nameOf(c), law = this.caseIn(c);
        if (law) { out.push(law); continue; }
        // A pilot company's open questions stand on its line, or are one of their own when nothing else waits there.
        const stage = stageOf(this.happened(c)), ask = stage === "pilot_asked" || stage === "pilot_runs" || (stage === "talking" && c.requests.length > 0) ? openQuestions(c.w.firm) : [], still = openWords(ask), more = (w: Words): Words => (ask.length ? { en: `${w.en} ${still.en}`, nl: `${w.nl} ${still.nl}` } : w), before = out.length;
        const own = () => { if (ask.length && out.length === before) out.push({ id: `pilots:${c.id}:ask:${ask.join("+")}`, from: "pilots", group: "other", due: null, title: { en: `Ask at the next talk: ${name}`, nl: `Vraag bij het volgende gesprek: ${name}` }, why: still, act: { do: "go", to: "record", id: c.id, label: open } }); };
        if (!n) { own(); continue; }
        const asked = c.requests.find((r) => r.status === "new"), step = n.by === "agent" ? pilotStep(this.facts(c), t) : null, request = n.by === "agent" && !step && Boolean(asked);
        if (n.group === "person" && (request || n.at === null || Date.parse(n.at) <= t)) {
          out.push({ id: `${request || step ? "pilots" : "growth"}:${c.id}:${n.by === "owner" ? `step:${n.at}` : step ? `${step.step}:${iso(step.at).slice(0, 10)}` : request ? `reply:${asked!.reference}` : "reply"}`, from: request || step ? "pilots" : "growth", group: "person", due: n.at === null ? null : new Date(Date.parse(n.at)).toISOString(),
            title: { en: `${n.text.en}: ${name}`, nl: `${n.text.nl}: ${name}` },
            why: (request || step ? more : (w: Words) => w)(n.by === "owner" ? { en: "You planned this for today.", nl: "Dit had je voor vandaag gepland." } : step ? { en: "The message is ready to read and send.", nl: "Het bericht ligt klaar om te lezen en te versturen." } : request ? { en: "They asked for a pilot and wait for your answer.", nl: "Ze vroegen een pilot aan en wachten op je antwoord." } : { en: "They wrote back and wait for you.", nl: "Ze schreven terug en wachten op jou." }),
            act: { do: "go", to: "record", id: c.id, label: open } });
        } else if (n.by === "agent" && n.go === "growth" && n.at === null && (!work || c.lead!.last_at < work.c.lead!.last_at)) work = { c, n };
        own();
      }
      if (work) out.push({ id: `growth:next:${work.c.id}:${work.c.lead!.lead.waits}`, from: "growth", group: "other", due: null, title: { en: `${work.n.text.en}: ${nameOf(work.c)}`, nl: `${work.n.text.nl}: ${nameOf(work.c)}` }, why: { en: "The next company on your Growth desk.", nl: "Het volgende bedrijf op je Groei-pagina." }, act: { do: "go", to: "record", id: work.c.id, label: open } });
      return out;
    });
  }

  // ── The owner's requests (the caller has checked the key) ──

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url), signedInAt = Number(req.headers.get(SIGNED_IN_HEADER) ?? "0") || 0;
    if (url.pathname === CRM_FILE_PATH) return req.method === "GET" ? this.file(url.searchParams.get("id") ?? "") : json(405, { error: "method not allowed: GET" });
    if (url.pathname !== CRM_PATH) return json(404, { error: "not found" });
    if (req.method === "GET" || req.method === "HEAD") return json(200, { list: this.list(await this.alone(() => this.load()), signedInAt) });
    if (req.method !== "POST") return json(405, { error: "method not allowed: GET, POST" });
    const origin = req.headers.get("origin");
    if (origin !== null && origin !== url.origin) return json(403, { error: "requests must come from this site's own pages" });
    if (!isJsonType(req.headers.get("content-type"))) return json(415, { error: "send application/json" });
    const raw = await cappedText(req, 4 * MAX_FILE_BODY);
    let body: unknown;
    try { body = raw === null || raw.length > MAX_FILE_BODY ? null : JSON.parse(raw); } catch { body = null; }
    const a = CrmAction.safeParse(body);
    if (!a.success || raw === null || (raw.length > MAX_BODY && a.data.action !== "file")) return json(400, { error: "Something is missing or too long. Check the fields." });
    try {
      if (!this.o.sealer.on) throw new Refused(409, NO_KEY, { code: "seal_key_missing" });
      const answer = await this.alone(() => this.act(a.data, signedInAt));
      this.o.log({ level: "info", event: "crm_desk", action: a.data.action, ok: true });
      return json(200, answer);
    } catch (e) {
      const known = e instanceof Refused ? e : null;
      this.o.log({ level: known ? "info" : "error", event: "crm_desk", action: a.data.action, ok: false, status: known?.status ?? 500 });
      return known ? json(known.status, { error: known.message, ...known.extra }) : json(500, { error: "That did not work. Nothing was sent." });
    }
  }

  private async act(a: CrmAction, signedInAt: number): Promise<Record<string, unknown>> {
    const held = await this.load();
    const company = (id: string): Company => { const c = held.companies.find((x) => x.id === id); if (!c) throw new Refused(404, GONE); return c; };
    /** The answer after a change: the list, and the record when it is still there. */
    const after = async (id: string | null, more: Record<string, unknown> | ((c: Company | undefined) => Record<string, unknown>) = {}) => { const now = await this.load(), c = now.companies.find((x) => x.id === id); return { ...(typeof more === "function" ? more(c) : more), list: this.list(now, signedInAt), ...(c ? { record: this.record(c) } : {}) }; };
    switch (a.action) {
      case "open": return { record: this.record(company(a.id)) };
      case "find": {
        // Every word must be found; the index holds fingerprints only.
        let ids: Set<string> | undefined;
        for (const w of askedWords(a.words)) {
          const [fp] = await this.o.sealer.fingerprints(w, "crm word"), had: Set<string> | undefined = ids, hit: Set<string> = new Set(this.rows<{ company_id: string }>("SELECT company_id FROM crm_index WHERE fp = ?", fp!).map((r) => r.company_id));
          ids = had ? new Set([...had].filter((x) => hit.has(x))) : hit;
        }
        return { list: this.list(held, signedInAt, ids ?? new Set()) };
      }
      case "add": return this.add(a, held.companies, after);
      case "stage": {
        const c = company(a.id);
        if (a.stage === "pilot_runs") return this.pilotMark(c, "pilot_start", iso(this.t()).slice(0, 10)).then(() => after(c.id));
        if (a.stage === "customer") await this.adopt(c);
        await this.event(c.id, "stage", { text: "", stage: a.stage });
        if (a.stage === "no" && c.lead) await this.o.growth.noteState(c.lead.lead.id, "closed");
        return after(c.id);
      }
      case "next": await this.save(company(a.id), { next: a.text ? { text: a.text, at: a.at } : null }); return after(a.id);
      case "person": {
        const c = company(a.id), w: PersonWords = { name: a.name, role: a.role, channel: a.channel, address: a.channel === "email" ? a.address.toLowerCase() : a.address, found: a.found, found_where: a.found_where, legal_form: a.legal_form, quote: a.quote };
        if (!w.name && !w.address) throw new Refused(400, "Give a name or an address.");
        if (a.person !== null && !c.people.some((p) => p.id === a.person)) throw new Refused(404, "That person is not on this record.");
        await this.refuseStopped(w.address ? [w.address] : [], null);
        const id = a.person ?? newId("PE"), sealed = await sealRow(this.o.sealer, w, "crm_people", id);
        if (!this.there(c.id)) throw new Refused(404, GONE);
        this.sql.exec("INSERT INTO crm_people (id, company_id, sealed) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET sealed = excluded.sealed", id, c.id, sealed);
        this.touch(c.id);
        return after(c.id);
      }
      case "note": {
        const c = company(a.id), message = a.message?.trim() ?? "";
        // A line that may ask to stop changes nothing yet: the owner says which it is (a.stop), then this comes again.
        const line = a.kind === "answer" && a.stop === undefined ? stopAsked(message) : null;
        if (line !== null) return after(c.id, { ask_stop: line });
        // Their words are read once, by code, for a request to stop. They stay only when the owner ticked that.
        // Before a stop erases the record: a question about their data keeps its clock, without their name.
        const read = a.kind === "answer" && message ? this.o.support.read(message, this.people(c).find((p) => p.name)?.name ?? "") : null, support = read ? { support: read } : {};
        if (a.kind === "answer" && a.stop) { await this.stop(c); return after(c.id, { stopped: true, ...(read?.case ? support : {}) }); }
        if (!a.text && a.kind !== "answer") throw new Refused(400, "Write one line.");
        await this.event(c.id, a.kind, { text: a.text, ...(a.keep && message ? { message } : {}) });
        if (a.kind !== "note" && c.lead) this.o.growth.noteAnswer(c.lead.lead.id, a.kind === "answer");
        return after(c.id, support);
      }
      case "forget": {
        const c = company(a.id);
        for (const table of ["crm_events", "crm_files"]) this.sql.exec(`DELETE FROM ${table} WHERE id = ? AND company_id = ?`, a.row, c.id);
        return after(c.id);
      }
      case "file": return this.keepFile(company(a.id), a.name, a.data).then(() => after(a.id));
      case "pilot": await this.pilotMark(company(a.id), a.state === "start" ? "pilot_start" : "pilot_end", a.day); return after(a.id);
      case "did": {
        const c = company(a.id), p = this.pilot(c);
        if (a.step === "reply" ? !c.requests.some((r) => r.status === "new") : !p) throw new Refused(409, "That step is not waiting any more.");
        await this.event(c.id, "step", { text: "", step: a.step });
        if (a.step === "reply") for (const r of c.requests) if (r.status === "new") this.o.setRequest(r.reference, "replied");
        return after(c.id);
      }
      case "firm": await this.save(company(a.id), { firm: Object.fromEntries(FIRM_QUESTIONS.filter((q) => a[q]).map((q) => [q, a[q]])) }); return after(a.id);
      case "agreement": {
        const c = company(a.id), t = this.t();
        if (a.state === "none") { await this.save(c, { agreement: null }); return after(c.id); }
        if (!a.version || !a.date) throw new Refused(400, "Give the version and the day.");
        if (Date.parse(a.date) > t) throw new Refused(400, "That day has not come yet.");
        if ((a.price_cents === null) !== (a.price_from === null)) throw new Refused(400, "A price needs its first day.");
        if (a.price_cents !== null && a.state !== "signed") throw new Refused(409, "Write a price down once the agreement is signed.");
        await this.save(c, { agreement: { state: a.state, version: a.version, date: a.date, price_cents: a.price_cents, price_from: a.price_from } });
        return after(c.id);
      }
      case "counts": await this.event(company(a.id).id, "counts", { text: "", counts: { invoices: a.invoices, for_cfo: a.for_cfo, stopped: a.stopped, first_minutes: a.first_minutes } }); return after(a.id);
      case "person_export": { const c = company(a.id), out = this.personCopy(c, a.person); this.audit("person_export", 1); return { ...(await after(c.id)), out }; }
      case "person_erase": { const c = company(a.id); const address = await this.erasePerson(c, a.person); this.audit("person_erase", 1); return after(c.id, (now) => ({ erased: erasedWords(now ? this.stays(now) : null, isEmail(address)) })); }
      case "stop": await this.stop(company(a.id)); return after(a.id, { stopped: true });
      case "erase": {
        const c = company(a.id);
        if (c.lead) this.o.growth.forget(c.lead.lead.id);
        for (const r of c.requests) this.o.eraseRequest(r.reference);
        this.eraseOwn(c.id); this.audit("company_erase", 1);
        return after(null);
      }
      case "out": {
        if (!this.fresh(signedInAt)) throw new Refused(403, "Sign in again first. Everything leaves only within five minutes of a new sign-in.", { code: "sign_in_again" });
        const way = WAYS_OUT[a.format], text = way.give(held.companies.map((c) => this.record(c)), iso(this.t()));
        this.audit(`all_${a.format}`, held.companies.length);
        return { ...(await after(null)), out: { file: way.file, type: way.type, text } };
      }
    }
  }

  private async add(a: Extract<CrmAction, { action: "add" }>, all: readonly Company[], after: (id: string) => Promise<Record<string, unknown>>): Promise<Record<string, unknown>> {
    const site = a.website ? publicPageUrl(a.website) : null;
    if (site && !site.ok) throw new Refused(400, `The website: ${site.why}.`);
    const host = site?.ok ? site.host : ownDomain(a.address) ?? "", here = all.find((c) => (host ? hostOf(c) === host : same(nameOf(c), a.name)));
    if (here) throw new Refused(409, "That company is already here.", { id: here.id });
    await this.refuseStopped(a.address ? [a.address] : [], host || null);
    const c = await this.create({ name: a.name, host, next: null }, this.t());
    if (a.address) {
      const id = newId("PE"), w: PersonWords = { name: "", role: "", channel: isEmail(a.address) ? "email" : "linkedin", address: isEmail(a.address) ? a.address.toLowerCase() : a.address, found: "website", found_where: "", legal_form: "unknown" };
      this.sql.exec("INSERT INTO crm_people (id, company_id, sealed) VALUES (?, ?, ?)", id, c.id, await sealRow(this.o.sealer, w, "crm_people", id));
    }
    return after(c.id);
  }
  private async refuseStopped(addresses: readonly string[], host: string | null): Promise<void> {
    if (await this.o.growth.isStopped(addresses, host)) throw new Refused(409, "They are on your do-not-contact list, so nothing about them is kept.", { blocked: true });
  }
  private touch(id: string): void { this.sql.exec("UPDATE crm_companies SET last_at = ? WHERE id = ?", this.t(), id); }
  /** `at`: when the record was last worked on; an erasure is not work, so it leaves the term as it was. */
  private async save(c: Company, change: Partial<CompanyWords>, at = this.t()): Promise<void> {
    const w = { ...c.w, ...change }, sealed = await sealRow(this.o.sealer, w, "crm_companies", c.id);
    if (!this.there(c.id)) throw new Refused(404, GONE);
    this.sql.exec("UPDATE crm_companies SET sealed = ?, last_at = ?, words_fp = ? WHERE id = ?", sealed, at, w.name ? "own:" : "", c.id);
    c.w = w; c.last_at = at;
  }
  private async event(company: string, kind: EventKind, w: EventWords, at = this.t()): Promise<void> {
    const id = newId("EV"), sealed = await sealRow(this.o.sealer, w, "crm_events", id);
    if (!this.there(company)) throw new Refused(404, GONE);
    this.sql.exec("INSERT INTO crm_events (id, company_id, kind, at, sealed) VALUES (?, ?, ?, ?, ?)", id, company, kind, at, sealed);
    this.touch(company);
  }
  /** With a pilot or a contract the record says its own name and people: it outlives the lead and the request it came from. */
  private async adopt(c: Company): Promise<void> {
    if (!c.w.name) await this.save(c, { name: nameOf(c), host: hostOf(c), ...(!hostOf(c) && !c.lead && !c.requests.some((r) => r.company) ? { named: "person" as const } : {}) });
    for (const p of this.people(c)) {
      if (p.id.startsWith("PE-") || c.people.some((x) => same(x.w.address, p.address))) continue;
      const id = newId("PE"), lead = c.lead?.lead.contact, w: PersonWords = { ...(p.id.startsWith("lead:") && lead ? lead : { channel: "email", address: p.address, found: "invited", found_where: "their own pilot request", legal_form: "unknown" }), name: p.name, role: p.role };
      this.sql.exec("INSERT INTO crm_people (id, company_id, sealed) VALUES (?, ?, ?)", id, c.id, await sealRow(this.o.sealer, w, "crm_people", id));
    }
  }
  private async pilotMark(c: Company, kind: "pilot_start" | "pilot_end", day: string): Promise<void> {
    const p = this.pilot(c), at = Date.parse(`${day}T12:00:00Z`);
    if (at > this.t() + DAY_MS) throw new Refused(400, "That day has not come yet.");
    if (kind === "pilot_end" && (!p || p.ended || day < p.started)) throw new Refused(409, "Mark when the pilot started first.");
    if (kind === "pilot_start") await this.adopt(c);
    await this.event(c.id, kind, { text: "", day }, at);
    if (c.lead) await this.o.growth.noteState(c.lead.lead.id, kind === "pilot_start" ? "pilot" : "finished");
    for (const r of c.requests) if (kind === "pilot_start" && r.status === "new") this.o.setRequest(r.reference, "replied");
  }

  // ── Files ──

  private async keepFile(c: Company, name: string, data: string): Promise<void> {
    let bytes: Uint8Array;
    try { bytes = Uint8Array.from(atob(data), (x) => x.charCodeAt(0)); } catch { throw new Refused(400, "That file did not arrive whole."); }
    if (!bytes.length || bytes.length > FILE_MAX_BYTES) throw new Refused(413, "A file may be 1.5 MB at most.");
    if (c.files.length >= FILES_MAX) throw new Refused(409, `${FILES_MAX} files are the most for one company.`);
    const id = newId("FI"), sha256 = await sha256Hex(bytes), sealed = await sealRow(this.o.sealer, name || "file", "crm_files", id), blob = await this.o.sealer.sealFile(bytes, { table: "crm_files", column: "data", ref: id, sha256 });
    if (!this.there(c.id)) throw new Refused(404, GONE);
    this.sql.exec("INSERT INTO crm_files (id, company_id, at, size, sha256, sealed, data) VALUES (?, ?, ?, ?, ?, ?, ?)", id, c.id, this.t(), bytes.length, sha256, sealed, blob);
    this.touch(c.id);
  }
  /** A file as a download, never shown by the browser. */
  private async file(id: string): Promise<Response> {
    const r = /^FI-[A-Z2-9]{8}$/.test(id) ? this.rows<{ sha256: string; sealed: string; data: ArrayBuffer | Uint8Array }>("SELECT sha256, sealed, data FROM crm_files WHERE id = ?", id)[0] : undefined;
    const name = r && await openRow<string>(this.o.sealer, r.sealed, "crm_files", id);
    if (!r) return json(404, { error: "no such file" });
    try {
      const bytes = await this.o.sealer.openFile(r.data, { table: "crm_files", column: "data", ref: id, sha256: r.sha256 });
      return new Response(bytes.slice().buffer, { headers: { ...COMMON_HEADERS, "content-type": "application/octet-stream", "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name ?? "file").replace(/['()*]/g, (x) => `%${x.charCodeAt(0).toString(16)}`)}`, "content-security-policy": "default-src 'none'; sandbox", "cache-control": "no-store", "x-content-type-options": "nosniff" } });
    } catch (e) {
      if (!(e instanceof SealRefused)) throw e;
      return json(500, { error: "This file failed its integrity check and is not served.", code: "integrity" });
    }
  }

  // ── One person's rights, a stop, and the end ──

  private personCopy(c: Company, id: string): { file: string; type: string; text: string } {
    const p = this.people(c).find((x) => x.id === id);
    if (!p) throw new Refused(404, "That person is not on this record.");
    const second = c.w.firm?.second_person, others = this.people(c).length > 1 || Boolean(second && !same(second, p.name) && !namesThem(second, [p.name].filter(wholeName), p.address));
    return { file: "purser-person.json", type: "application/json; charset=utf-8", text: `${JSON.stringify({ format: "purser-person/v1", generated_at: iso(this.t()), company: nameOf(c), website: hostOf(c), person: p, conversation: this.timeline(c), ...(c.w.next ? { next_step: c.w.next } : {}), ...(c.w.firm && Object.keys(c.w.firm).length ? { answers: c.w.firm } : {}), ...(others ? { read_first: "This record is about more people. Read the conversation and the answers before you send this: they can name them." } : {}) }, null, 1)}\n` };
  }
  /** Their address, for the answer: an e-mail address can be asked for in every record. */
  private async erasePerson(c: Company, id: string): Promise<string> {
    const p = this.people(c).find((x) => x.id === id);
    if (!p) throw new Refused(404, "That person is not on this record.");
    // Their copy here first: it is found by the request and the lead that still stand.
    await this.eraseAt(c, p.address, id);
    for (const r of c.requests) if (same(r.email, p.address)) this.o.eraseRequest(r.reference);
    if (c.lead && this.leadHas(c.lead, p.address)) this.o.growth.forget(c.lead.lead.id);
    return p.address;
  }
  /**
   * What only this record holds of a person. The last one takes the conversation, the next step and the second person
   * along, and the whole record when its name is theirs. While others are on it, their conversation stays, and the
   * answer says what stays (stays below): only a person can read whether it names somebody.
   */
  private async eraseAt(c: Company, address: string, id: string | null): Promise<void> {
    const is = (a: string) => address !== "" && same(a, address), all = this.people(c), others = all.filter((p) => p.id !== id && !is(p.address)), names = all.filter((p) => !others.includes(p)).map((p) => p.name).filter(Boolean), host = hostOf(c);
    const theirs = c.w.name !== "" && (names.some((n) => same(n, c.w.name)) || (c.w.named === "person" && !others.some((p) => same(p.name || p.address, c.w.name))));
    if (theirs && !host && !others.length) { this.eraseOwn(c.id); return; }
    for (const p of c.people) if (p.id === id || is(p.w.address)) this.sql.exec("DELETE FROM crm_people WHERE id = ?", p.id);
    if (!others.length) for (const table of ["crm_events", "crm_files"]) this.sql.exec(`DELETE FROM ${table} WHERE company_id = ?`, c.id);
    const { second_person, ...firm } = c.w.firm ?? {}, gone = (text: string | undefined) => Boolean(text) && (!others.length || namesThem(text!, names, address)), change: Partial<CompanyWords> = {
      ...(theirs ? host ? { name: host, named: undefined } : { name: others[0]!.name || others[0]!.address, named: "person" as const } : {}),
      ...(gone(c.w.next?.text) ? { next: null } : {}), ...(gone(second_person) ? { firm } : {}),
    };
    if (Object.keys(change).length) await this.save(c, change, c.last_at);
  }
  /** What a record still holds after one person was erased from it, for the owner to read. */
  private stays(c: Company): Stays {
    const lines = this.timeline(c).filter((r) => !r.file && (r.text || r.message));
    return { lines: lines.length, messages: lines.filter((r) => r.message).length, files: c.files.length, answers: Object.keys(c.w.firm ?? {}).length, next: Boolean(c.w.next), name: nameOf(c) };
  }
  private leadHas(l: { lead: LeadView; sent: readonly Sent[] }, address: string): boolean { return address !== "" && [l.lead.contact?.address ?? "", ...l.sent.map((s) => s.contact)].some((a) => same(a, address)); }
  /** They asked to stop: on the do-not-contact list as fingerprints, and the record goes. A pilot request they sent stays, closed. */
  private async stop(c: Company): Promise<void> {
    await this.o.growth.stopAll(this.addresses(c), hostOf(c) || null);
    for (const r of c.requests) this.o.setRequest(r.reference, "done");
    this.eraseOwn(c.id); this.audit("stop", 1);
  }
  private eraseOwn(id: string): void {
    for (const table of ["crm_people", "crm_events", "crm_files", "crm_index", "crm_links"]) this.sql.exec(`DELETE FROM ${table} WHERE company_id = ?`, id);
    this.sql.exec("DELETE FROM crm_companies WHERE id = ?", id);
  }

  /**
   * The answers to "who is the second person" are the owner's own words: one that holds the address, or the whole name of
   * a person with that address, is found; on that person's own record a name of one word is enough. Any other is counted,
   * because only a person can read whom it means.
   */
  private second(all: readonly Company[], email: string): { mine: Company[]; look: { second_person_look?: { records: string[]; says: string } } } {
    const names = all.flatMap((c) => this.people(c)).filter((p) => same(p.address, email) && wholeName(p.name)).map((p) => p.name), own = (c: Company) => this.people(c).filter((p) => same(p.address, email)).map((p) => p.name), told = all.filter((c) => c.w.firm?.second_person), mine = told.filter((c) => namesThem(c.w.firm!.second_person!, [...names, ...own(c)], email));
    return { mine, look: this.lookAt(told.filter((c) => !mine.includes(c))) };
  }
  private lookAt(all: readonly Company[]): { second_person_look?: { records: string[]; says: string } } {
    const rest = all.map((c) => c.id);
    return rest.length ? { second_person_look: { records: rest, says: `${rest.length} ${rest.length === 1 ? "record names" : "records name"} a second person in the owner's own words, without this address or this person's whole name. A first name alone is not matched. Read ${rest.length === 1 ? "it" : "them"} under "Ask at the first talk".` } } : {};
  }
  /** Everything the records hold for one address, for a person's request (./pilotDesk.ts subject). */
  exportFor(email: string): Promise<Record<string, unknown>> {
    return this.alone(async () => {
      const held = await this.load(), records = held.companies.flatMap((c) => this.people(c).filter((p) => same(p.address, email)).map((p) => JSON.parse(this.personCopy(c, p.id).text) as unknown)), { mine, look } = this.second(held.companies, email);
      if (records.length || mine.length) this.audit("person_export", Math.max(records.length, mine.length));
      return { records, ...(mine.length ? { second_person: mine.map((c) => ({ company: nameOf(c), answer: c.w.firm!.second_person })) } : {}), ...look, ...(held.unreadable ? { records_unreadable: held.unreadable } : {}) };
    });
  }
  /** Their request and their leads are erased by the desks that hold them; `ids`: the records to look at again after that (staysIn). */
  eraseFor(email: string): Promise<{ ids: string[]; answer: Record<string, unknown> }> {
    return this.alone(async () => {
      const held = await this.load(), mine = held.companies.filter((c) => this.addresses(c).some((a) => same(a, email))), second = this.second(held.companies, email);
      for (const c of second.mine) { const { second_person: _, ...firm } = c.w.firm!; await this.save(c, { firm }, c.last_at); }
      for (const c of mine) await this.eraseAt(c, email, null);
      const n = new Set([...mine, ...second.mine]).size, look = this.lookAt((await this.load()).companies.filter((c) => c.w.firm?.second_person && second.look.second_person_look?.records.includes(c.id)));
      if (n) this.audit("person_erase", n);
      return { ids: mine.map((c) => c.id), answer: { records: mine.length, ...(second.mine.length ? { second_person: second.mine.length } : {}), ...look, ...(held.unreadable ? { records_unreadable: held.unreadable } : {}) } };
    });
  }
  /** After the erasure by address: what stays on those records, counted, for the owner to read. */
  staysIn(ids: readonly string[]): Promise<Record<string, unknown>> {
    return this.alone(async () => {
      const left = (await this.load()).companies.filter((c) => ids.includes(c.id)).map((c) => ({ record: c.id, ...this.stays(c) }));
      return left.length ? { records_stay: left, records_stay_says: "These records stay, because others are on them or because they are a company's. Each says the name it still has; that name, its lines, files, kept messages and answers may name the person. Read them, and erase what does." } : {};
    });
  }
  /** The records that pilot requests belong to. */
  recordsOf(refs: readonly string[]): string[] { return refs.flatMap((ref) => this.rows<{ company_id: string }>("SELECT company_id FROM crm_links WHERE kind = 'request' AND ref = ?", ref).map((r) => r.company_id)); }
  /** After a request went by its reference alone: the record it belonged to, when that stands on its own; which one only for the inbox key. */
  outlives(ids: readonly string[], keyed: boolean): Promise<Record<string, unknown>> {
    return this.alone(async () => {
      const left = (await this.load()).companies.filter((c) => ids.includes(c.id)).map((c) => ({ record: c.id, name: nameOf(c) }));
      return left.length ? { ...(keyed ? { records_stay: left } : {}), records_stay_says: `The request is what a reference finds. The company's record keeps its own copy of the person's name and address from the start of a pilot, and its lines, files and answers. To reach those too, ask again by e-mail address${keyed ? "" : ", with PILOT_INBOX_KEY set"}.` } : {};
    });
  }

  // ── The hourly run ──

  /** Links what is new and erases what is past its time, also when nobody opens the page. */
  async tidy(): Promise<void> {
    this.sql.exec("DELETE FROM crm_audit WHERE at < ?", this.t() - AUDIT_DAYS * DAY_MS);
    await this.alone(() => this.load());
  }
  resealPending(limit: number): Promise<{ rows: number; failed: number }> {
    return this.alone(async () => {
      const failed = (table: string, error: string) => this.o.log({ level: "warn", event: "crm_seal_sweep_failed", table, error });
      const done = await resealRows(this.sql, this.o.sealer, SEALED, limit, failed), { previous } = await this.o.sealer.ids();
      for (const r of previous && this.o.sealer.on ? this.rows<{ id: string; sha256: string; data: ArrayBuffer | Uint8Array }>("SELECT id, sha256, data FROM crm_files WHERE hex(substr(data, 1, 8)) = ? LIMIT ?", sealedFileHead(previous!), limit) : []) {
        const place = { table: "crm_files", column: "data", ref: r.id, sha256: r.sha256 } as const, old = new Uint8Array(r.data);
        try {
          // openFile compares the bytes with their SHA-256, before and after.
          const sealed = await this.o.sealer.sealFile(await this.o.sealer.openFile(old, place), place);
          await this.o.sealer.openFile(sealed, place);
          this.sql.exec("UPDATE crm_files SET data = ? WHERE id = ?", sealed, r.id);
          done.rows++;
        } catch (e) { done.failed++; failed("crm_files", e instanceof SealRefused ? "SealRefused" : "Error"); }
      }
      return done;
    });
  }
  countUnderPrevious(previous: string): number { return countUnder(this.sql, SEALED, previous) + this.rows<{ n: number }>("SELECT COUNT(*) AS n FROM crm_files WHERE hex(substr(data, 1, 8)) = ?", sealedFileHead(previous))[0]!.n; }
  /** How many rows and files neither key opens (./sealedRows.ts countUnderMissing). */
  countUnderMissing(ids: { current: string | null; previous: string | null }): number {
    return countUnderMissing(this.sql, SEALED, ids) + this.rows<{ n: number }>("SELECT COUNT(*) AS n FROM crm_files WHERE hex(substr(data, 1, 4)) = ? AND hex(substr(data, 1, 8)) NOT IN (?, ?)", sealedFileHead(""), sealedFileHead(ids.current ?? ""), sealedFileHead(ids.previous ?? ""))[0]!.n;
  }
}
