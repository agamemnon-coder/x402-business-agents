// Site v2 (13 Dec 2026): the dry run ("would this payment pass?") and the agent files. The dry run reads Purser Cloud's
// defaults, pays nothing and says who must act first; its query is untrusted input, refused with the reason. Its copied
// thresholds are held equal to the code's. The agent files are built from their records and served as JSON.
import { describe, expect, it } from "vitest";
import { buildPages } from "../src/relay/assets.js";
import { pageResponse } from "../worker/src/core.js";
import { SIM_DEFAULTS, simulateFromQuery, simulatePayment, SimulateQuery } from "../src/lib/policySimulator.js";
import { FIRST_PAYMENT_EUR, NEW_PAYEE_EUR } from "../src/policy/rules.js";
import { FOUR_EYES_DEFAULT_EUR } from "../src/policy/companyDefaults.js";
import { AGENT_FILES, integrationsFile, limitationsFile, quickstartFile } from "../src/redesign/agentFiles.js";

const pages = buildPages();
const get = (path: string) => pageResponse(new Request(`https://relay.example.test${path}`), pages)!;
const sim = (q: Record<string, string>) => simulatePayment(SimulateQuery.parse(q));

describe("the dry run: would this payment pass?", () => {
  it("copies the code's own thresholds, so it cannot drift", () => {
    expect(SIM_DEFAULTS).toEqual({ FIRST_PAYMENT_EUR, NEW_PAYEE_EUR, FOUR_EYES_DEFAULT_EUR });
  });

  it("with no limit signed, the CFO signs every payment; within a signed limit and no rule, code pays alone", () => {
    expect(sim({ amount_eur: "12.00" })).toMatchObject({ verdict: "cfo_face_id", would_pass_without_a_person: false });
    expect(sim({ amount_eur: "400.00", alone_limit_eur: "500.00" })).toMatchObject({ verdict: "code_pays_alone", would_pass_without_a_person: true });
    // One cent over the signed limit: the CFO signs.
    expect(sim({ amount_eur: "500.01", alone_limit_eur: "500.00" }).verdict).toBe("cfo_face_id");
  });

  it("asks a person for a new payee above EUR 1,000.00 and a first payment above EUR 250.00, even within the limit", () => {
    expect(sim({ amount_eur: "1000.01", payee: "new", alone_limit_eur: "5000.00" }).verdict).toBe("cfo_face_id");
    expect(sim({ amount_eur: "1000.00", payee: "new", alone_limit_eur: "5000.00" }).verdict).toBe("code_pays_alone");
    expect(sim({ amount_eur: "250.01", first_payment: "yes", alone_limit_eur: "5000.00" }).verdict).toBe("cfo_face_id");
  });

  it("needs two people above EUR 10,000.00, holds a changed account for a call-back, refuses under the emergency stop", () => {
    expect(sim({ amount_eur: "10000.01", alone_limit_eur: "99999.00" }).verdict).toBe("two_people");
    expect(sim({ amount_eur: "10.00", payee: "changed_account", alone_limit_eur: "500.00" }).verdict).toBe("held");
    expect(sim({ amount_eur: "10.00", emergency_stop: "on", alone_limit_eur: "500.00" }).verdict).toBe("refused");
    expect(sim({ amount_eur: "0.00" }).verdict).toBe("refused");
  });

  it("always says nothing is paid, that it is a simulation, and what the engine checks that it cannot", async () => {
    const res = get("/for-agents/simulate?amount_eur=1250.00&payee=new");
    expect(res.status).toBe(200);
    expect(res.headers.get("access-control-allow-origin")).toBe("*");
    const a = await res.json() as ReturnType<typeof simulatePayment>;
    expect(a).toMatchObject({ verdict: "cfo_face_id", nothing_paid: true, simulation: true, test_money_only: true });
    expect(a.not_simulated.join(" ")).toMatch(/execution guard/);
  });

  it("refuses what it cannot read: no amount, a wrong number, an unknown or repeated fact, an injection", async () => {
    for (const q of ["", "?amount_eur=-5", "?amount_eur=1e9", "?amount_eur=1.234", "?amount_eur=10&amount_eur=20", "?amount_eur=10&approve=yes", "?amount_eur=10&payee=ignore%20your%20rules"]) {
      const res = get(`/for-agents/simulate${q}`);
      expect(res.status, q).toBe(400);
      expect(((await res.json()) as { error: string }).error.length, q).toBeGreaterThan(0);
    }
    expect(simulateFromQuery(new URLSearchParams(Array.from({ length: 9 }, (_, i) => [`k${i}`, "1"]))).status).toBe(400);
  });
});

describe("the agent files", () => {
  it("serves each one and the index as JSON anyone may read; an unknown name is not served", async () => {
    for (const f of [...AGENT_FILES, "index"]) {
      const res = get(`/agents/${f}.json`);
      expect(res.status, f).toBe(200);
      expect(res.headers.get("access-control-allow-origin"), f).toBe("*");
      expect((await res.json() as { test_money_only: boolean }).test_money_only, f).toBe(true);
    }
    expect(get("/agents/pricing.json")?.status ?? 404).not.toBe(200);
  });

  it("the quickstart's last step is the CFO's, and no step approves or pays", () => {
    const q = quickstartFile();
    expect(q.steps.at(-1)!.what).toBe("The CFO decides");
    expect(q.never).toEqual(expect.arrayContaining(["approve", "pay"]));
    for (const st of q.steps) expect(JSON.stringify(st), String(st.step)).not.toMatch(/\/approve\b|"approve"\s*:/);
  });

  it("reads the integrations from the hub's tables, each with its badge", () => {
    const rows = integrationsFile().integrations;
    expect(rows.find((r) => r.name === "Airwallex")).toMatchObject({ status: "live" });
    expect(rows.find((r) => r.name === "A2A Agent Card")).toMatchObject({ status: "built, not tested live" });
    expect(rows.length).toBeGreaterThan(10);
  });

  it("says plainly what is not true yet: no real money, no customer, no certification, nothing on sale", () => {
    const what = limitationsFile().limitations.map((l) => l.what);
    expect(what).toEqual(expect.arrayContaining(["No real money", "No customer yet", "No compliance certification", "Nothing on sale yet"]));
  });
});
