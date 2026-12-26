// Purser OS Devices (USB, power, boot) and the firewall's drops: parsers of what the machine says, and the refusals.
import { describe, expect, it } from "vitest";
import { parseUsbguard, parsePower, parseBlame, parseBootTime, sampleDevices } from "../appliance/workstation/src/devices.js";
import { parseDrops, firewallView, sampleFirewall } from "../appliance/workstation/src/firewall.js";

describe("Devices", () => {
  it("reads usbguard list-devices: policy, id, name, port, and flags a keyboard that is not allowed", () => {
    const d = parseUsbguard(`1: allow id 1d6b:0002 serial "0000:00:14.0" name "xHCI Host Controller" hash "a" parent-hash "b" via-port "usb1" with-interface 09:00:00 with-connect-type ""
7: block id 05ac:024f serial "" name "USB Keyboard" hash "c" parent-hash "a" via-port "1-2" with-interface { 03:01:01 03:00:00 } with-connect-type "hotplug"
8: allow id 1050:0407 serial "" name "YubiKey OTP+FIDO+CCID" hash "d" parent-hash "a" via-port "1-3" with-interface { 03:01:01 0b:00:00 03:00:00 } with-connect-type "hotplug"`);
    expect(d.map((x) => [x.n, x.policy, x.id])).toEqual([[1, "allow", "1d6b:0002"], [7, "block", "05ac:024f"], [8, "allow", "1050:0407"]]);
    expect(d[1]!.kinds).toContain("keyboard");
    expect(d[1]!.risk).toMatch(/keystroke/);
    expect(d[2]!.kinds).toContain("security key");
    expect(d[0]!.risk).toBeNull();
  });
  it("a name with a quote or a control byte is never taken as more fields", () => {
    const d = parseUsbguard(`3: allow id 1234:5678 serial "" name "evil\\" policy \\"allow" hash "x" via-port "1-4" with-interface 08:06:50 with-connect-type "hotplug"`);
    expect(d).toHaveLength(1); expect(d[0]!.policy).toBe("allow"); expect(d[0]!.kinds).toEqual(["storage"]);
  });
  it("reads a battery: percent, wear, cycles, the charge limit and the draw", () => {
    const p = parsePower({ BAT0: { type: "Battery", capacity: "81", status: "Discharging", energy_full: "45000000", energy_full_design: "57000000", cycle_count: "212", charge_control_end_threshold: "80", power_now: "8400000" }, AC: { type: "Mains", online: "0" } });
    expect(p.batteries[0]).toMatchObject({ name: "BAT0", percent: 81, wear: 21, cycles: 212, limit: 80, watts: 8.4, status: "Discharging" });
    expect(p.ac).toBe(false);
  });
  it("reads systemd-analyze blame and time", () => {
    expect(parseBlame("5.120s NetworkManager-wait-online.service\n 812ms purser-guard.service\n1min 2.5s fwupd-refresh.service\ngarbage")).toEqual([{ unit: "fwupd-refresh.service", ms: 62500 }, { unit: "NetworkManager-wait-online.service", ms: 5120 }, { unit: "purser-guard.service", ms: 812 }]);
    expect(parseBootTime("Startup finished in 3.112s (firmware) + 1.201s (loader) + 1.5s (kernel) + 4.022s (initrd) + 10.2s (userspace) = 20.035s\ngraphical.target reached after 9.9s in userspace.")).toEqual({ phases: [{ phase: "firmware", ms: 3112 }, { phase: "loader", ms: 1201 }, { phase: "kernel", ms: 1500 }, { phase: "initrd", ms: 4022 }, { phase: "userspace", ms: 10200 }], totalMs: 20035, graphicalMs: 9900 });
  });
  it("the sample says it is a sample", () => { expect(sampleDevices(0).sample).toBe(true); });
});

describe("Firewall drops", () => {
  const now = Date.parse("2026-12-12T10:00:00Z");
  const L = (min: number, m: string) => ({ at: new Date(now - min * 60_000).toISOString(), message: m });
  it("parses the kernel's purser-nft lines and nothing else", () => {
    const d = parseDrops([L(1, "purser-nft-in-drop: IN=wlan0 OUT= MAC=aa SRC=198.51.100.7 DST=192.168.1.20 LEN=60 PROTO=TCP SPT=51515 DPT=23"), L(2, "purser-nft-out-drop: IN= OUT=wlan0 SRC=192.168.1.20 DST=203.0.113.9 PROTO=UDP SPT=5353 DPT=5353"), L(3, "some other line SRC=1.2.3.4"), L(4, "purser-nft-in-drop: SRC=<script> DPT=22")]);
    expect(d.map((x) => [x.dir, x.src, x.dport, x.proto])).toEqual([["in", "198.51.100.7", 23, "TCP"], ["out", "192.168.1.20", 5353, "UDP"]]);
  });
  it("reads firewalld's own prefixes too (LogDenied=unicast on the workstation)", () => {
    const d = parseDrops([L(1, "filter_IN_purser_DROP: IN=wlp0s20f3 OUT= MAC=aa SRC=203.0.113.5 DST=192.168.1.20 LEN=44 PROTO=TCP SPT=40000 DPT=3389"), L(2, "filter_FWD_purser_REJECT: IN=wlp0s20f3 SRC=192.0.2.9 PROTO=UDP DPT=53"), L(3, "filter_IN_x_ACCEPT: SRC=192.0.2.1 DPT=1")]);
    expect(d.map((x) => [x.dir, x.src, x.dport])).toEqual([["in", "203.0.113.5", 3389], ["fwd", "192.0.2.9", 53]]);
  });
  it("counts per minute for the last hour, the top sources and ports, and names the port", () => {
    const d = parseDrops([L(1, "purser-nft-in-drop: SRC=198.51.100.7 PROTO=TCP DPT=23"), L(1, "purser-nft-in-drop: SRC=198.51.100.7 PROTO=TCP DPT=22"), L(30, "purser-nft-in-drop: SRC=203.0.113.5 PROTO=TCP DPT=23"), L(90, "purser-nft-in-drop: SRC=203.0.113.5 PROTO=TCP DPT=23")]);
    const v = firewallView(d, new Date(now));
    expect(v.perMinute).toHaveLength(60); expect(v.perMinute.reduce((a, b) => a + b, 0)).toBe(3);
    expect(v.total).toBe(3);
    expect(v.sources[0]).toEqual({ key: "198.51.100.7", n: 2 });
    expect(v.ports[0]).toMatchObject({ key: 23, n: 2, service: "telnet" });
  });
  it("the sample says it is a sample", () => { expect(sampleFirewall(now).sample).toBe(true); });
});
