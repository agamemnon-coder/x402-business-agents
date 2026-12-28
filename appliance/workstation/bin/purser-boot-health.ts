// purser-boot-health (root, purser-boot-health.service a few minutes after each boot; src/bootHealth.ts): are the
// image's protections running and is the kernel as hardened as the image says; the answer in
// /var/lib/purser/boot-health.json for the Status app; a never-healthy image goes back to the known-good one by
// `bootc rollback` (applied at the next restart the owner chooses; nothing restarts here).
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { writeAtomic } from "../src/io.js";
import { runBootHealth } from "../src/bootHealth.js";
import { TPM_FLOOR_FILE, tpmFloorOf } from "../src/updates.js";

const state = await runBootHealth({
  run: (cmd, args) => { const r = spawnSync(cmd, args, { encoding: "utf8", timeout: 120_000, maxBuffer: 4 << 20 }); return { status: r.status, stdout: r.stdout ?? "" }; },
  read: (path) => { try { return readFileSync(path, "utf8"); } catch { return null; } },
  list: (dir) => { try { return readdirSync(dir); } catch { return null; } },
  write: (path, text) => writeAtomic(path, text, 0o644),
  sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
  now: () => new Date(),
});
// The desk's Updates page reads bootc's snapshot; refresh it after a rollback was queued.
if (state.action === "rollback_queued") spawnSync("/usr/libexec/purser/purser-bootc-status", [], { stdio: "ignore", timeout: 60_000 });
// P07-008: a healthy image's security version goes into the TPM, where it only rises (purser-update-floor reads it).
const svn = state.healthy ? spawnSync("/usr/libexec/purser/purser-svn", ["raise"], { encoding: "utf8", timeout: 60_000 }) : null;
if (svn && svn.status !== 0) process.stderr.write(`purser-boot-health: the TPM did not take the security version: ${(svn.stderr || svn.stdout || "purser-svn did not run").trim().slice(0, 300)}\n`);
// The number the TPM holds now, for the Updates page: an image below it turns off before the disk opens (purser-svn gate),
// so the page does not offer it as the way back. No answer from the TPM: an empty file, never an old number.
writeAtomic(TPM_FLOOR_FILE, `${tpmFloorOf((cmd, args) => { const r = spawnSync(cmd, args, { encoding: "utf8", timeout: 60_000 }); return { status: r.status, stdout: r.stdout ?? "" }; }) ?? ""}\n`, 0o644);
process.stdout.write(`PURSER_BOOT_HEALTH_EVENT=${JSON.stringify({ healthy: state.healthy, action: state.action, svn_raised: svn ? svn.status === 0 : null, kernel: state.kernel?.level ?? null, booted: state.booted.digest })}\n`);
if (!state.healthy) process.stderr.write(`purser-boot-health: ${state.detail}\n`);
