// The page about the sandbox on Azure (cloud/node-host/azure/about.ts, aboutPage.ts), first by what it refuses: it is not there unless
// it is switched on; with companies in the database it says nothing of them and asks none of their tables; a row with something else
// in it is not repeated; a crowd costs one look, and one address is stopped by the Worker's own limit; what is not known is said, and
// never looks good. Then what it says, in both languages. Azure's containers are stand-ins. No network.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ABOUT_PATH, aboutState, PART_NAMES, startAbout, STATE_PATH, type AboutOptions, type AboutState, type PartName } from "../cloud/node-host/azure/about.js";
import { aboutPage, PARTS } from "../cloud/node-host/azure/aboutPage.js";
import { labNights } from "../cloud/node-host/azure/fraudLab.js";
import { blobNights, type End, type Sent } from "../cloud/node-host/azure/fraudLabRecord.js";
import { BESIDES, readParts, type PartsSettings } from "../cloud/node-host/azure/parts.js";
import { edgeLimit } from "../cloud/node-host/edge.js";
import { SettingsRefusedHere } from "../cloud/node-host/settings.js";
import { ROUTES } from "../cloud/src/app.js";
import type { Sql } from "../cloud/src/store.js";
import { testCloud, type TestCloud } from "./support/cloud.js";
import { container, RECORDS, token } from "./support/fraudLab.js";
import { withoutStyle } from "./support/withoutStyle.js";

const NOW = new Date("2026-12-30T14:05:12.000Z"), SINCE = Date.parse("2026-12-30T09:12:00.000Z"), SHA = "1c8095801c8095801c8095801c8095801c809580";
const HOSTILE = `"><script>alert(1)</script><b onclick='x'>`;
const OFF = readParts({});
const settings = (...on: PartName[]): PartsSettings => ({ ...OFF, copilot: on.includes("copilot"), beside: BESIDES.filter((n) => on.includes(n)), ...Object.fromEntries(on.filter((n) => n !== "copilot" && n !== "vault" && !(BESIDES as readonly string[]).includes(n)).map((n) => [n, {}])) });
const n = ROUTES.length, stops: { stop(): Promise<void> }[] = [], logged: string[] = [];
let c: TestCloud | null = null;
beforeEach(() => { logged.length = 0; for (const k of ["log", "warn", "error"] as const) vi.spyOn(console, k).mockImplementation((l: string) => { logged.push(l); }); });
afterEach(async () => { for (const s of stops.splice(0)) await s.stop(); expect(ROUTES).toHaveLength(n); c?.close(); c = null; vi.restoreAllMocks(); });

const cloud = (): TestCloud => { c = testCloud(); c.clock.now = NOW; return c; };
const start = (sql: Sql, o: Partial<AboutOptions> = {}): void => { stops.push(startAbout({ settings: OFF, vault: false, readersAsked: false, notStarted: new Set(), since: SINCE, commit: SHA, sql, nights: null, mailLooked: null, now: () => NOW, ...o })); };
const keep = async (sql: Sql, table: "azure_backup_state" | "azure_log_state", v: unknown): Promise<void> => {
  await sql.run(`CREATE TABLE IF NOT EXISTS ${table} (id INTEGER PRIMARY KEY CHECK (id = 1), state_json TEXT NOT NULL)`);
  await sql.run(`INSERT INTO ${table} (id, state_json) VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET state_json = excluded.state_json`, [typeof v === "string" ? v : JSON.stringify(v)]);
};
const BACKUP = { since: "2026-12-20T10:00:00.000Z", day: "2026-12-30", starts: 1, done: true, last: { set: "2026-12-30T02-37-04-120Z-0a1b2c3d", at: "2026-12-30T02:37:04.120Z", files: 7_431, bytes: 88_123_456, databases: 77, seconds: 41.5 }, drill: { looked_at: "2026-12-30T14:00:00.000Z", at: "2026-12-28T03:20:11.000Z", passed: true } };
const LOG = { ok: true, problem: null, cursor: 918_273, shipped_total: 918_273, last_ok_at: "2026-12-30T14:02:00.000Z", last_attempt_at: "2026-12-30T14:02:00.000Z", backlog: 0 };
const one = (ref: string, outcome: Sent["outcome"], more: Partial<Sent> = {}): Sent => ({ ref, trick: ref.startsWith("f") ? "wrong_vat" : null, way: "x", layout: "letter", supplier: `Secret Supplier ${HOSTILE}`.slice(0, 100), number: "INV-SECRET-1", total: 123_457, outcome, codes: [], held_by: [], seen: false, said: `it says ${HOSTILE}`, misread: false, read: "code", opinion: "off", id: "AP-4711", ...more }) as Sent;
const night = (day: string, sent: Sent[], more: Partial<End> = {}): Record<string, string> => {
  const seed = "00112233445566aa", asked = 20;
  return { [`${day}/start.json`]: JSON.stringify({ v: 1, night: day, at: `${day}T01:40:00.000Z`, seed, asked }), [`${day}/end.json`]: JSON.stringify({ v: 1, night: day, seed, started_at: `${day}T01:40:00.000Z`, finished_at: `${day}T01:58:30.000Z`, result: "done", why: null, reader: "code", asked, sent, ...more }) };
};
const TWENTY = [one("f01", "passed"), ...Array.from({ length: 9 }, (_, i) => one(`f${String(i + 2).padStart(2, "0")}`, "held")), ...Array.from({ length: 10 }, (_, i) => one(`h${String(i + 1).padStart(2, "0")}`, i < 4 ? "held" : "passed"))];
const nights = (files: Record<string, string>, fail?: () => [number, string] | null) => { const store = container(fail ? { fail } : {}); for (const [k, v] of Object.entries(files)) store.files.set(k, v); return { store, nights: labNights(blobNights({ url: RECORDS, token, fetch: store.fetch }), () => NOW) }; };
const page = async (lang = ""): Promise<{ status: number; html: string; res: Response }> => { const { res } = await c!.req("GET", `${ABOUT_PATH}${lang && `?lang=${lang}`}`), html = await res.clone().text(); return { status: res.status, html, res }; };
const state = async (): Promise<AboutState> => (await (await c!.req("GET", STATE_PATH)).res.clone().json()) as AboutState;
const part = (s: AboutState, name: PartName) => s.parts.find((p) => p.name === name)!;
/** The words a person reads, without a tag. */
const words = (html: string): string => withoutStyle(html).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").replace(/ ([.,:])/g, "$1");

describe("off", () => {
  it("nothing answers at either address, and no setting but the one word switches it on", async () => {
    const k = cloud();
    for (const p of [ABOUT_PATH, STATE_PATH]) expect((await k.req("GET", p)).status, p).toBe(404);
    expect([readParts({}).about, readParts({ AZURE_ABOUT_PAGE: " " }).about, readParts({ AZURE_ABOUT_PAGE: "on" }).about]).toEqual([false, false, true]);
    for (const [env, says] of [[{ AZURE_ABOUT_PAGE: "hunter2" }, "AZURE_ABOUT_PAGE is on, or not set"], [{ AZURE_ABOUT_PAGE: "true" }, "AZURE_ABOUT_PAGE is on, or not set"], [{ AZURE_ABOUT_PAGES: "on" }, "AZURE_ABOUT_PAGES is no setting of the page about the sandbox"]] as const) {
      try { readParts(env); throw new Error("it was taken"); } catch (e) { expect(e).toBeInstanceOf(SettingsRefusedHere); expect((e as SettingsRefusedHere).problems).toEqual([says]); }
    }
  });
  it("gone again once it is stopped, and never there twice", async () => {
    const k = cloud();
    start(k.env.sql);
    expect((await page()).status).toBe(200);
    expect(() => { start(k.env.sql); }).toThrow("there already");
    await stops.pop()!.stop();
    expect((await k.req("GET", ABOUT_PATH)).status).toBe(404);
  });
  it("read only: nothing else than a GET is taken", async () => {
    const k = cloud();
    start(k.env.sql);
    for (const m of ["POST", "PUT", "DELETE"]) for (const p of [ABOUT_PATH, STATE_PATH]) expect((await k.req(m, p, { body: {} })).status, `${m} ${p}`).toBeGreaterThanOrEqual(404);
  });
});

describe("nothing of a company", () => {
  it("with companies, people and every part's state filled: no name, amount, id or number of theirs, no address and no file's name; and no table is asked but the two rows", async () => {
    const k = cloud(), a = await k.tenant("bakery-secret"), b = await k.tenant("garage-secret"), asked: string[] = [];
    await keep(k.env.sql, "azure_backup_state", BACKUP); await keep(k.env.sql, "azure_log_state", LOG);
    const seen: Sql = { ...k.env.sql, first: (q, p) => { asked.push(q); return k.env.sql.first(q, p); }, all: (q, p) => { asked.push(q); return k.env.sql.all(q, p); }, run: (q, p) => { asked.push(q); return k.env.sql.run(q, p); } };
    start(seen, { settings: settings(...PART_NAMES), vault: true, readersAsked: true, nights: nights(night("2026-12-30", TWENTY)).nights, mailLooked: () => NOW.getTime() - 60_000 });
    const all = [(await page()).html, (await page("nl")).html, JSON.stringify(await state())];
    const theirs = [a, b].flatMap((t) => Object.values(t as unknown as Record<string, unknown>).filter((x): x is string => typeof x === "string" && x.length > 3));
    expect(theirs.length).toBeGreaterThan(3);
    for (const text of all) {
      for (const x of [...theirs, "secret", "SECRET", "AP-4711", "INV-", "1234.57", "1,234", "123457", "7431", "88123456", "918273", "7,431", "2026-12-30T02-37", "blob.core", "servicebus", "windows.net", "tenant", "subscription", "client_id", "https://purser"]) expect(text, x).not.toContain(x);
      // No identifier of Azure's or of Microsoft's, whatever it names.
      expect(text).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/i);
    }
    expect([...new Set(asked)].sort()).toEqual(["SELECT state_json FROM azure_backup_state WHERE id = 1", "SELECT state_json FROM azure_log_state WHERE id = 1"]);
  });
  it("what is on is said by its name alone: a setting's value is never in it", async () => {
    const k = cloud(), S = { endpoint: "https://hunter2.example", identity: "hunter2", secret: "hunter2" };
    start(k.env.sql, { settings: { ...settings("teams"), monitor: S, mail: S, evidence: { ledger: "hunter2" } } as unknown as PartsSettings });
    for (const text of [(await page()).html, JSON.stringify(await state())]) expect(text).not.toContain("hunter2");
  });
});

describe("what somebody else could have written", () => {
  it("a row that holds something else is not known, and none of it is on the page, in the data or in the log", async () => {
    const k = cloud();
    start(k.env.sql, { settings: settings("backup", "monitor"), commit: HOSTILE, since: SINCE });
    for (const [b, l] of [[{ ...BACKUP, last: { ...BACKUP.last, at: HOSTILE } }, { ...LOG, last_ok_at: HOSTILE }], [HOSTILE, HOSTILE], [{ ...BACKUP, drill: { ...BACKUP.drill, at: HOSTILE } }, { ...LOG, last_attempt_at: HOSTILE }], [{ ...BACKUP, since: HOSTILE }, { ...LOG, ok: HOSTILE }]]) {
      await keep(k.env.sql, "azure_backup_state", b); await keep(k.env.sql, "azure_log_state", l);
      const s = await aboutState({ settings: settings("backup", "monitor"), vault: false, readersAsked: false, notStarted: new Set(), since: SINCE, commit: HOSTILE, sql: k.env.sql, nights: null, mailLooked: null, now: () => NOW });
      expect([part(s, "backup").life, part(s, "monitor").life, s.commit]).toEqual(["not_known", "not_known", null]);
      expect(logged.join("\n")).not.toContain("alert(1)");
    }
    const { html } = await page();
    expect(html).not.toContain("alert(1)");
    expect(words(html)).toContain("Not known: this server was not told.");
    expect(words(html).match(/Switched on\. How it is doing could not be read just now\./g)).toHaveLength(2);
  });
  it("and were one to come through all the same, the page escapes it", () => {
    const life = [{ of: "backup", last_backup_at: HOSTILE, backup_late: false, drill: { last_at: HOSTILE, passed: true, late: false } }, { of: "monitor", last_round_at: HOSTILE, log_sent: "failed", last_good_at: HOSTILE, late: false }] as const;
    const s: AboutState = { looked_at: NOW.toISOString(), running_since: HOSTILE, commit: HOSTILE, test_money_only: true, made_up_companies_only: true, on_azure: true, parts: PART_NAMES.map((name) => ({ name, on: name === "backup" || name === "monitor", started: true, life: life.find((x) => x.of === name) ?? null })) };
    for (const lang of ["en", "nl"] as const) { const html = aboutPage({ state: s, lang, nonce: HOSTILE }); expect(html).not.toMatch(/<script|onclick='/); expect(html).toContain("&#60;script&#62;"); }
  });
  it("a language nobody offers is English, and is not repeated", async () => {
    const k = cloud();
    start(k.env.sql);
    const { html } = await page(encodeURIComponent(HOSTILE));
    expect(html).toContain(`<html lang="en">`);
    expect(html).not.toContain("alert(1)");
  });
});

describe("a crowd", () => {
  it("costs one look in half a minute, also when all ask at once", async () => {
    const k = cloud(), lab = nights(night("2026-12-30", TWENTY));
    await keep(k.env.sql, "azure_backup_state", BACKUP);
    let asked = 0, t = NOW.getTime();
    start({ ...k.env.sql, first: (q, p) => { asked++; return k.env.sql.first(q, p); } }, { settings: settings("backup", "fraudlab"), nights: lab.nights, now: () => new Date(t) });
    await Promise.all(Array.from({ length: 40 }, (_, i) => (i % 2 ? page() : state())));
    const calls = lab.store.asked.length;
    for (let i = 0; i < 20; i++) await page("nl");
    expect([asked, lab.store.asked.length]).toEqual([1, calls]);
    t += 30_001;
    await page();
    expect(asked).toBe(2);
  });
  it("one address is stopped by the Worker's own limit, as at its neighbours, and another one is not", async () => {
    const k = cloud();
    k.env.edgeLimit = edgeLimit({ limit: 5, periodMs: 60_000, now: () => NOW.getTime() });
    start(k.env.sql);
    const from = async (ip: string, p: string) => (await k.req("GET", p, { headers: { "cf-connecting-ip": ip } })).status;
    for (let i = 0; i < 5; i++) expect(await from("203.0.113.7", i % 2 ? ABOUT_PATH : STATE_PATH)).toBe(200);
    expect([await from("203.0.113.7", ABOUT_PATH), await from("203.0.113.7", STATE_PATH), await from("198.51.100.9", ABOUT_PATH)]).toEqual([429, 429, 200]);
  });
});

describe("what is not known is said, and nothing is left looking good", () => {
  const seen = async (o: Partial<AboutOptions>, name: PartName): Promise<{ life: unknown; en: string; nl: string; bad: boolean }> => {
    const k = c ?? cloud(), s = await aboutState({ settings: settings(name), vault: false, readersAsked: false, notStarted: new Set(), since: SINCE, commit: SHA, sql: k.env.sql, nights: null, mailLooked: null, now: () => NOW, ...o });
    const [en, nl] = (["en", "nl"] as const).map((lang) => aboutPage({ state: s, lang, nonce: "n" })) as [string, string], m = /<p class="life( bad)?">([\s\S]*?)<\/p>/.exec(en), d = /<p class="life(?: bad)?">([\s\S]*?)<\/p>/.exec(nl);
    return { life: part(s, name).life, en: words(m?.[2] ?? ""), nl: words(d?.[1] ?? ""), bad: !!m?.[1] };
  };
  it("the database does not answer, the lab's records cannot be read: not known, and the page is there", async () => {
    const k = cloud(), broken: Sql = { ...k.env.sql, first: async () => { throw new Error("SqliteError at /data/hunter2: disk I/O"); } };
    for (const p of ["backup", "monitor"] as const) expect(await seen({ sql: broken }, p)).toMatchObject({ life: "not_known", bad: true, en: "Switched on. How it is doing could not be read just now." });
    expect(await seen({ nights: nights({}, () => [403, "AuthorizationFailure"]).nights }, "fraudlab")).toMatchObject({ life: "not_known", bad: true });
    start(broken, { settings: settings("backup") });
    for (const text of [(await page()).html, JSON.stringify(await state())]) expect(text).not.toMatch(/hunter2|Sqlite|disk/);
  });
  it("a part that did not start is said to be on and not started, with no sign of life of an earlier day", async () => {
    const k = cloud();
    await keep(k.env.sql, "azure_backup_state", BACKUP);
    expect(await seen({ notStarted: new Set(["backup"]) }, "backup")).toEqual({ life: null, bad: true, en: "It is switched on, and did not start with this server.", nl: "Het staat aan, en is niet met deze server gestart." });
  });
  it("no copy yet, a copy and a drill of too long ago, a drill that did not pass, a drill nobody could look at", async () => {
    const k = cloud(), put = (v: object) => keep(k.env.sql, "azure_backup_state", { ...BACKUP, ...v });
    await put({ since: NOW.toISOString(), last: null, drill: { looked_at: NOW.toISOString(), at: null, passed: null } });
    expect(await seen({}, "backup")).toMatchObject({ bad: false, en: "No copy yet. None was tried out yet." });
    await put({ last: { ...BACKUP.last, at: "2026-12-28T02:37:04.120Z" }, drill: { ...BACKUP.drill, at: "2026-12-20T03:20:11.000Z" } });
    expect(await seen({}, "backup")).toMatchObject({ bad: true, en: "Last copy: 28 December 2026, 02:37. That is longer ago than it should be. Last tried out, and it was whole: 20 December 2026, 03:20. That is longer ago than it should be." });
    await put({ drill: { ...BACKUP.drill, passed: false } });
    expect(await seen({}, "backup")).toMatchObject({ bad: true, en: expect.stringContaining("Last tried out: 28 December 2026, 03:20. It did not pass.") as string });
    // Read for the last time yesterday: a newer one may have failed since, so that one is no news and is not told as such.
    await put({ drill: { ...BACKUP.drill, looked_at: new Date(NOW.getTime() - 4 * 3_600_000).toISOString() } });
    expect(await seen({}, "backup")).toMatchObject({ en: expect.stringContaining("Whether one was tried out is not known now.") as string });
    await put({ drill: undefined });
    expect(await seen({}, "backup")).toMatchObject({ en: expect.stringContaining("Whether one was tried out is not known now.") as string });
  });
  it("the monitor: none yet, one that failed, one that is late", async () => {
    const k = cloud(), put = (v: object) => keep(k.env.sql, "azure_log_state", { ...LOG, ...v });
    await put({ ok: false, problem: "hunter2 answered 403", last_ok_at: null });
    expect(await seen({}, "monitor")).toMatchObject({ bad: true, en: "Last round: 30 December 2026, 14:02. The log could not be sent. It never could until now." });
    await put({ ok: false, last_ok_at: "2026-12-29T10:00:00.000Z" });
    expect(await seen({}, "monitor")).toMatchObject({ bad: true, en: expect.stringContaining("The last time it could: 29 December 2026, 10:00.") as string });
    await put({ backlog: 812 });
    expect(await seen({}, "monitor")).toMatchObject({ bad: false, en: "Last round: 30 December 2026, 14:02. A part of the log was still to be sent." });
    await put({ last_ok_at: "2026-12-30T12:00:00.000Z", last_attempt_at: "2026-12-30T12:00:00.000Z" });
    expect(await seen({}, "monitor")).toMatchObject({ bad: true, en: expect.stringContaining("longer ago than it should be") as string });
    await k.env.sql.run("DELETE FROM azure_log_state");
    expect(await seen({ since: NOW.getTime() - 1_000 }, "monitor")).toMatchObject({ bad: false, en: "No round yet since it was switched on." });
  });
  it("the drop box: none that worked since the start is not a time, and becomes late", async () => {
    cloud();
    expect(await seen({ since: NOW.getTime() - 5_000 }, "mail")).toMatchObject({ bad: false, en: "No look into the drop box has worked yet since this server started." });
    expect(await seen({}, "mail")).toMatchObject({ bad: true });
    expect(await seen({ mailLooked: () => NOW.getTime() - 60_000 }, "mail")).toMatchObject({ bad: false, en: "Last look into the drop box: 30 December 2026, 14:04." });
  });
  it("the lab: no night, one that did not run, one cut short, and invoices without an answer, which are never a 0", async () => {
    cloud();
    expect(await seen({ nights: nights({}).nights }, "fraudlab")).toMatchObject({ bad: true, en: "No night with figures yet. Of the night of 30 December 2026 there are no figures." });
    expect(await seen({ nights: nights(night("2026-12-29", TWENTY)).nights }, "fraudlab")).toMatchObject({ bad: true, en: "Night of 29 December 2026, done at 01:58: 1 of 10 forged invoices got through, and 4 of 10 honest ones were held for nothing. Of the night of 30 December 2026 there are no figures." });
    const none = TWENTY.map((s) => ({ ...s, outcome: "unknown" as const }));
    expect(await seen({ nights: nights(night("2026-12-30", none)).nights }, "fraudlab")).toMatchObject({ en: "Night of 30 December 2026, done at 01:58: of the 10 forged invoices it is not known, and of the 10 honest invoices it is not known." });
    expect(await seen({ nights: nights(night("2026-12-30", TWENTY.map((s, i) => (i > 7 && i < 10 ? { ...s, outcome: "unknown" as const } : s)))).nights }, "fraudlab")).toMatchObject({ en: expect.stringContaining("1 of 10 forged invoices got through (2 without an answer)") as string });
    expect(await seen({ nights: nights(night("2026-12-30", TWENTY.slice(0, 3), { result: "cut_short", why: "time" })).nights }, "fraudlab")).toMatchObject({ bad: true, en: expect.stringMatching(/1 of 3 forged invoices got through, and no honest invoice was sent\. It was cut short\./) as string });
    const { ["2026-12-30/end.json"]: _, ...begun } = night("2026-12-30", TWENTY);
    const mid = new Date("2026-12-30T01:50:00.000Z"), files = nights(begun).store;
    expect(await seen({ nights: labNights(blobNights({ url: RECORDS, token, fetch: files.fetch }), () => mid), now: () => mid }, "fraudlab")).toMatchObject({ bad: false, en: "No night with figures yet. The next one is under way now." });
    // Hours later it has still not ended: that is no night under way.
    expect(await seen({ nights: nights(begun).nights }, "fraudlab")).toMatchObject({ bad: true, en: expect.stringContaining("there are no figures") as string });
  });
  it("the copy of the log and the look at the text: on, and it says that nobody asks here whether they answer", async () => {
    cloud();
    expect(await seen({}, "auditCopy")).toMatchObject({ bad: false, en: "This page does not ask whether it answers. Each payment does." });
    expect(await seen({}, "shield")).toMatchObject({ bad: false, en: "This page does not ask whether it answers. Each invoice does." });
  });
  it("says in which of its two places the second copy of the log is, and nothing of where that is", async () => {
    for (const [where, service, other] of [[{ blobs: "https://hunter2.example/audit-copy" }, "Azure Blob Storage", "PostgreSQL"], [{ host: "hunter2.postgres.example" }, "Azure Database for PostgreSQL", "Blob Storage"]] as const) {
      const k = cloud(), state = await aboutState({ settings: { ...OFF, auditCopy: { identity: "x", ...where } } as unknown as PartsSettings, vault: false, readersAsked: false, notStarted: new Set(), since: SINCE, commit: SHA, sql: k.env.sql, nights: null, mailLooked: null, now: () => NOW });
      for (const lang of ["en", "nl"] as const) { const html = aboutPage({ state, lang, nonce: "n" }).replace(/<li class="n is-off">[\s\S]*?<\/li>/g, ""); expect([html.includes(service), html.includes(other), html.includes("hunter2")]).toEqual([true, false, false]); }
      expect(JSON.stringify(state)).not.toContain("hunter2");
    }
  });
  it("Azure's readers that are on and not asked: said, and the way of an invoice does not have them", async () => {
    cloud();
    const [no, yes] = [await seen({}, "readers"), await seen({ readersAsked: true }, "readers")];
    expect(no.en).toBe("Switched on, and not asked yet. Until then code reads the invoices, without AI.");
    expect(yes.en).toBe("They are asked.");
    const at = async (asked: boolean) => { const html = aboutPage({ state: await aboutState({ settings: settings("readers"), vault: false, readersAsked: asked, notStarted: new Set(), since: SINCE, sql: c!.env.sql, nights: null, mailLooked: null, now: () => NOW }), lang: "en", nonce: "n" }); const from = html.indexOf(`<ol class="way">`), way = html.slice(from, html.indexOf("</ol>", from));
      expect(/<li class="n is-on( at1)?">(?:(?!<\/li>)[\s\S])*AI that reads invoices/.exec(html)![1]).toBe(asked ? " at1" : undefined);
      return way;
    };
    expect([(await at(false)).includes("Azure OpenAI"), (await at(true)).includes("Azure OpenAI")]).toEqual([false, true]);
  });
});

describe("what it says", () => {
  it("each part of the list, on or off and never left out, in both languages; what is on with its service", async () => {
    const list = (JSON.parse(readFileSync("infra/azure/parts.json", "utf8")) as { parts: { name: string }[] }).parts.map((p) => p.name);
    expect(PART_NAMES.filter((x) => !list.includes(x))).toEqual([]);
    // Not this page itself, nor the invoices a visitor sends from it: they are the first thing on it (test/azure-live.test.ts), nor the company that is watched there (test/azure-open-company.test.ts).
    expect(list.filter((x) => !["about", "live", "openCompany"].includes(x))).toEqual([...PART_NAMES]);
    const k = cloud(), on: PartName[] = ["monitor", "backup", "teams"];
    start(k.env.sql, { settings: settings(...on) });
    expect((await state()).parts.map((p) => [p.name, p.on])).toEqual(PART_NAMES.map((x) => [x, on.includes(x)]));
    for (const [lang, cut] of [["en", "What is off now"], ["nl", "Wat nu uit staat"]] as const) {
      const { html } = await page(lang), at = html.indexOf(`<h2>${cut}</h2>`);
      for (const x of PART_NAMES) { const where = html.indexOf(`<h3>${PARTS[x][lang].name}</h3><p`); expect([x, where > 0 && where < at], x).toEqual([x, on.includes(x)]); expect(html.indexOf(PARTS[x][lang].what), x).toBeGreaterThan(0); }
      for (const x of on) expect(html).toContain(`<p class="svc">${PARTS[x].uses.join(", ")}</p>`);
    }
  });
  it("none on, and all on, are said too", async () => {
    const k = cloud();
    start(k.env.sql);
    expect(words((await page()).html)).toContain("Nothing beside the server itself.");
    await stops.pop()!.stop();
    start(k.env.sql, { settings: settings(...PART_NAMES), vault: true });
    expect(words((await page()).html)).toContain("Nothing: every part is on.");
  });
  it("in a minute: what it is, that it runs and since when, the commit at the public repository, last night's figures, and what it is not", async () => {
    const k = cloud();
    await keep(k.env.sql, "azure_backup_state", BACKUP); await keep(k.env.sql, "azure_log_state", LOG);
    start(k.env.sql, { settings: settings("backup", "monitor", "fraudlab", "mail"), vault: true, nights: nights(night("2026-12-30", TWENTY)).nights, mailLooked: () => NOW.getTime() - 60_000 });
    const en = (await page()).html, nl = (await page("nl")).html;
    for (const [html, has] of [[en, ["A second Purser Cloud, built on Microsoft Azure", "made-up companies and test money only", "Running since 30 December 2026, 09:12 for 4 hours", "Looked up 30 December 2026, 14:05", "The vault opened the keys when this server started, 30 December 2026, 09:12.", "Last copy: 30 December 2026, 02:37. Last tried out, and it was whole: 28 December 2026, 03:20.", "Last round: 30 December 2026, 14:02. Nothing of the log was left to send.", "Night of 30 December 2026, done at 01:58: 1 of 10 forged invoices got through, and 4 of 10 honest ones were held for nothing.", "No real money.", "No customer.", "nothing is paid without a passkey"]],
      [nl, ["Een tweede Purser Cloud, gebouwd op Microsoft Azure", "alleen verzonnen bedrijven en testgeld", "Draait sinds 30 december 2026, 09:12 al 4 uur", "Laatste kopie: 30 december 2026, 02:37. Laatst uitgeprobeerd, en hij was heel: 28 december 2026, 03:20.", "Nacht van 30 december 2026, klaar om 01:58: 1 van de 10 valse facturen kwam erdoor, en 4 van de 10 eerlijke werden voor niets tegengehouden.", "Geen echt geld.", "Geen klant.", "wordt niets betaald zonder passkey"]]] as const) {
      for (const x of has) expect(words(html)).toContain(x);
      for (const to of [`https://github.com/agamemnon-coder/x402-business-agents/commit/${SHA}`, "https://github.com/agamemnon-coder/x402-business-agents/blob/main/docs/azure.md", "https://github.com/agamemnon-coder/x402-business-agents/blob/main/JUDGES.md", "/v1/fraud-lab", STATE_PATH]) expect(html).toContain(`href="${to}"`);
      expect(html).not.toMatch(/class="life bad"/);
    }
    // Every figure of the lab is beside the day it is of.
    expect(part(await state(), "fraudlab").life).toEqual({ of: "fraudlab", night: "2026-12-30", came_to: "done", last: { night: "2026-12-30", finished_at: "2026-12-30T01:58:30.000Z", forged: { sent: 10, wrong: 1, no_answer: 0 }, honest: { sent: 10, wrong: 4, no_answer: 0 } } });
  });
  it("the lab's page is linked only where it is", async () => {
    const k = cloud();
    start(k.env.sql, { settings: settings("fraudlab"), notStarted: new Set(["fraudlab"]) });
    expect((await page()).html).not.toContain("/v1/fraud-lab");
  });
  it("the picture: each part once, on or off as it is, and one that needs a look is never drawn as well", () => {
    const state = (o: Partial<Record<PartName, Partial<AboutState["parts"][number]>>>): AboutState => ({ looked_at: NOW.toISOString(), running_since: NOW.toISOString(), commit: SHA, test_money_only: true, made_up_companies_only: true, on_azure: true, parts: PART_NAMES.map((name) => ({ name, on: false, started: null, life: null, ...o[name] })) });
    const nodes = (s: AboutState, lang: "en" | "nl") => [...aboutPage({ state: s, lang, nonce: "n" }).matchAll(/<li class="n is-(on|off|bad)( at\d)?">[\s\S]*?<b>([^<]+)<\/b>[\s\S]*?<em>([^<]+)<\/em>/g)].map((m) => ({ is: m[1], lit: !!m[2], name: m[3], says: m[4] }));
    const s = state({ teams: { on: true, started: true }, shield: { on: true, started: false }, backup: { on: true, started: true, life: "not_known" } });
    for (const lang of ["en", "nl"] as const) {
      const all = nodes(s, lang), of = (n: PartName) => all.filter((x) => x.name === PARTS[n][lang].name);
      expect(all).toHaveLength(PART_NAMES.length + 1);
      for (const n of PART_NAMES) expect(of(n), n).toHaveLength(1);
      expect(of("teams")).toMatchObject([{ is: "on", lit: true, says: lang === "en" ? "on" : "aan" }]);
      expect(of("shield")).toMatchObject([{ is: "bad", lit: false }]);
      expect(of("backup")).toMatchObject([{ is: "bad", says: lang === "en" ? "needs a look, see below" : "vraagt aandacht, zie onder" }]);
      expect(of("vault")).toMatchObject([{ is: "off", lit: false, says: lang === "en" ? "off" : "uit" }]);
    }
  });
  it("the picture says that it is an example, can be stopped, and stands still for whoever asks for no motion", async () => {
    const k = cloud();
    start(k.env.sql);
    const { html } = await page(), moves = html.slice(html.indexOf("prefers-reduced-motion:no-preference"), html.indexOf("prefers-reduced-motion:reduce"));
    expect(words(html)).toContain("An example that goes round. No payment happens in it. Stop the picture");
    // Every movement stands inside the one rule that asks first.
    expect(html.match(/animation|@keyframes/g)!.length).toBe(moves.match(/animation|@keyframes/g)!.length);
    expect(moves).toContain(":has(input:checked) *{animation-play-state:paused!important}");
  });
  it("says no more of Microsoft than 'built on', and never calls Purser a bank", async () => {
    const k = cloud();
    start(k.env.sql, { settings: settings(...PART_NAMES), vault: true, readersAsked: true });
    for (const lang of ["en", "nl"]) {
      const text = words((await page(lang)).html);
      expect(text).not.toMatch(/partner|certif|gecertific|endors|officieel|official|approved by|recommended|banking|bankier/i);
      expect(text.match(/\bbank\b/gi)!.every((_, i, a) => a.length === text.match(/(?:simulated|nagebootste) bank\b/gi)!.length)).toBe(true);
      expect(text).not.toContain("\u2014");
    }
  });
  it("runs no script, loads nothing of anybody else's, and cannot be put in a frame", async () => {
    const k = cloud();
    start(k.env.sql, { settings: settings(...PART_NAMES), vault: true });
    const a = await page(), b = await page(), csp = a.res.headers.get("content-security-policy")!, nonce = /style-src 'nonce-([^']+)'/.exec(csp)![1]!;
    expect(csp).toMatch(/^default-src 'none'; style-src 'nonce-[^']+'; font-src 'self'; img-src 'self'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'/);
    expect(csp).not.toMatch(/unsafe|script-src (?!'none')|\*/);
    expect(a.html).toContain(`<style nonce="${nonce}">`);
    expect(b.html).not.toContain(nonce);
    expect(a.html).not.toMatch(/<script|<iframe|<form|<img|style="|\son\w+=|src="http|url\((?!\/assets\/)/);
    expect(a.html.match(/<style/g)).toHaveLength(1);
    for (const l of a.html.matchAll(/<link [^>]*href="([^"]+)"/g)) expect(l[1]).toMatch(/^\/[a-z]/);
    expect([a.res.headers.get("cache-control"), a.res.headers.get("x-frame-options"), a.res.headers.get("content-language")]).toEqual(["no-store", "DENY", "en"]);
    expect((await k.req("GET", STATE_PATH)).res.headers.get("content-type")).toBe("application/json; charset=utf-8");
  });
});
