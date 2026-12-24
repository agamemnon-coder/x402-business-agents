// The rule for joining the pattern watch to Sentinel's detectors (src/guard/watch/port.ts join): of no kind of attack may
// more of the money be paid with the two together than with the detectors alone. One test per kind, on the made-up firms
// the rules were tuned on, with a ledger that does not say who typed a bill in (as it is today). It measures the
// detectors of this checkout: change them, and this asks the question again. No network.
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
    const r = attacked(cases, ["rows", "joined"]), paid = (g: "rows" | "joined") => r[g].reduce((a, x) => a + x.lostStops, 0);
    expect(paid("joined")).toBeLessThanOrEqual(paid("rows"));
  }, 60_000);
});
