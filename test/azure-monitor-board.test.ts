// The picture of Purser in the Azure portal (infra/azure/services/monitor-board/, put together by monitor.bicep): that it is whole in both
// languages, and that every query answers what is so when it is asked of lines and rows the server's own code wrote. A field that is
// renamed in the code, or a column that the page draws and a query does not give, breaks a test here. A part that is off says "off", and
// what nobody said is "not known": neither is ever a nought or an empty picture without a word.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BESIDES } from "../cloud/node-host/azure/parts.js";
import { startBackup } from "../cloud/node-host/azure/backup.js";
import { backupDrillJob } from "../cloud/node-host/azure/backupDrill.js";
import { readBackupSettings } from "../cloud/node-host/azure/backupSettings.js";
import { azureMonitor, type CompanyLedger, type EngineTimes } from "../cloud/node-host/azure/monitor.js";
import { HELD_KINDS, heldInvoices, KIND_OF } from "../cloud/node-host/azure/monitorHeld.js";
import { NodeHost } from "../cloud/node-host/host.js";
import { localLease } from "../cloud/node-host/localLease.js";
import { ensureSchema } from "../cloud/src/app.js";
import { TODAY_WORDS, WHY } from "../cloud/src/consoleToday.js";
import { logEvent } from "../cloud/src/log.js";
import { sqliteSql } from "../cloud/src/node.js";
import { securityLogTable } from "../cloud/src/securityLog.js";
import { SECURITY_KINDS } from "../src/lib/securityEvents.js";
import { AuditLedgers } from "./support/auditLedger.js";
import { all, asks, board, BOARD, PAGE, QUERIES, WORDS, type Formatter, type Item, type Lang, type Logs } from "./support/board.js";
import { STANDS } from "./support/copyStands.js";
import { BACKUP, FakeBlobs, token } from "./support/fakeBlobs.js";
import type { Row } from "./support/kql.js";

vi.mock("cloudflare:workers", () => import("../cloud/node-host/workers.js"));

const NOW = Date.parse("2026-12-31T11:00:00.000Z"), MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR, A = "t_alphaalpha01", B = "t_bravobravo02", LAB = "t_fraudlab0001";
const BICEP = readFileSync("infra/azure/services/monitor.bicep", "utf8"), PARTS = (JSON.parse(readFileSync("infra/azure/parts.json", "utf8")) as { parts: { name: string }[] }).parts.map((p) => p.name);
const settings = { endpoint: "https://x1.ingest.monitor.azure.com", rule: `dcr-${"0".repeat(32)}`, identity: "00000000-1111-2222-3333-444444444444" };
const root = mkdtempSync(join(tmpdir(), "purser-board-"));

let said: string[] = [], sql: ReturnType<typeof sqliteSql>;
beforeEach(async () => {
  said = [];
  for (const k of ["log", "warn", "error"] as const) vi.spyOn(console, k).mockImplementation((l: unknown) => { said.push(String(l)); });
  sql = sqliteSql();
  await ensureSchema(sql);
  await securityLogTable(sql);
  for (const [id, slug] of [[A, "alpha"], [B, "bravo"], [LAB, "fraud-lab"]]) await sql.run("INSERT INTO tenants (id, slug, name, created_at) VALUES (?, ?, 'Made-up Ltd', ?)", [id!, slug!, new Date(NOW).toISOString()]);
  said = [];
});
afterEach(() => { vi.restoreAllMocks(); sql.close(); });
afterAll(() => { rmSync(root, { recursive: true, force: true }); });

const lines = (...events: string[]): string[] => said.filter((l) => events.includes((JSON.parse(l) as { event: string }).event));
/** One round of the monitor, and what it wrote. `stuck`: how many minutes each payment of the first company stands. */
async function round(o: { at?: number; on?: readonly string[]; stuck?: number[]; closed?: boolean; azure?: number; times?: EngineTimes; lab?: string } = {}): Promise<string[]> {
  const at = o.at ?? NOW, before = said;
  said = [];
  const first: CompanyLedger = { company: A, read: o.closed ? null : (q) => (q.includes("sqlite_master") ? [{ name: "transfers" }] : (o.stuck ?? []).map((m, i) => ({ payment: `00000000-0000-5000-8000-00000000000${i}`, since: new Date(at - m * MIN).toISOString() }))) };
  await azureMonitor({ settings: { ...settings, ...(o.lab ? { lab: o.lab } : {}) }, token: { get: async () => "t", forget: () => undefined }, sql, now: () => at, on: o.on ?? ["vault", "monitor", "backup"], times: () => o.times ?? { calls: 12, half_ms: 40, slow_ms: 900, most_ms: 4_000 },
    fetch: async (_u, i) => { sent.push(...JSON.parse(String(i.body)) as Row[]); return new Response(null, { status: o.azure ?? 204 }); },
    ledgers: () => [first, { company: B, read: () => [] }, { company: LAB, read: () => [] }] }).round();
  const wrote = said;
  said = [...before, ...wrote];
  return wrote;
}
let sent: Row[] = [];
beforeEach(() => { sent = []; });
let n = 0;
async function invoice(company: string, o: { day?: string; status?: string; codes?: [code: string, level: string][]; kind?: string } = {}): Promise<void> {
  const id = `AP-${++n}`, at = `${o.day ?? "2026-12-31"}T08:00:00.000Z`;
  await sql.run("INSERT INTO invoices (tenant_id, id, vendor, invoice_no, due_date, currency, total, status, doc_sha256, received_at, updated_at, version, body_json, body_sha256) VALUES (?, ?, 'Planted Supplier', 'PLANTED-1', '2027-01-30', 'EUR', '98765.43', ?, 'x', ?, ?, 1, ?, 'x')",
    [company, id, o.status ?? "ready", at, at, JSON.stringify({ doc_kind: o.kind ?? "invoice", findings: (o.codes ?? []).map(([code, level]) => ({ code, level, message: "planted words" })) })]);
}
const now = (l: readonly string[], ago = 2): Logs => ({ lines: l.map((x) => [ago, x] as const) });
const one = (name: string, logs: Logs, lang?: Lang, at = NOW): string => String(Object.values(asks(name, logs, at, lang)[0]!)[0]);
const figure = (logs: Logs, place: number, lang?: Lang) => asks("figures", logs, NOW, lang).find((r) => r.place === place)!;

describe("the page", () => {
  it.each(["en", "nl"] as const)("is whole in %s: every word and query is in its place, and each query is asked once", (lang) => {
    const page = board(lang), items = all(page.items), text = JSON.stringify(page);
    expect(text).not.toContain("@@");
    expect(items.flatMap((i) => (i.content.queryType === 0 && i.type === 3 ? [i.name] : [])).sort()).toEqual(Object.keys(QUERIES).sort());
    for (const i of items.filter((x) => x.type === 3 && x.content.queryType === 0)) { expect(i.content.query).toContain("| where TimeGenerated > ago("); expect(i.content.crossComponentResources).toEqual(["/made-up/workspace"]); }
    // Two pages, and every picture is on one of them.
    const tabs = items.find((i) => i.type === 11)!.content.links!, pages = page.items.filter((i) => i.type === 12);
    expect(pages.map((p) => p.conditionalVisibility)).toEqual(tabs.map((t) => ({ parameterName: "page", comparison: "isEqualTo", value: t.subTarget })));
    expect(tabs).toHaveLength(2);
    // A picture that can be empty says why.
    for (const i of items.filter((x) => x.type === 3 && !["now", "figures", "outside", "parts"].includes(x.name))) expect(i.content.noDataMessage, i.name).toMatch(/\w{3}/);
  });

  it("has the same words in both languages, each of them used, and none that could end a query's text or a line of JSON", () => {
    expect(Object.keys(WORDS.nl)).toEqual(Object.keys(WORDS.en));
    const used = new Set([PAGE, ...Object.values(QUERIES)].join().match(/@@\w+@@/g)!.map((x) => x.slice(2, -2)));
    expect([...used].sort()).toEqual([...Object.keys(WORDS.en).filter((k) => k !== "title"), ...Object.keys(QUERIES), "workspace", "group", "budget", "budget_amount"].sort());
    for (const [k, w] of Object.entries(WORDS).flatMap(([, x]) => Object.entries(x))) {
      expect(w, k).not.toMatch(/["\\\n]|@@|\u2014|\bbank(?:ier|ing)\b/);
      if (Object.values(QUERIES).join().includes(`@@${k}@@`)) expect(w, k).not.toMatch(/'/);
    }
  });

  it("is what monitor.bicep puts together: every query by its own file, twice, under an id that hangs on the group and the language", () => {
    const asked = [...BICEP.matchAll(/^ {2}(\w+): loadTextContent\('monitor-board\/(\w+)\.kql'\)$/gm)].map((m) => [m[1], m[2]]);
    expect(asked.map(([a, b]) => { expect(a).toBe(b); return a; }).sort()).toEqual(Object.keys(QUERIES).sort());
    expect(BICEP).toMatch(/for language in \['en', 'nl'\]: \{[\s\S]{0,300}name: guid\(resourceGroup\(\)\.id, 'purser-board', language\)/);
    expect(BICEP).toContain("var told = { workspace: workspace.id, group: resourceGroup().id, budget: budgetAMonth > 0 ? 'yes' : 'no', budget_amount: string(budgetAMonth) }");
    // It asks, with the rights of whoever looks. It has none of its own, and changes nothing.
    expect(PAGE).not.toMatch(/"method\\?": ?\\?"(?!GET)|ArmAction|armActionContext|"https?:\/\/(?!github\.com\/Microsoft)/);
  });

  it("the month's cost is asked of the budget that monitor.bicep makes; without a budget it is said to be off, and nothing is asked", () => {
    const items = all(board("en").items), money = items.filter((i) => i.content.queryType === 12), off = items.find((i) => i.name === "money_off")!;
    expect(money.map((i) => i.name)).toEqual(["spent", "expected"]);
    const name = /resource budget [^\n]+\n\s+name: '([\w-]+)'/.exec(BICEP)![1]!, api = /Microsoft\.Consumption\/budgets@([\d-]+)'/.exec(BICEP)![1]!;
    for (const i of money) {
      expect(JSON.parse(i.content.query!)).toMatchObject({ method: "GET", path: `/made-up/group/providers/Microsoft.Consumption/budgets/${name}`, urlParams: [{ key: "api-version", value: api }] });
      expect(i.conditionalVisibility).toEqual({ parameterName: "budget", comparison: "isEqualTo", value: "yes" });
    }
    expect(money[0]!.content.title).toContain("300");
    expect([off.conditionalVisibility!.value, off.content.json]).toEqual(["no", expect.stringContaining("off") as string]);
    expect(PAGE).toMatch(/"name": "budget",\s+"type": 1,\s+"isHiddenWhenLocked": true,\s+"value": "@@budget@@"/);
  });
});

describe("what the server writes for it", () => {
  it("counts today's and yesterday's invoices and those held, by six kinds, over all companies but the lab's, and says no name, number, amount or word of one", async () => {
    await invoice(A); await invoice(A, { status: "blocked", codes: [["bank_details_changed", "block"], ["new_supplier", "wait"]] });
    await invoice(B, { status: "paid", codes: [["duplicate", "review"]] }); await invoice(B, { status: "needs_vendor", codes: [["new_supplier", "wait"]], day: "2026-12-30" });
    // Paid, and only a warning: not held. A credit note is no invoice. One of long ago still waits.
    await invoice(A, { status: "paid", codes: [["overdue", "warn"]] }); await invoice(A, { status: "needs_review", kind: "credit_note", codes: [["credit_note", "review"]] }); await invoice(B, { status: "needs_review", day: "2026-11-01", codes: [["text_not_read", "review"]] });
    for (let i = 0; i < 9; i++) await invoice(LAB, { status: "blocked", codes: [["hidden_text", "block"]] });
    const wrote = (await round({ lab: "fraud-lab" })).filter((l) => l.includes("azure_monitor_invoices"));
    const none = { account: 0, twice: 0, misleads: 0, amounts: 0, supplier: 0, other: 0 };
    expect(wrote.map((l) => JSON.parse(l) as unknown)).toEqual([
      { ts: expect.any(String), level: "info", event: "azure_monitor_invoices", day: "2026-12-30", came_in: 1, held: 1, kinds: { ...none, supplier: 1 }, wait: 4, companies: 2 },
      { ts: expect.any(String), level: "info", event: "azure_monitor_invoices", day: "2026-12-31", came_in: 4, held: 2, kinds: { ...none, account: 1, twice: 1 }, wait: 4, companies: 2 },
    ]);
    expect(wrote.join()).not.toMatch(/planted|98765|AP-\d|t_[a-z]/i);
    expect(asks("held", now(wrote), NOW)).toEqual([{ day: new Date("2026-12-30"), fraud: 0, twice: 0, amounts: 0, look: 1 }, { day: new Date("2026-12-31"), fraud: 1, twice: 1, amounts: 0, look: 0 }]);
    // Every kind the server says is in one of the four.
    for (const k of HELD_KINDS) expect(QUERIES.held!.match(new RegExp(`line\\.kinds\\.${k}\\)`, "g")), k).toHaveLength(1);
    expect(figure(now(wrote), 2)).toMatchObject({ figure: "4", sign: "your turn" });
    // The lab's own company is in it when nobody said which one it is.
    expect((await heldInvoices(sql, [A, B, LAB], NOW, null)).days[1]).toMatchObject({ held: 11, kinds: { misleads: 9 } });
  });

  it("says it once an hour, and again when it could not be known: then there is no line, and no nought", async () => {
    let at = NOW;
    const m = azureMonitor({ settings, token: { get: async () => "t", forget: () => undefined }, sql, now: () => at, ledgers: () => [{ company: A, read: () => [] }], fetch: async () => new Response(null, { status: 204 }) });
    await sql.run("ALTER TABLE invoices RENAME TO away");
    await m.round();
    expect([lines("azure_monitor_invoices"), lines("azure_monitor_invoices_unknown").length, lines("azure_monitor_beat").length]).toEqual([[], 1, 1]);
    await sql.run("ALTER TABLE away RENAME TO invoices");
    for (let i = 0; i < 13; i++) { at += 5 * MIN; await m.round(); }
    expect(lines("azure_monitor_invoices")).toHaveLength(4);
    expect(asks("held", now(lines("azure_monitor_invoices_unknown")), NOW)).toEqual([]);
    // Nobody said which parts are on or how fast the engines were: the beat says nothing of it either.
    expect(Object.keys(JSON.parse(lines("azure_monitor_beat")[0]!) as object)).toEqual(["ts", "level", "event", "companies", "stuck", "unknown", "log_ok", "log_waits"]);
  });

  it("has a kind for each reason the portal gives, and those it calls something else are named here on purpose", () => {
    expect(Object.values(KIND_OF).filter((k) => !HELD_KINDS.includes(k))).toEqual([]);
    for (const k of Object.keys(KIND_OF)) expect(TODAY_WORDS.en, k).toHaveProperty(k);
    expect([...new Set([...Object.values(WHY), "w_remind"])].filter((k) => !KIND_OF[k]).sort()).toEqual(["w_bill", "w_country", "w_credit", "w_currency", "w_fixed", "w_flow", "w_layer", "w_missing", "w_not", "w_offer", "w_part", "w_person", "w_real", "w_ref", "w_scan", "w_shut", "w_unread", "w_unseen", "w_vat_new", "w_went", "w_words"]);
  });

  it("the host counts its engines' calls and how long they took, and begins anew each time it is asked", async () => {
    const host = await NodeHost.start({ dataDir: join(root, "host"), create: true, lease: localLease(join(root, "host-lease")), env: {} as never, prepare: async () => undefined });
    try {
      expect(host.times()).toEqual({ calls: 0, half_ms: null, slow_ms: null, most_ms: null });
      const stub = host.namespace.get(host.namespace.idFromName(A)) as unknown as { call: (t: string, m: string, a: unknown[]) => Promise<{ ok: boolean }> };
      for (let i = 0; i < 3; i++) expect((await stub.call(A, "no such thing", [])).ok).toBe(false);
      const t = host.times();
      expect(t.calls).toBe(3);
      expect([t.half_ms, t.slow_ms, t.most_ms].every((x) => x !== null && x >= 0) && t.half_ms! <= t.slow_ms! && t.slow_ms! <= t.most_ms!).toBe(true);
      expect(host.times().calls).toBe(0);
    } finally { await host.stop(); }
  });
});

describe("is Purser well", () => {
  it("yes, in both languages, with the age of its last sign of life", async () => {
    const well = await round();
    expect(one("now", now(well, 3))).toBe("# Purser is well\n\nNo payment hangs, and the books of every company can be read. Last sign of life: 3 minutes ago.");
    expect(one("now", now(well, 3), "nl")).toMatch(/^# Met Purser is alles goed\n\n/);
  });
  it("silent for more than a quarter of an hour, or never heard: that and nothing else, whatever the last line said", async () => {
    const well = await round();
    expect(one("now", now(well, 16))).toMatch(/^# Purser is silent\n\n.*was 16 minutes ago\.$/);
    expect(one("now", {})).toMatch(/^# Purser gives no sign of life/);
    expect(figure(now(well, 16), 1)).toMatchObject({ figure: "?", sign: "not known" });
    expect(figure({}, 2)).toMatchObject({ figure: "?", sign: "not known" });
  });
  it("the worst thing first: a payment that hangs, then books that cannot be read, a part, the copy, the log", async () => {
    // Something to send, and Azure does not take it.
    await sql.run("INSERT INTO security_log (at, kind, ip, detail_json) VALUES (?, 'access.denied', 'unknown', '{}')", [new Date(NOW).toISOString()]);
    const log = await round({ azure: 500 });
    logEvent("error", "azure_part_not_started", { part: "mail", error: new Error("x") }); logEvent("error", "backup_late", { last: null });
    const part = lines("azure_part_not_started"), late = lines("backup_late"), said = (...l: string[][]) => one("now", now(l.flat())).split("\n")[0];
    expect(said(log)).toBe("# Purser runs, but its security log does not get out");
    expect(said(log, late)).toBe("# Purser runs, but the nightly copy is not right");
    expect(said(log, late, part)).toBe("# Purser runs, but a part of it does not");
    expect(said(await round({ closed: true, azure: 500 }), late, part)).toBe("# The books of a company cannot be read");
    expect(said(await round({ stuck: [40] }), late, part)).toBe("# One payment hangs");
    const two = await round({ stuck: [40, 90, 3] });
    expect(said(two)).toBe("# 2 payments hang");
    expect(figure(now(two), 1)).toMatchObject({ figure: "2", sign: "needs a look" });
    expect(asks("hang", now(two), NOW)).toEqual([{ company: A, payment: "00000000-0000-5000-8000-000000000001", minutes: 90 }, { company: A, payment: "00000000-0000-5000-8000-000000000000", minutes: 40 }]);
    expect(asks("hang", now(two, 16), NOW)).toEqual([]);
    expect(asks("parts", now([...log, ...part]), NOW).find((r) => r.part === "mail")!.sign).toBe("off");
  });
});

describe("what is on", () => {
  it("is each part of parts.json: on, off, on and not started, or not known", async () => {
    const beat = await round({ on: ["vault", "monitor", "mail"] });
    logEvent("error", "azure_part_not_started", { part: "mail", error: new Error("x") });
    const of = (logs: Logs) => Object.fromEntries(asks("parts", logs, NOW).map((r) => [r.part, r.sign]));
    expect(Object.keys(of({}))).toEqual(PARTS);
    expect(of(now([...beat, ...lines("azure_part_not_started")]))).toMatchObject({ vault: "on", monitor: "on", mail: "needs a look", backup: "off", m365: "off", auditCopy: "off" });
    expect(new Set(Object.values(of({})))).toEqual(new Set(["not known"]));
    // Two stand beside the server: it knows that they were put there with it, and not whether they work. So never "on", nor "needs a look".
    const near = now(await round({ on: ["monitor", "ask", "sentinel", "load"] }));
    expect(of(near)).toMatchObject({ ask: "on", speech: "off", sentinel: "beside it", load: "beside it" });
    expect(Object.fromEntries(asks("parts", near, NOW, "nl").map((r) => [r.part, r.sign]))).toMatchObject({ sentinel: "ernaast", load: "ernaast" });
    expect(of(now(await round({ on: ["monitor"] })))).toMatchObject({ sentinel: "off", load: "off" });
    for (const l of ["en", "nl"] as const) for (const n of BESIDES) expect(WORDS[l][`p_${n}`]).toMatch(l === "en" ? /Purser only knows that it is there$/ : /Purser weet alleen dat het er is$/);
    // "mail" is not "email", and "events" is not a part of another word.
    expect(of(now(await round({ on: ["monitorx"] }))).monitor).toBe("off");
  });
  it("the copy and the lab say off when they are off, and only then", async () => {
    const off = now(await round({ on: ["monitor"] })), on = now(await round({ on: ["monitor", "backup", "fraudlab"] }));
    for (const place of [4, 5]) {
      expect(figure(off, place)).toMatchObject({ figure: "off", sign: "off" });
      expect(figure(off, place, "nl")).toMatchObject({ figure: "uit", sign: "uit" });
      expect(figure(on, place)).toMatchObject({ figure: "?", sign: "not known" });
      expect(figure({}, place)).toMatchObject({ figure: "?", sign: "not known" });
    }
  });
});

describe("the copies", () => {
  it("the nightly one and its trial, from what the clock and the drill's job really write", async () => {
    const blobs = new FakeBlobs(), host = await NodeHost.start({ dataDir: join(root, "backup"), create: true, lease: localLease(join(root, "backup-lease")), env: {} as never, prepare: async () => undefined });
    let t = NOW - 7 * HOUR;
    try {
      const b = await startBackup({ settings: readBackupSettings(BACKUP)!, token, sql, host, docs: { get: async () => null, list: async () => ({ objects: [], truncated: false }) } as never, now: () => t, everyMs: DAY, lookMs: 1, looks: 1, againMs: 1, fetch: blobs.fetch });
      await b.tick();
      expect(await backupDrillJob(BACKUP, { token, fetch: blobs.fetch, now: () => new Date(t), under: join(root, "drill") })).toBeTypeOf("number");
      t += 2 * HOUR; await b.tick(); await b.stop();
    } finally { await host.stop(); }
    const beat = await round(), made = lines("backup_made"), state = lines("backup_state").at(-1)!, passed = (JSON.parse(state) as { drill_passed: boolean }).drill_passed;
    expect([made.length, typeof passed]).toEqual([1, "boolean"]);
    expect(figure(now([...beat, state]), 4)).toMatchObject({ figure: "7 hours", sign: passed ? "well" : "needs a look" });
    const nights = asks("nights", { lines: [[420, made[0]!], [5, state]] }, NOW);
    const of = (what: string) => nights.filter((r) => r.what === what);
    expect([nights.length, of("Copy").length, of("Trial").length]).toEqual([2, 1, 1]);
    expect(of("Copy")[0]).toMatchObject({ sign: "well", files: expect.any(Number) as number, megabytes: expect.any(Number) as number, seconds: expect.any(Number) as number });
    expect(of("Trial")[0]).toMatchObject({ sign: passed ? "well" : "needs a look", seconds: expect.any(Number) as number, megabytes: null, files: null });
    logEvent("error", "backup_not_made", { try: 1, again: true, error: new Error("x") });
    expect(asks("nights", now(lines("backup_not_made")), NOW)).toMatchObject([{ what: "Copy", sign: "needs a look", seconds: null }]);
  });

  it.each(STANDS)("the audit log's, kept in a %s: agrees, refused, open or silent, for its own company; off when it is off", async (_, stand) => {
    const at = await stand(), ledgers = new AuditLedgers(), beat = await round({ on: ["monitor", "auditCopy"] }), one = at.copy(), other = at.copy();
    const say = (logs: Logs) => asks("outside", logs, NOW).filter((r) => r.what === "Audit log").map((r) => [r.about, r.sign, r.says]);
    try {
      const db = ledgers.make(A, 3), older = ledgers.copyOf(db);
      ledgers.write(db, 2);
      await (await one.follow(A, db)).refusal();
      expect(say(now([...beat, ...lines("audit_copy_begun")]))).toEqual([[A, "well", "The copy agrees"]]);
      await one.follow(A, ledgers.make(A, 0, older));
      const refused = lines("audit_copy_refused");
      expect(say({ lines: [...lines("audit_copy_begun").map((l) => [90, l] as const), ...now([...beat, ...refused]).lines!] })).toEqual([[A, "needs a look", "The copy says otherwise. Nothing is paid"]]);
      at.onlyGrows(false);
      await other.follow(B, ledgers.make(B, 1));
      expect(say(now([...beat, ...lines("audit_copy_not_kept")]))).toEqual([[B, "needs a look", "The copy could be changed, so it proves nothing"]]);
    } finally { await at.stop(); ledgers.end(); }
    expect(say(now(await round({ on: ["monitor"] })))).toEqual([["", "off", "No second copy: this part is off"]]);
    expect(asks("outside", {}, NOW).map((r) => r.sign)).toEqual(["not known", "not known"]);
  });
});

describe("the door", () => {
  it("each row the monitor sent, once though Azure took it twice, by day and by kind; never a whole address", async () => {
    const at = (h: number) => new Date(NOW - h * HOUR);
    for (const [kind, h, route] of [["auth.failure", 1, "GET /v1/me"], ["passkey.failure", 2, "POST /v1/passkeys/login"], ["access.denied", 3, "POST /v1/engine/approve"], ["rate.limited", 30, "GET /v1/me"], ["honeytoken.used", 4, "GET /v1/me"], ["data.export", 1, "GET /v1/export"]] as const)
      await sql.run("INSERT INTO security_log (at, kind, ip, route, status, detail_json) VALUES (?, ?, '203.0.113.0/24', ?, 403, '{}')", [at(h).toISOString(), kind, route]);
    await round();
    const rows = sent.map((r) => ({ ...r, TimeGenerated: new Date(String(r.TimeGenerated)), At: new Date(String(r.At)) })), twice: Logs = { ...now(await round()), security: [...rows, ...rows] };
    expect(rows.filter((r) => typeof (r as Row).RowId === "number")).toHaveLength(6);
    expect(asks("door", twice, NOW)).toEqual([
      { day: new Date("2026-12-30"), sign_in: 0, not_allowed: 0, too_many: 1, forged: 0 }, { day: new Date("2026-12-31"), sign_in: 2, not_allowed: 1, too_many: 0, forged: 1 }]);
    expect(figure(twice, 3)).toMatchObject({ figure: "4" });
    const who = asks("strangers", twice, NOW);
    expect(who).toHaveLength(5);
    expect(who.every((r) => r.network === "203.0.113.0/24" && r.times === 1)).toBe(true);
    expect(asks("outside", twice, NOW)[0]).toMatchObject({ what: "Security log", sign: "well", says: "All of it is here" });
    // Every kind it asks for is one of the log's own.
    for (const k of Object.values(QUERIES).join().match(/'[a-z]+\.[a-z_]+'/g)!) expect(SECURITY_KINDS as readonly string[]).toContain(k.slice(1, -1));
  });
});

describe("under the bonnet", () => {
  it("how long the engines take and the signs of life, by the hour; an hour without a call is not there", async () => {
    const quick = await round({ times: { calls: 4, half_ms: 20, slow_ms: 100, most_ms: 200 } }), slow = await round({ times: { calls: 9, half_ms: 60, slow_ms: 5_000, most_ms: 9_000 } }), idle = await round({ times: { calls: 0, half_ms: null, slow_ms: null, most_ms: null } });
    const beat = (l: string[]) => l.find((x) => x.includes("azure_monitor_beat"))!, logs: Logs = { lines: [[70, beat(quick)], [75, beat(slow)], [130, beat(idle)]] };
    expect(asks("engine", logs, NOW)).toEqual([{ hour: new Date(NOW - 2 * HOUR), half: 40, slow: 5_000 }]);
    expect(asks("beats", logs, NOW)).toEqual([{ hour: new Date(NOW - 3 * HOUR), beats: 1 }, { hour: new Date(NOW - 2 * HOUR), beats: 2 }]);
  });
  it("faults by their names and how often, never their words", async () => {
    logEvent("error", "node_host_alarm_failed", { company: A, error: new Error("planted words") }); logEvent("warn", "cron_still_going", { cron: "x" }); logEvent("info", "migrations_ran", {});
    const all = asks("faults", { lines: [...said.map((l) => [5, l] as const), [50, said[0]!]], job: [[9, said[1]!]] }, NOW);
    expect(all).toEqual([{ event: "node_host_alarm_failed", sign: "fault", times: 2, last_at: new Date(NOW - 5 * MIN) }, { event: "cron_still_going", sign: "warning", times: 2, last_at: new Date(NOW - 5 * MIN) }]);
    expect(JSON.stringify(all)).not.toContain("planted");
  });
});

describe("what is drawn", () => {
  it("is a column that its query gives, under a label; and every state a query can say has a sign of its own", async () => {
    await invoice(A, { status: "blocked", codes: [["duplicate", "block"]] });
    const beat = await round({ stuck: [40], on: ["monitor", "auditCopy", "backup"] });
    logEvent("info", "backup_made", { files: 3, bytes: 5_000_000, seconds: 4 }); logEvent("error", "x_failed", {});
    logEvent("info", "fraud_lab_night", { night: "2026-12-31", result: "done", forged_held: 9, forged_passed: 1, honest_held: 0 });
    const logs: Logs = { lines: [...beat, ...said.slice(-3, -1)].map((l) => [2, l]), job: [[500, said.at(-1)!]], security: [{ TimeGenerated: new Date(NOW - HOUR), At: new Date(NOW - HOUR), Source: "purser-azure", RowId: 1, Kind: "auth.failure", Ip: "203.0.113.0/24", Route: "GET /v1/me" }] };
    const signs = new Set<string>();
    for (const i of all(board("en").items).filter((x) => x.type === 3 && x.content.queryType === 0)) {
      const rows = asks(i.name, logs, NOW), has = Object.keys(rows[0] ?? {}), { chartSettings: c, gridSettings: g, tileSettings: t } = i.content;
      expect(rows.length, i.name).toBeGreaterThan(0);
      const formatters = [...(g?.formatters ?? []), ...Object.values(t ?? {}).filter((x): x is Formatter => typeof x === "object")];
      for (const col of [...(c ? [c.xAxis, ...c.yAxis, ...c.seriesLabelSettings.map((s) => s.seriesName)] : []), ...(g?.labelSettings.map((l) => l.columnId) ?? []), ...formatters.map((f) => f.columnMatch)]) expect(has, `${i.name} draws ${col}`).toContain(col);
      if (c) expect(c.seriesLabelSettings.map((s) => s.seriesName)).toEqual(c.yAxis);
      // Nothing is shown under a name that nobody wrote: a column has its label, or is hidden.
      if (g) expect(has.filter((k) => !g.labelSettings.some((l) => l.columnId === k)), i.name).toEqual(formatters.filter((f) => f.formatter === 5).map((f) => f.columnMatch));
      for (const f of formatters) for (const s of f.formatOptions?.thresholdsGrid ?? []) if (s.thresholdValue) signs.add(s.thresholdValue);
    }
    const says = [...new Set(Object.values(QUERIES).join().match(/@@[sl]_\w+@@/g)!.map((x) => WORDS.en[x.slice(2, -2)]!))];
    // What is only kept, or stands beside the server, is no state it knows: it has no sign.
    expect([...signs].sort()).toEqual(says.filter((s) => s !== WORDS.en.s_kept && s !== WORDS.en.s_beside).sort());
  });
  it("in colours of the portal's own by their names, and red only for who was refused and for a forged invoice that got through", () => {
    const series = all(board("en").items).flatMap((i: Item) => (i.content.chartSettings?.seriesLabelSettings ?? []).map((s) => ({ of: i.name, ...s })));
    expect(series.filter((s) => s.color.startsWith("red")).map((s) => `${s.of} ${s.seriesName}`)).toEqual(["lab missed", "door sign_in", "door not_allowed"]);
    expect(series.map((s) => s.color).filter((c) => !["turquoise", "blue", "blueDark", "lightBlue", "grayBlue", "redBright", "redDark"].includes(c))).toEqual([]);
    expect(readFileSync(`${BOARD}/page.json`, "utf8")).not.toMatch(/purple|pink|magenta|orange|yellow/);
  });
});
