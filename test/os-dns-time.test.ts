// P06-034: DNS over TLS with DNSSEC, and NTS-authenticated time, as the image ships them.
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("Purser OS DNS and time", () => {
  it("resolved: DoT and DNSSEC on, no fallback, no LLMNR/mDNS", () => {
    const d = "appliance/mkosi.extra/usr/lib/systemd/resolved.conf.d/";
    const s = readdirSync(d).map((f) => readFileSync(d + f, "utf8")).join("\n");
    for (const k of ["DNSOverTLS=yes", "DNSSEC=yes", "FallbackDNS=\n", "LLMNR=no", "MulticastDNS=no"]) expect(s).toContain(k);
  });
  it("chrony uses NTS sources; timesyncd asks nobody", () => {
    expect(readFileSync("appliance/mkosi.extra/usr/lib/purser/chrony.conf", "utf8")).toMatch(/^(server|pool) \S+ .*\bnts\b/m);
    expect(readFileSync("appliance/mkosi.extra/usr/lib/systemd/timesyncd.conf.d/" + readdirSync("appliance/mkosi.extra/usr/lib/systemd/timesyncd.conf.d/")[0], "utf8")).toMatch(/^NTP=$/m);
  });
});
