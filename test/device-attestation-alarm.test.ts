// Failed attestations and boot changes on a Purser OS laptop raise Sentinel Guard (P20-013). A quote that fails is
// audited (notary.device_attestation_failed); one that fails because the measured boot is not the one the policy
// allows (a changed or rolled-back kernel, firmware or UKI: PCRs not allowed, PCR 11 not blessed, an IMA list that does
// not match) is also audited as notary.device_boot_changed. Breaks if either is not raised, or a boot change is not high.
import { describe, expect, it } from "vitest";
import { BOOT_CHANGE_CODES } from "../src/notary/deviceFeed.js";
import { runDetectors } from "../src/guard/detectors.js";
import { toGuardEvent } from "../src/guard/types.js";

const now = new Date("2026-12-10T10:05:00Z");
const ev = (id: string, kind: string) => toGuardEvent({ id, tenant: "t_acme", at: "2026-12-10T10:00:00.000Z", source: "audit", kind })!;
const found = (kinds: string[], detector: string) => runDetectors(kinds.map((k, i) => ev(`audit:${i + 1}`, k)), now).filter((f) => f.kind === detector).map((f) => f.severity);

describe("device attestation alarms", () => {
  it("names the boot-measurement failures", () => {
    expect([...BOOT_CHANGE_CODES].sort()).toEqual(["ima_mismatch", "pcr11_not_blessed", "pcr_not_allowed"]);
  });
  it("one failed attestation is medium, three are high", () => {
    expect(found(["notary.device_attestation_failed"], "device-attestation-failed")).toEqual(["medium"]);
    expect(found(Array(3).fill("notary.device_attestation_failed"), "device-attestation-failed")).toEqual(["high"]);
  });
  it("a boot change is high at once", () => {
    expect(found(["notary.device_boot_changed"], "device-boot-changed")).toEqual(["high"]);
  });
});
