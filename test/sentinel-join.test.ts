// The rule for the pattern watch beside Sentinel's detectors, asked of the laboratory: of no kind of attack may more of the
// money be paid with the two together than with the detectors alone, whether a person lifts a paused agent the next working
// day or nobody ever does. test/sentinel-beside.test.ts proves it from the code; this asks one kind of attack at a time, on
// the made-up firms the rules were tuned on, with a ledger that does not say who typed a bill in. No network.
import { describe, expect, it } from "vitest";
import { ATTACKS, lay } from "../scripts/sentinel-lab/attacks.js";
import { attacked, type Case } from "../scripts/sentinel-lab/measure.js";
import { rand } from "../scripts/sentinel-lab/rand.js";
import { TUNE_SEED, unsigned } from "../scripts/sentinel-lab/run.js";
import { makeFirm, type Firm } from "../scripts/sentinel-lab/world.js";

const FIRMS = 36;
const firms: Firm[] = [];
for (let i = 0; firms.length < FIRMS; i++) { const f = makeFirm(TUNE_SEED, i); if (!f.heldOut) firms.push(f); }

describe("joined never lets more be paid than the detectors alone", () => {
  it.each(ATTACKS)("%s", (kind) => {
    const cases = firms.flatMap((firm): Case[] => { const laid = lay(kind, firm, rand(TUNE_SEED, "attack", firm.id, kind)); return laid ? [{ firm: { ...firm, facts: unsigned(firm.facts) }, laid: { ...laid, facts: unsigned(laid.facts) } }] : []; });
    expect(cases.length).toBeGreaterThanOrEqual(3);
    const r = attacked(cases, ["rows", "joined"]), paid = (g: "rows" | "joined", how: "lostStops" | "lostPaused") => r[g].map((x) => x[how]);
    // Case by case, not only in sum.
    for (const how of ["lostStops", "lostPaused"] as const) paid("joined", how).forEach((x, i) => expect(x).toBeLessThanOrEqual(paid("rows", how)[i]!));
  }, 60_000);
});
