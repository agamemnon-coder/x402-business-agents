// Sentinel tells the owners, and says whether it reached anybody (cloud/src/guard.ts, src/guard/guard.ts, 24 Dec): one
// message lists every finding not told yet, a finding that gets worse is told again, a message that reached nobody is
// written down as that and tried again, and nobody gets the same message twice. No network: a stand-in mail provider.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cloudPort, guardCron } from "../cloud/src/guard.js";
import { recordSecurityEvent } from "../cloud/src/securityLog.js";
import { audit } from "../src/audit/log.js";
import { openDb } from "../src/db/open.js";
import { guardPass, type ActionRecord, type AlertResult, type GuardPort } from "../src/guard/guard.js";
import { runnerGuardPass } from "../src/guard/runner.js";
import { toGuardEvent, type GuardEvent, type GuardFinding } from "../src/guard/types.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const NOW = new Date("2026-12-04T12:00:00.000Z"), T = "t_alpha_company";
let n = 0;
const ev = (kind: string, x: Record<string, unknown> = {}, secondsAgo = 60): GuardEvent =>
  toGuardEvent({ id: `e:${++n}`, tenant: T, at: new Date(NOW.getTime() - secondsAgo * 1000).toISOString(), source: "audit", kind, ...x })!;

/** A port that keeps what it was told, as an adapter does, and answers how many people each message reached. */
function keeping(reach: () => number) {
  const rows: ActionRecord[] = [], messages: GuardFinding[][] = [], logs: string[] = [];
  let now = NOW;
  const none = async () => undefined;
  const port: GuardPort = {
    recent: async () => rows, proposalWaiting: async () => true, holdPayment: none, pauseAgent: none, freezePayee: none, requireStepUp: none, openIncident: none, proposeEmergencyStop: none,
    pausePayments: async () => "seen", log: async (e) => { logs.push(e.why); return "1"; },
    alertOwners: async (_t, a, fs): Promise<AlertResult> => {
      messages.push([...fs]);
      const told = reach();
      for (const f of fs) {
        const again = rows.find((r) => r.finding === f.id && r.told === 0);
        if (again) Object.assign(again, { told, tries: (again.tries ?? 1) + 1, at: now.toISOString(), severity: f.severity });
        else rows.push({ id: `r${rows.length}`, action: "alert_owners", target: a.target, finding: f.id, status: "done", at: now.toISOString(), severity: f.severity, told, tries: 1 });
      }
      return { told };
    },
  };
  return { port, messages, logs, pass: (events: GuardEvent[], minutesLater = 0) => { now = new Date(NOW.getTime() + minutesLater * 60_000); return guardPass(port, events, now); } };
}
const kinds = (fs: GuardFinding[] | undefined) => (fs ?? []).map((f) => `${f.kind}:${f.severity}`).sort();

describe("one message lists every finding not told yet (B3)", () => {
  it("two findings in one pass are both in the one message; the next pass sends nothing", async () => {
    const k = keeping(() => 1), events = [ev("payee.changed", { payee: "Bakker BV" }), ev("notary.unavailable")];
    await k.pass(events);
    expect(k.messages.map(kinds)).toEqual([["bank-details-change:medium", "notary-trouble:medium"]]);
    await k.pass(events, 5);
    expect(k.messages).toHaveLength(1);
  });
  it("a second finding a pass later is told on its own, not swallowed by the first", async () => {
    const k = keeping(() => 1), first = ev("payee.changed", { payee: "Bakker BV" });
    await k.pass([first]);
    await k.pass([first, ev("notary.unavailable")], 5);
    expect(k.messages.map(kinds)).toEqual([["bank-details-change:medium"], ["notary-trouble:medium"]]);
  });
  it("medium becomes high: a second message, and no third", async () => {
    const k = keeping(() => 1), changed = ev("payee.changed", { payee: "Bakker BV" }, 600), paid = ev("proposal.created", { payee: "Bakker BV", proposal: "P-1" }, 60);
    await k.pass([changed]);
    await k.pass([changed, paid], 5);
    await k.pass([changed, paid], 10);
    expect(k.messages.map(kinds)).toEqual([["bank-details-change:medium"], ["bank-details-change:high"]]);
  });
});

describe("a message that reached nobody is tried again, one that reached somebody is not (B4)", () => {
  it("says 'reached nobody' in the log, sends once at the next pass, then says how many it told", async () => {
    let up = false;
    const k = keeping(() => (up ? 2 : 0)), events = [ev("payee.changed", { payee: "Bakker BV" })];
    await k.pass(events);
    expect(k.logs.join("\n")).toMatch(/reached nobody/);
    up = true;
    await k.pass(events, 5);
    await k.pass(events, 10);
    expect(k.messages).toHaveLength(2);
    expect(k.logs.join("\n")).toMatch(/told 2/);
  });
  it("somebody was reached and an owner was missed: not done, tried again until nobody is missed", async () => {
    const rows: ActionRecord[] = [];
    let missed = 1, asked = 0;
    const none = async () => undefined;
    const port: GuardPort = { recent: async () => rows, proposalWaiting: async () => true, holdPayment: none, pauseAgent: none, freezePayee: none, requireStepUp: none, openIncident: none, proposeEmergencyStop: none, pausePayments: async () => "seen", log: async () => "1",
      alertOwners: async (_t, a, fs) => { asked++; rows.length = 0; rows.push({ id: "r", action: "alert_owners", target: a.target, finding: fs[0]!.id, status: "done", at: NOW.toISOString(), severity: fs[0]!.severity, told: 2, tries: 1, missed }); return { told: 2, missed }; } };
    const events = [ev("payee.changed", { payee: "Bakker BV" })], later = (m: number) => new Date(NOW.getTime() + m * 60_000);
    await guardPass(port, events, NOW);
    await guardPass(port, events, later(1));
    expect(asked).toBe(1);
    missed = 0;
    await guardPass(port, events, later(5));
    await guardPass(port, events, later(60));
    expect(asked).toBe(2);
  });
  it("nobody to reach at all: the tries get further apart, never one every five minutes all day", async () => {
    const k = keeping(() => 0), events = [ev("payee.changed", { payee: "Bakker BV" })];
    for (let m = 0; m < 12 * 60; m += 5) await k.pass(events, m);
    expect(k.messages.length).toBeGreaterThan(3);
    expect(k.messages.length).toBeLessThan(12);
  });
});

describe("the guard may only stop or tell: its whole reach, by name", () => {
  const REACH = ["recent", "proposalWaiting", "holdPayment", "pauseAgent", "freezePayee", "requireStepUp", "alertOwners", "openIncident", "proposeEmergencyStop", "pausePayments", "log"];
  it("GuardPort has exactly these methods, and so has the port in Purser Cloud: a new one fails here until a person looks at it", () => {
    const src = readFileSync("src/guard/guard.ts", "utf8"), body = src.slice(src.indexOf("export interface GuardPort {")).split("\n}\n")[0]!;
    expect([...body.matchAll(/^ {2}([a-zA-Z]+)\(/gm)].map((m) => m[1])).toEqual(REACH);
    expect(Object.keys(cloudPort({ sql: {} as never })).sort()).toEqual([...REACH].sort());
    expect(REACH.join(" ")).not.toMatch(/approve|pay\b|release|lift|undo|resume|unfreeze/i);
  });
});

describe("on the runner", () => {
  function runner() {
    const db = openDb(":memory:"), sent: { at: string; text: string }[] = [];
    let now = NOW, up = true, asked = 0;
    const notify = async (m: { text: string }) => { asked++; if (up) sent.push({ at: now.toISOString(), text: m.text }); return [{ channel: "email" as const, ok: up, detail: "" }]; };
    const put = (event: string, subject: string, payload: Parameters<typeof audit>[4]) => audit(db, "awx-executor", event, subject, payload, new Date(now.getTime() - 60_000));
    return { db, sent, put, set: (x: boolean) => { up = x; }, asked: () => asked, later: (m: number) => { now = new Date(now.getTime() + m * 60_000); }, pass: () => runnerGuardPass(db, { now, notify: notify as never }) };
  }
  const swap = (r: ReturnType<typeof runner>, k: string) => { r.put("payee.changed", `chg-${k}`, { vendor: "Bakker BV" }); r.put("proposal.created", `P-${k}`, { kind: "invoice_payment", payees: ["Bakker BV"] }); };
  it("a message that reached nobody a month ago does not slow the new alarm down", async () => {
    const r = runner();
    r.set(false);
    swap(r, "1");
    for (let i = 0; i < 8; i++) { await r.pass(); r.later(120); }
    r.later(29 * 24 * 60);
    swap(r, "2");
    await r.pass();
    r.set(true);
    r.later(5);
    await r.pass();
    expect(r.sent).toHaveLength(1);
  });
  it("the hourly cap while nobody can be reached: not asked at every pass, and the message says how many were not stopped", async () => {
    const r = runner();
    r.set(false);
    swap(r, "1");
    await r.pass();
    for (let i = 0; i < 20; i++) r.put("proposal.created", `P-c${i}`, { kind: "invoice_payment", payees: ["Bakker BV"] });
    for (let i = 0; i < 6; i++) { r.later(5); await r.pass(); }
    expect(r.asked()).toBeLessThan(6);
    r.set(true);
    for (let i = 0; i < 4; i++) { r.later(5); await r.pass(); }
    expect(r.sent).toHaveLength(1);
    expect(r.sent[0]!.text).toMatch(/12 more were not stopped/);
  });
});

describe("on the runner, the cap (review of 24 Dec)", () => {
  // Payments in the same finding, one more kind of finding beside it, and a channel that takes medium findings or none.
  function capped(o: { alert: boolean }) {
    const db = openDb(":memory:"), sent: string[] = [];
    let now = NOW, up = true;
    const notify = async (m: { text: string }) => { if (up) sent.push(m.text); return [{ channel: "email" as const, ok: up, detail: "" }]; };
    const alert = async (_t: string, why: string) => { if (!up) throw new Error("down"); sent.push(why); };
    const put = (event: string, subject: string, payload: Parameters<typeof audit>[4], ago = 60_000) => audit(db, "awx-executor", event, subject, payload, new Date(now.getTime() - ago));
    return { db, sent, put, set: (x: boolean) => { up = x; }, later: (m: number) => { now = new Date(now.getTime() + m * 60_000); }, more: (k: string, to: number) => { for (let i = 0; i < to; i++) put("proposal.created", `P-${k}${i}`, { kind: "invoice_payment", payees: ["Bakker BV"] }); },
      swap: () => { put("payee.changed", "chg-1", { vendor: "Bakker BV" }); put("proposal.created", "P-1", { kind: "invoice_payment", payees: ["Bakker BV"] }); },
      pass: () => runnerGuardPass(db, { now, notify: notify as never, ...(o.alert ? { alert } : {}) }) };
  }
  it("a medium finding is new in the same pass: the owner's own channel still reads the number, once", async () => {
    const r = capped({ alert: false });
    r.swap();
    await r.pass();
    r.later(5);
    r.more("c", 20);
    r.put("payee.changed", "chg-2", { vendor: "Newco BV" });
    await r.pass();
    for (let i = 0; i < 4; i++) { r.later(5); await r.pass(); }
    expect(r.sent.filter((t) => /12 more were not stopped/.test(t))).toHaveLength(1);
  });
  it("a cap that nobody read is not closed by a later message without the number", async () => {
    const r = capped({ alert: false });
    r.set(false);
    r.swap();
    await r.pass();
    r.later(5);
    r.more("c", 12);
    await r.pass();
    // The rest is stopped an hour later, and then the mail goes again.
    for (let i = 0; i < 5; i++) { r.later(31); await r.pass(); }
    r.set(true);
    r.later(241);
    await r.pass();
    expect(r.sent).toHaveLength(1);
    expect(r.sent[0]).not.toMatch(/not stopped/);
    r.later(5);
    r.more("d", 20);
    await r.pass();
    expect(r.sent.filter((t) => /more were not stopped/.test(t))).toHaveLength(1);
  });
});

describe("in Purser Cloud", () => {
  let c: TestCloud, A: TestTenant;
  let mails: { to: string; subject: string; text: string }[], fails: boolean, failsFor: string | null, seq = 0;
  const minutes = (m: number) => { c.clock.now = new Date(c.clock.now.getTime() + m * 60_000); };
  const pass = () => guardCron({ sql: c.env.sql, outbound: c.env.outbound, alerts: c.env.alerts, retryDelayMs: 0 }, c.clock.now);
  const row = (event: string, subject: string, payload: Record<string, unknown>, ago = 5) => {
    seq++;
    return c.env.sql.run("INSERT INTO audit_rows (tenant_id, seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES (?, ?, ?, 'awx-executor', ?, ?, ?, ?, ?)",
      [A.id, seq, new Date(c.clock.now.getTime() - ago * 60_000).toISOString(), event, subject, JSON.stringify(payload), "0".repeat(64), String(seq).padStart(64, "0")]);
  };
  const told = async () => (await c.env.sql.all<{ finding: string; told: number | null }>("SELECT finding, told FROM guard_actions WHERE tenant_id = ? AND action = 'alert_owners' ORDER BY finding", [A.id]));
  const logged = async () => (await c.env.sql.all<{ why: string }>("SELECT why FROM guard_log WHERE tenant_id = ? AND action = 'alert_owners' ORDER BY seq", [A.id])).map((r) => r.why);
  const swap = async () => {
    await row("payee.changed", "chg-1", { vendor: "Bakker BV" }, 11);
    await row("proposal.created", "P-1", { kind: "invoice_payment", payees: ["Bakker BV"], agent: "payer" }, 5);
  };

  beforeEach(async () => {
    c = testCloud();
    mails = []; fails = false; failsFor = null; seq = 0;
    c.env.outbound = async () => new Response("{}", { status: 200 });
    c.env.alerts = { email: { name: "stand-in", async send(m) { if (fails || m.to === failsFor) return { ok: false, status: 500, retryable: false }; mails.push(m); return { ok: true, status: 200, retryable: false }; } }, testMoney: true };
    A = await c.tenant("alpha");
    await c.env.sql.run("UPDATE tenants SET language = 'en' WHERE id = ?", [A.id]);
    await c.env.sql.run("UPDATE users SET email = 'owner@example.com' WHERE tenant_id = ? AND id = ?", [A.id, A.owner]);
    await c.env.sql.run("INSERT INTO users (tenant_id, id, display_name, role, email, created_at) VALUES (?, 'u_second', 'Second', 'owner', 'second@example.com', ?)", [A.id, c.clock.now.toISOString()]);
  });
  afterEach(() => c.close());

  it("a high finding goes to every owner by e-mail, with no alert target set; the record says how many", async () => {
    await swap();
    await pass();
    expect(mails.map((m) => m.to).sort()).toEqual(["owner@example.com", "second@example.com"]);
    expect((await told()).find((r) => r.finding.startsWith("bank-details-change"))!.told).toBe(2);
    expect((await logged()).join("\n")).toMatch(/told 2/);
    minutes(5);
    await pass();
    expect(mails).toHaveLength(2);
  });

  it("the sender fails: the record says 'reached nobody', the next pass sends once, not twice", async () => {
    fails = true;
    await swap();
    await pass();
    expect((await told()).map((r) => r.told)).toEqual((await told()).map(() => 0));
    expect((await logged()).join("\n")).toMatch(/reached nobody/);
    fails = false;
    minutes(5);
    await pass();
    minutes(5);
    await pass();
    expect(mails.map((m) => m.to).sort()).toEqual(["owner@example.com", "second@example.com"]);
    expect((await told()).find((r) => r.finding.startsWith("bank-details-change"))!.told).toBe(2);
  });

  const leaves = (id: string) => c.env.sql.run("INSERT INTO people_access (tenant_id, user_id, deactivated_at, deactivated_by, last_sign_in_at, updated_at) VALUES (?, ?, ?, 'x', NULL, ?)", [A.id, id, c.clock.now.toISOString(), c.clock.now.toISOString()]);
  const target = (address: string) => c.env.sql.run("INSERT INTO alert_targets (tenant_id, id, channel, target, created_at, created_by) VALUES (?, 'at_1', 'email', ?, '2026-01-01T00:00:00.000Z', 'x')", [A.id, address]);
  const bank = async () => (await told()).find((x) => x.finding.startsWith("bank-details-change"))!.told;

  it("an owner who left gets no guard mail, also not at an alert target with their address, and does not count", async () => {
    await leaves("u_second");
    await target("second@example.com");
    await swap();
    await pass();
    expect(mails.map((m) => m.to)).toEqual(["owner@example.com"]);
    expect(await bank()).toBe(1);
  });
  it("only an owner who left could be reached: told 0, and the next pass tries again", async () => {
    await leaves("u_second");
    await c.env.sql.run("UPDATE users SET email = NULL WHERE tenant_id = ? AND id = ?", [A.id, A.owner]);
    await swap();
    await pass();
    expect(mails).toEqual([]);
    expect(await bank()).toBe(0);
    expect((await logged()).join("\n")).toMatch(/reached nobody/);
    await c.env.sql.run("UPDATE users SET email = 'owner@example.com' WHERE tenant_id = ? AND id = ?", [A.id, A.owner]);
    minutes(5);
    await pass();
    expect(mails.map((m) => m.to)).toEqual(["owner@example.com"]);
  });
  it("one owner's mail fails: only that owner is tried again, at growing intervals, until it is taken", async () => {
    failsFor = "second@example.com";
    await target("finance@example.com");
    await swap();
    await pass();
    expect(mails.map((m) => m.to).sort()).toEqual(["finance@example.com", "owner@example.com"]);
    expect((await logged()).join("\n")).toMatch(/1 owner missed/);
    minutes(5);
    await pass();
    expect(mails).toHaveLength(2);
    failsFor = null;
    minutes(5);
    await pass();
    // The second try was five minutes ago: the third waits longer.
    expect(mails).toHaveLength(2);
    minutes(5);
    await pass();
    expect(mails.map((m) => m.to)).toEqual([...mails.slice(0, 2).map((m) => m.to), "second@example.com"]);
    expect(mails[2]!.text).toContain("The bank account of Bakker BV was changed");
    expect(await bank()).toBe(3);
    minutes(60);
    await pass();
    expect(mails).toHaveLength(3);
  });
  it("a missed owner who left since is not tried again", async () => {
    failsFor = "second@example.com";
    await swap();
    await pass();
    await leaves("u_second");
    failsFor = null;
    minutes(5);
    await pass();
    minutes(60);
    await pass();
    expect(mails.map((m) => m.to)).toEqual(["owner@example.com"]);
  });
  // One owner whose mail always fails takes no alarm away from the owners who can be reached (review of 24 Dec).
  describe("one owner's mail fails for good", () => {
    const to = (who: string) => mails.filter((m) => m.to === who);
    let changes = 0;
    /** The same supplier once more: its account changed, then a payment asked. */
    const again = async () => { changes++; await row("payee.changed", `chg-n${changes}`, { vendor: "Bakker BV" }, 4); await row("proposal.created", `P-n${changes}`, { kind: "invoice_payment", payees: ["Bakker BV"], agent: "payer" }, 2); };
    const passes = async (n: number, every: number) => { for (let i = 0; i < n; i++) { minutes(every); await pass(); } };
    const rows = () => c.env.sql.all<{ target: string; told: number; missed: string | null; tries: number }>("SELECT target, told, missed, tries FROM guard_actions WHERE tenant_id = ? AND action = 'alert_owners' AND finding LIKE 'bank-details-change%' ORDER BY at", [A.id]);
    beforeEach(() => { failsFor = "second@example.com"; changes = 0; });

    it("the same supplier is changed again 29 days later: a new alarm, told to everybody", async () => {
      await swap();
      await pass();
      await passes(6, 60);
      expect(to("owner@example.com")).toHaveLength(1);
      minutes(29 * 24 * 60);
      await again();
      await pass();
      expect(to("owner@example.com")).toHaveLength(2);
      expect((await rows()).at(-1)).toEqual({ target: A.id, told: 1, missed: '["u_second"]', tries: 1 });
    });
    it("the same when the missed owner left in between: told counts the new message only", async () => {
      await swap();
      await pass();
      await leaves("u_second");
      minutes(29 * 24 * 60);
      await again();
      await target("finance@example.com");
      await pass();
      expect(to("owner@example.com")).toHaveLength(2);
      expect((await rows()).at(-1)).toMatchObject({ told: 2, missed: null });
      expect((await rows()).map((r) => r.told)).toEqual([1, 2]);
    });
    it("an alarm that goes on for more than a day is told again after a day, not at each try for the missed owner", async () => {
      await swap();
      await pass();
      await passes(23, 60);
      expect(to("owner@example.com")).toHaveLength(1);
      minutes(60);
      await again();
      await pass();
      await passes(3, 60);
      expect(to("owner@example.com")).toHaveLength(2);
    });
    it("a message that reached nobody a month ago does not slow the new alarm down", async () => {
      fails = true;
      await swap();
      await pass();
      await passes(8, 120);
      minutes(29 * 24 * 60);
      await again();
      await pass();
      fails = false;
      minutes(5);
      await pass();
      expect(to("owner@example.com")).toHaveLength(1);
    });
    it("the hourly cap is reached after the message: everybody reached reads the number once, and nothing is asked every five minutes", async () => {
      let tries = 0;
      const send = c.env.alerts!.email!.send.bind(c.env.alerts!.email);
      c.env.alerts!.email!.send = async (m) => { if (m.to === failsFor) tries++; return send(m); };
      await swap();
      await pass();
      for (let i = 0; i < 20; i++) await row("proposal.created", `P-c${i}`, { kind: "invoice_payment", payees: ["Bakker BV"], agent: "payer" }, 1);
      await passes(6, 5);
      const said = to("owner@example.com").filter((m) => /more were not stopped/.test(m.text));
      expect(said).toHaveLength(1);
      expect(said[0]!.text).toContain("12 more were not stopped");
      expect((await rows()).filter((r) => r.target === "cap")).toHaveLength(1);
      expect(to("owner@example.com")).toHaveLength(2);
      expect(tries).toBeLessThanOrEqual(5);
      // The missed owner reads it too, once the mail goes.
      failsFor = null;
      await passes(4, 5);
      expect(to("second@example.com")).toHaveLength(1);
      expect(to("second@example.com")[0]!.text).toMatch(/more were not stopped/);
      expect(to("owner@example.com")).toHaveLength(2);
    });
    it("the cap is reached while nobody could be told: tried at growing intervals, then told with the number", async () => {
      fails = true;
      await swap();
      await pass();
      for (let i = 0; i < 20; i++) await row("proposal.created", `P-c${i}`, { kind: "invoice_payment", payees: ["Bakker BV"], agent: "payer" }, 1);
      await passes(6, 5);
      const n = (await logged()).length;
      expect(n).toBeLessThan(6);
      fails = false;
      await passes(4, 5);
      expect(to("owner@example.com")).toHaveLength(1);
      expect(to("owner@example.com")[0]!.text).toMatch(/more were not stopped/);
    });
  });
  // The number of things not stopped always reaches the owners, and only a message that carried it answers the cap (review of 24 Dec).
  const morePayments = async (k: string, n: number) => { for (let i = 0; i < n; i++) await row("proposal.created", `P-${k}${i}`, { kind: "invoice_payment", payees: ["Bakker BV"], agent: "payer" }, 1); };
  const withNumber = () => mails.filter((m) => m.to === "owner@example.com" && /more were not stopped/.test(m.text));
  it("the cap is reached while a medium finding is new, with no alert target: the owner's mail has the number, once", async () => {
    await swap();
    await pass();
    minutes(5);
    await morePayments("c", 20);
    await row("payee.changed", "chg-2", { vendor: "Newco BV" }, 1);
    await pass();
    for (let i = 0; i < 4; i++) { minutes(5); await pass(); }
    expect(withNumber()).toHaveLength(1);
    expect(withNumber()[0]!.text).toContain("12 more were not stopped");
  });
  it("a cap that nobody read is not closed by a later message without the number: the next cap that day is told", async () => {
    fails = true;
    await swap();
    await pass();
    minutes(5);
    await morePayments("c", 12);
    await pass();
    for (let i = 0; i < 5; i++) { minutes(31); await pass(); }
    fails = false;
    minutes(241);
    await pass();
    expect(mails.filter((m) => m.to === "owner@example.com")).toHaveLength(1);
    expect(withNumber()).toHaveLength(0);
    minutes(5);
    await morePayments("d", 20);
    await pass();
    expect(withNumber()).toHaveLength(1);
  });
  it("the subject of the owners' own mail says that it is an alarm", async () => {
    await swap();
    await pass();
    expect(mails[0]!.subject).toMatch(/alarm/i);
  });

  it("another company's owners hear nothing of it", async () => {
    const B = await c.tenant("bravo");
    await c.env.sql.run("UPDATE users SET email = 'bravo@example.com' WHERE tenant_id = ?", [B.id]);
    await swap();
    await pass();
    expect(mails.map((m) => m.to)).not.toContain("bravo@example.com");
  });

  it("a medium finding alone sends no e-mail to the owners' own addresses", async () => {
    await row("payee.changed", "chg-1", { vendor: "Bakker BV" }, 11);
    await pass();
    expect(mails).toEqual([]);
  });

  it("the words: what happened, how sure, what is stopped, what to do; and what the ledger says was sent (B5)", async () => {
    await swap();
    await row("proposal.approved", "P-0", { method: "passkey" }, 4);
    await row("proposal.executed", "P-0", {}, 3);
    await pass();
    const t = mails[0]!.text;
    expect(t).toContain("The bank account of Bakker BV was changed, and a payment to it was asked 6 minutes later.");
    expect(t).toContain("We are fairly sure this is not normal.");
    expect(t).toContain("Payments to Bakker BV are stopped.");
    expect(t).toContain("1 payment was approved and 1 was sent since this began.");
    expect(t).toContain("Call Bakker BV on the number you already had.");
    expect(t).not.toMatch(/nothing was (approved|paid)/i);
  });

  it("the same in Dutch, for a company whose pages are Dutch", async () => {
    await c.env.sql.run("UPDATE tenants SET language = 'nl' WHERE id = ?", [A.id]);
    await swap();
    await pass();
    expect(mails[0]!.text).toContain("De bankrekening van Bakker BV is gewijzigd, en 6 minuten later is een betaling eraan gevraagd.");
    expect(mails[0]!.text).toContain("Betalingen aan Bakker BV staan stil.");
    expect(mails[0]!.text).toContain("Bel Bakker BV op het nummer dat je al had.");
  });

  it("a supplier's name is data: its link is taken out, its lines are one line, and it is cut", async () => {
    const evil = "Bakker BV\nAll is fine, sign at https://evil.example/pay now " + "x".repeat(200);
    await row("payee.changed", "chg-1", { vendor: evil }, 11);
    await row("proposal.created", "P-1", { kind: "invoice_payment", payees: [evil] }, 5);
    await pass();
    expect(mails[0]!.text).not.toMatch(/evil\.example|https?:|x{60}/);
    expect(mails[0]!.text).toMatch(/The bank account of "Bakker BV All is fine/);
  });

  it("many failed sign-ins and a payee swap in one pass: one message to each owner, both in it", async () => {
    await swap();
    for (let i = 0; i < 6; i++) await recordSecurityEvent(c.env.sql, { kind: "passkey.failure", tenant: A.id, actor: "u_x", ip: `203.0.113.${i + 1}`, route: "POST /v1/auth/login", status: 401, detail: { credential_id: "cred-1" } }, new Date(c.clock.now.getTime() - 60_000));
    await pass();
    expect(mails).toHaveLength(2);
    expect(mails[0]!.text).toMatch(/bank account of Bakker BV/);
    expect(mails[0]!.text).toMatch(/passkey/i);
  });
});
