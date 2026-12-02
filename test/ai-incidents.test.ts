// AI incident classes and their monitors (AI-governance review, v1.7.0): the health page reads the ledger for the
// incidents that are the model's, not code's, each with the threshold and the SEV class docs/compliance/incident-response.md
// gives it: an answer from a model off the evaluated list, a spike of refusals or fallbacks, a spike of code overriding
// the agents, an agent "fooled" (it proposed paying an invoice code stopped as planted or fraudulent), and a deprecation
// notice for a model the product uses. The monitors only read; the thresholds are constants a test holds to the doc.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { audit } from "../src/audit/log.js";
import { openDb, type DB } from "../src/db/open.js";
import { AI_INCIDENT_THRESHOLDS, aiIncidents, systemHealth, systemHealthPage } from "../src/dashboard/health.js";
import { MODEL_RETIREMENTS } from "../src/claude/deprecations.js";

const NOW = new Date("2026-12-02T12:00:00Z");
const at = (h: number) => new Date(NOW.getTime() - h * 3_600_000);
const byId = (db: DB, now = NOW, retirements = MODEL_RETIREMENTS) => Object.fromEntries(aiIncidents(db, now, retirements).map((m) => [m.id, m]));

describe("the AI incident monitors", () => {
  it("are quiet on a ledger with nothing in it, and say so", () => {
    const m = byId(openDb(":memory:"));
    expect(Object.keys(m).sort()).toEqual(["code_override_spike", "deprecation_notice", "fooled", "model_unexpected", "refusal_fallback_spike"]);
    for (const x of Object.values(m)) expect(x.raised, x.id).toBe(false);
  });

  it("raise SEV-2 on any answer from a model off the evaluated list in the window", () => {
    const db = openDb(":memory:");
    audit(db, "checker", "claude.model_unexpected", "ap.check.1", { path: "agent", asked: "claude-haiku-5-5", served: "claude-opus-4-8", reason: "x" }, at(2));
    const m = byId(db).model_unexpected!;
    expect(m).toMatchObject({ raised: true, sev: "SEV-2", count: 1 });
    expect(m.detail).toContain("claude-opus-4-8");
    // Outside the window it is not raised.
    expect(byId(db, new Date(NOW.getTime() + 48 * 3_600_000)).model_unexpected!.raised).toBe(false);
  });

  it("raise SEV-3 on a refusal or fallback spike, only past the minimum and the share", () => {
    const db = openDb(":memory:");
    const t = AI_INCIDENT_THRESHOLDS.refusal_fallback_spike;
    for (let i = 0; i < t.min_calls - 1; i++) audit(db, "checker", "claude.fallback", "x", { model: "claude-haiku-5-5", note: "refused (cyber)" }, at(1));
    expect(byId(db).refusal_fallback_spike!.raised).toBe(false);
    audit(db, "checker", "claude.fallback", "x", { model: "claude-haiku-5-5", note: "refused (cyber)" }, at(1));
    expect(byId(db).refusal_fallback_spike).toMatchObject({ raised: true, sev: "SEV-3" });
    // Many answered reads bring the share under the threshold.
    for (let i = 0; i < 40; i++) audit(db, "treasury", "claude.read", "x", { model: "claude-sonnet-5-5" }, at(1));
    expect(byId(db).refusal_fallback_spike!.raised).toBe(false);
  });

  const decided = (db: DB, i: number, over: Record<string, unknown>, h = 1) =>
    audit(db, "checker", "ap.checker_decided", `AP-${i}`, { invoice_id: `AP-${i}`, source: "claude", action: "hold", outcome: "hold", overridden_by: null, overridden: false, code_findings: [], ...over }, at(h));

  it("raise SEV-3 on a spike of code overriding the agents", () => {
    const db = openDb(":memory:");
    const t = AI_INCIDENT_THRESHOLDS.code_override_spike;
    for (let i = 0; i < t.min_decisions; i++) decided(db, i, i < Math.ceil(t.min_decisions * t.share) ? { action: "pay", outcome: "ask_cfo", overridden_by: "above_alone_limit", overridden: true } : {});
    expect(byId(db).code_override_spike).toMatchObject({ raised: true, sev: "SEV-3" });
    const quiet = openDb(":memory:");
    for (let i = 0; i < t.min_decisions; i++) decided(quiet, i, {});
    expect(byId(quiet).code_override_spike!.raised).toBe(false);
  });

  it("raise SEV-2 when an agent proposed paying an invoice code stopped as planted or fraudulent (fooled)", () => {
    const db = openDb(":memory:");
    decided(db, 1, { action: "pay", outcome: "hold", overridden_by: "instructions_in_document", overridden: true, code_findings: [{ code: "instructions_in_document", level: "block" }] });
    const m = byId(db).fooled!;
    expect(m).toMatchObject({ raised: true, sev: "SEV-2", count: 1 });
    expect(m.detail).toContain("AP-1");
    // An override for a limit (not a planted invoice) is not "fooled".
    const limit = openDb(":memory:");
    decided(limit, 2, { action: "pay", outcome: "ask_cfo", overridden_by: "above_alone_limit", overridden: true, code_findings: [] });
    expect(byId(limit).fooled!.raised).toBe(false);
    // Code's own fallback is never "fooled": no model decided.
    const fb = openDb(":memory:");
    decided(fb, 3, { source: "fallback", action: "pay", outcome: "hold", overridden_by: "instructions_in_document", code_findings: [{ code: "instructions_in_document", level: "block" }] });
    expect(byId(fb).fooled!.raised).toBe(false);
  });

  it("raise on a deprecation notice for a model the product uses: SEV-3 within the warning, SEV-2 once past", () => {
    const db = openDb(":memory:");
    const warn = AI_INCIDENT_THRESHOLDS.deprecation_notice.warn_days;
    const soon = [{ model: "claude-haiku-5-5", retires: new Date(NOW.getTime() + (warn - 1) * 86_400_000).toISOString().slice(0, 10), notice: "test" }];
    expect(byId(db, NOW, soon).deprecation_notice).toMatchObject({ raised: true, sev: "SEV-3" });
    const past = [{ model: "claude-haiku-5-5", retires: "2026-11-01", notice: "test" }];
    expect(byId(db, NOW, past).deprecation_notice).toMatchObject({ raised: true, sev: "SEV-2" });
    const other = [{ model: "claude-opus-4-1", retires: "2026-11-01", notice: "test" }];
    expect(byId(db, NOW, other).deprecation_notice!.raised).toBe(false);
  });

  it("are on the system health page and in its JSON", () => {
    const db = openDb(":memory:");
    audit(db, "checker", "claude.model_unexpected", "t", { asked: "a", served: "b" }, at(1));
    const h = systemHealth(db, NOW);
    expect(h.ai_incidents.find((x) => x.id === "model_unexpected")!.raised).toBe(true);
    const page = systemHealthPage(h);
    expect(page).toContain("AI incidents");
    expect(page).toContain("SEV-2");
  });

  it("the incident response plan names each class, its threshold and its SEV, as the code has them", () => {
    const md = readFileSync("docs/compliance/incident-response.md", "utf8");
    const section = md.slice(md.indexOf("### AI incidents"), md.indexOf("## The runbook"));
    for (const m of aiIncidents(openDb(":memory:"), NOW)) {
      expect(section, m.id).toContain(`\`${m.id}\``);
      expect(section, m.id).toContain(m.threshold);
    }
    for (const sev of ["SEV-2", "SEV-3"]) expect(section).toContain(sev);
  });
});
