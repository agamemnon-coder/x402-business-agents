// P20-016: reconciliation mismatches, a ledger behind the bank and a disagreeing rail reach Sentinel Guard as payment
// refusals, by reason, per company. A rail that does not answer is its own calm finding (24 Dec), not a refusal.
import { describe, expect, it } from "vitest";
import { runDetectors } from "../src/guard/detectors.js";
import { GuardEvent } from "../src/guard/types.js";

const ev = (i: number, kind: string, tenant = "t_alpha") => GuardEvent.parse({ id: `audit:${i}`, tenant, at: "2026-12-10T12:00:00.000Z", source: "audit", kind });

describe("reconciliation and rail signals", () => {
  it("three reconcile differences make a finding; the rail being down is one of its own, and no refusal", () => {
    const es = [1, 2, 3].map((i) => ev(i, "reconcile.difference")).concat([4, 5, 6].map((i) => ev(i, "airwallex.unavailable")));
    const f = runDetectors(es, new Date("2026-12-10T12:05:00Z")).filter((x) => x.kind === "payment-refusals").map((x) => x.id.split(":").slice(-2).join(":")).sort();
    expect(f).toEqual(["reason:reconcile.difference"]);
    expect(runDetectors(es, new Date("2026-12-10T12:05:00Z")).find((x) => x.kind === "bank-outage")).toMatchObject({ severity: "medium", count: 3 });
  });
  it("another company's events stay its own", () => {
    const es = [1, 2, 3].map((i) => ev(i, "transfer.ledger_behind", "t_beta"));
    expect(runDetectors(es, new Date("2026-12-10T12:05:00Z")).every((x) => x.tenant === "t_beta")).toBe(true);
  });
});
