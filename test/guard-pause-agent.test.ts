// Sentinel Guard's pause of an agent stops the money in Purser Cloud too (24 Dec 2026; cloud/src/guard.ts pauseAgent,
// src/engine/host.ts guardPause, src/policy/signedApproval.ts pausedSinceApproval). Before, it was a row the pay route
// compared with the Payer's name, and the company's engine never heard of it. Through the real routes, on a practice
// company that pays small invoices alone. A software passkey, the made-up bank; nothing reaches the network.
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { audit } from "../src/audit/log.js";
import { reapplyKeptFreezes } from "../cloud/src/engine/freezesKept.js";
import { cloudPort, guardCron, guardView, type GuardCloudEnv } from "../cloud/src/guard.js";
import type { DB } from "../src/db/open.js";
import { guardPaused } from "../src/policy/guardHold.js";
import { pausedSinceApproval } from "../src/policy/signedApproval.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { ORIGIN, RP, stepUpHeaders, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

vi.setConfig({ testTimeout: 120_000 });
type Paid = { proposal: { id: string; status: string }; alone?: object; alone_declined?: { by: string; why: string } };
let c: TestCloud, A: TestTenant;
const ledgers = new Map<string, DB>(), db = () => ledgers.get(A.id)!;
const env = (): GuardCloudEnv => ({ sql: c.env.sql, engine: c.env.engine });
const pause = (agent: string, e = env()) => cloudPort(e, () => new Date()).pauseAgent(A.id, agent, { action: "pause_agent", target: agent, tenant: A.id, finding: "injection-campaign", why: "a test", from: "detector" } as never);
const rows = (agent: string) => c.env.sql.all<{ id: string }>("SELECT id FROM guard_actions WHERE tenant_id = ? AND action = 'pause_agent' AND target = ? AND status = 'active' ORDER BY at", [A.id, agent]);
const undo = async (id: string, headers?: Record<string, string>) => c.req("POST", `/v1/security/guard/${id}/undo`, { key: A.session, headers: headers ?? await stepUpHeaders(c, A.session, A.ownerPasskey) });
const small = async () => ((await c.req("GET", "/v1/engine/invoices", { key: A.session })).json as { items: { id: string; status: string; currency: string; total: string }[] }).items.filter((i) => i.status === "ready" && i.currency === "EUR" && Number(i.total) <= 400);
const pay = async (id: string) => { const r = await c.req("POST", `/v1/engine/invoices/${id}/pay`, { key: A.session, body: {} }); expect(r.status, JSON.stringify(r.json)).toBe(200); return r.json as unknown as Paid; };
const sent = () => (db().prepare("SELECT COUNT(*) AS n FROM transfers").get() as { n: number }).n;

beforeAll(async () => {
  c = testCloud({ engine: true, secureDefaults: true, onLedger: (id, l) => { ledgers.set(id, l); } });
  c.env.retryDelayMs = 0; c.env.outbound = async () => new Response("{}", { status: 200 });
  vi.useFakeTimers({ toFake: ["Date"], now: c.clock.now });
  A = await c.tenant("pauses", { pilot: true });
  const phone = new FakeAuthenticator("platform"), s = await c.req("POST", "/v1/engine/passkey/start", { key: A.session });
  await c.req("POST", "/v1/engine/passkey/finish", { key: A.session, body: { code: s.json.code, credential: phone.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP }) } });
  await c.req("POST", "/v1/sandbox/practice-limit", { key: A.session, body: {} });
  for (const seed of ["p-1", "p-2"]) await c.req("POST", "/v1/sandbox/generate", { key: A.session, body: { pack: "mixed", n: 10, seed } });
}, 120_000);
afterAll(() => { vi.useRealTimers(); c.close(); });

it("the Checker paused: a small one is filed and waits, also after the owner's undo, which takes the passkey; the next one is paid alone again", async () => {
  const [first, second, third] = await small();
  expect((await pay(first!.id)).alone).toBeTruthy();
  const before = sent(), alone = (db().prepare("SELECT proposal_id AS id FROM approvals WHERE method = 'policy'").get() as { id: string }).id;
  expect(pausedSinceApproval(db(), alone)).toBeNull();
  await pause("checker");
  expect(guardPaused(db(), "checker")).toBe(true);
  expect(pausedSinceApproval(db(), alone)).toMatch(/Checker agent is paused/);
  const p = await pay(second!.id);
  expect(p).toMatchObject({ proposal: { status: "PENDING_APPROVAL" }, alone_declined: { by: "code", why: expect.stringContaining("the Checker agent is paused") } });
  const [row] = await rows("checker");
  expect((await undo(row!.id, {})).status).toBe(403);
  expect(guardPaused(db(), "checker")).toBe(true);
  expect((await undo(row!.id)).status).toBe(200);
  expect(guardPaused(db(), "checker")).toBe(false);
  expect(pausedSinceApproval(db(), alone)).toMatch(/was paused after code approved/);
  await c.req("POST", `/v1/engine/proposals/${p.proposal.id}/retry`, { key: A.session });
  expect((await c.req("GET", `/v1/engine/proposals/${p.proposal.id}`, { key: A.session })).json).toMatchObject({ proposal: { status: "PENDING_APPROVAL" } });
  expect(sent()).toBe(before);
  vi.setSystemTime(Date.now() + 1000);
  expect((await pay(third!.id)).alone).toBeTruthy();
});

it("another agent's pause never reaches the engine: it would stop what the CFO signed", async () => {
  await pause("treasury");
  expect(await rows("treasury")).toHaveLength(1);
  expect(guardPaused(db(), "treasury")).toBe(false);
  expect((await undo((await rows("treasury"))[0]!.id)).status).toBe(200);
});

it("with the practice limit a Checker that leaves it to the CFO stops nothing: it does not know that limit", async () => {
  const [inv] = await small();
  audit(db(), "checker", "ap.checker_decided", inv!.id, { invoice_id: inv!.id, source: "claude", outcome: "ask_cfo" });
  expect((await pay(inv!.id)).alone).toBeTruthy();
});

it("two pauses of one agent: it runs again only after the last undo", async () => {
  await pause("payer"); await pause("payer");
  const two = await rows("payer");
  expect((await undo(two[0]!.id)).status).toBe(200);
  expect(guardPaused(db(), "payer")).toBe(true);
  expect((await undo(two[1]!.id)).status).toBe(200);
  expect(guardPaused(db(), "payer")).toBe(false);
});

it("an engine that does not take the pause: no row says it did, and an undo it does not take leaves the row", async () => {
  await expect(pause("payer", { ...env(), engine: () => undefined })).rejects.toThrow(/did not pause the agent/);
  expect(await rows("payer")).toEqual([]);
  await pause("payer");
  const real = c.env.engine!;
  c.env.engine = ((t: string) => new Proxy(real(t), { get: (e, m) => (m === "guardPause" ? async () => { throw new Error("offline"); } : e[m as keyof typeof e]) })) as typeof real;
  try { expect((await undo((await rows("payer"))[0]!.id)).status).not.toBe(200); } finally { c.env.engine = real; }
  expect(await rows("payer")).toHaveLength(1);
  expect(guardPaused(db(), "payer")).toBe(true);
});

it("a pause from before the engine knew them arrives when it opens, and one only the engine holds gets a row an owner can undo", async () => {
  db().prepare("DELETE FROM settings WHERE key = 'guard.pause.payer'").run();
  await reapplyKeptFreezes({ db: db(), sql: c.env.sql, tenantId: A.id, otherLedger: null });
  expect(guardPaused(db(), "payer")).toBe(true);
  await c.env.sql.run("UPDATE guard_actions SET status = 'undone' WHERE tenant_id = ? AND action = 'pause_agent'", [A.id]);
  await guardCron(env(), new Date());
  const [row] = await rows("payer");
  expect((await undo(row!.id)).status).toBe(200);
  expect(guardPaused(db(), "payer")).toBe(false);
});

it("a ledger that may be another company's writes no row for an agent it holds paused", async () => {
  await pause("checker");
  await c.env.sql.run("UPDATE guard_actions SET status = 'done' WHERE tenant_id = ? AND action = 'pause_agent' AND target = 'checker'", [A.id]);
  await reapplyKeptFreezes({ db: db(), sql: c.env.sql, tenantId: A.id, otherLedger: async () => "another company" });
  expect(await rows("checker")).toEqual([]);
  expect(guardPaused(db(), "checker")).toBe(true);
  // Its own ledger: the row comes, and an owner undoes it.
  await reapplyKeptFreezes({ db: db(), sql: c.env.sql, tenantId: A.id, otherLedger: async () => null });
  expect((await undo((await rows("checker"))[0]!.id)).status).toBe(200);
  expect(guardPaused(db(), "checker")).toBe(false);
});

it("the ledger restored to before a pause that is undone by now: it still knows when the pause ended", async () => {
  const at = () => (db().prepare("SELECT value, updated_at AS at FROM settings WHERE key = 'guard.pause.payer'").get()) as { value: string; at: string } | undefined;
  await pause("payer");
  vi.setSystemTime(Date.now() + 1000);
  expect((await undo((await rows("payer"))[0]!.id)).status).toBe(200);
  const ended = (await c.env.sql.first<{ at: string }>("SELECT MAX(undone_at) AS at FROM guard_actions WHERE tenant_id = ? AND target = 'payer' AND status = 'undone'", [A.id]))!.at;
  db().prepare("DELETE FROM settings WHERE key = 'guard.pause.payer'").run();
  vi.setSystemTime(Date.now() + 60_000);
  await reapplyKeptFreezes({ db: db(), sql: c.env.sql, tenantId: A.id, otherLedger: null });
  expect(at()).toEqual({ value: "off", at: ended });
});

it("an active pause and an active freeze the engine does not hold: the guard's next pass sets them again", async () => {
  await pause("checker");
  await cloudPort(env(), () => new Date()).freezePayee(A.id, "acme-gmbh", { action: "freeze_payee", target: "acme-gmbh", tenant: A.id, finding: "f", why: "a test", from: "detector" } as never);
  db().prepare("DELETE FROM settings WHERE key IN ('guard.pause.checker', 'guard.freeze.acme-gmbh')").run();
  await guardCron(env(), new Date());
  expect(guardPaused(db(), "checker")).toBe(true);
  expect(await c.env.engine!(A.id).guardFrozen()).toContain("acme-gmbh");
  expect(await rows("checker")).toHaveLength(1);
});

it("an undo that finishes while a pass is running is not taken back by the next one", async () => {
  if (!(await rows("checker")).length) await pause("checker");
  const real = c.env.engine!(A.id), ids = (await rows("checker")).map((r) => r.id);
  let first = true;
  const slow = { ...env(), engine: () => new Proxy(real, { get: (e, m) => m !== "guardPaused" ? e[m as keyof typeof e] : async () => {
    const held = await e.guardPaused();
    if (first) { first = false; for (const id of ids) expect((await undo(id)).status).toBe(200); }
    return held;
  } }) } as GuardCloudEnv;
  await guardCron(slow, new Date()); await guardCron(env(), new Date());
  expect(guardPaused(db(), "checker")).toBe(false);
  expect(await rows("checker")).toEqual([]);
});

it("a pause ends only by an owner's undo: a month of passes later it still stands, first on the owner's list, however much came after", async () => {
  if (!(await rows("checker")).length) await pause("checker");
  const [row] = await rows("checker");
  for (let i = 0; i < 120; i++) await c.env.sql.run("INSERT INTO guard_actions (tenant_id, id, at, action, target, finding, why, origin, status) VALUES (?, ?, ?, 'alert', 'x', 'f', 'w', 'detector', 'done')", [A.id, `ga_n${i}`, new Date(Date.now() + 30 * 86_400_000).toISOString()]);
  vi.setSystemTime(Date.now() + 31 * 86_400_000);
  await guardCron(env(), new Date()); await guardCron(env(), new Date());
  expect(guardPaused(db(), "checker")).toBe(true);
  const list = (await guardView(c.env.sql, A.id, new Date(), { triage: false })).actions;
  expect(list.findIndex((a) => a.id === row!.id)).toBeGreaterThanOrEqual(0);
  expect(list.find((a) => a.id === row!.id)).toMatchObject({ status: "active" });
});

it("a row the engine refuses does not keep the others from being set again", async () => {
  await c.env.sql.run("INSERT INTO guard_actions (tenant_id, id, at, action, target, finding, why, origin, status) VALUES (?, 'ga_bad', ?, 'freeze_payee', 'Not A Key!', 'f', 'w', 'detector', 'active')", [A.id, new Date().toISOString()]);
  await pause("payer");
  db().prepare("DELETE FROM settings WHERE key = 'guard.pause.payer'").run();
  await guardCron(env(), new Date());
  expect(guardPaused(db(), "payer")).toBe(true);
});
