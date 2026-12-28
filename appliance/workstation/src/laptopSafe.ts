// "Is this laptop safe?" (Security Center, first tab): one screen in plain words that says what is on, what is off and
// the one thing to do. Pure: it judges the same raw answers as the security panel (posture.ts) and a few more
// (LaptopExtras), all read by live.ts from the machine itself. The rules it holds to:
//   - an answer that did not come says "could not read" and never counts as on; with one missing, the verdict is
//     "Not sure", never "Yes";
//   - "Yes" only when every line is on; one line that is off makes it "Not safe yet";
//   - one thing to do, the most important first; the rest stays readable in the list;
//   - it changes nothing. Where the thing to do could shut the owner out (Secure Boot, the BIOS, the disk), the way
//     back is in the same sentence.
// It says what this laptop's own system reports. A system that was itself broken into could report anything: the seal,
// the signed image and the notary's own check of the appliance are the answers to that, not this screen.
// test/purser-os-ws-laptop-safe.test.ts.
import { biosVerdict } from "../../hardening/src/biosSettings.js";
import { guardNow, lastPass } from "./guardAge.js";
import { systemFiles } from "./integrity.js";
import { lockdownMode, type PostureInputs } from "./posture.js";
import { NEWER, updatesNow } from "./updates.js";

export type LineState = "on" | "look" | "off" | "unread";
export interface SafeLine { id: string; name: string; state: LineState; says: string; todo: string | null; open: { app: "security" | "status" | "settings" | "welcome" | "terminal"; sub: string } | null }
export interface LaptopSafe {
  verdict: "yes" | "nearly" | "unsure" | "no";
  title: string; line: string;
  todo: { id: string; text: string; open: SafeLine["open"] } | null;
  lines: SafeLine[];
  counts: Record<LineState, number>;
  at: string;
}
export interface LaptopExtras {
  /** `systemctl is-active firewalld.service`: firewall-cmd prints nothing on stdout when it is off. */
  firewalld: string;
  /** Whether the system's own disk is LUKS (diskEncrypted below); null when it could not be told. */
  diskEncrypted: boolean | null;
  /** GNOME's lock: on, idle after, and how long after that it locks (lock-delay). What the lid does is not read. */
  lock: { enabled: boolean | null; idleSeconds: number | null; delaySeconds: number | null };
  /** The keys of who is signed in, for the lock screen (pam_u2f lets a user without one in on the password: nouserok);
   *  0 when the file is not there, null when it is there and cannot be read. */
  unlockKeys: number | null;
  /** The guard's last pass and its open findings; null when its record is not there or not to be read. */
  guard: { at: string; findings: { severity?: unknown }[] } | null;
}

/** Is the disk the system runs from encrypted? From /proc/self/mountinfo (the source of /sysroot, else /) and the
 *  device-mapper names and uuids in /sys/block/dm-N/dm: "CRYPT-LUKS2-…" is LUKS. Anything it cannot follow is null. */
export function diskEncrypted(mountinfo: string | null, dms: { name: string; uuid: string }[]): boolean | null {
  if (!mountinfo) return null;
  const mounts = new Map<string, string>();
  for (const l of mountinfo.split("\n")) {
    const [left, right] = l.split(" - "); if (!right) continue;
    const at = left!.split(" ")[4], src = right.split(" ")[1];
    if (at && src && !mounts.has(at)) mounts.set(at, src);
  }
  const src = mounts.get("/sysroot") ?? mounts.get("/");
  if (!src) return null;
  if (/^\/dev\/(nvme\d+n\d+p\d+|sd[a-z]+\d+|vd[a-z]+\d+|mmcblk\d+p\d+)$/.test(src)) return false;
  const name = /^\/dev\/mapper\/([\w.@+-]{1,120})$/.exec(src)?.[1];
  const dm = name ? dms.find((d) => d.name === name) : undefined;
  return dm && /^CRYPT-LUKS[12]-/.test(dm.uuid) ? true : null;
}

const NOT_READ = "could not read";
/** The order in which the one thing to do is chosen: what protects the money and the owner's data first. */
const ORDER = ["image", "guard", "disk", "secure_boot", "lock", "health", "files", "seal", "firewall", "hardening", "usb", "selinux", "kernel", "audit", "vault", "bios", "key", "updates"];
const RANK: Record<LineState, number> = { off: 0, look: 1, unread: 2, on: 3 };
const DAY = 86_400_000;
const cap = (t: string) => `${t[0]!.toUpperCase()}${t.slice(1)}`;

export function laptopSafe(i: PostureInputs, x: LaptopExtras, nowMs: number): LaptopSafe {
  const lines: SafeLine[] = [];
  const add = (id: string, name: string, state: LineState, says: string, todo: string | null = null, open: SafeLine["open"] = null) => { lines.push({ id, name, state, says: state === "unread" ? `${NOT_READ}${says ? `: ${says}` : ""}` : says, todo: state === "on" ? null : todo, open: state === "on" ? null : open }); };
  const status: SafeLine["open"] = { app: "status", sub: "security" }, updates: SafeLine["open"] = { app: "security", sub: "updates" };
  /** `systemctl is-active` in words: nothing at all is an answer that did not come. */
  const unit = (raw: string) => { const s = raw.trim(); return s === "active" ? "on" as const : s === "" ? "unread" as const : "off" as const; };

  const b = i.updates.booted;
  add("image", "Purser's own signed software", !b ? "unread" : b.signed ? "on" : "off",
    !b ? "which system runs now" : b.signed ? `version ${b.version}, checked against the owner's key` : `version ${b.version} was started without a signature check`,
    b ? "Open Updates and stage the newest signed version. The one that runs now stays as the way back." : "Open Updates and press Check.", updates);

  add("disk", "The disk is encrypted", x.diskEncrypted === null ? "unread" : x.diskEncrypted ? "on" : "off",
    x.diskEncrypted === null ? "how the disk is stored" : x.diskEncrypted ? "whoever takes the disk out cannot read it without its key" : "whoever takes the disk out can read it",
    x.diskEncrypted === false ? "Encrypting needs a fresh install: make a copy of your files first, then install again with encryption on." : "Open Welcome and press Check on the disk step.", { app: "welcome", sub: "" });

  const sb = /^\s*Secure Boot:\s*(.+)$/m.exec(i.boot.bootctl)?.[1]?.trim() ?? null;
  add("secure_boot", "Only signed software starts", sb === null ? "unread" : /^enabled/.test(sb) ? "on" : "off",
    sb === null ? "Secure Boot" : /^enabled/.test(sb) ? "Secure Boot is on" : "Secure Boot is off in the BIOS",
    sb === null ? "Open Status to see what answered." : "Keep the disk's passphrase or recovery key at hand (the disk may ask for it once), then turn Secure Boot on in the BIOS: F1 while it starts.", status);

  const { enabled, idleSeconds: idle, delaySeconds: delay } = x.lock, lockUnread = enabled === null || (enabled && (idle === null || (idle > 0 && delay === null)));
  const after = (idle ?? 0) + (delay ?? 0), mins = Math.max(1, Math.round(after / 60));
  add("lock", "The screen locks by itself", lockUnread ? "unread" : !enabled || idle === 0 ? "off" : after > 900 ? "look" : "on",
    lockUnread ? "the screen lock" : !enabled ? "the automatic lock is off" : idle === 0 ? "the screen never goes idle, so it never locks by itself" : `after ${mins} ${mins === 1 ? "minute" : "minutes"} without use`,
    "Open Settings, Privacy and lock. Until then press the Windows key and L when you walk away.", { app: "settings", sub: "privacy" });

  const k = x.unlockKeys;
  add("key", "Unlocking needs your security key", k === null ? "unread" : k > 0 ? "on" : "look",
    k === null ? "the list of keys" : k > 0 ? `you have ${k} ${k === 1 ? "key" : "keys"} set up` : "your password alone opens this laptop",
    k === null ? "Open Status to see what answered." : "Take both your security keys and open Settings, Your key. Write your recovery key on paper first, then set up both; the second is the way in when the first is lost.", { app: "settings", sub: "yourkey" });

  // "Nothing comes in" is what the zone named purser does (rootfs/etc/firewalld/zones/purser.xml); no other zone gets those words.
  const fw = unit(x.firewalld), ps = unit(i.firewall.perService), zone = i.firewall.zone.trim();
  add("firewall", "The firewall", fw !== "on" ? fw : zone !== "" && zone !== "purser" ? "look" : zone === "" || ps === "unread" ? "unread" : ps === "on" ? "on" : "look",
    fw === "unread" ? "the firewall" : fw === "off" ? "not running" : zone !== "" && zone !== "purser" ? `it runs, but its zone is ${zone.slice(0, 40)}, not purser: more may come in` : zone === "" ? "which zone it uses (the firewall itself runs)" : ps === "on" ? "nothing comes in that you did not ask for, and the rules per service are on" : ps === "unread" ? "the rules per service (the firewall itself runs)" : "runs, but the rules per service are off",
    fw === "on" && zone !== "" && zone !== "purser" ? "Open the Terminal and type: run0 firewall-cmd --set-default-zone=purser. The same command with the old name takes it back." : "Restart the laptop when it suits you; the firewall starts with it. Still off: open Status.", status);

  const usb = unit(i.usbguard);
  add("usb", "New USB devices are checked first", usb, usb === "unread" ? "USBGuard" : usb === "on" ? "USBGuard runs; Devices shows what it allowed and what it blocked" : "USBGuard is not running: any USB device works",
    "Unplug what you do not know, and restart the laptop when it suits you.", status);

  const se = i.selinux.trim();
  add("selinux", "Programs are kept apart", se === "" ? "unread" : se === "Enforcing" ? "on" : "off", se === "" ? "SELinux" : se === "Enforcing" ? "SELinux enforces" : `SELinux is ${se.toLowerCase()}`,
    "Restart the laptop when it suits you: SELinux starts enforcing again. Still off: open Status.", status);

  const ld = lockdownMode(i.boot.lockdown);
  add("kernel", "The system's core cannot be changed while it runs", ld === null ? "unread" : ld === "none" ? "off" : "on", ld === null ? "the kernel's lockdown" : ld === "none" ? "kernel lockdown is off" : `kernel lockdown: ${ld}`,
    "It comes on with Secure Boot. Do that first.", status);

  const au = unit(i.auditd);
  add("audit", "The security log is kept", au, au === "unread" ? "the audit" : au === "on" ? "the audit is recording" : "the audit is not running",
    "Restart the laptop when it suits you; the audit starts with it. Still off: open Status.", status);

  const g = guardNow(x.guard, nowMs), n0 = g.incidents, minor = !!x.guard && g.state === "incident" && x.guard.findings.every((q) => q.severity === "medium" || q.severity === "low");
  const old = g.fresh ? "" : lastPass(g);
  add("guard", "The guard keeps watch", g.state === "unknown" ? "unread" : g.state === "ok" ? "on" : minor ? "look" : "off",
    g.state === "unknown" ? `the guard${old ? `; ${old}` : ""}` : g.state === "ok" ? "its last pass found nothing open" : `${n0} open ${n0 === 1 ? "finding" : "findings"}${old ? `; ${old}` : ""}`,
    g.state === "unknown" ? "Open the Security Center: Guard, and start a pass." : "Open the Security Center: Guard, and read what it found before you type a PIN.", { app: "security", sub: "guard" });

  // The boot health check answers three minutes after each start; an answer from another boot says nothing about this one.
  const s = i.bootHealth?.state ?? null, id = i.bootHealth?.bootId?.trim() ?? null, now = s && id && s.boot_id === id ? s : null;
  const wait = "Wait three minutes after the start and look again.";
  add("health", "This start passed its health check", !now ? "unread" : now.healthy ? "on" : now.action === "rollback_queued" || now.action === "already_queued" ? "look" : "off",
    !now ? "the check of this start (it comes three minutes after each)" : now.healthy ? "the audit, USBGuard, the firewall and the ways to the gate and the vault were running" : now.action === "rollback_queued" || now.action === "already_queued" ? "a protection did not start; the previous version is ready for the next restart" : "a protection did not start",
    !now ? wait : now.action === "rollback_queued" || now.action === "already_queued" ? "Restart when it suits you: the laptop goes back to the version that worked." : "Open Updates: Roll back, with your PIN and key, goes back to the version that worked.", !now ? status : updates);

  // The kernel's settings, arguments, modules and IOMMU, read back by the same check against what this version sets.
  const kr = now?.kernel ?? null, ks = !kr || kr.level === "off" ? "unread" : kr.level === "ok" ? "on" : kr.level === "warn" ? "look" : "off";
  add("hardening", "The system's core is as hardened as this version sets it", ks, ks === "unread" ? (now ? "the core's settings" : "the core's settings (they come with the health check)") : ks !== "on" ? kr!.summary : `${kr!.sysctl.checked - kr!.sysctl.absent.length} settings, ${kr!.kargs.checked} start options and ${kr!.modules.blocked} blocked modules are as this version sets them; memory is shielded from plugged-in devices (IOMMU on)`,
    !now ? wait : "Restart when it suits you: they are set again at each start. Still so after that: open Status, it names each one.", status);

  const f = now?.firmware ?? null, bv = f && f.level !== "off" ? biosVerdict(f) : null;
  const also = bv ? [bv.unread.length && bv.off.length ? `off: ${bv.off.join(", ")}` : "", bv.notOffered.length ? `not offered by this BIOS: ${bv.notOffered.join(", ")}` : ""].filter(Boolean).map((t) => `; ${t}`).join("") : "";
  add("bios", "The BIOS is locked", !bv || bv.state === "unread" ? "unread" : bv.state === "locked" ? "on" : bv.state === "partly" ? "look" : "off",
    !bv ? (now ? "the BIOS settings (not a ThinkPad, or it does not tell)" : "the BIOS settings (they come with the health check)")
      : bv.state === "unread" ? `the BIOS (${bv.unread.join(", ")})${also}`
        : bv.state === "open" ? "no supervisor password: whoever sits at the keyboard can change how it starts"
          : bv.state === "partly" ? `${cap(bv.off.join(", "))}: off${also}` : `on: ${bv.on.join(", ")}${also}`,
    !now ? wait : !bv || bv.state === "unread" ? "Look yourself: F1 while the laptop starts, then Security." : "Keep the disk's recovery key and the BIOS password at hand, then set the lines under Status in the BIOS: F1 while it starts.", status);

  // Two checks, each with its own date: AIDE over the settings and Purser's own state (daily), ostree over the system's
  // own files (weekly). Both must have answered: a fresh one never speaks for the other.
  const ig = i.integrity, day = (t: string | null) => (t ?? "").slice(0, 10), sys = ig ? systemFiles(ig.ostree, nowMs) : "unread", stale = !!ig && nowMs - Date.parse(ig.at) > 7 * DAY;
  const wrong = ig ? ig.aide.changed.length + ig.aide.added.length + ig.aide.removed.length : 0, daily = ig ? `the settings were ${stale ? "last " : ""}checked on ${day(ig.at)}` : "";
  const weekly = sys === "unread" ? "the check of the system's own files has not run yet (it runs weekly)" : `the system's own files were ${sys === "old" ? "last " : ""}checked on ${day(ig!.ostree.at)}`;
  add("files", "No system file changed", !ig || ig.state === "error" ? "unread" : ig.state === "changed" || sys === "bad" ? "off" : ig.state === "no_baseline" ? "look" : sys === "unread" ? "unread" : stale || sys === "old" ? "look" : "on",
    !ig ? "the file check" : ig.state === "error" ? "the file check ended with an error"
      : ig.state === "changed" || sys === "bad" ? [sys === "bad" ? "the system's own files are not as they were delivered" : "", wrong ? `${wrong} ${wrong === 1 ? "file differs" : "files differ"} from the first record` : ""].filter(Boolean).join("; ") || "something differs from the first record"
        : ig.state === "no_baseline" ? `there is no first record of the settings to compare with yet; ${weekly}` : sys === "unread" ? `${weekly}; ${daily}` : `${daily}, ${weekly}`,
    ig?.state === "changed" || sys === "bad" ? "Open Status and read which files. If you did not do that yourself, approve nothing on this laptop until you know."
      : ig && ig.state === "ok" && sys !== "good" ? "It runs by itself once a week. Sooner: open the Terminal and type: run0 systemctl start purser-integrity-fsck && run0 systemctl start purser-integrity" : "Open Status, File integrity.",
    ig && ig.state === "ok" && sys !== "good" && sys !== "bad" ? { app: "terminal", sub: "" } : status);

  const sl = i.seal, st = sl?.state ?? null;
  add("seal", "Nobody changed how it starts", st === null || !["ok", "no_seal", "changed"].includes(st) ? "unread" : st === "ok" ? "on" : st === "no_seal" ? "look" : "off",
    st === "ok" ? "the start measures the same as when you sealed it" : st === "no_seal" ? "no seal was made yet" : st === "changed" ? "the start measures differently from the seal" : "the tamper seal",
    st === "changed" ? "Did you change the BIOS or install an update? Then seal again: run0 purser-seal new. If not, compare the screws with your photo and approve nothing on this laptop." : "Seal it once you trust it as it stands: run0 purser-seal new.", { app: "security", sub: "tamper" });

  const v = i.vault;
  add("vault", "The vault answers and measures right", !v ? "unread" : v.vault === "ready" ? (v.measured ? "on" : "off") : v.vault === "sealed" ? "look" : "off",
    !v ? "the vault did not answer" : v.vault === "ready" ? (v.measured ? "ready" : "ready, but its measurement does not match") : v.vault === "sealed" ? "closed: it opens with your PIN and key" : v.vault,
    v?.vault === "sealed" ? "Nothing to do until you need it; then open it with your PIN and key." : "Open the Security Center: Vault. Nothing is approved while it does not answer.", { app: "security", sub: "home" });

  // The same judge as the status bar and the lock screen (updates.ts updateState).
  const u = i.updates, last = Date.parse(u.lastCheck), up = updatesNow(u, nowMs), tm = unit(u.timer);
  add("updates", "Updates come by themselves", !b || tm === "unread" || !Number.isFinite(last) ? "unread" : tm === "off" ? "off" : up.state === "current" ? "on" : "look",
    tm === "unread" || !b ? "the updates" : !Number.isFinite(last) ? "when it last looked for updates" : tm === "off" ? "the update timer is off"
      : up.state === "rolled_back" ? `${up.version ?? "the newest version"} failed its health check here and was rolled back; it is not installed again` : up.state === "staged" ? `${up.version} is ready for the next restart`
        : up.state === "waiting" ? `${up.version ?? NEWER} is waiting` : up.state === "not_checked" ? `last looked on ${day(u.lastCheck)}` : "up to date",
    up.state === "rolled_back" ? "Nothing to do: the next version comes by itself." : up.state === "staged" ? "Restart when it suits you. Nothing restarts by itself." : "Open Updates and press Check.", updates);

  const counts: Record<LineState, number> = { on: 0, look: 0, off: 0, unread: 0 };
  for (const l of lines) counts[l.state]++;
  const first = lines.filter((l) => l.state !== "on").sort((p, q) => RANK[p.state] - RANK[q.state] || ORDER.indexOf(p.id) - ORDER.indexOf(q.id))[0] ?? null;
  const n = (c: number, one: string, many: string) => `${c} ${c === 1 ? one : many}`;
  const verdict = counts.off ? "no" : counts.unread ? "unsure" : counts.look ? "nearly" : "yes";
  const title = { yes: "Yes. Everything this screen checks is on.", nearly: `Nearly. ${n(counts.look, "thing", "things")} to look at.`, unsure: `Not sure. ${n(counts.unread, "answer", "answers")} could not be read.`, no: `Not safe yet. ${n(counts.off, "thing is", "things are")} off or wrong.` }[verdict];
  const rest = [counts.off && verdict !== "no" ? n(counts.off, "is off", "are off") : "", counts.look && verdict !== "nearly" ? `${counts.look} to look at` : "", counts.unread && verdict !== "unsure" ? `${counts.unread} could not be read` : ""].filter(Boolean);
  return {
    verdict, title, line: `${counts.on} of ${lines.length} are on${rest.length ? `, ${rest.join(", ")}` : ""}. This is what the laptop itself reports now.`,
    todo: first ? { id: first.id, text: first.todo ?? "Open Status.", open: first.open } : null,
    lines: [...lines].sort((p, q) => RANK[p.state] - RANK[q.state] || ORDER.indexOf(p.id) - ORDER.indexOf(q.id)), counts, at: new Date(nowMs).toISOString(),
  };
}
