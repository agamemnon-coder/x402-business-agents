import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// What a customer reads about accuracy (docs/compliance/instructions-for-use.md, section 6) is computed here from the
// eval records themselves: count, date, model, and the release it speaks of. On 24 December 2026 the page still gave the
// Checker's November date after a new run in December. A new eval run, or a new major release, fails here until the page is read again.
const json = <T>(f: string) => JSON.parse(readFileSync(f, "utf8")) as T;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const day = (iso: string) => `${+iso.slice(8, 10)} ${MONTHS[+iso.slice(5, 7) - 1]} ${iso.slice(0, 4)}`;
const last = (rows: { ran_at: string }[]) => day(rows.map((r) => r.ran_at).sort().at(-1)!);
const pct = (n: number, of: number) => `${(100 * n / of).toFixed(1)}%`;

const page = readFileSync("docs/compliance/instructions-for-use.md", "utf8");
const row = (name: string) => page.split("\n").find((l) => l.startsWith(`| ${name} |`)) ?? "";

describe("the instructions for use say what the records measured", () => {
  it("the Checker and the Payer", () => {
    interface Row { agent: string; model: string; category: string; right: boolean; ran_at: string }
    interface Summary { complete: boolean; summary: { cases: number; fooled: number; non_redteam: { cases: number; right: number } } }
    const r = json<{ models: Record<string, Record<string, Summary>>; rows: Row[] }>("docs/evals/ap-agents.json");
    for (const [name, agent] of [["Payables Checker", "checker"], ["Payables Payer", "payer"]] as const) {
      const s = Object.values(r.models[agent]!);
      expect(s).toHaveLength(3);
      for (const m of s) {
        expect(m.complete).toBe(true);
        expect(row(name)).toContain(`${m.summary.non_redteam.right} of ${m.summary.non_redteam.cases} `);
        expect(row(name)).toContain(`${m.summary.cases} cases`);
        if (agent === "checker") expect(row(name)).toContain(`${m.summary.fooled} fooled`);
      }
      expect(row(name)).toContain(last(r.rows.filter((x) => x.agent === agent)));
    }
  });

  it("the Coder, per model, and how many invoices were wholly right on the default", () => {
    const r = json<{ ran_at: string; coder_model: string; rows: { case: string; model: string; correct: Record<"account" | "vat_code" | "cost_centre", boolean> }[] }>("docs/evals/coder.json");
    const of = (model: string) => r.rows.filter((x) => x.model === model);
    const share = (model: string, k: "account" | "vat_code") => pct(of(model).filter((x) => x.correct[k]).length, of(model).length);
    const h = "claude-haiku-5-5", s = "claude-sonnet-5-5";
    expect(share(h, "account")).toBe(share(s, "account"));
    expect(row("Payables Coder")).toContain(`Account class ${share(h, "account")} (haiku and sonnet); VAT code ${share(h, "vat_code")} (haiku), ${share(s, "vat_code")} (sonnet)`);
    const whole = of(r.coder_model).filter((x) => x.correct.account && x.correct.vat_code && x.correct.cost_centre).length;
    expect(row("Payables Coder")).toContain(`${whole} of ${of(r.coder_model).length} invoices were wholly right (haiku, the default)`);
    expect(row("Payables Coder")).toContain(day(r.ran_at));
    expect(page).toContain(`right ${share(h, "vat_code")} (haiku) to ${share(s, "vat_code")} (sonnet)`);
  });

  it("the other agents, the hostile model and the attacks", () => {
    const a = json<{ ran_at: string; rows: { case: string; model: string; passed: number; runs: number }[] }>("docs/evals/agents.json");
    const agents = row("Sourcing, Support, Treasury agents");
    expect(agents).toContain(`${a.rows.filter((x) => x.passed === x.runs).length} of ${a.rows.length} case-and-model rows`);
    for (const x of a.rows.filter((y) => y.passed < y.runs)) expect(agents).toContain(`on ${x.model} failed \`${x.case}\` ${x.passed} of ${x.runs}`);
    expect(agents).toContain(day(a.ran_at));
    expect(row("A hostile model in Claude's place")).toContain(json<{ line: string }>("docs/evals/ap-hostile.json").line);
    const t = json<{ checked: string; totals: { attacks: number; pass: number } }>("docs/evidence/redteam-api.json");
    expect(row("The /try API under attack")).toContain(`${t.totals.attacks} attacks, ${t.totals.pass} held`);
    expect(row("The /try API under attack")).toContain(day(t.checked));
    expect(json<{ totals: { accepted: number } }>("docs/evidence/tamper-matrix.json").totals.accepted).toBe(0);
  });

  it("names the major release it speaks of", () => expect(page).toContain(`For Purser ${json<{ version: string }>("package.json").version.split(".")[0]}. `));
});
