// Backend review B7: alarms for the emergency stop, a speed-limit stop, a reconciliation difference, a stuck action
// and a stale hold; Prometheus metrics; and the relay's public /health, which also raises runner_down when the
// runner stops syncing, and shows codes only.
import Database from "better-sqlite3";
import { describe, expect, it } from "vitest";
import { audit } from "../src/audit/log.js";
import { openDb, type DB } from "../src/db/open.js";
import { health, prometheus } from "../src/ops/health.js";
import { recordDecision } from "../src/agents/disputeDecision.js";
import { escalateDispute } from "../src/agents/disputeSource.js";
import { LIVE_RUN_EXPECTED_MS, publicHealth, publicStatus, RECORDED_DEMO_WORDS, retiredHealth, RUNNER_RETIRED_WORDS } from "../src/ops/publicHealth.js";
import { reserveSpend } from "../src/policy/holds.js";
import { buildRelayState, stateHash } from "../src/relay/state.js";
import { Relay, type Sql } from "../worker/src/core.js";

const now = new Date("2026-11-03T10:00:00Z");
const min = (m: number) => new Date(now.getTime() + m * 60_000);
const set = (db: DB, key: string, value: string) => db.prepare("INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value, now.toISOString());
const codes = (db: DB, at = now) => health(db, at).alerts.map((a) => a.code);

describe("monitoring (B7)", () => {
  it("is quiet on a calm ledger", () => {
    const h = health(openDb(":memory:"), now);
    expect(h).toMatchObject({ status: "ok", alerts: [] });
    expect(h.metrics).toMatchObject({ emergency_stop: 0, agents_stopped: 0, reconcile_differences: 0, holds_open: 0, actions_executing: 0 });
  });

  it("raises an alarm for the emergency stop, a speed-limit stop, a reconciliation difference and a stale hold", () => {
    const db = openDb(":memory:");
    set(db, "freeze", "on");
    set(db, "stop.support", "on");
    audit(db, "system", "reconcile.done", null, { checked: 12, differences: 1, skipped: [] }, now);
    audit(db, "treasury", "mandate.bound", "treasury", { cap: "4.00", budget: "12.00", payee: "0x0000000000000000000000000000000000000001" }, now);
    set(db, "freeze", "off");
    expect(reserveSpend(db, { agent: "treasury", rail: "metal", cents: 100, ref: "s1", now, payee: "sweep" })).toBeNull();
    set(db, "freeze", "on");
    expect(codes(db, min(5))).toEqual(["emergency_stop", "velocity_stop", "reconciliation_difference"]);
    expect(codes(db, min(61))).toContain("hold_stale");
    expect(health(db, min(5)).alerts.find((a) => a.code === "velocity_stop")?.words).toMatch(/support agent/);
    const text = prometheus(health(db, min(5)));
    expect(text).toContain("purser_emergency_stop 1");
    expect(text).toContain("purser_holds_open_cents 100");
    expect(text).toContain('purser_alert{code="reconciliation_difference",severity="critical"} 1');
  });

  it("calls an action stuck when it has executed for over ten minutes", () => {
    const db = openDb(":memory:");
    db.prepare("INSERT INTO proposals (proposal_id, kind, terms_json, terms_sha256, created_by, status, expires_at, created_at) VALUES ('P-0001', 'dev_test', '{}', 'h', 'treasury', 'EXECUTING', '2099-01-01T00:00:00Z', ?)").run(now.toISOString());
    audit(db, "system", "proposal.executing", "P-0001", {}, now);
    expect(codes(db, min(5))).toEqual([]);
    expect(codes(db, min(11))).toEqual(["action_stuck"]);
  });

  it("calls a mandate replace that failed after a step ran half run, and nothing else", () => {
    const db = openDb(":memory:");
    const ins = (id: string, status: string) => db.prepare("INSERT INTO proposals (proposal_id, kind, terms_json, terms_sha256, created_by, status, expires_at, created_at) VALUES (?, 'mandate_replace', '{}', ?, 'treasury', ?, '2099-01-01T00:00:00Z', ?)").run(id, `h-${id}`, status, now.toISOString());
    const step = (id: string, no: number, status: string) => db.prepare("INSERT INTO executions (proposal_id, step_no, idempotency_key, status, request_redacted, updated_at) VALUES (?, ?, ?, ?, '{}', ?)").run(id, no, `${id}:${no}`, status, now.toISOString());
    // Failed before any step was DONE (only STARTED): not half run.
    ins("P-0001", "FAILED"); step("P-0001", 1, "STARTED");
    // Executed: done, not half run.
    ins("P-0002", "EXECUTED"); step("P-0002", 1, "DONE"); step("P-0002", 2, "DONE");
    expect(codes(db)).toEqual([]);
    // Failed after step 1 was bound on chain: half run.
    ins("P-0003", "FAILED"); step("P-0003", 1, "DONE"); step("P-0003", 2, "STARTED");
    audit(db, "system", "proposal.failed", "P-0003", { error: "rpc unreachable" }, now);
    const a = health(db, min(1)).alerts;
    expect(a.map((x) => x.code)).toEqual(["replace_half_run"]);
    expect(a[0]).toMatchObject({ severity: "warning", since: now.toISOString() });
    expect(a[0]!.words).toMatch(/P-0003 failed after 1 of its steps ran on chain/);
  });

  it("names who carries out an open dispute decision: a person for a dispute with the CFO, the runner's start for any other", () => {
    const db = openDb(":memory:");
    db.prepare("INSERT INTO disputes (dispute_id, customer, email_sha256, created_at) VALUES ('D-1', '0xc', 'h', ?)").run(now.toISOString());
    recordDecision(db, "D-1", { source: "claude", model: null, refunds: [{ seq: 7, cents: 5, origin: null }], escalate: { seqs: [5, 6], text: "Reject.", origin: null }, approval: null, agent_ran: true });
    const words = () => health(db, now).alerts.find((a) => a.code === "dispute_decision_open")!.words;
    expect(words()).toMatch(/; the runner's start or npm run s2 -- --resume-only finishes it, without deciding again\.$/);
    // With the CFO (dispute.escalated) and a refund and a proposal left: the runner's start leaves it to a person
    // (dispute review 2, LOW 4), so the alert names the person's command, never the runner's start or --resolve
    // (which refuses a decided dispute).
    escalateDispute(db, { id: "D-1", customer: "0xc" }, "the CFO decides the rest", now);
    expect(words()).toMatch(/; it is with the CFO: npm run s2 -- --dispute D-1 carries it out, without deciding again\.$/);
    expect(words()).not.toMatch(/runner's start|--resume-only|--resolve/);
    // Carried out but for its settlement row: nothing left to pay or propose, so code finishes it, as before.
    db.prepare("UPDATE dispute_decisions SET status = 'DONE', paid_json = '[7]', escalation_proposal = 'P-0004', audited = 0 WHERE dispute_id = 'D-1'").run();
    expect(words()).toMatch(/the runner's start or npm run s2 -- --resume-only finishes it/);
  });

  it("answers 503 on the public /health with alarm codes only, and runner_down when the runner stops syncing", async () => {
    expect(publicHealth(null, null)).toEqual({ status: 503, body: { status: "alert", runner: "unknown", alerts: [], checked_at: null } });
    const db = openDb(":memory:");
    const sql: Sql = { exec(q, ...b) { const st = mem.prepare(q); const rows = st.reader ? st.all(...b) : (st.run(...b), []); return { toArray: () => rows }; } };
    const mem = new Database(":memory:");
    let clock = now;
    const relay = new Relay(sql, { relayToken: "t".repeat(64), now: () => clock });
    const state = buildRelayState(db, { rpId: "kit11.example", relayToken: "t".repeat(64) }, now);
    await relay.fetch(new Request("https://kit11.example/api/runner/sync", { method: "POST", headers: { authorization: `Bearer ${"t".repeat(64)}`, "content-type": "application/json" }, body: JSON.stringify({ state_hash: stateHash(state), state, acks: [] }) }));
    const get = async () => { const r = await relay.fetch(new Request("https://kit11.example/health")); return { status: r.status, body: await r.json() as Record<string, unknown> }; };
    // Beside the alarm codes, the relay's security alarms of the last 24 hours (counts only; worker/src/core.ts).
    expect(await get()).toEqual({ status: 200, body: { status: "ok", runner: "up", alerts: [], checked_at: now.toISOString(), build: { sha: null, built_at: null }, security: { ok: true } } });
    clock = min(3);
    expect(await get()).toMatchObject({ status: 503, body: { runner: "down", alerts: ["runner_down"] } });
    expect(Object.keys((await get()).body).sort()).toEqual(["alerts", "build", "checked_at", "runner", "security", "status"]);
  });
});

// First impression (4 Nov): between live runs the runner is off on purpose, and /health says so (200) instead of
// raising runner_down for anyone who opens it; while a live run is expected it is the alarm, as above. /health/live is
// the alarm at all times, for an uptime monitor and the CFO.
describe("/health between live runs and during one", () => {
  const relayAt = (opts: { liveRun?: boolean } = {}) => {
    const mem = new Database(":memory:");
    const sql: Sql = { exec(q, ...b) { const st = mem.prepare(q); const rows = st.reader ? st.all(...b) : (st.run(...b), []); return { toArray: () => rows }; } };
    const clock = { at: now };
    const relay = new Relay(sql, { relayToken: "t".repeat(64), now: () => clock.at, ...opts });
    const sync = async (db: DB) => {
      const state = buildRelayState(db, { rpId: "kit11.example", relayToken: "t".repeat(64) }, clock.at);
      await relay.fetch(new Request("https://kit11.example/api/runner/sync", { method: "POST", headers: { authorization: `Bearer ${"t".repeat(64)}`, "content-type": "application/json" }, body: JSON.stringify({ state_hash: stateHash(state), state, acks: [] }) }));
    };
    const get = async (path: string) => { const r = await relay.fetch(new Request(`https://kit11.example${path}`)); return { status: r.status, body: await r.json() as Record<string, unknown> }; };
    return { relay, clock, sync, get };
  };

  it("keeps the alarm while a live run is expected: the runner synced in the last 30 minutes, or a run is declared", () => {
    const h = health(openDb(":memory:"), now);
    for (const age of [0, 3 * 60_000, LIVE_RUN_EXPECTED_MS]) expect(publicStatus(h, age, { lastSync: now.toISOString() })).toEqual(publicHealth(h, age));
    expect(publicStatus(h, 3 * 60_000)).toMatchObject({ status: 503, body: { status: "alert", runner: "down", alerts: ["runner_down"] } });
    expect(publicStatus(h, LIVE_RUN_EXPECTED_MS + 1, { liveRun: true })).toEqual(publicHealth(h, LIVE_RUN_EXPECTED_MS + 1));
    expect(publicStatus(null, null, { liveRun: true })).toEqual(publicHealth(null, null));
  });

  it("says \"Recorded demo\" with 200 between live runs, with the alarm codes of the runner's last sync", () => {
    const db = openDb(":memory:");
    expect(publicStatus(health(db, now), LIVE_RUN_EXPECTED_MS + 1, { lastSync: now.toISOString() })).toEqual({ status: 200, body: { status: "recorded_demo", words: RECORDED_DEMO_WORDS, runner: "off", alerts: [], checked_at: now.toISOString(), last_sync: now.toISOString() } });
    expect(RECORDED_DEMO_WORDS).toBe("Recorded demo · the live runner runs during live runs");
    // A relay no runner ever synced with: no live run here yet.
    expect(publicStatus(null, null)).toEqual({ status: 200, body: { status: "recorded_demo", words: RECORDED_DEMO_WORDS, runner: "off", alerts: [], checked_at: null, last_sync: null } });
    // Nothing moves while the runner is off, so an alarm that stood at its last sync still stands, and is shown.
    set(db, "freeze", "on");
    expect(publicStatus(health(db, now), LIVE_RUN_EXPECTED_MS + 1).body).toMatchObject({ status: "recorded_demo", alerts: ["emergency_stop"] });
  });

  it("on the relay: /health calm after 30 minutes without a sync, /health/live the alarm throughout, LIVE_RUN keeping /health strict", async () => {
    const r = relayAt();
    // Never synced: a calm /health, and /health/live does not call it ok.
    expect(await r.get("/health")).toMatchObject({ status: 200, body: { status: "recorded_demo", words: RECORDED_DEMO_WORDS, runner: "off" } });
    expect(await r.get("/health/live")).toEqual({ status: 503, body: { status: "alert", runner: "unknown", alerts: [], checked_at: null, build: { sha: null, built_at: null }, security: { ok: true } } });
    await r.sync(openDb(":memory:"));
    for (const path of ["/health", "/health/live"]) expect(await r.get(path)).toEqual({ status: 200, body: { status: "ok", runner: "up", alerts: [], checked_at: now.toISOString(), build: { sha: null, built_at: null }, security: { ok: true } } });
    // The runner stops during a live run: both raise runner_down.
    r.clock.at = min(3);
    for (const path of ["/health", "/health/live"]) expect(await r.get(path)).toMatchObject({ status: 503, body: { status: "alert", runner: "down", alerts: ["runner_down"] } });
    r.clock.at = min(30);
    expect((await r.get("/health")).status).toBe(503);
    // Past 30 minutes no live run is expected: /health is calm and says so; /health/live keeps the alarm.
    r.clock.at = min(31);
    expect(await r.get("/health")).toEqual({ status: 200, body: { status: "recorded_demo", words: RECORDED_DEMO_WORDS, runner: "off", alerts: [], checked_at: now.toISOString(), last_sync: now.toISOString(), build: { sha: null, built_at: null }, security: { ok: true } } });
    expect(await r.get("/health/live")).toMatchObject({ status: 503, body: { status: "alert", runner: "down", alerts: ["runner_down"] } });
    // A declared live run keeps /health the alarm however long the runner is silent.
    const declared = relayAt({ liveRun: true });
    await declared.sync(openDb(":memory:"));
    declared.clock.at = min(24 * 60);
    expect(await declared.get("/health")).toMatchObject({ status: 503, body: { status: "alert", runner: "down", alerts: ["runner_down"] } });
    expect(await relayAt({ liveRun: true }).get("/health")).toMatchObject({ status: 503, body: { status: "alert", runner: "unknown" } });
    // The runner back: live again at once.
    await r.sync(openDb(":memory:"));
    expect((await r.get("/health")).body).toMatchObject({ status: "ok", runner: "up" });
  });
});

describe("an approved payment whose stored terms were changed after the passkey (chaos H11, 19 Nov)", () => {
  it("is a critical alarm on /health, and an untouched approval is none", async () => {
    const { termsHash } = await import("../src/lib/terms.js");
    const db = openDb(":memory:");
    const now = new Date("2026-11-19T12:00:00Z");
    const add = (id: string, terms: Record<string, string>, stored: Record<string, string>) => {
      const signed = termsHash(terms as never);
      db.prepare("INSERT INTO proposals (proposal_id, kind, terms_json, terms_sha256, created_by, status, expires_at, created_at) VALUES (?, 'invoice_payment', ?, ?, 'test', 'APPROVED', '2026-11-20T12:00:00Z', '2026-11-19T11:00:00Z')").run(id, JSON.stringify(stored), signed);
      db.prepare("INSERT INTO approvals (proposal_id, decision, approved_sha256, approver, method, typed_prefix, created_at) VALUES (?, 'APPROVED', ?, 'cfo', 'passkey', '', '2026-11-19T11:30:00Z')").run(id, signed);
    };
    const t = { schema: "kit11.approval-terms/v1", kind: "invoice_payment", proposal_id: "P-0001", expires_at: "2026-11-20T12:00:00Z", amount: "1850.00", currency: "EUR", invoice_no: "INV-1" };
    add("P-0001", t, t);
    expect(health(db, now).alerts.map((a) => a.code)).not.toContain("approved_terms_changed");
    add("P-0002", { ...t, proposal_id: "P-0002" }, { ...t, proposal_id: "P-0002", amount: "1851.00" });
    const a = health(db, now).alerts.filter((x) => x.code === "approved_terms_changed");
    expect(a).toHaveLength(1);
    expect(a[0]!.severity).toBe("critical");
    expect(a[0]!.words).toMatch(/^P-0002 was approved/);
  });
});

// 21 Dec 2026: the demo runner that synced to the hosted relay stopped on 14 Nov and is retired, yet /health/live kept
// answering 503 runner_down, so every uptime probe alarmed for nothing. The runner is now an optional component: the
// Worker's RUNNER_EXPECTED (off by default) says whether one is expected. Off, its silence is no alarm and security.ok
// decides; on (or LIVE_RUN on), today's behaviour, runner_down included.
describe("/health with no runner expected (RUNNER_EXPECTED off: the demo runner retired)", () => {
  const relayAt = (opts: { liveRun?: boolean; runnerExpected?: boolean; securityAlarms?: string } = {}) => {
    const mem = new Database(":memory:");
    const sql: Sql = { exec(q, ...b) { const st = mem.prepare(q); const rows = st.reader ? st.all(...b) : (st.run(...b), []); return { toArray: () => rows }; } };
    const clock = { at: now };
    const relay = new Relay(sql, { relayToken: "t".repeat(64), now: () => clock.at, ...opts });
    const sync = async (db: DB) => {
      const state = buildRelayState(db, { rpId: "kit11.example", relayToken: "t".repeat(64) }, clock.at);
      await relay.fetch(new Request("https://kit11.example/api/runner/sync", { method: "POST", headers: { authorization: `Bearer ${"t".repeat(64)}`, "content-type": "application/json" }, body: JSON.stringify({ state_hash: stateHash(state), state, acks: [] }) }));
    };
    const get = async (path: string) => { const r = await relay.fetch(new Request(`https://kit11.example${path}`)); return { status: r.status, body: await r.json() as Record<string, unknown> }; };
    /** Failed viewer keys from several addresses: enough to raise the auth_failures alarm at a threshold of 3. */
    const probe = async () => { for (let i = 0; i < 5; i++) await relay.fetch(new Request("https://kit11.example/api/snapshot", { headers: { "x-kit11-view": "x", "cf-connecting-ip": `192.0.2.${i}` } })); };
    return { relay, clock, sync, get, probe };
  };
  const build = { sha: null, built_at: null };

  it("retiredHealth: 200 ok while no security alarm stands, 503 security_alarm when one does; the last sync's codes decide nothing", () => {
    expect(RUNNER_RETIRED_WORDS).toBe("Demo runner retired 14 Nov 2026 · the hosted pages replay its recorded runs");
    expect(retiredHealth(null, true, null)).toEqual({ status: 200, body: { status: "ok", runner: "retired", words: RUNNER_RETIRED_WORDS, alerts: [], alerts_at_last_sync: [], checked_at: null, last_sync: null } });
    expect(retiredHealth(null, false, null)).toEqual({ status: 503, body: { status: "alert", runner: "retired", words: RUNNER_RETIRED_WORDS, alerts: ["security_alarm"], alerts_at_last_sync: [], checked_at: null, last_sync: null } });
    const db = openDb(":memory:");
    set(db, "freeze", "on");
    expect(retiredHealth(health(db, now), true, now.toISOString())).toMatchObject({ status: 200, body: { status: "ok", alerts: [], alerts_at_last_sync: ["emergency_stop"], checked_at: now.toISOString(), last_sync: now.toISOString() } });
  });

  it("on the relay: a runner silent for weeks is no alarm on /health or /health/live, never runner_down", async () => {
    const r = relayAt({ runnerExpected: false });
    // Never synced.
    for (const path of ["/health", "/health/live"]) expect(await r.get(path)).toEqual({ status: 200, body: { status: "ok", runner: "retired", words: RUNNER_RETIRED_WORDS, alerts: [], alerts_at_last_sync: [], checked_at: null, last_sync: null, build, security: { ok: true } } });
    // Its last sync on 14 Nov, read five weeks later (the production state of 21 Dec 2026).
    r.clock.at = new Date("2026-11-14T12:00:00Z");
    await r.sync(openDb(":memory:"));
    r.clock.at = new Date("2026-12-21T09:00:00Z");
    for (const path of ["/health", "/health/live"]) {
      const h = await r.get(path);
      expect(h).toEqual({ status: 200, body: { status: "ok", runner: "retired", words: RUNNER_RETIRED_WORDS, alerts: [], alerts_at_last_sync: [], checked_at: "2026-11-14T12:00:00.000Z", last_sync: "2026-11-14T12:00:00.000Z", build, security: { ok: true } } });
      expect(JSON.stringify(h.body)).not.toMatch(/runner_down/);
    }
  });

  it("refuses to call it ok while a security alarm stands: 503 security_alarm on both, security.ok false", async () => {
    const r = relayAt({ runnerExpected: false, securityAlarms: "auth_failures=3" });
    expect((await r.get("/health/live")).status).toBe(200);
    await r.probe();
    for (const path of ["/health", "/health/live"]) expect(await r.get(path)).toMatchObject({ status: 503, body: { status: "alert", runner: "retired", alerts: ["security_alarm"], security: { ok: false } } });
    // 24 hours on, the alarm has aged out: ok again.
    r.clock.at = min(24 * 60 + 1);
    expect(await r.get("/health/live")).toMatchObject({ status: 200, body: { status: "ok", alerts: [], security: { ok: true } } });
  });

  it("with RUNNER_EXPECTED on, or a live run declared, today's alarm: runner_down after two minutes without a sync", async () => {
    for (const opts of [{ runnerExpected: true }, { runnerExpected: false, liveRun: true }, {}]) {
      const r = relayAt(opts);
      await r.sync(openDb(":memory:"));
      expect(await r.get("/health/live"), JSON.stringify(opts)).toMatchObject({ status: 200, body: { status: "ok", runner: "up" } });
      r.clock.at = min(3);
      expect(await r.get("/health/live"), JSON.stringify(opts)).toMatchObject({ status: 503, body: { status: "alert", runner: "down", alerts: ["runner_down"] } });
    }
    // Expected, with a security alarm but a syncing runner: the alarm codes are the runner's, security.ok still says it.
    const r = relayAt({ runnerExpected: true, securityAlarms: "auth_failures=3" });
    await r.sync(openDb(":memory:"));
    await r.probe();
    expect(await r.get("/health/live")).toMatchObject({ status: 200, body: { runner: "up", security: { ok: false } } });
  });
});
