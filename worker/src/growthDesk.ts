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
// day, so that Purser remembers not to write (GDPR Art. 21(3)).
//
// Sealed at rest (./pilotSeal.ts, as the pilot requests' files and optional fields): everything of a company or a person
// is in one column, `sealed`, AES-256-GCM under a key of its own row. In the clear stay only what the clock and the counts
// need: a random id, where the conversation stands and dates. The do-not-contact hashes are sealed too, so a copy of the
// store cannot even be tested against a guess. A row that no longer opens (its key is gone) is never shown or written to;
// when one of the do-not-contact list does not open, nothing may be written to anyone. Without a usable PILOT_SEAL_KEY
// nothing of a company or a person is stored at all, and no page is read. While that key is rotated the hourly sweep
// seals the four tables again (resealPending), and countUnderPrevious says when the old one can go.
//
// Claude: off unless GROWTH_AGENTS is "on" and the Worker has its key; GROWTH_DAILY_USD a UTC day, kept aside before each
// call, one page at a time. Without it every step still works: the owner answers the profile's questions and code writes.

import { cappedText } from "../../src/lib/cappedBody.js";
import { GROWTH_PATH, GrowthAction, KEEP_CONTACTED_DAYS, KEEP_UNTOUCHED_DAYS, type DraftView, type GrowthState, type LeadState, type LeadView, type WeekView, type Brief } from "../../src/growth/api.js";
import { askFit, askOpening, askWeek, decideFit, knownWords, openFacts, pageForAgent, type Fact, type Fit, type GrowthAsk, type WeekWords } from "../../src/growth/agents.js";
import { mondayBrief, nextKind, waitsFor } from "../../src/growth/brief.js";
import { contentRefusals, mondayOf, themeOfWeek, weekDrafts, type ContentDraft, type MergedWork } from "../../src/growth/content.js";
import { tidy } from "../../src/growth/pageText.js";
import { PROFILE } from "../../src/growth/profile.js";
import { MAX_PAGE_CHARS, type PageReader } from "../../src/growth/readPage.js";
import { stopAsked, contactRefusals, FOLLOW_UP_DAYS, FREE_MAIL, mailDomain, textRefusals, timeRefusals, type Contact, type DraftKind, type Lang, type Refusal, type Sender } from "../../src/growth/rules.js";
import { THEMES } from "../../src/growth/themes.js";
import { firstMessage, followUp } from "../../src/growth/write.js";
import { publicPageUrl } from "../../src/lib/publicUrl.js";
import { claudeJson } from "../../src/try/claude.js";
import { parseLegalEntity } from "../../src/lib/legalEntity.js";
import { anthropicBaseUrl } from "../../src/lib/anthropicBase.js";
import { aiFetch, type AiChainEnv } from "../../src/lib/aiChain.js";
import { COMMON_HEADERS, isJsonType, type Sql } from "./core.js";
import type { PilotSealer, SealPlace } from "./pilotSeal.js";
import { countUnder, countUnderMissing, openRow, resealRows, sealRow, type SealedTable } from "./sealedRows.js";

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
  page: PageReader;
  sender: Sender;
  work: readonly MergedWork[];
}
interface Deps extends GrowthOptions { now: () => Date; log: (line: Record<string, unknown>) => void; requests: () => Brief["requests"]; sealer: PilotSealer }

/** What is sealed of a company: all that says who it is, what was read about it and where it is written to. */
interface LeadWords {
  company: string; host: string; url: string; source: LeadView["read"]; lang: Lang; fit: Fit; decided_by: LeadView["decided_by"]; facts: Fact[]; ai_orders: number;
  contact: Contact | null;
}
/** A company as the desk works with it: its words, opened, and the row they came from. */
interface Lead extends LeadWords { id: string; state: LeadState; created_at: number; last_at: number; started_at: number | null; finished_at: number | null; stored: string }
interface LeadRow { id: string; sealed: string; state: string; created_at: number; last_at: number; started_at: number | null; finished_at: number | null }
interface Draft { kind: DraftKind; rev: number; subject: string; text: string; made_by: DraftView["made_by"]; note: string | null }
export interface Sent { kind: DraftKind; at: number; channel: Contact["channel"]; contact: string; subject: string; text: string }

/** The sealed tables, and the row id each value is bound to (./pilotSeal.ts), as SQL. */
const SEALED = [
  { table: "growth_leads", ref: "id" },
  { table: "growth_drafts", ref: "lead_id || '/' || rev" },
  { table: "growth_sent", ref: "lead_id || '/' || kind" },
  { table: "growth_blocked", ref: "id" },
] as const satisfies readonly SealedTable[];
const NO_KEY = "Set PILOT_SEAL_KEY first. Leads are stored only sealed.";
/** What still works without that key: it stores nothing of a company or a person. */
const WITHOUT_KEY: ReadonlySet<GrowthAction["action"]> = new Set(["erase", "week", "posted"]);

const GONE = "that company is not on the desk any more";

/** A refusal the owner reads: its status and its words. */
export class Refused extends Error { constructor(readonly status: number, message: string, readonly extra: Record<string, unknown> = {}) { super(message); } }

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...COMMON_HEADERS, "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });
/** Eight of 32 letters and digits, five bits each: every one as likely as the next. */
export const newId = (kind = "GL"): string => { const abc = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; return `${kind}-${[...crypto.getRandomValues(new Uint8Array(8))].map((b) => abc[b & 31]).join("")}`; };
const sha256 = async (s: string): Promise<string> => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)))].map((b) => b.toString(16).padStart(2, "0")).join("");

/** What stands on the do-not-contact list for a contact: the address, and the company's domain (never a free mailbox's). */
function blockKeys(contact: string | null, host: string | null): string[] {
  const c = contact?.trim().toLowerCase() ?? "", keys: string[] = [];
  if (c) keys.push(`address:${c}`);
  if (c.includes("@") && !FREE_MAIL.test(mailDomain(c))) keys.push(`site:${mailDomain(c)}`);
  if (host) keys.push(`site:${host}`);
  return [...new Set(keys)];
}
const contactKeys = (addresses: readonly string[], host: string | null): string[] => [...new Set([...(host ? blockKeys(null, host) : []), ...addresses.flatMap((a) => blockKeys(a, null))])];
/** Every key a contact is stopped by: its own, and those of the domains above its own (shop.bakker.example, bakker.example). */
const stoppedBy = (keys: readonly string[]): string[] => [...new Set(keys.flatMap((k) => {
  if (!k.startsWith("site:")) return [k];
  const labels = k.slice(5).split(".");
  return labels.slice(0, -1).map((_, i) => `site:${labels.slice(i).join(".")}`);
}))];

const stopHash = (key: string): Promise<string> => sha256(`purser/do-not-contact/v1:${key}`);
const DRAFT_CHANGED = "This draft changed meanwhile: look again.";
const LIST_UNREADABLE = "Your do-not-contact list cannot be read with this Worker's key, so nothing may be written to anyone.";

export class GrowthDesk {
  /** One page is read, or one agent asked, at a time. */
  private busy = false;
  /** The do-not-contact list's hashes already opened, by their stored form: each is opened once. */
  private readonly opened = new Map<string, string>();
  /** Counts what is put on that list, so that a check that was under way sees it. */
  private grown = 0;

  constructor(private readonly sql: Sql, private readonly o: Deps) {
    sql.exec("CREATE TABLE IF NOT EXISTS growth_leads (id TEXT PRIMARY KEY, sealed TEXT NOT NULL, state TEXT NOT NULL, created_at INTEGER NOT NULL, last_at INTEGER NOT NULL, started_at INTEGER, finished_at INTEGER)");
    sql.exec("CREATE TABLE IF NOT EXISTS growth_drafts (lead_id TEXT PRIMARY KEY, kind TEXT NOT NULL, rev INTEGER NOT NULL, sealed TEXT NOT NULL)");
    sql.exec("CREATE TABLE IF NOT EXISTS growth_sent (lead_id TEXT NOT NULL, kind TEXT NOT NULL, sealed TEXT NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (lead_id, kind))");
    // The do-not-contact list: hashes only, sealed, so what stays after a stop is what is needed to remember it.
    sql.exec("CREATE TABLE IF NOT EXISTS growth_blocked (id TEXT PRIMARY KEY, sealed TEXT NOT NULL, why TEXT NOT NULL, at INTEGER NOT NULL)");
    sql.exec("CREATE TABLE IF NOT EXISTS growth_weeks (monday TEXT PRIMARY KEY, theme TEXT NOT NULL, words_json TEXT, made_by TEXT NOT NULL, why TEXT, posted_json TEXT NOT NULL)");
    sql.exec("CREATE TABLE IF NOT EXISTS growth_spend (day TEXT PRIMARY KEY, usd REAL NOT NULL)");
  }

  private rows<T>(q: string, ...b: (string | number | null)[]): T[] { return this.sql.exec(q, ...b).toArray() as T[]; }

  // ── Sealed rows ──

  private seal(v: unknown, table: SealPlace["table"], ref: string): Promise<string> { return sealRow(this.o.sealer, v, table, ref); }
  private open<T>(stored: string, table: SealPlace["table"], ref: string): Promise<T | null> { return openRow<T>(this.o.sealer, stored, table, ref); }
  private async openLead(r: LeadRow): Promise<Lead | null> {
    const words = await this.open<LeadWords>(r.sealed, "growth_leads", r.id);
    return words && { ...words, id: r.id, state: r.state as LeadState, created_at: r.created_at, last_at: r.last_at, started_at: r.started_at, finished_at: r.finished_at, stored: r.sealed };
  }
  /** Every company that opens, the last touched first, and how many do not. */
  private async leads(): Promise<{ leads: Lead[]; unreadable: number }> {
    const rows = this.rows<LeadRow>("SELECT * FROM growth_leads ORDER BY last_at DESC, id");
    const leads = (await Promise.all(rows.map((r) => this.openLead(r)))).filter((l) => l !== null);
    return { leads, unreadable: rows.length - leads.length };
  }
  /** Writes a company's changed words over the ones that were read; refused when they changed or went in between. */
  private async saveLead(l: Lead, change: Partial<LeadWords>, first: () => Promise<void> = async () => {}): Promise<void> {
    const w: LeadWords = { company: l.company, host: l.host, url: l.url, source: l.source, lang: l.lang, fit: l.fit, decided_by: l.decided_by, facts: l.facts, ai_orders: l.ai_orders, contact: l.contact, ...change };
    const sealed = await this.seal(w, "growth_leads", l.id);
    await first();
    this.unchanged(l);
    this.sql.exec("UPDATE growth_leads SET sealed = ?, last_at = ? WHERE id = ?", sealed, this.t(), l.id);
  }
  /** Asked right before a write, with nothing awaited in between: the company is still there, as it was read. */
  private unchanged(l: Lead): void {
    const now = this.rows<{ sealed: string }>("SELECT sealed FROM growth_leads WHERE id = ?", l.id)[0];
    if (!now) throw new Refused(404, GONE);
    if (now.sealed !== l.stored) throw new Refused(409, "This company changed meanwhile: look again.");
  }

  /**
   * For the pilot desk's hourly sweep (./pilotDesk.ts sealPending) while PILOT_SEAL_KEY is rotated (./sealedRows.ts).
   * Nothing is touched while the desk is on a company: that work would then be refused.
   */
  async resealPending(limit: number): Promise<{ rows: number; failed: number }> {
    if (this.busy) return { rows: 0, failed: 0 };
    return resealRows(this.sql, this.o.sealer, SEALED, limit, (table, error) => this.o.log({ level: "warn", event: "growth_seal_sweep_failed", table, error }));
  }
  /** How many rows only the previous key opens (./pilotDesk.ts sealStatus): above 0, that key must stay. */
  countUnderPrevious(previous: string): number { return countUnder(this.sql, SEALED, previous); }

  /** How many rows neither key opens: sealed under one this Worker no longer has. */
  countUnderMissing(ids: { current: string | null; previous: string | null }): number { return countUnderMissing(this.sql, SEALED, ids); }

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
    const raw = await cappedText(req, 4 * MAX_BODY);
    if (raw === null || raw.length > MAX_BODY) return json(413, { error: "that is too much text: paste less of the page" });
    let body: unknown;
    try { body = JSON.parse(raw); } catch { return json(400, { error: "not JSON" }); }
    const a = GrowthAction.safeParse(body);
    if (!a.success) return json(400, { error: "something is missing or too long: check the fields" });
    try {
      // Before anything is read, asked or written.
      if (!this.o.sealer.on && !WITHOUT_KEY.has(a.data.action)) throw new Refused(409, NO_KEY, { code: "seal_key_missing" });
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
      case "decide": await this.saveLead(await this.lead(a.id), { fit: a.fit, decided_by: "owner" }); if (a.fit === "no_fit") this.dropDraft(a.id); return { say: a.fit === "fit" ? "Marked as a fit." : "Marked as no fit." };
      case "contact": return this.contact(a);
      case "write": return this.alone(() => this.write(a.id));
      case "edit": return this.edit(a);
      case "sent": return this.sent(a.id, a.rev);
      case "replied": return this.replied(a.id, a.answer ?? "", a.stop);
      case "state": return this.setState(a.id, a.state);
      case "stop": await this.block(await this.keysOf(await this.lead(a.id)), "stop"); return { stopped: true, say: "Erased. Purser will not write to them again." };
      case "erase": if (!this.rows("SELECT id FROM growth_leads WHERE id = ?", a.id).length) throw new Refused(404, GONE); this.eraseLead(a.id); return { say: "Erased." };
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
  private async lead(id: string): Promise<Lead> {
    const r = this.rows<LeadRow>("SELECT * FROM growth_leads WHERE id = ?", id)[0], l = r && await this.openLead(r);
    if (!r) throw new Refused(404, GONE);
    if (!l) throw new Refused(409, "This company was stored under another key and cannot be read.");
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
  /** The list's hashes; `whole` is false when one of them does not open, and then nobody may be written to. */
  private async stops(): Promise<{ hashes: Map<string, string>; whole: boolean }> {
    const hashes = new Map<string, string>();
    let whole = true;
    for (const b of this.rows<{ id: string; sealed: string }>("SELECT id, sealed FROM growth_blocked")) {
      const h = this.opened.get(b.sealed) ?? await this.open<string>(b.sealed, "growth_blocked", b.id);
      if (h === null) { whole = false; continue; }
      this.opened.set(b.sealed, h);
      hashes.set(h, b.id);
    }
    return { hashes, whole };
  }
  private async hit(keys: readonly string[], hashes: ReadonlyMap<string, string>): Promise<boolean> {
    for (const k of stoppedBy(keys)) if (hashes.has(await stopHash(k))) return true;
    return false;
  }
  /** Whether one of the keys is on the list, and whether the list could be read whole; asked again when it grew meanwhile. */
  private async onList(keys: readonly string[]): Promise<{ stopped: boolean; whole: boolean }> {
    for (;;) {
      const grown = this.grown, { hashes, whole } = await this.stops(), stopped = await this.hit(keys, hashes);
      if (grown === this.grown) return { stopped, whole };
    }
  }
  /** Whether they are on the list. A list that cannot be read whole refuses, whoever is asked about. */
  private async blocked(keys: readonly string[]): Promise<boolean> {
    const { stopped, whole } = await this.onList(keys);
    if (stopped) return true;
    if (!whole) throw new Refused(409, LIST_UNREADABLE, { rule: "Do 4" });
    return false;
  }
  /** Puts the keys on the list and erases every lead they stop; how many went. */
  private async block(keys: readonly string[], why: "stop" | "owner"): Promise<number> {
    const { hashes } = await this.stops();
    for (const k of keys) {
      const h = await stopHash(k);
      if (hashes.has(h)) continue;
      const id = newId("NC"), sealed = await this.seal(h, "growth_blocked", id);
      this.sql.exec("INSERT INTO growth_blocked (id, sealed, why, at) VALUES (?, ?, ?, ?)", id, sealed, why, this.t());
      this.grown++;
      hashes.set(h, id);
    }
    let n = 0;
    for (const l of (await this.leads()).leads) if (await this.hit(await this.keysOf(l), hashes)) { this.eraseLead(l.id); n++; }
    return n;
  }
  /** Every address this lead was or would be written at, and its site. */
  private async keysOf(l: Lead): Promise<string[]> {
    return [...new Set([l.contact?.address ?? null, ...(await this.sentOf(l.id)).map((s) => s.contact)].flatMap((c) => blockKeys(c, l.host)))];
  }
  private async refuseBlocked(contact: string | null, host: string): Promise<void> {
    if (await this.blocked(blockKeys(contact, host))) throw new Refused(409, "They are on your do-not-contact list: they asked Purser to stop, or you put them there. Nothing is written.", { rule: "Do 4", blocked: true });
  }

  // ── The agents' budget ──

  /** What the desk's agents spent, per UTC day, and the cap of a day. */
  spent(): { days: { day: string; usd: number }[]; cap: number } { return { days: this.rows<{ day: string; usd: number }>("SELECT day, usd FROM growth_spend"), cap: GROWTH_DAILY_USD }; }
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
      const here = (await this.leads()).leads.find((l) => l.host === site.host);
      if (here) throw new Refused(409, "That company is already on the desk.", { lead: here.id });
    };
    await free();
    let text: string, url = site.url;
    const source = a.pasted?.trim() ? "pasted" : "site";
    if (source === "pasted") text = tidy(a.pasted!).slice(0, MAX_PAGE_CHARS);
    else {
      const page = await this.o.page(site.url);
      if (!page.ok) throw new Refused(422, `Not read: ${page.why}.`);
      text = page.text; url = page.url;
    }
    const seen = pageForAgent(text), from = source === "pasted" ? "the text you pasted" : url;
    const r = await this.agent((ask) => askFit(ask, seen.text, from));
    const read = "facts" in r ? r.facts : null, facts = read ?? openFacts(from);
    const id = newId();
    const sealed = await this.seal({ company: tidy(a.company).replace(/\n/g, " "), host: site.host, url, source, lang: a.lang, fit: decideFit(facts), decided_by: read ? "agent" : "none", facts, ai_orders: seen.removed, contact: null } satisfies LeadWords, "growth_leads", id);
    // Read again after the wait: a stop or an erase that came in between stands.
    await free();
    const t = this.t();
    this.sql.exec("INSERT INTO growth_leads (id, sealed, state, created_at, last_at) VALUES (?, ?, 'open', ?, ?)", id, sealed, t, t);
    return { lead: id, say: "unavailable" in r ? `${r.unavailable} Read the page yourself and decide.` : "Checked." };
  }

  // ── The contact and the messages ──

  private async contact(a: Extract<GrowthAction, { action: "contact" }>): Promise<Record<string, unknown>> {
    const l = await this.lead(a.id);
    const contact: Contact = { channel: a.channel, address: a.channel === "email" ? a.address.toLowerCase() : a.address, found: a.found, found_where: a.found_where, legal_form: a.legal_form, quote: a.quote };
    await this.saveLead(l, { contact, lang: a.lang }, () => this.refuseBlocked(contact.address, l.host));
    // A draft written for another contact names the wrong source: it goes.
    this.dropDraft(l.id);
    return { say: contactRefusals(contact, l.host).length ? "Kept, but Purser may not write there yet." : "Kept." };
  }
  private sentAt(id: string): { kind: DraftKind; at: number }[] { return this.rows<{ kind: DraftKind; at: number }>("SELECT kind, at FROM growth_sent WHERE lead_id = ? ORDER BY at", id); }
  private async sentOf(id: string): Promise<Sent[]> {
    const rows = this.rows<{ kind: DraftKind; at: number; sealed: string }>("SELECT kind, at, sealed FROM growth_sent WHERE lead_id = ? ORDER BY at", id);
    const all = await Promise.all(rows.map(async (r) => { const w = await this.open<Omit<Sent, "kind" | "at">>(r.sealed, "growth_sent", `${id}/${r.kind}`); return w && { ...w, kind: r.kind, at: r.at }; }));
    return all.filter((s) => s !== null);
  }
  /** Why no message may go to this lead now, whatever its words are; checked before a draft is made, shown or sent. */
  private async closed(l: Lead, kind: DraftKind): Promise<Refusal[]> {
    const { stopped, whole } = await this.onList(blockKeys(l.contact?.address ?? null, l.host));
    if (stopped) return timeRefusals(kind, [], { stopped: true, replied: false }, this.t());
    if (!whole) return [{ rule: "Do 4", why: LIST_UNREADABLE }];
    if (l.fit !== "fit") return [{ rule: "Do 1", why: "Only to a company that fits: decide that first." }];
    if (l.state === "closed" || l.state === "finished" || l.state === "pilot") return [{ rule: "Don't 4", why: "This conversation is not open." }];
    return [...contactRefusals(l.contact, l.host), ...timeRefusals(kind, this.sentAt(l.id).map((s) => s.at), { stopped: false, replied: l.state !== "open" }, this.t())];
  }

  private async write(id: string): Promise<Record<string, unknown>> {
    const l = await this.lead(id), sent = this.sentAt(id), kind = nextKind(sent.length);
    if (!kind) throw new Refused(409, "Two follow-ups are the most. Leave it here.", { rule: "Don't 4" });
    const no = await this.closed(l, kind);
    if (no.length) throw new Refused(409, no[0]!.why, { rule: no[0]!.rule, refusals: no });
    const contact = l.contact!, { lang, facts } = l, sender = this.o.sender;
    if (kind !== "first") {
      await this.saveDraft(l, { kind, ...followUp({ company: l.company, kind, firstSentAt: sent[0]!.at, sender, lang }), made_by: "code", note: null });
      return { say: "The follow-up is ready to read." };
    }
    const r = await this.agent((ask) => askOpening(ask, l.company, facts, lang));
    const opening = "opening" in r ? r.opening : null;
    const note = opening ? null : "unavailable" in r ? `${r.unavailable} Code wrote this one.` : `The agent's words were refused (${"refused" in r ? r.refused : ""}). Code wrote this one.`;
    await this.saveDraft(l, { kind, ...firstMessage({ company: l.company, host: l.host, facts, opening, contact, sender, lang }), made_by: opening ? "agent" : "code", note });
    return { say: "The message is ready to read." };
  }
  private draftRev(id: string): number { return this.rows<{ rev: number }>("SELECT rev FROM growth_drafts WHERE lead_id = ?", id)[0]?.rev ?? 0; }
  /**
   * Keeps a draft for the company as it was read. Sealed first; then, as the last thing before the write, everything is
   * asked again: erased, stopped or changed while an agent wrote or a key was made, nothing is kept.
   */
  private async saveDraft(l: Lead, d: Omit<Draft, "rev">): Promise<void> {
    const was = this.draftRev(l.id), rev = was + 1;
    const sealed = await this.seal({ subject: d.subject, text: d.text, made_by: d.made_by, note: d.note }, "growth_drafts", `${l.id}/${rev}`);
    const state = this.rows<{ state: LeadState }>("SELECT state FROM growth_leads WHERE id = ?", l.id)[0]?.state ?? l.state;
    const no = await this.closed({ ...l, state }, d.kind);
    this.unchanged(l);
    if (no.length) throw new Refused(409, no[0]!.why, { rule: no[0]!.rule, refusals: no });
    if (this.draftRev(l.id) !== was) throw new Refused(409, DRAFT_CHANGED);
    this.sql.exec("INSERT OR REPLACE INTO growth_drafts (lead_id, kind, rev, sealed) VALUES (?, ?, ?, ?)", l.id, d.kind, rev, sealed);
  }

  /**
   * The draft as the owner may see it. The do-not-contact list and the contact's own rules are read first: when one
   * refuses, the words are not given at all. Then the words are checked; a refused draft can be changed, never copied.
   */
  private async draftView(l: Lead): Promise<DraftView | null> {
    const r = this.rows<{ kind: DraftKind; rev: number; sealed: string }>("SELECT kind, rev, sealed FROM growth_drafts WHERE lead_id = ?", l.id)[0];
    const w = r && await this.open<Omit<Draft, "kind" | "rev">>(r.sealed, "growth_drafts", `${l.id}/${r.rev}`);
    if (!r || !w) return null;
    const base = { kind: r.kind, rev: r.rev, made_by: w.made_by, note: w.note };
    const no: Refusal[] = this.o.sealer.on ? await this.closed(l, r.kind) : [{ rule: "Seal", why: NO_KEY }];
    if (no.length) return { ...base, subject: "", text: "", refusals: no, ready: false };
    const refusals = textRefusals(w.subject, w.text, { kind: r.kind, lang: l.lang, contact: l.contact!, sender: this.o.sender, known: `${knownWords(l.facts)}\n${l.company}` });
    return { ...base, subject: w.subject, text: w.text, refusals, ready: refusals.length === 0 };
  }

  private async edit(a: Extract<GrowthAction, { action: "edit" }>): Promise<Record<string, unknown>> {
    const l = await this.lead(a.id), d = await this.draftView(l);
    if (!d || d.rev !== a.rev) throw new Refused(409, DRAFT_CHANGED);
    await this.saveDraft(l, { kind: d.kind, subject: a.subject.replace(/\s+/g, " ").trim(), text: a.text.replace(/\r\n?/g, "\n").trim(), made_by: "owner", note: null });
    const now = await this.draftView(l);
    return { say: now?.ready ? "Kept. It passes every rule." : "Kept, but it breaks a rule: see below." };
  }

  private async sent(id: string, rev: number): Promise<Record<string, unknown>> {
    const l = await this.lead(id), d = await this.draftView(l);
    if (!d || d.rev !== rev) throw new Refused(409, DRAFT_CHANGED);
    if (!d.ready) throw new Refused(409, d.refusals[0]!.why, { rule: d.refusals[0]!.rule, refusals: d.refusals });
    const sealed = await this.seal({ channel: l.contact!.channel, contact: l.contact!.address, subject: d.subject, text: d.text } satisfies Omit<Sent, "kind" | "at">, "growth_sent", `${id}/${d.kind}`);
    this.unchanged(l);
    if (this.draftRev(id) !== rev) throw new Refused(409, DRAFT_CHANGED);
    this.sql.exec("INSERT INTO growth_sent (lead_id, kind, sealed, at) VALUES (?, ?, ?, ?)", id, d.kind, sealed, this.t());
    this.sql.exec("UPDATE growth_leads SET last_at = ? WHERE id = ?", this.t(), id);
    this.dropDraft(id);
    return { say: "Noted. The next step is theirs." };
  }

  /** They answered. Their words are read once, by code, for a request to stop; they are not kept and no model sees them.
   *  A line that may ask it changes nothing yet: the owner says which it is (`stop`). */
  private async replied(id: string, answer: string, stop: boolean | undefined): Promise<Record<string, unknown>> {
    const l = await this.lead(id);
    const line = stop === undefined ? stopAsked(answer) : null;
    if (line !== null) return { ask_stop: line, say: "Did they ask to stop? Nothing is changed yet." };
    if (stop) {
      await this.block(await this.keysOf(l), "stop");
      return { stopped: true, say: "They asked to stop: erased, and Purser will not write to them again." };
    }
    if (!this.sentAt(id).length) throw new Refused(409, "Nothing was sent to them yet.");
    this.sql.exec("UPDATE growth_leads SET state = 'replied', last_at = ? WHERE id = ?", this.t(), id);
    this.dropDraft(id);
    return { say: "Write back yourself. No follow-up is made any more." };
  }
  private async setState(id: string, state: Exclude<LeadState, "open" | "replied">): Promise<Record<string, unknown>> {
    const l = await this.lead(id), t = this.t();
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

  private async leadView(l: Lead): Promise<LeadView> {
    const sent = this.sentAt(l.id), kind = l.state === "open" && l.fit !== "no_fit" ? nextKind(sent.length) : null;
    const from = kind && sent.length ? sent.at(-1)!.at + FOLLOW_UP_DAYS * DAY_MS : 0;
    const v = {
      id: l.id, company: l.company, host: l.host, url: l.url, read: l.source, lang: l.lang, fit: l.fit, decided_by: l.decided_by,
      facts: l.facts, ai_orders: l.ai_orders, contact: l.contact, contact_refusals: l.contact ? contactRefusals(l.contact, l.host) : [], state: l.state,
      sent: sent.map((s) => ({ kind: s.kind, at: new Date(s.at).toISOString() })),
      next: kind ? { kind, from: from > this.t() ? new Date(from).toISOString() : null } : null,
      draft: await this.draftView(l),
      delete_after: new Date(l.last_at + (sent.length ? KEEP_CONTACTED_DAYS : KEEP_UNTOUCHED_DAYS) * DAY_MS).toISOString(),
    };
    return { ...v, waits: waitsFor(v) };
  }

  private async state(): Promise<GrowthState> {
    this.prune();
    const held = await this.leads(), leads: LeadView[] = [];
    for (const l of held.leads) leads.push(await this.leadView(l));
    const count = (col: "started_at" | "finished_at") => this.rows<{ n: number }>(`SELECT COUNT(*) AS n FROM growth_leads WHERE ${col} IS NOT NULL`)[0]!.n;
    const week = this.weekView(), why = this.agentsOff();
    return {
      agents: { on: why === null, why, spent_usd: Math.round(this.spentToday() * 1e4) / 1e4, budget_usd: GROWTH_DAILY_USD },
      sender: this.o.sender, about: PROFILE.criteria,
      brief: mondayBrief({ monday: mondayOf(this.t()), leads, week, requests: this.o.requests(), pilots: { started: count("started_at"), finished: count("finished_at") } }),
      seal_key_missing: !this.o.sealer.on, leads, unreadable: held.unreadable, week, blocked: this.rows<{ n: number }>("SELECT COUNT(*) AS n FROM growth_blocked")[0]!.n,
    };
  }

  // ── The company's records (./crmDesk.ts): the leads stay here, a record links them ──

  /** Every lead that opens, as the desk shows it, with the messages that went out. */
  async forRecords(): Promise<{ lead: LeadView; sent: Sent[]; created_at: number; started_at: number | null; finished_at: number | null; last_at: number }[]> {
    this.prune();
    return Promise.all((await this.leads()).leads.map(async (l) => ({ lead: await this.leadView(l), sent: await this.sentOf(l.id), created_at: l.created_at, started_at: l.started_at, finished_at: l.finished_at, last_at: l.last_at })));
  }
  /** They answered or called: no follow-up is made any more, and the term starts again. */
  noteAnswer(id: string, waits: boolean): void {
    this.sql.exec("UPDATE growth_leads SET state = CASE WHEN state IN ('open', 'replied', 'answered') THEN ? ELSE state END, last_at = ? WHERE id = ?", waits ? "replied" : "answered", this.t(), id);
    this.dropDraft(id);
  }
  /** Where the conversation stands, as the owner set it on the record. */
  async noteState(id: string, state: "pilot" | "finished" | "closed"): Promise<void> { await this.setState(id, state); }
  /** Whether one of these addresses, or the company's site, is on the do-not-contact list; refuses while it cannot be read. */
  async isStopped(addresses: readonly string[], host: string | null): Promise<boolean> { return this.blocked(contactKeys(addresses, host)); }
  /** Puts them on the do-not-contact list, as a fingerprint only, and erases the leads it stops. */
  async stopAll(addresses: readonly string[], host: string | null): Promise<void> { await this.block(contactKeys(addresses, host), "stop"); }
  forget(id: string): void { this.eraseLead(id); }

  // ── A person's rights (./pilotDesk.ts subject) ──

  /** What the desk holds for one e-mail address: the company, where the address was found and every message sent there. */
  async exportFor(email: string): Promise<{ outreach: Record<string, unknown>[]; outreach_unreadable?: number }> {
    const { mine, unreadable } = await this.leadsAt(email);
    const outreach = mine.map(({ l, sent }) => ({
      company: l.company, website: l.host, address: l.contact?.address ?? null, found: l.contact?.found ?? null, found_where: l.contact?.found_where ?? null, legal_form: l.contact?.legal_form ?? null, asks_for_offers: l.contact?.quote ?? null, state: l.state, checked_at: new Date(l.created_at).toISOString(),
      messages: sent.map((m) => ({ address: m.contact, subject: m.subject, text: m.text, sent_at: new Date(m.at).toISOString() })),
    }));
    return { outreach, ...unreadable };
  }
  /** Erases every lead with that address; how many. The do-not-contact list is not touched: it holds no name to erase. */
  async eraseFor(email: string): Promise<{ outreach: number; outreach_unreadable?: number }> {
    const { mine, unreadable } = await this.leadsAt(email);
    for (const { l } of mine) this.eraseLead(l.id);
    return { outreach: mine.length, ...unreadable };
  }
  /** The leads an address belongs to; and, so that an answer never claims more than was read, how many rows did not open. */
  private async leadsAt(email: string): Promise<{ mine: { l: Lead; sent: Sent[] }[]; unreadable: { outreach_unreadable?: number } }> {
    const held = await this.leads(), at = email.trim().toLowerCase(), mine: { l: Lead; sent: Sent[] }[] = [];
    for (const l of held.leads) {
      const sent = await this.sentOf(l.id);
      if ([l.contact?.address, ...sent.map((s) => s.contact)].some((c) => c?.toLowerCase() === at)) mine.push({ l, sent });
    }
    return { mine, unreadable: held.unreadable ? { outreach_unreadable: held.unreadable } : {} };
  }
}
