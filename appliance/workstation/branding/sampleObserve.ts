// Sample data for the Observability console (renders, the preview and the tests only; never in a bundle): the sample
// ledger's runs as traces, the desk's real request log, Purser's units from a stand-in `systemctl show`, the sample
// machine's resources with a stand-in GPU and battery, and a short doctor history. Labelled sample on the page;
// nothing here is a committed record. An export is built and counted but never written; no collector is configured.
import { sampleLedger } from "../src/agentOps.js";
import { SYSTEM_UNITS, USER_UNITS } from "../src/doctor.js";
import { observeOps } from "../src/observe/ops.js";
import { DESK_REQUESTS } from "../src/observe/requestLog.js";
import { entryOf, resourcesOf, serviceRows, type SysFs } from "../src/observe/system.js";
import { samplePulse } from "../src/pulse.js";
import { sampleDoctor } from "./sampleDoctor.js";

const SYS: Record<string, string> = {
  "sys/class/drm/card0/device/vendor": "0x8086\n", "sys/class/drm/card0/gt_cur_freq_mhz": "650\n", "sys/class/drm/card0/gt_max_freq_mhz": "1300\n",
  "sys/class/power_supply/BAT0/capacity": "82\n", "sys/class/power_supply/BAT0/status": "Discharging\n", "sys/class/power_supply/BAT0/power_now": "7420000\n",
  "sys/class/power_supply/BAT0/energy_full": "47100000\n", "sys/class/power_supply/BAT0/energy_full_design": "52500000\n",
};
export const SAMPLE_SYSFS: SysFs = { read: (p) => SYS[p] ?? "", list: (p) => (p === "sys/class/drm" ? ["card0", "card0-eDP-1"] : p === "sys/class/power_supply" ? ["AC", "BAT0"] : []) };

function show(units: readonly string[], now: number): string {
  return units.map((u, i) => {
    const oneShot = u.endsWith(".service") && /seed|firstboot|seal|honey|tpm|efi/.test(u);
    const active = u === "purser-uptime.service" ? "activating" : oneShot ? "inactive" : "active";
    return [`Id=${u}`, "LoadState=loaded", `ActiveState=${active}`, `SubState=${oneShot ? "dead" : u.endsWith(".socket") ? "listening" : u.endsWith(".timer") ? "waiting" : "running"}`, "Result=success", `NRestarts=${u === "purser-uptime.service" ? 4 : u === "purser-desk.service" ? 1 : 0}`,
      `ActiveEnterTimestamp=${new Date(now - (3 * 3600 + i * 60) * 1000).toUTCString()}`, `MainPID=${oneShot || !u.endsWith(".service") ? 0 : 1100 + i * 7}`, `MemoryCurrent=${u.endsWith(".service") && !oneShot ? (20 + i * 3) * 1048576 : "18446744073709551615"}`, `CPUUsageNSec=${u.endsWith(".service") && !oneShot ? (1 + i) * 310_000_000 : "18446744073709551615"}`].join("\n");
  }).join("\n\n");
}

export function sampleObserve(now: number) {
  const ledger = sampleLedger(new Date(now));
  const doc = sampleDoctor(now)!;
  const history: string[] = [1, 2, 5].map((d) => JSON.stringify(entryOf({ ...doc, at: new Date(now - d * 86_400_000).toISOString(), overall: d === 5 ? "bad" : "warn", summary: d === 5 ? { ok: 39, warn: 3, bad: 1 } : doc.summary })));
  return observeOps({
    lines: () => ledger.lines(),
    requests: DESK_REQUESTS,
    services: () => [...serviceRows(show(SYSTEM_UNITS, now), SYSTEM_UNITS, "system"), ...serviceRows(show(USER_UNITS, now), USER_UNITS, "user")],
    resources: () => resourcesOf(samplePulse(Date.now()), SAMPLE_SYSFS, { rss_mb: 182, heap_mb: 64, cpu_ms: 41_200, uptime_s: 3 * 3600 }),
    doctor: { latest: () => doc, run: async () => doc, lines: () => [...history], append: (l) => { history.push(l); } },
    home: "/home/sample",
    writeNew: () => undefined,
    config: () => null,
    post: async () => { throw new Error("sample: no collector"); },
    now: () => new Date(now),
    sample: true,
  });
}
