// Claude reads for the pilots on the product's own cloud (16 Dec 2026, the owner: "yes"): cloud/wrangler.jsonc sets
// ENGINE_CLAUDE "on". The switch is a capability only. The key is a Worker secret the owner sets, never in the config
// or the code; without it Claude is never asked (no_key) and the parser reads. Only a pilot company reads with Claude,
// under its own caps and its 100 reads (cloud/src/pilotReads.ts); a company that is not a pilot stays off (the demo's
// switches, off until the platform sets them: fail closed).
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { ensureSchema } from "../cloud/src/app.js";
import { tryClaudeAccess } from "../cloud/src/engine/tryClaude.js";
import { claudeAccess } from "../cloud/src/engine/claudeAccess.js";
import { sqliteSql } from "../cloud/src/node.js";
import { PILOT_CLAUDE_CAPS } from "../cloud/src/pilotReads.js";

import { readerModels } from "../cloud/src/engine/claudeAccess.js";
import { actionBudget } from "../src/engine/budget.js";
import { openDb } from "../src/db/open.js";

const config = readFileSync("cloud/wrangler.jsonc", "utf8");
const settings = config.split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");

describe("Claude on the pilot cloud", () => {
  it("the product's cloud has the capability on, and holds no key: the key is a secret the owner sets", () => {
    expect(settings).toMatch(/"ENGINE_CLAUDE":\s*"on"/);
    expect(settings).not.toMatch(/KIT11_ANTHROPIC_API_KEY/);
    expect(settings).not.toMatch(/sk-ant-/);
    // The hands-on demo's companies stay off here: no HANDS_ON on the product's cloud.
    expect(settings).not.toMatch(/"HANDS_ON"/);
  });

  it("without the key Claude is never asked: every reservation is refused with no_key", async () => {
    const sql = sqliteSql();
    await ensureSchema(sql);
    const access = claudeAccess({ engineClaude: "on", key: undefined, sql, tenantId: "t_any" });
    expect(await access!.reserve()).toEqual({ ok: false, reason: "no_key" });
    expect((await access!.status()).on).toBe(false);
    // And with the capability off there is no Claude at all, key or not.
    expect(claudeAccess({ engineClaude: undefined, key: "k", sql, tenantId: "t_any" })).toBeUndefined();
  });

  // 23 Dec 2026: a company opened with a pilot key (sandbox, no pilot yet) reads too: 40 reads, USD 5 at most.
  it("with the key, an ordinary company is still refused: only a pilot, or one opened with a pilot key, reads, under its caps", async () => {
    const sql = sqliteSql();
    await ensureSchema(sql);
    const mode = (t: string, pilot: number) => sql.run("INSERT INTO company_modes (tenant_id, id, sandbox, pilot, invoice_quota, set_at, set_by) VALUES (?, 'main', 1, ?, 100, ?, 'test')", [t, pilot, "2026-12-16T10:00:00.000Z"]);
    await mode("t_pilot", 1);
    await mode("t_keyed", 0);
    await mode("t_visitor", 0);
    await sql.run("INSERT INTO try_companies (tenant_id, pool, visitor_sha256, created_at, expires_at) VALUES ('t_visitor', 'public', 'aa', ?, ?)", ["2026-12-16T10:00:00.000Z", "2026-12-17T10:00:00.000Z"]);
    const env = { ENGINE_CLAUDE: "on", KIT11_ANTHROPIC_API_KEY: "test-key-not-a-secret" };
    const other = await tryClaudeAccess(env, sql, "t_not_pilot")!.reserve({ task: "engine.upload:00000000000000aa" });
    expect(other.ok).toBe(false);
    expect((await tryClaudeAccess(env, sql, "t_visitor")!.reserve({ task: "engine.practice:00000000000000aa" })).ok, "a visitor's demo company keeps the demo's switches").toBe(false);
    const keyed = await tryClaudeAccess(env, sql, "t_keyed")!.reserve({ task: "engine.practice:00000000000000ac" });
    expect(keyed.ok, JSON.stringify(keyed)).toBe(true);
    // It spends in the pilots' pool, so under their caps for the day and for all time as well.
    expect((await sql.all<{ scope: string }>("SELECT scope FROM try_spend WHERE scope LIKE '%pilot%'", [])).length).toBeGreaterThan(0);
    await sql.run("INSERT INTO try_switches (key, value, updated_at) VALUES ('claude', 'off', ?) ON CONFLICT (key) DO UPDATE SET value = 'off'", ["2026-12-16T10:00:00.000Z"]);
    expect((await tryClaudeAccess(env, sql, "t_keyed")!.reserve({ task: "engine.practice:00000000000000ad" })).ok, "the platform's off switch stops it").toBe(false);
    await sql.run("DELETE FROM try_switches WHERE key = 'claude'", []);
    const pilot = await tryClaudeAccess(env, sql, "t_pilot")!.reserve({ task: "engine.upload:00000000000000ab" });
    expect(pilot.ok, JSON.stringify(pilot)).toBe(true);
    expect(PILOT_CLAUDE_CAPS).toEqual({ action_micros: 500_000, company_micros: 25_000_000, day_micros: 50_000_000, all_micros: 250_000_000, max_inflight: 12 });
  });

  // 16 Dec 2026, set by that day's live runs (docs/model-benchmark.md; cloud/src/engine/claudeAccess.ts): a pilot
  // company's invoices are read by Haiku (the same fields right as Sonnet at an eighteenth of the cost), and a reading
  // that does not match the document, a scan's second reading and a payment's review note by Opus. The hands-on demo
  // keeps Haiku, then Sonnet: a visitor waits on every read.
  it("a pilot company reads with the cheap model and steps up to the strongest; the demo steps up to Sonnet; the second model is always another", async () => {
    // 17 Dec 2026 (the owner: "we dont need opus all the time"): the stronger role is Sonnet, as in the demo. On that
    // day's live runs Sonnet read 34 of 34 practice invoices right and the Checker eval 49 of 49, at half Opus's price.
    expect(readerModels(true)).toEqual({ act: "claude-haiku-5-5", review: "claude-sonnet-5-5" });
    expect(readerModels(false)).toEqual({ act: "claude-haiku-5-5", review: "claude-sonnet-5-5" });
    for (const p of [true, false]) expect(readerModels(p).act).not.toBe(readerModels(p).review);
    const sql = sqliteSql();
    await ensureSchema(sql);
    const mode = (t: string, pilot: number) => sql.run("INSERT INTO company_modes (tenant_id, id, sandbox, pilot, invoice_quota, set_at, set_by) VALUES (?, 'main', 1, ?, 100, ?, 'test')", [t, pilot, "2026-12-16T10:00:00.000Z"]);
    await mode("t_pilot", 1);
    const env = { ENGINE_CLAUDE: "on", KIT11_ANTHROPIC_API_KEY: "test-key-not-a-secret" };
    const access = tryClaudeAccess(env, sql, "t_pilot")!;
    expect((await access.reserve({ task: "engine.upload:00000000000000ac" })).ok).toBe(true);
    const models = (r: unknown) => (r as { models: Record<string, string> }).models;
    expect(models(access.reader(openDb(":memory:"), actionBudget(500_000)))).toEqual(readerModels(true));
    // A company that is not a pilot (were its switches on) would read with the fast pair.
    const other = tryClaudeAccess(env, sql, "t_not_pilot")!;
    await other.reserve({ task: "engine.upload:00000000000000ad" });
    expect(models(other.reader(openDb(":memory:"), actionBudget(500_000)))).toEqual(readerModels(false));
  });
});
