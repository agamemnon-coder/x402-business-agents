// P07-009 / P07-008 in the guard: every minute the guard asks the TPM-anchored checks. A recovery the TPM counted with no
// line in the record (the record was edited), or an image below the security version, is a critical finding: alert
// and lock the screen at once, and propose dropping the link to N1 (a person confirms with the PIN and key).
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { collect, detect, emptyState, plan, type GuardEnv, type Signals } from "../appliance/shell/src/guard.js";

const quiet: Signals = { at: "2026-12-11T23:00:00.000Z", usb_blocked: 0, pin_failures: 0, pin_locked: false, journal_ok: true, selftest: null, fw_drops: 0, link: "", defense: [], honey_reads: 0, recovery_ok: true, svn_ok: true };

describe("the guard reads the recovery record and the security version", () => {
  it("a recovery with no line in the record is critical: alert and lock now, drop the link on a person's word", () => {
    const f = detect({ ...quiet, recovery_ok: false }, emptyState().last);
    expect(f).toEqual([expect.objectContaining({ kind: "recovery-record", severity: "critical" })]);
    const p = plan(f);
    expect(p.auto.map((a) => a.action).sort()).toEqual(["alert", "lock_screen"]);
    expect(p.proposals.map((a) => a.action)).toEqual(["drop_link"]);
  });

  it("an image below the TPM's security version is critical too", () => {
    expect(detect({ ...quiet, svn_ok: false }, emptyState().last)).toEqual([expect.objectContaining({ kind: "security-version", severity: "critical" })]);
  });

  it("finds nothing when both hold, or when the checks could not run (no TPM, not installed)", () => {
    expect(detect(quiet, emptyState().last)).toEqual([]);
    expect(detect({ ...quiet, recovery_ok: null, svn_ok: null }, emptyState().last)).toEqual([]);
  });

  it("collects both from their scripts' exit status: 0 holds, 1 fails, anything else unknown", () => {
    const env = (rec: number | null, svn: number | null): GuardEnv => ({ root: mkdtempSync(join(tmpdir(), "guard-rec-")), now: () => Date.parse(quiet.at), log: () => undefined,
      run: (cmd) => cmd[0] === "/usr/libexec/purser/purser-recovery-record" ? { status: rec, stdout: "" } : cmd[0] === "/usr/libexec/purser/purser-svn" ? { status: svn, stdout: "" } : { status: 1, stdout: "" } });
    expect(collect(env(0, 0))).toMatchObject({ recovery_ok: true, svn_ok: true });
    expect(collect(env(1, 1))).toMatchObject({ recovery_ok: false, svn_ok: false });
    expect(collect(env(127, null))).toMatchObject({ recovery_ok: null, svn_ok: null });
  });
});
