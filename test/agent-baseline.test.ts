// X-PLAN-063: each agent's behaviour against its own baseline, from the audit log: how much it did in the last 24 hours
// against the median day of the 14 before, and any kind of event it never wrote in those 14 days. A drift is a warning
// on /health (agent_behaviour_drift), never an action: it tells a person, it stops nothing. An agent with fewer than 7
// active days has no baseline yet and is not judged (a new company raises nothing).
import { describe, expect, it } from "vitest";
import { audit } from "../src/audit/log.js";
import { openDb, type DB } from "../src/db/open.js";
import { agentDrifts } from "../src/ops/agentBaseline.js";
import { health } from "../src/ops/health.js";

const NOW = new Date("2026-12-11T12:00:00Z");
const at = (daysAgo: number, minute = 0) => new Date(NOW.getTime() - daysAgo * 86_400_000 - minute * 60_000);
/** `n` events of `event` by `actor` on the day `daysAgo` days before NOW. */
const write = (db: DB, actor: "treasury" | "checker" | "payer", event: string, daysAgo: number, n: number) => {
  for (let i = 0; i < n; i++) audit(db, actor, event, null, { i }, at(daysAgo, i + 1));
};
function baseline(db: DB): void {
  for (let d = 1; d <= 14; d++) { write(db, "treasury", "proposal.created", d, 10); write(db, "checker", "ap.checked", d, 5); }
}

describe("agent behaviour baseline (X-PLAN-063)", () => {
  it("a normal day raises nothing", () => {
    const db = openDb(":memory:");
    baseline(db);
    write(db, "treasury", "proposal.created", 0, 12);
    write(db, "checker", "ap.checked", 0, 4);
    expect(agentDrifts(db, NOW)).toEqual([]);
  });

  it("three times its usual day, and at least 20 events, is a drift, named with the numbers", () => {
    const db = openDb(":memory:");
    baseline(db);
    write(db, "treasury", "proposal.created", 0, 31);
    expect(agentDrifts(db, NOW)).toEqual([{ agent: "treasury", kind: "volume", last24h: 31, median: 10, events: [] }]);
  });

  it("a kind of event it never wrote in its baseline is a drift", () => {
    const db = openDb(":memory:");
    baseline(db);
    write(db, "checker", "ap.checked", 0, 5);
    write(db, "checker", "payee.change_requested", 0, 1);
    expect(agentDrifts(db, NOW)).toEqual([{ agent: "checker", kind: "new_event", last24h: 6, median: 5, events: ["payee.change_requested"] }]);
  });

  it("no baseline yet (fewer than 7 active days), a person's or the system's own rows: not judged", () => {
    const db = openDb(":memory:");
    for (let d = 1; d <= 3; d++) write(db, "payer", "ap.paid", d, 2);
    write(db, "payer", "ap.paid", 0, 200);
    for (let i = 0; i < 500; i++) audit(db, "human", "settings.changed", null, {}, at(0, i % 600));
    expect(agentDrifts(db, NOW)).toEqual([]);
  });

  it("is a warning on /health, never a stop", () => {
    const db = openDb(":memory:");
    baseline(db);
    write(db, "treasury", "proposal.created", 0, 40);
    const a = health(db, NOW).alerts.find((x) => x.code === "agent_behaviour_drift");
    expect(a).toMatchObject({ severity: "warning" });
    expect(a!.words).toMatch(/treasury/);
  });
});
