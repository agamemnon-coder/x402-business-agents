/**
 * Purser Scan: a security scan of this machine, like an antivirus suite's report, built only from real answers: the
 * security posture (posture.ts: firewall, Secure Boot, TPM, lockdown, updates, vault, USBGuard, audit, SELinux, file
 * integrity, the seal, the unlock key), the connections and the Wi-Fi (net.ts), the USB devices (devices.ts), the
 * firewall's refusals (firewall.ts), the password vault's health (passwords/vault.ts, counts only), the guard's
 * findings, and the session's own settings (screen lock, automatic login, an SSH server). Each check runs on its own
 * call so the page shows it as it happens; a check that cannot answer is "not checked", never "passed". The report is
 * scored (100 minus each finding's weight), saved under the user's data directory and signed with this machine's
 * ML-DSA-65 key (Forge's), so a report changed afterwards no longer verifies. There is no malware scanner in the image:
 * the report says so rather than pretending to have looked.
 */
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { pqVerify } from "./forge.js";

export type Severity = "critical" | "high" | "medium" | "low";
export interface Finding { id: string; severity: Severity; title: string; detail: string; fix: string; app: string | null }
export interface CheckResult { id: string; label: string; area: string; status: "pass" | "fail" | "unknown"; ms: number; summary: string }
type Row = { id: string; label: string; value: string; level: "ok" | "warn" | "bad" | "off"; detail: string };
export interface ScanInputs {
  posture: () => Promise<{ overall: string; rows: Row[] }>;
  net: () => Promise<{ counts: { plain: number; exposed: number }; listening: { process: string; port: number; exposed: boolean }[]; wifi: { inUse: boolean; ssid: string; open: boolean; security: string }[] }>;
  devices: () => Promise<{ usb: { name: string; id: string; policy: string; risk: string | null }[] }>;
  firewall: () => Promise<{ total: number; sources: { key: string; n: number }[] }>;
  /** null: no password vault on this machine yet. */
  passwords: () => Promise<{ logins: number; weak: number; reused: number; common: number; insecure: number } | null>;
  guard: () => Promise<{ findings: { kind?: string; severity?: string; summary?: string }[]; /** Why the guard itself could not be read now (guardAge.ts). */ unread?: string | null }>;
  session: () => Promise<{ lockEnabled: boolean | null; idleSeconds: number | null; autologin: boolean | null; sshd: boolean | null }>;
}
type Out = { findings: Finding[]; unknown: { label: string; why: string }[]; summary: string };
const F = (id: string, severity: Severity, title: string, detail: string, fix: string, app: string | null = null): Finding => ({ id, severity, title, detail, fix, app });

// Which posture row is how bad when it is red; amber is one step lower; grey is "not checked".
const POSTURE: Record<string, [Severity, string, string]> = {
  firewall: ["critical", "The firewall is off", "Settings → Firewall; or run0 systemctl enable --now firewalld"],
  integrity: ["critical", "System files changed since the baseline", "Security Center → File integrity: read what changed before anything else"],
  seal: ["critical", "The tamper seal does not match", "Security Center: the seal names the files; treat the machine as untrusted until explained"],
  secure_boot: ["high", "Secure Boot is off", "Turn Secure Boot on in the firmware settings (the image's keys are enrolled)"],
  tpm: ["high", "No TPM 2.0", "Turn the TPM on in the firmware; the vault's seed and the disk are sealed to it"],
  lockdown: ["high", "Kernel lockdown is off", "The image boots with lockdown=integrity; a changed command line removed it"],
  updates: ["high", "Updates: the booted image is not signed or an update waits", "Release centre: stage the signed update"],
  vault: ["high", "The vault is not ready", "Security Center → Vault"],
  usbguard: ["high", "USBGuard is not running", "run0 systemctl enable --now usbguard"],
  auditd: ["medium", "The audit log is not recording", "run0 systemctl enable --now auditd"],
  selinux: ["high", "SELinux is not enforcing", "run0 setenforce 1; and find what turned it off"],
  unlock: ["medium", "Unlocking does not need the security key", "Settings → Security key: enrol it for login and the lock screen"],
  monitor: ["low", "The uptime monitor is not reporting", "Status → Uptime"],
};
const lower = (s: Severity): Severity => (s === "critical" ? "high" : s === "high" ? "medium" : "low");

export const CHECKS: { id: string; label: string; area: string; run: (i: ScanInputs) => Promise<Out> }[] = [
  { id: "posture", label: "System protections", area: "System", run: async (i) => {
    const p = await i.posture(), findings: Finding[] = [], unknown: Out["unknown"] = [];
    for (const r of p.rows) {
      if (r.level === "off") { unknown.push({ label: r.label, why: r.value }); continue; }
      if (r.level === "ok") continue;
      const m = POSTURE[r.id] ?? (["medium", `${r.label}: ${r.value}`, "Security Center"] as [Severity, string, string]);
      findings.push(F(`posture.${r.id}`, r.level === "bad" ? m[0] : lower(m[0]), m[1], `${r.label}: ${r.value}`, m[2], "security"));
    }
    return { findings, unknown, summary: `${p.rows.length - unknown.length} protections answered, ${findings.length} not as they should be` };
  } },
  { id: "net", label: "Connections and Wi-Fi", area: "Network", run: async (i) => {
    const n = await i.net(), findings: Finding[] = [], cur = n.wifi.find((w) => w.inUse);
    if (cur?.open) findings.push(F("net.open-wifi", "high", "Connected to an open Wi-Fi network", `"${cur.ssid}" has no encryption: anyone nearby can read what is not encrypted`, "Use the VPN, or another network; Net shows the plain-text connections", "net"));
    const ex = n.listening.filter((l) => l.exposed);
    if (ex.length) findings.push(F("net.exposed", "high", "A port is open beyond this machine", ex.map((l) => `${l.process} on ${l.port}`).join(", "), "Stop the program or bind it to 127.0.0.1; the firewall's zone drops it, but it should not listen", "net"));
    if (n.counts.plain) findings.push(F("net.plain", "medium", "Plain-text connections to the internet", `${n.counts.plain} connection(s) without encryption`, "Net marks them in red: who they are and to where", "net"));
    return { findings, unknown: [], summary: cur ? `on ${cur.ssid} (${cur.open ? "open" : cur.security}), ${ex.length} exposed port(s), ${n.counts.plain} plain` : `no Wi-Fi in use, ${ex.length} exposed port(s), ${n.counts.plain} plain` };
  } },
  { id: "devices", label: "USB devices", area: "Devices", run: async (i) => {
    const d = await i.devices(), risky = d.usb.filter((u) => u.risk);
    return { findings: risky.map((u) => F("devices.risk", u.policy === "allow" ? "critical" : "high", `A risky USB device: ${u.name}`, `${u.id}: ${u.risk}`, u.policy === "allow" ? "It is ALLOWED: unplug it and remove its rule" : "USBGuard blocked it; unplug it unless you know it", "devices")), unknown: [], summary: `${d.usb.length} device(s), ${risky.length} risky` };
  } },
  { id: "firewall", label: "Firewall refusals", area: "Network", run: async (i) => {
    const f = await i.firewall(), top = f.sources[0];
    return { findings: top && top.n >= 50 ? [F("firewall.burst", "low", "Someone is knocking", `${top.key} was refused ${top.n} times in the last hour`, "Nothing got in: the firewall dropped it. On a shared network, expect it; at home, look at the router", "net")] : [], unknown: [], summary: `${f.total} refused in the last hour` };
  } },
  { id: "passwords", label: "Passwords", area: "Accounts", run: async (i) => {
    const p = await i.passwords();
    if (!p) return { findings: [], unknown: [{ label: "Passwords", why: "no password vault on this machine yet" }], summary: "no vault" };
    const f: Finding[] = [];
    if (p.weak) f.push(F("passwords.weak", "medium", "Weak passwords", `${p.weak} of ${p.logins} logins`, "Passwords → Health: generate a new one for each", "passwords"));
    if (p.reused) f.push(F("passwords.reused", "medium", "Passwords used twice", `${p.reused} logins share a password`, "Passwords → Health: one leak opens all of them", "passwords"));
    if (p.common) f.push(F("passwords.common", "high", "Common passwords", `${p.common} logins use a password on the common list`, "Passwords → Health", "passwords"));
    if (p.insecure) f.push(F("passwords.insecure", "low", "Logins without https", `${p.insecure} sites`, "Passwords: check the address", "passwords"));
    return { findings: f, unknown: [], summary: `${p.logins} logins, ${f.length} issue(s)` };
  } },
  { id: "guard", label: "Guard findings", area: "System", run: async (i) => {
    const g = await i.guard();
    return { findings: g.findings.slice(0, 20).map((x, n) => F(`guard.${n}`, (["critical", "high", "medium", "low"] as const).find((s) => s === x.severity) ?? "high", `The guard found: ${String(x.kind ?? "an incident").slice(0, 60)}`, String(x.summary ?? "").slice(0, 200), "Security Center → Guard", "security")), unknown: g.unread ? [{ label: "Guard", why: g.unread }] : [], summary: `${g.findings.length} open finding(s)` };
  } },
  { id: "session", label: "Your session", area: "Accounts", run: async (i) => {
    const s = await i.session(), f: Finding[] = [], unknown: Out["unknown"] = [];
    if (s.lockEnabled === null) unknown.push({ label: "Screen lock", why: "gsettings did not answer" }); else if (!s.lockEnabled) f.push(F("session.lock", "high", "The screen never locks", "org.gnome.desktop.screensaver lock-enabled is false", "Settings → Privacy → Screen lock", "settings"));
    if (s.idleSeconds !== null && s.lockEnabled && (s.idleSeconds === 0 || s.idleSeconds > 900)) f.push(F("session.idle", "low", "The screen locks late", s.idleSeconds === 0 ? "never blanks" : `after ${Math.round(s.idleSeconds / 60)} minutes`, "Settings → Power: 5 minutes", "settings"));
    if (s.autologin === null) unknown.push({ label: "Automatic login", why: "/etc/gdm/custom.conf not readable" }); else if (s.autologin) f.push(F("session.autologin", "high", "Automatic login is on", "GDM logs in without a password or a key", "Settings → Users: turn automatic login off", "settings"));
    if (s.sshd === null) unknown.push({ label: "SSH server", why: "systemctl did not answer" }); else if (s.sshd) f.push(F("session.sshd", "medium", "An SSH server is running", "sshd.service is active (the image ships it off)", "run0 systemctl disable --now sshd", "settings"));
    return { findings: f, unknown, summary: `${f.length} setting(s) to change` };
  } },
];

const WEIGHT: Record<Severity, number> = { critical: 25, high: 12, medium: 6, low: 2 };
const ORDER: Severity[] = ["critical", "high", "medium", "low"];
export const scoreOf = (fs: Finding[]) => Math.max(0, 100 - fs.reduce((a, f) => a + WEIGHT[f.severity], 0));

const Id = z.string().regex(/^\d{10}-[0-9a-f]{8}$/);
const Step = z.strictObject({ id: z.string().max(40), check: z.string().max(40) });
interface Pending { id: string; at: string; done: Map<string, { result: CheckResult; out: Out }> }

export function scanner(o: { dir: string; inputs: ScanInputs; now?: () => Date; sign: (text: string) => { publicKey: string; signature: string } }) {
  const now = o.now ?? (() => new Date()), pending = new Map<string, Pending>();
  const take = (id: string) => { const p = Id.safeParse(id).success ? pending.get(id) : undefined; if (!p) throw new Error("no such scan (it may have expired)"); return p; };
  return {
    start() {
      for (const [k, p] of pending) if (now().getTime() - Date.parse(p.at) > 15 * 60_000) pending.delete(k);
      const at = now(), id = `${Math.floor(at.getTime() / 1000)}-${randomBytes(4).toString("hex")}`;
      pending.set(id, { id, at: at.toISOString(), done: new Map() });
      return { id, checks: CHECKS.map(({ id: c, label, area }) => ({ id: c, label, area })) };
    },
    async step(body: unknown) {
      const b = Step.parse(body), p = take(b.id), c = CHECKS.find((x) => x.id === b.check);
      if (!c) throw new Error("no such check"); if (p.done.has(c.id)) throw new Error("that check already ran in this scan");
      const t0 = Date.now(); let out: Out;
      try { out = await c.run(o.inputs); } catch (e) { out = { findings: [], unknown: [{ label: c.label, why: String((e as Error).message ?? e).slice(0, 160) }], summary: "could not answer" }; }
      const failed = out.findings.length > 0, unknownOnly = !failed && out.unknown.length && out.summary === "could not answer";
      const result: CheckResult = { id: c.id, label: c.label, area: c.area, status: failed ? "fail" : unknownOnly ? "unknown" : "pass", ms: Date.now() - t0, summary: out.summary };
      p.done.set(c.id, { result, out });
      return { result, findings: out.findings };
    },
    finish(body: unknown) {
      const p = take(z.strictObject({ id: z.string().max(40) }).parse(body).id);
      if (p.done.size !== CHECKS.length) throw new Error("not every check has run");
      const all = CHECKS.map((c) => p.done.get(c.id)!), findings = all.flatMap((x) => x.out.findings).sort((a, b) => ORDER.indexOf(a.severity) - ORDER.indexOf(b.severity));
      const report = { id: p.id, at: p.at, finished: now().toISOString(), score: scoreOf(findings), counts: Object.fromEntries(ORDER.map((s) => [s, findings.filter((f) => f.severity === s).length])), checks: all.map((x) => x.result), findings, notChecked: all.flatMap((x) => x.out.unknown), malware: "not scanned: there is no malware scanner in this image" };
      const text = JSON.stringify(report), sig = o.sign(text);
      mkdirSync(o.dir, { recursive: true, mode: 0o700 });
      writeFileSync(join(o.dir, `${p.id}.json`), JSON.stringify({ body: text, algorithm: "ML-DSA-65", publicKey: sig.publicKey, signature: sig.signature }), { mode: 0o600 });
      pending.delete(p.id);
      return report;
    },
    list() {
      let names: string[] = []; try { names = readdirSync(o.dir).filter((n) => /^\d{10}-[0-9a-f]{8}\.json$/.test(n)); } catch { /* none yet */ }
      return names.sort().reverse().slice(0, 100).flatMap((n) => { try { const r = JSON.parse(JSON.parse(readFileSync(join(o.dir, n), "utf8")).body) as { id: string; at: string; score: number; counts: Record<Severity, number> }; return [{ id: r.id, at: r.at, score: r.score, counts: r.counts }]; } catch { return []; } });
    },
    get(body: unknown) {
      const id = Id.parse(z.strictObject({ id: z.string().max(40) }).parse(body).id);
      const f = JSON.parse(readFileSync(join(o.dir, `${id}.json`), "utf8")) as { body: string; publicKey: string; signature: string };
      const v = pqVerify({ text: f.body, publicKey: f.publicKey, signature: f.signature });
      return { report: JSON.parse(f.body) as unknown, verified: v.valid, publicKey: f.publicKey };
    },
  };
}
