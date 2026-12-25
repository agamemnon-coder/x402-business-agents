// The sample laptop behind "Is this laptop safe?" (src/laptopSafe.ts): the raw answers of a ThinkPad where everything
// is on, for the preview and the tests. Made up; nothing is run. The tests take one answer away at a time. The BIOS and
// the kernel reports are made by the readers themselves (biosSettings, kernelReport, over this image's own files), so
// the sample can show nothing the laptop could not.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { biosSettings, THINK_LMI } from "../../hardening/src/biosSettings.js";
import { KARGS_FILE, kernelReport, MODPROBE_FILE, parseBlockedModules, parseKargsToml, parseSysctlConf, REQUIRED_UNITS, SYSCTL_FILE, type KernelInputs } from "../src/bootHealth.js";
import { laptopSafe, type LaptopExtras, type LaptopSafe } from "../src/laptopSafe.js";
import { SAMPLE_U2F } from "./sampleSystem.js";
import type { PostureInputs } from "../src/posture.js";

const BOOT = "11111111-2222-3333-4444-555555555555";
/** The versions of every sample page (sampleUpdates.ts draws the same two). */
export const SAMPLE_VERSIONS = { booted: "45.208", staged: "45.212", rollback: "45.201" };
const image = (f: string) => readFileSync(join(import.meta.dirname, "..", "rootfs", f), "utf8");
const expected = parseSysctlConf(image(SYSCTL_FILE)), kargs = parseKargsToml(image(KARGS_FILE));
export const KERNEL_SAMPLE: KernelInputs = { expected, live: (k) => expected.get(k) ?? null, kargs, cmdline: `rhgb quiet ${kargs.join(" ")}`, blocked: parseBlockedModules(image(MODPROBE_FILE)), loaded: new Set(["i915", "thunderbolt"]), iommu: 2 };
const LMI: Record<string, string> = { BootOrderLock: "Enable", SecureRollBackPrevention: "Enable", BottomCoverTamperDetected: "Enable" };
const firmware = biosSettings((d) => (d === `${THINK_LMI}/attributes` ? Object.keys(LMI) : ["Admin"]), (p) => (p.endsWith("/is_enabled") ? "1" : LMI[p.split("/").at(-2)!] ?? null));
export function sampleLaptopInputs(now: number): { posture: PostureInputs; extras: LaptopExtras } {
  const iso = (min: number) => new Date(now - min * 60_000).toISOString();
  return {
    posture: {
      uptime: null,
      firewall: { state: "running\n", zone: "purser\n", perService: "active\n" },
      boot: { bootctl: "System:\n  Secure Boot: enabled (user)\n TPM2 Support: yes\n", lockdown: "none [integrity] confidentiality", cmdline: "rhgb quiet lockdown=integrity" },
      updates: { booted: { version: SAMPLE_VERSIONS.booted, signed: true }, staged: null, timer: "active\n", lastCheck: iso(40), available: null },
      vault: { vault: "ready", n2: "authenticated", measured: true, fido2: "enrolled" },
      usbguard: "active\n", auditd: "active\n", selinux: "Enforcing\n",
      integrity: { schema: "purser.integrity/v1", at: iso(300), state: "ok", aide: { added: [], removed: [], changed: [], expected: 3 }, ostree: { at: iso(4320), ok: true, detail: "every object's hash holds" } },
      seal: { state: "ok", changed: [], at: iso(300) }, unlockKeys: SAMPLE_U2F.length,
      bootHealth: { bootId: BOOT, state: { schema: "purser.boot-health/v1", at: iso(200), boot_id: BOOT, booted: { digest: null, version: SAMPLE_VERSIONS.booted, svn: 4 }, healthy: true, units: REQUIRED_UNITS.map((unit) => ({ unit, state: "active", load: "loaded", enabled: "enabled" })), baseline: [...REQUIRED_UNITS], action: "none", detail: "every protection runs", known_good: [], rolled_back: [], kernel: kernelReport(KERNEL_SAMPLE), firmware } },
    },
    extras: { firewalld: "active\n", diskEncrypted: true, lock: { enabled: true, idleSeconds: 600, delaySeconds: 0 }, unlockKeys: SAMPLE_U2F.length, guard: { at: iso(1), findings: [] } },
  };
}
/** The preview: all on but one line, the staged update of the Updates page's sample, so the page shows what a normal week
 *  looks like. findings: the guard's, as the Security Center's sample shows them (its incident variant). */
export function sampleLaptop(now: number, findings: { severity: string }[] = []): LaptopSafe {
  const { posture, extras } = sampleLaptopInputs(now);
  return laptopSafe({ ...posture, updates: { ...posture.updates, staged: { version: SAMPLE_VERSIONS.staged } } }, { ...extras, guard: { ...extras.guard!, findings } }, now);
}
