// The security status panel (the Status app's first tab, and its summary in the Security Center): one row per thing
// that keeps this laptop safe, each from what an existing command or file says, never assumed. Pure: purser-desk
// gathers the raw answers (live.ts), this decides what they mean, and test/purser-os-ws-hardening.test.ts holds it to
// the rules: green only on a live, good answer; red when a protection is off or something changed; grey when nothing
// answered ("not checked", never "fine").
import { biosVerdict } from "../../hardening/src/biosSettings.js";
import type { BootHealthState } from "./bootHealth.js";
import { type IntegrityState, systemFiles } from "./integrity.js";
import { type UpdatesRead, updatesNow } from "./updates.js";
import type { StatusFile } from "./uptime.js";
import type { z } from "zod";

export type Level = "ok" | "warn" | "bad" | "off";
export interface PostureRow { id: string; label: string; value: string; level: Level; detail: string }
export interface Posture { overall: "ok" | "attention" | "alert" | "unknown"; rows: PostureRow[] }

export interface PostureInputs {
  uptime: z.infer<typeof StatusFile> | null;
  /** `firewall-cmd --state`, `firewall-cmd --get-default-zone`, `systemctl is-active purser-ws-nft.service`. */
  firewall: { state: string; zone: string; perService: string };
  /** `bootctl status` (its "Secure Boot:" and "TPM2 Support:" lines), /sys/kernel/security/lockdown, /proc/cmdline. */
  boot: { bootctl: string; lockdown: string | null; cmdline: string };
  updates: UpdatesRead & { booted: { version: string; signed: boolean; image?: string | null } | null; timer: string };
  vault: { vault: string; n2: string; measured: boolean; fido2: string } | null;
  usbguard: string;
  auditd: string;
  selinux: string;
  integrity: IntegrityState | null;
  seal: { state: string; changed: string[]; at?: string } | null;
  /** The keys of who is signed in, in /etc/security/purser-u2f-keys (pam_u2f lets a user without one in: nouserok). */
  unlockKeys: number;
  /** The connected VPN's key exchange (src/vpn.ts withPq): null when no VPN is up; left out, no row. */
  vpnPq?: { mode: "pq-psk" | "classical-only" | "unknown"; detail: string } | null;
  /** purser-boot-health's state (src/bootHealth.ts) and this boot's id (/proc/sys/kernel/random/boot_id); left out, no rows. */
  bootHealth?: { state: BootHealthState | null; bootId: string | null };
  /** The guard's drift check of the last minutes (src/drift.ts): the paths, null when unknown; left out, no row. */
  drift?: string[] | null;
}

const line = (text: string, label: string) => new RegExp(`^\\s*${label}:\\s*(.+)$`, "m").exec(text)?.[1]?.trim() ?? null;
/** The kernel's lockdown file lists the modes with the current one in brackets: "none [integrity] confidentiality". */
export const lockdownMode = (text: string | null) => /\[(none|integrity|confidentiality)\]/.exec(text ?? "")?.[1] ?? null;

export function posture(i: PostureInputs, nowMs: number): Posture {
  const rows: PostureRow[] = [];
  // The monitor.
  const fresh = i.uptime && nowMs - Date.parse(i.uptime.at) < 5 * 60_000;
  if (!i.uptime || !fresh) rows.push({ id: "monitor", label: "Uptime monitor", value: i.uptime ? "Stale" : "Not running", level: "off", detail: i.uptime ? `last round ${i.uptime.at}` : "no status from purser-uptime" });
  else {
    const on = i.uptime.probes.filter((p) => p.state !== "off");
    const down = on.filter((p) => p.state === "down"), deg = on.filter((p) => p.state === "degraded");
    rows.push({ id: "monitor", label: "Uptime monitor", value: down.length ? `${down.length} down` : deg.length ? `${deg.length} degraded` : `${on.length} up`, level: down.length ? "bad" : deg.length ? "warn" : "ok", detail: down.length ? down.map((p) => p.label).join(", ") : `${on.length} probes, every ${i.uptime.interval_s} s` });
  }
  // The firewall.
  const fw = i.firewall.state.trim() === "running", ps = i.firewall.perService.trim() === "active";
  rows.push({ id: "firewall", label: "Firewall", value: fw && ps ? "On, per service" : fw ? "On, per-service rules off" : "NOT running", level: fw && ps ? "ok" : fw ? "warn" : "bad", detail: `firewalld zone ${i.firewall.zone.trim() || "unknown"}; Purser's services held by nftables (inet purser_ws)` });
  // Secure Boot, the TPM, the kernel's lockdown: as bootctl and the kernel report them.
  const sb = line(i.boot.bootctl, "Secure Boot"), tpm = line(i.boot.bootctl, "TPM2 Support");
  rows.push({ id: "secure_boot", label: "Secure Boot", value: sb ?? "Not reported", level: sb === null ? "off" : /^enabled/.test(sb) ? "ok" : "bad", detail: "bootctl status" });
  rows.push({ id: "tpm", label: "TPM 2.0", value: tpm ?? "Not reported", level: tpm === null ? "off" : /^yes/.test(tpm) ? "ok" : "bad", detail: "bootctl status: the vault's seed and the disk are sealed to it" });
  const ld = lockdownMode(i.boot.lockdown);
  rows.push({ id: "lockdown", label: "Kernel lockdown", value: ld ?? "Not reported", level: ld === null ? "off" : ld === "none" ? "bad" : "ok", detail: /\blockdown=integrity\b/.test(i.boot.cmdline) ? "lockdown=integrity on the command line" : "the image's kernel arguments are not applied yet" });
  // Updates.
  const b = i.updates.booted, up = updatesNow(i.updates, nowMs);
  rows.push({ id: "updates", label: "Updates", value: !b ? "Not reported" : !b.signed ? "Booted image NOT signed" : { staged: `${up.version} staged`, waiting: `${up.version ?? "A newer version"} available`, rolled_back: `${up.version ?? "The newest"} rolled back here`, current: "Up to date", not_checked: "Not checked" }[up.state], level: !b ? "off" : !b.signed ? "bad" : up.state === "not_checked" && i.updates.timer.trim() === "active" ? "off" : up.state === "current" && i.updates.timer.trim() === "active" ? "ok" : "warn", detail: `${b ? `booted ${b.version}` : "rpm-ostree did not answer"}; automatic staging ${i.updates.timer.trim() === "active" ? "on" : "OFF"}; last check ${i.updates.lastCheck}` });
  // The vault.
  const v = i.vault;
  rows.push({ id: "vault", label: "Vault", value: !v ? "No answer" : v.vault === "ready" ? "Ready, measured" : v.vault, level: !v ? "bad" : v.vault === "ready" && v.measured ? "ok" : v.vault === "sealed" ? "warn" : "bad", detail: v ? `N2 ${v.n2}; security key ${v.fido2}` : "the broker did not answer" });
  // The rest of the hardening.
  const active = (s: string) => s.trim() === "active";
  rows.push({ id: "usbguard", label: "USBGuard", value: active(i.usbguard) ? "Security keys only" : "NOT running", level: active(i.usbguard) ? "ok" : "bad", detail: "new devices blocked; enrol one with purser-usb-enrol" });
  rows.push({ id: "auditd", label: "Audit", value: active(i.auditd) ? "Recording" : "NOT running", level: active(i.auditd) ? "ok" : "bad", detail: "the vault, the keys, ptrace; rules locked until reboot" });
  rows.push({ id: "selinux", label: "SELinux", value: i.selinux.trim() || "Not reported", level: i.selinux.trim() === "Enforcing" ? "ok" : i.selinux.trim() ? "bad" : "off", detail: "Fedora's targeted policy" });
  // "No change" only when both checks answered: AIDE's daily one and ostree's weekly one over the system's own files.
  const ig = i.integrity, sys = ig ? systemFiles(ig.ostree, nowMs) : "unread", part = ig?.state === "ok" && sys !== "good";
  rows.push({ id: "integrity", label: "File integrity", value: !ig ? "Not checked" : part ? (sys === "bad" ? "CHANGED" : "Partly checked") : { ok: "No change", changed: "CHANGED", no_baseline: "No baseline", error: "Check failed" }[ig.state], level: !ig ? "off" : part ? (sys === "bad" ? "bad" : sys === "old" ? "warn" : "off") : ig.state === "ok" ? "ok" : ig.state === "changed" ? "bad" : "warn", detail: ig ? `${ig.aide.changed.length} changed, ${ig.aide.added.length} added, ${ig.aide.removed.length} removed; ostree ${ig.ostree.ok === null ? "not run" : ig.ostree.ok ? `ok${ig.ostree.at ? ` on ${ig.ostree.at.slice(0, 10)}` : ""}` : "FAILED"}` : "purser-integrity has not run" });
  const sl = i.seal;
  rows.push({ id: "seal", label: "Tamper seal", value: !sl || sl.state === "no_seal" ? "No seal" : sl.state === "ok" ? "Matches" : "CHANGED", level: !sl || sl.state === "no_seal" ? "warn" : sl.state === "ok" ? "ok" : "bad", detail: sl && sl.state === "changed" ? `PCR ${sl.changed.join(", ")} changed: compare the screws with your photo` : "purser-seal: PCRs 0, 2, 4, 7 at boot" });
  rows.push({ id: "unlock", label: "Unlock needs the key", value: i.unlockKeys > 0 ? "On" : "Not enrolled", level: i.unlockKeys > 0 ? "ok" : "warn", detail: i.unlockKeys > 0 ? "login and the lock screen need a touch" : "Settings, Your key" });
  // The VPN's key exchange: post-quantum only with a fresh ML-KEM pre-shared key; "classical only" is said, never hidden.
  if (i.vpnPq !== undefined) {
    const q = i.vpnPq;
    rows.push({ id: "vpn_pq", label: "VPN key exchange", value: !q ? "No VPN up" : q.mode === "pq-psk" ? "Post-quantum" : q.mode === "unknown" ? "Not known" : "Classical only", level: !q || q.mode === "unknown" ? "off" : q.mode === "pq-psk" ? "ok" : "warn", detail: q ? q.detail : "no VPN or WireGuard connection is up" });
  }
  if (i.drift !== undefined) rows.push({ id: "drift", label: "Protection settings", value: i.drift === null ? "Not checked" : i.drift.length ? "CHANGED" : "As the image made them", level: i.drift === null ? "off" : i.drift.length ? "bad" : "ok", detail: i.drift === null ? "the guard has not compared them in the last minutes" : i.drift.length ? `${i.drift.slice(0, 3).join(", ")}${i.drift.length > 3 ? ` and ${i.drift.length - 3} more` : ""}: put a file back with run0 cp -a /usr/etc/… /etc/…; take away what /etc/systemd or /run/systemd has too much` : "compared with the image every minute" });
  if (i.bootHealth !== undefined) rows.push(...bootRows(i.bootHealth.state, i.bootHealth.bootId));
  const alert = rows.some((r) => r.level === "bad"), attention = rows.some((r) => r.level === "warn");
  const allOff = rows.every((r) => r.level === "off");
  return { overall: allOff ? "unknown" : alert ? "alert" : attention ? "attention" : "ok", rows };
}

const ACTION_TEXT: Record<BootHealthState["action"], string> = {
  none: "", rollback_queued: "Rolled back at next restart", rollback_failed: "Rollback FAILED", rollback_needs_owner: "Failing: roll back from Updates",
  no_known_good: "Failing: roll back from Updates", no_rollback: "Failing, no previous image", known_good_failing: "Protections NOT running",
  already_queued: "Rollback queued", unknown_image: "Protections NOT running", not_a_regression: "Protections NOT running",
  rolled_back_before: "Failing, kept by you", update_staged: "Failing, update staged", report_only: "Failing (report only)",
};
/** The health check's two rows: this boot's image, and the kernel's hardening read back. Another boot's answer is grey. */
export function bootRows(s: BootHealthState | null, bootId: string | null): PostureRow[] {
  const thisBoot = !!s && !!bootId && s.boot_id === bootId.trim();
  if (!s || !thisBoot) {
    const why = !s ? "purser-boot-health has not run yet" : "its answer is from another boot; it runs three minutes after each";
    return [
      { id: "boot_health", label: "Boot health", value: "Not checked this boot", level: "off", detail: why },
      { id: "kernel", label: "Kernel hardening", value: "Not checked this boot", level: "off", detail: why },
      { id: "bios", label: "BIOS settings", value: "Not checked this boot", level: "off", detail: why },
    ];
  }
  const k = s.kernel, f = s.firmware, bv = f && f.level !== "off" ? biosVerdict(f) : null;
  return [
    { id: "boot_health", label: "Boot health", value: s.healthy ? "Passed" : ACTION_TEXT[s.action], level: s.healthy ? "ok" : s.action === "rollback_queued" || s.action === "already_queued" ? "warn" : "bad", detail: s.detail },
    { id: "kernel", label: "Kernel hardening", value: !k ? "Not read" : k.level === "ok" ? "As the image sets it" : k.level === "bad" ? "WEAKENED" : "Partly checked", level: !k ? "off" : k.level, detail: k ? k.summary : "the image's sysctl, kernel arguments or module files could not be read" },
    { id: "bios", label: "BIOS settings", value: !bv ? "Not reported" : { locked: "Locked", open: "OPEN", partly: "Partly locked", unread: "Partly read" }[bv.state], level: !bv ? "off" : { locked: "ok" as const, open: "bad" as const, partly: "warn" as const, unread: bv.off.length ? "warn" as const : "off" as const }[bv.state], detail: !f ? "not a ThinkPad, or think-lmi is not loaded" : bv?.unread.length ? `not reported: ${bv.unread.join(", ")}; ${f.summary}` : f.summary },
  ];
}
