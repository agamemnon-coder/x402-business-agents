// The company's own say over Claude (17 Dec 2026; cloud/src/pilotReads.ts companyClaudeOff, cloud/src/pilotProgram.ts
// setClaude). Off: no reservation is granted for that company (company_off), Claude is never asked, each new invoice is
// marked as read by the parser with the reason, and another company is untouched. Only a signed-in owner or CFO of a
// pilot company sets it; a key, another role, a company that is not a pilot or a word other than on/off is refused.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ensureSchema } from "../cloud/src/app.js";
import { sqliteSql } from "../cloud/src/node.js";
import { d1Sql, type Sql } from "../cloud/src/store.js";
import { COMPANY_OFF, companyClaudeOff, withPilotAllowance } from "../cloud/src/pilotReads.js";
import type { ClaudeAccess, Reservation } from "../src/engine/budget.js";
import { parserOnly } from "../src/engine/host.js";
import { addPerson, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const NOW = new Date("2026-12-17T10:00:00Z");

async function fresh(): Promise<Sql> {
  const sql = process.env.CLOUD_DB === "d1" && globalThis.__cloudD1 ? d1Sql(globalThis.__cloudD1.next()) : sqliteSql();
  await ensureSchema(sql);
  for (const t of ["t_a", "t_b"]) await sql.run("INSERT INTO company_modes (tenant_id, id, sandbox, pilot, invoice_quota, set_at, set_by) VALUES (?, 'main', 1, 1, 100, ?, 'test')", [t, NOW.toISOString()]);
  return sql;
}

function stand() {
  const calls = { reserve: 0 };
  const access: ClaudeAccess = {
    reserve: async () => { calls.reserve++; const reservation: Reservation = { micros: 1, settle: async () => {} }; return { ok: true, reservation }; },
    reader: () => parserOnly,
    status: async () => ({ on: true, cap_micros: null, spent_micros: null }),
  };
  return { access, calls };
}

describe("a company that turned Claude off", () => {
  it("is never asked: every reservation is refused (company_off) and the invoice is marked as the parser's", async () => {
    const sql = await fresh();
    await sql.run("INSERT INTO company_claude (tenant_id, claude, set_by, set_at) VALUES ('t_a', 'off', 'u_1', ?)", [NOW.toISOString()]);
    const s = stand();
    const a = withPilotAllowance(s.access, sql, "t_a", () => NOW);
    expect(await a.reserve({ task: "engine.upload:00000000000000aa" })).toEqual({ ok: false, reason: "company_off" });
    expect(await a.reserve({ task: "engine.propose:AP-0001" })).toEqual({ ok: false, reason: "company_off" });
    expect(await a.reserve({ spare: true })).toEqual({ ok: false, reason: "company_off" });
    // Nor for an invoice Purser wrote itself: "off" is off for everything.
    expect(await a.reserve({ task: "engine.compose:00000000000000cc" })).toEqual({ ok: false, reason: "company_off" });
    expect(s.calls.reserve).toBe(0);
    expect(await sql.first("SELECT reader, reason FROM claude_reads WHERE tenant_id = 't_a' AND doc = '00000000000000aa'")).toEqual({ reader: "parser", reason: COMPANY_OFF });
    // Another company's choice is its own.
    const b = withPilotAllowance(s.access, sql, "t_b", () => NOW);
    expect((await b.reserve({ task: "engine.upload:00000000000000bb" })).ok).toBe(true);
    expect(s.calls.reserve).toBe(1);
  });

  it("on again (or never set) reads with Claude; a choice that cannot be read counts as off", async () => {
    const sql = await fresh();
    expect(await companyClaudeOff(sql, "t_a")).toBe(false);
    await sql.run("INSERT INTO company_claude (tenant_id, claude, set_by, set_at) VALUES ('t_a', 'on', 'u_1', ?)", [NOW.toISOString()]);
    expect(await companyClaudeOff(sql, "t_a")).toBe(false);
    const broken = { ...sql, first: async () => { throw new Error("no such table"); } } as unknown as Sql;
    expect(await companyClaudeOff(broken, "t_a")).toBe(true);
  });
});

describe("POST /v1/pilot/program/claude", () => {
  let c: TestCloud;
  let P: TestTenant;
  let O: TestTenant;
  beforeAll(async () => {
    c = testCloud({ engine: true });
    P = await c.tenant("choice-co", { pilot: true });
    O = await c.tenant("plain-co");
  }, 120_000);
  afterAll(() => c.close());

  it("refuses a key, another role, a company that is not a pilot and a word other than on or off; nothing is set", async () => {
    const key = await c.req("POST", "/v1/pilot/program/claude", { key: P.key, body: { claude: "off" } });
    expect([key.status, key.json.code]).toEqual([403, "pilot_role"]);
    for (const role of ["accountant", "clerk", "viewer"] as const) {
      const who = await addPerson(c, "choice-co", P.session, role);
      const r = await c.req("POST", "/v1/pilot/program/claude", { key: who.session, body: { claude: "off" } });
      expect([r.status, r.json.code], role).toEqual([403, "pilot_role"]);
    }
    const other = await c.req("POST", "/v1/pilot/program/claude", { key: O.session, body: { claude: "off" } });
    expect([other.status, other.json.code]).toEqual([403, "not_pilot"]);
    for (const body of [{ claude: "maybe" }, {}, { claude: "off", extra: 1 }, { claude: true }]) {
      expect((await c.req("POST", "/v1/pilot/program/claude", { key: P.session, body })).status, JSON.stringify(body)).toBe(400);
    }
    expect(await c.env.sql.first("SELECT claude FROM company_claude")).toBeNull();
  });

  it("lets the owner turn it off and the CFO on again, for this company only", async () => {
    const off = await c.req("POST", "/v1/pilot/program/claude", { key: P.session, body: { claude: "off" } });
    expect(off.status).toBe(200);
    expect((off.json.claude as { company: string }).company).toBe("off");
    expect(await companyClaudeOff(c.env.sql, P.id)).toBe(true);
    expect(await companyClaudeOff(c.env.sql, O.id)).toBe(false);
    const cfo = await addPerson(c, "choice-co", P.session, "cfo");
    const on = await c.req("POST", "/v1/pilot/program/claude", { key: cfo.session, body: { claude: "on" } });
    expect((on.json.claude as { company: string }).company).toBe("on");
    expect(await c.env.sql.first("SELECT claude, set_by FROM company_claude WHERE tenant_id = ?", [P.id])).toMatchObject({ claude: "on" });
  });
});
