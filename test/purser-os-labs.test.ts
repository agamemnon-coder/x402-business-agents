// Labs and the test environment (appliance/workstation/src/labs.ts, bin/purser-desk-test.ts): every beta names an app
// that exists; the test environment runs the sample backend only, on its own loopback port, with no credential and no
// network beyond the loopback; it is bundled and never enabled at boot.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { LABS, TEST_HOME, TEST_PORT, TEST_UNIT, testHomeOk } from "../appliance/workstation/src/labs.js";
import { APPS, CALL_IDS } from "../appliance/workstation/src/actions.js";
import { PORT } from "../appliance/workstation/src/desk.js";
import { PROGRAMS } from "../appliance/workstation/scripts/bundle.js";

const W = "appliance/workstation";
describe("Labs and the test environment", () => {
  it("every beta names an app that exists; the test environment has its own action", () => {
    for (const l of LABS) expect((APPS as readonly string[]).includes(l.app), l.id).toBe(true);
    expect(new Set(LABS.map((l) => l.id)).size).toBe(LABS.length);
    expect((CALL_IDS as readonly string[]).includes("labs.open_test")).toBe(true);
  });

  it("runs on a home of its own, on its own loopback port, and refuses any other home", () => {
    const bin = readFileSync(`${W}/bin/purser-desk-test.ts`, "utf8");
    expect(bin).not.toMatch(/sampleBackend|sample-kb/);
    expect(bin.indexOf("testHomeOk(home)")).toBeLessThan(bin.indexOf('await import("../src/live.js")'));
    expect(bin).toContain("listenLocal(");
    expect(TEST_PORT).not.toBe(PORT);
    expect(testHomeOk(`/home/max/.local/state/${TEST_HOME}`)).toBe(true);
    for (const bad of ["/home/max", "/home/max/.local/state/purser-test-home/../..", "/tmp/purser-test-home", "/home/max/Purser"]) expect(testHomeOk(bad), bad).toBe(false);
  });

  it("its unit: its own home, no credential, no network beyond the loopback, no Unix socket, not enabled at boot", () => {
    const unit = readFileSync(`${W}/rootfs/usr/lib/systemd/user/${TEST_UNIT}`, "utf8");
    expect(unit).toMatch(new RegExp(`^Environment=HOME=%S/${TEST_HOME}$`, "m"));
    expect(unit).toMatch(/^RestrictAddressFamilies=AF_INET$/m);
    expect(unit).not.toMatch(/LoadCredential/);
    expect(unit).toMatch(/^IPAddressDeny=any$/m);
    expect(unit).toMatch(/^IPAddressAllow=localhost$/m);
    expect(unit).toMatch(/^NoNewPrivileges=yes$/m);
    expect(unit).not.toMatch(/^\[Install\]/m);
    expect(readFileSync(`${W}/Containerfile`, "utf8")).not.toContain(`enable ${TEST_UNIT}`);
  });

  it("is bundled with the other programs", () => {
    expect((PROGRAMS as readonly string[]).includes("purser-desk-test")).toBe(true);
  });
});
