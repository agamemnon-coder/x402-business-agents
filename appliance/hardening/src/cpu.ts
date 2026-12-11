// P05-031 / P06-011: the CPU's control-flow protections as the running kernel reports them, for the Security Center.
// Read only: Intel CET shadow stack (user_shstk) and indirect branch tracking (ibt) from /proc/cpuinfo's flags, Arm
// pointer authentication (paca) and branch target identification (bti) from its Features, and the vulnerabilities
// /sys/devices/system/cpu/vulnerabilities/* reports as still vulnerable. A flag counts only when every CPU lists it; a
// laptop without any of them is "unprotected", never counted as protected.

export type CpuControlId = "cet_shadow_stack" | "cet_ibt" | "arm_pac" | "arm_bti";
export interface CpuProtections {
  controls: { id: CpuControlId; on: boolean }[];
  /** protected: at least one control-flow protection is on; unprotected: none; unknown: no CPU was read. */
  control_flow: "protected" | "unprotected" | "unknown";
  /** The kernel's names of the vulnerabilities it reports as vulnerable, sorted. */
  vulnerable: string[];
}

const CONTROLS: readonly { id: CpuControlId; flag: string }[] = [
  { id: "cet_shadow_stack", flag: "user_shstk" },
  { id: "cet_ibt", flag: "ibt" },
  { id: "arm_pac", flag: "paca" },
  { id: "arm_bti", flag: "bti" },
];
const VULN_NAME = /^[a-z0-9_]{1,40}$/;

/** `cpuinfo`: /proc/cpuinfo; `vulns`: each file under /sys/devices/system/cpu/vulnerabilities by name, its text. */
export function cpuProtections(cpuinfo: string, vulns: Record<string, string>): CpuProtections {
  const cpus = cpuinfo.split(/\n\s*\n/).map((block) => {
    const line = block.split("\n").find((l) => /^(flags|Features)\s*:/.test(l));
    return line ? new Set(line.slice(line.indexOf(":") + 1).trim().split(/\s+/)) : null;
  }).filter((s): s is Set<string> => s !== null);
  const controls = CONTROLS.map((c) => ({ id: c.id, on: cpus.length > 0 && cpus.every((s) => s.has(c.flag)) }));
  const vulnerable = Object.entries(vulns)
    .filter(([name, text]) => VULN_NAME.test(name) && /^Vulnerable\b/.test(text.trim()))
    .map(([name]) => name).sort();
  return { controls, control_flow: cpus.length === 0 ? "unknown" : controls.some((c) => c.on) ? "protected" : "unprotected", vulnerable };
}
