// The coverage areas (test/coverage-areas.ts): since 2 December they are paths from the repository's root, so the money
// path's core outside src/ has floors too: Purser Cloud's engine (cloud/src/engine/), the payouts (src/payouts/), the
// relay Worker's Airwallex payout and gateway (worker/src/awxPayout.ts, awxGateway.ts), and the terms and the passkey
// challenge's domain (src/lib/terms.ts, challengeDomain.ts). Each was at 97.8% of lines or more that day, from the
// 330 test files that reach them, so the 90% floor holds with room.
import { describe, expect, it } from "vitest";
import { AREAS, areaCoverage } from "./coverage-areas.js";

const ROOT = "/repo";
const at = (covered: number, total: number) => ({ lines: { covered, total } });

describe("coverage areas", () => {
  it("cover the money path's core in src/, cloud/src and worker/src, each at 90% of lines", () => {
    expect(AREAS["cloud engine"]).toEqual({ prefixes: ["cloud/src/engine/"], floor: 90 });
    expect(AREAS.payouts).toEqual({ prefixes: ["src/payouts/"], floor: 90 });
    expect(AREAS["worker payouts"]).toEqual({ prefixes: ["worker/src/awxPayout.ts", "worker/src/awxGateway.ts"], floor: 90 });
    expect(AREAS["terms"]).toEqual({ prefixes: ["src/lib/terms.ts", "src/lib/challengeDomain.ts"], floor: 90 });
    expect(AREAS.policy).toEqual({ prefixes: ["src/policy/"], floor: 90 });
    expect(new Set(Object.values(AREAS).map((a) => a.floor))).toEqual(new Set([90]));
  });

  it("counts a file by its path from the root, on any platform, and fails an area under its floor", () => {
    const summary = {
      total: at(0, 0),
      "/repo/cloud/src/engine/object.ts": at(95, 100),
      "/repo/cloud/src/engineering.ts": at(0, 100), // not under cloud/src/engine/
      "C:\\repo\\src\\payouts\\requestId.ts": at(80, 100),
      "/repo/worker/src/awxPayout.ts": at(10, 10),
      "/repo/worker/src/awxPayoutUi.ts": at(0, 50), // a file name that only starts like one
    };
    const r = Object.fromEntries(areaCoverage(summary, ROOT).map((a) => [a.name, a]));
    expect(r["cloud engine"]).toMatchObject({ covered: 95, total: 100, ok: true });
    expect(areaCoverage({ "C:\\repo\\src\\payouts\\requestId.ts": at(80, 100) }, "C:\\repo").find((a) => a.name === "payouts")).toMatchObject({ covered: 80, total: 100, ok: false });
    expect(r["worker payouts"]).toMatchObject({ covered: 10, total: 10, ok: true });
    // An area with no measured file reads 100%: nothing of it ran unmeasured.
    expect(r.passkey).toMatchObject({ total: 0, pct: 100, ok: true });
  });
});
