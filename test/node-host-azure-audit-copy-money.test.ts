// The Node host with a copy of its audit logs outside it (cloud/node-host/azure/auditCopy.ts), the company's real engine and a
// payment the CFO signed. The whole data folder is put back to an earlier moment, the cloud's own database with it, so every
// guard that reads that database agrees with the old ledger. The claim is about the bank: it is asked once, or not at all.
// The database of the copy is a stand-in on this machine (test/support/fakeAuditPg.ts). Test money only; no network.
import Database from "better-sqlite3";
import { cpSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { azureAuditCopy, olderWords, UNREAD_AT_RAIL_WORDS, UNREAD_WORDS } from "../cloud/node-host/azure/auditCopy.js";
import { NEWEST } from "../cloud/node-host/azure/auditCopySql.js";
import { NodeHost } from "../cloud/node-host/host.js";
import { localLease } from "../cloud/node-host/localLease.js";
import { engineStubs } from "../cloud/src/engine/client.js";
import { CLOSED_WORDS } from "../cloud/src/engine/closedCompany.js";
import { pilotWindow } from "../cloud/src/pilotWindow.js";
import { setFreeze } from "../cloud/src/platformFreeze.js";
import { d1Sql, type Sql } from "../cloud/src/store.js";
import type { GatewayPort } from "../src/airwallex/gateway.js";
import { FROZEN_PREFIX } from "../src/lib/platformFreeze.js";
import { FakeAuditPg } from "./support/fakeAuditPg.js";
import { CO, envOf, KeptBank, seedCloud, signedAndWaiting } from "./support/nodeHostWorld.js";
import { certFor } from "./support/pgCert.js";

vi.mock("cloudflare:workers", () => import("../cloud/node-host/workers.js"));
vi.mock("pdfkit", async (orig) => ({ ...(await orig<object>()), registerStdFonts: (await import("../cloud/node-host/pdfkit.js")).registerStdFonts }));

const HOST = "made-up.postgres.database.azure.com", cert = certFor(HOST);
const real = () => performance.timeOrigin + performance.now();
const leaseOptions = { clock: { wall: real, steady: () => performance.now() } };
const later = (ms: number) => { vi.setSystemTime(new Date(Date.now() + ms)); };
const pause = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const root = mkdtempSync(join(tmpdir(), "purser-node-host-copy-"));
const hosts: NodeHost[] = [], servers: FakeAuditPg[] = [], copies: { close(): void }[] = [];
type Signed = { proposal: { id: string }; until: string };
type Kept = Pick<FakeAuditPg, "chain" | "accepted">;
/** A signed payment that waits, at the simulated bank and at the faked Airwallex, and what the copy had then. */
const made = {} as Record<"simulated" | "airwallex", { signed: Signed; kept: Kept }>;
let n = 0;

const copyOf = (pg: FakeAuditPg) => { const c = azureAuditCopy({ host: HOST, address: "127.0.0.1", port: pg.port, ca: cert.cert, timeoutMs: 300, token: { get: async () => "test.token", forget: () => undefined } }); copies.push(c); return c; };
async function server(kept?: Kept): Promise<FakeAuditPg> {
  const pg = await FakeAuditPg.start(cert);
  servers.push(pg);
  for (const [k, v] of kept?.chain ?? []) pg.chain.set(k, structuredClone(v));
  for (const [k, v] of kept?.accepted ?? []) pg.accepted.set(k, structuredClone(v));
  return pg;
}
async function start(dir: string, o: { pg: FakeAuditPg | null; bank: GatewayPort | null; create?: boolean }): Promise<NodeHost> {
  const host = await NodeHost.start({ dataDir: join(dir, "data"), lease: localLease(join(dir, "host.lease"), real), leaseOptions, alarmCheckMs: 10,
    env: { ...envOf(o.bank), ...(o.pg ? { AUDIT_COPY: copyOf(o.pg) } : {}) }, ...(o.create ? { create: true, prepare: seedCloud } : {}) });
  hosts.push(host);
  return host;
}
/** A folder with that signed payment waiting, of this test alone. */
function folder(which: "simulated" | "airwallex"): string {
  const dir = join(root, `case-${++n}`);
  cpSync(join(root, which), dir, { recursive: true });
  return dir;
}
async function minutes(m: number): Promise<void> { for (let i = 0; i < m; i++) { later(60_000); await pause(12); } }
function rows<T>(dir: string, sql: string): T[] {
  const db = new Database(join(dir, "data", "companies", `${CO}.sqlite`), { readonly: true });
  try { return db.prepare(sql).all() as T[]; } finally { db.close(); }
}
/** Why a payment was held back right before a bank. */
const held = (dir: string) => rows<{ p: string }>(dir, "SELECT payload_json AS p FROM audit_log WHERE event = 'transfer.held_before_create'").map((r) => JSON.parse(r.p) as { checked: string; reason: string });
/**
 * A host whose signed payment is due and begins. `atRail` says what the copy does with each question from the one right before
 * the bank on (n = 1); the one before it, when the payment begins, is answered.
 */
async function toTheRail(dir: string, pg: FakeAuditPg | null, bank: GatewayPort, signed: Signed) {
  vi.setSystemTime(new Date(Date.parse(signed.until) - 60_000));
  const host = await start(dir, { pg, bank });
  await pause(1_000);
  return { host, atRail: (say: (n: number, own: () => Buffer) => Buffer | null): void => {
    let asked = 0;
    if (pg) pg.instead = (steps, own) => (steps[0]!.sql !== NEWEST || ++asked === 1 ? own() : say(asked - 1, own));
    due(signed);
  } };
}
/** What the simulated bank did, which it keeps in the ledger itself. */
const paidAt = (dir: string) => (JSON.parse(rows<{ value: string }>(dir, "SELECT value FROM do_state WHERE key = 'bank'")[0]!.value) as { transfers: unknown[] }).transfers.length;
const last = (dir: string) => rows<{ seq: number; hash: string }>(dir, "SELECT seq, row_hash AS hash FROM audit_log ORDER BY seq DESC LIMIT 1")[0]!;
const due = (s: Signed) => { vi.setSystemTime(new Date(Date.parse(s.until) + 1_000)); };
const paid = async (dir: string, pg: FakeAuditPg | null, s: Signed): Promise<void> => {
  due(s);
  const host = await start(dir, { pg, bank: null });
  await minutes(10);
  await host.stop();
};

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
  for (const which of ["simulated", "airwallex"] as const) {
    vi.setSystemTime(new Date("2026-12-22T09:00:00Z"));
    const dir = join(root, which), pg = await server();
    mkdirSync(dir);
    const host = await start(dir, { pg, bank: which === "airwallex" ? new KeptBank(join(dir, "bank.json")) : null, create: true });
    const signed = await signedAndWaiting(engineStubs(host.namespace)(CO), later);
    await host.stop();
    made[which] = { signed, kept: { chain: pg.chain, accepted: pg.accepted } };
    // What was answered was copied: every row of every action so far.
    expect(pg.newest(CO)).toEqual({ restart: 0, ...last(dir) });
  }
}, 120_000);
afterEach(async () => { vi.restoreAllMocks(); for (const h of hosts.splice(0)) await h.stop(100); for (const c of copies.splice(0)) c.close(); for (const s of servers.splice(0)) await s.stop(); });
afterAll(() => { vi.useRealTimers(); rmSync(root, { recursive: true, force: true }); });

describe("the whole data folder put back to before a payment", { timeout: 120_000 }, () => {
  it("without a copy the payment is made a second time: this is what the copy is for", async () => {
    const { signed } = made.simulated, dir = folder("simulated"), before = folder("simulated");
    await paid(dir, null, signed);
    expect(paidAt(dir)).toBe(1);
    await paid(before, null, signed);
    expect(paidAt(before)).toBe(1);
  });

  it("with it, the payment is made once: the old ledger pays nothing, says why, and is not copied", async () => {
    const { signed, kept } = made.simulated, dir = folder("simulated"), before = folder("simulated"), pg = await server(kept);
    await paid(dir, pg, signed);
    expect(paidAt(dir)).toBe(1);
    const top = { restart: 0, ...last(dir) }, old = last(before);
    expect(pg.newest(CO)).toEqual(top);

    due(signed);
    const host = await start(before, { pg, bank: null }), api = engineStubs(host.namespace)(CO);
    await minutes(10);
    const tried = await api.retry(signed.proposal.id);
    const words = JSON.stringify(tried);
    expect(words).toContain(olderWords(top.seq, 0).slice(0, 60));
    // Reading goes on.
    expect((await api.invoices()).length).toBeGreaterThan(0);
    await host.stop();
    expect(paidAt(before)).toBe(0);
    expect(rows(before, "SELECT 1 FROM transfers WHERE status <> 'CANCELLED'")).toEqual([]);
    expect(pg.newest(CO)).toEqual(top);

    // A person compared it with the bank and accepts this very ledger: then it goes on, with its next rows in the copy.
    pg.accepted.set(CO, [{ restart: 1, ...old }]);
    const again = await start(before, { pg, bank: null });
    await minutes(3);
    await engineStubs(again.namespace)(CO).retry(signed.proposal.id);
    await minutes(3);
    await again.stop();
    expect(paidAt(before)).toBe(1);
    expect(pg.newest(CO)).toEqual({ restart: 1, ...last(before) });
  });
});

describe("a payment and the copy", { timeout: 120_000 }, () => {
  it("the copy has the ledger up to the last row before the bank is asked", async () => {
    const { signed, kept } = made.airwallex, dir = folder("airwallex"), pg = await server(kept), bank = new KeptBank(join(dir, "bank.json"));
    let then = 0;
    bank.create = async (when) => { if (when === "before") then = pg.newest(CO).seq; };
    due(signed);
    const host = await start(dir, { pg, bank });
    await vi.waitFor(() => { expect(bank.fake.transfers).toHaveLength(1); }, { timeout: 20_000 });
    await minutes(3);
    await host.stop();
    expect(bank.fake.creates).toBe(1);
    const events = rows<{ seq: number; event: string }>(dir, "SELECT seq, event FROM audit_log ORDER BY seq"), after = events.filter((e) => e.seq > then).map((e) => e.event);
    expect(then).toBeGreaterThan(kept.chain.get(CO)!.length);
    // The first row that was not in the copy yet tells what the bank answered.
    expect(after[0]).toBe("transfer.created");
    expect(pg.newest(CO)).toEqual({ restart: 0, ...last(dir) });
  });

  it("no answer from the copy: not paid, still approved, and paid once when a person tries again after it answers", async () => {
    const { signed, kept } = made.airwallex, dir = folder("airwallex"), pg = await server(kept), bank = new KeptBank(join(dir, "bank.json"));
    pg.instead = () => null;
    due(signed);
    const host = await start(dir, { pg, bank }), api = engineStubs(host.namespace)(CO);
    await minutes(5);
    expect(JSON.stringify(await api.retry(signed.proposal.id))).toContain(UNREAD_WORDS.slice(0, 60));
    expect(bank.fake.creates).toBe(0);
    expect((await api.proposal(signed.proposal.id))?.status).toBe("APPROVED");
    pg.instead = null;
    await api.retry(signed.proposal.id);
    await minutes(3);
    await host.stop();
    expect(bank.fake.creates).toBe(1);
  });

  it("the copy turns out to be ahead after the payment began: it stops right before the bank, and nothing is left under way", async () => {
    const { signed, kept } = made.airwallex, dir = folder("airwallex"), pg = await server(kept), bank = new KeptBank(join(dir, "bank.json"));
    // Asked when the engine opens, when the payment begins, and at the rail: only the last one finds another host's row there.
    let begun = false, asked = 0;
    pg.instead = (steps, own) => {
      if (steps[0]!.sql !== NEWEST || !begun || ++asked < 2) return own();
      const top = pg.newest(CO);
      if (asked === 2) pg.chain.get(CO)!.push({ restart: 0, seq: top.seq + 100, prev: top.hash, hash: "e".repeat(64) });
      return null;
    };
    due(signed);
    vi.setSystemTime(new Date(Date.parse(signed.until) - 60_000));
    const host = await start(dir, { pg, bank });
    await pause(1_000);
    begun = true;
    due(signed);
    await vi.waitFor(() => { expect(asked).toBeGreaterThan(1); }, { timeout: 20_000 });
    pg.instead = null;
    await minutes(3);
    await host.stop();
    expect(bank.fake.creates).toBe(0);
    expect(rows<{ status: string }>(dir, "SELECT status FROM transfers").map((r) => r.status)).toEqual(["CANCELLED"]);
    expect(held(dir).map((h) => h.checked)).toEqual(["rail"]);
  });

  // The copy can take seconds to answer. What was asked before that wait says nothing about the moment after it.
  it.each<[string, (sql: Sql) => Promise<unknown>, string]>([
    ["the company closes", (sql) => sql.run("UPDATE tenants SET closed_at = ? WHERE id = ?", [new Date().toISOString(), CO]), CLOSED_WORDS],
    ["a pilot's last day passes", async (sql) => {
      await sql.run("INSERT INTO company_modes (tenant_id, id, sandbox, pilot, set_at, set_by) VALUES (?, 'main', 1, 1, ?, 'test')", [CO, new Date().toISOString()]);
      await pilotWindow(sql, CO, new Date());
      await sql.run("UPDATE pilot_window SET ends_at = ? WHERE tenant_id = ?", [new Date(Date.now() - 1).toISOString(), CO]);
    }, "Your pilot ended on"],
    ["the platform is frozen", (sql) => setFreeze(sql, { on: true, by: "test", reason: "made up", now: new Date() }), FROZEN_PREFIX],
  ])("%s while the copy takes its time right before the bank: nothing is sent", async (_, meanwhile, words) => {
    const { signed, kept } = made.airwallex, dir = folder("airwallex"), pg = await server(kept), bank = new KeptBank(join(dir, "bank.json"));
    const { host, atRail } = await toTheRail(dir, pg, bank, signed);
    let answer: Buffer | null = null;
    atRail((n, own) => { if (n > 1) return own(); answer = own(); return null; });
    await vi.waitFor(() => { expect(answer).not.toBeNull(); }, { timeout: 20_000, interval: 5 });
    await meanwhile(d1Sql(host.db));
    pg.say(answer!);
    await pause(1_000);
    await minutes(3);
    await host.stop();
    expect(bank.fake.creates).toBe(0);
    expect(held(dir)).toEqual([expect.objectContaining({ checked: "rail", reason: expect.stringContaining(words) as string })]);
  });

  it("an answer lost right before the bank does not end the payment: the copy is asked again, on a new connection, and it is paid once", async () => {
    const { signed, kept } = made.airwallex, dir = folder("airwallex"), pg = await server(kept), bank = new KeptBank(join(dir, "bank.json"));
    const { host, atRail } = await toTheRail(dir, pg, bank, signed);
    // Lost on the connection that stood, and on the new one after it.
    let asked = 0;
    atRail((n, own) => { asked = n; return n > 2 ? own() : null; });
    await vi.waitFor(() => { expect(bank.fake.creates).toBe(1); }, { timeout: 20_000 });
    await minutes(3);
    await host.stop();
    expect(asked).toBeGreaterThan(2);
    expect(bank.fake.creates).toBe(1);
    expect(held(dir)).toEqual([]);
  });

  it("a copy that falls silent after the payment began: nothing is sent, that signature is over, and it says so", async () => {
    const { signed, kept } = made.airwallex, dir = folder("airwallex"), pg = await server(kept), bank = new KeptBank(join(dir, "bank.json"));
    const { host, atRail } = await toTheRail(dir, pg, bank, signed), api = engineStubs(host.namespace)(CO);
    let asked = 0;
    atRail((n) => { asked = n; return null; });
    // Twice in the first go, on the connection that stood and on a new one; then two more goes.
    await vi.waitFor(() => { expect(asked).toBe(4); }, { timeout: 20_000 });
    await pause(1_000);
    pg.instead = null;
    await minutes(3);
    expect((await api.proposal(signed.proposal.id))?.status).toBe("NEEDS_REAPPROVAL");
    const again = JSON.stringify(await api.retry(signed.proposal.id));
    expect(again).toContain("nothing was paid");
    expect(again).toContain("file it again and sign again");
    await minutes(3);
    await host.stop();
    expect(bank.fake.creates).toBe(0);
    expect(held(dir)).toEqual([expect.objectContaining({ checked: "rail", reason: UNREAD_AT_RAIL_WORDS })]);
    expect(rows<{ status: string }>(dir, "SELECT status FROM transfers").map((r) => r.status)).toEqual(["CANCELLED"]);
  });

  it("a host without a copy asks right before the bank what it asked before there was one, the company first, and nothing of the freeze", async () => {
    const { signed } = made.airwallex, dir = folder("airwallex"), bank = new KeptBank(join(dir, "bank.json"));
    const { host, atRail } = await toTheRail(dir, null, bank, signed), prepared = vi.spyOn(host.db, "prepare");
    let before: string[] = [];
    bank.create = async (when) => { if (when === "before") { const said = prepared.mock.calls.map(([sql]) => sql); before = said.slice(said.findLastIndex((s) => s.includes("INSERT INTO awx_act_spend")) + 1); } };
    atRail(() => null);
    await vi.waitFor(() => { expect(bank.fake.transfers).toHaveLength(1); }, { timeout: 20_000 });
    await host.stop();
    expect(before[0]).toBe("SELECT name, closed_at FROM tenants WHERE id = ?");
    expect(before[1]).toContain("company_modes");
    expect(before.length).toBeGreaterThan(2);
    expect(before.join()).not.toContain("platform_freeze");
  });
});
