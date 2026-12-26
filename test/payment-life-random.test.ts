// A payment's whole life at random, on the real code (test/support/paymentLife.ts says what may happen and what is asked
// after every step: the seven money-path invariants). Three parts: the check itself is tried on planted breaks; the
// process dies after every single committed write, and with every call to the bank, of one signed payment; and random
// lives. fast-check shrinks a failing life to its shortest and prints its seed and path; FC_SEED=<seed> replays it
// (test/support/fastCheckSeed.ts: one fixed seed on a pull request, a new one every night). Longer:
//   PAYMENT_LIFE_RUNS=2000 FC_SEED=7 npx vitest run test/payment-life-random.test.ts
import fc from "fast-check";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { FAULTS } from "../src/chaos/standInAirwallex.js";
import { pdfOf } from "./fakes/pdf.js";
import { BILLS, billText, start, T0, World, type Act, type Op, type Start } from "./support/paymentLife.js";

const RUNS = Number(process.env.PAYMENT_LIFE_RUNS || 40);
if (!Number.isInteger(RUNS) || RUNS < 1) throw new Error(`PAYMENT_LIFE_RUNS must be a whole number above 0, not ${process.env.PAYMENT_LIFE_RUNS}`);

let from: Start;
beforeAll(async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(T0);
  from = await start(await Promise.all(BILLS.map((b) => pdfOf(billText(b)))));
}, 120_000);
afterAll(() => { vi.useRealTimers(); });
const world = (sandbox: boolean) => new World(from, sandbox, (ms) => { vi.setSystemTime(ms); });

/** What the random lives reached, so lives that never pay, crash or adopt cannot pass for lives that hold. */
const reached: Record<string, number> = {};
async function live(ops: readonly Op[], sandbox: boolean, then?: (w: World) => void | Promise<void>): Promise<void> {
  const w = world(sandbox);
  try {
    for (const o of ops) { await w.apply(o); w.check(); }
    await then?.(w);
    await w.settleDown();
    for (const [k, v] of Object.entries(w.reached)) if (v) reached[k] = (reached[k] ?? 0) + 1;
  } finally { w.close(); }
}

const act = (a: Act): Op => ({ op: "act", act: a });
const file = (i: number): Act => ({ do: "file", i }), propose = (i: number): Act => ({ do: "propose", i }), sign = (key: "A" | "B" | "other" = "A"): Act => ({ do: "sign", p: 0, key, over: "terms" });
const paid42: Op[] = [act(file(1)), act(propose(0)), act(sign())];

describe("the check itself", () => {
  it.each([["paid_twice", /is paid 2 times \(3\)/], ["unsigned", /nobody signed its terms \(1\)/], ["a_cent_more", /signed for EUR 640\.00 \(2\)/], ["row_says_paid", /which the bank never said \(5\)/], ["late_row", /the bank does not hold under it \(5\)/],
    ["another_account", /to the account DE02120300000000202051.*\(6\)/], ["bill_says_more", /asks EUR 9999\.00 for bill.*\(6\)/], ["no_row", /before the payout's own row stood in the ledger.*\(3\)/], ["other_company", /the other company's payment or its rows changed \(4\)/], ["secret", /a secret stands in the ledger \(7\)/]] as const)("sees a planted break: %s", async (what, says) => {
    const w = world(true);
    try {
      for (const o of paid42) { await w.apply(o); w.check(); }
      expect(w.look()).toEqual({ bank: [{ status: "PAID", amountCents: 64_000 }], proposals: ["EXECUTED"] });
      w.plant(what);
      expect(() => { w.check(); }).toThrow(says);
    } finally { w.close(); }
  }, 60_000);
});

describe("the check itself, on who may pay when", () => {
  it.each([[{ do: "stop" }, /made while all payments were stopped \(1\)/], [{ do: "leave", key: "A" }, /made on the signature of someone who had left \(1\)/]] as [Act, RegExp][])("sees a payment made after %j", async (first, says) => {
    const w = world(true);
    try {
      for (const o of [...paid42, act(first), act({ do: "sync" })]) { await w.apply(o); w.check(); }
      w.plant("paid_twice");
      expect(() => { w.check(); }).toThrow(says);
    } finally { w.close(); }
  }, 60_000);
});

describe("the process dies at every step of a signed payment", () => {
  it.each([["after each committed write", "write", true], ["with each call to the bank", "call", true], ["after each committed write, the bank slow to pay out", "write", false], ["with each call, the bank slow to pay out", "call", false]] as const)("%s: paid once, or not and free to sign again", async (_name, at, sandbox) => {
    let deaths = 0;
    for (let n = 1; ; n++) {
      const w = world(sandbox);
      try {
        for (const o of [act(file(1)), act(propose(0)), { op: "crash", at, n, act: sign() } as Op]) { await w.apply(o); w.check(); }
        if (!w.reached.crashes) break;
        deaths++;
        // Restarted (the resume ran). The CFO signs once more where nothing was taken; the bill is then paid, once.
        await w.apply(act(sign()));
        w.check();
        await w.apply(act({ do: "resume" }));
        w.check();
        expect(w.look().bank.length, `n ${n}\n${w.log.join("\n")}`).toBe(1);
      } finally { w.close(); }
    }
    expect(deaths).toBeGreaterThan(at === "write" ? 15 : 3);
  }, 600_000);
});

/** Which bill: most often the same one, since paying it twice is what a life must never do. */
const billNo = fc.constantFrom(1, 1, 1, 1, 0, 0, 2, 3, 4);
const signs = fc.record({ do: fc.constant("sign" as const), p: billNo, key: fc.constantFrom("A" as const, "A" as const, "A" as const, "B" as const, "B" as const, "other" as const),
  over: fc.constantFrom("terms" as const, "terms" as const, "terms" as const, "terms" as const, "a_cent_more" as const, "again" as const) });
const retries = fc.record({ do: fc.constant("retry" as const), p: fc.nat(5) });
const anyAct: fc.Arbitrary<Act> = fc.oneof(
  { weight: 3, arbitrary: fc.record({ do: fc.constant("file" as const), i: billNo }) },
  { weight: 4, arbitrary: fc.record({ do: fc.constant("propose" as const), i: billNo }) },
  { weight: 7, arbitrary: signs }, { weight: 2, arbitrary: retries },
  { weight: 5, arbitrary: fc.constantFrom<Act>({ do: "resume" }, { do: "reconcile" }, { do: "reconcile" }, { do: "sync" }, { do: "drain" }) },
  { weight: 1, arbitrary: fc.constantFrom<Act>({ do: "stop" }, { do: "leave", key: "A" }, { do: "leave", key: "B" }) },
);
const moneyAct: fc.Arbitrary<Act> = fc.oneof({ weight: 5, arbitrary: signs }, { weight: 2, arbitrary: retries }, { weight: 1, arbitrary: fc.constantFrom<Act>({ do: "resume" }, { do: "reconcile" }, { do: "sync" }, { do: "drain" }) });
const anyOp: fc.Arbitrary<Op> = fc.oneof(
  { weight: 14, arbitrary: anyAct.map(act) },
  { weight: 3, arbitrary: fc.record({ op: fc.constant("both" as const), a: moneyAct, b: anyAct }) },
  { weight: 3, arbitrary: fc.record({ op: fc.constant("crash" as const), at: fc.constant("write" as const), n: fc.integer({ min: 1, max: 40 }), act: moneyAct, beside: fc.option(moneyAct, { nil: undefined, freq: 2 }) }) },
  { weight: 2, arbitrary: fc.record({ op: fc.constant("crash" as const), at: fc.constant("call" as const), n: fc.integer({ min: 1, max: 12 }), act: moneyAct, beside: fc.option(moneyAct, { nil: undefined, freq: 2 }) }) },
  { weight: 4, arbitrary: fc.record({ op: fc.constant("fault" as const), fault: fc.constantFrom(...FAULTS), path: fc.constantFrom("create" as const, "after_create" as const, "after_create" as const, "any" as const), times: fc.integer({ min: 1, max: 12 }) }) },
  { weight: 2, arbitrary: fc.record({ op: fc.constant("tamper" as const), p: fc.nat(3), how: fc.constantFrom("amount" as const, "amount_and_hash" as const, "amount_hash_and_approval" as const, "expiry" as const, "approval_by_hand" as const, "planted_key" as const) }) },
  { weight: 2, arbitrary: fc.record({ op: fc.constant("bank" as const), t: fc.nat(3), to: fc.constantFrom("SENT" as const, "PAID" as const, "FAILED" as const) }) },
  { weight: 3, arbitrary: fc.record({ op: fc.constant("hook" as const), t: fc.nat(6), copies: fc.integer({ min: 1, max: 3 }), kind: fc.constantFrom("real" as const, "real" as const, "false_body" as const, "forged" as const, "other_company" as const) }) },
  { weight: 3, arbitrary: fc.record({ op: fc.constant("tick" as const), minutes: fc.constantFrom(1, 5, 25, 61, 24 * 60) }) },
  { weight: 2, arbitrary: fc.constant<Op>({ op: "copy" }) },
  { weight: 2, arbitrary: fc.record({ op: fc.constant("restore" as const), k: fc.nat(3) }) },
);

describe("a payment's life, at random", () => {
  it("the seven invariants hold after every step", async () => {
    await fc.assert(fc.asyncProperty(fc.boolean(), fc.array(anyOp, { minLength: 6, maxLength: 24, size: "max" }), (sandbox, ops) => live(ops, sandbox)), { numRuns: RUNS });
    if (process.env.PAYMENT_LIFE_RUNS) console.log(`${RUNS} lives, reached: ${JSON.stringify(reached)}`);
    for (const k of ["paid", "crashes", "restores", "hooks", "faults", "tampered", "stopped", "left"]) expect(reached[k] ?? 0, JSON.stringify(reached)).toBeGreaterThan(RUNS / 40);
  }, 7_200_000);
});
