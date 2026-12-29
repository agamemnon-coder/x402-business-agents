// The alarms of the Azure sandbox (infra/azure/services/monitor.bicep and monitor/*.kql), each asked of lines the server's own
// code wrote: caught here from the code that writes them, put in the table's columns as Azure does, and looked at in the window
// the template gives. For each: what rings, and what must not. The queries run in test/support/kql.ts, which is not Azure.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { azureMonitor } from "../cloud/node-host/azure/monitor.js";
import { STREAM } from "../cloud/node-host/azure/monitorLog.js";
import { NodeHost } from "../cloud/node-host/host.js";
import { cloudflareWords, FileLatch, openLedgerFile } from "../cloud/node-host/ledgerFile.js";
import { localLease } from "../cloud/node-host/localLease.js";
import { noteAlarmPush, sendAlarmPushes } from "../cloud/src/alarmPush.js";
import { engineStubs } from "../cloud/src/engine/client.js";
import { logEvent } from "../cloud/src/log.js";
import { sqliteSql } from "../cloud/src/node.js";
import { alarmRules } from "../src/lib/securityEvents.js";
import { kql, type Row } from "./support/kql.js";

vi.mock("cloudflare:workers", () => import("../cloud/node-host/workers.js"));
vi.mock("../cloud/src/engine/hostWorker.js", () => ({ openHost: async () => { throw new Error("this company's engine does not open"); } }));

const DIR = "infra/azure/services", BICEP = readFileSync(`${DIR}/monitor.bicep`, "utf8");
const MIN = 60_000, NOW = Date.parse("2026-12-29T23:00:00.000Z"), A = "t_alphaalpha01", B = "t_bravobravo02";
/** Each rule as the template has it: its query's file, and how far back it looks. */
const RULES = [...BICEP.matchAll(/name: '([a-z-]+)'\s+severity: ([12])\s+window: 'PT(\d+)M'\s+every: 'PT(\d+)M'\s+query: loadTextContent\('(monitor\/[a-z]+\.kql)'\)/g)]
  .map((m) => ({ name: m[1]!, window: Number(m[3]) * MIN, every: Number(m[4]) * MIN, file: m[5]!, query: readFileSync(`${DIR}/${m[5]!}`, "utf8") }));

type At = [minutesAgo: number, line: string];
/** The rules that ring at NOW over these lines, each its number of minutes old. */
function ring(lines: readonly At[], app = "purser"): string[] {
  const rows: Row[] = lines.map(([ago, line]) => ({ TimeGenerated: new Date(NOW - ago * MIN), ContainerAppName: app, Log: line, Stream: "stderr" }));
  return RULES.filter((r) => kql(r.query, { ContainerAppConsoleLogs: rows.filter((x) => (x.TimeGenerated as Date).getTime() > NOW - r.window) }).length > 0).map((r) => r.name).sort();
}
const every = (line: string, ...minutesAgo: number[]): At[] => minutesAgo.map((m) => [m, line]);

const root = mkdtempSync(join(tmpdir(), "purser-monitor-"));
let said: string[] = [];
beforeEach(() => { said = []; for (const k of ["log", "warn", "error"] as const) vi.spyOn(console, k).mockImplementation((l: unknown) => { said.push(String(l)); }); });
afterEach(() => { vi.restoreAllMocks(); });
afterAll(() => { rmSync(root, { recursive: true, force: true }); });
/** The one line of this event that the code wrote since the test began. */
const line = (event: string): string => { const l = said.filter((x) => (JSON.parse(x) as { event: string }).event === event); expect(l.length, event).toBeGreaterThan(0); return l[0]!; };

const settings = { endpoint: "https://x1.ingest.monitor.azure.com", rule: `dcr-${"0".repeat(32)}`, identity: "00000000-1111-2222-3333-444444444444" };
/** One round of the monitor, over payouts of this age. */
async function round(o: { status?: number; stuck?: number; closed?: boolean } = {}): Promise<void> {
  const sql = sqliteSql();
  await azureMonitor({
    settings, token: { get: async () => "t", forget: () => undefined }, sql, now: () => NOW, fetch: async () => new Response(null, { status: o.status ?? 204 }),
    ledgers: () => [{ company: A, read: o.closed ? null : (q) => (q.includes("sqlite_master") ? [{ name: "transfers" }] : o.stuck ? [{ since: new Date(NOW - o.stuck * MIN).toISOString() }] : []) }],
  }).round();
  sql.close();
}
/** What a healthy server writes in an hour. */
async function healthy(): Promise<At[]> {
  const before = said;
  said = [];
  await round();
  logEvent("info", "node_host_ready", {});
  logEvent("warn", "answer_broke_off", { error: new Error("aborted") });
  logEvent("error", "log_shipping.off", { source: "purser-cloud", problem: "no log sink is set" });
  const beat = line("azure_monitor_beat");
  const out = [...every(beat, 2, 7, 12, 17, 22, 27, 32), ...said.filter((l) => l !== beat).flatMap((l) => every(l, 1, 6, 11, 16, 21))];
  said = before;
  return out;
}

describe("the template", () => {
  it("has the six alarms that read the log, and every query file belongs to one", () => {
    expect(RULES.map((r) => r.name).sort()).toEqual(["alarm-keeps-failing", "disk-full", "ledger-refused", "no-sign-of-life", "nobody-was-told", "payment-stuck"]);
    expect(readdirSync(`${DIR}/monitor`).map((f) => `monitor/${f}`).sort()).toEqual(RULES.map((r) => r.file).sort());
    // Looked at more often than its window is long: no line falls between two looks.
    for (const r of RULES) expect(r.every, r.name).toBeLessThanOrEqual(r.window / 2);
  });

  it("the way in takes exactly the columns that are sent, and the stream is the one the server names", async () => {
    const declared = [...BICEP.slice(BICEP.indexOf("var columns = ["), BICEP.indexOf("resource security ")).matchAll(/name: '(\w+)'/g)].map((m) => m[1]!);
    const sql = sqliteSql(), sent: Record<string, unknown>[] = [];
    await azureMonitor({ settings, token: { get: async () => "t", forget: () => undefined }, sql, now: () => NOW, ledgers: () => [], fetch: async () => new Response() }).round();
    await sql.run("INSERT INTO security_log (at, kind, ip, detail_json) VALUES ('2026-12-29T22:59:00.000Z', 'access.denied', 'unknown', '{}')");
    await azureMonitor({ settings, token: { get: async () => "t", forget: () => undefined }, sql, now: () => NOW, ledgers: () => [], fetch: async (_u, i) => { sent.push(...JSON.parse(String(i.body)) as Record<string, unknown>[]); return new Response(null, { status: 204 }); } }).round();
    sql.close();
    expect(sent).toHaveLength(2);
    for (const r of sent) expect(Object.keys(r)).toEqual(declared);
    expect(BICEP).toContain(`'${STREAM}': { columns: columns }`);
  });

  it("gives the server's identity one role, to send to one rule, and holds no address, subscription or secret", () => {
    expect([...BICEP.matchAll(/scope: (\w+)\n\s+properties: \{\n\s+principalId: (\w+)\./g)].map((m) => [m[2], m[1]])).toEqual([["server", "intake"], ["alarms", "workspace"]]);
    expect(BICEP).toMatch(/@secure\(\)\n@minLength\(6\)\n@description\([^\n]+\nparam tell string/);
    expect(BICEP).not.toMatch(/[\w.+-]+@[\w-]+\.[a-z]{2,}(?!\w)(?<!@\d{4})/i);
    expect(BICEP.replace(/'[0-9a-f-]{36}' \/\/ (?:Monitoring Metrics Publisher|Log Analytics Reader)/g, "")).not.toMatch(/[0-9a-f]{8}-[0-9a-f]{4}-/);
  });
});

describe("a healthy server", () => {
  it("rings nothing", async () => { expect(ring(await healthy())).toEqual([]); });
  it("another app's lines, in the same workspace, are not this server's", async () => {
    await round({ stuck: 40 });
    expect(ring(every(line("azure_monitor_payment_stuck"), 1), "another")).toEqual(["no-sign-of-life"]);
  });
});

describe("a payment stands SUBMITTING", () => {
  it("rings at the first line", async () => {
    const fine = await healthy();
    await round({ stuck: 16 });
    expect(ring([...fine, ...every(line("azure_monitor_payment_stuck"), 3)])).toEqual(["payment-stuck"]);
  });
  it("not for one under way for a moment, nor for one an hour ago", async () => {
    const fine = await healthy();
    await round({ stuck: 14 });
    expect(said.join()).not.toContain("payment_stuck");
    await round({ stuck: 16 });
    expect(ring([...fine, ...every(line("azure_monitor_payment_stuck"), 60)])).toEqual([]);
  });
  it("a ledger that could not be asked: not for one round, but for three", async () => {
    const fine = await healthy();
    await round({ closed: true });
    const unknown = line("azure_monitor_payments_unknown");
    expect(ring([...fine, ...every(unknown, 2, 7)])).toEqual([]);
    expect(ring([...fine, ...every(unknown, 2, 7, 12)])).toEqual(["payment-stuck"]);
  });
});

describe("a ledger, an alarm and a disk, on the real host", () => {
  let n = 0;
  /** A host with two companies' files, stopped; then as `change` leaves the folder. */
  async function host(change: (dir: string) => void, then: (h: NodeHost) => Promise<void> = async () => undefined): Promise<void> {
    const dir = join(root, String(++n)), start = (create: boolean) => NodeHost.start({ dataDir: join(dir, "d"), create, lease: localLease(join(dir, "l")), env: { RP_ID: "cloud.test", ORIGIN: "https://cloud.test" }, alarmCheckMs: 10 });
    mkdirSync(dir);
    const one = await start(true);
    for (const id of [A, B]) await (engineStubs(one.namespace)(id)).status().catch(() => undefined);
    await one.stop();
    said = [];
    change(join(dir, "d"));
    const two = await start(false);
    try { await then(two); } finally { await two.stop(100); }
  }

  it("a damaged ledger rings at once", async () => {
    await host((d) => { writeFileSync(join(d, "companies", `${A}.sqlite`), "not a database".repeat(500)); });
    const refused = line("node_host_ledger_refused");
    expect(JSON.parse(refused)).toMatchObject({ level: "error", company: A, error: expect.stringContaining("nothing is paid from it") });
    expect(ring([...(await healthy()), ...every(refused, 4)])).toEqual(["ledger-refused"]);
  });

  it("one that only another process holds, which the server tries again itself: not for a moment, but when it goes on", async () => {
    // As cloud/node-host/host.ts writes it on the branch wip/azure-http, with when it tries again.
    logEvent("error", "node_host_ledger_refused", { company: A, error: new Error(`the ledger of ${A} is not opened: another process holds it; nothing is paid from it`), again_ms: 4000 });
    const held = line("node_host_ledger_refused"), fine = await healthy();
    expect(ring([...fine, ...every(held, 5, 4.9, 4.8, 4.7, 4.5, 4)])).toEqual([]);
    expect(ring([...fine, ...every(held, 12, 11.9, 11, 9, 5, 1)])).toEqual(["ledger-refused"]);
  });

  it("a file whose disk failed, and a server that does not start for its ledgers, ring; one that does not start for another reason rings by its silence", async () => {
    new FileLatch(`the ledger of ${A}`).see(Object.assign(new Error("disk I/O error"), { code: "SQLITE_IOERR_WRITE" }));
    const bad = join(root, "bad.sqlite");
    writeFileSync(bad, "not a database".repeat(500));
    // As cloud/node-host/main.ts writes what ended it.
    const ended = (e: unknown): string => { said = []; logEvent("error", "node_host_not_started", { error: (e as Error).message }); return line("node_host_not_started"); };
    const failed = line("node_host_file_failed"), fine = await healthy();
    let refused: unknown;
    try { openLedgerFile(bad, { name: "the cloud's database", known: true }); } catch (e) { refused = e; }
    expect(ring([...fine, ...every(failed, 1)])).toEqual(["ledger-refused"]);
    expect(ring([...fine, ...every(ended(refused), 1)])).toEqual(["ledger-refused"]);
    expect(ring([...fine, ...every(ended(new Error("the data folder is not there")), 1)])).toEqual([]);
    expect(ring(every(ended(new Error("the data folder is not there")), 1, 3, 5))).toEqual(["no-sign-of-life"]);
  });

  it("an alarm that keeps failing rings; a fault of one minute does not, nor two companies' together", async () => {
    await host(() => undefined, async () => { await vi.waitFor(() => { expect(said.join()).toContain("node_host_alarm_failed"); }, { timeout: 20_000 }); });
    const a = line("node_host_alarm_failed"), other = a.replaceAll(A, "t_other00001").replaceAll(B, "t_other00001"), fine = await healthy();
    expect(JSON.parse(a)).toMatchObject({ level: "error", company: expect.stringMatching(/^t_/), error: "whether this company is open could not be read" });
    // As it is rung again: after 2 seconds, doubling.
    expect(ring([...fine, ...every(a, 5, 4.97, 4.9, 4.77, 4.5, 4)])).toEqual([]);
    expect(ring([...fine, ...every(a, 14, 13.9, 13.8), ...every(other, 5, 4.9, 4.8)])).toEqual([]);
    expect(ring([...fine, ...every(a, 21, 16, 11, 6, 1)])).toEqual(["alarm-keeps-failing"]);
  }, 40_000);

  it("a full disk rings, in SQLite's words, the host's or the system's; the word in another field does not", async () => {
    const fine = await healthy();
    const wrote = (event: string, fields: Record<string, unknown>): At[] => { said = []; logEvent("error", event, fields); return every(said[0]!, 1); };
    const full = cloudflareWords(Object.assign(new Error("database or disk is full"), { code: "SQLITE_FULL" }));
    expect(ring([...fine, ...wrote("node_host_alarm_failed", { company: A, error: full })])).toEqual(["disk-full"]);
    // As cloud/node-host/host.ts writes it on the branch wip/azure-http.
    expect(ring([...fine, ...wrote("node_host_disk_full", { company: A, error: new Error("the disk was full: what this company was to keep may be missing") })])).toEqual(["disk-full"]);
    expect(ring([...fine, ...wrote("request_failed", { error: "ENOSPC: no space left on device, write" })])).toEqual(["disk-full"]);
    expect(ring([...fine, ...wrote("mail_refused", { company: A, reason: "the sender says: my disk is full", event_note: "node_host_disk_full" })])).toEqual([]);
  });
});

describe("no sign of life", () => {
  it("rings without any line at all, and with every line but the beat", async () => {
    expect(ring([])).toEqual(["no-sign-of-life"]);
    const fine = await healthy();
    expect(ring(fine.filter(([, l]) => !l.includes("azure_monitor_beat")))).toEqual(["no-sign-of-life"]);
    // Somebody else's text about it is no beat.
    logEvent("warn", "answer_broke_off", { error: new Error("azure_monitor_beat") });
    expect(ring(every(said.at(-1)!, 1))).toEqual(["no-sign-of-life"]);
  });
  it("rings a quarter of an hour after the last one, not after one that is late", async () => {
    await round();
    const beat = line("azure_monitor_beat");
    expect(ring(every(beat, 14, 19, 24))).toEqual([]);
    expect(ring(every(beat, 16, 21, 26))).toEqual(["no-sign-of-life"]);
  });
});

describe("nobody was told", () => {
  /** Purser's own push for a security alarm, sent to a topic that answers this; no topic: none is set. */
  async function push(topic: number | null): Promise<void> {
    const sql = sqliteSql(), now = new Date(NOW);
    await noteAlarmPush(sql, { kind: "tamper.alarm", tenant: null, actor: "purser", detail: { what: "x" } } as Parameters<typeof noteAlarmPush>[1], now, alarmRules(undefined));
    await sendAlarmPushes({ sql, outbound: async () => new Response(null, { status: topic ?? 200 }), operatorNtfy: topic ? { url: "https://ntfy.sh/a-test" } : undefined }, now);
    sql.close();
  }
  it("a security alarm without anywhere to go rings at once; one the topic refused, when it goes on; one it took, never", async () => {
    const fine = await healthy();
    await push(200);
    expect(said.join()).not.toContain("alarm_push");
    await push(null);
    expect(ring([...fine, ...every(line("alarm_push_off"), 1)])).toEqual(["nobody-was-told"]);
    await push(503);
    const failed = line("alarm_push_failed");
    expect(ring([...fine, ...every(failed, 1, 6)])).toEqual([]);
    expect(ring([...fine, ...every(failed, 1, 6, 11)])).toEqual(["nobody-was-told"]);
  });
  it("the security log that does not reach Azure rings when it goes on; the owner's other sink is not this one's", async () => {
    const fine = await healthy(), sql = sqliteSql();
    logEvent("error", "log_shipping.failed", { source: "purser-cloud", problem: "the sink answered HTTP 500" });
    expect(ring([...fine, ...every(line("log_shipping.failed"), 1, 6, 11, 16)])).toEqual([]);
    said = [];
    const m = azureMonitor({ settings, token: { get: async () => "t", forget: () => undefined }, sql, now: () => NOW, ledgers: () => [], fetch: async () => new Response(null, { status: 403 }) });
    await m.round();
    await sql.run("INSERT INTO security_log (at, kind, ip, detail_json) VALUES ('2026-12-29T22:59:00.000Z', 'access.denied', 'unknown', '{}')");
    await m.round();
    sql.close();
    expect(ring([...fine, ...every(line("log_shipping.failed"), 1, 6)])).toEqual([]);
    expect(ring([...fine, ...every(line("log_shipping.failed"), 1, 6, 11)])).toEqual(["nobody-was-told"]);
  });
});

describe("the stand-in for Kusto", () => {
  const T = { T: [{ a: "x", n: 1 }, { a: "y", n: null }] as Row[] };
  it("throws on what it does not know, so a query cannot pass by being misread", () => {
    for (const q of ["T | take 1", "T | where b == 'x'", "U | where a == 'x'", "T | extend first = a", "T | summarize n = avg(n)", "T | where strlen(a) == 1", "T | where a has 'x'", "T | where a == \"x\"", "T where a == 'x'", "T | summarize n = count(a)"]) expect(() => kql(q, T), q).toThrow("kql:");
  });
  it("counts to nought without rows, and leaves nulls out", () => {
    expect(kql("T | where a == 'z' | summarize c = count(), m = max(n)", T)).toEqual([{ c: 0, m: null }]);
    expect(kql("T | where a == 'z' | summarize c = count() by a", T)).toEqual([]);
    expect(kql("T | summarize m = max(n), l = min(n)", T)).toEqual([{ m: 1, l: 1 }]);
    expect(kql("T | where n - 1 >= 0", T)).toHaveLength(1);
    expect(kql("T | where isnull(n) or a == 'x' and n == 2", T)).toEqual([{ a: "y", n: null }]);
  });
});
