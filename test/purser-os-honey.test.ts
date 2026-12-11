// Honeyfiles on Purser OS (X-PLAN-051, the OS half): decoy credentials planted on the device at first start, made there
// (never a token in the repository), watched by the kernel's audit for any read. A read is an intruder looking where
// keys are kept: the guard raises a critical finding, locks every session and proposes dropping the notary link.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { collect, detect, emptyState, plan, type GuardEnv, type Signals } from "../appliance/shell/src/guard.js";

const quiet: Signals = { at: "2026-12-11T15:00:00.000Z", usb_blocked: 0, pin_failures: 0, pin_locked: false, journal_ok: true, selftest: null, fw_drops: 0, link: "", defense: [], honey_reads: 0 };
const PLANT = "appliance/mkosi.extra/usr/libexec/purser/purser-honey-plant";

describe("a read of a honeyfile", () => {
  it("is a critical finding that locks every session and proposes dropping the link", () => {
    const f = detect({ ...quiet, honey_reads: 1 }, emptyState().last);
    expect(f).toEqual([expect.objectContaining({ kind: "honeyfile-read", severity: "critical" })]);
    const p = plan(f);
    expect(p.auto.map((x) => x.action).sort()).toEqual(["alert", "lock_screen"]);
    expect(p.proposals.map((x) => x.action)).toEqual(["drop_link"]);
  });
  it("is nothing when no decoy was read", () => {
    expect(detect(quiet, emptyState().last)).toEqual([]);
  });
  it("is counted from the audit records of the last ten minutes under the purser-honey key", () => {
    const raw = ["type=SYSCALL msg=audit(1765465200.1:10): arch=c000003e syscall=257 success=yes key=\"purser-honey\"", "type=PATH msg=audit(1765465200.1:10): name=\"/etc/purser/honey/airwallex-live.env\"", "type=SYSCALL msg=audit(1765465201.2:11): syscall=257 key=\"purser-honey\""].join("\n");
    const env = (out: string, status = 0): GuardEnv => ({ root: mkdtempSync(join(tmpdir(), "honey-")), now: () => Date.parse(quiet.at), log: () => undefined,
      run: (cmd) => (cmd[0] === "ausearch" ? { status, stdout: out } : { status: 1, stdout: "" }) });
    expect(collect(env(raw)).honey_reads).toBe(2);
    expect(collect(env("<no matches>\n", 1)).honey_reads).toBe(0);
  });
});

describe("the decoys and their watch", () => {
  it("the audit rules watch the decoys' directory for reads", () => {
    expect(readFileSync("appliance/mkosi.extra/usr/lib/purser/audit/purser.rules", "utf8")).toMatch(/^-w \/etc\/purser\/honey\/ -p r -k purser-honey$/m);
    expect(readFileSync("appliance/workstation/rootfs/etc/audit/rules.d/50-purser-workstation.rules", "utf8")).toMatch(/^-w \/etc\/purser\/honey\/ -p r -k purser-honey$/m);
  });
  it("are planted on the device once, each with a fresh honeytoken, readable by root only", () => {
    const root = mkdtempSync(join(tmpdir(), "honey-plant-"));
    const r = spawnSync("bash", [PLANT], { env: { ...process.env, PURSER_HONEY_DIR: join(root, "honey") }, encoding: "utf8" });
    expect(r.status).toBe(0);
    const files = readdirSync(join(root, "honey")).filter((f) => !f.startsWith("."));
    expect(files.length).toBeGreaterThanOrEqual(2);
    const tokens = files.map((f) => readFileSync(join(root, "honey", f), "utf8").match(/pck_kHONEY[A-Za-z0-9]{7}_[A-Za-z0-9_-]{20,}/)?.[0]);
    expect(tokens.every(Boolean)).toBe(true);
    expect(new Set(tokens).size).toBe(tokens.length);
    for (const f of files) expect((statSync(join(root, "honey", f)).mode & 0o777).toString(8)).toBe("400");
    // Run again: nothing is replaced (the marker says they are planted).
    const before = files.map((f) => readFileSync(join(root, "honey", f), "utf8"));
    expect(spawnSync("bash", [PLANT], { env: { ...process.env, PURSER_HONEY_DIR: join(root, "honey") } }).status).toBe(0);
    expect(files.map((f) => readFileSync(join(root, "honey", f), "utf8"))).toEqual(before);
  });
  it("the script carries no token: every decoy is made on the device", () => {
    expect(readFileSync(PLANT, "utf8")).not.toMatch(/kHONEY[A-Za-z0-9]{7}_/);
  });
  it("is started at boot by its own unit, before the guard", () => {
    const unit = readFileSync("appliance/mkosi.extra/usr/lib/systemd/system/purser-honey-plant.service", "utf8");
    expect(unit).toMatch(/ExecStart=\/usr\/libexec\/purser\/purser-honey-plant/);
    expect(unit).toMatch(/Before=purser-guard\.timer/);
    expect(readFileSync("appliance/mkosi.extra/usr/lib/systemd/system-preset/10-purser.preset", "utf8")).toMatch(/^enable purser-honey-plant\.service$/m);
  });
});
