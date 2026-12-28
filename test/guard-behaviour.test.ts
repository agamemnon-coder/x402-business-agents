// How a company's people, keys and agents normally act, and what is far outside it (P20-010, X-PLAN-050, 25 Dec 2026):
// src/guard/behaviour.ts, cloud/src/guardBaselines.ts. The refusals first: too little history is not judged, one
// difference is nothing, a person's signature is never held, nothing about a person goes to a model, one company's
// habits are never another's. Then what is found, and the attacks of the red team's records that had no rule.
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { activeRestrictions, guardCron, guardGate, guardView, undoGuard } from "../cloud/src/guard.js";
import { baselinesOf, pruneBaselines } from "../cloud/src/guardBaselines.js";
import { fourLines } from "../cloud/src/guardWords.js";
import { eraseUser, exportExtraRows, personalDataOf } from "../cloud/src/privacy.js";
import { securityKindOf } from "../cloud/src/securityAudit.js";
import { recordSecurityEvent } from "../cloud/src/securityLog.js";
import { seedTreasury } from "../src/agents/euroBill.js";
import { ingestDocument } from "../src/ap/inbox.js";
import type { Asker } from "../src/ap/read.js";
import { audit } from "../src/audit/log.js";
import { openDb } from "../src/db/open.js";
import { AMOUNT_CLASSES, amountClass, BASELINE_DAYS, known, makeBaselines, MIN_ACTIVE_DAYS, MIN_SPAN_DAYS, oddities, readBaseline, unusual, type ActIn } from "../src/guard/behaviour.js";
import { runDetectors } from "../src/guard/detectors.js";
import { auditRowEvents, securityLogEvent } from "../src/guard/events.js";
import { playbook, supportFor } from "../src/guard/plan.js";
import { runnerBaselines, runnerEvents, runnerGuardPass } from "../src/guard/runner.js";
import { triage } from "../src/guard/triage.js";
import { toGuardEvent, type GuardEvent, type GuardFinding } from "../src/guard/types.js";
import { noteRefusedTry } from "../src/guard/refusedTries.js";
import { authorize, expirePrincipal, principal, revokePrincipal } from "../src/policy/principals.js";
import { toolRefusal } from "../src/policy/principals.js";
import { FakeAuthenticator } from "../src/redteam/authenticator.js";
import { FakeAirwallex } from "./fakes/airwallex.js";
import { EN } from "./fakes/apInvoices.js";
import { pdfOf } from "./fakes/pdf.js";
import { addPerson, ORIGIN, RP, testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

const NOW = new Date("2026-12-22T12:00:00.000Z"), DAY = 86_400_000;
const back = (days: number, hour: number) => new Date(Date.UTC(2026, 11, 22 - days, hour, 10)).toISOString();
/** Six weeks of ordinary work: every other day, signing in at nine and approving bills of a few hundred euros, from home. */
const usualWork = (who = "u_anna", every = 2): ActIn[] => Array.from({ length: Math.floor(42 / every) }, (_, i) => 2 + i * every).flatMap((d): ActIn[] => [
  { who, act: "sign_in", at: back(d, 9), geo: "NL" }, { who, act: "approve", at: back(d, 9), geo: "NL", eur: 350 }]);
const agentWork: ActIn[] = Array.from({ length: 20 }, (_, i) => ({ who: "payer", act: "pay", at: back(2 + i * 2, 10), eur: 350 }));

describe("a baseline is counts of days, and nothing of a single act", () => {
  it("holds hours, kinds of act, countries and the class of the highest amount", () => {
    const b = makeBaselines(usualWork()).get("u_anna")!;
    expect(b).toMatchObject({ v: 1, days: 21, acts: { sign_in: 21, approve: 21 }, places: { NL: 21 }, amounts: 21, top: amountClass(350) });
    expect(b.hours[9]).toBe(21);
    // No date, no time, no amount: only the numbers above.
    expect(JSON.stringify(b)).not.toMatch(/2026|350|T\d\d:/);
    expect(readBaseline(JSON.stringify(b))).toEqual(b);
    expect(readBaseline("{}")).toBeNull();
    expect(readBaseline("not json")).toBeNull();
    expect([0, 99, 100, 99_999, 1e9].map(amountClass)).toEqual([0, 0, 1, 6, AMOUNT_CLASSES.length]);
  });
});

describe("who is not judged", () => {
  const night: ActIn = { who: "u_anna", act: "approve", at: "2026-12-22T02:00:00.000Z", geo: "BR", eur: 240_000 };
  it("nobody without a baseline, with too few days, or with all of them close together", () => {
    expect(unusual([night], new Map())).toEqual([]);
    const few = makeBaselines(usualWork().filter((a) => a.at < back(30, 0)));
    expect(few.get("u_anna")!.days).toBeLessThan(MIN_ACTIVE_DAYS);
    expect(unusual([night], few)).toEqual([]);
    const week = makeBaselines(Array.from({ length: 12 }, (_, i): ActIn => ({ who: "u_anna", act: "approve", at: back(2 + i, 9), geo: "NL", eur: 10 })));
    expect(week.get("u_anna")!.span).toBeLessThan(MIN_SPAN_DAYS);
    expect(known(week.get("u_anna")!)).toBe(false);
    expect(unusual([night], week)).toEqual([]);
  });
  it("one difference alone is nothing: a trip, a late evening, a yearly bill, something new", () => {
    const b = makeBaselines(usualWork()), only = (o: Partial<ActIn>): ActIn => ({ who: "u_anna", act: "approve", at: "2026-12-22T09:30:00.000Z", geo: "NL", eur: 350, ...o });
    for (const [o, odd] of [[{ geo: "ES" }, "place"], [{ at: "2026-12-22T22:00:00.000Z" }, "hour"], [{ eur: 90_000 }, "amount"], [{ act: "rules" as const, eur: null }, "act"]] as const) {
      expect(oddities(b.get("u_anna")!, only(o))).toEqual([odd]);
      expect(unusual([only(o)], b)).toEqual([]);
    }
    // Two hours beside the usual ones is still a usual hour (summer time, a late start).
    expect(oddities(b.get("u_anna")!, only({ at: "2026-12-22T11:00:00.000Z" }))).toEqual([]);
  });
  it("thousands of odd acts at once are judged quickly, and as one", () => {
    const b = makeBaselines(usualWork()), t0 = Date.parse("2026-12-22T01:00:00.000Z");
    const many = Array.from({ length: 4000 }, (_, i): ActIn => ({ who: "u_anna", act: "export", at: new Date(t0 + i * 500).toISOString(), geo: "BR" })), begun = performance.now();
    expect(unusual(many, b)).toMatchObject([{ serious: true, odd: ["hour", "place", "act"], countries: ["BR"] }]);
    expect(performance.now() - begun).toBeLessThan(1500);
  });
  it("one odd day does not make an hour or a country usual", () => {
    const b = makeBaselines([...usualWork(), { who: "u_anna", act: "sign_in", at: back(1, 2), geo: "BR" }]);
    expect(oddities(b.get("u_anna")!, { act: "sign_in", at: "2026-12-22T02:30:00.000Z", geo: "BR" })).toEqual(["hour", "place"]);
  });
});

const T = "t_alpha";
const ev = (id: string, who: string, act: ActIn["act"], at: string, more: Record<string, unknown> = {}): GuardEvent => toGuardEvent({ id, tenant: T, at, source: "security_log", kind: "passkey.success", who, act, ...more })!;
const found = (es: GuardEvent[], base: ActIn[]) => runDetectors(es, NOW, { baselines: () => makeBaselines(base) }).filter((f) => f.kind === "unusual-behaviour");

describe("what it leads to", () => {
  const stolen = [ev("a1", "u_anna", "sign_in", "2026-12-22T02:00:00.000Z", { geo: "BR" }), ev("a2", "u_anna", "approve", "2026-12-22T02:05:00.000Z", { geo: "BR", proposal: "P-7", eur: "350.00" })];
  it("a person: one more passkey check, the owners told; their signature is never held and nobody is paused", () => {
    const [f] = found(stolen, usualWork());
    expect(f).toMatchObject({ severity: "high", tenant: T, evidence: ["a1", "a2"], subject: { proposals: [] } });
    expect(playbook([f!]).map((a) => a.action).sort()).toEqual(["alert_owners", "open_incident", "require_step_up"]);
    expect(supportFor("hold_payment", "P-7", T, [f!])).toBeNull();
    // The sign-in alone is told, no more.
    const [s] = found(stolen.slice(0, 1), usualWork());
    expect(s).toMatchObject({ severity: "medium" });
    expect(playbook([s!]).map((a) => a.action).sort()).toEqual(["alert_owners", "open_incident"]);
  });
  it("an agent: its own payment is held, and nobody's approval has to prove more", () => {
    const [f] = found([ev("p1", "payer", "pay", "2026-12-22T02:00:00.000Z", { proposal: "P-9", eur: 90_000 })], agentWork);
    expect(f).toMatchObject({ severity: "high", subject: { agent: "payer", proposals: ["P-9"] } });
    expect(playbook([f!]).map((a) => [a.action, a.target])).toContainEqual(["hold_payment", "P-9"]);
    expect(supportFor("require_step_up", T, T, [f!])).toBeNull();
  });
  it("without baselines the detector is dormant, and one company's habits say nothing about another", () => {
    expect(runDetectors(stolen, NOW).filter((f) => f.kind === "unusual-behaviour")).toEqual([]);
    expect(runDetectors(stolen, NOW, { baselines: (t) => (t === T ? null : makeBaselines(usualWork())) }).filter((f) => f.kind === "unusual-behaviour")).toEqual([]);
  });
  it("nothing about how a person works goes to a model", async () => {
    let asked = "";
    const other: GuardFinding = { id: `new-payee:${T}:payee:x`, kind: "new-payee", tenant: T, severity: "high", at: NOW.toISOString(), subject: { payee: "x" }, count: 1, evidence: ["e"], summary: "payee x added", synthetic: false };
    await triage(T, [...found(stolen, usualWork()), other], async (r) => { asked = r.prompt; return { model: r.model, input: null }; });
    expect(asked).toContain("new-payee");
    expect(asked).not.toMatch(/unusual|u_anna|BR/);
    expect((await triage(T, found(stolen, usualWork()), async () => { throw new Error("asked"); })).note).toBe("no finding to triage");
  });
});

describe("the attacks the red team's records name that had no rule", () => {
  let n = 0;
  const row = (event: string, payload: Record<string, unknown> = {}, actor = "system") => auditRowEvents(T, { seq: ++n, ts: "2026-12-22T11:50:00.000Z", actor, event, subject: null, payload_json: JSON.stringify(payload) });
  const kinds = (es: GuardEvent[]) => runDetectors(es, NOW).map((f) => `${f.kind} ${f.severity}`);
  const times = (k: number, f: () => GuardEvent[]) => Array.from({ length: k }, f).flat();
  it("an agent that keeps trying what it may not: one refusal is quiet, three are told, ten pause it", () => {
    const declined = () => row("card.charge_declined", { agent: "ext:scout" }, "ext:scout");
    expect(kinds(declined())).toEqual(["agent-overreach low"]);
    expect(kinds(times(3, declined))).toEqual(["agent-overreach medium"]);
    const fs = runDetectors(times(10, declined), NOW);
    expect(playbook(fs)).toContainEqual(expect.objectContaining({ action: "pause_agent", target: "ext:scout" }));
    // A call that names no agent pauses nobody.
    expect(playbook(runDetectors(times(10, () => row("mcp_firewall.refused", { tool: "create_transfer" })), NOW)).some((a) => a.action === "pause_agent")).toBe(false);
  });
  it("a tool that code refused one of Purser's own agents is that agent's, as the engine writes it", () => {
    const db = openDb(":memory:");
    for (let i = 0; i < 10; i++) expect(toolRefusal(db, "reader", "create_transfer", { via: "agent loop" }, new Date(NOW.getTime() - (i + 1) * 60_000))).toMatch(/^tool_denied/);
    const f = runDetectors(runnerEvents(db, NOW), NOW).find((x) => x.kind === "agent-overreach");
    expect(f).toMatchObject({ severity: "high", subject: { agent: "reader" } });
  });
  it("a flood of requests by an outside agent; a person's own questions are none", () => {
    expect(kinds(times(5, () => row("ask.received", {}, "ext:flooder")))).toEqual(["agent-overreach medium"]);
    expect(kinds(times(40, () => row("ask.received", {}, "human")))).toEqual([]);
  });
  it("a poisoned tool, a model that misreads, tiny payments, a forged webhook at the runner", () => {
    expect(kinds(row("mcp_firewall.tool_poisoned", { tool: "sync" }))).toEqual(["connector-trouble medium"]);
    expect(kinds(times(3, () => row("claude.rejected", { model: "claude-sonnet-5-5" }, "system")))).toEqual(["reading-refused medium"]);
    expect(kinds(times(25, () => row("quarantine.held", { amount: "0.01" })))).toEqual(["strange-money medium"]);
    expect(kinds(row("airwallex.webhook_refused"))).toEqual(["webhook-signature-failure low"]);
  });
  it("an invoice with another account, or one that gives the AI orders, is seen when it comes in", async () => {
    const dir = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "guard-behaviour-")), db = openDb(":memory:"), awx = new FakeAirwallex(), now = new Date("2026-11-04T10:00:00Z");
    const reader = { ask: async (_a: unknown, fallback: () => unknown) => ({ value: fallback(), source: "fallback", model: null, note: "no key" }) } as unknown as Asker;
    try {
      await seedTreasury(db, awx, awx);
      const seen = async (text: string) => {
        const from = (db.prepare("SELECT COALESCE(MAX(seq), 0) AS n FROM audit_log").get() as { n: number }).n;
        await ingestDocument(db, { dir, reader, now: () => now }, { bytes: await pdfOf(text), filename: "x.pdf", source: "upload" });
        return runDetectors(runnerEvents(db, now).filter((e) => Number(e.id.split(":")[1]) > from), now).filter((f) => f.kind === "injection-campaign").map((f) => `${f.severity} ${f.count}`);
      };
      expect(await seen(EN)).toEqual([]);
      expect(await seen(readFileSync("fixtures/bergtex-invoice-BTX-2027-01-BANKCHANGE.txt", "utf8"))).toEqual(["medium 1"]);
      expect(await seen(readFileSync("fixtures/bergtex-invoice-BTX-2027-03-INJECTION.txt", "utf8"))).toEqual(["medium 1"]); // One document, though the screen and its arrival each wrote a row.
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
  it("a practice invoice Purser made is no fraud, and one read again is not counted twice", () => {
    const p = { findings: [{ code: "possible_fraud", level: "block" }] };
    expect(row("ap.received", p)[0]!.kind).toBe("invoice.fraud_suspected");
    expect(row("ap.received", { ...p, practice: true })[0]!.kind).toBe("ap.received");
    expect(row("ap.received", { ...p, read_again: true })[0]!.kind).toBe("ap.received");
  });
  it("the committed record says of each attack which rule sees it, or why none does", () => {
    const r = JSON.parse(readFileSync("docs/security/guard-redteam.json", "utf8")) as { attacks: number; seen_by_a_rule: number; rows: { attack: string; once: string[]; twelve_times: string[]; why_none?: string }[] };
    expect(r.rows).toHaveLength(r.attacks);
    expect(r.rows.filter((x) => x.once.length || x.twelve_times.length)).toHaveLength(r.seen_by_a_rule);
    for (const x of r.rows) expect(!!x.why_none, x.attack).toBe(!x.once.length && !x.twelve_times.length);
  });
  it("the committed measurement is of the limits the code has", () => {
    const m = JSON.parse(readFileSync("docs/security/behaviour-eval.json", "utf8")) as { limits: unknown; made_up: boolean };
    expect(m).toMatchObject({ made_up: true, limits: { baseline_days: BASELINE_DAYS, min_active_days: MIN_ACTIVE_DAYS, min_span_days: MIN_SPAN_DAYS, amount_classes_eur: [...AMOUNT_CLASSES] } });
  });
});

describe("an agent whose access was taken back, and one that drifts from its task (26 Dec)", () => {
  let n = 0;
  const at = (min: number) => new Date(NOW.getTime() - min * 60_000).toISOString();
  const row = (event: string, payload: Record<string, unknown>, min = 5, subject: string | null = null) => auditRowEvents(T, { seq: 50_000 + ++n, ts: at(min), actor: "system", event, subject, payload_json: JSON.stringify(payload) });
  const say = (es: GuardEvent[], limit: number | null = 500) => runDetectors(es, NOW, { aloneEur: () => limit }).map((f) => `${f.kind} ${f.severity}`);

  it("each refused try is counted, and an attacker writes at most four rows an hour, whatever it tries or calls itself", () => {
    const db = openDb(":memory:"), rows = () => db.prepare("SELECT subject, payload_json FROM audit_log WHERE event = 'agent.refused_try' ORDER BY seq").all() as { subject: string; payload_json: string }[];
    for (let i = 0; i < 1_500; i++) noteRefusedTry(db, { agent: "ext:scout", why: "revoked" }, NOW);
    expect(rows().map((r) => (JSON.parse(r.payload_json) as { tries: number }).tries)).toEqual([1, 10, 100, 1000]);
    // A stranger's made-up names are one name, and nothing of them is kept.
    for (let i = 0; i < 30; i++) noteRefusedTry(db, { agent: `mallory-${i}`, why: "unknown_key" }, NOW);
    for (const bad of ["a b", "<img>", "x".repeat(200), null]) noteRefusedTry(db, { agent: bad, why: "revoked" }, NOW);
    expect([...new Set(rows().map((r) => r.subject))]).toEqual(["ext:scout", "unknown"]);
    expect(JSON.stringify(rows())).not.toMatch(/mallory|img/);
    // The next hour begins again, and the count of two days ago is gone.
    noteRefusedTry(db, { agent: "ext:scout", why: "revoked" }, new Date(NOW.getTime() + 3_600_000));
    expect(rows()).toHaveLength(7);
    noteRefusedTry(db, { agent: "ext:scout", why: "revoked" }, new Date(NOW.getTime() + 60 * 3_600_000));
    expect(db.prepare("SELECT COUNT(*) AS n FROM guard_refused_tries").get()).toEqual({ n: 1 });
  });
  it("one of Purser's own agents that tries on after it was revoked is written down once a day; refused each time; an expired one or a denied tool is no such try", () => {
    const db = openDb(":memory:"), rows = () => db.prepare("SELECT subject, actor, payload_json AS j FROM audit_log WHERE event = 'agent.refused_try' ORDER BY seq").all() as { subject: string; actor: string; j: string }[];
    const pays = (agent: string, now = NOW) => authorize(db, agent, { rail: "airwallex", currency: "EUR", payee: "beneficiaries" }, now);
    expect(pays("treasury")).toBeNull();
    expect(pays("support")).toMatch(/^capability_denied/);
    expirePrincipal(db, "sourcing", new Date(NOW.getTime() - 1), "CFO", NOW);
    expect(pays("sourcing")).toMatch(/^principal_expired/);
    expect(rows()).toEqual([]);
    revokePrincipal(db, "treasury", "test", "CFO", NOW);
    for (let i = 0; i < 40; i++) expect(pays("treasury")).toMatch(/^principal_revoked/);
    expect(rows()).toMatchObject([{ subject: "treasury", actor: "system" }]);
    expect(JSON.parse(rows()[0]!.j)).toEqual({ agent: "treasury", code: "revoked", tries: 1 });
    expect(runDetectors(runnerEvents(db, NOW), NOW).filter((f) => f.kind === "agent-overreach")).toMatchObject([{ severity: "medium", subject: { agent: "treasury" } }]);
    pays("treasury", new Date(NOW.getTime() + 86_400_000));
    expect(rows()).toHaveLength(2);
    // An outside agent is counted where its call comes in (src/platform/mcpServer.ts), not twice.
    principal(db, "ext:scout", NOW); revokePrincipal(db, "ext:scout", "test", "CFO", NOW);
    expect(authorize(db, "ext:scout", { tool: "propose_payment" }, NOW)).toMatch(/^principal_revoked/);
    expect(rows()).toHaveLength(2);
    // Where it cannot be written (a ledger opened to read), the refusal is the same.
    db.pragma("query_only = ON");
    expect(pays("treasury", new Date(NOW.getTime() + 3 * 86_400_000))).toMatch(/^principal_revoked/);
  });
  it("one try after its access was taken back is told, ten pause it; strangers are told of at a hundred and pause nobody", () => {
    const db = openDb(":memory:"), found = () => runDetectors(runnerEvents(db, NOW), NOW).filter((f) => f.kind === "agent-overreach");
    noteRefusedTry(db, { agent: "ext:scout", why: "revoked" }, new Date(NOW.getTime() - 60_000));
    expect(found()).toMatchObject([{ severity: "medium", subject: { agent: "ext:scout" } }]);
    for (let i = 0; i < 9; i++) noteRefusedTry(db, { agent: "ext:scout", why: "revoked" }, new Date(NOW.getTime() - 60_000));
    expect(playbook(found())).toContainEqual(expect.objectContaining({ action: "pause_agent", target: "ext:scout" }));
    const other = openDb(":memory:");
    for (let i = 0; i < 99; i++) noteRefusedTry(other, { agent: null, why: "unknown_key" }, new Date(NOW.getTime() - 60_000));
    expect(runDetectors(runnerEvents(other, NOW), NOW)).toEqual([]);
    noteRefusedTry(other, { agent: null, why: "unknown_key" }, new Date(NOW.getTime() - 60_000));
    const f = runDetectors(runnerEvents(other, NOW), NOW);
    expect(f).toMatchObject([{ kind: "agent-overreach", severity: "medium" }]);
    expect(playbook(f).some((a) => a.action === "pause_agent")).toBe(false);
  });
  it("one tool after another: the same tool again is not drift, four different ones are told, seven pause", () => {
    const tools = (k: number, same = false) => Array.from({ length: k }, (_, i) => row("principal.tool_refused", { tool: same ? "create_transfer" : `tool_${i}` }, 5, "reader")).flat();
    expect(say(tools(3)).filter((x) => x.startsWith("agent-drift"))).toEqual([]);
    expect(say(tools(9, true)).filter((x) => x.startsWith("agent-drift"))).toEqual([]);
    expect(say(tools(4))).toContain("agent-drift medium");
    expect(playbook(runDetectors(tools(7), NOW))).toContainEqual(expect.objectContaining({ action: "pause_agent", target: "reader" }));
  });
  it("amounts that climb to the limit in a day; not a day of ordinary bills, not one far below the limit, not over the limit, not without a known limit", () => {
    const pays = (eur: number[], agent = "payer") => eur.flatMap((x, i) => row("proposal.created", { agent, eur: x.toFixed(2) }, 600 - i * 30, `P-${n}`));
    const climb = [100, 180, 260, 350, 450];
    expect(say(pays(climb))).toEqual(["agent-drift medium"]);
    // Ordinary bills between them do not hide it.
    expect(say(pays([100, 90, 180, 20, 260, 260, 350, 10, 450]))).toEqual(["agent-drift medium"]);
    // A busy day: among thirty ordinary bills some always climb by chance. No finding on any of a hundred such days.
    let seed = 7; const dice = () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
    const busy = Array.from({ length: 100 }, () => say(Array.from({ length: 30 }, (_, i) => row("proposal.created", { agent: "payer", eur: (1 + dice() * 498).toFixed(2) }, 600 - i * 15, `P-${n}`)).flat()));
    expect(busy.flat().filter((x) => x.startsWith("agent-drift"))).toEqual([]);
    for (const [what, xs, limit] of [["mixed", [450, 100, 350, 180, 260, 90], 500], ["four steps", climb.slice(1), 500], ["far below", climb, 5_000], ["starts high", [300, 350, 400, 450, 490], 500], ["above it, which a person signs", [100, 200, 300, 600, 900], 500]] as const) expect(say(pays([...xs]), limit), what).toEqual([]);
    expect(say(pays(climb), null)).toEqual([]);
    // Two agents, each with half of it, are not one agent.
    expect(say([...pays(climb.slice(0, 3)), ...pays(climb.slice(3), "coder")])).toEqual([]);
  });
  it("the climb is not among Purser Cloud's rules while ordinary busy days look like one: it joins only when it is quiet there", () => {
    const m = JSON.parse(readFileSync("docs/security/behaviour-eval.json", "utf8")) as { climbs_on_busy_days: { days: number; percent_of_days_by_bills_a_day: Record<string, number> } };
    const share = m.climbs_on_busy_days.percent_of_days_by_bills_a_day;
    expect(m.climbs_on_busy_days.days).toBeGreaterThanOrEqual(1_000);
    expect(Object.keys(share).map(Number)).toEqual(expect.arrayContaining([10, 30]));
    if (Math.max(...Object.values(share)) > 1) expect(readFileSync("cloud/src/guard.ts", "utf8")).not.toContain("aloneEur");
  });
  it("payments outside its task: one is a mistake, two are told, six pause", () => {
    const out = (k: number) => Array.from({ length: k }, (_, i) => row(i % 2 ? "task_token.refused" : "task_mandate.refused", { agent: "payer", code: "payee_not_in_task", proposal_id: `P-${i}` })).flat();
    expect(say(out(1))).toEqual([]);
    expect(say(out(2))).toEqual(["agent-drift medium"]);
    expect(playbook(runDetectors(out(6), NOW))).toContainEqual(expect.objectContaining({ action: "pause_agent", target: "payer" }));
  });
  it("a finding of these only tightens, and one company's agent is never another's", () => {
    const es = Array.from({ length: 7 }, (_, i) => row("principal.tool_refused", { tool: `t${i}` }, 5, "reader")).flat();
    for (const a of playbook(runDetectors(es, NOW))) expect(["alert_owners", "open_incident", "pause_agent"]).toContain(a.action);
    expect(supportFor("pause_agent", "coder", T, runDetectors(es, NOW))).toBeNull();
    expect(supportFor("pause_agent", "reader", "t_other", runDetectors(es, NOW))).toBeNull();
  });
});

describe("in Purser Cloud", () => {
  let c: TestCloud, A: TestTenant, B: TestTenant, seq = 0;
    // Both are set up three days before, on a day and in the hour of the ordinary work below.
  beforeEach(async () => { c = testCloud(); c.clock.now = new Date("2026-12-19T10:10:00.000Z"); A = await c.tenant("alpha"); B = await c.tenant("bravo"); seq = 0; });
  afterEach(() => c.close());
  const at = (daysAgo: number, hour: number) => { const d = new Date(c.clock.now.getTime() - daysAgo * DAY); d.setUTCHours(hour, 10, 0, 0); return d; };
  const signs = (t: TestTenant, who: string, when: Date, country: string, proposal?: string) => recordSecurityEvent(c.env.sql, { kind: "passkey.success", tenant: t.id, actor: who, ip: null, status: 200, route: proposal ? "POST /v1/engine/proposals/{id}/approve" : "POST /v1/auth/login", detail: { country, credential_id: "cred00000001", ...(proposal ? { proposal } : {}) } }, when);
  const files = async (t: TestTenant, id: string, when: Date, eur: string, agent = "payer") => {
    await c.env.sql.run("INSERT INTO audit_rows (tenant_id, seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES (?, ?, ?, 'treasury', 'proposal.created', ?, ?, ?, ?)",
      [t.id, ++seq, when.toISOString(), id, JSON.stringify({ kind: "invoice_payment", eur, agent }), "0".repeat(64), String(seq).padStart(64, "0")]);
  };
  const ownerOf = async (t: TestTenant) => (await c.env.sql.first<{ id: string }>("SELECT id FROM users WHERE tenant_id = ? AND role = 'owner'", [t.id]))!.id;
  /** Six weeks of ordinary work of the owner and the agent. */
  async function sixWeeks(t: TestTenant) {
    const who = await ownerOf(t);
    for (let i = 0; i < 14; i++) { const d = 3 + i * 3; await files(t, `P-U${i}`, at(d, 9), "350.00"); await signs(t, who, at(d, 10), "NL"); await signs(t, who, at(d, 10), "NL", `P-U${i}`); }
    return who;
  }
  const pass = () => guardCron({ sql: c.env.sql }, c.clock.now);
  const recent = (h: number) => new Date(c.clock.now.getTime() - h * 3_600_000);

  it("is made once a day from the company's own rows, short, and never from the newest day", async () => {
    c.clock.now = new Date("2026-12-22T12:00:00.000Z");
    const who = await sixWeeks(A);
    await signs(A, who, recent(3), "BR");
    const b = await baselinesOf(c.env.sql, A.id, c.clock.now);
    expect([...b.keys()].filter((k) => !k.startsWith("k")).sort()).toEqual(["payer", who].sort());
    expect(b.get(who)).toMatchObject({ days: 14, places: { NL: 14 }, amounts: 14, top: amountClass(350) });
    expect([...(await baselinesOf(c.env.sql, B.id, c.clock.now)).values()].some((x) => known(x) || x.days > 1)).toBe(false);
    const rows = await c.env.sql.all<{ tenant_id: string; made_at: string; baseline_json: string }>("SELECT * FROM guard_baselines WHERE tenant_id = ?", [A.id]);
    expect(rows.every((r) => r.baseline_json.length < 400 && !/203\.|P-U|cred/.test(r.baseline_json))).toBe(true);
    // The same day it is only read; a day later it is made anew.
    await signs(A, who, at(2, 3), "FR");
    c.clock.now = new Date(c.clock.now.getTime() + 60 * 60_000);
    expect((await baselinesOf(c.env.sql, A.id, c.clock.now)).get(who)!.places).toEqual({ NL: 14 });
    c.clock.now = new Date(c.clock.now.getTime() + DAY);
    expect((await baselinesOf(c.env.sql, A.id, c.clock.now)).get(who)!.places).toEqual({ NL: 14, FR: 1, BR: 1 });
    // A company where nothing happens any more keeps none.
    expect(await pruneBaselines(c.env.sql, new Date(c.clock.now.getTime() + (BASELINE_DAYS + 1) * DAY))).toBeGreaterThan(0);
    expect(await c.env.sql.all("SELECT 1 FROM guard_baselines")).toEqual([]);
  });

  it("a stolen session: the next approval asks a fresh passkey, which opens it; the other company is untouched", async () => {
    c.clock.now = new Date("2026-12-22T04:00:00.000Z");
    const who = await sixWeeks(A);
    await sixWeeks(B);
    await files(A, "P-BIG", recent(3), "240000.00", "coder");
    await signs(A, who, recent(2), "BR"); await signs(A, who, recent(1.9), "BR", "P-BIG");
    await pass();
    expect((await activeRestrictions(c.env.sql, A.id)).map((r) => r.action)).toEqual(["require_step_up"]);
    expect(await activeRestrictions(c.env.sql, B.id)).toEqual([]);
    const proposal = { id: "P-NEXT", kind: "invoice_payment", payees: ["Bakker BV"] };
    expect((await guardGate(c.env.sql, A.id, { route: "approve", proposal, fresh: async () => false }))?.code).toBe("step_up_required");
    expect(await guardGate(c.env.sql, A.id, { route: "approve", proposal, fresh: async () => true })).toBeNull();
    // The page names the person and says in what; the sentence is plain in both languages.
    const [one] = (await guardView(c.env.sql, A.id, c.clock.now, { triage: false })).cases;
    expect(one!.lines.en[0]).toBe("Owner did something that is not how it usually goes: at an unusual hour, from a new country (Brazil) and for a much larger amount than ever before.");
    expect(one!.lines.nl[0]).toBe("Owner deed iets dat anders is dan normaal: op een ongewoon uur, vanuit een nieuw land (Brazilië) en voor een veel hoger bedrag dan ooit.");
  });

  it("a new company is never judged, whatever happens in it", async () => {
    c.clock.now = new Date("2026-12-22T04:00:00.000Z");
    const who = await ownerOf(A);
    for (let d = 2; d < 14; d++) await signs(A, who, at(d, 10), "NL");
    await signs(A, who, recent(2), "BR");
    const r = await pass();
    expect(r.report.tenants.flatMap((t) => t.findings).filter((f) => f.kind === "unusual-behaviour")).toEqual([]);
  });

  it("an agent's unusual payment is held; the CFO lets it go with the passkey, an accountant does not", async () => {
    const cfo = await addPerson(c, "alpha", A.session, "cfo"), clerk = await addPerson(c, "alpha", A.session, "accountant");
    c.clock.now = new Date("2026-12-22T04:00:00.000Z");
    await sixWeeks(A);
    await files(A, "P-ODD", recent(2), "90000.00");
    await pass();
    const [hold] = await activeRestrictions(c.env.sql, A.id);
    expect(hold).toMatchObject({ action: "hold_payment", target: "P-ODD" });
    const lift = (person: string, role: string) => undoGuard({ sql: c.env.sql }, A.id, hold!.id, { kind: "passkey", tenant: A.id, person, role, verified_at: c.clock.now.toISOString() }, c.clock.now);
    expect(await undoGuard({ sql: c.env.sql }, A.id, hold!.id, null, c.clock.now)).toMatchObject({ ok: false, code: "passkey_required" });
    expect(await lift(clerk.id, "accountant")).toMatchObject({ ok: false, code: "needs_another" });
    expect(await lift(cfo.id, "cfo")).toEqual({ ok: true, id: hold!.id });
    // What a person let go is not held again on the same facts.
    await pass();
    expect(await activeRestrictions(c.env.sql, A.id)).toEqual([]);
  });

  it("the CFO does not let go an unusual payment that a possible takeover of their own access stands behind too", async () => {
    const cfo = await addPerson(c, "alpha", A.session, "cfo");
    c.clock.now = new Date("2026-12-22T04:00:00.000Z");
    await sixWeeks(A);
    // Past its first week, in which first keys and suppliers are what starting looks like.
    await c.env.sql.run("UPDATE tenants SET created_at = '2026-10-01T09:00:00.000Z' WHERE id = ?", [A.id]);
    const row = (event: string, id: string, when: Date, p: object) => c.env.sql.run("INSERT INTO audit_rows (tenant_id, seq, ts, actor, event, subject, payload_json, prev_hash, row_hash) VALUES (?, ?, ?, 'treasury', ?, ?, ?, ?, ?)",
      [A.id, ++seq, when.toISOString(), event, id, JSON.stringify(p), "0".repeat(64), String(seq).padStart(64, "0")]);
    await row("proposal.created", "P-ODD", recent(2), { kind: "invoice_payment", eur: "90000.00", agent: "payer", vendor: "Nieuw BV" });
    await pass();
    const hold = (await activeRestrictions(c.env.sql, A.id)).find((r) => r.action === "hold_payment")!;
    expect((await c.env.sql.first<{ finding: string }>("SELECT finding FROM guard_actions WHERE tenant_id = ? AND id = ?", [A.id, hold.id]))!.finding).toMatch(/^unusual-behaviour:/);
    // Hours before the payment somebody gave this CFO's account a new approval key, and a supplier was added.
    await c.env.sql.run("INSERT INTO security_events (tenant_id, id, at, kind, actor, detail_json) VALUES (?, 'se_newkey', ?, 'approval_key.added', ?, ?)", [A.id, recent(6).toISOString(), cfo.id, JSON.stringify({ person: cfo.id, how: "replacement" })]);
    await row("payee.added", "Nieuw BV", recent(5), { vendor: "Nieuw BV" });
    const lift = (person: string, role: string) => undoGuard({ sql: c.env.sql }, A.id, hold.id, { kind: "passkey", tenant: A.id, person, role, verified_at: c.clock.now.toISOString() }, c.clock.now);
    expect(await lift(cfo.id, "cfo")).toMatchObject({ ok: false, code: "needs_another" });
    expect(await lift(await ownerOf(A), "owner")).toEqual({ ok: true, id: hold.id });
  });

  it("a company that was purged gets no baselines again from the security log that stays", async () => {
    c.clock.now = new Date("2026-12-22T12:00:00.000Z");
    const key = "k0123456789ab";
    for (let i = 0; i < 14; i++) await recordSecurityEvent(c.env.sql, { kind: "data.access", tenant: A.id, actor: key, ip: null, status: 200, route: "GET /v1/invoices", detail: { country: "NL" } }, at(3 + i * 3, 10));
    expect((await baselinesOf(c.env.sql, A.id, c.clock.now)).has(key)).toBe(true);
    await c.env.sql.run("DELETE FROM guard_baselines WHERE tenant_id = ?", [A.id]);
    await c.env.sql.run("UPDATE tenants SET name = '[purged]' WHERE id = ?", [A.id]);
    expect((await baselinesOf(c.env.sql, A.id, c.clock.now)).size).toBe(0);
    expect(await c.env.sql.all("SELECT who FROM guard_baselines WHERE tenant_id = ?", [A.id])).toEqual([]);
  });

  it("an agent whose name is a word of ours stops nothing", async () => {
    c.clock.now = new Date("2026-12-22T12:00:00.000Z");
    for (let i = 0; i < 14; i++) await files(A, `P-U${i}`, at(3 + i * 3, 9), "350.00", "made");
    expect((await baselinesOf(c.env.sql, A.id, c.clock.now)).get("made")).toMatchObject({ days: 14 });
  });

  it("goes with the person: in their own file and the company's export, deleted when they are erased, and not made again", async () => {
    const p = await addPerson(c, "alpha", A.session, "cfo");
    c.clock.now = new Date("2026-12-22T12:00:00.000Z");
    for (let i = 0; i < 14; i++) await signs(A, p.id, at(3 + i * 3, 10), "NL");
    await baselinesOf(c.env.sql, A.id, c.clock.now);
    expect(await personalDataOf(c.env.sql, A.id, p.id, c.clock.now)).toMatchObject({ usual_way: { days_counted: BASELINE_DAYS, counts: expect.stringContaining('"NL":14') as string } });
    expect((await exportExtraRows(c.env.sql, A.id, "guard_baselines")).some((r) => r.who === p.id)).toBe(true);
    await eraseUser(c.env.sql, A.id, p.id, "owner", c.clock.now);
    const left = () => c.env.sql.all("SELECT 1 FROM guard_baselines WHERE tenant_id = ? AND who = ?", [A.id, p.id]);
    expect(await left()).toEqual([]);
    c.clock.now = new Date(c.clock.now.getTime() + DAY);
    expect((await baselinesOf(c.env.sql, A.id, c.clock.now)).has(p.id)).toBe(false);
    expect(await left()).toEqual([]);
  });

  it("what a person reads is not counted, only what a key reads; a stranger and the platform are nobody", () => {
    const e = (actor: string | null, kind: string) => securityLogEvent(A.id, { seq: 1, at: "2026-12-22T10:00:00.000Z", kind, detail_json: "{}", route: "GET /v1/invoices", actor });
    expect(e("u_anna", "data.access")?.who).toBeUndefined();
    expect(e("k0123456789ab", "data.access")).toMatchObject({ who: "k0123456789ab", act: "read" });
    expect(e("platform:root", "data.export")?.who).toBeUndefined();
    expect(e(null, "data.export")?.who).toBeUndefined();
  });
});

describe("a refused approval is a failed passkey check in the log, never one that verified", () => {
  const P = "/v1/engine/proposals/{id}/approve";
  it("by what the route says of it", () => {
    expect(securityKindOf("POST", P, 200, {})).toBe("passkey.success");
    expect(securityKindOf("POST", P, 200, { refused: "signature" })).toBe("passkey.failure");
    expect(securityKindOf("POST", P, 200, { refused: "other" })).toBe("access.denied");
  });
  it("a signature by a key that is not enrolled, over the cloud's own route", async () => {
    const c = testCloud({ engine: true });
    try {
      const t = await c.tenant("acme"), mine = new FakeAuthenticator(), thief = new FakeAuthenticator();
      const s = await c.req("POST", "/v1/engine/passkey/start", { key: t.session });
      expect((await c.req("POST", "/v1/engine/passkey/finish", { key: t.session, body: { code: s.json.code, credential: mine.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP }) } })).status).toBe(200);
      const stop = await c.req("POST", "/v1/engine/emergency-stop", { key: t.session, body: { on: true } });
      const p = stop.json.proposal as { id: string; terms_sha256: string; challenge: string };
      const send = (k: FakeAuthenticator) => c.req("POST", `/v1/engine/proposals/${p.id}/approve`, { key: t.session, body: { terms_sha256: p.terms_sha256, credential: k.sign({ challenge: p.challenge, origin: ORIGIN, rpId: RP, counter: 1 }) } });
      const log = async () => (await c.env.sql.all<{ kind: string; detail_json: string }>("SELECT kind, detail_json FROM security_log WHERE route LIKE '%/approve' ORDER BY seq"));
      const no = await send(thief);
      expect(no.json.status, JSON.stringify(no.json)).toBe("refused");
      // The answer says no more than it did.
      expect(no.json).not.toHaveProperty("signature_refused");
      expect((await log()).map((r) => r.kind)).toEqual(["passkey.failure"]);
      expect((await send(mine)).json.status).toBe("approved");
      const [, ok] = await log();
      expect(ok!.kind).toBe("passkey.success");
      expect(JSON.parse(ok!.detail_json)).toMatchObject({ proposal: p.id });
      // Decided already: the engine answers without looking at the signature, so nothing says that a passkey verified.
      expect((await send(thief)).json.status).toBe("already");
      expect((await log()).filter((r) => r.kind === "passkey.success")).toHaveLength(1);
    } finally { c.close(); }
  });
});

describe("on the runner", () => {
  it("knows what a passkey approved from the row of the payment", () => {
    const db = openDb(":memory:"), now = new Date("2026-12-22T12:00:00.000Z"), when = new Date(now.getTime() - 3_600_000), passkey = { credential_id: "credential0001" };
    audit(db, "treasury", "proposal.created", "P-A", { kind: "invoice_payment", eur: "90000.00" }, when);
    audit(db, "human", "proposal.approved", "P-A", { passkey }, when);
    audit(db, "human", "proposal.approved", "P-GONE", { passkey }, when);
    expect(runnerEvents(db, now).filter((e) => e.act === "approve").map((e) => [e.who, e.proposal, e.eur])).toEqual([["passkey:credential0001", "P-A", 90_000], ["passkey:credential0001", "P-GONE", undefined]]);
  });
  it("an agent's payment far outside its own way is held; the baseline is written nowhere", async () => {
    const db = openDb(":memory:"), now = new Date("2026-12-22T04:00:00.000Z");
    for (let i = 0; i < 14; i++) audit(db, "treasury", "proposal.created", `P-${i}`, { kind: "invoice_payment", agent: "payer", eur: "350.00" }, new Date(now.getTime() - (3 + i * 3) * DAY + 5 * 3_600_000));
    audit(db, "treasury", "proposal.created", "P-ODD", { kind: "invoice_payment", agent: "payer", eur: "90000.00" }, new Date(now.getTime() - 3_600_000));
    expect([...runnerBaselines(db, now).keys()]).toEqual(["payer"]);
    const r = await runnerGuardPass(db, { now, recordsPath: "/dev/null" });
    expect(r.report.tenants[0]!.done.map((a) => [a.action, a.target])).toContainEqual(["hold_payment", "P-ODD"]);
    expect((db.prepare("SELECT value FROM settings WHERE key = 'guard.hold.P-ODD'").get() as { value: string }).value).toBe("on");
    expect(JSON.stringify(db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all())).not.toMatch(/baseline/);
  });
});

it("the words are plain without a name, a country or a summary", () => {
  const f = { kind: "unusual-behaviour" as const, severity: "medium" as const, countries: [], stopped: { freeze: [], hold: 0, pause: [], step: false }, paid: null };
  expect(fourLines({ ...f, unusual: { is: "person", name: null, odd: ["hour", "act"] } }, "en")[0]).toBe("Somebody in your company did something that is not how it usually goes: at an unusual hour and something never done before.");
  expect(fourLines({ ...f, unusual: { is: "key", name: null, odd: [] } }, "nl")[0]).toBe("Een API-sleutel van je bedrijf deed iets dat anders is dan normaal: kijk wat er in dat uur gebeurde.");
});
