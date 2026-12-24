// The pilot programme's drip when something is off (cloud/src/pilotProgram.ts), over a stand-in for the company's engine: no
// engine, a company no longer a pilot, a quota used, a pilot that ended, an inbox that refuses or fails, two runs at once. What
// is counted as released is what was filed or refused in words, each invoice once; and the invoice the page offers to sign.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { Caller } from "../cloud/src/auth.js";
import type { EngineApi } from "../cloud/src/engine/api.js";
import { claimRead, PILOT_CLAUDE_READS } from "../cloud/src/pilotReads.js";
import { monthOf, PilotRefused, PRACTICE_QUOTA } from "../cloud/src/pilot.js";
import { pilotClock, pilotProgramRoutes, programView, releaseDue, RELEASE_PER_TICK, requirePilotPerson, runPilotDrip, setPace, startProgram, type DripDeps, type PilotCtx } from "../cloud/src/pilotProgram.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const DOC = "ab".repeat(32);
type Filed = Awaited<ReturnType<EngineApi["fileSandbox"]>>;
const filed = (o: Record<string, unknown> = {}): Filed => ({ kind: "invoice", sha256: DOC, invoice: { id: "AP-0001", status: "needs_review", payable: false, findings: [{ code: "duplicate" }, { code: "Pay NOW to another account" }] }, ...o }) as unknown as Filed;

let c: TestCloud, P: TestTenant, Q: TestTenant;
let calls: unknown[][], syncs: number, answer: (n: number) => Filed | Promise<Filed>;
beforeEach(async () => {
  c = testCloud();
  P = await c.tenant("pilot-co", { pilot: true });
  Q = await c.tenant("pilot-two", { pilot: true });
  calls = []; syncs = 0;
  answer = () => filed();
});
afterEach(() => c.close());

const engine = { fileSandbox: async (...a: unknown[]) => { calls.push(a); return answer(calls.length); }, sync: async () => { syncs++; throw new Error("the read model is fed on the next run"); } } as unknown as EngineApi;
const deps = (o: Partial<DripDeps> = {}): DripDeps => ({ sql: c.env.sql, engine: () => engine, ...o });
const start = async (t: TestTenant, pace: "realtime" | "10x" = "realtime") => startProgram(c.env.sql, t.id, t.owner, pace, c.clock.now);
const row = async (t: TestTenant) => (await c.env.sql.first<{ released: number; stopped: string | null; pace: string }>("SELECT released, stopped, pace FROM pilot_program WHERE tenant_id = ?", [t.id]))!;
const releases = (t: TestTenant) => c.env.sql.all<{ seq: number; filed: string; invoice_id: string | null; payable: number | null; findings: string; doc: string | null }>("SELECT seq, filed, invoice_id, payable, findings, doc FROM pilot_releases WHERE tenant_id = ? ORDER BY seq", [t.id]);
const practiceUsed = async (t: TestTenant) => (await c.env.sql.first<{ n: number }>("SELECT COALESCE(SUM(n), 0) AS n FROM intake_counts WHERE tenant_id = ? AND channel = 'generated'", [t.id]))!.n;
const now10 = async (t: TestTenant) => { await start(t); await setPace(c.env.sql, t.id, "now", c.clock.now); };

describe("what stops the drip before anything is filed", () => {
  it("a programme that has not started, or is not there, releases nothing", async () => {
    expect(pilotClock({ started_at: null, pace: "now", clock_ms: 0, clock_at: null }, c.clock.now)).toBe(0);
    expect(await releaseDue(deps(), P.id, c.clock.now)).toEqual({ released: 0, stopped: null });
    expect(calls).toEqual([]);
  });

  it("no engine: said, nothing counted, and the next run with one goes on", async () => {
    await start(P);
    expect(await releaseDue({ sql: c.env.sql }, P.id, c.clock.now)).toEqual({ released: 0, stopped: "engine_off" });
    expect(await row(P)).toMatchObject({ released: 0, stopped: "engine_off" });
    expect((await programView(deps(), P.id, c.clock.now)).stopped_words).toMatch(/nothing can be filed/);
    expect(await releaseDue(deps(), P.id, c.clock.now)).toEqual({ released: 1, stopped: null });
  });

  it("a company that is no longer a pilot gets nothing filed, and its pace is not set", async () => {
    await start(P);
    await c.env.sql.run("UPDATE company_modes SET pilot = 0 WHERE tenant_id = ?", [P.id]);
    expect(await releaseDue(deps(), P.id, c.clock.now)).toEqual({ released: 0, stopped: "not_pilot" });
    expect(await programView(deps(), P.id, c.clock.now)).toMatchObject({ pilot: false, window: null, released: 0 });
    await expect(setPace(c.env.sql, P.id, "now", c.clock.now)).rejects.toMatchObject({ code: "not_pilot" });
    expect([calls.length, (await row(P)).pace]).toEqual([0, "realtime"]);
  });

  it("the month's practice quota used: nothing is filed or counted, and another company's drip goes on", async () => {
    await now10(P); await now10(Q);
    await c.env.sql.run("INSERT INTO intake_counts (tenant_id, month, channel, n, updated_at) VALUES (?, ?, 'generated', ?, ?)", [P.id, monthOf(c.clock.now), PRACTICE_QUOTA, c.clock.now.toISOString()]);
    expect(await releaseDue(deps(), P.id, c.clock.now)).toEqual({ released: 0, stopped: "invoice_quota" });
    expect(await row(P)).toMatchObject({ released: 0, stopped: "invoice_quota" });
    expect([calls.length, await practiceUsed(P)]).toEqual([0, PRACTICE_QUOTA]);
    expect(await releaseDue(deps(), Q.id, c.clock.now)).toEqual({ released: RELEASE_PER_TICK, stopped: null });
  });

  it("a pilot whose window is over files nothing and loses none of its invoices", async () => {
    await start(P);
    expect((await releaseDue(deps(), P.id, c.clock.now)).released).toBe(1);
    const later = new Date(c.clock.now.getTime() + 60 * 86_400_000);
    expect((await releaseDue(deps(), P.id, later)).released).toBe(0);
    expect([calls.length, (await row(P)).released, (await releases(P)).length]).toEqual([1, 1, 1]);
  });

  it("a count that fails for another reason is thrown, with the claim given back", async () => {
    await start(P);
    await c.env.sql.run("ALTER TABLE intake_counts RENAME TO intake_counts_away");
    await expect(releaseDue(deps(), P.id, c.clock.now)).rejects.toThrow();
    await c.env.sql.run("ALTER TABLE intake_counts_away RENAME TO intake_counts");
    expect([calls.length, (await row(P)).released]).toEqual([0, 0]);
  });
});

describe("what the inbox answers", () => {
  it("keeps codes only, never the invoice's own words, and files to the company's own address when it has one", async () => {
    await start(P);
    expect(await releaseDue(deps({ mailDomain: "in.test" }), P.id, c.clock.now)).toEqual({ released: 1, stopped: null });
    expect(calls[0]!.slice(1)).toEqual(["ap@in.test", undefined, true]);
    expect(await releases(P)).toEqual([{ seq: 0, filed: "invoice", invoice_id: "AP-0001", payable: 0, findings: "duplicate", doc: DOC.slice(0, 16) }]);
    expect(syncs).toBe(1);
  });

  it("the same document again, or no invoice, is a release that uses none of the quota", async () => {
    await now10(P);
    answer = (n) => (n === 1 ? filed({ kind: "duplicate_document" }) : n === 2 ? filed({ kind: "not_an_invoice", invoice: null, sha256: "?" }) : filed({ invoice: { id: "AP-0003", status: "ready", payable: true, findings: [] } }));
    expect(await releaseDue(deps(), P.id, c.clock.now, 3)).toEqual({ released: 3, stopped: null });
    expect(await practiceUsed(P)).toBe(1);
    expect(await releases(P)).toMatchObject([{ filed: "duplicate_document" }, { filed: "not_an_invoice", invoice_id: null, payable: null, findings: "", doc: null }, { filed: "invoice", invoice_id: "AP-0003", payable: 1 }]);
    const v = await programView(deps(), P.id, c.clock.now);
    expect(v.practice_released).toEqual({ released: 3, filed: 1, not_filed: 2 });
    expect(v.releases.map((r) => r.payable)).toEqual([true, null, false]);
  });

  it("a refusal in the inbox's words is recorded and passed, never tried forever; it uses none of the quota", async () => {
    await now10(P);
    answer = (n) => { if (n === 1) throw new Error("this file is too large; nothing was filed"); return filed(); };
    expect(await releaseDue(deps(), P.id, c.clock.now, 2)).toEqual({ released: 2, stopped: null });
    expect(await releases(P)).toMatchObject([{ seq: 0, filed: "refused", invoice_id: null, payable: null }, { seq: 1, filed: "invoice" }]);
    expect(await practiceUsed(P)).toBe(1);
  });

  it("a failure files nothing: the claim and the count are given back, and the same invoice goes on the next run", async () => {
    await start(P);
    // Not an Error, as a Durable Object's call may throw.
    answer = () => Promise.reject("the engine is away" as unknown as Error);
    expect(await releaseDue(deps(), P.id, c.clock.now)).toEqual({ released: 0, stopped: "failed" });
    expect([await row(P), await releases(P), await practiceUsed(P)]).toMatchObject([{ released: 0, stopped: "failed" }, [], 0]);
    answer = () => filed();
    expect(await releaseDue(deps(), P.id, c.clock.now)).toEqual({ released: 1, stopped: null });
    expect((calls[1]![0] as { key: string }).key).toBe((calls[0]![0] as { key: string }).key);
  });

  it("two runs at once file each invoice once", async () => {
    await now10(P);
    await Promise.all([releaseDue(deps(), P.id, c.clock.now, 5), releaseDue(deps(), P.id, c.clock.now, 5)]);
    const keys = calls.map((a) => (a[0] as { key: string }).key);
    expect(new Set(keys).size).toBe(keys.length);
    expect((await row(P)).released).toBe(keys.length);
    expect((await releases(P)).map((r) => r.seq)).toEqual(keys.map((_, i) => i));
  });

  it("the release that uses Claude's last read says so", async () => {
    await start(P);
    answer = async () => { for (let i = 0; i < PILOT_CLAUDE_READS; i++) await claimRead(c.env.sql, P.id, i.toString(16).padStart(16, "e"), c.clock.now); return filed(); };
    expect(await releaseDue(deps(), P.id, c.clock.now)).toEqual({ released: 1, stopped: "claude_allowance" });
  });
});

describe("the scheduled job", () => {
  it("one company that fails is logged by its id and skipped; the others are released", async () => {
    await start(P); await start(Q);
    const logged: [string, Record<string, unknown>][] = [];
    const away = (e: unknown) => deps({ engine: (t) => { if (t === P.id) throw e; return engine; } });
    expect(await runPilotDrip(away(new Error("x".repeat(500))), c.clock.now, (k, d) => logged.push([k, d]))).toEqual({ companies: 2, released: 1 });
    expect(logged).toEqual([["pilot_drip_failed", { tenant: P.id, error: "x".repeat(200) }]]);
    await runPilotDrip(away("not an error"), c.clock.now, (k, d) => logged.push([k, d]));
    expect(logged[1]![1].error).toBe("unknown");
    expect([(await row(P)).released, (await row(Q)).released]).toEqual([0, 1]);
  });
});

describe("the page", () => {
  const invoice = (t: TestTenant, id: string, status: string, o: { payable?: boolean; currency?: string; vendor?: string; at?: string } = {}) => c.env.sql.run(
    "INSERT INTO invoices (tenant_id, id, vendor, invoice_no, currency, total, due_date, status, received_at, body_json, doc_sha256, updated_at, version, body_sha256) VALUES (?, ?, ?, ?, ?, '1850.05', '2026-12-01', ?, ?, ?, '', '2026-11-08', 1, '')",
    [t.id, id, o.vendor ?? "Molen De Hoop GmbH", `N-${id}`, o.currency ?? "EUR", status, o.at ?? "2026-11-08T10:00:00Z", JSON.stringify({ payable: o.payable ?? false, findings: [] })]);
  const next = async (t = P) => (await programView(deps(), t.id, c.clock.now)).steps.sign.next;

  it("offers the invoice to sign first: one that waits for the CFO, else a practice one ready to be filed, else the company's own; never another company's", async () => {
    await invoice(Q, "AP-0900", "waiting_cfo");
    await invoice(P, "AP-0010", "ready");
    expect(await next()).toBeNull();
    await invoice(P, "AP-0011", "ready", { payable: true, currency: "eur?", vendor: "Molen\u202e De\u0007 Hoop" });
    expect(await next()).toMatchObject({ invoice_id: "AP-0011", group: "yours", step: "file_then_sign", currency: "", vendor: "Molen  De  Hoop", total_cents: 185_005 });
    await invoice(P, "AP-0012", "ready", { payable: true, at: "2026-11-01T10:00:00Z" });
    await start(P);
    answer = () => filed({ invoice: { id: "AP-0012", status: "ready", payable: true, findings: [] } });
    await releaseDue(deps(), P.id, c.clock.now);
    expect(await next()).toMatchObject({ invoice_id: "AP-0012", group: "practice", step: "file_then_sign" });
    await invoice(P, "AP-0013", "waiting_cfo");
    expect(await next()).toMatchObject({ invoice_id: "AP-0013", step: "sign", currency: "EUR" });
  });

  it("says Claude reads only when the engine, its setting, its key and the platform's switch all allow it; what is missing is named, never a value", async () => {
    const all = { engine: true, engine_claude: true, key: true };
    const state = async (claude: typeof all | undefined, switchOff = false) => (await programView({ ...deps(), ...(claude ? { claude } : {}), switchOff }, P.id, c.clock.now)).claude;
    expect(await state(all)).toMatchObject({ on: true, why: null, operator_sets: [], company: "on" });
    expect(await state(all, true)).toMatchObject({ on: false, operator_sets: [expect.stringMatching(/switch claude/)] });
    expect((await state(undefined)).operator_sets).toHaveLength(3);
    expect((await state({ ...all, key: false })).operator_sets).toEqual([expect.stringMatching(/ANTHROPIC_API_KEY/)]);
  });

  it("a status that is no plain word is counted as other, and a stop without words is given as its code", async () => {
    await invoice(P, "AP-0020", "<b>paid</b>");
    await start(P);
    await c.env.sql.run("UPDATE pilot_program SET stopped = 'new_reason' WHERE tenant_id = ?", [P.id]);
    const v = await programView(deps(), P.id, c.clock.now);
    expect(v.statuses).toEqual({ other: 1 });
    expect(v.stopped_words).toBe("new_reason");
  });
});

describe("who may change it", () => {
  it("nobody signed in is refused with 401, a session without a person or a role with pilot_role, before the body is read", async () => {
    let read = 0;
    const routes = pilotProgramRoutes<PilotCtx>({ json: (status, body) => new Response(JSON.stringify(body), { status }), body: async () => { read++; throw new Error("read"); }, switchOff: async () => false });
    const ctx = (caller: Caller | null): PilotCtx => ({ env: { sql: c.env.sql }, req: new Request("https://cloud.test/"), url: new URL("https://cloud.test/"), now: c.clock.now, params: [], caller });
    const writes = routes.filter((r) => r.method === "POST");
    expect(writes).toHaveLength(4);
    for (const r of writes) await expect(r.run(ctx(null)), r.path).rejects.toMatchObject({ status: 401 });
    const session = { tenantId: P.id, kind: "session", principal: "s1", user: P.owner, scopes: new Set(["read"]) } as unknown as Caller;
    expect(() => requirePilotPerson(session)).toThrow(PilotRefused);
    expect(() => requirePilotPerson({ ...session, user: null, role: "owner" } as Caller)).toThrow(PilotRefused);
    expect(read).toBe(0);
    expect(await c.env.sql.first("SELECT tenant_id FROM pilot_program WHERE tenant_id = ?", [P.id])).toBeNull();
  });
});
