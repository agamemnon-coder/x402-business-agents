// Purser Pulse (appliance/workstation/src/pulse.ts) reads /proc and /sys into rates; Purser Forge
// (appliance/workstation/src/forge.ts) hashes, encodes, makes UUIDs, decodes a JWT without ever calling it verified,
// takes a CIDR range apart and converts Unix time; what it cannot read it refuses.
import { describe, expect, it } from "vitest";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { busy, parseDisk, parseMem, parseNet, parseProc, parseStat, pulseSampler } from "../appliance/workstation/src/pulse.js";
import { cidr, encode, hash, jwt, time, uuid7, uuids } from "../appliance/workstation/src/forge.js";

describe("Pulse", () => {
  it("parses /proc's files", () => {
    const st = parseStat("cpu  100 0 100 800 0 0 0 0 0 0\ncpu0 50 0 50 400 0 0 0 0\ncpu1 50 0 50 400 0 0 0 0\nintr 1\n");
    expect(st.all).toEqual({ idle: 800, total: 1000 }); expect(st.cores).toHaveLength(2);
    expect(busy({ idle: 800, total: 1000 }, { idle: 850, total: 1100 })).toBe(50);
    expect(parseMem("MemTotal: 32768000 kB\nMemAvailable: 16384000 kB\nSwapTotal: 8388608 kB\nSwapFree: 8388608 kB\n")).toEqual({ total: 32000, available: 16000, used: 16000, swapTotal: 8192, swapUsed: 0 });
    expect(parseNet("h1\nh2\n    lo: 9 0 0 0 0 0 0 0 9 0\n wlan0: 1000 5 0 0 0 0 0 0 400 3\n")).toEqual({ wlan0: { rx: 1000, tx: 400 } });
    expect(parseDisk(" 259 0 nvme0n1 10 0 200 0 5 0 100 0 0 0 0\n 259 1 nvme0n1p1 1 0 2 0 1 0 1 0 0 0 0\n 7 0 loop0 1 0 2 0 0 0 0 0 0\n")).toEqual({ nvme0n1: { read: 102400, write: 51200 } });
    expect(parseProc("42 (Web Content) S 1 1 1 0 -1 0 0 0 0 0 30 12 0 0 20 0 1 0 1 1000 2560")).toEqual({ name: "Web Content", ticks: 42, rssPages: 2560 });
  });
  it("turns counters into rates against the read before, from a fake tree", () => {
    const root = mkdtempSync(join(tmpdir(), "pulse-")); let t = 0;
    const put = (p: string, s: string) => { mkdirSync(join(root, p, ".."), { recursive: true }); writeFileSync(join(root, p), s); };
    put("proc/stat", "cpu 100 0 100 800 0 0 0 0\ncpu0 100 0 100 800 0 0 0 0\n"); put("proc/meminfo", "MemTotal: 1024000 kB\nMemAvailable: 512000 kB\n");
    put("proc/net/dev", "a\nb\n eth0: 1000 0 0 0 0 0 0 0 500 0\n"); put("proc/diskstats", ""); put("proc/loadavg", "0.50 0.40 0.30 1/100 1"); put("proc/uptime", "3600.5 100");
    put("sys/class/thermal/thermal_zone0/temp", "55000"); put("sys/class/thermal/thermal_zone0/type", "x86_pkg_temp");
    put("sys/class/power_supply/BAT0/capacity", "77"); put("sys/class/power_supply/BAT0/status", "Charging");
    const s = pulseSampler({ root, now: () => t });
    const a = s.read(); expect(a).toMatchObject({ cpu: 0, uptime: 3601, load: [0.5, 0.4, 0.3], temps: [{ label: "x86_pkg_temp", c: 55 }], battery: { percent: 77, status: "Charging" } });
    t = 2000; put("proc/stat", "cpu 200 0 200 900 0 0 0 0\ncpu0 200 0 200 900 0 0 0 0\n"); put("proc/net/dev", "a\nb\n eth0: 5000 0 0 0 0 0 0 0 1500 0\n");
    const b = s.read(); expect(b.cpu).toBe(66.7); expect(b.net).toEqual({ rx: 2000, tx: 500 }); expect(b.mem.used).toBe(500);
  });
});

describe("Forge", () => {
  it("hashes: the known vectors of the empty string and 'abc'", () => {
    expect(hash({ text: "" }).sha256).toBe("e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
    expect(hash({ text: "abc" })["sha3-256"]).toBe("3a985da74fe225b2045c172d6bd390bd855f086e3e9d525b46bfe24511431532");
    expect(hash({ base64: "YWJj" }).sha256).toBe(hash({ text: "abc" }).sha256);
  });
  it("encodes both ways and refuses a decode that is not valid", () => {
    expect(encode({ text: "héllo/?", as: "base64url", dir: "encode" }).out).toBe("aMOpbGxvLz8");
    expect(encode({ text: "68656c6c6f", as: "hex", dir: "decode" }).out).toBe("hello");
    expect(() => encode({ text: "zz", as: "hex", dir: "decode" })).toThrow(/not hex/);
    expect(() => encode({ text: "%E0%A4%A", as: "url", dir: "decode" })).toThrow(/not URL-encoded/);
  });
  it("UUID v7 carries its time and the right version and variant bits; v4 are unique", () => {
    const u = uuid7(0x017f22e279b0, new Uint8Array(10));
    expect(u).toBe("017f22e2-79b0-7000-8000-000000000000");
    const x = uuids({ count: 20 }); expect(new Set(x.v4).size).toBe(20); for (const v of x.v7) expect(v).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  });
  it("a JWT is decoded, never called verified; not a JWT is refused", () => {
    const t = `${Buffer.from('{"alg":"HS256"}').toString("base64url")}.${Buffer.from('{"sub":"x","exp":1700000000}').toString("base64url")}.c2ln`;
    expect(jwt({ token: t })).toMatchObject({ header: { alg: "HS256" }, claims: { sub: "x" }, times: { expires: "2023-11-14T22:13:20.000Z" }, verified: false });
    expect(() => jwt({ token: "a.b" })).toThrow(/not a JWT/);
  });
  it("CIDR and time", () => {
    expect(cidr({ range: "10.1.2.3/24" })).toEqual({ network: "10.1.2.0", broadcast: "10.1.2.255", first: "10.1.2.1", last: "10.1.2.254", mask: "255.255.255.0", addresses: 256, hosts: 254 });
    expect(cidr({ range: "192.168.0.7/32" })).toMatchObject({ network: "192.168.0.7", hosts: 1 });
    expect(() => cidr({ range: "300.0.0.0/8" })).toThrow();
    expect(time({ value: "1700000000" }).iso).toBe("2023-11-14T22:13:20.000Z");
    expect(time({ value: "2023-11-14T22:13:20Z" }).seconds).toBe(1700000000);
    expect(() => time({ value: "nope" })).toThrow();
  });
});
