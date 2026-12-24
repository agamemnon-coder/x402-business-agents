// Sentinel tells the owners, and says whether it reached anybody (cloud/src/guard.ts, src/guard/guard.ts, 24 Dec): one
// message lists every finding not told yet, a finding that gets worse is told again, a message that reached nobody is
// written down as that and tried again, and nobody gets the same message twice. No network: a stand-in mail provider.
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { cloudPort, guardCron } from "../cloud/src/guard.js";
import { recordSecurityEvent } from "../cloud/src/securityLog.js";
import { guardPass, type ActionRecord, type AlertResult, type GuardPort } from "../src/guard/guard.js";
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
