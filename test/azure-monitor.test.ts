// Azure Monitor for the Node host (cloud/node-host/azure/monitor.ts, monitorLog.ts): what it refuses to start with, what it says
// of a payment that stands SUBMITTING and of a ledger it cannot ask, and how the security log leaves: nothing personal and
// no secret in it, never past a row Azure did not take. The alarms that read this: test/azure-monitor-alarms.test.ts. The
// real engine's own ledger: test/azure-monitor-host.test.ts. Azure is a stand-in; no network.
import Database from "better-sqlite3";
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { azureMonitor, monitorToken, readMonitorSettings, stuckPayments, type CompanyLedger, type MonitorSettings } from "../cloud/node-host/azure/monitor.js";
import { calls, shipToAzure, STREAM } from "../cloud/node-host/azure/monitorLog.js";
import { SettingsRefusedHere } from "../cloud/node-host/settings.js";
import { ensureSchema } from "../cloud/src/app.js";
import { sqliteSql } from "../cloud/src/node.js";
import { recordSecurityEvent, securityLogTable } from "../cloud/src/securityLog.js";
import type { Sql } from "../cloud/src/store.js";
import { checkShippedLog } from "../src/ops/logCheck.js";

const RULE = `dcr-${"0a1b2c3d".repeat(4)}`;
/** The two forms Azure gives a rule of the kind Direct: the older one, and the one of December 2026 (learn.microsoft.com/rest/api/monitor/data-collection-rules/create). */
const NEWER = "https://purser-security-log-x1y2-swedencentral.logs.z1.ingest.monitor.azure.com";
const SET = { AZURE_MONITOR_ENDPOINT: "https://purser-security-log-x1y2.swedencentral-1.ingest.monitor.azure.com", AZURE_MONITOR_RULE: RULE, AZURE_MONITOR_IDENTITY: "00000000-1111-2222-3333-444444444444" };
const settings: MonitorSettings = { endpoint: SET.AZURE_MONITOR_ENDPOINT, rule: RULE, identity: SET.AZURE_MONITOR_IDENTITY };
const T0 = Date.parse("2026-12-29T22:00:00.000Z"), MIN = 60_000;

let said: Record<string, unknown>[], sql: ReturnType<typeof sqliteSql>;
beforeEach(async () => {
  said = [];
  for (const k of ["log", "warn", "error"] as const) vi.spyOn(console, k).mockImplementation((l: unknown) => { said.push(JSON.parse(String(l)) as Record<string, unknown>); });
  sql = sqliteSql();
  await ensureSchema(sql);
  await securityLogTable(sql);
  said = [];
});
afterEach(() => { vi.restoreAllMocks(); sql.close(); });
const events = (name: string) => said.filter((l) => l.event === name);

/** The managed identity: a new token after each forget(). */
function identity() {
  let n = 1;
  const forgotten: number[] = [];
  return { get: async () => `tok-${n}`, forget: () => { forgotten.push(n++); }, forgotten };
}
type Call = { url: string; init: RequestInit; rows: Record<string, unknown>[] };
/** The Logs Ingestion API: takes what it is sent with `answer`'s status, 204 as Azure's own. */
function azure(answer: (n: number) => Response | Promise<Response> = () => new Response(null, { status: 204 })) {
  const got: Call[] = [];
  return { got, fetch: async (url: string, init: RequestInit) => { got.push({ url, init, rows: JSON.parse(String(init.body)) as Record<string, unknown>[] }); return answer(got.length); } };
}
async function keep(n: number): Promise<void> {
  for (let i = 0; i < n; i++) await sql.run("INSERT INTO security_log (at, kind, tenant_id, actor, ip, route, status, detail_json) VALUES (?, 'access.denied', 't_demo01', 'u_1', '203.0.113.0/24', 'POST /v1/engine/approve', 403, ?)", [new Date(T0 + i * 1000).toISOString(), JSON.stringify({ n: i })]);
}
const ship = (a: ReturnType<typeof azure>, token = identity(), now = T0) => shipToAzure({ target: settings, token, sql, fetch: a.fetch, now: new Date(now) });

describe("the settings", () => {
  it("none of them: this part is off; all of them: on", () => {
    expect(readMonitorSettings({})).toBeNull();
    expect(readMonitorSettings({ AZURE_MONITOR_RULE: "  ", AZURE_MAIL_BUS: "x" })).toBeNull();
    expect(readMonitorSettings(SET)).toEqual(settings);
    // Only while the fraud lab is on: the company it attacks. By itself it is half a setting; wrong, it is named and not shown.
    expect(readMonitorSettings({ ...SET, AZURE_MONITOR_LAB: "fraud-lab" })).toEqual({ ...settings, lab: "fraud-lab" });
    expect(() => readMonitorSettings({ AZURE_MONITOR_LAB: "fraud-lab" })).toThrow();
    expect(() => readMonitorSettings({ ...SET, AZURE_MONITOR_LAB: "Planted Name" })).toThrow(SettingsRefusedHere);
  });

  it("half of them, one misspelled, or a wrong one: refused, by name and without its value", () => {
    const problems = (env: Record<string, string>): string[] => { try { readMonitorSettings(env); } catch (e) { if (e instanceof SettingsRefusedHere) return e.problems; throw e; } return []; };
    for (const name of Object.keys(SET)) {
      const { [name as keyof typeof SET]: _, ...rest } = SET;
      expect(problems(rest)).toEqual([expect.stringContaining(`${name} is not set`)]);
    }
    expect(problems({ ...SET, AZURE_MONITOR_RULES: RULE })).toEqual(["AZURE_MONITOR_RULES is no setting of this server"]);
    expect(problems({ AZURE_MONITOR_toString: "x" })).toHaveLength(4);
    // The security log goes to Azure's own address, in either of its forms, and to no other.
    expect(readMonitorSettings({ ...SET, AZURE_MONITOR_ENDPOINT: NEWER })).toMatchObject({ endpoint: NEWER });
    for (const [name, wrong] of [
      ["AZURE_MONITOR_ENDPOINT", "http://purser.swedencentral-1.ingest.monitor.azure.com"], ["AZURE_MONITOR_ENDPOINT", "https://purser.ingest.monitor.azure.com.planted.example"],
      ["AZURE_MONITOR_ENDPOINT", "https://planted.example/.ingest.monitor.azure.com"], ["AZURE_MONITOR_ENDPOINT", "https://planted@x1.ingest.monitor.azure.com"], ["AZURE_MONITOR_ENDPOINT", `${SET.AZURE_MONITOR_ENDPOINT}/planted`],
      ["AZURE_MONITOR_RULE", "planted"], ["AZURE_MONITOR_RULE", `${RULE}/../planted`], ["AZURE_MONITOR_IDENTITY", "planted"],
    ] as const) {
      const p = problems({ ...SET, [name]: wrong });
      expect(p, wrong).toEqual([expect.stringMatching(new RegExp(`^${name} is not `))]);
      expect(p.join()).not.toContain("planted");
    }
  });

  it("on without a managed identity in the container: the server does not start", () => {
    expect(() => monitorToken(settings, {})).toThrow("this container has no managed identity");
    expect(() => monitorToken(settings, { IDENTITY_ENDPOINT: "http://127.0.0.1:1/msi/token", IDENTITY_HEADER: "h" })).not.toThrow();
  });
});

describe("a payment that stands SUBMITTING", () => {
  /** A company's ledger with the runner's own schema, and payouts in it. */
  function ledger(...rows: [status: string, since: string][]): (q: string) => unknown[] {
    const l = new Database(":memory:");
    l.exec(readFileSync("src/db/schema.sql", "utf8"));
    l.pragma("foreign_keys = OFF");
    rows.forEach(([status, since], i) => l.prepare("INSERT INTO transfers (request_id, invoice_no, amount, currency, method, fee_estimate, status, approval_sha256, updated_at) VALUES (?, ?, '10.00', 'EUR', 'SEPA', '0.00', ?, 'x', ?)").run(`r${i}`, `INV-${i}`, status, since));
    return (q) => l.prepare(q).all();
  }
  const ago = (ms: number) => new Date(T0 - ms).toISOString();

  it("counts from a quarter of an hour, and only payouts whose bank has not answered; the oldest first", () => {
    expect(stuckPayments(ledger(["SUBMITTING", ago(15 * MIN - 1)], ["PAID", ago(900 * MIN)], ["SENT", ago(900 * MIN)], ["CANCELLED", ago(900 * MIN)]), T0)).toEqual([]);
    expect(stuckPayments(ledger(["SUBMITTING", ago(15 * MIN)]), T0)).toEqual([{ payment: "r0", minutes: 15 }]);
    expect(stuckPayments(ledger(["SUBMITTING", ago(3 * MIN)], ["SUBMITTING", ago(40 * MIN)], ["SUBMITTING", ago(125 * MIN)]), T0)).toEqual([{ payment: "r2", minutes: 125 }, { payment: "r1", minutes: 40 }]);
  });

  it("a time that cannot be read, or has yet to come, counts as stuck", () => {
    expect(stuckPayments(ledger(["SUBMITTING", "yesterday"]), T0)).toEqual([{ payment: "r0", minutes: 0 }]);
    expect(stuckPayments(ledger(["SUBMITTING", ago(-60 * MIN)]), T0)).toEqual([{ payment: "r0", minutes: 0 }]);
  });

  it("a company without a payments table has none; an answer that is no ledger's throws", () => {
    const empty = new Database(":memory:");
    expect(stuckPayments((q) => empty.prepare(q).all(), T0)).toEqual([]);
    for (const row of [{ payment: "r0", since: 5 }, { since: ago(0) }, { payment: "", since: ago(0) }]) expect(() => stuckPayments((q) => (q.includes("sqlite_master") ? [{ name: "transfers" }] : [row]), T0), JSON.stringify(row)).toThrow();
  });

  const round = (ledgers: () => CompanyLedger[], a = azure()) => azureMonitor({ settings, token: identity(), sql, ledgers, fetch: a.fetch, now: () => T0 }).round();

  it("is one line for each, with the id the bank knows it by and how long, and nothing of what was to be paid", async () => {
    await round(() => [{ company: "t_alpha001", read: ledger(["PAID", ago(MIN)]) }, { company: "t_bravo001", read: ledger(["SUBMITTING", ago(47 * MIN)], ["SUBMITTING", ago(50 * MIN)]) }]);
    const one = { ts: expect.any(String), level: "error", event: "azure_monitor_payment_stuck", company: "t_bravo001", payments: 2 };
    expect(events("azure_monitor_payment_stuck")).toEqual([{ ...one, payment: "r1", minutes: 50 }, { ...one, payment: "r0", minutes: 47 }]);
    expect(events("azure_monitor_beat")).toMatchObject([{ level: "info", companies: 2, stuck: 2, unknown: 0 }]);
    expect(JSON.stringify(said)).not.toMatch(/INV-|10\.00/);
  });

  it("a request id reaches the log as it is: the log's own cleaning takes none for an account or a phone number", async () => {
    const ids = ["de12ab34-5678-5abc-8def-012345678901", "01234567-8901-5234-8567-890123456789"];
    await round(() => [{ company: "t_alpha001", read: (q) => (q.includes("sqlite_master") ? [{ name: "transfers" }] : ids.map((payment) => ({ payment, since: ago(20 * MIN) }))) }]);
    expect(events("azure_monitor_payment_stuck").map((l) => l.payment)).toEqual(ids);
  });

  it("one company with very many: the twenty oldest each have their line, the others share one, and the total is in each", async () => {
    const many = ledger(...Array.from({ length: 25 }, (_, i): [string, string] => ["SUBMITTING", ago((20 + i) * MIN)]));
    await round(() => [{ company: "t_alpha001", read: many }]);
    const lines = events("azure_monitor_payment_stuck");
    expect(lines.map((l) => l.payment)).toEqual([...Array.from({ length: 20 }, (_, i) => `r${24 - i}`), "more than 20"]);
    expect(lines.at(-1)).toMatchObject({ minutes: 24, payments: 25 });
    expect(events("azure_monitor_beat")).toMatchObject([{ stuck: 25 }]);
  });

  it("a ledger that is not open or cannot be read is said, and the ones after it are still asked", async () => {
    await round(() => [{ company: "t_alpha001", read: null }, { company: "t_bravo001", read: () => { throw new Error("its file failed"); } }, { company: "t_charly01", read: ledger(["SUBMITTING", ago(20 * MIN)]) }]);
    expect(events("azure_monitor_payments_unknown")).toMatchObject([{ level: "error", company: "t_alpha001", error: "its ledger is not open" }, { company: "t_bravo001", error: "its file failed" }]);
    expect(events("azure_monitor_payment_stuck")).toMatchObject([{ company: "t_charly01" }]);
    expect(events("azure_monitor_beat")).toMatchObject([{ companies: 3, stuck: 1, unknown: 2 }]);
  });

  it("no list of companies: said too, and no round throws", async () => {
    await round(() => { throw new Error("the host has stopped"); });
    expect(events("azure_monitor_payments_unknown")).toMatchObject([{ error: "the host has stopped" }]);
  });
});

describe("the beat", () => {
  it("does not come when the cloud's database does not answer", async () => {
    const broken: Sql = { ...sql, first: async () => { throw new Error("it is closed"); } };
    await azureMonitor({ settings, token: identity(), sql: broken, ledgers: () => [], fetch: azure().fetch, now: () => T0 }).round();
    expect(events("azure_monitor_beat")).toEqual([]);
    expect(events("azure_monitor_no_beat")).toHaveLength(1);
  });

  it("comes while Azure takes nothing, and says that", async () => {
    await keep(2);
    await azureMonitor({ settings, token: identity(), sql, ledgers: () => [], fetch: azure(() => new Response(null, { status: 503 })).fetch, now: () => T0 }).round();
    expect(events("azure_monitor_beat")).toMatchObject([{ log_ok: false, log_waits: 2 }]);
  });

  it("at once and then every time; two rounds never at the same moment; stop waits for the one under way", async () => {
    await keep(1);
    let answer = (): void => undefined, open = 0, most = 0;
    const a = azure(() => new Promise<Response>((ok) => { most = Math.max(most, ++open); answer = () => { open--; ok(new Response(null, { status: 204 })); }; }));
    const run = azureMonitor({ settings, token: identity(), sql, ledgers: () => [], fetch: a.fetch, everyMs: 5 }).start();
    await vi.waitFor(() => { expect(a.got).toHaveLength(1); });
    await new Promise((ok) => setTimeout(ok, 40));
    expect(most).toBe(1);
    expect(events("azure_monitor_beat")).toEqual([]);
    let over = false;
    const stopped = run.stop().then(() => { over = true; });
    await new Promise((ok) => setTimeout(ok, 20));
    expect(over).toBe(false);
    answer();
    await stopped;
    expect(events("azure_monitor_beat")).toHaveLength(1);
    await new Promise((ok) => setTimeout(ok, 30));
    expect(events("azure_monitor_beat")).toHaveLength(1);
  });
});

describe("the security log to Azure", () => {
  it("goes to the rule's own stream as an array of rows, with the identity's token in the header alone", async () => {
    await keep(3);
    const a = azure();
    expect(await ship(a)).toMatchObject({ ok: true, cursor: 3, backlog: 0, shipped_total: 3 });
    expect(a.got).toHaveLength(1);
    const { url, init, rows } = a.got[0]!;
    expect(url).toBe(`${settings.endpoint}/dataCollectionRules/${RULE}/streams/${STREAM}?api-version=2023-01-01`);
    expect(init).toMatchObject({ method: "POST", redirect: "manual", headers: { authorization: "Bearer tok-1", "content-type": "application/json" } });
    expect(String(init.body) + url).not.toContain("tok-1");
    expect(rows[1]).toEqual({ TimeGenerated: "2026-12-29T22:00:01.000Z", At: "2026-12-29T22:00:01.000Z", Source: "purser-azure", Event: "security.access.denied", RowId: 2, Kind: "access.denied", Ip: "203.0.113.0/24", Route: "POST /v1/engine/approve", Status: 403, Company: "t_demo01", Actor: "u_1", Detail: { n: 1 }, Line: expect.any(String) });
    expect(rows[3]).toMatchObject({ Event: "log_shipping.batch", RowId: null, Company: null });
    expect(JSON.stringify(said)).not.toContain("tok-1");
  });

  it("the lines Azure has can be checked by themselves, also after a restart; one taken out shows", async () => {
    const a = azure();
    await keep(3);
    await ship(a);
    await keep(2);
    await ship(a);
    const lines = a.got.flatMap((c) => c.rows.map((r) => String(r.Line)));
    expect(await checkShippedLog(lines.join("\n"))).toMatchObject({ problems: [], sources: [{ source: "purser-azure", events: 5, batches: 2, repeated: 0 }] });
    expect((await checkShippedLog(lines.filter((_, i) => i !== 1).join("\n"))).problems.join()).toContain("a line is missing or out of place");
  });

  it.each([[400], [403], [413], [429], [500], [302]])("answered %i: nothing counts as sent, it is said, and the same rows go again", async (status) => {
    await keep(2);
    const no = azure(() => new Response(null, { status }));
    expect(await ship(no)).toMatchObject({ ok: false, cursor: 0, backlog: 2, shipped_total: 0, problem: `the sink answered HTTP ${status}` });
    expect(events("log_shipping.failed")).toMatchObject([{ level: "error", source: "purser-azure", backlog: 2 }]);
    const yes = azure();
    expect(await ship(yes)).toMatchObject({ ok: true, cursor: 2, backlog: 0 });
    expect(yes.got[0]!.rows).toEqual(no.got[0]!.rows);
  });

  it("no answer, or no token: the same, in words that hold neither", async () => {
    await keep(1);
    expect(await ship(azure(() => { throw new TypeError("connect to 10.1.2.3 failed"); }))).toMatchObject({ ok: false, cursor: 0, problem: "network error (TypeError)" });
    const a = azure();
    expect(await ship(a, { ...identity(), get: async () => { throw new Error("no identity here"); } })).toMatchObject({ ok: false, cursor: 0, problem: "network error (the managed identity gave no token)" });
    expect(a.got).toEqual([]);
  });

  it("a token Azure refuses is asked for anew the next time", async () => {
    await keep(1);
    const who = identity();
    await ship(azure(() => new Response(null, { status: 401 })), who);
    expect(who.forgotten).toEqual([1]);
    const a = azure();
    await ship(a, who);
    expect(a.got[0]!.init.headers).toMatchObject({ authorization: "Bearer tok-2" });
  });

  it("more than a call may hold goes in several; one of them refused, and none of the batch counts as sent", async () => {
    const big = JSON.stringify(Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`f${i}`, "é".repeat(120)])));
    for (let i = 0; i < 500; i++) await sql.run("INSERT INTO security_log (at, kind, tenant_id, actor, ip, route, status, detail_json) VALUES (?, 'access.denied', NULL, NULL, 'unknown', NULL, NULL, ?)", [new Date(T0).toISOString(), big]);
    const half = azure((n) => new Response(null, { status: n === 2 ? 500 : 204 }));
    expect(await ship(half)).toMatchObject({ ok: false, cursor: 0, backlog: 500 });
    expect(half.got).toHaveLength(2);
    const a = azure();
    expect(await ship(a)).toMatchObject({ ok: true, cursor: 500 });
    expect(a.got.length).toBeGreaterThan(2);
    for (const c of a.got) expect(Buffer.byteLength(String(c.init.body))).toBeLessThanOrEqual(900_000);
    expect(a.got.flatMap((c) => c.rows)).toHaveLength(501);
  });

  it("cuts by bytes, not by letters, and loses none", () => {
    const rows = Array.from({ length: 50 }, (_, i) => JSON.stringify({ i, t: "é".repeat(40) }));
    const parts = calls(rows, 500);
    for (const p of parts) expect(Buffer.byteLength(p)).toBeLessThanOrEqual(500);
    expect(parts.flatMap((p) => JSON.parse(p) as { i: number }[]).map((r) => r.i)).toEqual(rows.map((_, i) => i));
  });
});

describe("nothing personal and no secret in what is sent", () => {
  /** Made up here, in the forms the real ones have. */
  const PLANTED = {
    iban: ["NL91", "ABNA", "0417", "1643", "00"].join(""), mail: "jan.planted@supplier.example", phone: "+31 6 1234 5678", key: `pck_${"p1a2n3t4".repeat(3)}`, bearer: "Bearer planted-bearer-value",
    admin: `pak_owner-one_${"Ab3".repeat(14)}x`,
    ai: `sk-${"ant"}-api03-${"Pl4nt3d".repeat(6)}`, ip: "198.51.100.77",
  };

  it("an event with all of them in it, written the way the server writes one", async () => {
    await recordSecurityEvent(sql, { kind: "access.denied", tenant: "t_demo01", actor: "u_1", ip: PLANTED.ip, route: "GET /v1/x", status: 403, detail: { note: `${PLANTED.mail} ${PLANTED.key}`, more: `${PLANTED.phone} ${PLANTED.admin}`, account: PLANTED.iban, api_key: PLANTED.key, who: PLANTED.bearer } } as Parameters<typeof recordSecurityEvent>[1], new Date(T0));
    const a = azure();
    await ship(a);
    expect(a.got[0]!.rows.length).toBeGreaterThan(1);
    const out = String(a.got[0]!.init.body);
    for (const v of Object.values(PLANTED)) expect(out).not.toContain(v);
    expect(out).toContain("198.51.100.0/24");
  });

  it("also when the row itself holds them, in whichever column", async () => {
    for (const v of Object.values(PLANTED).filter((x) => x !== PLANTED.ip)) {
      await sql.run("INSERT INTO security_log (at, kind, tenant_id, actor, ip, route, status, detail_json) VALUES (?, 'access.denied', ?, ?, ?, ?, 1, ?)", [new Date(T0).toISOString(), v, v, v, v, JSON.stringify({ note: v, password: "planted-word", deep: { v } })]);
      await sql.run("INSERT INTO security_log (at, kind, tenant_id, actor, ip, route, status, detail_json) VALUES (?, 'access.denied', NULL, NULL, 'unknown', NULL, 1, ?)", [new Date(T0).toISOString(), `not json ${v}`]);
    }
    const a = azure();
    expect(await ship(a)).toMatchObject({ ok: true });
    const out = String(a.got[0]!.init.body);
    for (const v of [...Object.values(PLANTED), "planted-word", "jan.planted", "planted-bearer"]) expect(out, v).not.toContain(v);
    expect(a.got[0]!.rows[1]).toMatchObject({ Detail: { unreadable: true } });
  });

  it("what the security log's own cleaning leaves of a text is what is sent: an account's last four, a domain, a note as it was", async () => {
    await sql.run("INSERT INTO security_log (at, kind, tenant_id, actor, ip, route, status, detail_json) VALUES (?, 'access.denied', 't_demo01', 'u_1', '203.0.113.0/24', 'POST /v1/engine/approve', 403, ?)", [new Date(T0).toISOString(), JSON.stringify({ note: `paid to ${PLANTED.iban} by ${PLANTED.mail}`, n: 3, ok: false, none: null, credential_id: "c1" })]);
    const a = azure();
    await ship(a);
    expect(a.got[0]!.rows[0]).toMatchObject({ Kind: "access.denied", Company: "t_demo01", Actor: "u_1", Ip: "203.0.113.0/24", Route: "POST /v1/engine/approve", Detail: { note: "paid to …4300 by …@supplier.example", n: 3, ok: false, none: null, credential_id: "c1" } });
  });

  it("one row that is far too long is cut, so it cannot hold up those after it", async () => {
    await sql.run("INSERT INTO security_log (at, kind, tenant_id, actor, ip, route, status, detail_json) VALUES (?, 'access.denied', NULL, NULL, 'unknown', ?, 1, ?)", [new Date(T0).toISOString(), "r ".repeat(1_000_000), JSON.stringify({ note: "n ".repeat(1_000_000) })]);
    await keep(1);
    const a = azure();
    expect(await ship(a)).toMatchObject({ ok: true, cursor: 2 });
    expect(Buffer.byteLength(String(a.got[0]!.init.body))).toBeLessThan(20_000);
  });
});
