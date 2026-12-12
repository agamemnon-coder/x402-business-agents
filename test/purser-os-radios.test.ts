// Radios (appliance/workstation/src/radios.ts): read from rfkill; airplane mode when every present radio is off; only
// the known radio names reach rfkill; turning one on is a gated action with PIN and key, done by the root gate.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { parseRadios, rfkillArgs } from "../appliance/workstation/src/radios.js";
import { Outward, describe as describeGated } from "../appliance/workstation/src/gated.js";
import { actionById } from "../appliance/workstation/src/actions.js";

const rf = (devs: [string, string, string][]) => JSON.stringify({ rfkilldevices: devs.map(([type, soft, hard], id) => ({ id, type, device: "x", soft, hard })) });

describe("radios", () => {
  it("reads rfkill: on, off, the hardware switch, airplane mode", () => {
    expect(parseRadios(rf([["bluetooth", "unblocked", "unblocked"], ["wlan", "blocked", "unblocked"]]))).toMatchObject({ airplane: false, radios: [{ radio: "bluetooth", on: true }, { radio: "wlan", on: false }, { radio: "wwan", present: false }] });
    expect(parseRadios(rf([["bluetooth", "blocked", "unblocked"], ["wlan", "unblocked", "blocked"]])).airplane).toBe(true);
    expect(parseRadios(rf([["wlan", "unblocked", "blocked"]])).radios[1]).toMatchObject({ on: false, hardBlocked: true });
    expect(parseRadios("not json")).toMatchObject({ airplane: false });
  });

  it("only the known radio names reach rfkill", () => {
    expect(rfkillArgs(false, "all")).toEqual(["block", "all"]);
    expect(rfkillArgs(true, "bluetooth")).toEqual(["unblock", "bluetooth"]);
    for (const bad of ["0; reboot", "--output", "uwb", ""]) expect(() => rfkillArgs(true, bad)).toThrow();
  });

  it("on needs PIN and key and is done by the gate; off is one press", () => {
    expect(actionById("call.radios.on")).toMatchObject({ gate: "pin+key", roles: ["operator"] });
    expect(actionById("call.radios.off")!.gate).toBe("none");
    expect(Outward.safeParse({ kind: "radio.on", radio: "all" }).success).toBe(true);
    expect(Outward.safeParse({ kind: "radio.on", radio: "nfc" }).success).toBe(false);
    expect(describeGated({ kind: "radio.on", radio: "all" }).title).toMatch(/airplane mode/);
    expect(readFileSync("appliance/workstation/bin/purser-gated.ts", "utf8")).toContain('case "radio.on"');
  });
});
