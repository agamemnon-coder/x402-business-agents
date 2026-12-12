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

// X-591-134: /dev/rfkill is the gate's alone; the gate turns a radio off on request with no PIN, and nothing on.
describe("radios: only the gate changes a radio (X-591-134)", () => {
  it("the device has no uaccess for the seat: the gate's group writes, everyone reads", () => {
    const rule = readFileSync("appliance/workstation/rootfs/usr/lib/udev/rules.d/70-purser-rfkill.rules", "utf8").split("\n").filter((l) => l && !l.startsWith("#"));
    expect(rule).toEqual(['KERNEL=="rfkill", SUBSYSTEM=="misc", GROUP="purser-gate", MODE="0664", TAG-="uaccess"']);
  });

  it("the gate turns a radio off with no PIN, audited; a radio it does not know, or 'on' this way, is refused", async () => {
    const { createGated } = await import("../appliance/workstation/src/gated.js");
    const { createAudit } = await import("../appliance/workstation/src/audit.js");
    const { newHybridKeys } = await import("../appliance/shell/src/admin.js");
    const audit = createAudit(newHybridKeys());
    const off: string[] = [];
    let prompted = 0;
    const g = createGated({ state: () => ({ pinRecord: null, key: null, lockout: { failures: 0, lockouts: 0, locked_until: 0 } }), saveLockout: () => undefined, phrase: ["a", "b", "c"], audit,
      prompt: async () => { prompted++; return null; }, execute: async () => ({ summary: "x" }), radioOff: (r) => { off.push(r); } });
    expect(await g.handle(JSON.stringify({ op: "radio.off", radio: "wlan" }))).toEqual({ ok: true });
    expect(await g.handle(JSON.stringify({ op: "radio.off", radio: "all" }))).toEqual({ ok: true });
    expect(off).toEqual(["wlan", "all"]);
    expect(prompted).toBe(0);
    for (const bad of [{ op: "radio.off", radio: "0; reboot" }, { op: "radio.on", radio: "wlan" }, { op: "radio.off", radio: "wlan", on: true }]) expect(await g.handle(JSON.stringify(bad))).toMatchObject({ ok: false, code: "not_in_api" });
    expect(off).toEqual(["wlan", "all"]);
    expect(audit.lines().map((l) => (JSON.parse(l) as { entry: { action: string; outcome: string } }).entry).map((e) => `${e.action}:${e.outcome}`)).toEqual(["radio.off:done", "radio.off:done"]);
    // A gate without the hook turns nothing off.
    const bare = createGated({ state: () => ({ pinRecord: null, key: null, lockout: { failures: 0, lockouts: 0, locked_until: 0 } }), saveLockout: () => undefined, phrase: ["a", "b", "c"], audit, prompt: async () => null, execute: async () => ({ summary: "x" }) });
    expect(await bare.handle(JSON.stringify({ op: "radio.off", radio: "all" }))).toMatchObject({ ok: false, code: "unavailable" });
  });
});
