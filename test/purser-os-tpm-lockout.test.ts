// P05-007: the TPM's dictionary-attack lockout, set once on the device: a PIN guessed against the TPM (the disk
// unlock, the boot TOTP, the duress check) locks the TPM after 32 failures, one try comes back each 10 minutes, and the
// lockout hierarchy itself waits 24 hours after a failed use. The safe recovery: wait (the counter decays), or the lost
// path's TPM2_Clear, which ends every sealed key (purser-lost-wipe). Nothing here resets the counter.
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, chmodSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SCRIPT = "appliance/mkosi.extra/usr/libexec/purser/purser-tpm-lockout";
const UNIT = "appliance/mkosi.extra/usr/lib/systemd/system/purser-tpm-lockout.service";

/** A stand-in tpm2_dictionarylockout that records its arguments and answers with `status`. */
function run(status: number) {
  const dir = mkdtempSync(join(tmpdir(), "tpm-da-"));
  const bin = join(dir, "bin"), state = join(dir, "state"), log = join(dir, "calls");
  spawnSync("mkdir", ["-p", bin, state]);
  writeFileSync(join(bin, "tpm2_dictionarylockout"), `#!/bin/sh\necho "$@" >> ${log}\nexit ${status}\n`);
  chmodSync(join(bin, "tpm2_dictionarylockout"), 0o755);
  const r = spawnSync("bash", [SCRIPT], { env: { PATH: `${bin}:/usr/bin:/bin`, PURSER_TPM_DA_STATE: state }, encoding: "utf8" });
  return { r, calls: existsSync(log) ? readFileSync(log, "utf8") : "", marker: join(state, "tpm-da.set") };
}

describe("the TPM dictionary-attack lockout (P05-007)", () => {
  it("sets 32 tries, one back each 10 minutes, the lockout hierarchy 24 hours, and records that it did", () => {
    const { r, calls, marker } = run(0);
    expect(r.status).toBe(0);
    expect(calls.trim()).toBe("--setup-parameters --max-tries=32 --recovery-time=600 --lockout-recovery-time=86400");
    expect(readFileSync(marker, "utf8")).toMatch(/^max_tries=32 recovery_time=600 lockout_recovery_time=86400$/m);
  });

  it("never resets the counter, and a TPM that refuses leaves no marker (the next boot tries again)", () => {
    expect(readFileSync(SCRIPT, "utf8")).not.toMatch(/--clear-lockout|tpm2_clear/);
    const { r, marker } = run(1);
    expect(r.status).not.toBe(0);
    expect(existsSync(marker)).toBe(false);
  });

  it("runs once at boot, offline, before the disk and TOTP steps can be guessed at, and is enabled", () => {
    const unit = readFileSync(UNIT, "utf8");
    expect(unit).toMatch(/^ConditionPathExists=!\/var\/lib\/purser\/tpm-da\.set$/m);
    expect(unit).toMatch(/^ExecStart=\/usr\/libexec\/purser\/purser-tpm-lockout$/m);
    expect(unit).toMatch(/^PrivateNetwork=yes$/m);
    expect(readFileSync("appliance/mkosi.extra/usr/lib/systemd/system-preset/10-purser.preset", "utf8")).toMatch(/^enable purser-tpm-lockout\.service$/m);
  });
});
