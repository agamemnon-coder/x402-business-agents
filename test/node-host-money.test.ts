// The Node host (cloud/node-host/) with the company's real engine and a payment the CFO signed: what a killed process, a
// lost lease, a stop, and a damaged, locked, missing or swapped ledger do to it. The claim each time is about the bank:
// it is asked once, or not at all. The bank is faked behind AWX_GATEWAY and keeps its state in a file of its own
// (test/support/nodeHostWorld.ts). Test money only; no network.
//
// One company is walked to its signed payment once; each test works on its own copy of that folder.
import Database from "better-sqlite3";
import { spawn, type ChildProcess } from "node:child_process";
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { NodeHost, type NodeHostOptions } from "../cloud/node-host/host.js";
import type { LeaseStore } from "../cloud/node-host/lease.js";
import { localLease } from "../cloud/node-host/localLease.js";
import { engineStubs } from "../cloud/src/engine/client.js";
import { failingStatement } from "./support/failingStatement.js";
import { CO, envOf, KeptBank, seedCloud, signedAndWaiting } from "./support/nodeHostWorld.js";

vi.mock("cloudflare:workers", () => import("../cloud/node-host/workers.js"));
vi.mock("pdfkit", async (orig) => ({ ...(await orig<object>()), registerStdFonts: (await import("../cloud/node-host/pdfkit.js")).registerStdFonts }));

const T0 = new Date("2026-12-22T09:00:00Z");
/** The machine's own clock: the lease runs on it, whatever date the test has. */
const real = () => performance.timeOrigin + performance.now();
const leaseOptions = { clock: { wall: real, steady: () => performance.now() } };
const later = (ms: number) => { vi.setSystemTime(new Date(Date.now() + ms)); };
const pause = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

const root = mkdtempSync(join(tmpdir(), "purser-node-host-"));
let signed: { proposal: { id: string; terms_sha256: string }; until: string };
let n = 0;
const open: NodeHost[] = [];
const children: ChildProcess[] = [];

/** A folder with the signed payment waiting, of this test alone. */
function folder(): string {
  const dir = join(root, `case-${++n}`);
  cpSync(join(root, "signed"), dir, { recursive: true });
  return dir;
}
const ledger = (dir: string, id = CO) => join(dir, "data", "companies", `${id}.sqlite`);
async function start(dir: string, o: Partial<NodeHostOptions> & { bank?: KeptBank } = {}): Promise<{ host: NodeHost; bank: KeptBank }> {
  const bank = o.bank ?? new KeptBank(join(dir, "bank.json"));
  const { bank: _bank, ...more } = o;
  const host = await NodeHost.start({ dataDir: join(dir, "data"), lease: localLease(join(dir, "host.lease"), real), leaseOptions, env: envOf(bank), alarmCheckMs: 10, ...more });
  open.push(host);
  return { host, bank };
}
/** Hours go by, a minute at a time, with the alarms running. */
async function hours(h: number): Promise<void> {
  for (let i = 0; i < h * 60; i++) { later(60_000); await pause(12); }
}
/** The ledger as the file has it, once its host let go of it. */
function rows<T>(dir: string, sql: string): T[] {
  const db = new Database(ledger(dir), { readonly: true });
  try { return db.prepare(sql).all() as T[]; } finally { db.close(); }
}
/** The lease as a host finds it a minute from now: one that nobody renewed is over. */
const aMinuteOn = (dir: string) => localLease(join(dir, "host.lease"), () => real() + 61_000);
/** A host in a process of its own (test/support/nodeHostChild.ts), up to the moment it stands at the bank with the payment. */
async function atTheBank(dir: string, at: "before" | "after", which: "airwallex" | "simulated" = "airwallex"): Promise<{ child: ChildProcess; gone: Promise<{ code: number | null; signal: NodeJS.Signals | null }> }> {
  const child = spawn(process.execPath, ["--import", "tsx", "--import", "./cloud/node-host/register.ts", "test/support/nodeHostChild.ts", dir, at, String(Date.now()), which], { stdio: ["ignore", "pipe", "pipe"] });
  children.push(child);
  let said = "";
  for (const s of [child.stdout, child.stderr]) s.on("data", (b: Buffer) => { said += b.toString(); });
  const gone = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>((ok) => { child.on("exit", (code, signal) => { ok({ code, signal }); }); });
  await vi.waitFor(() => { expect(said).toContain("AT THE BANK"); }, { timeout: 90_000, interval: 50 });
  return { child, gone };
}
const PAYOUTS = "SELECT status, transfer_id, request_id FROM transfers";
type Payout = { status: string; transfer_id: string | null; request_id: string };

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
  vi.setSystemTime(T0);
  const dir = join(root, "signed");
  mkdirSync(dir);
  const { host, bank } = await start(dir, { create: true, prepare: seedCloud });
  signed = await signedAndWaiting(engineStubs(host.namespace)(CO), later);
  expect(bank.fake.creates).toBe(0);
  await host.stop();
}, 120_000);
afterEach(async () => { vi.restoreAllMocks(); for (const c of children.splice(0)) c.kill("SIGKILL"); for (const h of open.splice(0)) await h.stop(100); });
afterAll(() => { vi.useRealTimers(); rmSync(root, { recursive: true, force: true }); });
/** Just after the cancel window: the payment is due. */
const due = () => { vi.setSystemTime(new Date(Date.parse(signed.until) + 1_000)); };

describe("a signed payment on the Node host", { timeout: 120_000 }, () => {
  it("an alarm set before a stop rings after the restart: the payment is made then, once", async () => {
    const dir = folder();
    vi.setSystemTime(new Date(Date.parse(signed.until) - 60_000));
    const first = await start(dir);
    await pause(200);
    expect(first.bank.fake.creates).toBe(0);
    await first.host.stop();
    due();
    const { host, bank } = await start(dir);
    await vi.waitFor(() => expect(bank.fake.transfers).toHaveLength(1), { timeout: 20_000 });
    await hours(2);
    await host.stop();
    expect(bank.fake.creates).toBe(1);
    expect(rows<Payout>(dir, PAYOUTS)).toEqual([expect.objectContaining({ transfer_id: bank.fake.transfers[0]!.id })]);
  });

  it("killed between the write that took its alarm away and the one that kept its time: a waiting payment with no alarm is found at the start and made once, in its time", async () => {
    const dir = folder();
    /** The file as such a kill leaves it: no alarm, and no row that says when to look again. */
    const forget = () => {
      const db = new Database(ledger(dir));
      db.exec("DELETE FROM _cf_node_alarm; DELETE FROM do_state WHERE key LIKE 'window:%' OR key = 'reconcile_at'; DELETE FROM do_resume");
      db.close();
    };
    forget();
    vi.setSystemTime(new Date(Date.parse(signed.until) - 60_000));
    const { host, bank } = await start(dir);
    await pause(500);
    expect(bank.fake.creates).toBe(0);
    due();
    await vi.waitFor(() => expect(bank.fake.transfers).toHaveLength(1), { timeout: 20_000 });
    await hours(0.1);
    await host.stop();
    // The same for a payout that is on its way at the bank: within the hour it is looked up again.
    forget();
    const next = await start(dir);
    await pause(500);
    await next.host.stop();
    const [again] = rows<{ value: string }>(dir, "SELECT value FROM do_state WHERE key = 'reconcile_at'");
    expect(Number(again!.value) - Date.now()).toBeGreaterThan(50 * 60_000);
    expect(rows<{ at: number }>(dir, "SELECT at FROM _cf_node_alarm")[0]!.at).toBeLessThanOrEqual(Number(again!.value));
    expect(next.bank.fake.creates).toBe(1);
  });

  it("the disk is full just as a signed payment's time is written, and for a while after: made once when there is room, without a restart", async () => {
    const dir = join(root, `case-${++n}`);
    mkdirSync(dir);
    vi.setSystemTime(T0);
    const { host, bank } = await start(dir, { create: true, prepare: seedCloud });
    const api = engineStubs(host.namespace)(CO);
    const full = failingStatement(`${CO}.sqlite`, /^INSERT OR (?:REPLACE|IGNORE) INTO do_state \(key, value\) VALUES \(\?, \?\)/, "SQLITE_FULL", Infinity);
    // The approval is stored; its time is not.
    await expect(signedAndWaiting(api, later)).rejects.toThrow("database or disk is full");
    expect(full.failed()).toBe(1);
    expect(await api.proposal("P-0002")).toMatchObject({ status: "APPROVED" });
    await api.confirmation({ proposal_id: "P-0002", delivered: true });
    // Still inside the cancel window: each look finds the disk full again.
    await vi.waitFor(() => { later(1_000); expect(full.failed()).toBeGreaterThan(2); }, { interval: 20, timeout: 20_000 });
    full.heal();
    expect(bank.fake.creates).toBe(0);
    await hours(0.4);
    await host.stop();
    expect(bank.fake.creates).toBe(1);
    expect(rows<Payout>(dir, PAYOUTS)).toEqual([expect.objectContaining({ transfer_id: bank.fake.transfers[0]!.id })]);
  });

  it.each([
    ["the company's ledger", `${CO}.sqlite`, /^UPDATE do_state SET value/, "SQLITE_IOERR_WRITE"],
    ["the cloud's database", "cloud.sqlite", /FROM tenants/, "SQLITE_IOERR_READ"],
  ] as const)("one error of the disk under %s: nothing is paid until a restart, though the disk answers again; then once", async (what, file, sql, code) => {
    const dir = folder();
    due();
    const bad = failingStatement(file, sql, code);
    const { host, bank } = await start(dir);
    await vi.waitFor(() => { expect(bad.failed()).toBe(1); }, { timeout: 20_000 });
    await hours(0.2);
    expect(bank.fake.creates).toBe(0);
    await expect(engineStubs(host.namespace)(CO).retry(signed.proposal.id)).rejects.toThrow(what === "the cloud's database" ? "could not be read" : `the ledger of ${CO} is closed (its file failed, and a restart has to look at it first)`);
    expect(bank.fake.creates).toBe(0);
    await host.stop();
    const next = await start(dir);
    await hours(0.1);
    await next.host.stop();
    expect(next.bank.fake.creates).toBe(1);
  });

  it.each(["before", "after"] as const)("the process is killed at the bank, %s the bank took the transfer in: a fresh host on the same files pays exactly once", async (at) => {
    const dir = folder();
    due();
    const { child, gone } = await atTheBank(dir, at);
    // While it lives, the ledger is its own: no lease for another host, and the file itself is locked.
    await expect(start(dir)).rejects.toThrow("another host holds the lease on these ledgers; nothing was opened");
    expect(() => rows(dir, PAYOUTS)).toThrow(/locked/);
    child.kill("SIGKILL");
    expect((await gone).signal).toBe("SIGKILL");

    // What it left: the payout SUBMITTING, no answer.
    const left = join(root, `left-${n}`);
    cpSync(join(dir, "data"), join(left, "data"), { recursive: true });
    expect(rows<Payout>(left, PAYOUTS)).toEqual([{ status: "SUBMITTING", transfer_id: null, request_id: expect.any(String) as string }]);
    const told = new KeptBank(join(dir, "bank.json")).fake;
    expect(told.transfers).toHaveLength(at === "after" ? 1 : 0);

    // Its lease stands until its time is over; then a fresh host takes the files.
    await expect(start(dir)).rejects.toThrow("another host holds the lease");
    const { host, bank } = await start(dir, { lease: aMinuteOn(dir) });
    await hours(3);
    await host.stop();
    expect(bank.fake.creates, bank.fake.calls.join("\n")).toBe(1);
    expect(bank.fake.transfers).toHaveLength(1);
    const paid = rows<Payout>(dir, PAYOUTS);
    expect(paid).toEqual([{ status: expect.not.stringMatching(/SUBMITTING|FAILED|CANCELLED/) as string, transfer_id: bank.fake.transfers[0]!.id, request_id: bank.fake.transfers[0]!.request_id }]);
  });

  it.each(["before", "after"] as const)("the same with the simulated bank, kept in the ledger itself: killed right %s it acted, the payment is made once", async (at) => {
    const dir = join(root, `case-${++n}`);
    mkdirSync(dir);
    vi.setSystemTime(T0);
    const env = envOf(null);
    const first = await start(dir, { create: true, prepare: seedCloud, env });
    const { until } = await signedAndWaiting(engineStubs(first.host.namespace)(CO), later);
    await first.host.stop();
    vi.setSystemTime(new Date(Date.parse(until) + 1_000));
    expect((await (await atTheBank(dir, at, "simulated")).gone).signal).toBe("SIGKILL");
    const atBank = (of: string) => (JSON.parse(rows<{ value: string }>(of, "SELECT value FROM do_state WHERE key = 'bank'")[0]!.value) as { transfers: { requestId: string }[] }).transfers;
    // A copy: opening the file here would roll back what the killed process left in its journal.
    const left = join(root, `left-${n}`);
    cpSync(join(dir, "data"), join(left, "data"), { recursive: true });
    expect(rows<Payout>(left, PAYOUTS)).toEqual([{ status: "SUBMITTING", transfer_id: null, request_id: expect.any(String) as string }]);
    expect(atBank(left)).toHaveLength(at === "after" ? 1 : 0);

    const { host } = await start(dir, { lease: aMinuteOn(dir), env });
    await hours(3);
    await host.stop();
    const [paid, ...more] = rows<Payout>(dir, PAYOUTS);
    expect(more).toEqual([]);
    expect(paid).toMatchObject({ status: "PAID", transfer_id: expect.any(String) as string });
    expect(atBank(dir).map((t) => t.requestId)).toEqual([paid!.request_id]);
  });

  it("a process that stood still past its lease: its files stay locked, so no second host opens them, and awake again it ends by itself", async () => {
    const dir = folder();
    due();
    const { child, gone } = await atTheBank(dir, "before");
    child.kill("SIGSTOP");
    await expect(start(dir, { lease: aMinuteOn(dir) })).rejects.toThrow("the host's own list is not opened: another process holds it");
    child.kill("SIGCONT");
    expect(await gone).toEqual({ code: 1, signal: null });
    const { host, bank } = await start(dir);
    await hours(3);
    await host.stop();
    expect(bank.fake.creates).toBe(1);
    expect(rows<Payout>(dir, PAYOUTS)).toEqual([expect.objectContaining({ transfer_id: bank.fake.transfers[0]!.id })]);
  });

  it("a host whose lease was taken over stops before the next bank call; the one that took it pays once", async () => {
    const dir = folder();
    due();
    // The lease goes to another host at the worst moment: after everything was checked, as the transfer is asked for.
    const file = join(dir, "host.lease");
    const own = localLease(file, real);
    const lost: string[] = [];
    let asked = 0;
    const bank = new KeptBank(join(dir, "bank.json"));
    const taken: LeaseStore = { ...own, renew: async (token, ttl) => {
      // The payee is read right after the payout row is written, and the create is the next call.
      if (asked === 0 && bank.fake.calls.at(-1)?.startsWith("GET /beneficiaries/")) { asked++; const db = new Database(file); db.prepare("UPDATE lease SET token = 'another host'").run(); db.close(); }
      return own.renew(token, ttl);
    } };
    const { host } = await start(dir, { lease: taken, bank, onLost: (why) => { lost.push(why); } });
    await vi.waitFor(() => expect(lost).toEqual(["another host has it"]), { timeout: 20_000 });
    // Everything before the create was asked; the create itself was not.
    expect(bank.fake.calls.at(-1)).toMatch(/^GET \/beneficiaries\//);
    const calls = bank.fake.calls.length;
    await hours(0.05);
    // Not one more call to the bank, and nothing more is taken in.
    expect(bank.fake.calls).toHaveLength(calls);
    expect(bank.fake.creates).toBe(0);
    await expect(engineStubs(host.namespace)(CO).status()).rejects.toThrow("this host lost its lease; nothing was done");

    // It stopped with the payout written and nothing sent. (Its files are closed: read here, on a copy.)
    const left = join(root, `left-${n}`);
    cpSync(join(dir, "data"), join(left, "data"), { recursive: true });
    expect(rows<Payout>(left, PAYOUTS)).toEqual([expect.objectContaining({ status: "SUBMITTING", transfer_id: null })]);

    const next = await start(dir, { lease: aMinuteOn(dir) });
    await hours(3);
    await next.host.stop();
    expect(next.bank.fake.creates).toBe(1);
    expect(rows<Payout>(dir, PAYOUTS)).toEqual([expect.objectContaining({ transfer_id: next.bank.fake.transfers[0]!.id })]);
  });

  it.each([
    ["damaged in the middle", (p: string) => { const b = readFileSync(p); b.fill(0xa5, 4096 * 3, 4096 * 40); writeFileSync(p, b); }, /is not opened: it is damaged/],
    ["overwritten", (p: string) => { writeFileSync(p, "not a ledger ".repeat(1000)); }, /is not opened: it is damaged/],
    ["cut to nothing", (p: string) => { truncateSync(p, 0); }, /is not opened: it is empty, and it was not before/],
    ["gone", (p: string) => { rmSync(p); }, /is not opened: it is gone, and it was here before/],
  ] as const)("a ledger file that is %s: the company is refused and nothing is paid", async (_what, harm, words) => {
    const dir = folder();
    harm(ledger(dir));
    due();
    const { host, bank } = await start(dir);
    await hours(0.5);
    await expect(engineStubs(host.namespace)(CO).status()).rejects.toThrow(words);
    await expect(engineStubs(host.namespace)(CO).retry(signed.proposal.id)).rejects.toThrow(/nothing is paid from it/);
    expect(bank.fake.creates).toBe(0);
  });

  it("a ledger file another process holds: refused at once and nothing is paid; free again, the next call opens it", async () => {
    const dir = folder();
    due();
    const other = new Database(ledger(dir));
    other.exec("BEGIN IMMEDIATE");
    const { host, bank } = await start(dir);
    await hours(0.2);
    const api = engineStubs(host.namespace)(CO);
    await expect(api.status()).rejects.toThrow("is not opened: another process holds it; nothing is paid from it");
    expect(bank.fake.creates).toBe(0);
    other.close();
    expect(await api.status()).toMatchObject({ mode: "test_money" });
  });

  it("one company's ledger put in another's place is refused: the payment in it is not made twice", async () => {
    const dir = folder(), OTHER = "t_nodehostco02";
    copyFileSync(ledger(dir), ledger(dir, OTHER));
    due();
    const { host, bank } = await start(dir);
    await expect(engineStubs(host.namespace)(OTHER).status()).rejects.toThrow("is not opened: it is another company's");
    await vi.waitFor(() => expect(bank.fake.transfers).toHaveLength(1), { timeout: 20_000 });
    await hours(1);
    expect(bank.fake.creates).toBe(1);
  });
});
