// The trial's money-path review, L3 and L6 (21 Dec 2026; cloud/src/try/pilotFive.ts): its tests of the refusal.
//   L3  a trial reads with Claude in a pool of its own (cloud/src/try/pilotFiveCompany.ts trialSwitches): the reservation
//       over its company's cap, over its address's day or over all trials' day is refused, and so is every reservation
//       when the trial's row or the switches cannot be read (fail closed: the parser reads on).
//   L6  a trial's payments never reach the Airwallex sandbox: paid alone within its limit, paid with the passkey above
//       it, or "moved to PAID", the sandbox's stand-in source records no call (a /try company beside it does).
// Nothing reaches the network: Claude is never called (only reservations are made), the sandbox is a recording fake.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { ensureSchema } from "../cloud/src/app.js";
import type { PayoutAnswerIn, SimulateIn } from "../cloud/src/engine/livePayout.js";
import { nodeEngines } from "../cloud/src/engine/node.js";
import { tryClaudeAccess } from "../cloud/src/engine/tryClaude.js";
import { TRIAL_CLAUDE_CAPS } from "../cloud/src/try/pilotFiveCompany.js";
import { dirBlobs, sqliteSql } from "../cloud/src/node.js";
import { cloudGuard } from "../cloud/src/engine/awxGuard.js";
import { negotiateClaudeOf } from "../cloud/src/try/negotiateRoutes.js";
import type { Sql } from "../cloud/src/store.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { TEST_CLOUD_DEFAULTS } from "./support/cloud.js";
import { onSampleDay } from "./support/sampleDay.js";

onSampleDay(new Date("2026-12-21T10:00:00Z")); // NOW below: the trials end on 28 December, and the engine reads the machine's clock

const RP = "cloud.test", ORIGIN = "https://cloud.test";
const dirs: string[] = [];
afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
const NOW = "2026-12-21T10:00:00.000Z";
const ENV = { ENGINE_CLAUDE: "on", KIT11_ANTHROPIC_API_KEY: "test-key-not-a-secret" };

async function db(): Promise<Sql & { close(): void }> {
  const sql = sqliteSql(":memory:");
  await ensureSchema(sql);
  // The platform's own caps: all time set (USD 100), Claude on; the trial's own defaults apply to the rest.
  for (const [k, v] of [["claude", "on"], ["cap_all_micros", "100000000"]] as const) await sql.run("INSERT INTO try_switches (key, value, updated_at) VALUES (?, ?, ?)", [k, v, NOW]);
  return sql;
}
let n = 0;
/** A trial company on an address key, with its row and its sandbox mode, as the start writes them. */
async function trial(sql: Sql, addr: string): Promise<string> {
  const id = `t_try_${(++n).toString(16).padStart(16, "0")}`;
  await sql.batch([
    { sql: "INSERT INTO tenants (id, slug, name, language, created_at) VALUES (?, ?, 'Trial BV (sandbox)', 'en', ?)", params: [id, id, NOW] },
    { sql: "INSERT INTO try_companies (tenant_id, created_at, expires_at, pool, addr, visitor_sha256) VALUES (?, ?, '2026-12-28T10:00:00.000Z', 'public', ?, ?)", params: [id, NOW, addr, "0".repeat(64)] },
    { sql: "INSERT INTO pilot_five (tenant_id, identity_sha256, company, limit_cents, created_at, expires_at) VALUES (?, ?, 'Trial BV', 50000, ?, '2026-12-28T10:00:00.000Z')", params: [id, id.padEnd(64, "0").slice(0, 64), NOW] },
    { sql: "INSERT INTO company_modes (tenant_id, id, sandbox, pilot, invoice_quota, set_at, set_by) VALUES (?, 'main', 1, 0, 10, ?, 'trial')", params: [id, NOW] },
  ]);
  return id;
}
/** Reservations of one action each (not a read of a new invoice, so the reads' allowance is not what stops them), each settled at its whole ceiling. */
async function spend(sql: Sql, tenant: string, times: number): Promise<{ ok: boolean; reason?: string }[]> {
  const access = tryClaudeAccess(ENV, sql, tenant)!;
  const out: { ok: boolean; reason?: string }[] = [];
  for (let i = 0; i < times; i++) {
    const r = await access.reserve({ task: `engine.pay:${tenant}:${i}` });
    if (r.ok) { await r.reservation.settle(r.reservation.micros); out.push({ ok: true }); } else out.push({ ok: false, reason: r.reason });
  }
  return out;
}
const perAction = TRIAL_CLAUDE_CAPS.action_micros;

describe("L3: a trial's reading caps", () => {
  it("a company's reads stop at its own cap (USD 5)", async () => {
    const sql = await db();
    const a = await trial(sql, "addr-a");
    const fits = TRIAL_CLAUDE_CAPS.company_micros / perAction;
    const out = await spend(sql, a, fits + 1);
    expect(out.slice(0, fits).every((x) => x.ok)).toBe(true);
    expect(out[fits]).toEqual({ ok: false, reason: "company_cap" });
    sql.close();
  });

  it("an address's trials together stop at its day's cap (USD 5), whatever trials it starts", async () => {
    const sql = await db();
    const a = await trial(sql, "addr-shared"), b = await trial(sql, "addr-shared");
    const half = TRIAL_CLAUDE_CAPS.addr_micros / perAction / 2;
    expect((await spend(sql, a, half)).every((x) => x.ok)).toBe(true);
    const out = await spend(sql, b, half + 1);
    expect(out.slice(0, half).every((x) => x.ok)).toBe(true);
    expect(out[half]).toEqual({ ok: false, reason: "address_cap" });
    // Another address is not held by it.
    expect((await spend(sql, await trial(sql, "addr-other"), 1))[0]).toEqual({ ok: true });
    sql.close();
  });

  it("all trials together stop at the trials' day (here set to USD 2 by the platform), and never draw on the pilot programme's day", async () => {
    const sql = await db();
    await sql.run("INSERT INTO try_switches (key, value, updated_at) VALUES ('cap_day_micros_trial', '2000000', ?)", [NOW]);
    const out: { ok: boolean; reason?: string }[] = [];
    for (let i = 0; i < 5; i++) out.push(...(await spend(sql, await trial(sql, `addr-${i}`), 1)));
    expect(out.slice(0, 4).every((x) => x.ok)).toBe(true);
    expect(out[4]).toEqual({ ok: false, reason: "pool_day_cap" });
    const days = await sql.all<{ scope: string }>("SELECT scope FROM try_spend WHERE scope LIKE 'day:%'");
    expect(days.map((d) => d.scope.split(":")[1])).toEqual(["trial"]);
    sql.close();
  });

  it("a cap that cannot be read refuses: the switches, or the trial's own row", async () => {
    const sql = await db();
    const a = await trial(sql, "addr-x");
    const noSwitches = { ...sql, all: async (q: string, p?: unknown[]) => { if (/try_switches/.test(q)) throw new Error("D1_ERROR: no answer"); return sql.all(q, p as never); }, first: async (q: string, p?: unknown[]) => { if (/try_switches/.test(q)) throw new Error("D1_ERROR: no answer"); return sql.first(q, p as never); } } as Sql;
    expect((await tryClaudeAccess(ENV, noSwitches, a)!.reserve({ task: "engine.pay:x" })).ok).toBe(false);
    const noRow = { ...sql, first: async (q: string, p?: unknown[]) => { if (/FROM pilot_five WHERE/.test(q)) throw new Error("D1_ERROR: no answer"); return sql.first(q, p as never); } } as Sql;
    expect((await tryClaudeAccess(ENV, noRow, a)!.reserve({ task: `engine.upload:${"a".repeat(16)}` })).ok).toBe(false);
    sql.close();
  });
});

describe("L6: a trial's payments never reach the Airwallex sandbox", () => {
  function sandbox() {
    const asked: string[] = [];
    return {
      asked,
      livePayout: {
        allowed: async () => true,
        source: {
          payout: async (a: { amount: string; currency: string }): Promise<PayoutAnswerIn> => { asked.push(`payout ${a.amount}`); return { ok: true, transfer_id: "4074d684-4704-406c-a527-2832753baf4f", status: "IN_APPROVAL", amount: a.amount, currency: a.currency, request_id: "r-1" }; },
          payoutSimulate: async (): Promise<SimulateIn> => { asked.push("simulate"); return { ok: true, transfer_id: "4074d684-4704-406c-a527-2832753baf4f", status: "PAID" }; },
        },
      },
    };
  }
  const day = (o: number) => new Date(Date.now() + o * 86_400_000).toISOString().slice(0, 10);

  it("paid alone, paid with the passkey and moved to PAID: no call at the sandbox for a trial; the same for a /try company asks it", { timeout: 30_000 }, async () => {
    const { SEEDED_SUPPLIERS } = await import("../src/engine/tryWorld.js");
    for (const isTrial of [true, false]) {
      const sql = await db();
      const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "trial-rails-"));
      dirs.push(dir);
      const id = isTrial ? await trial(sql, "addr-rail") : "t_try_00000000000000ff";
      if (!isTrial) await sql.run("INSERT INTO tenants (id, slug, name, language, created_at) VALUES (?, ?, 'Demo BV', 'en', ?)", [id, id, NOW]);
      const s = sandbox();
      const api = nodeEngines({ sql, blobs: dirBlobs(join(dir, "blobs")), rpId: RP, origin: ORIGIN, companyDefaults: TEST_CLOUD_DEFAULTS, livePayout: s.livePayout })(id);
      const compose = async (no: string, amount: string) => {
        const up = await api.compose({ supplier_key: "bergtex", invoice_no: no, amount, issue_date: day(0), due_date: day(14), iban: SEEDED_SUPPLIERS[0]!.iban });
        if ("refused" in up) throw new Error(up.refused.message);
        return up.invoice!.id;
      };
      // Within the limit (EUR 500.00 for both): the agent pays alone.
      const alone = await api.propose(await compose("INV-7001", "321.00"));
      if (!alone.ok) throw new Error(alone.reason);
      expect(alone.alone, `trial ${isTrial}`).toBeDefined();
      // Above it: the passkey signs, the exact terms are paid.
      const phone = new FakeAuthenticator();
      const st = await api.passkeyStart();
      await api.passkeyFinish({ code: st.code, credential: phone.register({ challenge: st.challenge, origin: ORIGIN, rpId: RP }), label: "CFO", person: "u_cfo" });
      const p = await api.propose(await compose("INV-7002", "1850.00"));
      if (!p.ok) throw new Error(p.reason);
      const t = (await api.terms(p.proposal.id))!;
      const credential = phone.sign({ challenge: p.proposal.challenge, origin: ORIGIN, rpId: RP, counter: 1 });
      await api.approve({ proposal_id: p.proposal.id, terms_sha256: p.proposal.terms_sha256, credential, person: "u_cfo", hold: true });
      expect(await api.paySigned(p.proposal.id, t.terms as unknown as Record<string, unknown>, credential)).toMatchObject({ outcome: "paid" });
      await api.payoutSimulate(p.proposal.id);
      if (isTrial) expect(s.asked).toEqual([]);
      else expect(s.asked.filter((x) => x.startsWith("payout"))).toEqual(["payout 321.00", "payout 1850.00"]);
      sql.close();
    }
  });
});

describe("the re-review: Airwallex refused by name, the trials' all-time cap, the negotiation's pool and Read without AI", () => {
  async function allOn(sql: Sql) {
    for (const [k, v] of [["awx_act", "on"], ["awx_act_try", "on"], ["awx_act_company_cents_day", "100000"], ["awx_act_global_cents_day", "100000"]] as const) await sql.run("INSERT INTO try_switches (key, value, updated_at) VALUES (?, ?, ?)", [k, v, NOW]);
  }
  it("the Airwallex guard refuses a trial by name with every switch on; a /try company beside it passes; unreadable refuses", async () => {
    const sql = await db();
    await allOn(sql);
    const a = await trial(sql, "addr-g");
    const g = cloudGuard({ sql, tenantId: a, gateway: true, cacheMs: 0 });
    expect(await g.blocked()).toMatch(/trial of the pilot in 5 minutes sends nothing to Airwallex/);
    await expect(g.spend({ key: "x", kind: "transfer", currency: "EUR", cents: 100 })).rejects.toThrow(/sends nothing to Airwallex/);
    const demo = "t_try_00000000000000ee";
    await sql.run("INSERT INTO tenants (id, slug, name, language, created_at) VALUES (?, ?, 'Demo BV', 'en', ?)", [demo, demo, NOW]);
    expect(await cloudGuard({ sql, tenantId: demo, gateway: true, cacheMs: 0 }).blocked()).toBeNull();
    const broken = { ...sql, first: async (q: string, p?: unknown[]) => { if (/FROM pilot_five WHERE/.test(q)) throw new Error("D1_ERROR: no answer"); return sql.first(q, p as never); } } as Sql;
    expect(await cloudGuard({ sql: broken, tenantId: a, gateway: true, cacheMs: 0 }).blocked()).toMatch(/could not be read/);
    sql.close();
  });

  it("trials count all time apart: at their own all-time cap they are refused while the demo's all-time cap is untouched", async () => {
    const sql = await db();
    await sql.run("INSERT INTO try_switches (key, value, updated_at) VALUES ('cap_all_micros_trial', '1000000', ?)", [NOW]);
    const out: { ok: boolean; reason?: string }[] = [];
    for (let i = 0; i < 3; i++) out.push(...(await spend(sql, await trial(sql, `addr-all-${i}`), 1)));
    expect(out).toEqual([{ ok: true }, { ok: true }, { ok: false, reason: "all_time_cap" }]);
    expect(await sql.first("SELECT micros FROM try_spend WHERE scope = 'all:trial'")).toEqual({ micros: 1_000_000 });
    expect(await sql.first("SELECT micros FROM try_spend WHERE scope = 'all'")).toBeNull();
    sql.close();
  });

  it("a trial's negotiation reserves in the trials' pool, and none at all after Read without AI (or an unreadable row)", async () => {
    const sql = await db();
    const a = await trial(sql, "addr-n");
    const neg = negotiateClaudeOf(sql, "on", "test-key-not-a-secret")!;
    const r = await neg(a)!.reserve();
    expect(r.ok).toBe(true);
    if (r.ok) await r.reservation.settle(r.reservation.micros);
    const scopes = (await sql.all<{ scope: string }>("SELECT scope FROM try_spend")).map((x) => x.scope.replace(/\d{4}-\d{2}-\d{2}/, "D")).sort();
    expect(scopes).toEqual(["addr:addr-n:D", "all:trial", `co:${a}`, "day:trial:D"]);
    await sql.run("INSERT INTO company_claude (tenant_id, claude, set_by, set_at) VALUES (?, 'off', 'visitor', ?)", [a, NOW]);
    expect(await neg(a)!.reserve()).toEqual({ ok: false, reason: "company_off" });
    const b = await trial(sql, "addr-n2");
    const broken = { ...sql, first: async (q: string, p?: unknown[]) => { if (/FROM pilot_five WHERE/.test(q)) throw new Error("D1_ERROR: no answer"); return sql.first(q, p as never); } } as Sql;
    expect(await negotiateClaudeOf(broken, "on", "test-key-not-a-secret")!(b)!.reserve()).toEqual({ ok: false, reason: "company_off" });
    sql.close();
  });
});
