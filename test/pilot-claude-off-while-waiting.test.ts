// Money-path review, 22 Dec 2026, must fix 1: a company that chooses "Read without AI" while its action waits for a turn
// (cloud/src/engine/claudeAccess.ts BUSY_WAIT), or in the moment its turn is granted, is not read by Claude. The
// platform's switches alone were read again while waiting; the company's own choice (cloud/src/pilotReads.ts
// companyClaudeOff) was asked once, before. Claude is a stand-in that counts its calls: none leaves the process.
import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";
import { ensureSchema } from "../cloud/src/app.js";
import { BUSY_WAIT, claudeAccess } from "../cloud/src/engine/claudeAccess.js";
import { d1Spend } from "../cloud/src/engine/spend.js";
import { sqliteSql } from "../cloud/src/node.js";
import { claudeReadsUsed, COMPANY_OFF, withPilotAllowance } from "../cloud/src/pilotReads.js";
import { d1Sql, type Sql } from "../cloud/src/store.js";
import { useDocStore } from "../src/ap/docStore.js";
import { openDb } from "../src/db/open.js";
import { EngineHost, parserOnly } from "../src/engine/host.js";
import { bankToText, standInBank } from "../src/engine/standInBank.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { stopState } from "../src/policy/emergencyStop.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";

const T = "t_trial_a", OTHER = "t_other";
const DOC = "00000000000000aa";
/** One action at once, so a second one waits; the caps are far away. */
const ONE = { claude: "on", cap_action_micros: 250_000, cap_company_micros: 50_000_000, cap_day_micros_trial: 50_000_000, cap_all_micros_trial: 50_000_000, max_inflight: 1 };

async function world(o: { switches?: (sql: Sql) => Promise<Record<string, unknown>> } = {}) {
  const sql = process.env.CLOUD_DB === "d1" && globalThis.__cloudD1 ? d1Sql(globalThis.__cloudD1.next()) : sqliteSql();
  await ensureSchema(sql);
  const calls = { model: 0, waits: 0 };
  const hooks: { onSleep: () => Promise<void> } = { onSleep: async () => {} };
  const ask = async () => { calls.model++; throw new Error("the stand-in is never to be asked"); };
  const client = { messages: { create: ask, parse: ask }, beta: { messages: { create: ask, parse: ask } } } as unknown as Anthropic;
  const inner = claudeAccess({
    engineClaude: "on", key: "stand-in-not-a-key", sql, tenantId: T, client: () => client, switches: o.switches ?? (async () => ONE), scopes: async () => ({ pool: "trial", address: null }),
    sleep: async (ms) => { expect(ms).toBe(BUSY_WAIT.ms); calls.waits++; await hooks.onSleep(); },
  })!;
  const access = withPilotAllowance(inner, sql, T, undefined, async () => ({ limit: 10, usedWords: "used" }));
  /** Another company's action holds the one turn; the visitor's own choice is written as POST /v1/pilot/reader writes it. */
  const hold = async () => { const r = await d1Spend(sql, ONE, { tenantId: OTHER, pool: "trial", address: null }).reserve(); if (!r.ok) throw new Error(r.reason); return r.reservation; };
  const off = () => sql.run("INSERT INTO company_claude (tenant_id, claude, set_by, set_at) VALUES (?, 'off', 'visitor', ?) ON CONFLICT(tenant_id) DO UPDATE SET claude = excluded.claude", [T, new Date().toISOString()]);
  const open = async () => Number((await sql.first<{ n: number }>("SELECT COUNT(*) AS n FROM try_resv WHERE state = 'open' AND tenant_id = ?", [T]))!.n);
  const spent = async () => Number((await sql.first<{ micros: number }>("SELECT micros FROM try_spend WHERE scope = ?", [`co:${T}`]))?.micros ?? 0);
  const marks = () => sql.all<{ reader: string; reason: string | null }>("SELECT reader, reason FROM claude_reads WHERE tenant_id = ?", [T]);
  return { sql, access, calls, hooks, hold, off, open, spent, marks };
}

/** The engine on that access, with one supplier invoice's PDF. */
function engine(access: Awaited<ReturnType<typeof world>>["access"]) {
  const db = openDb(":memory:");
  const docs = new Map<string, Buffer>();
  useDocStore(db, { put: (sha, b) => { docs.set(`mem:${sha}`, Buffer.from(b)); return `mem:${sha}`; }, get: (p) => docs.get(p)! });
  const store = { text: null as string | null, load() { return this.text; }, save(t: string) { this.text = t; } };
  const bank = standInBank(store);
  const host = new EngineHost({
    db, reader: parserOnly, rails: { rail: bank, sim: bank }, afterMoney: () => store.save(bankToText(bank)), claude: access,
    rp: { rpId: "engine.example.invalid", origin: "https://engine.example.invalid" }, company: { name: "Trial Co", lang: "en" }, vault: null, feed: null,
  });
  const capped = () => (db.prepare("SELECT payload_json FROM audit_log WHERE event = 'claude.capped' ORDER BY seq").all() as { payload_json: string }[]).map((r) => JSON.parse(r.payload_json).reason as string);
  return { db, host, capped };
}
const day = (n: number) => new Date(Date.now() + n * 86_400_000).toISOString().slice(0, 10);

describe("Read without AI, chosen while the action waits for its turn", () => {
  it.each(["engine.upload", "engine.compose", "engine.propose"] as const)("%s: a turn frees after the choice, and Claude is still not asked", async (kind) => {
    const w = await world();
    const { host, capped } = engine(w.access);
    // The propose case needs an invoice filed first: read by the parser, as nothing may be asked yet (its turn never comes).
    const first = await w.hold();
    await host.seed();
    const filed = kind === "engine.propose" ? (await host.upload({ bytes: await pdfOf(EN), filename: "a.pdf" })).invoice! : null;
    const before = capped().length;
    w.calls.waits = 0;
    w.hooks.onSleep = async () => { if (w.calls.waits === 1) { await w.off(); await first.settle(0); } };
    if (kind === "engine.upload") expect((await host.upload({ bytes: await pdfOf(EN), filename: "a.pdf" })).invoice).toBeTruthy();
    else if (kind === "engine.compose") {
      const s = host.suppliers()[0]!;
      expect(await host.compose({ supplier_key: s.key, invoice_no: "T-INV-1", amount: "1850.00", issue_date: day(0), due_date: day(14), iban: s.iban })).toHaveProperty("invoice");
    } else await host.propose(filed!.id);
    expect(w.calls).toEqual({ model: 0, waits: 1 });
    expect(capped().slice(before)).toEqual(["company_off"]);
    expect(await w.open()).toBe(0);
    expect(await w.spent()).toBe(0);
    expect(await claudeReadsUsed(w.sql, T)).toBe(0);
    if (kind === "engine.upload") expect(await w.marks()).toEqual([{ reader: "parser", reason: COMPANY_OFF }]);
  });

  it.each([`engine.upload:${DOC}`, `engine.compose:${DOC}`, "engine.propose:AP-0001"])("%s: chosen in the moment the turn is granted, the reservation is settled at 0 and refused", async (task) => {
    let flip: (() => Promise<unknown>) | null = null;
    // The switches are read inside the reservation: after the company's choice was asked, before the turn is granted.
    const w = await world({ switches: async () => { await flip?.(); return ONE; } });
    flip = w.off;
    expect(await w.access.reserve({ task })).toEqual({ ok: false, reason: "company_off" });
    expect(await w.open()).toBe(0);
    expect(await w.spent()).toBe(0);
    expect(w.calls.model).toBe(0);
    expect(await w.marks()).toEqual(task.startsWith("engine.upload") ? [{ reader: "parser", reason: COMPANY_OFF }] : []);
  });

  // Fails when `stop` alone is taken out of cloud/src/pilotReads.ts: the turn never comes, so the question asked when it is
  // granted is never reached; only the one asked before every try ends the wait.
  it.each([`engine.upload:${DOC}`, "engine.propose:AP-0001"])("%s: chosen while every turn stays taken, the wait ends at the next try and says why", async (task) => {
    const w = await world();
    await w.hold();
    w.hooks.onSleep = async () => { if (w.calls.waits === 1) await w.off(); };
    expect(await w.access.reserve({ task })).toEqual({ ok: false, reason: "company_off" });
    expect(w.calls.waits).toBe(1);
    if (task.startsWith("engine.upload")) expect(await w.marks()).toEqual([{ reader: "parser", reason: COMPANY_OFF }]);
  });

  it("a claimed read is given back when the reservation throws: the same document is a new read again", async () => {
    let down = true;
    const w = await world({ switches: async () => { if (down) throw new Error("D1 is down"); return ONE; } });
    await expect(w.access.reserve({ task: `engine.upload:${DOC}` })).rejects.toThrow("D1 is down");
    expect(await w.marks()).toEqual([]);
    expect(await claudeReadsUsed(w.sql, T)).toBe(0);
    down = false;
    expect((await w.access.reserve({ task: `engine.upload:${DOC}` })).ok).toBe(true);
  });

  it("several actions waiting for one freed turn: one gets it, never two at once, and the others go to code as busy", async () => {
    const w = await world();
    const held = await w.hold();
    w.hooks.onSleep = async () => { if (w.calls.waits === 1) await held.settle(0); expect(await w.open()).toBeLessThanOrEqual(1); };
    const got = await Promise.all([1, 2, 3, 4].map((i) => w.access.reserve({ task: `engine.upload:${String(i).padStart(16, "0")}` })));
    expect(got.filter((g) => g.ok)).toHaveLength(1);
    expect(got.filter((g) => !g.ok)).toEqual([1, 2, 3].map(() => ({ ok: false, reason: "busy" })));
    expect(await w.open()).toBe(1);
    // Only the one that got its turn holds a read of the allowance.
    expect(await claudeReadsUsed(w.sql, T)).toBe(1);
  });
});

// Money-path review, 24 Dec 2026, must fix 1 and should fix 2: the CFO's emergency stop, on the cloud's own wiring
// (withPilotAllowance around claudeAccess). It neither waits to be filed nor to come into force behind an action that waits
// for a turn at Claude: that action gives up its wait and goes on without Claude.
describe("the CFO's emergency stop, while an action waits for its turn and every turn is taken", () => {
  const RP = "engine.example.invalid", ORIGIN = `https://${RP}`;
  /** Every wait of the action takes a moment, and is counted; without a stop it would go on for all of BUSY_WAIT's tries. */
  const slow = (w: Awaited<ReturnType<typeof world>>) => { w.calls.waits = 0; w.hooks.onSleep = () => new Promise((r) => setTimeout(r, 40)); };

  it("is filed at once, and the invoice before it is read by the parser", async () => {
    const w = await world(), { host, capped } = engine(w.access);
    await w.hold(); await host.seed();
    slow(w);
    const waiting = host.upload({ bytes: await pdfOf(EN), filename: "a.pdf" });
    while (w.calls.waits === 0) await new Promise((r) => setTimeout(r, 5));
    expect(await host.emergencyStop(true)).toMatchObject({ ok: true });
    expect((await waiting).invoice).toBeTruthy();
    expect(w.calls.waits).toBeLessThan(5);
    expect(w.calls.model).toBe(0);
    expect(capped()).toContain("busy");
    expect(await claudeReadsUsed(w.sql, T), "the read it had claimed is given back").toBe(0);
  });

  it("once signed, is in force at once; a signature that is not the CFO's still pulls nothing", async () => {
    const w = await world(), { host, db } = engine(w.access), phone = new FakeAuthenticator(), other = new FakeAuthenticator();
    await w.hold(); await host.seed();
    const start = await host.passkeyStart();
    expect(await host.passkeyFinish({ code: start.code, credential: phone.register({ challenge: start.challenge, origin: ORIGIN, rpId: RP }), label: "CFO" })).toMatchObject({ ok: true });
    const pull = await host.emergencyStop(true);
    if (!pull.ok) throw new Error(pull.reason);
    const p = pull.proposal, by = (a: FakeAuthenticator, counter: number) => ({ proposal_id: p.id, terms_sha256: p.terms_sha256, credential: a.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter }) });
    expect((await host.approve(by(other, 1))).status).not.toBe("approved");
    expect(stopState(db).on).toBe(false);
    slow(w);
    const waiting = host.upload({ bytes: await pdfOf(EN), filename: "a.pdf" });
    while (w.calls.waits === 0) await new Promise((r) => setTimeout(r, 5));
    expect((await host.approve(by(phone, 2))).status).toBe("approved");
    expect(stopState(db).on).toBe(true);
    expect((await waiting).invoice).toBeTruthy();
    expect(w.calls.waits).toBeLessThan(5);
    // In force, so it is no longer asked for: the next action waits for its turn as before.
    w.calls.waits = 0; w.hooks.onSleep = async () => {};
    await host.compose({ supplier_key: host.suppliers()[0]!.key, invoice_no: "T-INV-9", amount: "120.00", issue_date: day(0), due_date: day(14), iban: host.suppliers()[0]!.iban });
    expect(w.calls).toEqual({ model: 0, waits: BUSY_WAIT.tries });
  });

  // An owner stops a strange new key in the last seconds of its cooling-off: a veto that waits behind an upload would come too late.
  it("and what else stops something does not wait either: a key, a payment, a supplier", async () => {
    const w = await world(), { host } = engine(w.access);
    await w.hold(); await host.seed();
    const asks: [string, () => Promise<unknown>][] = [
      ["key", () => host.revokeKey({ credential_id: "no-such-key", by: "CFO", mode: "veto" })],
      ["payment", () => host.cancel("P-0000", "CFO")],
      ["hold", () => host.guardHold({ proposal_id: "P-0000", on: true, by: "CFO" })],
      ["supplier", () => host.guardFreeze({ payee: "nobody", on: true, by: "CFO" })],
    ];
    let n = 0;
    for (const [what, ask] of asks) {
      slow(w);
      const waiting = host.compose({ supplier_key: host.suppliers()[0]!.key, invoice_no: `T-STOP-${++n}`, amount: `${100 + n}.00`, issue_date: day(0), due_date: day(14), iban: host.suppliers()[0]!.iban });
      while (w.calls.waits === 0) await new Promise((r) => setTimeout(r, 5));
      await ask().catch(() => undefined); await waiting;
      expect(w.calls.waits, what).toBeLessThan(5);
    }
    // Letting a payment go again is not urgent: the action before it keeps its place in the queue for Claude.
    w.calls.waits = 0; w.hooks.onSleep = async () => {};
    const kept = host.compose({ supplier_key: host.suppliers()[0]!.key, invoice_no: "T-STOP-9", amount: "109.00", issue_date: day(0), due_date: day(14), iban: host.suppliers()[0]!.iban });
    await host.guardHold({ proposal_id: "P-0000", on: false, by: "CFO" }).catch(() => undefined); await kept;
    expect(w.calls.waits).toBe(BUSY_WAIT.tries);
  });
});
