// One message a pass about the most serious finding (src/guard/plan.ts playbook), so a finding that is no more serious than
// one told already must still be told, in a pass of its own. Breaks if a told finding keeps every other one of the day quiet.
import { describe, expect, it } from "vitest";
import { guardPass, type ActionRecord, type GuardPort } from "../src/guard/guard.js";
import { toGuardEvent, type GuardEvent } from "../src/guard/types.js";

const T = "t_alpha_company", at = (min: number) => new Date(Date.parse("2026-12-04T09:00:00.000Z") + min * 60_000);
let seq = 0;
const ev = (min: number, x: Record<string, unknown>): GuardEvent => toGuardEvent({ id: `e:${++seq}`, tenant: T, at: at(min).toISOString(), source: "audit", ...x })!;
const anomaly = (min: number, id: string, score = 0.8) => ev(min, { kind: "anomaly.scored", proposal: id, agent: "payer", score });
const swap = (min: number, payee: string, id: string) => [ev(min, { kind: "payee.changed", payee }), ev(min + 1, { kind: "proposal.created", payee, proposal: id })];
/** A book that keeps what the guard did, as both adapters do. */
function book() {
  const rows: ActionRecord[] = [], told: string[] = [];
  let now = at(0);
  const add = (action: ActionRecord["action"], target: string, finding: string, status: ActionRecord["status"]) => { rows.push({ id: `r${rows.length}`, action, target, finding, status, at: now.toISOString(), undone_at: null }); };
  const port: GuardPort = {
    recent: async (_t, since) => rows.filter((r) => r.at >= since || r.status === "active"), proposalWaiting: async () => false,
    holdPayment: async (_t, id, a) => add("hold_payment", id, a.finding, "active"), pauseAgent: async (_t, id, a) => add("pause_agent", id, a.finding, "active"), freezePayee: async (_t, id, a) => add("freeze_payee", id, a.finding, "active"),
    requireStepUp: async (t, a) => add("require_step_up", t, a.finding, "active"), alertOwners: async (_t, a, f) => { told.push(`${f.kind} ${f.severity}`); add("alert_owners", a.target, a.finding, "done"); }, openIncident: async (_t, a) => add("open_incident", a.target, a.finding, "done"),
    proposeEmergencyStop: async () => undefined, pausePayments: async () => "seen", log: async () => "1",
  };
  const pass = async (events: GuardEvent[], min: number) => { now = at(min); const n = told.length; await guardPass(port, events.filter((e) => Date.parse(e.at) <= now.getTime()), now); return told.slice(n); };
  return { pass, told };
}

describe("every serious finding is told, one a pass", () => {
  it("a changed bank account is not kept quiet by a finding as serious that was told before it", async () => {
    const b = book(), events = [anomaly(0, "P-1"), ...swap(30, "molen", "P-2")];
    expect(await b.pass(events, 1)).toEqual(["anomaly-score high"]);
    expect(await b.pass(events, 32)).toEqual(["bank-details-change high"]);
    for (const min of [37, 60, 600]) expect(await b.pass(events, min), `minute ${min}`).toEqual([]); // each once
  });
  it("two at once: the first now, the second in the next pass; never two messages in one", async () => {
    const b = book(), events = [...swap(0, "kade", "P-1"), ...swap(0, "molen", "P-2"), anomaly(0, "P-3")], said: string[][] = [];
    for (let min = 2; min < 30; min += 5) said.push(await b.pass(events, min));
    expect(said.map((s) => s.length)).toEqual([1, 1, 1, 0, 0, 0]); expect(b.told.filter((t) => t.startsWith("bank-details-change"))).toHaveLength(2);
  });
  it("a flood of them: three an hour, none forgotten, and a critical one at once", async () => {
    const b = book(), events = [...Array.from({ length: 4 }, (_, i) => anomaly(0, `P-${i}`)), anomaly(21, "P-99", 0.97)], said: string[] = [];
    for (let min = 2; min < 20; min += 5) said.push(...(await b.pass(events, min)));
    expect(said).toHaveLength(3); expect(await b.pass(events, 22)).toEqual(["anomaly-score critical"]);
    for (let min = 27; min < 400; min += 5) await b.pass(events, min);
    expect(b.told.filter((t) => t === "anomaly-score high")).toHaveLength(4);
  });
  it("a full cap is told once a day, about itself: what it held back is told in its own words, also when it turns critical", async () => {
    const b = book(), high = Array.from({ length: 14 }, (_, i) => anomaly(0, `P-${10 + i}`)), late = [...high, ...high.map((_, i) => anomaly(240, `P-${10 + i}`, 0.97))];
    for (let min = 1; min < 240; min += 5) await b.pass(high, min);
    expect(b.told.filter((t) => t === "anomaly-score medium")).toHaveLength(1); expect(b.told.filter((t) => t === "anomaly-score high").length).toBeGreaterThan(9);
    for (let min = 241; min < 400; min += 5) await b.pass(late, min);
    expect(b.told.filter((t) => t === "anomaly-score critical")).toHaveLength(14);
  });
  it("a finding that turned critical after it was told is told once more", async () => {
    const b = book(), refused = (min: number, n: number) => Array.from({ length: n }, () => ev(min, { kind: "passkey.failure", credential: "c1", source: "security_log" }));
    const early = refused(0, 5), late = [...early, ...refused(10, 15)], first = await b.pass(early, 1), second = await b.pass(late, 11);
    expect(first).toHaveLength(1); expect(first[0]).not.toMatch(/critical/); expect(second).toEqual([first[0]!.replace(/\w+$/, "critical")]);
    expect(await b.pass(late, 12)).toEqual(["signature-burst high"]); // the company's own count, never told
    for (const min of [13, 14, 60]) expect(await b.pass(late, min)).toEqual([]);
  });
  it("what must NOT be told: a lesser finding behind one told already is on the page, not a message", async () => {
    const b = book(), events = [anomaly(0, "P-1"), ev(5, { kind: "webhook.signature_failure", source: "security_log" })];
    expect(await b.pass(events, 1)).toHaveLength(1); for (const min of [6, 11]) expect(await b.pass(events, min)).toEqual([]);
  });
});
