// A few seeds of the storm (test/support/storm.ts): random people, bills, crashes, a bank that answers late, wrongly or
// never, and restored ledgers, over the real engine objects of two companies. More: STORM_SEEDS=1-500 STORM_STEPS=120
// STORM_MODE=test npx vitest run test/storm.test.ts. A failure prints the smallest plan found. Test money only; no network.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { planOf, shrink, Storm, T0, type Mode, type Seeded, type Step } from "./support/storm.js";

vi.mock("cloudflare:workers", () => ({ DurableObject: class { constructor(protected ctx: unknown, protected env: unknown) {} } }));
vi.mock("pdfkit", async (orig) => ({ ...(await orig<object>()), registerStdFonts: () => undefined }));

beforeAll(() => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(T0); });
// The object's own log lines (a crash writes many) say nothing this test asks; STORM_LOG=1 shows them.
beforeEach(() => { if (!process.env.STORM_LOG) for (const k of ["log", "info", "warn", "error"] as const) vi.spyOn(console, k).mockImplementation(() => undefined); });
afterEach(() => { vi.restoreAllMocks(); });
afterAll(() => { vi.useRealTimers(); });

const [from, to] = (process.env.STORM_SEEDS ?? "1-2").split("-").map(Number) as [number, number | undefined];
const STEPS = Number(process.env.STORM_STEPS ?? 60);
const MODES = (process.env.STORM_MODE ?? "test,secure,plain").split(",") as Mode[];

describe.each(MODES)("the storm, a company with the %s rules", (mode) => {
  let world: Seeded;
  beforeAll(async () => { world = await Storm.seed(mode); }, 120_000);
  const total: Record<string, number> = {};
  afterAll(() => { if (process.env.STORM_SEEDS) process.stdout.write(`${mode} ${JSON.stringify(Object.fromEntries(Object.entries(total).sort()))}\n`); });

  it.each(Array.from({ length: (to ?? from) - from + 1 }, (_, i) => from + i))("seed %i keeps every promise", { timeout: 600_000 }, async (seed) => {
    const plan = planOf(seed, STEPS);
    const s = Storm.from(world);
    s.bank.forgetful = !!process.env.STORM_FORGETFUL;
    const broken = await s.run(plan);
    if (process.env.STORM_LOG) process.stdout.write(`${s.log.join("\n")}\n`);
    for (const [k, v] of Object.entries(s.stats)) total[k] = (total[k] ?? 0) + v;
    if (broken && process.env.STORM_SHRINK !== "0") {
      const small = await shrink(world, plan, broken.promise);
      const again = Storm.from(world);
      const why = await again.run(small);
      throw new Error(`seed ${seed}: ${broken.message}\nsmallest plan (${small.length} steps): ${why?.message}\n${JSON.stringify(small)}\n${again.log.join("\n")}`);
    }
    expect(broken?.message, s.log.join("\n")).toBeUndefined();
  });
});

// The storm must be able to fail. Its bank is made to pay a request id as often as it is sent (the real one never does).
// A payout the bank takes in late, whose object dies at each call in turn: somewhere the next object sends it once more,
// and then one bill has two payouts, which the storm has to see. With the bank as it is, the same plans break nothing.
describe("the storm's own eyes", () => {
  const s = (op: Step["op"], r: Step["r"] = [0, 0, 0]): Step => ({ op, co: 0, r });
  const dyingAt = (n: number) => [s("bill", [0, 0.5, 0]), s("pay"), s("fault", [0.3, 0, 0.7]), s("crashAt", [Math.sqrt((n - 0.5) / 40), 0.9, 0]), s("approve"), s("alarm"), s("alarm"), s("sync")];
  it("sees a bill paid twice, and nothing wrong when the bank does as the real one", { timeout: 240_000 }, async () => {
    const world = await Storm.seed("test");
    const seen: number[] = [];
    for (let n = 20; n <= 40; n++) {
      const forgetful = Storm.from(world);
      forgetful.bank.forgetful = true;
      const broken = await forgetful.run(dyingAt(n));
      if (!broken) continue;
      expect(broken.promise).toBe("never paid twice");
      seen.push(n);
      const honest = Storm.from(world);
      expect((await honest.run(dyingAt(n)))?.message, honest.log.join("\n")).toBeUndefined();
      expect(honest.bank.resent, "sent once more, and refused by the bank").toBeGreaterThan(0);
      break;
    }
    expect(seen, "no plan made the engine send twice").not.toEqual([]);
  });
});
