// The company desk (22 Dec 2026, src/company/api.ts): Today, behind the pilot desk's own key check (./pilotDesk.ts), in
// the same Durable Object. The agents without a model run here: Watch looks every hour (the cron's pilotPrune) and when the
// owner asks; Deadlines reads the list the build carries (docs/evidence/company-deadlines.json). The desk hands over items
// and drafts; it sends, posts, pays, approves, deletes and sets nothing.
//
// Stored: what Watch last read (company_watch: public facts and alarm names, nothing of a person) and what the owner put
// off (company_later: an item's id and the moment it comes back). No log line holds an item's words.
import { cappedText } from "../../src/lib/cappedBody.js";
import { COMPANY_PATH, CompanyAction, type CompanyState, type Deadline, type Item, type WatchReport } from "../../src/company/api.js";
import { morningDue, morningWords, opening } from "../../src/company/chief.js";
import { costItems, costs, type CostsInput, type Ledger } from "../../src/company/costs.js";
import { dueItems } from "../../src/company/deadlines.js";
import { setupRows, type OldKey } from "../../src/company/setup.js";
import { laterUntil, today } from "../../src/company/today.js";
import { ALARM_ITEMS, alarmItems, listMissing, watch, watchSilent, type Alarm, type FailedRun, type MainCommit, type Settings, type WatchInput } from "../../src/company/watch.js";
import { readCertificateEnds, readDomainEnds, readFailedRuns, readMain, readSites, type Get } from "../../src/company/watchReads.js";
import { DAY_MS, dayOf } from "../../src/company/when.js";
import { COMMON_HEADERS, isJsonType, type Sql } from "./core.js";
import { Refused } from "./growthDesk.js";
import type { SupportDesk } from "./supportDesk.js";

const HOUR_MS = 3_600_000, MAX_BODY = 30_000, INBOX_URL = "https://purseragent.com/inbox";
/** The slow readings (GitHub, the registers) are kept this long; a register that did not answer is asked again sooner. */
const SLOW_MS = 6 * HOUR_MS, KEEP_MS = 3 * DAY_MS, LOOK_AGAIN_MS = 60_000;

export interface CompanyOptions {
  get: Get;
  /** This Worker's five-minute probes, asked of the "uptime" instance. */
  uptime: () => Promise<WatchInput["uptime"]>;
  /** The same instance's alarms that stand now, and the owner's "I saw it"; without them Today shows those of the last look. */
  alarms?: () => Promise<Alarm[]>;
  seen?: (ids: string[]) => Promise<boolean>;
  /** What the site's live demo spent on Claude, per UTC day, and its cap; asked of its own instance. */
  demoSpend?: () => Promise<{ days: Ledger; cap: number }>;
  /** What the box for a visitor's task spent (./try.ts), the same way. */
  trySpend?: () => Promise<{ days: Ledger; cap: number }>;
  settings: Settings;
  /** GITHUB_READ_TOKEN, optional: for api.github.com only. */
  githubToken?: string;
  deadlines: readonly Deadline[];
}
interface Slow { at: number; main: MainCommit[] | null; failed: FailedRun[] | null; failed_at: number; domain: string | null; domain_at: number; certificate: string | null; certificate_at: number; list_missing?: WatchInput["listMissingSince"] }

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ...COMMON_HEADERS, "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });

export class CompanyDesk {
  private looking: Promise<void> | null = null;

  /** `more`: the items of the agents that read the company's records (./crmDesk.ts). */
  constructor(private readonly sql: Sql, private readonly o: CompanyOptions & { now: () => Date; log: (l: Record<string, unknown>) => void; more: () => Promise<Item[]>; support: SupportDesk | null; names: () => Promise<string[]>; growthSpend: () => { days: Ledger; cap: number }; seal: () => Promise<{ on: boolean; previous_key: OldKey | null }>; push: ((subject: string, text: string, id: string) => Promise<boolean>) | null }) {
    sql.exec("CREATE TABLE IF NOT EXISTS company_watch (id INTEGER PRIMARY KEY CHECK (id = 1), at INTEGER NOT NULL, report TEXT NOT NULL, slow TEXT NOT NULL)");
    sql.exec("CREATE TABLE IF NOT EXISTS company_later (id TEXT PRIMARY KEY, until INTEGER NOT NULL)");
    sql.exec("CREATE TABLE IF NOT EXISTS company_morning (id INTEGER PRIMARY KEY CHECK (id = 1), off INTEGER NOT NULL, sent_day TEXT)");
  }

  private stored(): { at: number; report: WatchReport; slow: Slow } | null {
    const r = this.sql.exec("SELECT at, report, slow FROM company_watch WHERE id = 1").toArray()[0] as { at: number; report: string; slow: string } | undefined;
    return r ? { at: r.at, report: JSON.parse(r.report) as WatchReport, slow: JSON.parse(r.slow) as Slow } : null;
  }

  /** One look, by the hourly cron or the owner; two at once are one. Never throws: a look that failed leaves the last one, and its age is on Today. */
  look(): Promise<void> {
    return (this.looking ??= this.readAll().catch((e: unknown) => this.o.log({ level: "error", event: "company_watch_failed", error: e instanceof Error ? e.name : "Error" })).finally(() => { this.looking = null; }));
  }
  private async readAll(): Promise<void> {
    const now = this.o.now().getTime(), was = this.stored()?.slow ?? null, get = this.o.get, slowly = !was || now - was.at >= SLOW_MS;
    const [sites, uptime, main, failed, domain, certificate] = await Promise.all([
      readSites(get), this.o.uptime().catch(() => null),
      readMain(get), slowly || !was.failed ? readFailedRuns(get, now, this.o.githubToken) : was.failed,
      slowly || !was.domain ? readDomainEnds(get) : was.domain, slowly || !was.certificate ? readCertificateEnds(get) : was.certificate,
    ]);
    // A reading that did not answer this time stands as it was for three days, then it is unknown.
    const keep = <T>(fresh: T | null, old: T | null | undefined, at: number | undefined): { v: T | null; at: number } => (fresh !== null ? { v: fresh, at: now } : old != null && at !== undefined && now - at < KEEP_MS ? { v: old, at } : { v: null, at: now });
    const f = keep(failed, was?.failed, was?.failed_at), d = keep(domain, was?.domain, was?.domain_at), c = keep(certificate, was?.certificate, was?.certificate_at);
    const list_missing = listMissing(sites, was?.list_missing, now);
    const slow: Slow = { at: slowly ? now : was.at, main, failed: f.v, failed_at: f.at, domain: d.v, domain_at: d.at, certificate: c.v, certificate_at: c.at, list_missing };
    const report = watch({ now, sites, uptime, main, failed: f.v, domainEnds: d.v, certificateEnds: c.v, listMissingSince: list_missing, settings: this.o.settings });
    this.sql.exec("INSERT INTO company_watch (id, at, report, slow) VALUES (1, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET at = excluded.at, report = excluded.report, slow = excluded.slow", now, JSON.stringify(report), JSON.stringify(slow));
    this.o.log({ level: "info", event: "company_watch", wrong: report.checks.filter((x) => x.state === "bad").length, unknown: report.checks.filter((x) => x.state === "unknown").length });
  }

  private async money(): Promise<CostsInput> {
    const read = async (ask?: () => Promise<{ days: Ledger; cap: number }>) => (await ask?.().catch(() => null)) ?? { days: null, cap: 0 };
    const [demo, tries] = await Promise.all([read(this.o.demoSpend), read(this.o.trySpend)]), own = this.o.growthSpend();
    return { now: this.o.now().getTime(), growth: own.days, demo: demo.days, tries: tries.days, caps: { growth: own.cap, demo: demo.cap, tries: tries.cap } };
  }
  private morning(): { off: boolean; sent_day: string | null } { const r = this.sql.exec("SELECT off, sent_day FROM company_morning WHERE id = 1").toArray()[0] as { off: number; sent_day: string | null } | undefined; return { off: r?.off === 1, sent_day: r?.sent_day ?? null }; }
  /** The hourly job's: one message in the morning, counts only. The day is written down before it is sent, so never twice. */
  async morningRun(): Promise<void> {
    const now = this.o.now().getTime(), m = this.morning();
    if (!this.o.push || m.off || !morningDue(now, m.sent_day, 1)) return;
    const s = await this.state(), open = [...s.today, ...s.waiting];
    if (!open.length) return;
    this.sql.exec("INSERT INTO company_morning (id, off, sent_day) VALUES (1, 0, ?) ON CONFLICT(id) DO UPDATE SET sent_day = excluded.sent_day", dayOf(now));
    const w = morningWords(open, INBOX_URL), sent = await this.o.push(w.subject, w.text, `company-morning:${dayOf(now)}`).catch(() => false);
    this.o.log({ level: sent ? "info" : "error", event: "company_morning", things: open.length, sent });
  }

  private async items(money: CostsInput): Promise<Item[]> {
    const now = this.o.now().getTime(), w = this.stored(), silent = watchSilent(w ? new Date(w.at).toISOString() : null, now);
    // Watch looks every hour; an alarm on the phone must be on Today the minute the owner opens it.
    const live = (await this.o.alarms?.().catch(() => null)) ?? null, read = (w?.report.items ?? []).filter((i) => !live || !i.id.startsWith(ALARM_ITEMS) || !i.id.includes("#"));
    return [...(silent ? [silent] : []), ...(live ? alarmItems(live) : []), ...read, ...dueItems(this.o.deadlines, now), ...costItems(money), ...(this.o.support?.items() ?? []), ...(await this.o.more().catch((e: unknown) => { this.o.log({ level: "error", event: "company_records_failed", error: e instanceof Error ? e.name : "Error" }); return []; }))];
  }

  async state(): Promise<CompanyState> {
    const now = this.o.now().getTime(), w = this.stored();
    const put = new Map((this.sql.exec("SELECT id, until FROM company_later WHERE until > ?", now).toArray() as { id: string; until: number }[]).map((r) => [r.id, r.until]));
    const money = await this.money(), t = today(await this.items(money), put, now);
    return { now: new Date(now).toISOString(), opening: opening(t.today), ...t, costs: costs(money), morning: { channel: this.o.push !== null, on: !this.morning().off }, setup: setupRows(this.o.settings.doors ?? null, await this.o.seal()), watch: { at: w ? new Date(w.at).toISOString() : null, checks: w?.report.checks ?? [] }, deadlines: [...this.o.deadlines], ideas: (await this.o.support?.ideas()) ?? [] };
  }

  prune(): void { this.sql.exec("DELETE FROM company_later WHERE until < ?", this.o.now().getTime()); this.o.support?.prune(); }

  /** The owner's request (the caller has checked the key). */
  async fetch(req: Request): Promise<Response> {
    if (new URL(req.url).pathname !== COMPANY_PATH) return json(404, { error: "not found" });
    if (req.method === "GET" || req.method === "HEAD") { if (!this.stored()) await this.look(); return json(200, await this.state()); }
    if (req.method !== "POST") return json(405, { error: "method not allowed: GET, POST" });
    const origin = req.headers.get("origin");
    if (origin !== null && origin !== new URL(req.url).origin) return json(403, { error: "requests must come from this site's own pages" });
    if (!isJsonType(req.headers.get("content-type"))) return json(415, { error: "send application/json" });
    const raw = await cappedText(req, 4 * MAX_BODY);
    let body: unknown;
    try { body = raw === null || raw.length > MAX_BODY ? null : JSON.parse(raw); } catch { body = null; }
    const a = CompanyAction.safeParse(body);
    if (!a.success) return json(400, { error: "that is not something this desk does" });
    const now = this.o.now().getTime();
    if (a.data.action === "look") { if (now - (this.stored()?.at ?? 0) >= LOOK_AGAIN_MS) await this.look(); }
    else if (a.data.action === "back") this.sql.exec("DELETE FROM company_later WHERE id = ?", a.data.id);
    else if (a.data.action === "seen") { if (!(await this.o.seen?.(a.data.ids))) return json(404, { error: "that is no longer waiting", state: await this.state() }); }
    else if (a.data.action === "morning") this.sql.exec("INSERT INTO company_morning (id, off, sent_day) VALUES (1, ?, NULL) ON CONFLICT(id) DO UPDATE SET off = excluded.off", a.data.on ? 0 : 1);
    else if (a.data.action === "later") {
      const id = a.data.id, item = (await this.items(await this.money())).find((i) => i.id === id);
      if (!item) return json(404, { error: "that is no longer waiting", state: await this.state() });
      this.sql.exec("INSERT INTO company_later (id, until) VALUES (?, ?) ON CONFLICT(id) DO UPDATE SET until = excluded.until", id, laterUntil(item, now));
    }
    else {
      const desk = this.o.support;
      if (!desk) return json(404, { error: "not found" });
      try {
        if (a.data.action === "ask") { const support = desk.read(a.data.text); this.o.log({ level: "info", event: "company_desk", action: "ask" }); return json(200, { ...(await this.state()), support }); }
        if (a.data.action === "done") { if (!desk.done(a.data.id)) return json(404, { error: "that is no longer waiting", state: await this.state() }); }
        else if (a.data.action === "idea") await desk.keep(a.data.question, await this.o.names(), a.data.lang);
        else desk.drop(a.data.id);
      } catch (e) { if (!(e instanceof Refused)) throw e; return json(e.status, { error: e.message, ...e.extra }); }
    }
    this.o.log({ level: "info", event: "company_desk", action: a.data.action });
    return json(200, await this.state());
  }
}
