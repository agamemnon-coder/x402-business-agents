// How the pilots do (cloud/src/pilotKpis.ts): counted from what a company's own records hold, beside goals set beforehand.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { kpisOf, KPI_GOALS, type Answer } from "../cloud/src/pilotKpis.js";
import { ADMIN_TOKEN, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const row = (id: string, o: object = {}) => ({ id, started_at: "2026-12-28T09:00:00.000Z", paid_at: null, days: 1, terms: "1.1", traps: 0, let_through: 0, claude_micros: 0, ...o });
const of = (rows: ReturnType<typeof row>[], said: [string, Answer][] = []) => Object.fromEntries(kpisOf(rows, new Map(said)).kpis.map((k) => [k.k, k]));

describe("the figures, from rows", () => {
  it("nothing to count is null, never zero, and is neither good nor bad", () => {
    for (const k of Object.values(of([]))) expect(k, k.k).toMatchObject({ value: null, met: null, n: 0, of: 0 });
    expect(of([row("a", { started_at: null })])).toMatchObject({ opened: { value: 0, met: false, n: 0, of: 1 }, first_payment: { value: null, met: null } });
  });
  it("counts who opened, who saw a payment, how fast, who came back and who would use it", () => {
    const k = of([row("a", { paid_at: "2026-12-28T09:04:10.000Z", days: 2 }), row("b", { paid_at: "2026-12-28T09:20:00.000Z" }), row("c"), row("d", { started_at: null })], [["a", "yes"], ["b", "no"], ["d", "yes"]]);
    expect(k.opened).toMatchObject({ value: 75, n: 3, of: 4, met: false }); expect(k.first_payment).toMatchObject({ value: 66, n: 2, of: 3, met: true });
    // The middle of 4:10 and 20:00, rounded up; the answer of a company nobody opened is not counted.
    expect(k.minutes).toMatchObject({ value: 13, met: false }); expect(k.back).toMatchObject({ value: 33, n: 1 }); expect(k.would_use).toMatchObject({ value: 50, n: 1, of: 2, met: true });
  });
  it("leaves out a company that accepted no terms that say it is counted, and one that said no", () => {
    const rows = [row("a", { terms: "1.0" }), row("b", { terms: null }), row("c", { terms: "1.10" }), row("d", { terms: "2.0" })];
    expect(kpisOf(rows, new Map()).rows.map((r) => r.id)).toEqual(["c", "d"]);
    expect(kpisOf(rows, new Map([["d", "yes"]]), new Set(["d"]))).toMatchObject({ rows: [{ id: "c" }] });
  });
  it("one trap let through is never rounded away, and a cost a cent over the goal is over it", () => {
    expect(of([row("a", { traps: 1000, let_through: 1 })]).traps).toMatchObject({ value: 99, met: false });
    expect(of([row("a", { traps: 9 })]).traps).toMatchObject({ value: 100, met: true });
    expect(of([row("a", { claude_micros: 1_000_001 })]).cost).toMatchObject({ value: 101, goal: KPI_GOALS.cost.goal, met: false });
  });
});

describe("in Purser Cloud", () => {
  let c: TestCloud, A: TestTenant, B: TestTenant;
  const kpis = async () => (await c.req("GET", "/v1/admin/progress", { key: ADMIN_TOKEN })).json.kpis as { kpis: { k: string; value: number | null; n: number; of: number }[]; rows: { id: string; traps: number; let_through: number; answer: string | null; days: number }[] };
  beforeAll(async () => { c = testCloud({ engine: true }); A = await c.tenant("kpi-a", { sandbox: true }); B = await c.tenant("kpi-b"); }, 60_000);
  afterAll(() => c.close());
  const accept = (id: string, version: string) => c.env.sql.run("INSERT INTO security_events (tenant_id, id, at, kind, actor, detail_json) VALUES (?, ?, ?, 'terms.accepted', 'x', ?)", [id, `se_${version}`, c.clock.now.toISOString(), JSON.stringify({ version })]);

  it("follows a sandbox company, by counts alone, and never one that works with its own bank", async () => {
    expect((await c.req("POST", "/v1/sandbox/generate", { key: A.key, body: { pack: "fraud_week", n: 1, trap: "changed_iban", seed: "k" } })).status).toBe(201);
    await accept(A.id, "1.0"); expect((await kpis()).rows.some((r) => r.id === A.id), "earlier terms").toBe(false);
    c.clock.now = new Date(c.clock.now.getTime() + 1000); await accept(A.id, "1.1");
    const k = await kpis(), a = k.rows.find((r) => r.id === A.id)!;
    expect(a).toMatchObject({ traps: 1, let_through: 0, answer: null }); expect(a.days).toBeGreaterThan(0);
    expect(k.rows.some((r) => r.id === B.id)).toBe(false);
    expect(JSON.stringify(k)).not.toMatch(/IBAN|iban|supplier|@|EUR/);
  });
  it("takes one of three answers, the last one counts, and anything else is refused", async () => {
    const say = (text: string) => c.req("POST", "/v1/feedback", { key: A.key, body: { kind: "answer", text } });
    for (const bad of ["YES", "perhaps", "yes please", "=cmd()"]) expect((await say(bad)).status, bad).toBe(400);
    expect((await say("no")).status).toBe(201); c.clock.now = new Date(c.clock.now.getTime() + 60_000); expect((await say("yes")).status).toBe(201);
    expect((await kpis()).rows.find((r) => r.id === A.id)!.answer).toBe("yes");
    // A note that only looks like an answer is a note.
    await c.req("POST", "/v1/feedback", { key: A.key, body: { kind: "idea", text: "[answer] no" } });
    expect((await kpis()).rows.find((r) => r.id === A.id)!.answer).toBe("yes");
  });
  it("stops counting a company at its own word, and starts again at its word", async () => {
    const say = async (text: string) => { c.clock.now = new Date(c.clock.now.getTime() + 60_000); return (await c.req("POST", "/v1/feedback", { key: A.key, body: { kind: "count", text } })).status; };
    expect(await say("never")).toBe(400); expect(await say("off")).toBe(201); expect((await kpis()).rows.some((r) => r.id === A.id)).toBe(false);
    expect(await say("on")).toBe(201); expect((await kpis()).rows.some((r) => r.id === A.id)).toBe(true);
  });
  it("is for the platform's owner only", async () => { for (const key of [A.key, A.session, B.key]) expect((await c.req("GET", "/v1/admin/progress", { key })).status).toBe(401); });
});
