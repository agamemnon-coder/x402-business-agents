// Sample data for the renders and the preview only (never in a bundle): `purser doctor`'s last result as Status and
// Welcome show it, and the lock as Settings, "Privacy and lock", shows it.
import { doctorView, type DoctorReport } from "../src/doctor.js";
import { lockView } from "../src/lockView.js";

export function sampleDoctor(now: number): ReturnType<typeof doctorView> {
  const r: DoctorReport = {
    v: 1, at: new Date(now - 26 * 60_000).toISOString(), as: "user", overall: "warn", summary: { ok: 41, warn: 2, bad: 0 },
    checks: [
      { id: "cred.purser-contabo", group: "credentials", level: "warn", label: "Contabo API", detail: "Not sealed yet: what needs it says so.", fix: "Purser Settings: paste it once to seal it (then restart purser-desk)." },
      { id: "apps.backend.uptime", group: "apps", level: "warn", label: "Uptime egress proxy", detail: "Not listening: the apps that need it say so.", fix: "run0 systemctl status 'purser-*'" },
    ],
  };
  return doctorView(r);
}

export function sampleLock(): ReturnType<typeof lockView> {
  const v: Record<string, string> = { "idle-delay": "uint32 600", "lock-delay": "uint32 0", "lock-enabled": "true", "disable-lock-screen": "false", "show-in-lock-screen": "false", "sleep-inactive-ac-timeout": "uint32 3600", "sleep-inactive-battery-timeout": "uint32 1200" };
  const locked = new Set(["idle-delay", "lock-delay", "lock-enabled", "disable-lock-screen", "show-in-lock-screen"]);
  return lockView((_s, k) => v[k] ?? null, (_s, k) => !locked.has(k));
}
