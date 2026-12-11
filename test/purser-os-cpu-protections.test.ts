// P05-031 / P06-011: the Security Center reads which CPU control-flow protections this laptop has and uses (Intel CET
// shadow stack and IBT; Arm PAC and BTI) and which CPU vulnerabilities the kernel reports unmitigated. Read only: it
// enables nothing, it says what is there, so a laptop without them is named, never silently counted as protected.
import { describe, expect, it } from "vitest";
import { cpuProtections } from "../appliance/hardening/src/cpu.js";

const INTEL = "processor\t: 0\nvendor_id\t: GenuineIntel\nflags\t\t: fpu vme sse2 ibt user_shstk\n\nprocessor\t: 1\nflags\t\t: fpu vme sse2 ibt user_shstk\n";
const OLD_INTEL = "processor\t: 0\nvendor_id\t: GenuineIntel\nflags\t\t: fpu vme sse2\n";
const ARM = "processor\t: 0\nFeatures\t: fp asimd paca pacg bti\n";

describe("CPU protections (P05-031)", () => {
  it("names CET shadow stack and IBT when the kernel reports them on every CPU", () => {
    const r = cpuProtections(INTEL, {});
    expect(r.controls).toEqual([
      { id: "cet_shadow_stack", on: true }, { id: "cet_ibt", on: true }, { id: "arm_pac", on: false }, { id: "arm_bti", on: false },
    ]);
    expect(r.control_flow).toBe("protected");
  });

  it("an older CPU without them is 'unprotected', never counted as protected", () => {
    expect(cpuProtections(OLD_INTEL, {}).control_flow).toBe("unprotected");
    expect(cpuProtections("", {}).control_flow).toBe("unknown");
  });

  it("a flag on only some CPUs does not count", () => {
    const mixed = "processor\t: 0\nflags\t\t: ibt user_shstk\n\nprocessor\t: 1\nflags\t\t: fpu\n";
    expect(cpuProtections(mixed, {}).controls.filter((c) => c.on)).toEqual([]);
  });

  it("reads Arm PAC and BTI from Features", () => {
    const r = cpuProtections(ARM, {});
    expect(r.controls.filter((c) => c.on).map((c) => c.id)).toEqual(["arm_pac", "arm_bti"]);
    expect(r.control_flow).toBe("protected");
  });

  it("lists every vulnerability the kernel reports as vulnerable, and only those", () => {
    const r = cpuProtections(INTEL, { spectre_v2: "Mitigation: Enhanced / Automatic IBRS", retbleed: "Vulnerable", mds: "Not affected", gds: "Vulnerable: No microcode" });
    expect(r.vulnerable).toEqual(["gds", "retbleed"]);
  });

  it("a vulnerability name or text from the kernel never carries more than it should", () => {
    const r = cpuProtections(INTEL, { "../etc": "Vulnerable", ["x".repeat(80)]: "Vulnerable", ok_name: "Vulnerable\u0000<script>" });
    expect(r.vulnerable).toEqual(["ok_name"]);
  });
});
