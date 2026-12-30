// The Node host with a copy of its audit logs outside it (cloud/node-host/azure/auditCopy.ts), the company's real engine and a
// payment the CFO signed. The whole data folder is put back to an earlier moment, the cloud's own database with it, so every
// guard that reads that database agrees with the old ledger. The claim is about the bank: it is asked once, or not at all.
// All of it with the copy in each of its two places, both stand-ins on this machine (test/support/copyStands.ts). Test money only;
// no network.
import Database from "better-sqlite3";
import { cpSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { olderWords, UNREAD_BEFORE_CREATE_WORDS, UNREAD_WORDS } from "../cloud/node-host/azure/auditCopy.js";
import { NodeHost } from "../cloud/node-host/host.js";
import { localLease } from "../cloud/node-host/localLease.js";
import { engineStubs } from "../cloud/src/engine/client.js";
import { CLOSED_WORDS } from "../cloud/src/engine/closedCompany.js";
import { pilotWindow } from "../cloud/src/pilotWindow.js";
import { setFreeze } from "../cloud/src/platformFreeze.js";
import { d1Sql, type Sql } from "../cloud/src/store.js";
import type { GatewayPort } from "../src/airwallex/gateway.js";
import { FROZEN_PREFIX } from "../src/lib/platformFreeze.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { STANDS, type CopyStand, type Say } from "./support/copyStands.js";
import { CO, envOf, KeptBank, seedCloud, signedAndWaiting } from "./support/nodeHostWorld.js";

vi.mock("cloudflare:workers", () => import("../cloud/node-host/workers.js"));
vi.mock("pdfkit", async (orig) => ({ ...(await orig<object>()), registerStdFonts: (await import("../cloud/node-host/pdfkit.js")).registerStdFonts }));

const real = () => performance.timeOrigin + performance.now();
const leaseOptions = { clock: { wall: real, steady: () => performance.now() } };
const later = (ms: number) => { vi.setSystemTime(new Date(Date.now() + ms)); };
const pause = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const root = mkdtempSync(join(tmpdir(), "purser-node-host-copy-"));
const hosts: NodeHost[] = [], servers: CopyStand[] = [];
type Signed = { proposal: { id: string }; until: string };
type Kept = ReturnType<CopyStand["kept"]>;
/** A signed payment that waits, at the simulated bank and at the faked Airwallex, and what the copy had then. */
let made: Record<"simulated" | "airwallex", { signed: Signed; kept: Kept }>;
let n = 0, at = "", stand: () => Promise<CopyStand>;

async function server(kept?: Kept): Promise<CopyStand> {
  const c = await stand();
  servers.push(c);
  if (kept) c.keep(kept);
  return c;
}
async function start(dir: string, o: { copy: CopyStand | null; bank: GatewayPort | null; create?: boolean }): Promise<NodeHost> {
  const host = await NodeHost.start({ dataDir: join(dir, "data"), lease: localLease(join(dir, "host.lease"), real), leaseOptions, alarmCheckMs: 10,
    env: { ...envOf(o.bank), ...(o.copy ? { AUDIT_COPY: o.copy.copy() } : {}) }, ...(o.create ? { create: true, prepare: seedCloud } : {}) });
  hosts.push(host);
  return host;
}
/** A folder with that signed payment waiting, of this test alone. */
function folder(which: "simulated" | "airwallex"): string {
  const dir = join(root, `case-${++n}`);
  cpSync(join(at, which), dir, { recursive: true });
  return dir;
}
async function minutes(m: number): Promise<void> { for (let i = 0; i < m; i++) { later(60_000); await pause(12); } }
function rows<T>(dir: string, sql: string): T[] {
  const db = new Database(join(dir, "data", "companies", `${CO}.sqlite`), { readonly: true });
  try { return db.prepare(sql).all() as T[]; } finally { db.close(); }
}
/** Why a payment was held back right before a bank. */
const held = (dir: string) => rows<{ p: string }>(dir, "SELECT payload_json AS p FROM audit_log WHERE event = 'transfer.held_before_create'").map((r) => (JSON.parse(r.p) as { reason: string }).reason);
/**
 * A host whose signed payment is due and begins. `atRail` says what the copy does with each question from the one right before
 * the bank on (n = 1); the one before it, when the payment begins, is answered.
 */
async function toTheRail(dir: string, copy: CopyStand | null, bank: GatewayPort | null, signed: Signed) {
  vi.setSystemTime(new Date(Date.parse(signed.until) - 60_000));
  const host = await start(dir, { copy, bank });
  await pause(1_000);
  return { host, atRail: (say: (n: number) => Say): void => {
    let asked = 0;
    if (copy) copy.when = (q) => (q.what !== "newest" || ++asked === 1 ? "answer" : say(asked - 1));
    due(signed);
  } };
}
/** What the simulated bank did, which it keeps in the ledger itself. */
const paidAt = (dir: string) => (JSON.parse(rows<{ value: string }>(dir, "SELECT value FROM do_state WHERE key = 'bank'")[0]!.value) as { transfers: unknown[] }).transfers.length;
const last = (dir: string) => rows<{ seq: number; hash: string }>(dir, "SELECT seq, row_hash AS hash FROM audit_log ORDER BY seq DESC LIMIT 1")[0]!;
const due = (s: Signed) => { vi.setSystemTime(new Date(Date.parse(s.until) + 1_000)); };
const paid = async (dir: string, copy: CopyStand | null, s: Signed): Promise<void> => {
  due(s);
  const host = await start(dir, { copy, bank: null });
  await minutes(10);
  await host.stop();
};

afterAll(() => { rmSync(root, { recursive: true, force: true }); });

describe.each(STANDS)("with the copy in a %s", (where, open) => {
  beforeAll(async () => {
    stand = open;
    at = join(root, where);
    mkdirSync(at);
    made = {} as typeof made;
    vi.useFakeTimers({ toFake: ["Date"], shouldAdvanceTime: true });
    for (const which of ["simulated", "airwallex"] as const) {
      vi.setSystemTime(new Date("2026-12-22T09:00:00Z"));
      const dir = join(at, which), copy = await server();
      mkdirSync(dir);
      const host = await start(dir, { copy, bank: which === "airwallex" ? new KeptBank(join(dir, "bank.json")) : null, create: true });
      const signed = await signedAndWaiting(engineStubs(host.namespace)(CO), later);
      await host.stop();
      made[which] = { signed, kept: copy.kept() };
      // What was answered was copied: every row of every action so far.
      expect(copy.newest(CO)).toEqual({ restart: 0, ...last(dir) });
    }
  }, 120_000);
  afterEach(async () => { vi.restoreAllMocks(); for (const h of hosts.splice(0)) await h.stop(100); for (const s of servers.splice(0)) await s.stop(); });
  afterAll(() => { vi.useRealTimers(); });

  describe("the whole data folder put back to before a payment", { timeout: 120_000 }, () => {
    it("without a copy the payment is made a second time: this is what the copy is for", async () => {
      const { signed } = made.simulated, dir = folder("simulated"), before = folder("simulated");
      await paid(dir, null, signed);
      expect(paidAt(dir)).toBe(1);
      await paid(before, null, signed);
      expect(paidAt(before)).toBe(1);
    });

    it("with it, the payment is made once: the old ledger pays nothing, says why, and is not copied", async () => {
      const { signed, kept } = made.simulated, dir = folder("simulated"), before = folder("simulated"), copy = await server(kept);
      await paid(dir, copy, signed);
      expect(paidAt(dir)).toBe(1);
      const top = { restart: 0, ...last(dir) }, old = last(before);
      expect(copy.newest(CO)).toEqual(top);

      due(signed);
      const host = await start(before, { copy, bank: null }), api = engineStubs(host.namespace)(CO);
      await minutes(10);
      const tried = await api.retry(signed.proposal.id);
      const words = JSON.stringify(tried);
      expect(words).toContain(olderWords(top.seq, 0).slice(0, 60));
      // Reading goes on.
      expect((await api.invoices()).length).toBeGreaterThan(0);
      await host.stop();
      expect(paidAt(before)).toBe(0);
      expect(rows(before, "SELECT 1 FROM transfers WHERE status <> 'CANCELLED'")).toEqual([]);
      expect(copy.newest(CO)).toEqual(top);

      // A person compared it with the bank and accepts this very ledger: then it goes on, with its next rows in the copy.
      copy.accept(CO, [{ restart: 1, ...old }]);
      const again = await start(before, { copy, bank: null });
      await minutes(3);
      await engineStubs(again.namespace)(CO).retry(signed.proposal.id);
      await minutes(3);
      await again.stop();
      expect(paidAt(before)).toBe(1);
      expect(copy.newest(CO)).toEqual({ restart: 1, ...last(before) });
    });
  });

  describe("a payment and the copy", { timeout: 120_000 }, () => {
    it("the copy has the ledger up to the last row before the bank is asked", async () => {
      const { signed, kept } = made.airwallex, dir = folder("airwallex"), copy = await server(kept), bank = new KeptBank(join(dir, "bank.json"));
      let then = 0;
      bank.create = async (when) => { if (when === "before") then = copy.newest(CO).seq; };
      due(signed);
      const host = await start(dir, { copy, bank });
      await vi.waitFor(() => { expect(bank.fake.transfers).toHaveLength(1); }, { timeout: 20_000 });
      await minutes(3);
      await host.stop();
      expect(bank.fake.creates).toBe(1);
      const events = rows<{ seq: number; event: string }>(dir, "SELECT seq, event FROM audit_log ORDER BY seq"), after = events.filter((e) => e.seq > then).map((e) => e.event);
      expect(then).toBeGreaterThan(kept.rows.get(CO)!.length);
      // The first row that was not in the copy yet tells what the bank answered.
      expect(after[0]).toBe("transfer.created");
      expect(copy.newest(CO)).toEqual({ restart: 0, ...last(dir) });
    });

    it("no answer from the copy: not paid, still approved, and paid once when a person tries again after it answers", async () => {
      const { signed, kept } = made.airwallex, dir = folder("airwallex"), copy = await server(kept), bank = new KeptBank(join(dir, "bank.json"));
      copy.when = () => "silence";
      due(signed);
      const host = await start(dir, { copy, bank }), api = engineStubs(host.namespace)(CO);
      await minutes(5);
      expect(JSON.stringify(await api.retry(signed.proposal.id))).toContain(UNREAD_WORDS.slice(0, 60));
      expect(bank.fake.creates).toBe(0);
      expect((await api.proposal(signed.proposal.id))?.status).toBe("APPROVED");
      copy.when = null;
      await api.retry(signed.proposal.id);
      await minutes(3);
      await host.stop();
      expect(bank.fake.creates).toBe(1);
    });

    it("the copy turns out to be ahead after the payment began: it stops right before the bank, and nothing is left under way", async () => {
      const { signed, kept } = made.airwallex, dir = folder("airwallex"), copy = await server(kept), bank = new KeptBank(join(dir, "bank.json"));
      // Asked when the engine opens, when the payment begins, and at the rail: only the last one finds another host's row there.
      let begun = false, asked = 0;
      copy.when = (q) => {
        if (q.what !== "newest" || !begun || ++asked < 2) return "answer";
        const top = copy.newest(CO);
        if (asked === 2) copy.put(CO, [...copy.rows(CO), ...Array.from({ length: 100 }, (_, i) => ({ restart: 0, seq: top.seq + 1 + i, prev: i ? "e".repeat(64) : top.hash, hash: "e".repeat(64) }))]);
        return "silence";
      };
      due(signed);
      vi.setSystemTime(new Date(Date.parse(signed.until) - 60_000));
      const host = await start(dir, { copy, bank });
      await pause(1_000);
      begun = true;
      due(signed);
      await vi.waitFor(() => { expect(asked).toBeGreaterThan(1); }, { timeout: 20_000 });
      copy.when = null;
      await minutes(3);
      await host.stop();
      expect(bank.fake.creates).toBe(0);
      expect(rows(dir, "SELECT 1 FROM transfers WHERE status <> 'CANCELLED'")).toEqual([]);
      expect(held(dir)).toEqual([expect.stringContaining("older than the copy of their log")]);
    });

    /** The payment at its bank's rail, the copy's answer held back while `meanwhile` happens, then given. How often that bank paid. */
    async function heldBack(which: "simulated" | "airwallex", meanwhile: (host: NodeHost, expires: number, bank: KeptBank | null) => unknown): Promise<{ paid: number; dir: string }> {
      const { signed, kept } = made[which], dir = folder(which), copy = await server(kept), bank = which === "airwallex" ? new KeptBank(join(dir, "bank.json")) : null;
      const [{ e }] = rows<{ e: string }>(dir, `SELECT json_extract(terms_json, '$.expires_at') AS e FROM proposals WHERE proposal_id = '${signed.proposal.id}'`) as [{ e: string }];
      const { host, atRail } = await toTheRail(dir, copy, bank, signed);
      let give = (): void => undefined, waits = false;
      const until = new Promise<void>((ok) => { give = ok; });
      atRail((n) => { if (n > 1) return "answer"; waits = true; return until; });
      await vi.waitFor(() => { expect(waits).toBe(true); }, { timeout: 20_000, interval: 5 });
      await meanwhile(host, Date.parse(e), bank);
      give();
      await pause(1_000);
      await minutes(3);
      await host.stop();
      return { paid: bank ? bank.fake.creates : paidAt(dir), dir };
    }
    const onSql = (f: (sql: Sql) => Promise<unknown>) => (host: NodeHost) => f(d1Sql(host.db));
    const FROZEN = onSql((sql) => setFreeze(sql, { on: true, by: "test", reason: "made up", now: new Date() }));

    // The copy can take seconds to answer. What was asked before that wait says nothing about the moment after it.
    it.each<[string, "simulated" | "airwallex", (host: NodeHost, expires: number, bank: KeptBank | null) => unknown, string]>([
      ["the window the CFO signed for ends", "airwallex", (_, expires) => { vi.setSystemTime(new Date(expires)); }, "the approved terms expired at"],
      ["the window the CFO signed for ends", "simulated", (_, expires) => { vi.setSystemTime(new Date(expires)); }, "the approved terms expired at"],
      ["the payee's account is changed at Airwallex", "airwallex", (_, __, bank) => { for (const b of bank!.fake["beneficiaries"]) Object.assign(b, JSON.parse(JSON.stringify(b).replace("NL91ABNA0417164300", "NL20INGB0001234567"))); }, "payee_at_bank: the payee at Airwallex is not the one on file any more"],
      ["Airwallex is switched off", "airwallex", async (host) => { await d1Sql(host.db).run("UPDATE try_switches SET value = 'off' WHERE key = 'awx_act'"); later(6_000); }, "switched off (awx_act)"],
      ["a person stops all payments", "airwallex", (host) => engineStubs(host.namespace)(CO).paymentStop({ by: "Test Owner", by_id: "u_owner" }), "stopped_by_person"],
      ["the company closes", "airwallex", onSql((sql) => sql.run("UPDATE tenants SET closed_at = ? WHERE id = ?", [new Date().toISOString(), CO])), CLOSED_WORDS],
      ["a pilot's last day passes", "airwallex", onSql(async (sql) => {
        await sql.run("INSERT INTO company_modes (tenant_id, id, sandbox, pilot, set_at, set_by) VALUES (?, 'main', 1, 1, ?, 'test')", [CO, new Date().toISOString()]);
        await pilotWindow(sql, CO, new Date());
        await sql.run("UPDATE pilot_window SET ends_at = ? WHERE tenant_id = ?", [new Date(Date.now() - 1).toISOString(), CO]);
      }), "Your pilot ended on"],
      ["the platform is frozen", "airwallex", FROZEN, FROZEN_PREFIX],
      ["the platform is frozen", "simulated", FROZEN, FROZEN_PREFIX],
    ])("%s while the copy takes its time right before the %s bank: nothing is sent", async (_, which, meanwhile, words) => {
      const { paid, dir } = await heldBack(which, meanwhile);
      expect(paid).toBe(0);
      expect(held(dir)).toEqual([expect.stringContaining(words)]);
      // Nothing stays under way: the payout row is closed, or was not written yet when the check said no.
      expect(rows(dir, "SELECT 1 FROM transfers WHERE status <> 'CANCELLED'")).toEqual([]);
    });
    it.each(["simulated", "airwallex"] as const)("the copy's answer comes a few seconds before that window ends: the %s bank is asked once", async (which) => {
      const { paid, dir } = await heldBack(which, (_, expires) => { vi.setSystemTime(new Date(expires - 5_000)); });
      expect(paid).toBe(1);
      expect(held(dir)).toEqual([]);
    });

    it("an answer lost right before the bank does not end the payment: the copy is asked again, on a new connection, and it is paid once", async () => {
      const { signed, kept } = made.airwallex, dir = folder("airwallex"), copy = await server(kept), bank = new KeptBank(join(dir, "bank.json"));
      const { host, atRail } = await toTheRail(dir, copy, bank, signed);
      // Lost on the connection that stood, and on the new one after it.
      let asked = 0;
      atRail((n) => { asked = n; return n > 2 ? "answer" : "silence"; });
      await vi.waitFor(() => { expect(bank.fake.creates).toBe(1); }, { timeout: 20_000 });
      await minutes(3);
      await host.stop();
      expect(asked).toBeGreaterThan(2);
      expect(bank.fake.creates).toBe(1);
      expect(held(dir)).toEqual([]);
    });

    it("a copy that falls silent after the payment began: nothing is sent, that signature is over, and it says so", async () => {
      const { signed, kept } = made.airwallex, dir = folder("airwallex"), copy = await server(kept), bank = new KeptBank(join(dir, "bank.json"));
      const { host, atRail } = await toTheRail(dir, copy, bank, signed), api = engineStubs(host.namespace)(CO);
      let asked = 0;
      atRail((n) => { asked = n; return "silence"; });
      // Twice in the first go, on the connection that stood and on a new one; then two more goes.
      await vi.waitFor(() => { expect(asked).toBe(4); }, { timeout: 20_000 });
      await pause(1_000);
      copy.when = null;
      await minutes(3);
      expect((await api.proposal(signed.proposal.id))?.status).toBe("NEEDS_REAPPROVAL");
      const again = JSON.stringify(await api.retry(signed.proposal.id));
      expect(again).toContain("nothing was paid");
      expect(again).toContain("file it again and sign again");
      await minutes(3);
      await host.stop();
      expect(bank.fake.creates).toBe(0);
      expect(held(dir)).toEqual([UNREAD_BEFORE_CREATE_WORDS]);
      expect(rows(dir, "SELECT 1 FROM transfers WHERE status <> 'CANCELLED'")).toEqual([]);
    });

    /** The folder as it is on the disk when the host dies while the copy is awaited before a payout (question `nth` from the first create on). */
    async function diedInTheWait(dir: string, copy: CopyStand, bank: KeptBank | null, signed: Signed, nth: number): Promise<string> {
      const died = `${dir}-died`, { host, atRail } = await toTheRail(dir, copy, bank, signed);
      let waits = false;
      atRail((k) => { if (k < nth) return "answer"; waits = true; return "silence"; });
      await vi.waitFor(() => { expect(waits).toBe(true); }, { timeout: 20_000, interval: 5 });
      cpSync(dir, died, { recursive: true });
      const kept = copy.kept();
      // What the first host still does, in its own folder, is not what the copy knows of the one that died.
      copy.when = null;
      await host.stop(10);
      await pause(300);
      copy.keep(kept);
      rmSync(join(died, "host.lease"), { force: true });
      return died;
    }
    const write = (dir: string, sql: string, ...a: unknown[]) => { const db = new Database(join(dir, "data", "companies", `${CO}.sqlite`)); try { db.prepare(sql).run(...a); } finally { db.close(); } };
    const statusOf = (dir: string, id: string) => rows<{ status: string }>(dir, `SELECT status FROM proposals WHERE proposal_id = '${id}'`)[0]!.status;
    /** Until that payment is over, a few seconds of the clock at a time: a start finishes what was under way a little later. */
    const over = (host: NodeHost, id: string) => vi.waitFor(async () => { later(5_000); expect((await engineStubs(host.namespace)(CO).proposal(id))?.status).not.toBe("EXECUTING"); }, { timeout: 20_000, interval: 100 });
    const begun = (dir: string) => rows<{ s: string }>(dir, "SELECT step || ' ' || status AS s FROM money_steps ORDER BY n").map((r) => r.s);
    const spokenFor = (dir: string) => rows(dir, "SELECT currency FROM payout_reservations WHERE status = 'HELD'");

    it.each(["as it was", "too little money", "another account on file"])("the host dies while the copy is awaited, and starts again with %s: paid once, or closed with its money let go and its bill free", async (now) => {
      const { signed, kept } = made.airwallex, dir = folder("airwallex"), copy = await server(kept);
      const died = await diedInTheWait(dir, copy, new KeptBank(join(dir, "bank.json")), signed, 1), bank = new KeptBank(join(died, "bank.json")), call = bank.fake.call.bind(bank.fake);
      expect([begun(died), rows(died, "SELECT 1 FROM transfers"), statusOf(died, signed.proposal.id), spokenFor(died)]).toEqual([["transfer STARTED"], [], "EXECUTING", [{ currency: "EUR" }]]);
      if (now === "too little money") bank.fake.call = async (r) => (r.path === "/balances/current" ? { ok: true, status: 200, json: [{ currency: "EUR", available_amount: 700, pending_amount: 0, reserved_amount: 0 }] } : call(r)) as Awaited<ReturnType<typeof call>>;
      if (now === "another account on file") write(died, "UPDATE beneficiaries SET status = 'REPLACED' WHERE beneficiary_id = (SELECT json_extract(terms_json, '$.beneficiary_id') FROM proposals WHERE proposal_id = ?)", signed.proposal.id);
      due(signed);
      const again = await start(died, { copy, bank });
      const paid = now === "as it was";
      // The faked Airwallex has no settlement to simulate, so what was sent there stays on its way.
      if (paid) await vi.waitFor(() => { later(5_000); expect(bank.fake.creates).toBe(1); }, { timeout: 20_000, interval: 100 });
      else await over(again, signed.proposal.id);
      await minutes(5);
      await again.stop();
      expect([bank.fake.creates, spokenFor(died)]).toEqual([paid ? 1 : 0, []]);
      if (!paid) expect([statusOf(died, signed.proposal.id), rows(died, "SELECT 1 FROM ap_invoices WHERE proposal_id IS NOT NULL")]).toEqual(["NEEDS_REAPPROVAL", []]);
    });

    it.each([[300_000_000, 1], [2_000_000, 0]])("the same for a bill in euros that was converted for, with EUR cents %i when it starts again: %i paid", async (cents, times) => {
      vi.setSystemTime(new Date("2026-12-22T09:00:00Z"));
      const dir = join(root, `case-${++n}`), copy = await server(), key = new FakeAuthenticator(), at = { origin: "https://cloud.test", rpId: "cloud.test" };
      mkdirSync(dir);
      const host = await start(dir, { copy, bank: null, create: true }), api = engineStubs(host.namespace)(CO), st = await api.passkeyStart(at);
      await api.passkeyFinish({ code: st.code, credential: key.register({ challenge: st.challenge, ...at }), label: "Test Owner", person: "u_owner" });
      later(60_000);
      const planned = await api.propose((await api.uploadSample("clean"))!.invoice!.id);
      if (!planned.ok) throw new Error(planned.reason);
      const { id, terms_sha256, challenge } = planned.proposal, approved = await api.approve({ person: "u_owner", proposal_id: id, terms_sha256, credential: key.sign({ challenge, ...at, counter: 1 }) });
      await api.confirmation({ proposal_id: id, delivered: true });
      await host.stop();
      const signed = { proposal: { id }, until: approved.cooldown_until! }, died = await diedInTheWait(dir, copy, null, signed, 2);
      expect([begun(died), rows(died, "SELECT 1 FROM transfers"), paidAt(died)]).toEqual([["conversion DONE", "transfer STARTED"], [], 0]);
      const bank = JSON.parse(rows<{ value: string }>(died, "SELECT value FROM do_state WHERE key = 'bank'")[0]!.value) as { bal: { EUR: { availableCents: number } } };
      bank.bal.EUR.availableCents = cents;
      write(died, "UPDATE do_state SET value = ? WHERE key = 'bank'", JSON.stringify(bank));
      due(signed);
      const again = await start(died, { copy, bank: null });
      await over(again, id);
      await minutes(5);
      await again.stop();
      expect([paidAt(died), spokenFor(died), statusOf(died, id) === "EXECUTED"]).toEqual([times, [], times === 1]);
    });

    it("a host without a copy asks right before the bank what it asked before there was one, the company first, and nothing of the freeze", async () => {
      const { signed } = made.airwallex, dir = folder("airwallex"), bank = new KeptBank(join(dir, "bank.json"));
      const { host, atRail } = await toTheRail(dir, null, bank, signed), prepared = vi.spyOn(host.db, "prepare");
      let before: string[] = [];
      bank.create = async (when) => { if (when === "before") { const said = prepared.mock.calls.map(([sql]) => sql); before = said.slice(said.findLastIndex((s) => s.includes("INSERT INTO awx_act_spend")) + 1); } };
      atRail(() => "silence");
      await vi.waitFor(() => { expect(bank.fake.transfers).toHaveLength(1); }, { timeout: 20_000 });
      await host.stop();
      expect(before[0]).toBe("SELECT name, closed_at FROM tenants WHERE id = ?");
      expect(before[1]).toContain("company_modes");
      expect(before.length).toBeGreaterThan(2);
      expect(before.join()).not.toContain("platform_freeze");
    });
  });
});
