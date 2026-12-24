// The rule for the pattern watch beside Sentinel's detectors, from the code and not from the laboratory: whatever the
// watch says, every stop the detectors' own playbook makes is still made (src/guard/watch/port.ts). Only the message may
// become a line on the page, and never a critical one. Breaks if a stop is lost by the plan, by the hourly cap or by an
// undo; if a finding the watch did not wholly judge ordinary goes without a message; or if a calm stop has no line.
import { describe, expect, it } from "vitest";
import { capActions, playbook, SUPPORT, supportFor, TIGHTENING } from "../src/guard/plan.js";
import { FINDING_KINDS, GUARD_ACTIONS_PER_HOUR, toGuardEvent, type FindingKind, type GuardEvent, type GuardFinding, type GuardSeverity, type PlannedAction } from "../src/guard/types.js";
import { BESIDE_DAYS, NEXT_ALERTS_PER_HOUR, stillStanding, capBeside, isCalm, ofWatch, passBeside, planBeside, recordsForToday, MAY_BE_CALM, WATCH_ACTIONS_PER_HOUR, WATCH_ALERTS_PER_HOUR, type Seen } from "../src/guard/watch/port.js";
import { freshActions, guardPass, type ActionRecord, type GuardPort } from "../src/guard/guard.js";
import { runDetectors } from "../src/guard/detectors.js";
import { rand } from "../scripts/sentinel-lab/rand.js";

const SEVERITIES: readonly GuardSeverity[] = ["low", "medium", "high", "critical"];
const PAYMENTS = Array.from({ length: 30 }, (_, i) => `P-${i}`), AGENTS = ["payer", "treasury"], PAYEES = ["kade", "molen", "front"];
const key = (a: PlannedAction) => `${a.tenant}|${a.action}|${a.target}`, stops = (xs: readonly PlannedAction[]) => xs.filter((a) => a.action !== "alert_owners").map(key);
const finding = (kind: FindingKind, severity: GuardSeverity, subject: GuardFinding["subject"] = {}, id = `${kind}:t_1:x`): GuardFinding => ({ id, kind, tenant: "t_1", severity, at: "2026-12-24T10:00:00.000Z", subject, count: 1, evidence: [], summary: id, synthetic: false });

/** Any set of findings and anything the watch may have made of them, far beyond what the detectors give. */
function draw(n: number): { detected: GuardFinding[]; seen: Seen } {
  const r = rand("beside", n), some = (xs: readonly string[], p: number) => xs.filter(() => r.chance(p));
  const make = (id: string, kinds: readonly FindingKind[], sev: readonly GuardSeverity[]): GuardFinding => ({ ...finding(r.pick(kinds), r.pick(sev), {}, id), subject: { ...(r.chance(0.7) ? { proposals: some(PAYMENTS, 0.15) } : {}), ...(r.chance(0.5) ? { agent: r.pick(AGENTS) } : {}), ...(r.chance(0.5) ? { payee: r.pick(PAYEES) } : {}) }, ...(r.chance(0.1) ? { unfrozen: true as const } : {}), synthetic: r.chance(0.05) });
  const detected = Array.from({ length: r.int(0, 7) }, (_, i) => make(`d${i}`, FINDING_KINDS, SEVERITIES));
  const findings = Array.from({ length: r.int(0, 7) }, (_, i) => make(`anomaly-score:t_1:watch:${i}`, ["anomaly-score", "new-payee", "bank-details-change"], ["medium", "high"]));
  return { detected, seen: { findings, ordinary: new Set(some(PAYMENTS, 0.8)), whole: r.chance(0.9) } };
}
const DRAWS = Array.from({ length: 3000 }, (_, n) => draw(n));

describe("every stop of the detectors stays", () => {
  it("the plan holds the detectors' own playbook, whole and in its order, whatever the watch says", () => {
    for (const { detected, seen } of DRAWS) for (const s of [seen, null]) expect(planBeside(detected, s).today).toEqual(playbook(detected).filter((a) => a.action !== "alert_owners"));
  });
  it("under the hourly cap too: what would have run without the watch runs with it, however much the watch adds", () => {
    let capped = 0, added = 0;
    for (const [n, { detected, seen }] of DRAWS.entries()) {
      const done = { today: n % (GUARD_ACTIONS_PER_HOUR + 2), watch: n % (WATCH_ACTIONS_PER_HOUR + 2) }, alone = capActions(playbook(detected), done.today), both = capBeside(planBeside(detected, seen), done), run = new Set(stops(both.run));
      for (const k of stops(alone.run)) if (!run.has(k)) throw new Error(`draw ${n}: ${k} was lost`);
      expect(run.size).toBe(stops(both.run).length); // none twice
      if (alone.capped.length) { capped++; expect(both.run.some((a) => a.action === "alert_owners")).toBe(true); }
      if (run.size > stops(alone.run).length) added++;
    }
    expect(capped).toBeGreaterThan(100); expect(added).toBeGreaterThan(100);
  });
  it("the watch's own actions stay under their own cap", () => {
    const many = Array.from({ length: 30 }, (_, i) => finding("anomaly-score", "high", { proposals: [`P-${i}`] }, `anomaly-score:t_1:watch:P-${i}`));
    expect(stops(capBeside(planBeside([], { findings: many, ordinary: new Set(), whole: true }), { today: 0, watch: 4 }).run)).toHaveLength(WATCH_ACTIONS_PER_HOUR - 4);
  });
  it("what a person undid of the watch's does not answer the detectors; what they undid of the detectors' does", () => {
    const rec = (finding: string, status: string) => ({ finding, status });
    const mine = rec("anomaly-score:t_1:watch:P-1", "undone"), standing = rec("new-payee:t_1:watch:P-2", "active"), theirs = rec("anomaly-score:t_1:agent:payer", "undone");
    expect(recordsForToday([mine, standing, theirs])).toEqual([standing, theirs]);
    expect([mine, standing, theirs].map(ofWatch)).toEqual([true, true, false]);
  });
  it("no action the watch supports lifts, pays or approves", () => { expect(Object.keys(SUPPORT).sort()).toEqual(["alert_owners", "freeze_payee", "hold_payment", "open_incident", "pause_agent", "require_step_up"]); });
});

describe("only the message may become calm", () => {
  const seen = (o: Partial<Seen> = {}): Seen => ({ findings: [], ordinary: new Set(["P-1", "P-2"]), whole: true, ...o });
  const hold = (o: Partial<GuardFinding> = {}, proposals: string[] = ["P-1"]) => ({ ...finding("anomaly-score", "high", { proposals, agent: "payer" }), ...o });
  it("a finding whose every payment the watch saw and found ordinary: same stops, no message, one line in plain words", () => {
    const p = planBeside([hold()], seen());
    expect(stops(p.today)).toEqual(stops(playbook([hold()]))); expect(p.alert).toEqual([]);
    expect(p.calm).toEqual([{ finding: "anomaly-score:t_1:x", proposals: ["P-1"], agents: ["payer"], payees: [], nl: "Purser heeft de agent gepauzeerd. Het lijkt gewoon. Laat het doorgaan.", en: "Purser paused the agent. It looks ordinary. Let it go on." }]);
  });
  it("in every other case the message goes", () => {
    const twenty = Array.from({ length: 20 }, (_, i) => `P-${i}`);
    for (const [f, s] of [
      [hold({ severity: "critical" }), seen()], [hold({}, ["P-1", "P-9"]), seen()], [hold({}, []), seen()], [hold({ unfrozen: true }), seen()],
      [hold({}, twenty), seen({ ordinary: new Set(twenty) })], [hold({ kind: "injection-campaign" }), seen()], [hold({ kind: "bank-details-change" }), seen()], [finding("bank-details-change", "medium", { payee: "kade" }), seen()], [hold(), seen({ whole: false })], [hold(), null],
    ] as [GuardFinding, Seen | null][]) { expect(isCalm(f, s)).toBe(false); expect(planBeside([f], s).alert).toHaveLength(1); }
  });
  it("never a critical finding, nor a kind the watch does not judge, over all draws; and a loud one beside a calm one is told", () => {
    for (const { detected, seen: s } of DRAWS) {
      for (const f of detected) if (isCalm(f, s)) expect(f.severity !== "critical" && MAY_BE_CALM.has(f.kind)).toBe(true);
      const p = planBeside(detected, s), loud = detected.some((f) => !f.synthetic && f.severity !== "low" && !isCalm(f, s));
      if (loud) expect(p.alert.length).toBeGreaterThan(0);
      for (const a of p.alert) expect(detected.some((f) => f.id === a.finding && !isCalm(f, s))).toBe(true); // about the detectors' own, never the watch's in its place
      for (const f of detected.filter((x) => isCalm(x, s))) if (p.today.some((a) => a.finding === f.id && a.action !== "open_incident")) expect(p.calm.some((l) => l.finding === f.id)).toBe(true);
    }
    expect(planBeside([hold(), finding("payment-refusals", "medium")], seen()).alert[0]!.finding).toBe("payment-refusals:t_1:x");
  });
  it("every finding of the watch is told, each apart, and none in the place of the detectors'", () => {
    const w = (n: number, severity: GuardSeverity) => finding("anomaly-score", severity, { proposals: [`P-${n}`] }, `anomaly-score:t_1:watch:P-${n}`), p = planBeside([finding("payment-refusals", "medium")], seen({ findings: [w(3, "high"), w(4, "medium")] }));
    expect(p.alert.map((a) => a.finding)).toEqual(["payment-refusals:t_1:x"]);
    expect(p.watchAlert.map((a) => a.finding)).toEqual(["anomaly-score:t_1:watch:P-3", "anomaly-score:t_1:watch:P-4"]);
    expect(capBeside(p, { today: 0, watch: 0 }).run.filter((a) => a.action === "alert_owners")).toHaveLength(3);
  });
});

// Pass after pass: the guard as it is (src/guard/guard.ts guardPass), and beside it the same with the watch.
const HOUR = 3_600_000, T0 = Date.parse("2026-12-21T08:00:00.000Z"), iso = (t: number) => new Date(t).toISOString();
/** What Purser Cloud keeps: one row per action, with its own time of undoing. */
class Book {
  rows: (ActionRecord & { undone_at: string | null })[] = [];
  add(a: PlannedAction, at: string) { this.rows.push({ id: `r${this.rows.length}`, action: a.action, target: a.target, finding: a.finding, at, status: TIGHTENING.has(a.action) && a.action !== "open_incident" ? "active" : "done", undone_at: null }); }
  recent(since: string) { return this.rows.filter((r) => r.at >= since || r.status === "active" || (r.undone_at ?? "") >= since); }
  lift(k: string, at: string) { for (const r of this.rows) if (r.status === "active" && `${r.action}|${r.target}` === k) { r.status = "undone"; r.undone_at = at; } }
  stands() { return new Set(this.rows.filter((r) => r.status === "active").map((r) => `${r.action}|${r.target}`)); }
  critical = new Set<string>();
  told() { return new Set(this.rows.filter((r) => r.action === "alert_owners").map((r) => r.finding)); }
}
const portOf = (b: Book, now: () => string): GuardPort => {
  const put = async (_t: string, _x: unknown, a: PlannedAction) => { b.add(a, now()); };
  return { recent: async (_t, since) => b.recent(since), proposalWaiting: async () => true, holdPayment: put, pauseAgent: put, freezePayee: put, requireStepUp: async (_t, a) => b.add(a, now()), alertOwners: async (_t, a, f) => { b.add(a, now()); if (f.severity === "critical") b.critical.add(f.id); }, openIncident: async (_t, a) => b.add(a, now()), proposeEmergencyStop: async () => undefined, pausePayments: async () => "unavailable", log: async () => "0" };
};
/** guardPass's own filter (src/guard/guard.ts). */
const freshAt = (now: number, events: readonly GuardEvent[]) => (planned: readonly PlannedAction[], records: readonly ActionRecord[], findings: readonly GuardFinding[]): PlannedAction[] => freshActions(planned, records, findings, events, new Date(now)).fresh;

/** Two days of a made-up company, a pass every twenty minutes, a person who lifts things now and then. */
async function days(n: number, mode: "nothing" | "watch"): Promise<{ compare: { t: number; alone: Set<string>; beside: Set<string> }[]; alone: Book; beside: Book; calm: Set<string>; back: number }> {
  const r = rand("beside-days", n), alone = new Book(), beside = new Book(), events: GuardEvent[] = [], compare: { t: number; alone: Set<string>; beside: Set<string> }[] = [], calm = new Set<string>(), watched: GuardFinding[] = [], ordinary = new Set<string>();
  let k = 0, back = 0; const liftedOnlyThere = new Set<string>();
  const ev = (at: number, kind: string, more: Record<string, unknown>) => events.push(toGuardEvent({ id: `e${String(k++).padStart(4, "0")}`, tenant: "t_1", at: iso(at), source: "audit", kind, ...more })!);
  for (let step = 1; step <= 144; step++) {
    const now = T0 + step * HOUR / 3, at = now - r.int(1, 1100) * 1000;
    if (r.chance(0.16)) {
      const proposal = `P-${r.int(1, 14)}`, agent = r.pick(AGENTS), payee = r.pick(PAYEES), what = r.int(0, 3);
      if (what === 0) { ev(at, "payment.anomaly_held", { proposal, agent }); ev(at, "anomaly.scored", { proposal, agent, score: r.pick([0.4, 0.7, 0.95]) }); }
      if (what === 1) { ev(at, "payee.added", { payee }); ev(at + 500, "proposal.created", { proposal, payee, agent }); }
      if (what === 2) { ev(at, "payee.changed", { payee }); ev(at + 500, "proposal.created", { proposal, payee, agent }); }
      if (what === 3) ev(at, "transfer.refused", { proposal, agent });
      if (r.chance(0.5)) ordinary.add(proposal);
    }
    if (r.chance(0.12)) { const p = `P-${r.int(1, 14)}`, payee = r.pick(PAYEES), kind = r.pick(["anomaly-score", "new-payee"] as const); watched.push({ ...finding(kind, r.pick(["medium", "high"] as const), { proposals: [p], ...(kind === "new-payee" ? { payee } : {}) }, `${kind}:t_1:watch:${p}-${step}`), at: iso(at) }); }
    events.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));
    const day = events.filter((e) => Date.parse(e.at) >= now - 24 * HOUR && Date.parse(e.at) <= now), when = new Date(now);
    await guardPass(portOf(alone, () => iso(now)), day, when);
    const detected = runDetectors(day, when).filter((f) => !f.synthetic), seen: Seen | null = mode === "nothing" ? null : { findings: watched.filter((f) => Date.parse(f.at) > now - 24 * HOUR), ordinary, whole: true };
    const p = passBeside({ tenant: "t_1", detected, seen, recent: beside.recent(iso(now - BESIDE_DAYS * 24 * HOUR)), fresh: freshAt(now, day), now: when });
    for (const a of p.run) {
      if (!supportFor(a.action, a.target, "t_1", [...detected, ...(seen?.findings ?? []), ...p.own], a.finding)) throw new Error(`no support for ${a.action} ${a.finding}`);
      beside.add(a, iso(now));
      if (a.action === "alert_owners" && detected.some((f) => f.id === a.finding && f.severity === "critical")) beside.critical.add(a.finding);
      if (!ofWatch(a) && liftedOnlyThere.delete(`${a.action}|${a.target}`)) back++;
    }
    const stands = beside.stands();
    for (const f of detected) if (!isCalm(f, seen)) calm.delete(f.id); // calm once, loud later: it must be told after all
    for (const l of p.calm) { calm.add(l.finding); for (const x of l.proposals) expect(stands.has(`hold_payment|${x}`)).toBe(true); for (const x of l.agents) expect(stands.has(`pause_agent|${x}`)).toBe(true); }
    compare.push({ t: step, alone: alone.stands(), beside: stands });
    if (r.chance(0.2) && stands.size) { const x = r.pick([...stands].sort()); if (!alone.stands().has(x)) liftedOnlyThere.add(x); alone.lift(x, iso(now + 1000)); beside.lift(x, iso(now + 1000)); }
  }
  return { compare, alone, beside, calm, back };
}

describe("pass after pass, against guardPass itself", () => {
  const RUNS = Array.from({ length: 40 }, (_, n) => n);
  const now = Date.parse("2026-12-24T10:15:00.000Z"), hold = finding("anomaly-score", "high", { proposals: ["P-1"] }), acts = (recent: ActionRecord[]) => passBeside({ tenant: "t_1", detected: [hold], seen: { findings: [], ordinary: new Set(), whole: true }, recent, fresh: freshAt(now, []), now: new Date(now) }).run.map((a) => `${a.action}|${a.target}`);
  const rec = (n: number, o: Partial<ActionRecord>): ActionRecord => ({ id: `r${n}`, action: "hold_payment", target: `P-${n}`, finding: `anomaly-score:t_1:watch:P-${n}`, status: "active", at: "2026-12-24T10:05:00.000Z", ...o });
  it("the detectors' finding grows serious after a person lifted the watch's hold on the same payment: their hold still comes", () => {
    const lifted = { status: "undone" as const, undone_at: "2026-12-24T10:10:00.000Z" };
    expect(acts([rec(1, lifted)])).toContain("hold_payment|P-1");
    expect(acts([rec(1, { ...lifted, finding: hold.id })])).not.toContain("hold_payment|P-1"); // their own, lifted: answered, as today
  });
  it("a critical finding that was told when it was less is told once more, and not for ever", () => {
    const f = { ...finding("bank-details-change", "critical", { payee: "kade", proposals: ["P-7"] }), at: "2026-12-24T10:12:00.000Z" }, was = (n: number, at: string) => rec(n, { action: "alert_owners", target: "t_1", finding: f.id, status: "done", at });
    const told = (recent: ActionRecord[]) => passBeside({ tenant: "t_1", detected: [f], seen: { findings: [], ordinary: new Set(), whole: true }, recent, fresh: freshAt(now, []), now: new Date(now) }).run.filter((a) => a.action === "alert_owners").length;
    expect([told([]), told([was(1, "2026-12-24T09:30:00.000Z")]), told([was(1, "2026-12-24T10:13:00.000Z")]), told([was(1, "2026-12-24T09:30:00.000Z"), was(2, "2026-12-24T10:05:00.000Z")])]).toEqual([1, 1, 0, 0]);
  });
  it("a calm stop that still stands the next working morning is told, once, all of them in one message, and that message can stop nothing", () => {
    const fri = "2026-12-18T14:00:00.000Z", stop = (n: number, o: Partial<ActionRecord> = {}) => rec(n, { finding: `anomaly-score:t_1:proposal:P-${n}`, at: fri, ...o }), pause = stop(3, { action: "pause_agent", target: "payer" }), at = (iso: string, rs: ActionRecord[]) => stillStanding("t_1", rs, new Date(iso)), mon = "2026-12-21T07:00:00.000Z";
    expect(at("2026-12-18T23:00:00.000Z", [stop(1), pause])).toBeNull(); expect(at("2026-12-20T12:00:00.000Z", [stop(1), pause])).toBeNull(); expect(at("2026-12-21T06:55:00.000Z", [stop(1), pause])).toBeNull();
    const f = at(mon, [stop(1), stop(2), pause])!;
    expect(f.summary).toBe("Purser stopped this and it still stands: agent payer; payments P-1, P-2. You had no message about it yet. Until you let it go on, nothing of it is paid.");
    expect(playbook([f]).map((a) => a.action).sort()).toEqual(["alert_owners", "open_incident"]);
    for (const a of ["hold_payment", "pause_agent", "freeze_payee", "require_step_up"] as const) for (const x of ["P-1", "payer", "t_1"]) expect(supportFor(a, x, "t_1", [f])).toBeNull();
    // Without any finding left in the guard's day: from the records alone, and not again the next pass or the next day.
    const book = new Book(); book.rows.push({ ...stop(1), undone_at: null }, { ...pause, undone_at: null });
    const go = (iso: string) => { const r = passBeside({ tenant: "t_1", detected: [], seen: null, recent: book.recent("2026-12-07"), fresh: freshAt(Date.parse(iso), []), now: new Date(iso) }); for (const a of r.run) book.add(a, iso); return r.run.map((a) => a.action); };
    expect([go("2026-12-20T09:00:00.000Z"), go(mon), go("2026-12-21T07:05:00.000Z"), go("2026-12-22T07:00:00.000Z")]).toEqual([[], ["alert_owners"], [], []]);
    // A new stop after it is told the morning after that; over Christmas, the first working day.
    book.rows.push({ ...stop(4, { at: "2026-12-24T12:00:00.000Z" }), undone_at: null });
    expect([go("2026-12-25T07:00:00.000Z"), go("2026-12-26T07:00:00.000Z"), go("2026-12-28T07:00:00.000Z"), go("2026-12-29T07:00:00.000Z")]).toEqual([[], [], ["alert_owners"], []]);
  });
  it("no such message for what a person lifted, what was told, or what is no stop", () => {
    const mon = new Date("2026-12-21T07:00:00.000Z"), stop = (o: Partial<ActionRecord> = {}) => rec(1, { finding: "anomaly-score:t_1:proposal:P-1", at: "2026-12-18T14:00:00.000Z", ...o }), told = (at: string, finding = "anomaly-score:t_1:proposal:P-1") => rec(9, { action: "alert_owners", target: "t_1", status: "done", finding, at });
    for (const rs of [[stop({ status: "undone", undone_at: "2026-12-19T09:00:00.000Z" })], [stop(), told("2026-12-18T14:00:01.000Z")], [stop(), told("2026-12-18T09:00:00.000Z")], [stop({ action: "open_incident", status: "done" })], [stop({ at: "2026-11-02T09:00:00.000Z" })]] as ActionRecord[][]) expect(stillStanding("t_1", rs, mon)).toBeNull();
    // Whatever else stands untold: the watch's own, a payee frozen in the engine alone.
    for (const finding of ["anomaly-score:t_1:watch:P-1", "account-takeover:t_1:x", "engine-frozen"]) expect(stillStanding("t_1", [stop({ finding })], mon)).not.toBeNull();
    expect(stillStanding("t_1", [stop(), told("2026-12-10T09:00:00.000Z")], mon)).not.toBeNull(); // told of an earlier time, not of this one
    expect(stillStanding("t_1", [stop(), told("2026-12-18T15:00:00.000Z", "payment-refusals:t_1:x")], mon)).not.toBeNull();
  });
  it("a flood of findings of the watch leaves room for the detectors' message: a few an hour, the serious first, none forgotten", () => {
    const many = Array.from({ length: 12 }, (_, i) => finding("anomaly-score", i === 9 ? "high" : "medium", { proposals: [`P-${i}`] }, `anomaly-score:t_1:watch:P-${i}`)), book = new Book(), hourly: number[] = [];
    for (let i = 0; i < 12 * 6; i++) {
      const t = now + i * 300_000, r = passBeside({ tenant: "t_1", detected: i === 6 ? [finding("tamper-alarm", "critical")] : [], seen: { findings: many, ordinary: new Set(), whole: true }, recent: book.recent(iso(t - 24 * HOUR)), fresh: freshAt(t, []), now: new Date(t) });
      for (const a of r.run) book.add(a, iso(t));
      const alerts = r.run.filter((a) => a.action === "alert_owners");
      if (i === 0) { expect(alerts).toHaveLength(1); expect(alerts[0]!.finding).toBe("anomaly-score:t_1:watch:P-9"); expect(alerts[0]!.why).toContain("And 11 more"); }
      if (i === 6) expect(alerts.map((a) => a.finding)).toEqual(["tamper-alarm:t_1:x"]);
      hourly.push(book.rows.filter((x) => x.action === "alert_owners" && ofWatch(x) && Date.parse(x.at) > t - HOUR).length);
    }
    expect(Math.max(...hourly)).toBe(WATCH_ALERTS_PER_HOUR); expect([...book.told()].filter((f) => ofWatch({ finding: f }))).toHaveLength(12);
  });
  it("a message recorded as failed goes again after an hour: a critical one, and the morning's", () => {
    const f = { ...finding("bank-details-change", "critical", { payee: "kade" }), at: "2026-12-24T09:20:00.000Z" }, alert = (n: number, id: string, at: string, status: string) => rec(n, { action: "alert_owners", target: "t_1", finding: id, at, status: status as "done" });
    const says = (detected: GuardFinding[], recent: ActionRecord[], at: string) => { const t = Date.parse(at); return passBeside({ tenant: "t_1", detected, seen: { findings: [], ordinary: new Set(), whole: true }, recent, fresh: freshAt(t, []), now: new Date(t) }).run.filter((a) => a.action === "alert_owners").length; };
    const rows = [alert(1, f.id, "2026-12-24T09:00:00.000Z", "done"), alert(2, f.id, "2026-12-24T09:30:00.000Z", "failed")];
    expect([says([f], rows, "2026-12-24T09:35:00.000Z"), says([f], rows, "2026-12-24T10:35:00.000Z"), says([f], rows.map((r) => ({ ...r, status: "done" as const })), "2026-12-24T10:35:00.000Z")]).toEqual([0, 1, 0]);
    const stood = [rec(3, { finding: "anomaly-score:t_1:proposal:P-3", at: "2026-12-17T09:00:00.000Z" }), alert(4, "anomaly-score:t_1:morning:2026-12-18", "2026-12-18T07:00:00.000Z", "failed")];
    expect([says([], stood, "2026-12-18T07:05:00.000Z"), says([], stood, "2026-12-18T08:05:00.000Z")]).toEqual([0, 1]);
  });
  it("many serious findings of the detectors': a few further messages an hour, and a critical one at once", () => {
    const many = Array.from({ length: 12 }, (_, i) => finding("new-payee", "high", { payee: `p${i}` }, `new-payee:t_1:payee:p${String(i).padStart(2, "0")}`)), book = new Book(), said: string[][] = [];
    for (let i = 0; i < 12 * 5; i++) {
      const t = now + i * 300_000, r = passBeside({ tenant: "t_1", detected: [...many, ...(i === 11 ? [finding("tamper-alarm", "critical")] : [])], seen: { findings: [], ordinary: new Set(), whole: true }, recent: book.recent(iso(t - 24 * HOUR)), fresh: freshAt(t, []), now: new Date(t) });
      for (const a of r.run) book.add(a, iso(t));
      said.push(r.run.filter((a) => a.action === "alert_owners" && !a.finding.includes(":capped:")).map((a) => a.finding));
    }
    expect(said.slice(0, 11).flat()).toHaveLength(NEXT_ALERTS_PER_HOUR); expect(said[11]).toEqual(["tamper-alarm:t_1:x"]); expect([...book.told()].filter((f) => f.startsWith("new-payee"))).toHaveLength(12);
  });
  it("the message that the cap is full is about itself, once a day; a finding is told in its own words, also when it turns critical", () => {
    const many = (severity: GuardSeverity, at: string) => Array.from({ length: 12 }, (_, i) => ({ ...finding("anomaly-score", severity, { proposals: [`P-${10 + i}`] }, `anomaly-score:t_1:proposal:P-${10 + i}`), at })), ids = many("high", iso(now)).map((f) => f.subject.proposals![0]!), book = new Book();
    const go = (i: number, detected: GuardFinding[]) => { const t = now + i * 300_000, r = passBeside({ tenant: "t_1", detected, seen: { findings: [], ordinary: new Set(ids), whole: true }, recent: book.recent(iso(t - 24 * HOUR)), fresh: freshAt(t, []), now: new Date(t) }); for (const a of r.run) { expect(supportFor(a.action, a.target, "t_1", [...detected, ...r.own], a.finding)).not.toBeNull(); book.add(a, iso(t)); } return r.run.filter((a) => a.action === "alert_owners").map((a) => a.finding); };
    const first = Array.from({ length: 5 }, (_, i) => go(i, many("high", iso(now)))).flat();
    expect(first).toEqual(["anomaly-score:t_1:capped:2026-12-24"]); // the cap's, once
    const later = Array.from({ length: 14 }, (_, i) => go(5 + i, many("critical", iso(now + 5 * 300_000)))).flat();
    expect(later.sort()).toEqual(many("critical", "").map((f) => f.id).sort());
  });
  it("an hour in which the watch used its whole cap, or more, takes nothing from the detectors'", () => {
    const busy = Array.from({ length: GUARD_ACTIONS_PER_HOUR + 5 }, (_, i) => rec(i + 2, {}));
    expect(acts(busy)).toContain("hold_payment|P-1");
    expect(acts(busy.map((r) => ({ ...r, finding: "anomaly-score:t_1:agent:payer" })))).not.toContain("hold_payment|P-1");
  });
  it("without the watch it does what guardPass does, record for record", async () => {
    let records = 0;
    for (const n of RUNS) { const d = await days(n, "nothing"), rows = (b: Book) => b.rows.filter((x) => !x.finding.includes(":morning:")).map((x) => `${x.at} ${x.action} ${x.target} ${x.finding} ${x.status}`).sort(); expect(rows(d.beside)).toEqual(rows(d.alone)); records += d.alone.rows.length; }
    expect(records).toBeGreaterThan(400);
  }, 60_000);
  it("with it, whatever stands without the watch stands, after every pass and every undo; what was told is told or stands calmly on the page", async () => {
    let more = 0, held = 0, calm = 0, back = 0, mornings = 0;
    for (const n of RUNS) {
      const d = await days(n, "watch"), told = d.beside.told();
      for (const c of d.compare) { for (const x of c.alone) if (!c.beside.has(x)) throw new Error(`run ${n}, pass ${c.t}: ${x} does not stand with the watch`); held += c.alone.size; more += c.beside.size - c.alone.size; }
      for (const f of d.alone.told()) if (!told.has(f) && !d.calm.has(f)) throw new Error(`run ${n}: nobody hears of ${f}`);
      // At the end every stop of the detectors that stood at its next morning was told, by its own message or by the morning's.
      const end = T0 + 48 * HOUR; if (stillStanding("t_1", d.beside.recent(iso(end - BESIDE_DAYS * 24 * HOUR)), new Date(end))) throw new Error(`run ${n}: a calm stop still stands, and nobody was told in the morning`);
      mornings += [...told].filter((f) => f.includes(":morning:")).length;
      for (const f of d.alone.critical) if (!d.beside.critical.has(f)) throw new Error(`run ${n}: ${f} was critical, and not told as such`);
      calm += d.calm.size; back += d.back;
    }
    // The runs reach what they are about: stops of both, calm lines, and a stop of the detectors after a person lifted the watch's.
    expect(held).toBeGreaterThan(500); expect(more).toBeGreaterThan(500); expect(calm).toBeGreaterThan(5); expect(back).toBeGreaterThan(5); expect(mornings).toBeGreaterThan(5);
  }, 60_000);
});
