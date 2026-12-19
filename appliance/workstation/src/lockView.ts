// Purser Settings, "Privacy and lock" (ROADMAP P0 23): the screen lock's timers as GNOME has them now, which ones
// Purser's policy locks (dconf locks: `gsettings writable` answers false) and why. Read-only: nothing here changes a
// setting. Values come from `gsettings get` and are parsed, never shown raw.
export type Kind = "seconds" | "on" | "off-is-safe";
export interface LockKey { id: string; schema: string; key: string; label: string; kind: Kind; why: string }

export const LOCK_KEYS: readonly LockKey[] = [
  { id: "idle", schema: "org.gnome.desktop.session", key: "idle-delay", label: "Screen goes idle after", kind: "seconds", why: "An unattended laptop must lock by itself: the time is capped, so it can never be switched off." },
  { id: "lock-delay", schema: "org.gnome.desktop.screensaver", key: "lock-delay", label: "Locks after the screen blanks", kind: "seconds", why: "Locking at once when the screen blanks leaves no window in which the desktop is open but unwatched." },
  { id: "lock-enabled", schema: "org.gnome.desktop.screensaver", key: "lock-enabled", label: "Automatic lock", kind: "on", why: "The lock protects the keys, the vault's prompts and the approvals behind this desktop." },
  { id: "lock-screen", schema: "org.gnome.desktop.lockdown", key: "disable-lock-screen", label: "Lock screen can be switched off", kind: "off-is-safe", why: "No setting may remove the lock screen itself." },
  { id: "notifications", schema: "org.gnome.desktop.notifications", key: "show-in-lock-screen", label: "Notifications on the lock screen", kind: "off-is-safe", why: "Approvals, invoices and messages are not shown to whoever stands at a locked laptop." },
  { id: "sleep-ac", schema: "org.gnome.settings-daemon.plugins.power", key: "sleep-inactive-ac-timeout", label: "Suspends on power after", kind: "seconds", why: "" },
  { id: "sleep-battery", schema: "org.gnome.settings-daemon.plugins.power", key: "sleep-inactive-battery-timeout", label: "Suspends on battery after", kind: "seconds", why: "" },
];

/** Always at once, whatever the timers say (udev, logind and GNOME's own bindings). */
export const INSTANT: readonly string[] = ["Closing the lid", "Suspend", "Removing the security key", "Super+L"];

export interface LockRow { id: string; label: string; value: string; locked: boolean | null; why: string | null }

/** `uint32 600` → 600; `true` → true; anything else → null. */
export function parseVariant(raw: string | null): number | boolean | null {
  if (raw === null) return null;
  const t = raw.trim();
  if (t === "true" || t === "false") return t === "true";
  const n = /^(?:u?int32\s+)?(\d{1,9})$/.exec(t);
  return n ? Number(n[1]) : null;
}

export function durationText(seconds: number): string {
  if (seconds === 0) return "never (off)";
  if (seconds < 60) return `${seconds} s`;
  const m = Math.round(seconds / 60);
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`;
}

/** One row per key: its value in words, whether policy locks it, and why when it does. */
export function lockView(get: (schema: string, key: string) => string | null, writable: (schema: string, key: string) => boolean | null): { rows: LockRow[]; instant: readonly string[]; policy: string } {
  const rows = LOCK_KEYS.map((k): LockRow => {
    const v = parseVariant(get(k.schema, k.key));
    const w = writable(k.schema, k.key);
    let value: string;
    if (v === null) value = "not known";
    else if (k.kind === "seconds") value = typeof v === "number" ? (k.id === "lock-delay" && v === 0 ? "at once" : durationText(v)) : "not known";
    else if (k.kind === "on") value = v === true ? "on" : v === false ? "off" : "not known";
    else value = v === true ? "yes" : v === false ? "no" : "not known";
    const locked = w === null ? null : !w;
    return { id: k.id, label: k.label, value, locked, why: locked && k.why ? k.why : null };
  });
  return { rows, instant: INSTANT, policy: "Set by Purser OS in /etc/dconf/db/local.d (locks/purser); a locked setting cannot be changed from GNOME Settings either." };
}
