// What the pilot's sandbox offers, it can do (16 Dec 2026, the owner's own pilot run): a generated practice invoice the
// console shows "Ready to pay" must be one the engine files for approval. It was not: the generator priced the
// licensor's invoices freely, the engine pays that supplier only its contracted fee (src/config/policy.ts), so the
// pilot page's "Sign your first payment" led to a refusal. The contract rule is unchanged; the practice invoices of a
// supplier with a contract now ask what the contract says, unless their scenario is the amount being wrong.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { offContract } from "../src/agents/invoice.js";
import { CONTRACTED_EUR_CENTS } from "../src/config/policy.js";
import { fromCents } from "../src/lib/money.js";
import { generateBatch, PACKS, totalOf } from "../src/sandbox/generator.js";
import { testCloud, type TestCloud, type TestTenant } from "./support/cloud.js";

describe("the generator and the contracts in code", () => {
  it("an invoice it expects to be payable from a supplier with a contract asks exactly the contracted amount", () => {
    let seen = 0;
    for (const seed of ["a", "b", "c", "d"]) for (const pack of PACKS) {
      for (const i of generateBatch({ seed, pack, n: 50, today: "2026-12-10" })) {
        if (i.expect.held || !Object.hasOwn(CONTRACTED_EUR_CENTS, i.supplier.name)) continue;
        seen++;
        expect(offContract(i.supplier.name, fromCents(totalOf(i))), `${seed}/${pack} ${i.invoiceNo} ${i.scenario}`).toBeNull();
      }
    }
    expect(seen).toBeGreaterThan(3);
  });

  it("a supplier with a contract bills once in a batch: a second invoice of the same total would rightly be held as a duplicate", () => {
    for (const seed of ["a", "b", "c", "d", "e", "f"]) for (const pack of PACKS) {
      const batch = generateBatch({ seed, pack, n: 30, today: "2026-12-10" });
      for (const name of Object.keys(CONTRACTED_EUR_CENTS)) {
        expect(batch.filter((i) => i.supplier.name === name && i.scenario !== "duplicate").length, `${seed}/${pack} ${name}`).toBeLessThanOrEqual(1);
      }
    }
  });

  it("a mixed pack of ten reads as a week does: on average at least four are expected to be payable at once, never fewer than two", () => {
    const counts = Array.from({ length: 100 }, (_x, k) => generateBatch({ seed: `week-${k}`, pack: "mixed", n: 10, today: "2026-12-10" }).filter((i) => !i.expect.held).length);
    expect(counts.reduce((a, b) => a + b, 0) / counts.length).toBeGreaterThanOrEqual(4);
    expect(Math.min(...counts)).toBeGreaterThanOrEqual(2);
    // And the fraud cases are still in it: every pack of ten holds at least three invoices for a person.
    for (let k = 0; k < 20; k++) expect(generateBatch({ seed: `week-${k}`, pack: "mixed", n: 10, today: "2026-12-10" }).filter((i) => i.fraud).length).toBeGreaterThanOrEqual(3);
  });

  it("the contract rule itself still refuses another amount: one cent more is off contract", () => {
    const [name, cents] = Object.entries(CONTRACTED_EUR_CENTS)[0]!;
    expect(offContract(name, fromCents(cents))).toBeNull();
    expect(offContract(name, fromCents(cents + 1))).toMatch(/licence fee in code/);
  });
});

describe("a pilot company's practice invoices", () => {
  let c: TestCloud;
  let P: TestTenant;
  beforeAll(async () => {
    c = testCloud({ engine: true });
    c.env.noSamples = true;
    P = await c.tenant("ready-pays", { pilot: true });
  }, 60_000);
  afterAll(() => c.close());

  it("every one shown ready to pay is filed for approval when Pay is pressed; none is refused", async () => {
    const gen = await c.req("POST", "/v1/sandbox/generate", { key: P.session, body: { pack: "mixed", n: 20, seed: "ready-pays-1" } });
    expect(gen.status, JSON.stringify(gen.json).slice(0, 300)).toBe(201);
    const list = await c.req("GET", "/v1/engine/invoices", { key: P.session });
    const ready = (list.json.items as { id: string; status: string; vendor?: string }[]).filter((i) => i.status === "ready");
    expect(ready.length).toBeGreaterThanOrEqual(6);
    for (const i of ready) {
      const pay = await c.req("POST", `/v1/engine/invoices/${i.id}/pay`, { key: P.session, body: {} });
      expect(pay.status, `${i.id}: ${JSON.stringify(pay.json).slice(0, 300)}`).toBe(200);
    }
  }, 240_000);
});
