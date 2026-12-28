// Claude's pilot allowance (12 Dec 2026; cloud/src/pilotReads.ts): every invoice Claude reads for a pilot company counts,
// generated ones and its own alike, and after 100 Claude is not asked again for that company: the invoice is still
// filed, read by the parser and the checks only, and marked. Another company's count is its own (tenant isolation), and
// a company that is not a pilot is never counted. The 101st, at the engine itself: filed, not read by Claude.
import { describe, expect, it } from "vitest";
import { ensureSchema } from "../cloud/src/app.js";
import { sqliteSql } from "../cloud/src/node.js";
import { d1Sql, type Sql } from "../cloud/src/store.js";
import { ALLOWANCE_USED, claimRead, claudeReadsUsed, claudeReadsView, OWN_RESERVED, PILOT_CLAUDE_CAPS, PILOT_CLAUDE_READS, pilotSwitches, PRACTICE_USED, withPilotAllowance } from "../cloud/src/pilotReads.js";
import { allowanceFor, isKeyCompany, KEY_ALLOWANCE, KEY_CLAUDE_READS, KEY_COMPANY_MICROS, keySwitches, PILOT_ALLOWANCE } from "../cloud/src/pilotReads.js";
import type { ClaudeAccess, Reservation } from "../src/engine/budget.js";
import { useDocStore, type DocStore } from "../src/ap/docStore.js";
import { FakePayeeNames } from "../src/airwallex/payeeName.js";
import { RoutedRail, type ActGuard, type Rails3 } from "../src/airwallex/routedRail.js";
import { openDb } from "../src/db/open.js";
import { ActVerifier, memoryActStore } from "../src/engine/awxActions.js";
import { EngineHost, parserOnly } from "../src/engine/host.js";
import { FakeAirwallex } from "../src/redteam/airwallex.js";
import { SAMPLES } from "../cloud/src/engine/samples.gen.js";
import { isTestIban } from "../src/config/testIbans.js";
import { sha256 } from "../src/vault/sink.js";
import { generateBatch } from "../src/sandbox/generator.js";

const NOW = new Date("2026-12-12T10:00:00Z");
const doc = (i: number) => i.toString(16).padStart(16, "0");
const task = (i: number) => `engine.upload:${doc(i)}`;

async function fresh(): Promise<Sql> {
  const sql = process.env.CLOUD_DB === "d1" && globalThis.__cloudD1 ? d1Sql(globalThis.__cloudD1.next()) : sqliteSql();
  await ensureSchema(sql);
  const mode = (t: string, pilot: number) => sql.run("INSERT INTO company_modes (tenant_id, id, sandbox, pilot, invoice_quota, set_at, set_by) VALUES (?, 'main', 1, ?, 100, ?, 'test')", [t, pilot, NOW.toISOString()]);
  await mode("t_pilot_a", 1);
  await mode("t_pilot_b", 1);
  await mode("t_sandbox_only", 0);
  return sql;
}

/** A stand-in for the cloud's Claude: every reservation granted (or refused), each one and each settle recorded. */
function stand(refuse?: "switch_off" | "company_cap") {
  const calls = { reserve: 0, settled: [] as number[] };
  const access: ClaudeAccess = {
    reserve: async () => {
      calls.reserve++;
      if (refuse) return { ok: false, reason: refuse };
      const reservation: Reservation = { micros: 100_000, settle: async (m) => { calls.settled.push(m); } };
      return { ok: true, reservation };
    },
    reader: () => parserOnly,
    status: async () => ({ on: true, cap_micros: null, spent_micros: null }),
  };
  return { access, calls };
}

/** One read of document i: reserved and settled at a cost (Claude was asked). */
async function read(a: ClaudeAccess, i: number, cost = 1_000) {
  const got = await a.reserve({ task: task(i) });
  if (got.ok) await got.reservation.settle(cost);
  return got;
}

describe("Claude's pilot allowance of 100 reads", () => {
  it("counts every invoice Claude reads, refuses the 101st (pilot_allowance, Claude not asked) and marks it for the parser", async () => {
    const sql = await fresh();
    const s = stand();
    const a = withPilotAllowance(s.access, sql, "t_pilot_a", () => NOW);
    for (let i = 0; i < PILOT_CLAUDE_READS; i++) expect((await read(a, i)).ok, `read ${i + 1}`).toBe(true);
    expect(await claudeReadsUsed(sql, "t_pilot_a")).toBe(100);
    expect(s.calls.reserve).toBe(100);

    // The 101st: refused before Claude is asked; filed by the engine with its parser and checks (src/engine/host.ts).
    expect(await a.reserve({ task: task(100) })).toEqual({ ok: false, reason: "pilot_allowance" });
    expect(s.calls.reserve).toBe(100);
    expect(await claudeReadsUsed(sql, "t_pilot_a")).toBe(100);
    const row = await sql.first<{ reader: string; reason: string }>("SELECT reader, reason FROM claude_reads WHERE tenant_id = ? AND doc = ?", ["t_pilot_a", doc(100)]);
    expect(row).toEqual({ reader: "parser", reason: ALLOWANCE_USED });
    expect(ALLOWANCE_USED).toMatch(/^Claude's pilot allowance of 100 reads is used/);
    // Anything else Claude would do for the company (a payment's review note, the Payer early) is refused too, uncounted.
    expect(await a.reserve({ task: "engine.propose:AP-0001" })).toEqual({ ok: false, reason: "pilot_allowance" });
    expect(await a.reserve({ spare: true })).toEqual({ ok: false, reason: "pilot_allowance" });
    expect(s.calls.reserve).toBe(100);

    const v = await claudeReadsView(sql, "t_pilot_a");
    expect(v).toMatchObject({ used: 100, allowance: 100, remaining: 0, percent: 100, parser_only: 1 });
    expect(v.after_allowance[0]).toMatchObject({ doc: doc(100), reason: ALLOWANCE_USED });
  });

  it("a company opened with a pilot key: 40 reads, practice ones may use them all, then the parser; USD 5 at most, and nothing when its rows cannot be read", async () => {
    const sql = await fresh(), s = stand(), a = withPilotAllowance(s.access, sql, "t_sandbox_only", () => NOW, () => allowanceFor(sql, "t_sandbox_only"));
    expect([await isKeyCompany(sql, "t_sandbox_only"), await isKeyCompany(sql, "t_pilot_a"), await isKeyCompany(sql, "t_ordinary")]).toEqual([true, false, false]);
    expect([await allowanceFor(sql, "t_pilot_a"), await allowanceFor(sql, "t_ordinary")]).toEqual([PILOT_ALLOWANCE, null]);
    const practice = async (i: number) => { const r = await a.reserve({ task: `engine.practice:${doc(i)}` }); if (r.ok) await r.reservation.settle(1000); return r; };
    for (let i = 0; i < KEY_CLAUDE_READS; i++) expect((await practice(i)).ok, `read ${i + 1}`).toBe(true);
    expect(await practice(40)).toEqual({ ok: false, reason: "pilot_allowance" }); expect(s.calls.reserve).toBe(40);
    expect(await sql.first("SELECT reader, reason FROM claude_reads WHERE tenant_id = 't_sandbox_only' AND doc = ?", [doc(40)])).toEqual({ reader: "parser", reason: KEY_ALLOWANCE.usedWords });
    expect(keySwitches({}).cap_company_micros).toBe(KEY_COMPANY_MICROS); expect(KEY_COMPANY_MICROS).toBe(5_000_000);
    expect(keySwitches({ cap_company_micros_pilot: 90_000_000 }).cap_company_micros, "the platform cannot raise it").toBe(5_000_000);
    expect(keySwitches({ cap_company_micros_pilot: 1_000_000, claude: "off" })).toMatchObject({ cap_company_micros: 1_000_000, claude: "off" });
    const broken = { ...sql, first: async () => { throw new Error("D1 down"); } } as unknown as Sql, b = stand();
    expect(await withPilotAllowance(b.access, broken, "t_sandbox_only", () => NOW, () => allowanceFor(broken, "t_sandbox_only")).reserve({ task: task(1) })).toEqual({ ok: false, reason: "switch_off" });
    expect(b.calls.reserve).toBe(0);
  });

  it("is per company: another pilot's count is untouched and it still reads; a company that is not a pilot is never counted", async () => {
    const sql = await fresh();
    const a = withPilotAllowance(stand().access, sql, "t_pilot_a", () => NOW);
    for (let i = 0; i < PILOT_CLAUDE_READS; i++) await read(a, i);
    expect(await a.reserve({ task: task(500) })).toEqual({ ok: false, reason: "pilot_allowance" });

    // The same document hash at another company is that company's own read.
    const sb = stand();
    const b = withPilotAllowance(sb.access, sql, "t_pilot_b", () => NOW);
    expect(await claudeReadsUsed(sql, "t_pilot_b")).toBe(0);
    expect((await read(b, 0)).ok).toBe(true);
    expect((await read(b, 500)).ok).toBe(true);
    expect(await claudeReadsUsed(sql, "t_pilot_b")).toBe(2);
    expect(await claudeReadsUsed(sql, "t_pilot_a")).toBe(100);
    expect(sb.calls.reserve).toBe(2);

    // A sandbox company that is not a pilot, and an ordinary one: no allowance, nothing counted.
    for (const t of ["t_sandbox_only", "t_ordinary"]) {
      const so = stand();
      const x = withPilotAllowance(so.access, sql, t, () => NOW);
      for (let i = 0; i < 3; i++) expect((await read(x, i)).ok).toBe(true);
      expect(await claudeReadsUsed(sql, t)).toBe(0);
      expect(so.calls.reserve).toBe(3);
    }
  });

  it("counts a read only when Claude was asked: a refused reservation, a call never made or the same document again are not counted", async () => {
    const sql = await fresh();
    // The caps refuse: given back.
    const off = withPilotAllowance(stand("switch_off").access, sql, "t_pilot_a", () => NOW);
    expect(await off.reserve({ task: task(1) })).toEqual({ ok: false, reason: "switch_off" });
    expect(await claudeReadsUsed(sql, "t_pilot_a")).toBe(0);
    const s = stand();
    const a = withPilotAllowance(s.access, sql, "t_pilot_a", () => NOW);
    // Reserved, but no call was made (the same file again): settled at 0 and given back.
    expect((await read(a, 2, 0)).ok).toBe(true);
    expect(await claudeReadsUsed(sql, "t_pilot_a")).toBe(0);
    // Read once, then the same document again: one read, with how long it took.
    await read(a, 3);
    await read(a, 3);
    expect(await claudeReadsUsed(sql, "t_pilot_a")).toBe(1);
    expect((await sql.first<{ ms: number | null }>("SELECT ms FROM claude_reads WHERE tenant_id = ? AND doc = ?", ["t_pilot_a", doc(3)]))?.ms).toBe(0);
    expect(s.calls.settled).toEqual([0, 1_000, 1_000]);
  });

  it("practice reads its share and no more, an invoice Purser wrote itself is read by Claude and uses none, and the company's own go on", async () => {
    const sql = await fresh(), s = stand(), a = withPilotAllowance(s.access, sql, "t_pilot_a", () => NOW), share = PILOT_CLAUDE_READS - OWN_RESERVED;
    const as = async (kind: string, i: number) => { const got = await a.reserve({ task: `engine.${kind}:${doc(i)}` }); if (got.ok) await got.reservation.settle(1_000); return got; };
    for (let i = 0; i < share; i++) expect((await as("practice", i)).ok, `practice ${i + 1}`).toBe(true);
    expect(await as("practice", 500)).toEqual({ ok: false, reason: "pilot_allowance" });
    // 22 Dec 2026 (AI first): Claude reads what Purser wrote too, under the money caps; it is no read of the allowance.
    expect((await as("compose", 501)).ok).toBe(true);
    expect(s.calls.reserve).toBe(share + 1);
    expect(await sql.first("SELECT 1 AS n FROM claude_reads WHERE tenant_id = 't_pilot_a' AND doc = ?", [doc(501)])).toBeFalsy();
    // Marked as practice, with practice's own words: the company's own reads are not used up.
    expect(await sql.first("SELECT reader, reason, practice FROM claude_reads WHERE tenant_id = 't_pilot_a' AND doc = ?", [doc(500)])).toEqual({ reader: "parser", reason: PRACTICE_USED, practice: 1 });
    expect((await as("upload", 600)).ok).toBe(true);
    expect((await claudeReadsView(sql, "t_pilot_a"))).toMatchObject({ used: share + 1, practice: { used: share, at_most: share } });
  });

  it("the last allowed invoice keeps the Payer: only a document refused for the allowance stops the agents", async () => {
    const sql = await fresh(), s = stand(), a = withPilotAllowance(s.access, sql, "t_pilot_a", () => NOW);
    for (let i = 0; i < PILOT_CLAUDE_READS; i++) await read(a, i);
    // The 100th was read; no 101st came: its payment is still the Payer's to propose, on Pay and early.
    expect((await a.reserve({ task: "engine.propose:AP-0100" })).ok).toBe(true);
    expect((await a.reserve({ spare: true })).ok).toBe(true);
    // The caps still refuse it, whatever the allowance says.
    const capped = withPilotAllowance(stand("company_cap").access, sql, "t_pilot_a", () => NOW);
    expect(await capped.reserve({ task: "engine.propose:AP-0100" })).toEqual({ ok: false, reason: "company_cap" });
    expect(await a.reserve({ task: task(100) })).toEqual({ ok: false, reason: "pilot_allowance" });
    expect(await a.reserve({ task: "engine.propose:AP-0101" })).toEqual({ ok: false, reason: "pilot_allowance" });
    // Another company's refused document stops only that company.
    expect((await withPilotAllowance(stand().access, sql, "t_pilot_b", () => NOW).reserve({ task: "engine.propose:AP-0001" })).ok).toBe(true);
  });

  it("takes the 100th once when two reads race for it", async () => {
    const sql = await fresh();
    for (let i = 0; i < 99; i++) expect(await claimRead(sql, "t_pilot_a", doc(i), NOW)).toBe("claimed");
    const both = await Promise.all([claimRead(sql, "t_pilot_a", doc(200), NOW), claimRead(sql, "t_pilot_a", doc(201), NOW)]);
    expect(both.filter((x) => x === "claimed")).toHaveLength(1);
    expect(both.filter((x) => x === "used")).toHaveLength(1);
    expect(await claudeReadsUsed(sql, "t_pilot_a")).toBe(100);
  });

  it("an unreadable company mode keeps Claude off (fail closed), never uncounted", async () => {
    const sql = await fresh();
    const broken: Sql = { ...sql, first: async () => { throw new Error("D1 is down"); } };
    const s = stand();
    expect(await withPilotAllowance(s.access, broken, "t_pilot_a", () => NOW).reserve({ task: task(1) })).toEqual({ ok: false, reason: "switch_off" });
    expect(s.calls.reserve).toBe(0);
  });

  it("puts a pilot's Claude on under its own caps where the deployment has the key; the platform's claude switch off still stops it", () => {
    expect(pilotSwitches({})).toMatchObject({ claude: "on", cap_action_micros: PILOT_CLAUDE_CAPS.action_micros, cap_company_micros: PILOT_CLAUDE_CAPS.company_micros, cap_day_micros_pilot: PILOT_CLAUDE_CAPS.day_micros, cap_all_micros: PILOT_CLAUDE_CAPS.all_micros, max_inflight: 12, max_inflight_each: 4 });
    expect(pilotSwitches({ claude: "off" }).claude).toBe("off");
    // The platform's own values win; the demo's per-company cap (USD 1) is not a pilot's.
    expect(pilotSwitches({ cap_all_micros: "75000000", cap_company_micros: "400000", cap_company_micros_pilot: "30000000" })).toMatchObject({ cap_all_micros: 75_000_000, cap_company_micros: 30_000_000 });
  });
});

describe("the 101st invoice at the engine", () => {
  function memoryDocs(): DocStore {
    const kept = new Map<string, Buffer>();
    return { put: (sha, bytes) => { kept.set(`mem:${sha}`, Buffer.from(bytes)); return `mem:${sha}`; }, get: (p) => kept.get(p)! };
  }
  const openGuard: ActGuard = { blocked: async () => "Airwallex is off in this test: the simulated bank pays", sendable: async () => undefined, spend: async () => {}, release: async () => {} };

  it("names a practice invoice's reads as practice and any other's as the company's own; a document that is not the one written down is not filed", async () => {
    const db = openDb(":memory:"), tasks: string[] = [];
    useDocStore(db, memoryDocs());
    const rail = new RoutedRail(new FakeAirwallex() as unknown as Rails3, new FakeAirwallex() as unknown as Rails3, memoryActStore(), openGuard);
    const host = new EngineHost({
      db, reader: parserOnly, rails: { rail, sim: rail, get batches() { return rail.batches; } } as never,
      payeeVerifier: () => new ActVerifier(Object.assign(new FakePayeeNames(), { confirmAll: true }), openGuard, () => undefined), sandbox: { ibanAllowed: isTestIban },
      rp: { rpId: "engine.example.invalid", origin: "https://engine.example.invalid" }, company: { name: "Pilot Co", lang: "en" }, vault: null, feed: null, samples: SAMPLES,
      claude: { ...stand().access, reserve: async (o) => { tasks.push((o?.task ?? "").split(":")[0]!); return { ok: false, reason: "switch_off" }; } },
    });
    await host.seed();
    const [practice, own] = generateBatch({ seed: "reads", pack: "month_end", n: 2, today: "2026-12-12" }).map((i) => ({ ...i, email: null }));
    expect((await host.fileSandbox(practice!, undefined, undefined, true)).invoice).toBeTruthy();
    expect(tasks).toEqual(["engine.practice"]);
    const { sha256: sha } = await host.sandboxDocument(own!);
    await expect(host.fileSandbox(own!, undefined, sha256("another document"))).rejects.toThrow(/nothing was filed/);
    expect(await host.sandboxDocument(own!)).toMatchObject({ filed: false, invoice: null });
    expect((await host.fileSandbox(own!, undefined, sha)).invoice).toBeTruthy();
    expect(tasks).toEqual(["engine.practice", "engine.upload"]);
  });

  it("is filed and checked by the parser, with claude.capped pilot_allowance; Claude is not asked and nothing is paid", async () => {
    const sql = await fresh();
    // The company's 100 reads are used.
    for (let i = 0; i < PILOT_CLAUDE_READS; i++) await claimRead(sql, "t_pilot_a", doc(i), NOW);
    const s = stand();
    const db = openDb(":memory:");
    useDocStore(db, memoryDocs());
    const rail = new RoutedRail(new FakeAirwallex() as unknown as Rails3, new FakeAirwallex() as unknown as Rails3, memoryActStore(), openGuard);
    const host = new EngineHost({
      db, reader: parserOnly, rails: { rail, sim: rail, get batches() { return rail.batches; } } as never,
      payeeVerifier: () => new ActVerifier(Object.assign(new FakePayeeNames(), { confirmAll: true }), openGuard, () => undefined), sandbox: { ibanAllowed: isTestIban },
      rp: { rpId: "engine.example.invalid", origin: "https://engine.example.invalid" }, company: { name: "Pilot Co", lang: "en" }, vault: null, feed: null, samples: SAMPLES,
      claude: withPilotAllowance(s.access, sql, "t_pilot_a", () => NOW),
    });
    await host.seed();
    const up = await host.uploadSample("clean");
    expect(up?.invoice).toBeTruthy();
    expect(up!.invoice!.status).not.toBe("paid");
    expect(up!.invoice!.read_by).not.toBe("claude");
    expect(s.calls.reserve).toBe(0);
    const capped = db.prepare("SELECT payload_json FROM audit_log WHERE event = 'claude.capped'").all() as { payload_json: string }[];
    expect(capped.map((r) => JSON.parse(r.payload_json).reason)).toContain("pilot_allowance");
    expect(await claudeReadsUsed(sql, "t_pilot_a")).toBe(100);
    expect((await claudeReadsView(sql, "t_pilot_a")).parser_only).toBe(1);
  });
});
