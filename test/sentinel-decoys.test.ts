// Decoys must not use up the guard's hour (24 Dec, review of B7; src/guard/plan.ts capActions). A thief who took an
// account asks for many suppliers' bank accounts to be changed, which needs no signature. What stops the money comes
// first: the asked Face ID check (one for a company, outside the cap), the payments that wait and the suppliers they go
// to. Suppliers with no payment, and incidents of medium findings, use at most half of the hour.
import { describe, expect, it } from "vitest";
import { runDetectors } from "../src/guard/detectors.js";
import { guardPass, type ActionRecord, type GuardPort } from "../src/guard/guard.js";
import { playbook } from "../src/guard/plan.js";
import { GuardEvent, GUARD_ACTIONS_PER_HOUR, type GuardAction, type GuardEventIn } from "../src/guard/types.js";

const NOW = new Date("2026-12-24T12:00:00.000Z"), T = "t_alpha";
let n = 0;
const ev = (kind: string, min: number, o: Partial<GuardEventIn> = {}) => GuardEvent.parse({ id: `se_${++n}`, tenant: T, at: new Date(NOW.getTime() - min * 60_000).toISOString(), source: "security_event", kind, ...o });
const decoys = (k: number, min = 50) => Array.from({ length: k }, (_, i) => ev("payee.change_requested", min - i / 10, { payee: `aa-decoy-${String(i).padStart(2, "0")}` }));

function keeping() {
  const rows: ActionRecord[] = [], capped: string[] = [];
  let now = NOW;
  const put = (action: GuardAction, target: string, finding: string, status: "active" | "done") => { rows.push({ id: `r${rows.length}`, action, target, finding, status, at: now.toISOString() }); };
  const port: GuardPort = {
    recent: async () => rows, proposalWaiting: async () => true, proposeEmergencyStop: async () => undefined, pausePayments: async () => "seen",
    holdPayment: async (_t, id, a) => put("hold_payment", id, a.finding, "active"), pauseAgent: async (_t, id, a) => put("pause_agent", id, a.finding, "active"),
    freezePayee: async (_t, id, a) => put("freeze_payee", id, a.finding, "active"), requireStepUp: async (t, a) => put("require_step_up", t, a.finding, "active"),
    openIncident: async (_t, a) => put("open_incident", a.target, a.finding, "done"), alertOwners: async () => ({ told: 1 }),
    log: async (e) => { if (e.kind === "guard.capped") capped.push(`${e.action}:${e.target}`); return "1"; },
  };
  const has = (action: GuardAction, target?: string) => rows.some((r) => r.action === action && (target === undefined || r.target === target));
  const stops = () => rows.filter((r) => ["hold_payment", "pause_agent", "freeze_payee"].includes(r.action));
  return { rows, capped, has, stops, pass: (es: GuardEvent[], minutesLater = 0) => { now = new Date(NOW.getTime() + minutesLater * 60_000); return guardPass(port, es, now); } };
}

describe("a takeover hidden behind decoys", () => {
  it.each([10, 25])("%i decoys and one supplier with a payment: the Face ID check, the hold, the freeze of that supplier and the incident come in the first pass", async (k) => {
    const g = keeping();
    await g.pass([ev("recovery.completed", 60), ...decoys(k), ev("payee.change_requested", 20, { payee: "zz-real" }), ev("proposal.created", 10, { payee: "zz-real", proposal: "P-1" })]);
    expect(g.has("require_step_up")).toBe(true);
    expect(g.has("hold_payment", "P-1")).toBe(true);
    expect(g.has("freeze_payee", "zz-real")).toBe(true);
    expect(g.rows.some((r) => r.action === "open_incident" && r.finding.startsWith("account-takeover"))).toBe(true);
    expect(g.stops().length).toBeLessThanOrEqual(GUARD_ACTIONS_PER_HOUR);
    expect(g.capped.length).toBeGreaterThan(0);
  });
  it("the decoys first, the payment a pass later: it is still held and its supplier frozen", async () => {
    const g = keeping(), es = [ev("recovery.completed", 60), ...decoys(25)];
    await g.pass(es);
    expect(g.has("require_step_up")).toBe(true);
    const later = [...es, ...decoys(25, 40).map((e, i) => ({ ...e, payee: `ab-decoy-${i}` })), ev("payee.change_requested", -1, { payee: "zz-real" }), ev("proposal.created", -2, { payee: "zz-real", proposal: "P-1" })];
    await g.pass(later, 5);
    expect(g.has("hold_payment", "P-1")).toBe(true);
    expect(g.has("freeze_payee", "zz-real")).toBe(true);
  });
  it("twenty payments to one supplier: it is frozen, not only held payment by payment until the hour is full", async () => {
    const g = keeping();
    await g.pass([ev("recovery.completed", 60), ev("payee.change_requested", 20, { payee: "zz-real" }), ...Array.from({ length: 20 }, (_, i) => ev("proposal.created", 10, { payee: "zz-real", proposal: `P-${i}` }))]);
    expect(g.has("freeze_payee", "zz-real")).toBe(true);
    expect(g.stops()).toHaveLength(GUARD_ACTIONS_PER_HOUR);
  });
});

it("changes asked without a takeover open incidents, and those take nothing from the hour of holds and freezes", async () => {
  const g = keeping(), es = decoys(30);
  await g.pass(es);
  expect(g.stops()).toEqual([]);
  expect(g.rows.filter((r) => r.action === "open_incident").length).toBeLessThanOrEqual(GUARD_ACTIONS_PER_HOUR);
  await g.pass([...es, ev("recovery.completed", -1), ev("payee.change_requested", -2, { payee: "zz-real" }), ev("proposal.created", -3, { payee: "zz-real", proposal: "P-1" })], 5);
  for (const [a, t] of [["require_step_up", T], ["hold_payment", "P-1"], ["freeze_payee", "zz-real"]] as const) expect(g.has(a, t), a).toBe(true);
  expect(g.rows.some((r) => r.action === "open_incident" && r.finding.startsWith("account-takeover"))).toBe(true);
});

it("the whole hour still has its end: decoys that each have a payment are capped too, and the check is asked all the same", async () => {
  const g = keeping();
  await g.pass([ev("recovery.completed", 60), ...decoys(25), ...Array.from({ length: 25 }, (_, i) => ev("proposal.created", 10, { payee: `aa-decoy-${String(i).padStart(2, "0")}`, proposal: `P-${i}` }))]);
  expect(g.stops()).toHaveLength(GUARD_ACTIONS_PER_HOUR);
  expect(g.has("require_step_up")).toBe(true);
});

it("the plan's order: the check and a paused agent for the whole company, then money that waits, then the suppliers without a payment, then the incidents", () => {
  const plan = playbook(runDetectors([ev("recovery.completed", 60), ...decoys(3), ev("payee.change_requested", 20, { payee: "zz-real" }), ev("proposal.created", 10, { payee: "zz-real", proposal: "P-1" }), ev("velocity.tripped", 5, { agent: "payer" })], NOW)).filter((a) => a.action !== "alert_owners");
  const actions = plan.map((a) => a.action);
  expect(actions.slice(0, 2)).toEqual(["require_step_up", "pause_agent"]);
  expect(plan.slice(2, 4).map((a) => a.target).sort()).toEqual(["P-1", "zz-real"]);
  expect(actions.lastIndexOf("freeze_payee")).toBeLessThan(actions.indexOf("open_incident"));
});
