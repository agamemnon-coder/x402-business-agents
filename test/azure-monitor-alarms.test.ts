// The alarms of the Azure sandbox (infra/azure/services/monitor.bicep and monitor/*.kql), each asked of lines the server's own
// code wrote: caught here from the code that writes them, put in the table's columns as Azure does, and looked at in the window
// the template gives. For each: what rings, and what must not; and which e-mails that makes over hours, when one fault stands and
// another begins. The queries run in test/support/kql.ts, which is not Azure, and neither is mails() below.
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BACKUP_LATE_MS, DRILL_LATE_MS, startBackup } from "../cloud/node-host/azure/backup.js";
import { backupDrillJob } from "../cloud/node-host/azure/backupDrill.js";
import { readBackupSettings } from "../cloud/node-host/azure/backupSettings.js";
import { consumer } from "../cloud/node-host/azure/mailConsumer.js";
import { entryOf, entryText, paymentFacts } from "../cloud/node-host/azure/evidenceEntry.js";
import { serviceBusQueue } from "../cloud/node-host/azure/mailBus.js";
import { mailDrop, readScanResult } from "../cloud/node-host/azure/mailDrop.js";
import { azureMonitor, type CompanyLedger } from "../cloud/node-host/azure/monitor.js";
import { STREAM } from "../cloud/node-host/azure/monitorLog.js";
import { NodeHost } from "../cloud/node-host/host.js";
import { cloudflareWords, FileLatch, openLedgerFile } from "../cloud/node-host/ledgerFile.js";
import { localLease } from "../cloud/node-host/localLease.js";
import type { CompanyStorage } from "../cloud/node-host/storage.js";
import { noteAlarmPush, sendAlarmPushes } from "../cloud/src/alarmPush.js";
import { engineStubs } from "../cloud/src/engine/client.js";
import { logEvent } from "../cloud/src/log.js";
import { sqliteSql } from "../cloud/src/node.js";
import { alarmRules } from "../src/lib/securityEvents.js";
import { AuditLedgers, newest } from "./support/auditLedger.js";
import { testCloud } from "./support/cloud.js";
import { Books, dossierOf, invoice, withEvidence } from "./support/evidenceDesk.js";
import { FakeAzureMail } from "./support/fakeAzureMail.js";
import { BACKUP, FakeBlobs, token } from "./support/fakeBlobs.js";
import { FakeLedger } from "./support/fakeLedger.js";
import { kql, type Row } from "./support/kql.js";
import { STANDS } from "./support/copyStands.js";

vi.mock("cloudflare:workers", () => import("../cloud/node-host/workers.js"));
vi.mock("../cloud/src/engine/hostWorker.js", () => ({ openHost: async () => { throw new Error("this company's engine does not open"); } }));

const DIR = "infra/azure/services", BICEP = readFileSync(`${DIR}/monitor.bicep`, "utf8");
const MIN = 60_000, NOW = Date.parse("2026-12-29T23:00:00.000Z"), A = "t_alphaalpha01", B = "t_bravobravo02";
/** Each rule as the template has it: its query's file, and how far back it looks. */
const RULES = [...BICEP.matchAll(/name: '([a-z-]+)'\s+severity: ([12])\s+window: 'PT(\d+)([MH])'\s+every: 'PT(\d+)M'\s+split: \[([^\]]*)\]\s+query: loadTextContent\('(monitor\/[a-z]+\.kql)'\)/g)]
  .map((m) => ({ name: m[1]!, window: Number(m[3]) * (m[4] === "H" ? 60 : 1) * MIN, every: Number(m[5]) * MIN, split: [...m[6]!.matchAll(/'(\w+)'/g)].map((x) => x[1]!), file: m[7]!, query: readFileSync(`${DIR}/${m[7]!}`, "utf8") }));

type At = [minutesAgo: number, line: string];
/** The rules that ring at NOW over these lines, each its number of minutes old. */
function ring(lines: readonly At[], app = "purser"): string[] {
  const rows: Row[] = lines.map(([ago, line]) => ({ TimeGenerated: new Date(NOW - ago * MIN), ContainerAppName: app, Log: line, Stream: "stderr" }));
  return RULES.filter((r) => kql(r.query, { ContainerAppConsoleLogs: rows.filter((x) => (x.TimeGenerated as Date).getTime() > NOW - r.window) }).length > 0).map((r) => r.name).sort();
}
/**
 * The e-mails these lines make, each [its minute, "rule value/value", "fired" or "resolved"], as Microsoft describes alarms that keep
 * their state (alerts-overview, "Alerts and state", read 29 Dec 2026): one alarm for each value of the columns a rule is split on; it
 * sends nothing more while it stands, and is over when its condition was not met for three looks (rules looked at every five minutes)
 * or two (every fifteen). `at` is the minute of the line; `phase` when in its round Azure first looks; `lag` how late a line is there.
 */
type Mail = [minute: number, alarm: string, what: "fired" | "resolved"];
function mails(lines: readonly [at: number, line: string][], until: number, o: { rules?: string[]; phase?: number; lag?: number } = {}): Mail[] {
  const out: Mail[] = [], rows = lines.map(([at, l]) => ({ at, row: { TimeGenerated: new Date(NOW + at * MIN), ContainerAppName: "purser", Log: l, Stream: "stderr" } as Row }));
  for (const r of RULES.filter((x) => !o.rules || o.rules.includes(x.name))) {
    const stands = new Map<string, number>(), every = r.every / MIN;
    for (let t = o.phase ?? 0; t <= until; t += every) {
      const met = new Set(kql(r.query, { ContainerAppConsoleLogs: rows.filter((x) => x.at > t - r.window / MIN && x.at <= t - (o.lag ?? 0)).map((x) => x.row) }).map((row) => [r.name, r.split.map((c) => {
        // What Azure does with an empty value is not known, so there is none.
        if (typeof row[c] !== "string" || !row[c]) throw new Error(`${r.name} is split on ${c}, and a row has none`);
        return row[c];
      }).join("/")].join(" ").trim()));
      for (const k of met) { if (!stands.has(k)) out.push([t, k, "fired"]); stands.set(k, 0); }
      for (const [k, not] of [...stands]) if (!met.has(k)) { if (not + 1 >= (every < 15 ? 3 : 2)) { stands.delete(k); out.push([t, k, "resolved"]); } else stands.set(k, not + 1); }
    }
  }
  return out.sort((a, b) => a[0] - b[0]);
}
/** The same line again and again: from this minute, each so many minutes, up to that one. */
const again = (line: string, from: number, step: number, to: number): [number, string][] => { const out: [number, string][] = []; for (let t = from; t <= to; t += step) out.push([t, line]); return out; };
const DAY = 24 * 60;
const every = (line: string, ...minutesAgo: number[]): At[] => minutesAgo.map((m) => [m, line]);

const root = mkdtempSync(join(tmpdir(), "purser-monitor-"));
let said: string[] = [];
beforeEach(() => { said = []; for (const k of ["log", "warn", "error"] as const) vi.spyOn(console, k).mockImplementation((l: unknown) => { said.push(String(l)); }); });
afterEach(() => { vi.restoreAllMocks(); });
afterAll(() => { rmSync(root, { recursive: true, force: true }); });
/** The one line of this event that the code wrote since the test began. */
const line = (event: string): string => { const l = said.filter((x) => (JSON.parse(x) as { event: string }).event === event); expect(l.length, event).toBeGreaterThan(0); return l[0]!; };

const settings = { endpoint: "https://x1.ingest.monitor.azure.com", rule: `dcr-${"0".repeat(32)}`, identity: "00000000-1111-2222-3333-444444444444" };
/** One round of the monitor, over a company with a payout of this age. */
async function round(o: { status?: number; stuck?: number; closed?: boolean; company?: string; payment?: string } = {}): Promise<void> {
  const sql = sqliteSql();
  await azureMonitor({
    settings, token: { get: async () => "t", forget: () => undefined }, sql, now: () => NOW, fetch: async () => new Response(null, { status: o.status ?? 204 }),
    ledgers: () => [{ company: o.company ?? A, read: o.closed ? null : (q) => (q.includes("sqlite_master") ? [{ name: "transfers" }] : o.stuck ? [{ payment: o.payment ?? "00000000-0000-5000-8000-000000000001", since: new Date(NOW - o.stuck * MIN).toISOString() }] : []) }],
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
  it("has the seven alarms that read the log, and every query file belongs to one", () => {
    expect(RULES.map((r) => r.name).sort()).toEqual(["alarm-keeps-failing", "disk-full", "ledger-refused", "needs-a-look", "no-sign-of-life", "nobody-was-told", "payment-stuck"]);
    expect(readdirSync(`${DIR}/monitor`).map((f) => `monitor/${f}`).sort()).toEqual(RULES.map((r) => r.file).sort());
    // Looked at more often than its window is long: no line falls between two looks.
    for (const r of RULES) expect(r.every, r.name).toBeLessThanOrEqual(r.window / 2);
  });

  it("each rule has an alarm of its own for each value it is split on; where one fault could hide another it is split", () => {
    expect(Object.fromEntries(RULES.map((r) => [r.name, r.split]))).toEqual({
      "payment-stuck": ["company", "payment"], "ledger-refused": ["company"], "alarm-keeps-failing": ["company"], "nobody-was-told": ["event", "about"], "needs-a-look": ["event", "about"],
      // One server, and one disk.
      "no-sign-of-life": [], "disk-full": [],
    });
    expect(BICEP).toContain("dimensions: map(rule.split, column => { name: column, operator: 'Include', values: ['*'] })");
    expect(BICEP.match(/failingPeriods: \{ numberOfEvaluationPeriods: 1, minFailingPeriodsToAlert: 1 \}/g)).toHaveLength(1);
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
  it("a ledger that could not be asked: not for one round, but for three, and as an alarm of its own", async () => {
    const fine = await healthy();
    await round({ closed: true });
    const unknown = line("azure_monitor_payments_unknown");
    expect(ring([...fine, ...every(unknown, 2, 7)])).toEqual([]);
    expect(ring([...fine, ...every(unknown, 2, 7, 12)])).toEqual(["ledger-refused"]);
  });
  it("nobody's list of companies, and the cloud's database that does not answer, are every company's", async () => {
    logEvent("error", "azure_monitor_payments_unknown", { company: null, error: new Error("the host has stopped") });
    logEvent("error", "azure_monitor_no_beat", { error: new Error("it is closed") });
    for (const l of said) expect(mails(again(l, 0, 5, 60), 60, { rules: ["ledger-refused"] })).toEqual([[10, "ledger-refused every company", "fired"]]);
  });
});

describe("one fault that stands does not keep the next one silent", () => {
  /** What the monitor says in each round while this is so. */
  const says = async (event: string, o: Parameters<typeof round>[0]): Promise<string> => { said = []; await round(o); return line(event); };
  const fired = (m: Mail[]) => m.filter(([, , what]) => what === "fired").map(([at, alarm]) => [at, alarm]);
  const P1 = "11111111-0000-5000-8000-000000000001", P2 = "22222222-0000-5000-8000-000000000002";

  it("a ledger that has been closed for a day, and then a payment of another company", async () => {
    const closed = await says("azure_monitor_payments_unknown", { closed: true }), stuck = await says("azure_monitor_payment_stuck", { stuck: 16, company: B, payment: P1 });
    expect(mails([...again(closed, 0, 5, DAY + 60), ...again(stuck, DAY, 5, DAY + 60)], DAY + 60, { rules: ["ledger-refused", "payment-stuck"] })).toEqual([[10, `ledger-refused ${A}`, "fired"], [DAY, `payment-stuck ${B}/${P1}`, "fired"]]);
  });

  it("a payment that waits for a person, and then another one: at another company, and at the same", async () => {
    const old = await says("azure_monitor_payment_stuck", { stuck: 900, payment: P1 });
    for (const company of [A, B]) {
      const next = await says("azure_monitor_payment_stuck", { stuck: 16, company, payment: P2 });
      expect(mails([...again(old, 0, 5, DAY + 120), ...again(next, DAY, 5, DAY + 30)], DAY + 120, { rules: ["payment-stuck"] })).toEqual([[0, `payment-stuck ${A}/${P1}`, "fired"], [DAY, `payment-stuck ${company}/${P2}`, "fired"], [DAY + 70, `payment-stuck ${company}/${P2}`, "resolved"]]);
    }
  });

  it("the ledger, and the alarm, of one company, and then of another", () => {
    for (const [event, rule] of [["node_host_ledger_refused", "ledger-refused"], ["node_host_alarm_failed", "alarm-keeps-failing"]] as const) {
      said = [];
      for (const company of [A, B]) logEvent("error", event, { company, error: "x" });
      expect(fired(mails([...again(said[0]!, 0, 5, 300), ...again(said[1]!, 120, 5, 300)], 300, { rules: [rule] })).map(([, alarm]) => alarm), rule).toEqual([`${rule} ${A}`, `${rule} ${B}`]);
    }
  });

  it("a kind of security alarm that cannot be sent, a log that does not reach Azure, and another kind", () => {
    logEvent("error", "alarm_push_off", { rule: "tamper" });
    logEvent("error", "log_shipping.failed", { source: "purser-azure", problem: "the sink answered HTTP 403" });
    logEvent("error", "alarm_push_off", { rule: "integrity" });
    // alarm_push_off comes once an hour (cloud/src/alarmPush.ts): one e-mail all the same, and none that it is over.
    expect(mails([...again(said[0]!, 0, 60, 600), ...again(said[1]!, 100, 5, 600), ...again(said[2]!, 310, 60, 600)], 600, { rules: ["nobody-was-told"] })).toEqual([[0, "nobody-was-told alarm_push_off/tamper", "fired"], [120, "nobody-was-told log_shipping.failed/the security log", "fired"], [315, "nobody-was-told alarm_push_off/integrity", "fired"]]);
  });
});

/** What the host is to answer with once this part is joined to it: every company on its list, null where its file is not open. */
const ledgersOf = (h: NodeHost): CompanyLedger[] => {
  const { list, companies } = h as unknown as { list: { prepare(q: string): { all(): unknown[] } }; companies: Map<string, { storage: CompanyStorage }> };
  return (list.prepare("SELECT name FROM files WHERE name <> 'cloud' ORDER BY name").all() as { name: string }[]).map(({ name }) => {
    const s = companies.get(name)?.storage;
    return { company: name, read: s?.open ? (q) => s.sql.exec(q).toArray() : null };
  });
};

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
    let round = "";
    await host((d) => { writeFileSync(join(d, "companies", `${A}.sqlite`), "not a database".repeat(500)); }, async (h) => {
      const sql = sqliteSql();
      await azureMonitor({ settings, token: { get: async () => "t", forget: () => undefined }, sql, now: () => NOW, ledgers: () => ledgersOf(h), fetch: async () => new Response(null, { status: 204 }) }).round();
      sql.close();
      round = line("azure_monitor_payments_unknown");
    });
    const refused = line("node_host_ledger_refused");
    expect(JSON.parse(refused)).toMatchObject({ level: "error", company: A, error: expect.stringContaining("nothing is paid from it") });
    expect(ring([...(await healthy()), ...every(refused, 4)])).toEqual(["ledger-refused"]);
    // It is said once, and stays refused for hours: one e-mail, and none that it is over until the server was started with a sound one.
    expect(JSON.parse(round)).toMatchObject({ company: A, error: "its ledger is not open" });
    for (let phase = 0; phase < 5; phase++) {
      for (const lag of [0, 2, 5]) {
        const m = mails([[0, refused], ...again(round, 0, 5, 600)], 720, { rules: ["ledger-refused"], phase, lag });
        expect(m.map(([, alarm, what]) => [alarm, what])).toEqual([[`ledger-refused ${A}`, "fired"], [`ledger-refused ${A}`, "resolved"]]);
        expect(m[0]![0]).toBeLessThanOrEqual(5 + lag);
        expect(m[1]![0]).toBeGreaterThan(600);
      }
    }
  });

  /** When this host really tries again what failed, in minutes, over six hours: a company's alarm that never succeeds, on a clock that is moved. */
  async function rhythm(): Promise<{ at: number[]; failed: string }> {
    const at: number[] = [], dir = join(root, "rhythm"), real = () => performance.timeOrigin + performance.now(), start = (create: boolean) => NodeHost.start({ dataDir: join(dir, "d"), create, lease: localLease(join(dir, "l"), real), leaseOptions: { clock: { wall: real, steady: () => performance.now() } }, env: { RP_ID: "cloud.test", ORIGIN: "https://cloud.test" } });
    mkdirSync(dir);
    const one = await start(true);
    await engineStubs(one.namespace)(A).status().catch(() => undefined);
    await one.stop();
    said = [];
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    try {
      const begun = Date.now(), two = await start(false);
      let seen = 0;
      for (let t = 0; t < 6 * 3600; t++) {
        await vi.advanceTimersByTimeAsync(1_000);
        const n = said.filter((l) => l.includes("node_host_alarm_failed")).length;
        for (; seen < n; seen++) at.push((Date.now() - begun) / MIN);
      }
      vi.useRealTimers();
      await two.stop(100);
    } finally { vi.useRealTimers(); }
    return { at, failed: line("node_host_alarm_failed") };
  }

  it("in the host's own rhythm, later each time and then every five minutes, a ledger that is held and an alarm that fails ring once and stay up, whenever Azure looks", async () => {
    const { at, failed } = await rhythm();
    // 2, 4, 8 ... 256 seconds, and from then on 300; seen here to the second.
    const waited = at.slice(1).map((m, i) => (m - at[i]!) * 60);
    waited.forEach((sec, i) => { expect(Math.abs(sec - Math.min(2 * 2 ** i, 300)), `wait ${i}`).toBeLessThanOrEqual(1.1); });
    expect(at.length).toBeGreaterThan(70);
    said = [];
    // The branch wip/azure-http tries a held file again in the very same rhythm (cloud/node-host/host.ts again()).
    logEvent("error", "node_host_ledger_refused", { company: A, error: new Error(`the ledger of ${A} is not opened: another process holds it; nothing is paid from it`), again_ms: 300_000 });
    for (const [rule, l, within] of [["ledger-refused", said[0]!, 20], ["alarm-keeps-failing", failed, 30]] as const) {
      for (let phase = 0; phase < (rule === "ledger-refused" ? 5 : 15); phase += 0.5) {
        for (const lag of [0, 1, 2, 5]) {
          const m = mails(at.map((t) => [t, l]), 6 * 60, { rules: [rule], phase, lag });
          expect(m.map(([, alarm, what]) => [alarm, what]), `${rule}, looked at from minute ${phase}, ${lag} late`).toEqual([[`${rule} ${A}`, "fired"]]);
          expect(m[0]![0]).toBeLessThanOrEqual(within + lag);
        }
      }
    }
  }, 60_000);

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
    const failed = line("node_host_file_failed");
    expect(mails([[1, failed]], 5, { rules: ["ledger-refused"] })).toEqual([[5, `ledger-refused ${A}`, "fired"]]);
    const fine = await healthy();
    let refused: unknown;
    try { openLedgerFile(bad, { name: "the cloud's database", known: true }); } catch (e) { refused = e; }
    expect(ring([...fine, ...every(failed, 1)])).toEqual(["ledger-refused"]);
    expect(ring([...fine, ...every(ended(refused), 1)])).toEqual(["ledger-refused"]);
    expect(mails([[1, ended(refused)]], 5, { rules: ["ledger-refused"] })).toEqual([[5, "ledger-refused every company", "fired"]]);
    expect(ring([...fine, ...every(ended(new Error("the data folder is not there")), 1)])).toEqual([]);
    expect(ring(every(ended(new Error("the data folder is not there")), 1, 3, 5))).toEqual(["no-sign-of-life"]);
  });

  it.each(STANDS)("kept in a %s: a ledger the copy outside refuses rings, for that company; a copy that could be changed too; one that only does not answer does not", async (_, stand) => {
    const fine = await healthy(), at = await stand(), ledgers = new AuditLedgers(), one = at.copy(), two = at.copy(), three = at.copy();
    try {
      const db = ledgers.make(A, 3), older = ledgers.copyOf(db);
      ledgers.write(db, 2);
      expect(await (await one.follow(A, db)).refusal()).toBeNull();
      expect(at.newest(A).seq).toBe(newest(db).seq);
      expect(ring([...fine, ...said.filter((l) => l.includes("audit_copy")).flatMap((l) => every(l, 1))])).toEqual([]);
      await one.follow(A, ledgers.make(A, 0, older));
      const refused = line("audit_copy_refused");
      expect(mails([[1, refused]], 5, { rules: ["ledger-refused"] })).toEqual([[5, `ledger-refused ${A}`, "fired"]]);
      expect(ring([...fine, ...every(refused, 1)])).toEqual(["ledger-refused"]);
      at.onlyGrows(false);
      await two.follow(B, ledgers.make(B, 1));
      expect(mails([[1, line("audit_copy_not_kept")]], 5, { rules: ["ledger-refused"] })).toEqual([[5, `ledger-refused ${B}`, "fired"]]);
      at.onlyGrows(true);
      at.there(false);
      await three.follow(B, ledgers.make(B, 1));
      expect(ring([...fine, ...every(line("audit_copy_no_answer"), 1)])).toEqual([]);
    } finally { await at.stop(); ledgers.end(); }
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

describe("something is left lying", () => {
  const of = (event: string, more: Record<string, unknown> = {}): string => said.find((l) => { const x = JSON.parse(l) as Record<string, unknown>; return x.event === event && Object.entries(more).every(([k, v]) => x[k] === v); }) ?? (() => { throw new Error(`nothing said ${event} ${JSON.stringify(more)}`); })();
  /** The drop with one infected file and one clean mail nobody took, both an hour old, and a message that was given up. */
  async function drop(): Promise<void> {
    const az = new FakeAzureMail(NOW), token = (what: string) => ({ get: async () => `token-for-${what}`, forget: () => undefined });
    const d = mailDrop({ container: az.container, domain: "mail.invalid", token: token("storage"), fetch: az.fetch, now: () => az.now, email: async () => { throw new Error("the database is away"); }, known: async () => null, clean: { add: async () => undefined, of: async () => null, remove: async () => undefined } });
    az.drop("northwind/bad.eml", "x", "Malicious"); az.drop("northwind/good.eml", "y");
    const scans = consumer({ bus: serviceBusQueue({ host: az.host, queue: "mail-scans", dead: "mail-dead", token: token("bus"), fetch: az.fetch, now: () => az.now }), read: readScanResult, handle: (m) => d.take(m), steady: () => az.now });
    for (let i = 0; i < 24; i++) { await scans.one(); az.now += 301_000; }
    await d.sweep();
  }

  it("a clean mail that was not taken, a message given up and a part that did not start each ring, each by itself", async () => {
    const fine = await healthy();
    await drop();
    logEvent("error", "azure_part_not_started", { part: "m365", error: new Error("the disk is gone") });
    for (const l of [of("mail_drop_waits", { verdict: "not_taken" }), of("azure_message_dead"), of("azure_part_not_started")]) expect(ring([...fine, ...every(l, 1)]), l).toEqual(["needs-a-look"]);
    // An infected file that nobody removes stands for days; the invoice that comes after it has an e-mail of its own.
    const m = mails([...again(of("mail_drop_waits", { verdict: "infected" }), 0, 60, 3 * DAY), ...again(of("mail_drop_waits", { verdict: "not_taken" }), DAY, 60, 3 * DAY), [90, of("azure_message_dead")], ...again(of("azure_part_not_started"), 200, 60, 3 * DAY)], 3 * DAY, { rules: ["needs-a-look"], lag: 2 });
    expect(m.filter(([, , what]) => what === "fired").map(([, alarm]) => alarm)).toEqual(["needs-a-look mail_drop_waits/infected", "needs-a-look azure_message_dead/mail-scans", "needs-a-look azure_part_not_started/m365", "needs-a-look mail_drop_waits/not_taken"]);
    // Only what is said once is over by itself.
    expect(m.filter(([, , what]) => what === "resolved").map(([, alarm]) => alarm)).toEqual(["needs-a-look azure_message_dead/mail-scans"]);
  });

  it("the backup: late, or its drill late or not passed, rings and stays up while it is so; a store that did not answer once does not, nor a night that went well", async () => {
    const fine = await healthy(), blobs = new FakeBlobs(), sql = sqliteSql();
    let t = NOW;
    vi.spyOn(Date, "now").mockImplementation(() => t);
    const b = await startBackup({ settings: readBackupSettings(BACKUP)!, token, sql, fetch: blobs.fetch, now: () => t, everyMs: 1e9, againMs: 1, docs: { get: async () => null, list: async () => ({ objects: [], truncated: false }) },
      host: { confirm: async () => undefined, snapshot: () => ({ files: ["ledgers/host.sqlite", "ledgers/cloud.sqlite"].map((name) => ({ name, bytes: Buffer.from("x") })), logs: [] }) } });
    try {
      await b.tick();
      expect(ring([...fine, ...["backup_made", "backup_state"].flatMap((e) => every(line(e), 1))])).toEqual([]);
      blobs.before = () => [403, "AuthorizationFailure"];
      t += BACKUP_LATE_MS + 1; await b.tick();
      const late = line("backup_late"), unread = line("backup_drill_unread");
      expect(ring([...fine, ...every(unread, 1)])).toEqual([]);
      expect(ring([...fine, ...every(unread, 1, 61)])).toEqual(["needs-a-look"]);
      expect(mails(again(late, 0, 60, 2 * DAY), 2 * DAY, { rules: ["needs-a-look"], lag: 2 })).toEqual([[15, "needs-a-look backup_late/the backup", "fired"]]);
      // No drill yet when there should have been one; then one that finds a file changed.
      blobs.before = () => undefined;
      t = NOW + DRILL_LATE_MS + 1; await b.tick();
      expect(await backupDrillJob(BACKUP, { token, fetch: blobs.fetch, now: () => new Date(t), under: join(root, "drill") })).toBe(1);
      t += 61 * MIN; await b.tick();
      expect(mails([[0, late], [0, line("backup_drill_late")], [0, line("backup_drill_failed")]], 15, { rules: ["needs-a-look"], lag: 1 }).map(([, alarm]) => alarm).sort()).toEqual(["backup_drill_failed", "backup_drill_late", "backup_late"].map((e) => `needs-a-look ${e}/the backup`));
    } finally { await b.stop(); sql.close(); }
  });

  it("the ledger of proofs: another entry about a payment, for its company, and a ledger that was replaced ring at once; one that is away, after an hour", async () => {
    const fine = await healthy(), c = await testCloud(), t = await c.tenant("alpha"), l = new FakeLedger(), books = new Books(), ev = await withEvidence(c, l, books);
    try {
      await invoice(c, books, t, 1);
      l.add(entryText(entryOf(paymentFacts(t.id, dossierOf("P-1001", { amount: "1849.99" }), null))));
      await ev.round();
      expect(mails([[1, line("evidence_differs")]], 15, { rules: ["needs-a-look"] })).toEqual([[15, `needs-a-look evidence_differs/${t.id}`, "fired"]]);
      expect(ring([...fine, ...every(line("evidence_differs"), 1)])).toEqual(["needs-a-look"]);
      await invoice(c, books, t, 2);
      l.wrong = () => "before";
      await ev.round();
      const away = line("evidence_ledger_away");
      expect(ring([...fine, ...every(away, 1)])).toEqual([]);
      expect(ring([...fine, ...every(away, 1, 61)])).toEqual(["needs-a-look"]);
      // Another one in its place, which does not hold what was written first.
      const other = new FakeLedger(l.name), next = await withEvidence(c, other, books);
      c.clock.now = new Date(c.clock.now.getTime() + 60 * MIN);
      await next.round();
      expect(mails([[1, line("evidence_ledger_replaced")]], 15, { rules: ["needs-a-look"] })).toEqual([[15, "needs-a-look evidence_ledger_replaced/the ledger of proofs", "fired"]]);
      next.off();
    } finally { ev.off(); }
  });

  it("mail that is on its way, or tried again, does not; nor a drop that could not be counted once, but twice", async () => {
    const fine = await healthy();
    await drop();
    logEvent("info", "mail_drop_taken", { file: "x" });
    for (const l of [of("azure_message_failed"), of("mail_drop_taken"), of("mail_drop_infected")]) expect(ring([...fine, ...every(l, 1, 2, 3)]), l).toEqual([]);
    logEvent("error", "mail_drop_not_listed", { error: "no answer" });
    expect(ring([...fine, ...every(of("mail_drop_not_listed"), 1)])).toEqual([]);
    expect(ring([...fine, ...every(of("mail_drop_not_listed"), 1, 61)])).toEqual(["needs-a-look"]);
  });
});

describe("the stand-in for Kusto", () => {
  const T = { T: [{ a: "x", n: 1 }, { a: "y", n: null }] as Row[] };
  it("throws on what it does not know, so a query cannot pass by being misread", () => {
    for (const q of ["T | take 1", "T | sample 1", "T | where a > ago(1h)", "T | where a == 'x' a", "let U = V; T", "T | summarize arg_max(b, a)", "T | extend c = datetime_diff('year', n, n)", "T | extend c = case(a == 'x', 1)", "T | summarize m = maxif(n)", "T | where b == 'x'", "U | where a == 'x'", "T | extend first = a", "T | summarize n = stdev(n)", "T | where strlen(a) == 1", "T | where a has 'x'", "T | where a == \"x\"", "T where a == 'x'", "T | summarize n = count(a)", "T | where iff(a == 'x', 1) == 1", "T | where tostring(a, n) == 'x'", "T | summarize n = countif()"]) expect(() => kql(q, T), q).toThrow("kql:");
  });
  it("counts to nought without rows, and leaves nulls out", () => {
    expect(kql("T | where a == 'z' | summarize c = count(), m = max(n)", T)).toEqual([{ c: 0, m: null }]);
    expect(kql("T | where a == 'z' | summarize c = count() by a", T)).toEqual([]);
    expect(kql("T | summarize m = max(n), l = min(n)", T)).toEqual([{ m: 1, l: 1 }]);
    expect(kql("T | where n - 1 >= 0", T)).toHaveLength(1);
    expect(kql("T | extend g = extract('^(x)$', 1, a) | summarize c = countif(n > 0) by k = iff(g == '', 'other', g)", T)).toEqual([{ k: "x", c: 1 }, { k: "other", c: 0 }]);
    expect(kql("T | where isnull(n) or a == 'x' and n == 2", T)).toEqual([{ a: "y", n: null }]);
  });
  it("what the picture asks besides: the newest of each, one row over nothing, rows under each other, and the first that is true", () => {
    const D = { D: [1, 3, 2].map((h) => ({ at: new Date(h * 3_600_000 + 60_000), k: h === 2 ? "b" : "a", v: h })) as Row[] };
    expect(kql("D | summarize arg_max(at, v) by k | sort by k asc", D)).toEqual([{ k: "a", at: new Date(3 * 3_600_000 + 60_000), v: 3 }, { k: "b", at: new Date(2 * 3_600_000 + 60_000), v: 2 }]);
    expect(kql("D | where v > 9 | summarize m = maxif(v, k == 'a'), n = countif(k == 'a'), w = take_anyif(k, v == 1), arg_max(at, v)", D)).toEqual([{ m: null, n: 0, w: null, at: null, v: null }]);
    expect(kql("let old = D | where v < 3; let most = toscalar(D | summarize m = max(v)); union (old | project v), (datatable(name: string, n: long)['x', 7]) | extend p = most, c = case(v == 1, 'one', isnull(v), 'none', 'more')", D)).toEqual([{ v: 1, name: null, n: null, p: 3, c: "one" }, { v: 2, name: null, n: null, p: 3, c: "more" }, { v: null, name: "x", n: 7, p: 3, c: "none" }]);
    expect(kql("D | where at > ago(2h) | extend h = bin(at, 1h), d = datetime_diff('hour', now(), at), x = 7 - 2 * 3 | project h, d, x", D, 4 * 3_600_000)).toEqual([{ h: new Date(3 * 3_600_000), d: 1, x: 1 }, { h: new Date(2 * 3_600_000), d: 2, x: 1 }]);
    expect(kql("D | top 1 by v", D)[0]).toMatchObject({ v: 3 });
    expect(kql("D | distinct k", D)).toHaveLength(2);
  });
});
