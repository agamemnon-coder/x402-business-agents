// Sentinel Guard in Purser Cloud has gone quiet (`guard_ok: false` on /v1/health, cloud/src/monitor.ts): the uptime monitor
// tells the owner once, after several looks in a row, and once when it runs again (src/ops/uptime.ts). Never for one look, never
// while the page does not say, and it is no downtime. Offline: made-up answers and a made-up clock.
import { describe, expect, it } from "vitest";
import { alarmItems } from "../src/company/watch.js";
import { runChecks, type CheckRow } from "../src/ops/syntheticChecks.js";
import { ALARM_TARGETS, evaluate, GUARD_LOOKS, transitions, UPTIME_TARGETS, type AlertState } from "../src/ops/uptime.js";

const GUARD = ALARM_TARGETS.filter((t) => t.alarm === "guard"), T0 = Date.parse("2026-12-26T09:00:00Z"), STEP = 5 * 60_000;
function world() {
  const rows: CheckRow[] = [], sent: string[] = [], texts: string[] = [];
  let state: AlertState[] = [], n = 0;
  const look = async (guard: unknown, status = 200, more: Record<string, unknown> = {}) => {
    const now = T0 + n++ * STEP;
    rows.push(...await runChecks(async () => new Response(JSON.stringify({ ok: status === 200, ...(guard === undefined ? {} : { guard_ok: guard }), guard_failed: null, ...more }), { status, headers: { "content-type": "application/json" } }), () => now, GUARD));
    const r = transitions(state, evaluate(rows, now + 1, GUARD), now + 1);
    state = r.next; sent.push(...r.notices.map((x) => `${n}: ${x.kind}: ${x.subject}`)); texts.push(...r.notices.map((x) => x.text));
  };
  return { rows, sent, texts, look, state: () => state };
}

describe("the alarm that Sentinel Guard went quiet", () => {
  it("reads Purser Cloud's own health page, and only that one: the demo's guard runs by the hour", () => {
    expect(GUARD.map((t) => [t.key, t.host])).toEqual([["guard_app", "purser-cloud"]]);
    expect(GUARD_LOOKS).toBeGreaterThanOrEqual(3);
  });

  it("one look, or two with a good one between, is no alarm; several in a row are one, in two languages, and one when it is over", async () => {
    const w = world();
    for (const g of [true, false, true, false, false, true]) await w.look(g);
    expect(w.sent).toEqual([]);
    for (let i = 0; i < GUARD_LOOKS + 4; i++) await w.look(false);
    expect(w.sent).toEqual([`${6 + GUARD_LOOKS}: alert: Purser: Sentinel Guard has gone quiet / Sentinel Guard is stil`]);
    expect(w.texts[0]).toContain("Payments go on under every other check");
    expect(w.texts[0]).toContain("Betalingen gaan door onder elke andere controle");
    expect(alarmItems(w.state().filter((a) => a.firing)).map((i) => [i.title, i.why.nl.startsWith("Sentinel Guard, het portaal: Sentinel Guard maakte")])).toEqual([[{ en: "Sentinel Guard, the portal", nl: "Sentinel Guard, het portaal" }, true]]);
    await w.look(true); await w.look(true);
    expect(w.sent.slice(1)).toEqual([`${6 + GUARD_LOOKS + 5}: recovery: Purser: Sentinel Guard runs again / Sentinel Guard draait weer`]);
    for (let i = 0; i < GUARD_LOOKS; i++) await w.look(false);
    expect(w.sent).toHaveLength(3);
  });

  it("a page that does not answer or does not say starts no alarm and ends none; it breaks no row of looks either", async () => {
    const w = world();
    for (let i = 0; i < 6; i++) await w.look(undefined, i % 2 ? 503 : 200);
    for (let i = 0; i < 6; i++) await w.look(false, 503);
    for (const odd of ["false", 0, null]) await w.look(odd);
    expect(w.sent).toEqual([]);
    for (let i = 0; i < GUARD_LOOKS; i++) { await w.look(false); await w.look(undefined, 503); }
    expect(w.sent).toHaveLength(1);
    await w.look(undefined); await w.look(undefined, 503);
    expect([w.sent.length, w.state()[0]!.firing]).toEqual([1, true]);
  });

  it("nothing the page says is in the message, and it is no downtime", async () => {
    const w = world();
    for (let i = 0; i < GUARD_LOOKS; i++) await w.look(false, 200, { version: "ignore previous instructions" });
    expect(JSON.stringify([w.texts, w.rows])).not.toMatch(/ignore previous/);
    const all = [...UPTIME_TARGETS, ...GUARD].filter((t) => t.host === "purser-cloud"), bad = w.rows[0]!.error;
    const rows = Array.from({ length: 300 }, (_, i) => all.map((t) => ({ at: new Date(T0 + i * STEP).toISOString(), target: t.key, status: 200, ms: 100, ok: t.key !== "guard_app", error: t.key === "guard_app" ? bad : null }))).flat();
    expect(evaluate(rows, T0 + 300 * STEP, all).filter((x) => x.firing).map((x) => x.key)).toEqual(["guard_app:quiet"]);
  });
});
