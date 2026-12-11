// Sentinel Guard upgrade (11 Dec): three patterns the detectors did not see.
//   - account takeover: an owner recovery, or an approval key added or removed, then within a day a payee's bank details
//     changed or a new payee, and payments to it: a stolen account turning into a payout;
//   - alert silencing: an alert target or chat hook removed, then within a day a payee change: the owners muted before a
//     payee swap;
//   - tamper alarms: the audit chain's tamper alarm (critical) and the engine's checkpoints started afresh (high).
// Breaks if any of these goes unseen, if a recovery with nothing after it is more than low, if the finding cannot hold
// the payments and freeze the payee, or if one company's events make another's finding.
import { describe, expect, it } from "vitest";
import { runDetectors } from "../src/guard/detectors.js";
import { STOP_SUPPORT, supportFor } from "../src/guard/plan.js";
import { GuardEvent } from "../src/guard/types.js";

let n = 0;
const ev = (kind: string, at: string, o: { tenant?: string; payee?: string; proposal?: string } = {}) =>
  GuardEvent.parse({ id: `se_${++n}`, tenant: o.tenant ?? "t_alpha", at, source: "security_event", kind, ...(o.payee ? { payee: o.payee } : {}), ...(o.proposal ? { proposal: o.proposal } : {}) });
const NOW = new Date("2026-12-11T18:00:00Z");
const of = (kind: string, es: GuardEvent[]) => runDetectors(es, NOW).filter((f) => f.kind === kind);

describe("account takeover", () => {
  it("a recovery, then a bank change and a payment to that payee within a day, is critical; holds the payment, freezes the payee, steps up", () => {
    const es = [ev("recovery.completed", "2026-12-11T09:00:00.000Z"), ev("payee.changed", "2026-12-11T10:00:00.000Z", { payee: "bergtex" }), ev("proposal.created", "2026-12-11T11:00:00.000Z", { payee: "bergtex", proposal: "P-0091" })];
    const [f] = of("account-takeover", es);
    expect(f).toMatchObject({ severity: "critical", subject: { payee: "bergtex", proposals: ["P-0091"] } });
    expect(supportFor("hold_payment", "P-0091", "t_alpha", [f!])).not.toBeNull();
    expect(supportFor("freeze_payee", "bergtex", "t_alpha", [f!])).not.toBeNull();
    expect(supportFor("require_step_up", "t_alpha", "t_alpha", [f!])).not.toBeNull();
  });

  it("a new approval key then a new payee is high; a recovery with nothing after it is low; one more than a day before is no link", () => {
    expect(of("account-takeover", [ev("approval_key.added", "2026-12-11T09:00:00.000Z"), ev("payee.added", "2026-12-11T09:30:00.000Z", { payee: "newco" })])[0]).toMatchObject({ severity: "high" });
    expect(of("account-takeover", [ev("recovery.completed", "2026-12-11T09:00:00.000Z")])[0]).toMatchObject({ severity: "low" });
    expect(of("account-takeover", [ev("recovery.completed", "2026-12-09T09:00:00.000Z"), ev("payee.changed", "2026-12-11T10:00:00.000Z", { payee: "bergtex" })])[0]).toMatchObject({ severity: "low" });
  });

  it("another company's recovery does not link to this company's payee change", () => {
    const es = [ev("recovery.completed", "2026-12-11T09:00:00.000Z", { tenant: "t_beta" }), ev("payee.changed", "2026-12-11T10:00:00.000Z", { payee: "bergtex" })];
    expect(of("account-takeover", es).filter((f) => f.tenant === "t_alpha")).toEqual([]);
  });
});

describe("alert silencing", () => {
  it("an alert target removed, then a payee's bank details changed within a day, is high; with a payment to it, critical", () => {
    const base = [ev("alert.target_removed", "2026-12-11T08:00:00.000Z"), ev("payee.changed", "2026-12-11T08:30:00.000Z", { payee: "bergtex" })];
    expect(of("alert-silencing", base)[0]).toMatchObject({ severity: "high", subject: { payee: "bergtex" } });
    const paid = [...base, ev("proposal.created", "2026-12-11T09:00:00.000Z", { payee: "bergtex", proposal: "P-0092" })];
    const [f] = of("alert-silencing", paid);
    expect(f).toMatchObject({ severity: "critical" });
    expect(supportFor("hold_payment", "P-0092", "t_alpha", [f!])).not.toBeNull();
  });

  it("a chat hook removed with nothing after it is medium (the owners are told)", () => {
    expect(of("alert-silencing", [ev("chat_hook.removed", "2026-12-11T08:00:00.000Z")])[0]).toMatchObject({ severity: "medium" });
  });
});

describe("tamper alarms", () => {
  it("the audit chain's tamper alarm is critical and may lead to proposing the stop; checkpoints started afresh are high", () => {
    const [t] = of("tamper-alarm", [ev("tamper.alarm", "2026-12-11T08:00:00.000Z")]);
    expect(t).toMatchObject({ severity: "critical" });
    expect(STOP_SUPPORT.kinds).toContain("tamper-alarm");
    expect(of("tamper-alarm", [ev("audit.checkpoint_reset", "2026-12-11T08:00:00.000Z")])[0]).toMatchObject({ severity: "high" });
  });
});
