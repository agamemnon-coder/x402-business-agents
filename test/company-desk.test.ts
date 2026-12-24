// The company desk behind /inbox: Today, Watch and Deadlines (src/company/, worker/src/companyDesk.ts), over an in-memory
// store and stand-in answers: no network. First the day nobody saw: 21 to 22 December 2026, the live portal without a
// sanctions list while its health said ok. Then what each agent must never do: call unknown good, name a secret's value,
// hide the most urgent thing, or act.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { sqlOver } from "./support/trySign.js";
import { fakeGet, OLD_SHA, SHA, type Fakes } from "./support/companyDesk.js";
import { INBOX_KEY_MIN, PilotDesk } from "../worker/src/pilotDesk.js";
import { inboxSessionRequest, mintSession } from "../worker/src/inboxSession.js";
import { COMPANY_PATH, CompanyAction, type CompanyState, type Deadline, type Item, type Words } from "../src/company/api.js";
import { addMonths, dateIn, DEADLINES_FILE, deadlinesFrom, dueItems, ends, periodDays, type DeadlineSources } from "../src/company/deadlines.js";
import { setupRows } from "../src/company/setup.js";
import { inboxDoors } from "../worker/src/inboxSession.js";
import { inOrder, laterUntil, today, TODAY_MAX } from "../src/company/today.js";
import { listMissing, watch, watchSilent, type WatchInput } from "../src/company/watch.js";
import { readFailedRuns, readSites, settingsFrom } from "../src/company/watchReads.js";
import { DAY_MS, dayOf, hourWords, nextMorning } from "../src/company/when.js";
import { deadlinesText } from "../scripts/company-deadlines.js";
import { UPTIME_TARGETS } from "../src/ops/uptime.js";
import { drawing, HUB_DIR, HUB_PAGE, hubHtml, hubPage, QUESTIONS, WAYS } from "../scripts/innovationhub.js";
import type { CompanyOptions } from "../worker/src/companyDesk.js";
import { growthSender } from "../worker/src/growthDesk.js";
import { GROWTH_PATH } from "../src/growth/api.js";
import { CRM_FILE_PATH, CRM_PATH } from "../src/company/crm.js";
import { PILOT_REQUESTS_ADMIN_PATH } from "../src/business/pilotRequest.js";
import { INBOX_PAGE } from "../src/servers/dashboard.js";
import { TODAY_HTML, TODAY_JS } from "../src/ops/inboxToday.js";

const BASE = "https://purseragent.com", INBOX = "i".repeat(INBOX_KEY_MIN) + "nbox-key", NOW = Date.parse("2026-12-22T09:12:00Z");
/** The live portal's answer on 22 December 2026, as recorded: 200, ok true, and no list. */
const NO_LIST = { sanctions: { ok: false, status: "missing", version: null, updated_at: null, age_days: null, deployed: false, words: "no sanctions list in Purser Cloud" } };
const WELL: WatchInput["uptime"] = { open_alerts: [], last_run_at: new Date(NOW).toISOString(), alerting: { ok: true, channels: ["ntfy"], problems: [] } };
const NONE = { missing: [], off: [] };
const look = async (f: Fakes = {}, over: Partial<WatchInput> = {}) => {
  const get = fakeGet(f), now = over.now ?? NOW;
  return watch({ now, sites: await readSites(get), uptime: WELL, main: [{ sha: SHA, at: "2026-12-21T09:00:00Z" }], failed: await readFailedRuns(get, now), domainEnds: "2027-12-06T09:57:44Z", certificateEnds: "2027-03-10T10:00:00Z", settings: NONE, ...over });
};
const state = (r: { checks: { id: string; state: string }[] }, id: string) => r.checks.find((c) => c.id === id)?.state;

describe("Watch", () => {
  it("sees the day nobody saw: the portal answers ok and 200 without a sanctions list, the five-minute probe passes, and Watch puts it first", async () => {
    const answer = await fakeGet({ portal: NO_LIST })("https://app.purseragent.com/v1/health", {}), body = await answer.clone().text();
    // Why nobody saw it: the probe of that day calls this very answer good.
    expect(UPTIME_TARGETS.find((t) => t.key === "app_health")!.pass(200, "application/json", body)).toBe(true);
    // Without a list since the build of 21 December; the run of 03:17 UTC on the 22nd should have loaded it, and did not.
    const portal = { ...NO_LIST, build: { sha: SHA, built_at: "2026-12-21T14:05:00Z" } }, sites = await readSites(fakeGet({ portal }));
    const r = await look({ portal, failed: ["badges"] }, { listMissingSince: listMissing(sites, undefined, NOW) }), first = today(r.items, new Map(), NOW).today[0]!;
    expect(first).toMatchObject({ id: "watch:sanctions:portal:missing", group: "security", title: { en: "The portal still has no sanctions list" } });
    expect(first.why.en).toMatch(/^Every payment above the limit waits .* on Tuesday 22 December, 04:17/);
    expect(state(r, "sanctions:portal")).toBe("bad");
    // The portal itself answers: only the list is wrong.
    expect(state(r, "up:portal")).toBe("good");
  });

  it("asks nothing of anyone while a missing list still loads by itself, and does once that moment has passed", async () => {
    const at = async (iso: string, since: string) => look({ portal: NO_LIST }, { now: Date.parse(iso), uptime: { ...WELL!, last_run_at: iso }, listMissingSince: { portal: Date.parse(since) } });
    const waits = await at("2026-12-22T11:00:00Z", "2026-12-22T09:39:21Z");
    expect(waits.items).toEqual([]);
    expect(waits.checks.find((c) => c.id === "sanctions:portal")).toMatchObject({ state: "soon", says: { en: "There is none yet. It loads by itself on Wednesday 23 December, 04:17. Nothing to do.", nl: expect.stringContaining("Niets te doen.") } });
    expect((await at("2026-12-23T03:40:00Z", "2026-12-22T09:39:21Z")).items).toEqual([]);
    expect((await at("2026-12-23T03:48:00Z", "2026-12-22T09:39:21Z")).items.map((i) => i.id)).toEqual(["watch:sanctions:portal:missing"]);
    // A new deploy does not start the wait again, no answer does not end it, and a list does.
    const sites = await readSites(fakeGet({ portal: { ...NO_LIST, build: { sha: SHA, built_at: "2026-12-22T09:00:00Z" } } })), seen = Date.parse("2026-12-21T14:00:00Z");
    expect(listMissing(sites, { portal: seen }, NOW)).toEqual({ portal: seen });
    expect(listMissing(await readSites(fakeGet({ portal: null })), { portal: seen }, NOW)).toEqual({ portal: seen });
    expect(listMissing(await readSites(fakeGet()), { portal: seen }, NOW)).toEqual({});
  });

  it("names the hour from which payments are held, from day 5, and says so when they are", async () => {
    const built = "2026-12-21T13:43:44.289Z", at = (iso: string) => look({}, { now: Date.parse(iso), uptime: { ...WELL!, last_run_at: iso } });
    expect((await at("2026-12-26T13:00:00Z")).items).toEqual([]);
    const soon = (await at("2026-12-26T14:00:00Z")).items.find((i) => i.id === "watch:sanctions:portal:soon")!;
    expect(soon.why.en).toContain("held from Monday 28 December, 14:43");
    expect(soon.why.nl).toContain("vanaf maandag 28 december, 14:43");
    expect(soon.due).toBe(new Date(Date.parse(built) + 7 * DAY_MS).toISOString());
    expect(soon.act).toMatchObject({ do: "copy", text: "npm run sanctions:update" });
    expect((await at("2026-12-28T14:00:00Z")).items.map((i) => i.id)).toEqual(expect.arrayContaining(["watch:sanctions:portal:held", "watch:sanctions:demo:held"]));
  });

  it("says nothing to do when all is well, and calls what it could not read unknown, never good", async () => {
    const well = await look();
    expect(well.items).toEqual([]);
    expect(well.checks.every((c) => c.state === "good")).toBe(true);
    const blind = await look({ failed: null, portal: { sanctions: undefined } }, { uptime: null, main: null, domainEnds: null, certificateEnds: null });
    for (const id of ["scheduled", "uptime", "version", "domain", "certificate", "sanctions:portal"]) expect([id, state(blind, id)]).toEqual([id, "unknown"]);
    expect(blind.items).toEqual([]);
  });

  it("warns of a Worker that is silent or wrong, a security finding, an alarm that stands, probes that stopped and alarms that reach nobody", async () => {
    const ids = async (f: Fakes, over: Partial<WatchInput> = {}) => (await look(f, over)).items.map((i) => i.id);
    expect(await ids({ portal: null })).toEqual(["watch:up:portal"]);
    expect(await ids({ portal: { ok: false } })).toEqual(["watch:up:portal"]);
    expect(await ids({ portal: { security: { ok: false }, integrity: { ok: false } } })).toEqual(["watch:security:portal", "watch:integrity:portal"]);
    expect(await ids({ site: { alerts: ["security_alarm"], security: { ok: false } } })).toEqual(["watch:security:site"]);
    expect(await ids({ site: { alerts: ["runner_down"] } })).toEqual(["watch:alarm:runner_down"]);
    expect(await ids({}, { uptime: { ...WELL!, last_run_at: "2026-12-22T08:00:00Z" } })).toEqual(["watch:uptime:silent"]);
    expect(await ids({}, { uptime: { ...WELL!, alerting: { ok: false, channels: [], problems: ["x"] } } })).toEqual(["watch:alerting"]);
    const down = await look({}, { uptime: { ...WELL!, open_alerts: [{ key: "down:app_home", firing: true, since: "2026-12-22T08:50:00Z", summary: "app.purseragent.com / is down: 2 probes in a row failed", incident: 3 }] } });
    // A new incident is another id, so an old "not now" does not hide it.
    expect(down.items[0]).toMatchObject({ id: "watch:uptime:down:app_home#3", title: { en: "The portal is down" } });
  });

  it("names the scheduled checks whose last run failed, not those that recovered, and sends its token to GitHub alone", async () => {
    const asked: { url: string; init: RequestInit }[] = [], get = fakeGet({ failed: ["offsite-backup", "ct-watch"], recovered: ["fuzz"] }, asked);
    expect((await readFailedRuns(get, NOW, "read-only-token"))!.map((r) => r.name)).toEqual(["ct-watch", "offsite-backup"]);
    await readSites(get);
    const auth = asked.filter((a) => new Headers(a.init.headers).has("authorization")).map((a) => new URL(a.url).host);
    expect(new Set(auth)).toEqual(new Set(["api.github.com"]));
    expect((await look({ failed: ["offsite-backup"] })).items[0]!.title.en).toBe("A scheduled check failed: offsite-backup");
    expect((await look({ failed: ["offsite-backup", "ct-watch"] })).items[0]!.why.en).toContain("ct-watch, offsite-backup");
  });

  it("compares what is live with main, and asks only when a change waited three days", async () => {
    const main = [{ sha: SHA, at: "2026-12-22T08:00:00Z" }, { sha: OLD_SHA, at: "2026-12-01T08:00:00Z" }], old = { build: { sha: OLD_SHA.slice(0, 12) } };
    expect((await look({ portal: old }, { main })).items).toEqual([]);
    const late = await look({ portal: old }, { main, now: NOW + 4 * DAY_MS, uptime: null });
    expect(late.items.find((i) => i.id === "watch:version")).toMatchObject({ group: "other", why: { en: "Waiting since 22 December 2026: 1 change (the portal)." } });
  });

  it("trusts the automatic renewal of the domain and the certificate, and warns only when it did not happen", async () => {
    expect((await look({}, { domainEnds: "2027-01-20T09:57:44Z" })).items).toEqual([]);
    expect((await look({}, { domainEnds: "2027-01-06T09:57:44Z" })).items[0]).toMatchObject({ id: "watch:domain:soon", title: { en: "The domain purseragent.com is not renewed" }, due: "2027-01-06T09:57:44.000Z" });
    expect((await look({}, { certificateEnds: "2026-12-30T10:00:00Z" })).items[0]!.id).toBe("watch:certificate:soon");
    expect((await look({}, { certificateEnds: "2026-12-20T10:00:00Z" })).items[0]!.id).toBe("watch:certificate:ended");
  });

  const ENTITY = JSON.stringify({ legal_name: "Example B.V.", legal_form: "B.V.", kvk: "12345678", email: "legal@example.com" });
  it("names an entity that is set but refused, and why: a slip there is not only a line in a log", () => {
    const of = (raw: string) => settingsFrom({ PILOT_SEAL_KEY: "x", PURSER_LEGAL_ENTITY: raw, PILOT_TICKET_KEY: "x" }, 1).missing;
    expect(of(ENTITY)).toEqual([]);
    expect(of("not json")).toMatchObject([{ name: "PURSER_LEGAL_ENTITY", for: { en: "a pilot starts without the terms being accepted" } }]);
    expect(of(JSON.stringify({ ...JSON.parse(ENTITY) as object, vat_id: "000000000B01" }))).toMatchObject([{ name: "PURSER_LEGAL_ENTITY", for: { en: expect.stringContaining("VAT number is refused"), nl: expect.stringContaining("btw-id") } }]);
  });

  it("names a setting that is missing, never the value of one that is set", async () => {
    const env = { PILOT_SEAL_KEY: "a-secret-value", PURSER_LEGAL_ENTITY: ENTITY, OAUTH_GOOGLE_CLIENT_ID: "third-secret" }, s = settingsFrom(env, 0);
    expect(s.missing.map((m) => m.name)).toEqual(["PILOT_NTFY_URL", "PILOT_TICKET_KEY", "OAUTH_GOOGLE_CLIENT_SECRET"]);
    const r = await look({}, { settings: s });
    expect(JSON.stringify(r)).not.toMatch(/a-secret-value|12345678|third-secret/);
    expect(r.items[0]!.why.en).toMatch(/^Until you set them: you are not told of a new pilot request \(PILOT_NTFY_URL\)/);
    expect(r.items[0]!.also).toMatchObject({ do: "copy", text: expect.stringContaining("npx wrangler secret put PILOT_TICKET_KEY") });
  });

  it("says that nobody signs in without the list, and what stays shut without a key", () => {
    const of = (env: Record<string, unknown>) => { const s = settingsFrom({ PILOT_SEAL_KEY: "x", PURSER_LEGAL_ENTITY: ENTITY, PILOT_TICKET_KEY: "x", ...env }, 1, inboxDoors(env)); return { missing: s.missing.map((m) => m.name), rows: setupRows(s.doors!, null) }; };
    const access = { ACCESS_TEAM_DOMAIN: "made-up.cloudflareaccess.com", ACCESS_AUD: "a".repeat(64) }, key = { PILOT_INBOX_KEY: INBOX };
    const open = of({ ...access, PILOT_INBOX_KEY: "too-short" });
    expect(open.missing).toEqual(["PILOT_INBOX_KEY", "PILOT_OWNER_EMAILS"]);
    expect(open.rows).toMatchObject([{ id: "owners", ok: false, says: { en: expect.stringContaining("Nobody can sign in through Access until you set this") }, command: "npx wrangler secret put PILOT_OWNER_EMAILS" }, { id: "key", ok: false, says: { en: expect.stringContaining("the relay token opens the pilot requests") }, command: "npx wrangler secret put PILOT_INBOX_KEY" }]);
    expect(of({ ...access, ...key, PILOT_OWNER_EMAILS: " , " }).missing).toEqual(["PILOT_OWNER_EMAILS"]);
    const shut = of({ ...access, ...key, PILOT_OWNER_EMAILS: "owner@purser.example" });
    expect([shut.missing, shut.rows.map((r) => r.ok)]).toEqual([[], [true, true]]); expect(JSON.stringify(shut)).not.toContain("owner@");
    // Without Access nobody signs in, so there is no list to miss.
    expect(of(key)).toMatchObject({ missing: [], rows: [{ ok: true }, { ok: true }] });
  });

  it("says when it has itself stopped looking", () => {
    expect(watchSilent(new Date(NOW - 3_600_000).toISOString(), NOW)).toBeNull();
    expect(watchSilent(new Date(NOW - 4 * 3_600_000).toISOString(), NOW)).toMatchObject({ id: "watch:silent", group: "security" });
    expect(watchSilent(null, NOW)).not.toBeNull();
  });
});

const item = (id: string, group: Item["group"], due: string | null = null): Item => ({ id, from: "watch", group, due, title: { en: id, nl: id }, why: { en: "w", nl: "w" }, act: { do: "open", url: "/status", label: { en: "a", nl: "a" } } });
describe("Today", () => {
  const items = [item("other", "other", "2026-12-01"), item("person", "person"), item("money-late", "security", "2026-12-30"), item("money-soon", "security", "2026-12-23"), item("law", "legal", "2027-01-20")];
  it("orders by code: a legal clock, money or security, a person who waits, the rest; the nearest moment first within one", () => {
    expect(inOrder(items).map((i) => i.id)).toEqual(["law", "money-soon", "money-late", "person", "other"]);
    expect(inOrder([...items].reverse()).map((i) => i.id)).toEqual(inOrder(items).map((i) => i.id));
  });
  it("shows three at most and loses none", () => {
    const t = today(items, new Map([["law", NOW + 1000]]), NOW);
    expect(TODAY_MAX).toBe(3);
    expect(t.today.map((i) => i.id)).toEqual(["money-soon", "money-late", "person"]);
    expect([...t.today, ...t.waiting, ...t.later.map((l) => l.item)]).toHaveLength(items.length);
    // It comes back by itself.
    expect(today(items, new Map([["law", NOW - 1]]), NOW).today[0]!.id).toBe("law");
  });
  it("puts off a legal clock for two hours, money and people until the morning, the rest for a week, and nothing past its moment", () => {
    const until = (g: Item["group"], due: string | null = null) => laterUntil({ group: g, due }, NOW) - NOW;
    expect(until("legal")).toBe(2 * 3_600_000);
    expect(new Date(NOW + until("security")).toISOString()).toBe("2026-12-23T05:00:00.000Z");
    expect(until("person")).toBe(until("security"));
    expect(until("other")).toBeGreaterThan(6 * DAY_MS);
    expect(until("other", new Date(NOW + 5 * 3_600_000).toISOString())).toBe(5 * 3_600_000);
    expect(until("security", "2026-12-01T00:00:00Z")).toBe(3_600_000);
  });
  it("reads the clock in Amsterdam, in winter and in summer", () => {
    expect(new Date(nextMorning(Date.parse("2027-07-01T10:00:00Z"))).toISOString()).toBe("2027-07-02T04:00:00.000Z");
    expect(hourWords("2026-12-28T13:43:44Z")).toEqual({ en: "Monday 28 December, 14:43", nl: "maandag 28 december, 14:43" });
    expect(dayOf(Date.parse("2026-12-31T23:30:00Z"))).toBe("2027-01-01");
  });
});

const pagesUnder = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? pagesUnder(join(dir, e.name)) : e.name.endsWith(".md") ? [join(dir, e.name).replaceAll("\\", "/")] : []));
describe("Deadlines", () => {
  const list = (JSON.parse(readFileSync(DEADLINES_FILE, "utf8")) as { deadlines: Deadline[] }).deadlines;
  it("is one list, made from the pages that keep each date: npm run deadlines", () => {
    expect(readFileSync(DEADLINES_FILE, "utf8").replaceAll("\r\n", "\n")).toBe(deadlinesText());
  });
  it("misses no page with a review date, and no kind of date", () => {
    // Counted another way than the list is made: every page with a document control table that says when to review.
    const pages = pagesUnder("docs").filter((f) => /^\| Owner \|.*\| Review by \|/m.test(readFileSync(f, "utf8")));
    expect(pages.length).toBeGreaterThan(40);
    expect(list.filter((d) => d.kind === "review").map((d) => d.source).sort()).toEqual(pages.sort());
    expect(new Set(list.map((d) => d.kind))).toEqual(new Set(["sanctions", "review", "access", "key", "expiry", "law", "task", "proof"]));
    for (const d of list) { expect(d.title.nl, d.id).toBeTruthy(); expect(readFileSync(d.source.split("#")[0]!, "utf8").length).toBeGreaterThan(0); }
  });

  it("names what only the owner can do, without a date, until the page says it was done", () => {
    const row = (done: string) => made({ pages: new Map(Object.entries({ ...PAGES, "docs/compliance/regulatory-perimeter.md": `| Task | What waits for it | Start here | Done on |\n|---|---|---|---|\n| Texts to the lawyer | x | y | ${done} |\n` })) }).filter((d) => d.kind === "task");
    expect(row("*none yet*")).toMatchObject([{ id: "task:lawyer", due: null }]); expect(row("3 January 2027")).toEqual([]);
    expect(dueItems(row(""), NOW)).toMatchObject([{ id: "deadlines:task:lawyer", group: "other", due: null, why: { nl: expect.stringContaining("advocaat ze heeft gelezen") } }]);
    expect(dueItems(list, NOW).filter((i) => i.id.startsWith("deadlines:task:")).map((i) => i.id).sort()).toEqual(["deadlines:task:dnb_afm", "deadlines:task:lawyer"]);
  });
  it("asks DNB and AFM in one page: who holds the money, who signs, who sends, test money, no customers, no opinion", () => {
    expect(readFileSync(HUB_PAGE, "utf8")).toBe(hubPage());
    for (const w of WAYS) expect(readFileSync(`${HUB_DIR}/${w.file}`, "utf8")).toBe(drawing(w));
    expect(WAYS).toHaveLength(3);
    const letter = hubHtml().replace(/<style>.*?<\/style>/s, "").replace(/<[^>]+>/g, " ");
    expect(letter).toMatch(/alleen testgeld/); expect(letter).toMatch(/geen klanten, geen vergunning/);
    for (const q of ["Wie heeft het geld", "Wie tekent", "Wie verstuurt"]) expect(letter.split(q)).toHaveLength(4);
    // It asks; it does not say what the law is.
    expect(letter).not.toMatch(/volgens ons|naar onze mening|valt (?:niet )?onder|is geen (?:betaaldienst|betaalinitiatie)|vrijgesteld/i);
    expect(QUESTIONS.every((q) => q.endsWith("?"))).toBe(true);
  });

  const PAGES = { "docs/security/access-recertification.md": "| Date | Reviewer | What was removed |\n|---|---|---|\n| 2026-10-01 | the owner | one login |\n", "docs/security/key-management.md": "| Name | Crypto-period |\n|---|---|\n| `KEY_A` | 90 days |\n| `KEY_B` | 1 year; at once on suspicion |\n| `PUBLIC` | not applicable |\n\n| Name | Set on |\n|---|---|\n| `KEY_A` | 2026-10-01 |\n",
    "docs/compliance/regulatory-perimeter.md": "", "docs/compliance/breach-register.md": "| Id | Role | Aware at / occurred | Told | Closed |\n|---|---|---|---|---|\n| BR-2026-001 | Controller | 2026-12-21 10:00 UTC | | |\n| BR-2026-002 | Processor | 2026-12-21 10:00 UTC | | |\n| BR-2026-003 | Controller | 2026-12-01 10:00 UTC | AP, 2 December 2026 | 2026-12-05 |\n",
    "docs/privacy/data-subject-requests.md": "| Received | Right | Answered |\n|---|---|---|\n| 2027-01-31 | Access | |\n| 2026-12-01 | Access | 2026-12-03 |\n" };
  const made = (over: Partial<DeadlineSources> = {}) => deadlinesFrom({ pages: new Map(Object.entries(PAGES)), sanctions: { built_at: "2026-12-21T13:43:44.289Z", version: "v" }, exceptions: [{ control: "P01-021", expires: "2027-01-05" }], retirements: [{ model: "claude-old", retires: "2027-01-10", notice: "e-mail" }], securityTxtExpires: "2027-05-01T00:00:00.000Z", proofs: [], ...over });
  it("counts from what the registers say: 72 hours for a breach, 48 to a company, a month for a request, a quarter, a key's life", () => {
    const due = Object.fromEntries(made().map((d) => [d.id, d.due]));
    expect(due).toMatchObject({ "breach:BR-2026-001": "2026-12-24T10:00:00.000Z", "breach:BR-2026-002": "2026-12-23T10:00:00.000Z", "request:2027-01-31:1": "2027-02-28", access: "2027-01-01", "key:KEY_A": "2026-12-30", "key:undated": null, "exception:P01-021": "2027-01-05", "model:claude-old": "2027-01-10", sanctions: "2026-12-28T13:43:44.289Z" });
    // Told and closed, or answered: no clock.
    expect(Object.keys(due).filter((k) => /BR-2026-003|2026-12-01/.test(k))).toEqual([]);
  });
  it("puts a legal clock first, makes one sitting of the pages of one day, and leaves the sanctions list to Watch", () => {
    const items = inOrder(dueItems(made(), NOW));
    expect(items.slice(0, 3).map((i) => [i.group, i.title.en])).toEqual([["legal", "Tell the companies about BR-2026-002"], ["legal", "Tell the Autoriteit Persoonsgegevens about BR-2026-001"], ["legal", "Answer a request about someone's data"]]);
    // What happens if it is not done comes first, in plain words.
    for (const i of dueItems(list, Date.parse("2027-01-20T10:00:00Z")).filter((x) => /law:/.test(x.id))) expect(i.title.en + i.why.en.split(".")[0]!).not.toMatch(/ENISA|CSIRT|CRA|AMLR/);
    expect(items.some((i) => /sanctions/.test(i.id))).toBe(false);
    const may = dueItems(list, Date.parse("2027-05-20T10:00:00Z")).filter((i) => i.id.startsWith("deadlines:review:2027-05-26"));
    expect(may).toHaveLength(1);
    expect(may[0]!.title.en).toMatch(/^Read \d+ policy pages again$/);
    expect(dueItems(list, Date.parse("2027-05-27T10:00:00Z")).find((i) => i.id === "deadlines:review:2027-05-26:late")!.why.nl).toMatch(/^De pagina kan .* Dit moest op 26 mei 2027/);
  });
  it("reads dates and periods as the pages write them", () => {
    expect(dateIn("After the first drill, and at least on 30 May 2027")).toBe("2027-05-30");
    expect(dateIn("21 March 2027, before the sale, and by 11 June 2027 at the latest")).toBe("2027-03-21");
    expect(dateIn("When a paid plan is offered")).toBeNull();
    expect([periodDays("each key 90 days at most"), periodDays("1 year; at once on suspicion"), periodDays("with its private key")]).toEqual([90, 365, null]);
    expect([addMonths("2026-11-30", 3), addMonths("2026-12-31", 2)]).toEqual(["2027-02-28", "2027-02-28"]);
    expect(new Date(ends("2027-05-26")).toISOString()).toBe("2027-05-26T22:00:00.000Z");
  });
  it("stops when a page it reads is gone", () => expect(() => made({ pages: new Map() })).toThrow(/is gone/));
});

function setup(f: Fakes = {}, over: Partial<CompanyOptions> = {}) {
  const asked: { url: string; init: RequestInit }[] = [], logs: Record<string, unknown>[] = [];
  let clock = NOW, ip = 0;
  const desk = new PilotDesk(sqlOver(new Database(":memory:")), { adminToken: "relay-token-for-tests", inboxKey: INBOX, now: () => new Date(clock), log: (l) => logs.push(l),
    company: { get: fakeGet(f, asked), uptime: async () => ({ ...WELL!, last_run_at: new Date(clock).toISOString() }), settings: NONE, deadlines: [], ...over } });
  const raw = (init: RequestInit & { headers?: Record<string, string> } = {}) => desk.fetch(new Request(`${BASE}${COMPANY_PATH}`, { ...init, headers: { "cf-connecting-ip": `192.0.2.${++ip % 250}`, ...init.headers } }));
  const state = async () => (await raw({ headers: { authorization: `Bearer ${INBOX}` } })).json() as Promise<CompanyState>;
  const post = async (body: unknown) => { const r = await raw({ method: "POST", headers: { authorization: `Bearer ${INBOX}`, "content-type": "application/json", origin: BASE }, body: JSON.stringify(body) }); return { status: r.status, j: (await r.json()) as CompanyState }; };
  return { desk, asked, logs, raw, state, post, wait: (ms: number) => { clock += ms; } };
}
describe("an alarm on the phone", () => {
  const alarm = (seen: boolean, key = "down:app_home") => ({ key, firing: true, since: "2026-12-22T09:00:00Z", summary: "app.purseragent.com / is down: 2 probes in a row failed", incident: 3, seen });
  it("is on Today at once, not at Watch's next look, and goes from it when it is over", async () => {
    let now: ReturnType<typeof alarm>[] = [];
    const s = setup({}, { alarms: async () => now }); expect((await s.state()).today).toEqual([]);
    now = [alarm(false)];
    expect((await s.state()).today[0]).toMatchObject({ id: "watch:uptime:down:app_home#3", group: "security", title: { en: "The portal is down", nl: "Het portaal ligt eruit" }, also: { do: "seen", ids: ["down:app_home#3"] } });
    // Two of its addresses are one thing, before what else is wrong; "not now" gives an hour.
    now = [alarm(false, "down:app_health"), alarm(true)]; const t = (await s.state()).today;
    expect(t).toHaveLength(1); expect(t[0]).toMatchObject({ id: "watch:uptime:down:app_health#3+down:app_home#3", also: { ids: ["down:app_health#3"] } });
    expect(inOrder([{ ...t[0]!, id: "z", due: null }, t[0]!])[0]!.id).toBe(t[0]!.id); expect(laterUntil(t[0]!, NOW)).toBe(NOW + 3_600_000);
    now = [alarm(false, "latency:app_home")]; expect((await s.state()).today[0]).not.toHaveProperty("also");
    now = []; expect((await s.state()).today).toEqual([]);
  });
  it("is told no more once the owner saw it, and stays on Today", async () => {
    const got: string[] = []; let seen = false;
    const s = setup({}, { alarms: async () => [alarm(seen)], seen: async (ids) => { got.push(...ids); seen = true; return ids[0] === "down:app_home#3"; } });
    const r = await s.post({ action: "seen", ids: ["down:app_home#3"] });
    expect([r.status, got]).toEqual([200, ["down:app_home#3"]]);
    expect((await s.state()).today[0]).not.toHaveProperty("also");
    for (const id of ["down:app_home", "budget:kit11#1", "down:x#1; DROP", ""]) expect((await s.post({ action: "seen", ids: [id] })).status).toBe(400);
    expect((await s.post({ action: "seen", ids: ["down:try_home#1"] })).status).toBe(404);
  });
});

describe("the desk", () => {
  it("opens for the owner only, and asks nothing of anyone before it knows who is there", async () => {
    const s = setup({ portal: NO_LIST });
    expect((await s.raw()).status).toBe(401);
    expect((await s.raw({ headers: { authorization: `Bearer ${INBOX}x` } })).status).toBe(401);
    expect((await s.raw({ method: "POST", headers: { "content-type": "application/json" }, body: '{"action":"look"}' })).status).toBe(401);
    expect(s.asked).toEqual([]);
    expect((await s.raw({ method: "POST", headers: { authorization: `Bearer ${INBOX}`, "content-type": "application/json", origin: "https://evil.example" }, body: '{"action":"look"}' })).status).toBe(403);
    expect((await s.raw({ method: "POST", headers: { authorization: `Bearer ${INBOX}`, "content-type": "text/plain" }, body: "x" })).status).toBe(415);
    expect((await s.raw({ method: "DELETE", headers: { authorization: `Bearer ${INBOX}` } })).status).toBe(405);
    const cookie = (await mintSession(INBOX, NOW, { email: "owner@purser.example", signedInAt: NOW })).split(";")[0]!, r = await inboxSessionRequest(new Request(`${BASE}${COMPANY_PATH}`, { headers: { cookie } }), { PILOT_INBOX_KEY: INBOX, PILOT_OWNER_EMAILS: "owner@purser.example" }, NOW);
    expect(r.headers.get("authorization")).toBe(`Bearer ${INBOX}`);
    expect((await new PilotDesk(sqlOver(new Database(":memory:")), { adminToken: "relay-token-for-tests", inboxKey: INBOX }).fetch(new Request(`${BASE}${COMPANY_PATH}`, { headers: { authorization: `Bearer ${INBOX}` } }))).status).toBe(404);
  });

  it("has its own header: the mark, Lock and Sign out, and nothing of the site's menu", () => {
    const top = /<header[\s\S]*?<\/header>/.exec(INBOX_PAGE)![0];
    expect(INBOX_PAGE.match(/<header class="top/g)).toHaveLength(1);
    expect(top).not.toMatch(/Try your invoices|<nav|Pricing|Log in/);
    expect([...top.matchAll(/ (?:id|href)="([^"]+)"/g)].map((m) => m[1])).toEqual(["#main", "/inbox", "ib-lock", "ib-lock-w", "/inbox?out", "ib-signout"]);
  });

  it("follows the system's light or dark without data-theme, which nothing on the page sets", () => {
    const at = (rule: string) => INBOX_PAGE.slice(INBOX_PAGE.indexOf(rule), INBOX_PAGE.indexOf(rule) + rule.length + 20);
    expect(INBOX_PAGE).toMatch(/\nbody \{ --gb: #eef3f4;/);
    expect(at('@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) body {')).toContain("--gb: #07121d");
    expect(at(':root[data-theme="dark"] body {')).toContain("--gb: #07121d");
  });

  it("stays shut for the relay token on a desk without an inbox key, with Growth and the records, and says what to set", async () => {
    const s = setup(), bare = new PilotDesk(sqlOver(new Database(":memory:")), { adminToken: "relay-token-for-tests", sealKey: "s".repeat(40), now: () => new Date(NOW), log: () => {},
      growth: { agents: "off", page: async () => ({ ok: false, why: "x" }), sender: growthSender({}), work: [] },
      company: { get: fakeGet(), uptime: async () => null, settings: { missing: [], off: [] }, deadlines: [] } } as unknown as ConstructorParameters<typeof PilotDesk>[1]);
    const ask = (path: string) => bare.fetch(new Request(`${BASE}${path}`, { headers: { authorization: "Bearer relay-token-for-tests" } }));
    for (const path of [COMPANY_PATH, GROWTH_PATH, CRM_PATH, `${CRM_FILE_PATH}?id=FI-ABCDEFGH`]) {
      const r = await ask(path);
      expect([path, r.status, ((await r.json()) as { code: string }).code]).toEqual([path, 403, "inbox_key_missing"]);
    }
    // The pilot requests still open with it, so a deployment without a key loses none.
    expect((await ask(PILOT_REQUESTS_ADMIN_PATH)).status).toBe(200);
    expect(s.asked).toEqual([]);
  });

  it("looks by itself every hour, puts an item off and brings it back, and shows the worse one at once", async () => {
    const s = setup({ portal: NO_LIST, failed: ["badges"] });
    await s.desk.watchRun();
    expect((await s.state()).today.map((i) => i.id)).toEqual(["watch:sanctions:portal:missing", "watch:scheduled:badges"]);
    const off = await s.post({ action: "later", id: "watch:sanctions:portal:missing" });
    expect(off.j.today.map((i) => i.id)).toEqual(["watch:scheduled:badges"]);
    // Its moment has passed, so it rests an hour, no more.
    expect(off.j.later).toMatchObject([{ until: new Date(NOW + 3_600_000).toISOString() }]);
    s.wait(3_600_001);
    expect((await s.state()).today[0]!.id).toBe("watch:sanctions:portal:missing");
    await s.post({ action: "later", id: "watch:sanctions:portal:missing" });
    expect((await s.post({ action: "back", id: "watch:sanctions:portal:missing" })).j.today[0]!.id).toBe("watch:sanctions:portal:missing");
    expect((await s.post({ action: "later", id: "watch:nothing" })).status).toBe(404);
  });

  it("asks the slow registers every six hours and again when they did not answer, and keeps what they said meanwhile", async () => {
    const f: Fakes = {}, s = setup(f), hosts = () => s.asked.splice(0).map((a) => new URL(a.url).host);
    await s.desk.watchRun();
    expect(hosts()).toEqual(expect.arrayContaining(["rdap.verisign.com", "crt.sh", "api.github.com"]));
    s.wait(3_600_000); await s.desk.watchRun();
    expect(hosts().filter((h) => /rdap|crt|api\.github/.test(h))).toEqual([]);
    f.certificate = null; s.wait(6 * 3_600_000); await s.desk.watchRun(); hosts();
    expect((await s.state()).watch.checks.find((c) => c.id === "certificate")!.state).toBe("good");
    s.wait(4 * DAY_MS); await s.desk.watchRun();
    expect((await s.state()).watch.checks.find((c) => c.id === "certificate")!.state).toBe("unknown");
    // Asked twice within a minute, it looks once.
    hosts(); await s.post({ action: "look" }); expect(hosts()).toEqual([]);
  });

  it("does nothing but look, put off and bring back, and logs no item", async () => {
    for (const action of ["send", "post", "pay", "approve", "delete", "set", "merge", "deploy"]) expect(CompanyAction.safeParse({ action, id: "x" }).success, action).toBe(false);
    const s = setup({ portal: NO_LIST });
    await s.state(); await s.post({ action: "later", id: "watch:sanctions:portal:missing" }); await s.post({ action: "send" });
    expect(s.asked.every((a) => (a.init.method ?? "GET") === "GET" && a.init.body === undefined)).toBe(true);
    expect(JSON.stringify(s.logs)).not.toMatch(/sanctions|portal/);
  });
});

describe("the page", () => {
  it("opens on Today, in both languages, with a way to put each item off and no way to send", () => {
    expect(INBOX_PAGE).toContain('id="ib-d-today" aria-pressed="true"');
    expect(INBOX_PAGE).toContain(TODAY_HTML);
    const words = JSON.parse(/var TW = (\{.*?\}), tdState/.exec(TODAY_JS)![1]!) as Record<string, [string, string]>;
    for (const [k, w] of Object.entries(words)) { expect(w, k).toHaveLength(2); expect(w[0] && w[1], k).toBeTruthy(); }
    expect(words.later).toEqual(["Not now", "Niet nu"]);
    expect(Object.values(words).flat().filter((w) => /^(send|post|pay|approve|delete|verstuur|betaal|verwijder)\b/i.test(w))).toEqual([]);
    expect(TODAY_JS).not.toMatch(/innerHTML|insertAdjacentHTML|mailto:/);
  });
  it("every item is said in both languages", async () => {
    const r = await look({ portal: { ...NO_LIST, security: { ok: false }, integrity: { ok: false }, build: { sha: OLD_SHA } }, site: { alerts: ["runner_down"] }, failed: ["badges"] }, { domainEnds: "2027-01-01T00:00:00Z", certificateEnds: "2026-12-25T00:00:00Z", settings: settingsFrom({}, 0), main: [{ sha: SHA, at: "2026-12-01T00:00:00Z" }, { sha: OLD_SHA, at: "2026-11-01T00:00:00Z" }], uptime: { ...WELL!, last_run_at: null, alerting: { ok: false, channels: [], problems: [] } } });
    expect(r.items.length).toBeGreaterThan(9);
    const all: Words[] = [...r.items.flatMap((i) => [i.title, i.why, i.act.label]), ...r.checks.map((c) => c.says)];
    for (const w of all) { expect(w.en).toBeTruthy(); expect(w.nl).toBeTruthy(); expect(`${w.en}${w.nl}`).not.toMatch(/undefined|NaN|Invalid/); }
    for (const i of r.items) expect(i.title.en, i.id).not.toBe(i.title.nl);
  });
});
