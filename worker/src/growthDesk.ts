// The Growth desk behind /inbox (21 Dec 2026, the owner: "agents to run our business for stuff like lead generation, and
// marketing"): small agents, each with one job, each giving the owner a draft. How to use it: docs/growth/growth-desk.md;
// the rules it holds: docs/compliance/marketing-outreach.md, as code in src/growth/rules.ts.
//
//   Fit        one company's own page, read on the owner's click (src/growth/readPage.ts) or pasted; facts with their
//              passage; code decides fit, no fit or unknown (src/growth/agents.ts)
//   Writer     one first message per fit company, put together by code (src/growth/write.ts), checked by code
//   Follow-up  what waits on the owner, at most two follow-ups, never after an answer or a stop (src/growth/brief.ts)
//   Content    the week's post, outline and answer page idea, each line beside its record (src/growth/content.ts)
//   Brief      the week's counts and one next step (src/growth/brief.ts)
//
// Nothing here sends: no mail, no message, no post. The owner copies a draft, sends it by hand and says so.
//
// Where the data lives: only in these tables, in the pilot inbox's own instance of the Durable Object, behind the same
// key and session as the pilot requests (./pilotDesk.ts asks before this desk is reached). Never in the repository, never
// in a log line: a line here names the action and whether it worked, nothing of a company or a person. A lead never
// written to goes after 90 days, one written to 12 months after its last message; "erase" and "they said stop" delete
// every row of it at once. After a stop one thing stays: the SHA-256 of the address and of the company's domain, with the
// day, so that Purser remembers not to write (GDPR Art. 21(3)); whoever holds this store could test a guess against it,
// but cannot read a name from it.
//
// Claude: off unless GROWTH_AGENTS is "on" and the Worker has its key; GROWTH_DAILY_USD a UTC day, kept aside before each
// call, one page at a time. Without it every step still works: the owner answers the profile's questions and code writes.

import { GROWTH_PATH, GrowthAction, KEEP_CONTACTED_DAYS, KEEP_UNTOUCHED_DAYS, type DraftView, type GrowthState, type LeadState, type LeadView, type WeekView, type Brief } from "../../src/growth/api.js";
import { askFit, askOpening, askWeek, decideFit, knownWords, openFacts, pageForAgent, type Fact, type Fit, type GrowthAsk, type WeekWords } from "../../src/growth/agents.js";
import { mondayBrief, nextKind, waitsFor } from "../../src/growth/brief.js";
import { contentRefusals, mondayOf, themeOfWeek, weekDrafts, type ContentDraft, type MergedWork } from "../../src/growth/content.js";
import { tidy } from "../../src/growth/pageText.js";
import { PROFILE } from "../../src/growth/profile.js";
import { MAX_PAGE_CHARS, type PageReader } from "../../src/growth/readPage.js";
import { asksToStop, contactRefusals, FOLLOW_UP_DAYS, FREE_MAIL, mailDomain, textRefusals, timeRefusals, type Contact, type DraftKind, type Lang, type Refusal, type Sender } from "../../src/growth/rules.js";
import { THEMES } from "../../src/growth/themes.js";
import { firstMessage, followUp } from "../../src/growth/write.js";
import { publicPageUrl } from "../../src/lib/publicUrl.js";
import { claudeJson } from "../../src/try/claude.js";
import { parseLegalEntity } from "../../src/lib/legalEntity.js";
import { anthropicBaseUrl } from "../../src/lib/anthropicBase.js";
import { aiFetch, type AiChainEnv } from "../../src/lib/aiChain.js";
import { COMMON_HEADERS, isJsonType, type Sql } from "./core.js";

/** The most the desk's agents may spend in a UTC day, in US dollars, and what one call keeps aside before it is made. */
export const GROWTH_DAILY_USD = 0.5;
export const GROWTH_RESERVE_USD = 0.03;
const CALL_TIMEOUT_MS = 25_000;
const MAX_BODY = 60_000;
const DAY_MS = 86_400_000;
const CONTENT_KEEP_DAYS = 180;

/** The agents' source: "off" unless GROWTH_AGENTS is on, null without the Worker's key; the desk never holds the key. */
export function growthAgentSource(env: { ANTHROPIC_API_KEY?: string; GROWTH_AGENTS?: string } & AiChainEnv, fetcher: typeof fetch = aiFetch(env)): GrowthAsk | "off" | null {
  if ((env.GROWTH_AGENTS ?? "").trim().toLowerCase() !== "on") return "off";
  return env.ANTHROPIC_API_KEY ? claudeJson(env.ANTHROPIC_API_KEY, fetcher, CALL_TIMEOUT_MS, anthropicBaseUrl(env)) : null;
}

/** Who every message is from: the person who built Purser (/press) and the KvK number, the deployment's own when it is set. */
export const growthSender = (env: { PURSER_LEGAL_ENTITY?: string }): Sender => ({ name: "Max Geurtsen", kvk: parseLegalEntity(env.PURSER_LEGAL_ENTITY)?.kvk ?? "99470160" });

export interface GrowthOptions {
  agents: GrowthAsk | "off" | null;
  read: PageReader;
  sender: Sender;
  work: readonly MergedWork[];
}
interface Deps extends GrowthOptions { now: () => Date; log: (line: Record<string, unknown>) => void; requests: () => Brief["requests"] }

interface LeadRow {
  id: string; company: string; host: string; url: string; source: string; lang: string; fit: string; decided_by: string; facts_json: string; ai_orders: number;
  channel: string | null; contact: string | null; found: string | null; found_where: string | null; legal_form: string | null;
  state: string; created_at: number; last_at: number; started_at: number | null; finished_at: number | null;
}
interface DraftRow { lead_id: string; kind: string; subject: string; text: string; made_by: string; note: string | null; rev: number }

/** A refusal the owner reads: its status and its words. */
class Refused extends Error { constructor(readonly status: number, message: string, readonly extra: Record<string, unknown> = {}) { super(message); } }

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...COMMON_HEADERS, "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
const newId = (): string => { const abc = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; return `GL-${[...crypto.getRandomValues(new Uint8Array(8))].map((b) => abc[b % abc.length]).join("")}`; };
const sha256 = async (s: string): Promise<string> => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, "0")).join("");

/** What stands on the do-not-contact list for a contact: the address, and the company's domain (never a free mailbox's). */
function blockKeys(contact: string | null, host: string | null): string[] {
  const c = contact?.trim().toLowerCase() ?? "", keys: string[] = [];
  if (c) keys.push(`address:${c}`);
  if (c.includes("@") && !FREE_MAIL.test(mailDomain(c))) keys.push(`site:${mailDomain(c)}`);
  if (host) keys.push(`site:${host}`);
  return [...new Set(keys)];
}
/** Every key a contact is stopped by: its own, and those of the domains above its own (shop.bakker.example, bakker.example). */
const stoppedBy = (keys: readonly string[]): string[] => [...new Set(keys.flatMap((k) => {
  if (!k.startsWith("site:")) return [k];
  const labels = k.slice(5).split(".");
  return labels.slice(0, -1).map((_, i) => `site:${labels.slice(i).join(".")}`);
}))];

export class GrowthDesk {
  /** One page is read, or one agent asked, at a time. */
  private busy = false;

  constructor(private readonly sql: Sql, private readonly o: Deps) {
    sql.exec("CREATE TABLE IF NOT EXISTS growth_leads (id TEXT PRIMARY KEY, company TEXT NOT NULL, host TEXT NOT NULL UNIQUE, url TEXT NOT NULL, source TEXT NOT NULL, lang TEXT NOT NULL, fit TEXT NOT NULL, decided_by TEXT NOT NULL, facts_json TEXT NOT NULL, ai_orders INTEGER NOT NULL, channel TEXT, contact TEXT, found TEXT, found_where TEXT, legal_form TEXT, state TEXT NOT NULL, created_at INTEGER NOT NULL, last_at INTEGER NOT NULL, started_at INTEGER, finished_at INTEGER)");
    sql.exec("CREATE TABLE IF NOT EXISTS growth_drafts (lead_id TEXT PRIMARY KEY, kind TEXT NOT NULL, subject TEXT NOT NULL, text TEXT NOT NULL, made_by TEXT NOT NULL, note TEXT, rev INTEGER NOT NULL)");
    sql.exec("CREATE TABLE IF NOT EXISTS growth_sent (lead_id TEXT NOT NULL, kind TEXT NOT NULL, channel TEXT NOT NULL, contact TEXT NOT NULL, subject TEXT NOT NULL, text TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (lead_id, kind))");
    // The do-not-contact list: hashes only, so what stays after a stop is what is needed to remember it.
    sql.exec("CREATE TABLE IF NOT EXISTS growth_blocked (contact_sha256 TEXT PRIMARY KEY, why TEXT NOT NULL, at INTEGER NOT NULL)");
    sql.exec("CREATE TABLE IF NOT EXISTS growth_weeks (monday TEXT PRIMARY KEY, theme TEXT NOT NULL, words_json TEXT, made_by TEXT NOT NULL, why TEXT, posted_json TEXT NOT NULL)");
    sql.exec("CREATE TABLE IF NOT EXISTS growth_spend (day TEXT PRIMARY KEY, usd REAL NOT NULL)");
  }

  private rows<T>(q: string, ...b: (string | number | null)[]): T[] { return this.sql.exec(q, ...b).toArray() as T[]; }

  /** Deletes what is past its time, and anything left of a lead that is gone. */
  prune(): void {
    const t = this.o.now().getTime();
    this.sql.exec("DELETE FROM growth_leads WHERE last_at < ? OR (last_at < ? AND id NOT IN (SELECT lead_id FROM growth_sent))", t - KEEP_CONTACTED_DAYS * DAY_MS, t - KEEP_UNTOUCHED_DAYS * DAY_MS);
    this.sql.exec("DELETE FROM growth_drafts WHERE lead_id NOT IN (SELECT id FROM growth_leads)");
    this.sql.exec("DELETE FROM growth_sent WHERE lead_id NOT IN (SELECT id FROM growth_leads)");
    this.sql.exec("DELETE FROM growth_weeks WHERE monday < ?", new Date(t - CONTENT_KEEP_DAYS * DAY_MS).toISOString().slice(0, 10));
    this.sql.exec("DELETE FROM growth_spend WHERE day < ?", new Date(t - 30 * DAY_MS).toISOString().slice(0, 10));
  }

  /** The owner's request (the caller has checked the key): the desk's state, or one action. Never throws, never logs a lead. */
  async fetch(req: Request): Promise<Response> {
    if (new URL(req.url).pathname !== GROWTH_PATH) return json(404, { error: "not found" });
    if (req.method === "GET" || req.method === "HEAD") return json(200, await this.state());
    if (req.method !== "POST") return json(405, { error: "method not allowed: GET, POST" });
    const origin = req.headers.get("origin");
    if (origin !== null && origin !== new URL(req.url).origin) return json(403, { error: "requests must come from this site's own pages" });
    if (!isJsonType(req.headers.get("content-type"))) return json(415, { error: "send application/json" });
    const raw = await req.text();
    if (raw.length > MAX_BODY) return json(413, { error: "that is too much text: paste less of the page" });
    let body: unknown;
    try { body = JSON.parse(raw); } catch { return json(400, { error: "not JSON" }); }
    const a = GrowthAction.safeParse(body);
    if (!a.success) return json(400, { error: "something is missing or too long: check the fields" });
    try {
      const said = await this.act(a.data);
      this.o.log({ level: "info", event: "growth_desk", action: a.data.action, ok: true });
      return json(200, { ...said, state: await this.state() });
    } catch (e) {
      const known = e instanceof Refused ? e : null;
      // The action and a status only: a refusal's words can name a company.
      this.o.log({ level: known ? "info" : "error", event: "growth_desk", action: a.data.action, ok: false, status: known?.status ?? 500 });
      return known ? json(known.status, { error: known.message, ...known.extra }) : json(500, { error: "that did not work; nothing was sent" });
    }
  }

  private async act(a: GrowthAction): Promise<Record<string, unknown>> {
    switch (a.action) {
      case "check": return this.alone(() => this.check(a));
      case "decide": this.lead(a.id); this.sql.exec("UPDATE growth_leads SET fit = ?, decided_by = 'owner', last_at = ? WHERE id = ?", a.fit, this.t(), a.id); if (a.fit === "no_fit") this.dropDraft(a.id); return { say: a.fit === "fit" ? "Marked as a fit." : "Marked as no fit." };
      case "contact": return this.contact(a);
      case "write": return this.alone(() => this.write(a.id));
      case "edit": return this.edit(a);
      case "sent": return this.sent(a.id, a.rev);
      case "replied": return this.replied(a.id, a.answer ?? "");
      case "state": return this.setState(a.id, a.state);
      case "stop": await this.block(this.keysOf(this.lead(a.id)), "stop"); return { stopped: true, say: "Erased. Purser will not write to them again." };
      case "erase": this.lead(a.id); this.eraseLead(a.id); return { say: "Erased." };
      case "block": { const keys = this.typedKeys(a.contact); const n = await this.block(keys, "owner"); return { say: n ? "On the do-not-contact list; what the desk held about them is erased." : "On the do-not-contact list." }; }
      case "is_blocked": return (await this.blocked(this.typedKeys(a.contact))) ? { blocked: true, say: "On the do-not-contact list: do not write." } : { blocked: false, say: "Not on the list." };
      case "week": return this.alone(() => this.makeWeek());
      case "posted": return this.posted(a.kind);
    }
  }

  private t(): number { return this.o.now().getTime(); }
  private async alone<T>(run: () => Promise<T>): Promise<T> {
    if (this.busy) throw new Refused(409, "one at a time: the desk is still on the last one");
    this.busy = true;
    try { return await run(); } finally { this.busy = false; }
  }
  private lead(id: string): LeadRow {
    const l = this.rows<LeadRow>("SELECT * FROM growth_leads WHERE id = ?", id)[0];
    if (!l) throw new Refused(404, "that company is not on the desk any more");
    return l;
  }
  private dropDraft(id: string): void { this.sql.exec("DELETE FROM growth_drafts WHERE lead_id = ?", id); }
  private eraseLead(id: string): void {
    for (const [table, key] of [["growth_drafts", "lead_id"], ["growth_sent", "lead_id"], ["growth_leads", "id"]] as const) this.sql.exec(`DELETE FROM ${table} WHERE ${key} = ?`, id);
  }

  // ── The do-not-contact list ──

  private typedKeys(typed: string): string[] {
    if (typed.includes("@")) return blockKeys(typed, null);
    const site = publicPageUrl(typed);
    return site.ok && /\./.test(typed) ? blockKeys(null, site.host) : blockKeys(typed, null);
  }
  private async blocked(keys: readonly string[]): Promise<boolean> {
    for (const k of stoppedBy(keys)) if (this.rows("SELECT 1 FROM growth_blocked WHERE contact_sha256 = ?", await sha256(`purser/do-not-contact/v1:${k}`)).length) return true;
    return false;
  }
  /** Puts the keys on the list and erases every lead they stop; how many went. */
  private async block(keys: readonly string[], why: "stop" | "owner"): Promise<number> {
    for (const k of keys) this.sql.exec("INSERT OR IGNORE INTO growth_blocked (contact_sha256, why, at) VALUES (?, ?, ?)", await sha256(`purser/do-not-contact/v1:${k}`), why, this.t());
    let n = 0;
    for (const l of this.rows<LeadRow>("SELECT * FROM growth_leads")) if (await this.blocked(blockKeys(l.contact, l.host))) { this.eraseLead(l.id); n++; }
    return n;
  }
  /** Every address this lead was or would be written at, and its site. */
  private keysOf(l: LeadRow): string[] {
    return [...new Set([l.contact, ...this.rows<{ contact: string }>("SELECT contact FROM growth_sent WHERE lead_id = ?", l.id).map((s) => s.contact)].flatMap((c) => blockKeys(c, l.host)))];
  }
  private async refuseBlocked(contact: string | null, host: string): Promise<void> {
    if (await this.blocked(blockKeys(contact, host))) throw new Refused(409, "They are on your do-not-contact list: they asked Purser to stop, or you put them there. Nothing is written.", { rule: "Do 4", blocked: true });
  }

  // ── The agents' budget ──

  private spentToday(): number { return this.rows<{ usd: number }>("SELECT usd FROM growth_spend WHERE day = ?", this.o.now().toISOString().slice(0, 10))[0]?.usd ?? 0; }
  private agentsOff(): string | null {
    if (this.o.agents === "off") return "The agents are off: set GROWTH_AGENTS to on.";
    if (!this.o.agents) return "The agents have no key: set ANTHROPIC_API_KEY.";
    return this.spentToday() + GROWTH_RESERVE_USD > GROWTH_DAILY_USD ? `Today's USD ${GROWTH_DAILY_USD.toFixed(2)} for the agents is spent.` : null;
  }
  /** One agent call within the day's budget: its cost kept aside before, settled after; any failure is a reason. */
  private async agent<T extends { costUsd: number }>(call: (ask: GrowthAsk) => Promise<T>): Promise<T | { unavailable: string }> {
    const off = this.agentsOff(), ask = this.o.agents;
    if (off || !ask || ask === "off") return { unavailable: off ?? "The agents are off." };
    const day = this.o.now().toISOString().slice(0, 10);
    const add = (usd: number) => this.sql.exec("INSERT INTO growth_spend (day, usd) VALUES (?, ?) ON CONFLICT(day) DO UPDATE SET usd = usd + excluded.usd", day, usd);
    add(GROWTH_RESERVE_USD);
    try {
      const r = await call(ask);
      add(r.costUsd - GROWTH_RESERVE_USD);
      return r;
    } catch {
      return { unavailable: "The agent did not answer, or not in the expected shape." };
    }
  }

  // ── Fit ──

  private async check(a: Extract<GrowthAction, { action: "check" }>): Promise<Record<string, unknown>> {
    const site = publicPageUrl(a.website);
    if (!site.ok) throw new Refused(400, `The website: ${site.why}.`);
    const free = async () => {
      await this.refuseBlocked(null, site.host);
      const here = this.rows<{ id: string }>("SELECT id FROM growth_leads WHERE host = ?", site.host)[0];
      if (here) throw new Refused(409, "That company is already on the desk.", { lead: here.id });
    };
    await free();
    let text: string, url = site.url;
    const source = a.pasted?.trim() ? "pasted" : "site";
    if (source === "pasted") text = tidy(a.pasted!).slice(0, MAX_PAGE_CHARS);
    else {
      const page = await this.o.read(site.url);
      if (!page.ok) throw new Refused(422, `Not read: ${page.why}.`);
      text = page.text; url = page.url;
    }
    const seen = pageForAgent(text), from = source === "pasted" ? "the text you pasted" : url;
    const r = await this.agent((ask) => askFit(ask, seen.text, from));
    const read = "facts" in r ? r.facts : null, facts = read ?? openFacts(from);
    // Read again after the wait: a stop or an erase that came in between stands.
    await free();
    const id = newId(), t = this.t();
    this.sql.exec("INSERT INTO growth_leads (id, company, host, url, source, lang, fit, decided_by, facts_json, ai_orders, state, created_at, last_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, ?)",
      id, tidy(a.company).replace(/\n/g, " "), site.host, url, source, a.lang, decideFit(facts), read ? "agent" : "none", JSON.stringify(facts), seen.removed, t, t);
    return { lead: id, say: "unavailable" in r ? `${r.unavailable} Read the page yourself and decide.` : "Checked." };
  }

  // ── The contact and the messages ──

  private contactOf(l: LeadRow): Contact | null {
    return l.contact ? { channel: l.channel as Contact["channel"], address: l.contact, found: l.found as Contact["found"], found_where: l.found_where ?? "", legal_form: l.legal_form as Contact["legal_form"] } : null;
  }
  private async contact(a: Extract<GrowthAction, { action: "contact" }>): Promise<Record<string, unknown>> {
    const l = this.lead(a.id), address = a.channel === "email" ? a.address.toLowerCase() : a.address;
    await this.refuseBlocked(address, l.host);
    this.sql.exec("UPDATE growth_leads SET channel = ?, contact = ?, found = ?, found_where = ?, legal_form = ?, lang = ?, last_at = ? WHERE id = ?", a.channel, address, a.found, a.found_where, a.legal_form, a.lang, this.t(), l.id);
    // A draft written for another contact names the wrong source: it goes.
    this.dropDraft(l.id);
    const no = contactRefusals({ channel: a.channel, address, found: a.found, found_where: a.found_where, legal_form: a.legal_form }, l.host);
    return { say: no.length ? "Kept, but Purser may not write there yet." : "Kept." };
  }
  private sentOf(id: string): { kind: DraftKind; at: number }[] { return this.rows<{ kind: DraftKind; at: number }>("SELECT kind, at FROM growth_sent WHERE lead_id = ? ORDER BY at", id); }
  /** Why no message may go to this lead now, whatever its words are; checked before a draft is made, shown or sent. */
  private async closed(l: LeadRow, kind: DraftKind): Promise<Refusal[]> {
    const stopped = await this.blocked(blockKeys(l.contact, l.host));
    if (stopped) return timeRefusals(kind, [], { stopped: true, replied: false }, this.t());
    if (l.fit !== "fit") return [{ rule: "Do 1", why: "Only to a company that fits: decide that first." }];
    if (l.state === "closed" || l.state === "finished" || l.state === "pilot") return [{ rule: "Don't 4", why: "This conversation is not open." }];
    return [...contactRefusals(this.contactOf(l), l.host), ...timeRefusals(kind, this.sentOf(l.id).map((s) => s.at), { stopped: false, replied: l.state !== "open" }, this.t())];
  }

  private async write(id: string): Promise<Record<string, unknown>> {
    const l = this.lead(id), sent = this.sentOf(id), kind = nextKind(sent.length);
    if (!kind) throw new Refused(409, "Two follow-ups are the most. Leave it here.", { rule: "Don't 4" });
    const no = await this.closed(l, kind);
    if (no.length) throw new Refused(409, no[0]!.why, { rule: no[0]!.rule, refusals: no });
    const contact = this.contactOf(l)!, lang = l.lang as Lang, facts = JSON.parse(l.facts_json) as Fact[], sender = this.o.sender;
    if (kind !== "first") {
      const m = followUp({ company: l.company, kind, firstSentAt: sent[0]!.at, sender, lang });
      this.saveDraft(id, kind, m, "code", null);
      return { say: "The follow-up is ready to read." };
    }
    const r = await this.agent((ask) => askOpening(ask, l.company, facts, lang));
    const opening = "opening" in r ? r.opening : null;
    const note = opening ? null : "unavailable" in r ? `${r.unavailable} Code wrote this one.` : `The agent's words were refused (${"refused" in r ? r.refused : ""}). Code wrote this one.`;
    // Read again after the wait: erased, stopped or changed in between, nothing is kept.
    const now = this.lead(id), still = await this.closed(now, kind);
    if (still.length || now.contact !== l.contact || now.found_where !== l.found_where) throw new Refused(409, still[0]?.why ?? "The contact changed while the agent was writing: write it again.");
    this.saveDraft(id, kind, firstMessage({ company: l.company, host: l.host, facts, opening, contact, sender, lang }), opening ? "agent" : "code", note);
    return { say: "The message is ready to read." };
  }
  private saveDraft(id: string, kind: DraftKind, m: { subject: string; text: string }, by: DraftView["made_by"], note: string | null): void {
    const rev = (this.rows<{ rev: number }>("SELECT rev FROM growth_drafts WHERE lead_id = ?", id)[0]?.rev ?? 0) + 1;
    this.sql.exec("INSERT OR REPLACE INTO growth_drafts (lead_id, kind, subject, text, made_by, note, rev) VALUES (?, ?, ?, ?, ?, ?, ?)", id, kind, m.subject, m.text, by, note, rev);
  }

  /**
   * The draft as the owner may see it. The do-not-contact list and the contact's own rules are read first: when one
   * refuses, the words are not given at all. Then the words are checked; a refused draft can be changed, never copied.
   */
  private async draftView(l: LeadRow): Promise<DraftView | null> {
    const d = this.rows<DraftRow>("SELECT * FROM growth_drafts WHERE lead_id = ?", l.id)[0];
    if (!d) return null;
    const kind = d.kind as DraftKind, base = { kind, rev: d.rev, made_by: d.made_by as DraftView["made_by"], note: d.note };
    const no = await this.closed(l, kind);
    if (no.length) return { ...base, subject: "", text: "", refusals: no, ready: false };
    const facts = JSON.parse(l.facts_json) as Fact[];
    const refusals = textRefusals(d.subject, d.text, { kind, lang: l.lang as Lang, contact: this.contactOf(l)!, sender: this.o.sender, known: `${knownWords(facts)}\n${l.company}` });
    return { ...base, subject: d.subject, text: d.text, refusals, ready: refusals.length === 0 };
  }

  private async edit(a: Extract<GrowthAction, { action: "edit" }>): Promise<Record<string, unknown>> {
    const l = this.lead(a.id), d = await this.draftView(l);
    if (!d || d.rev !== a.rev) throw new Refused(409, "This draft changed meanwhile: look again.");
    this.saveDraft(l.id, d.kind, { subject: a.subject.replace(/\s+/g, " ").trim(), text: a.text.replace(/\r\n?/g, "\n").trim() }, "owner", null);
    const now = await this.draftView(l);
    return { say: now?.ready ? "Kept. It passes every rule." : "Kept, but it breaks a rule: see below." };
  }

  private async sent(id: string, rev: number): Promise<Record<string, unknown>> {
    const l = this.lead(id), d = await this.draftView(l);
    if (!d || d.rev !== rev) throw new Refused(409, "This draft changed meanwhile: look again.");
    if (!d.ready) throw new Refused(409, d.refusals[0]!.why, { rule: d.refusals[0]!.rule, refusals: d.refusals });
    this.sql.exec("INSERT INTO growth_sent (lead_id, kind, channel, contact, subject, text, at) VALUES (?, ?, ?, ?, ?, ?, ?)", id, d.kind, l.channel!, l.contact!, d.subject, d.text, this.t());
    this.sql.exec("UPDATE growth_leads SET last_at = ? WHERE id = ?", this.t(), id);
    this.dropDraft(id);
    return { say: "Noted. The next step is theirs." };
  }

  /** They answered. Their words are read once, by code, for a request to stop; they are not kept and no model sees them. */
  private async replied(id: string, answer: string): Promise<Record<string, unknown>> {
    const l = this.lead(id);
    if (asksToStop(answer)) {
      await this.block(this.keysOf(l), "stop");
      return { stopped: true, say: "They asked to stop: erased, and Purser will not write to them again." };
    }
    if (!this.sentOf(id).length) throw new Refused(409, "Nothing was sent to them yet.");
    this.sql.exec("UPDATE growth_leads SET state = 'replied', last_at = ? WHERE id = ?", this.t(), id);
    this.dropDraft(id);
    return { say: "Write back yourself. No follow-up is made any more." };
  }
  private setState(id: string, state: Exclude<LeadState, "open" | "replied">): Record<string, unknown> {
    const l = this.lead(id), t = this.t();
    if (state === "finished" && !l.started_at) throw new Refused(409, "Mark the pilot as started first.");
    this.sql.exec("UPDATE growth_leads SET state = ?, last_at = ?, started_at = ?, finished_at = ? WHERE id = ?", state, t, state === "pilot" ? l.started_at ?? t : l.started_at, state === "finished" ? t : l.finished_at, id);
    this.dropDraft(id);
    return { say: { answered: "Noted: the next step is theirs.", pilot: "Pilot started.", finished: "Pilot finished.", closed: "Closed." }[state] };
  }

  // ── Content ──

  private async makeWeek(): Promise<Record<string, unknown>> {
    const monday = mondayOf(this.t());
    const recent = this.rows<{ theme: string }>("SELECT theme FROM growth_weeks WHERE monday < ? ORDER BY monday DESC LIMIT 3", monday).map((w) => w.theme);
    const r = await this.agent((ask) => askWeek(ask, recent));
    let words = "words" in r ? r.words : null;
    let note = words ? null : "unavailable" in r ? `${r.unavailable} Code made these.` : `The agent's words were refused (${"refused" in r ? r.refused : ""}). Code made these.`;
    let theme = THEMES.find((t) => t.id === words?.theme) ?? themeOfWeek(monday, recent);
    if (words && weekDrafts(theme, words, this.o.work).some((d) => contentRefusals(d).length)) { words = null; note = "The agent's drafts broke a rule. Code made these."; theme = themeOfWeek(monday, recent); }
    this.sql.exec("INSERT OR REPLACE INTO growth_weeks (monday, theme, words_json, made_by, why, posted_json) VALUES (?, ?, ?, ?, ?, '{}')", monday, theme.id, words ? JSON.stringify(words) : null, words ? "agent" : "code", note);
    return { say: "This week's drafts are ready to read." };
  }
  private weekView(): WeekView | null {
    const monday = mondayOf(this.t());
    const w = this.rows<{ theme: string; words_json: string | null; made_by: string; why: string | null; posted_json: string }>("SELECT * FROM growth_weeks WHERE monday = ?", monday)[0];
    const theme = w && THEMES.find((t) => t.id === w.theme);
    if (!w || !theme) return null;
    const posted = JSON.parse(w.posted_json) as Record<string, string>;
    const drafts: ContentDraft[] = weekDrafts(theme, w.words_json ? JSON.parse(w.words_json) as WeekWords : null, this.o.work).filter((d) => !contentRefusals(d).length);
    return { monday, made_by: w.made_by as WeekView["made_by"], note: w.why, drafts: drafts.map((d) => ({ ...d, posted_at: posted[d.kind] ?? null })) };
  }
  private posted(kind: ContentDraft["kind"]): Record<string, unknown> {
    const w = this.weekView();
    if (!w) throw new Refused(409, "Make this week's drafts first.");
    const all = Object.fromEntries(w.drafts.filter((d) => d.posted_at).map((d) => [d.kind, d.posted_at]));
    this.sql.exec("UPDATE growth_weeks SET posted_json = ? WHERE monday = ?", JSON.stringify({ ...all, [kind]: this.o.now().toISOString() }), w.monday);
    return { say: "Noted." };
  }

  // ── What the page shows ──

  private async leadView(l: LeadRow): Promise<LeadView> {
    const contact = this.contactOf(l), sent = this.sentOf(l.id), kind = l.state === "open" && l.fit !== "no_fit" ? nextKind(sent.length) : null;
    const from = kind && sent.length ? sent.at(-1)!.at + FOLLOW_UP_DAYS * DAY_MS : 0;
    const v = {
      id: l.id, company: l.company, host: l.host, url: l.url, read: l.source as LeadView["read"], lang: l.lang as Lang, fit: l.fit as Fit, decided_by: l.decided_by as LeadView["decided_by"],
      facts: JSON.parse(l.facts_json) as Fact[], ai_orders: l.ai_orders, contact, contact_refusals: contact ? contactRefusals(contact, l.host) : [], state: l.state as LeadState,
      sent: sent.map((s) => ({ kind: s.kind, at: new Date(s.at).toISOString() })),
      next: kind ? { kind, from: from > this.t() ? new Date(from).toISOString() : null } : null,
      draft: await this.draftView(l),
      delete_after: new Date(l.last_at + (sent.length ? KEEP_CONTACTED_DAYS : KEEP_UNTOUCHED_DAYS) * DAY_MS).toISOString(),
    };
    return { ...v, waits: waitsFor(v) };
  }

  private async state(): Promise<GrowthState> {
    this.prune();
    const leads: LeadView[] = [];
    for (const l of this.rows<LeadRow>("SELECT * FROM growth_leads ORDER BY last_at DESC, id")) leads.push(await this.leadView(l));
    const count = (col: "started_at" | "finished_at") => this.rows<{ n: number }>(`SELECT COUNT(*) AS n FROM growth_leads WHERE ${col} IS NOT NULL`)[0]!.n;
    const week = this.weekView(), why = this.agentsOff();
    return {
      agents: { on: why === null, why, spent_usd: Math.round(this.spentToday() * 1e4) / 1e4, budget_usd: GROWTH_DAILY_USD },
      sender: this.o.sender, about: PROFILE.criteria,
      brief: mondayBrief({ monday: mondayOf(this.t()), leads, week, requests: this.o.requests(), pilots: { started: count("started_at"), finished: count("finished_at") } }),
      leads, week, blocked: this.rows<{ n: number }>("SELECT COUNT(*) AS n FROM growth_blocked")[0]!.n,
    };
  }

  // ── A person's rights (./pilotDesk.ts subject) ──

  /** What the desk holds for one e-mail address: the company, where the address was found and every message sent there. */
  exportFor(email: string): Record<string, unknown>[] {
    return this.leadsAt(email).map((l) => ({
      company: l.company, website: l.host, address: l.contact, found: l.found, found_where: l.found_where, legal_form: l.legal_form, state: l.state, checked_at: new Date(l.created_at).toISOString(),
      messages: this.rows<{ subject: string; text: string; at: number }>("SELECT subject, text, at FROM growth_sent WHERE lead_id = ? ORDER BY at", l.id).map((m) => ({ subject: m.subject, text: m.text, sent_at: new Date(m.at).toISOString() })),
    }));
  }
  /** Erases every lead with that address; how many. The do-not-contact list is not touched: it holds no name to erase. */
  eraseFor(email: string): number {
    const mine = this.leadsAt(email);
    for (const l of mine) this.eraseLead(l.id);
    return mine.length;
  }
  private leadsAt(email: string): LeadRow[] {
    return this.rows<LeadRow>("SELECT * FROM growth_leads WHERE lower(contact) = lower(?) OR id IN (SELECT lead_id FROM growth_sent WHERE lower(contact) = lower(?))", email, email);
  }
}
