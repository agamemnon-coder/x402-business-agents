// `purser doctor` (ROADMAP P0 16, 17): one command that checks every Purser unit and socket, the credentials (present
// or not, never their values), /usr/bin/node, the bundle, the shell extension, dconf, the Purser icon theme, USBGuard,
// the firewall zone and whether the booted image is signed, and says what is wrong in plain words with its fix, in
// the spirit of Bluefin's `ujust` helpers. Green, amber, red lines in a terminal, or --json. First boot runs it once
// as root and saves the result (/var/lib/purser/doctor.json) for Welcome; Status shows the last result.
//
// Read-only: it runs `systemctl show`, `is-active`, `gsettings get`, `firewall-cmd --get-default-zone`, `bootc status`
// and reads files; it starts, stops and writes nothing (but its own result, with --save). Everything a command or a
// file says is data: parsed, bounded, never run. A credential is looked at with exists() alone: the file is never read.
import { accessSync, constants, existsSync, readdirSync, readFileSync } from "node:fs";
import { request } from "node:http";
import { homedir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { z } from "zod";
import { checkPrograms, checkUi } from "./bundleCheck.js";
import { Healthz } from "./health.js";

export type Level = "ok" | "warn" | "bad";
export const GROUPS = ["runtime", "bundle", "units", "apps", "credentials", "desktop", "security", "image"] as const;
export type Group = (typeof GROUPS)[number];

const Text = (n: number) => z.string().max(n);
export const Check = z.strictObject({ id: z.string().regex(/^[a-z0-9][a-z0-9.@_-]{0,80}$/), group: z.enum(GROUPS), level: z.enum(["ok", "warn", "bad"]), label: Text(120), detail: Text(400), fix: Text(300).optional() });
export type Check = z.infer<typeof Check>;
export const DoctorReport = z.strictObject({
  v: z.literal(1),
  at: Text(40),
  as: z.enum(["root", "user"]),
  overall: z.enum(["ok", "warn", "bad"]),
  summary: z.strictObject({ ok: z.number().int().nonnegative(), warn: z.number().int().nonnegative(), bad: z.number().int().nonnegative() }),
  checks: z.array(Check).max(300),
});
export type DoctorReport = z.infer<typeof DoctorReport>;

/** Everything the doctor looks at, so a test can stand in for the machine. */
export interface Probe {
  root: boolean;
  home: string;
  /** $XDG_RUNTIME_DIR, where purser-desk writes the indicator's state, or null. */
  runtimeDir: string | null;
  exists: (p: string) => boolean;
  executable: (p: string) => boolean;
  read: (p: string) => string | null;
  list: (dir: string) => string[];
  run: (cmd: string, args: string[]) => { status: number | null; stdout: string };
  healthz: () => Promise<unknown>;
  now: () => Date;
}

export const PATHS = {
  node: "/usr/bin/node",
  dist: "/usr/lib/purser/workstation",
  ui: "/usr/share/purser/desk",
  wrappers: ["/usr/bin/purser", "/usr/bin/purser-doctor", "/usr/libexec/purser/purser-app"],
  extension: "/usr/share/gnome-shell/extensions/purser@purser.os",
  dconfSource: "/etc/dconf/db/local.d/00-purser",
  dconfLocks: "/etc/dconf/db/local.d/locks/purser",
  dconfDb: "/etc/dconf/db/local",
  dconfProfile: "/etc/dconf/profile/user",
  iconTheme: "/usr/share/icons/Purser",
  firewalldConf: "/etc/firewalld/firewalld.conf",
  firstbootDone: "/var/lib/purser/firstboot.done",
  stateDir: "/var/lib/purser",
  auditKey: "/etc/credstore.encrypted/purser-audit-key.cred",
  rootResult: "/var/lib/purser/doctor.json",
  userResult: ".local/state/purser/doctor.json",
} as const;

/** The system units the image enables (the Containerfile's `systemctl enable`), and what each should be doing. */
export const SYSTEM_UNITS: readonly string[] = [
  "purser-vault-broker.socket", "purser-gated.socket", "purser-uptime-egress.socket", "purser-vault-status.socket",
  "purser-guard.timer", "purser-update-stage.timer", "purser-integrity.timer", "purser-integrity-fsck.timer",
  "purser-vault-seed.service", "purser-vault.service", "purser-firstboot.service", "purser-uptime.service",
  "purser-vpn-killswitch.service", "purser-seal-check.service", "purser-honey-plant.service", "purser-tpm-lockout.service",
  "purser-efi-label.service", "purser-vault-prompt.service", "usbguard.service", "auditd.service", "purser-boot-health.timer",
];
/** The desktop user's units (systemctl --global enable): the apps' socket and its service, the fetch proxy. */
export const USER_UNITS: readonly string[] = ["purser-desk.socket", "purser-desk.service", "purser-fetch.socket", "purser-filemanager1.service", "purser-daynight.timer"];
export const USER_SOCKETS: readonly string[] = ["purser-desk.socket", "purser-fetch.socket"];
/** The keys purser-desk imports (ImportCredential=), each sealed from Settings: only whether its file exists. */
export const CREDENTIALS: readonly { id: string; label: string }[] = [
  { id: "purser-claude", label: "Claude API key" }, { id: "purser-github-read", label: "GitHub read token" },
  { id: "purser-cloud", label: "Purser Cloud connector" }, { id: "purser-contabo", label: "Contabo API" }, { id: "purser-cloudflare", label: "Cloudflare (read only)" },
];

/** Where `systemctl enable` put its links (at image build: /etc), so a unit added later is checked too. */
export const WANTS_DIRS = ["multi-user.target.wants", "sockets.target.wants", "timers.target.wants", "graphical.target.wants", "sysinit.target.wants"].map((d) => `/etc/systemd/system/${d}`);
export function systemUnits(p: Pick<Probe, "list">): string[] {
  const found = WANTS_DIRS.flatMap((d) => p.list(d)).filter((u) => /^purser-[a-z0-9-]{1,60}\.(service|socket|timer)$/.test(u));
  return [...new Set([...SYSTEM_UNITS, ...found])].slice(0, 120);
}

const sys = (root: boolean, cmd: string) => (root ? cmd : `run0 ${cmd}`);
const clip = (t: string, n = 300) => [...t].map((ch) => (ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127 ? " " : ch)).join("").trim().slice(0, n);

/** `systemctl show -p Id,LoadState,ActiveState,SubState,Result u1 u2 …`: one block per unit, blank-line separated. */
export function parseShow(stdout: string): Map<string, Record<string, string>> {
  const out = new Map<string, Record<string, string>>();
  for (const block of stdout.split(/\n\s*\n/)) {
    const kv: Record<string, string> = {};
    for (const line of block.split("\n")) { const i = line.indexOf("="); if (i > 0) kv[line.slice(0, i)] = clip(line.slice(i + 1), 80); }
    if (kv.Id) out.set(kv.Id, kv);
  }
  return out;
}

/** One unit's line: missing or failed is red; a socket or timer not listening is amber (red for the apps' socket). */
export function unitCheck(unit: string, s: Record<string, string> | undefined, o: { user: boolean; root: boolean; critical?: boolean }): Check {
  const id = `${o.user ? "user" : "unit"}.${unit}`, group: Group = o.user ? "apps" : "units";
  const ctl = o.user ? "systemctl --user" : sys(o.root, "systemctl");
  if (!s || s.LoadState === "not-found") return { id, group, level: "bad", label: unit, detail: "Not installed: the image has no such unit.", fix: "Install the next signed image (purser update --stage), or roll back (run0 bootc rollback)." };
  if (s.LoadState !== "loaded") return { id, group, level: "bad", label: unit, detail: `Cannot be loaded (${s.LoadState}).`, fix: `${ctl} status ${unit}` };
  const state = `${s.ActiveState ?? "?"}${s.SubState ? ` (${s.SubState})` : ""}`;
  if (s.ActiveState === "failed") {
    const limit = s.Result === "start-limit-hit" || s.Result === "service-start-limit-hit" || s.Result === "trigger-limit-hit";
    return { id, group, level: "bad", label: unit, detail: limit ? `Failed: it restarted too often and systemd stopped trying (${s.Result}).` : `Failed${s.Result && s.Result !== "success" ? ` (${s.Result})` : ""}.`, fix: `${ctl} reset-failed ${unit} && ${ctl} restart ${unit}; the reason: journalctl ${o.user ? "--user " : ""}-u ${unit} -n 50` };
  }
  const wantsActive = unit.endsWith(".socket") || unit.endsWith(".timer");
  if (wantsActive && s.ActiveState !== "active") return { id, group, level: o.critical ? "bad" : "warn", label: unit, detail: `Not ${unit.endsWith(".socket") ? "listening" : "scheduled"}: ${state}.`, fix: `${ctl} enable --now ${unit}` };
  return { id, group, level: "ok", label: unit, detail: s.ActiveState === "active" ? `Running: ${state}.` : `${state}: runs when it is needed.` };
}

/** The booted image, from `bootc status --json` (root) or `rpm-ostree status --json`: signed or not. */
export function signedFrom(bootc: string | null, rpmOstree: string | null): boolean | null {
  if (bootc) {
    try {
      const b = z.object({ status: z.object({ booted: z.object({ image: z.object({ image: z.object({ image: z.string().max(400), signature: z.unknown().optional() }) }).nullable().optional() }).nullable().optional() }) }).safeParse(JSON.parse(bootc));
      const img = b.success ? b.data.status.booted?.image?.image : undefined;
      if (img) return img.signature !== undefined && img.signature !== null && img.signature !== "insecure";
    } catch { /* fall through to rpm-ostree */ }
  }
  if (rpmOstree) {
    try {
      const r = z.object({ deployments: z.array(z.object({ booted: z.boolean().optional(), "container-image-reference": z.string().max(400).optional() })).max(10) }).safeParse(JSON.parse(rpmOstree));
      const booted = r.success ? r.data.deployments.find((d) => d.booted) : undefined;
      if (booted) return (booted["container-image-reference"] ?? "").startsWith("ostree-image-signed:");
    } catch { return null; }
  }
  return null;
}

export async function runDoctor(p: Probe, o: { firstboot?: boolean } = {}): Promise<DoctorReport> {
  const checks: Check[] = [];
  const add = (c: Check) => checks.push(c);

  // Runtime: the binary every Purser unit runs, and the commands the apps open.
  add(p.executable(PATHS.node)
    ? { id: "runtime.node", group: "runtime", level: "ok", label: "Node.js (/usr/bin/node)", detail: "Present: every Purser program runs on it." }
    : { id: "runtime.node", group: "runtime", level: "bad", label: "Node.js (/usr/bin/node)", detail: "Missing: no Purser program can start, and every app says it cannot connect.", fix: "Install the next signed image (it brings nodejs24-bin), or roll back: run0 bootc rollback." });
  for (const w of PATHS.wrappers) add(p.executable(w) ? { id: `runtime.${w.slice(w.lastIndexOf("/") + 1)}`, group: "runtime", level: "ok", label: w, detail: "Present." } : { id: `runtime.${w.slice(w.lastIndexOf("/") + 1)}`, group: "runtime", level: "bad", label: w, detail: "Missing or not executable.", fix: "Install the next signed image, or roll back: run0 bootc rollback." });

  // The bundle: the programs (manifest.json) and the apps' page.
  const prog = checkPrograms(PATHS.dist, p.exists, p.read), ui = checkUi(PATHS.ui, p.exists, p.read);
  add(prog.ok ? { id: "bundle.programs", group: "bundle", level: "ok", label: "Bundled programs", detail: `Every program the manifest names is in ${PATHS.dist}.` }
    : { id: "bundle.programs", group: "bundle", level: prog.missing.length ? "bad" : "warn", label: "Bundled programs", detail: clip([prog.missing.length ? `Missing: ${prog.missing.map((f) => f.slice(f.lastIndexOf("/") + 1)).join(", ")}` : "", ...prog.notes].filter(Boolean).join(". "), 400), fix: "The image was built without them: install the next signed image, or roll back (run0 bootc rollback)." });
  add(ui.ok ? { id: "bundle.ui", group: "bundle", level: "ok", label: "The apps' page", detail: `index.html and every file it names are in ${PATHS.ui}.` }
    : { id: "bundle.ui", group: "bundle", level: "bad", label: "The apps' page", detail: clip(`Missing: ${ui.missing.map((f) => f.slice(f.lastIndexOf("/") + 1)).join(", ")}`, 400), fix: "Install the next signed image, or roll back (run0 bootc rollback)." });

  // System units: the known list and every purser-* unit enabled on this machine; one `systemctl show` for all.
  const units = systemUnits(p);
  const show = parseShow(p.run("systemctl", ["show", "-p", "Id,LoadState,ActiveState,SubState,Result", "--", ...units]).stdout);
  for (const u of units) add(unitCheck(u, show.get(u), { user: false, root: p.root, critical: u === "purser-gated.socket" || u === "purser-vault-broker.socket" }));

  // The apps' units: the user's own manager, or (as root, at first boot) whether they are enabled for every user.
  if (p.root) {
    const r = p.run("systemctl", ["--global", "is-enabled", "--", ...USER_SOCKETS]);
    const states = r.stdout.split("\n").map((l) => l.trim()).filter(Boolean);
    USER_SOCKETS.forEach((u, i) => {
      const st = states[i] ?? "unknown";
      add(st === "enabled" || st === "static" ? { id: `user.${u}`, group: "apps", level: "ok", label: u, detail: "Enabled for every user: it listens from the next login." }
        : { id: `user.${u}`, group: "apps", level: "bad", label: u, detail: `Not enabled for users (${clip(st, 40)}): the apps would find nothing on 127.0.0.1.`, fix: sys(p.root, `systemctl --global enable ${u}`) });
    });
  } else {
    const ushow = parseShow(p.run("systemctl", ["--user", "show", "-p", "Id,LoadState,ActiveState,SubState,Result", "--", ...USER_UNITS]).stdout);
    for (const u of USER_UNITS) add(unitCheck(u, ushow.get(u), { user: true, root: false, critical: u === "purser-desk.socket" }));
    // The apps' service itself: does it answer, with all its files and its back ends?
    const raw = await p.healthz().catch(() => null);
    const h = raw === null ? null : Healthz.safeParse(raw);
    if (!h || !h.success) add({ id: "apps.healthz", group: "apps", level: "bad", label: "purser-desk answers", detail: raw === null ? "No answer on 127.0.0.1:8470: every Purser app shows its starting screen." : "It answered, but not with its health.", fix: "systemctl --user reset-failed purser-desk.service purser-desk.socket && systemctl --user restart purser-desk.socket purser-desk.service" });
    else {
      const d = h.data;
      add(d.ok ? { id: "apps.healthz", group: "apps", level: "ok", label: "purser-desk answers", detail: `Image ${d.versions.image}, Node.js ${d.versions.node}, up ${d.uptime_s} s.` }
        : { id: "apps.healthz", group: "apps", level: "bad", label: "purser-desk answers", detail: clip(`It runs, but files are missing: ${d.bundle.missing.join(", ")}`, 400), fix: "Install the next signed image, or roll back (run0 bootc rollback)." });
      for (const b of d.backends) add(b.state === "up" ? { id: `apps.backend.${b.id}`, group: "apps", level: "ok", label: b.label, detail: "Listening." } : { id: `apps.backend.${b.id}`, group: "apps", level: "warn", label: b.label, detail: "Not listening: the apps that need it say so.", fix: `${sys(false, "systemctl")} status 'purser-*'` });
    }
    // The indicator's state file, rewritten every 15 seconds by purser-desk.
    const runtime = p.runtimeDir;
    if (runtime) {
      const st = p.exists(join(runtime, "purser/state.json"));
      add(st ? { id: "apps.state", group: "apps", level: "ok", label: "Top-bar indicator's state", detail: "Written by purser-desk." } : { id: "apps.state", group: "apps", level: "warn", label: "Top-bar indicator's state", detail: "Not written yet: the indicator shows a question mark.", fix: "systemctl --user restart purser-desk.service" });
    }
  }

  // Credentials: presence only, never a value (the files are not even opened).
  if (p.root) {
    add(p.exists(PATHS.auditKey) ? { id: "cred.purser-audit-key", group: "credentials", level: "ok", label: "Audit signing key", detail: "Sealed to the TPM (purser-gated)." }
      : { id: "cred.purser-audit-key", group: "credentials", level: o.firstboot ? "warn" : "bad", label: "Audit signing key", detail: "Not sealed: purser-gated cannot sign the audit log.", fix: "run0 systemctl start purser-firstboot.service (it makes and seals the key once)" });
  } else {
    for (const c of CREDENTIALS) {
      const f = join(p.home, ".config/credstore.encrypted", `${c.id}.cred`);
      add(p.exists(f) ? { id: `cred.${c.id}`, group: "credentials", level: "ok", label: c.label, detail: "Sealed to the TPM." } : { id: `cred.${c.id}`, group: "credentials", level: "warn", label: c.label, detail: "Not sealed yet: what needs it says so.", fix: "Purser Settings: paste it once to seal it (then restart purser-desk)." });
    }
  }

  // The desktop: the shell extension, dconf, the icon theme.
  const ext = ["metadata.json", "extension.js", "stylesheet.css"].filter((f) => !p.exists(join(PATHS.extension, f)));
  add(ext.length ? { id: "desktop.extension", group: "desktop", level: "bad", label: "Purser's top bar (shell extension)", detail: `Missing: ${ext.join(", ")}.`, fix: "Install the next signed image, or roll back (run0 bootc rollback)." }
    : { id: "desktop.extension", group: "desktop", level: "ok", label: "Purser's top bar (shell extension)", detail: "Installed." });
  if (!p.root) {
    const info = p.run("gnome-extensions", ["info", "purser@purser.os"]);
    if (info.status === 0) {
      const state = /^\s*State:\s*(\S+)/m.exec(info.stdout)?.[1] ?? "UNKNOWN";
      add(/^(ACTIVE|ENABLED)$/.test(state) ? { id: "desktop.extension.state", group: "desktop", level: "ok", label: "Shell extension state", detail: `${state.toLowerCase()}.` }
        : { id: "desktop.extension.state", group: "desktop", level: "warn", label: "Shell extension state", detail: `${clip(state, 30).toLowerCase()}: the top bar shows no Purser indicator.`, fix: "gnome-extensions enable purser@purser.os, then log out and in" });
    }
  }
  const dconf = [PATHS.dconfSource, PATHS.dconfLocks, PATHS.dconfProfile].filter((f) => !p.exists(f));
  add(dconf.length ? { id: "desktop.dconf", group: "desktop", level: "bad", label: "Desktop defaults (dconf)", detail: `Missing: ${dconf.join(", ")}.`, fix: "Install the next signed image, or roll back (run0 bootc rollback)." }
    : !p.exists(PATHS.dconfDb) ? { id: "desktop.dconf", group: "desktop", level: "bad", label: "Desktop defaults (dconf)", detail: "Not compiled: the lock, the wallpaper and the app grid fall back to GNOME's.", fix: sys(p.root, "dconf update") }
      : { id: "desktop.dconf", group: "desktop", level: "ok", label: "Desktop defaults (dconf)", detail: "Compiled, with Purser's locks." });
  const iconOk = p.exists(join(PATHS.iconTheme, "index.theme"));
  add(!iconOk ? { id: "desktop.icons", group: "desktop", level: "bad", label: "Purser icon theme", detail: "Not installed: the app grid shows stock icons.", fix: "Install the next signed image, or roll back (run0 bootc rollback)." }
    : !p.exists(join(PATHS.iconTheme, "icon-theme.cache")) ? { id: "desktop.icons", group: "desktop", level: "warn", label: "Purser icon theme", detail: "Installed, without its cache: icons load slowly.", fix: sys(p.root, `gtk-update-icon-cache --force ${PATHS.iconTheme}`) }
      : { id: "desktop.icons", group: "desktop", level: "ok", label: "Purser icon theme", detail: "Installed, with its cache." });
  if (!p.root && iconOk) {
    const g = p.run("gsettings", ["get", "org.gnome.desktop.interface", "icon-theme"]);
    if (g.status === 0 && !/^'Purser(-Day)?'$/.test(g.stdout.trim())) add({ id: "desktop.icons.chosen", group: "desktop", level: "warn", label: "Icon theme in use", detail: `${clip(g.stdout, 40)}, not Purser.`, fix: "gsettings reset org.gnome.desktop.interface icon-theme" });
  }

  // Security: USBGuard, the firewall zone, first boot, Purser's state folder.
  const usb = p.run("systemctl", ["is-active", "usbguard.service"]).stdout.trim();
  add(usb === "active" ? { id: "security.usbguard", group: "security", level: "ok", label: "USBGuard", detail: "Running: new USB devices are blocked until enrolled." }
    : { id: "security.usbguard", group: "security", level: "bad", label: "USBGuard", detail: `${clip(usb || "not running", 30)}: any USB device would be allowed.`, fix: sys(p.root, "systemctl enable --now usbguard.service") });
  const fw = p.run("firewall-cmd", ["--get-default-zone"]);
  const zone = fw.status === 0 ? fw.stdout.trim() : (/^DefaultZone=(\S+)$/m.exec(p.read(PATHS.firewalldConf) ?? "")?.[1] ?? null);
  add(zone === "purser" ? { id: "security.firewall", group: "security", level: "ok", label: "Firewall zone", detail: `purser (drop by default)${fw.status === 0 ? "" : ", from its configuration"}.` }
    : { id: "security.firewall", group: "security", level: "bad", label: "Firewall zone", detail: zone ? `${clip(zone, 40)}, not purser: incoming traffic is not dropped.` : "Not known: firewalld did not answer.", fix: sys(p.root, "firewall-cmd --set-default-zone=purser") });
  if (!o.firstboot) add(p.exists(PATHS.firstbootDone) ? { id: "security.firstboot", group: "security", level: "ok", label: "First boot", detail: "Done (USBGuard policy, Flathub verified, egress rules, audit key)." }
    : { id: "security.firstboot", group: "security", level: "bad", label: "First boot", detail: "Not done: USBGuard's policy, the egress rules and the audit key are missing.", fix: sys(p.root, "systemctl start purser-firstboot.service") });
  add(p.exists(PATHS.stateDir) ? { id: "security.state", group: "security", level: "ok", label: "Purser's state folder", detail: `${PATHS.stateDir} exists.` } : { id: "security.state", group: "security", level: "bad", label: "Purser's state folder", detail: `${PATHS.stateDir} is missing.`, fix: sys(p.root, "systemctl start purser-firstboot.service") });

  // The image: signed or not.
  const bootc = p.root ? p.run("bootc", ["status", "--json"]) : { status: 1, stdout: "" };
  const signed = signedFrom(bootc.status === 0 ? bootc.stdout : null, bootc.status === 0 ? null : (() => { const r = p.run("rpm-ostree", ["status", "--json"]); return r.status === 0 ? r.stdout : null; })());
  add(signed === true ? { id: "image.signed", group: "image", level: "ok", label: "Booted image", detail: "Signed, and its signature was checked (bootc)." }
    : signed === false ? { id: "image.signed", group: "image", level: "warn", label: "Booted image", detail: "Not verified by signature: updates are not checked against Purser's key.", fix: "run0 bootc switch --enforce-container-sigpolicy ghcr.io/agamemnon-coder/purser-os-workstation:latest" }
      : { id: "image.signed", group: "image", level: "warn", label: "Booted image", detail: "Not known: bootc and rpm-ostree did not answer.", fix: "run0 bootc status" });

  const summary = { ok: checks.filter((c) => c.level === "ok").length, warn: checks.filter((c) => c.level === "warn").length, bad: checks.filter((c) => c.level === "bad").length };
  return { v: 1, at: p.now().toISOString(), as: p.root ? "root" : "user", overall: summary.bad ? "bad" : summary.warn ? "warn" : "ok", summary, checks };
}

const COLOR = { ok: "\x1b[38;2;52;211;153m", warn: "\x1b[38;2;245;181;68m", bad: "\x1b[38;2;248;113;113m", dim: "\x1b[38;2;139;149;170m", b: "\x1b[1m", r: "\x1b[0m" };
const GROUP_LABEL: Record<Group, string> = { runtime: "Runtime", bundle: "Bundle", units: "System services", apps: "The apps' service", credentials: "Credentials (present or not; never shown)", desktop: "Desktop", security: "Security", image: "Image" };

/** Green, amber, red lines, grouped, each problem with its fix under it. */
export function formatDoctor(r: DoctorReport, color = true): string {
  const c = (k: keyof typeof COLOR, s: string) => (color ? `${COLOR[k]}${s}${COLOR.r}` : s);
  const mark = { ok: c("ok", "✓"), warn: c("warn", "▲"), bad: c("bad", "✗") };
  const head = { ok: c("ok", "● Everything checks out"), warn: c("warn", "● Works, with something to look at"), bad: c("bad", "● Something is broken") }[r.overall];
  const lines = [`${c("b", "purser doctor")}  ${head}  ${c("dim", `${r.summary.ok} fine · ${r.summary.warn} to look at · ${r.summary.bad} broken · as ${r.as} · ${r.at.slice(0, 16).replace("T", " ")} UTC`)}`];
  for (const g of GROUPS) {
    const cs = r.checks.filter((x) => x.group === g);
    if (!cs.length) continue;
    lines.push("", c("b", GROUP_LABEL[g]));
    for (const x of cs) {
      lines.push(`  ${mark[x.level]} ${x.label.padEnd(34)} ${x.level === "ok" ? c("dim", x.detail) : x.detail}`);
      if (x.fix && x.level !== "ok") lines.push(`      ${c("dim", "fix:")} ${x.fix}`);
    }
  }
  return lines.join("\n");
}

/** The last saved result: the newer of first boot's (root) and the user's own, parsed, or null. */
export function lastDoctor(home = homedir(), read: (p: string) => string | null = readText): DoctorReport | null {
  const parse = (p: string) => { const t = read(p); if (t === null) return null; try { const r = DoctorReport.safeParse(JSON.parse(t)); return r.success ? r.data : null; } catch { return null; } };
  const all = [parse(PATHS.rootResult), parse(join(home, PATHS.userResult))].filter((x): x is DoctorReport => x !== null);
  return all.sort((a, b) => b.at.localeCompare(a.at))[0] ?? null;
}

/** The short view Status and Welcome show: the problems first, each with its fix. */
export function doctorView(r: DoctorReport | null): { at: string; as: string; overall: Level; summary: DoctorReport["summary"]; problems: Check[] } | null {
  if (!r) return null;
  return { at: r.at, as: r.as, overall: r.overall, summary: r.summary, problems: r.checks.filter((c) => c.level !== "ok").sort((a, b) => (a.level === b.level ? 0 : a.level === "bad" ? -1 : 1)).slice(0, 30) };
}

function readText(p: string): string | null { try { return readFileSync(p, "utf8"); } catch { return null; } }

/** The machine itself. */
export function realProbe(): Probe {
  const root = process.getuid?.() === 0;
  return {
    root,
    home: homedir(),
    runtimeDir: process.env.XDG_RUNTIME_DIR ?? null,
    exists: existsSync,
    executable: (p) => { try { accessSync(p, constants.X_OK); return true; } catch { return false; } },
    read: readText,
    list: (d) => { try { return readdirSync(d); } catch { return []; } },
    run: (cmd, args) => { const r = spawnSync(cmd, args, { encoding: "utf8", timeout: 20_000, env: { ...process.env, LC_ALL: "C", SYSTEMD_PAGER: "", SYSTEMD_COLORS: "0" } }); return { status: r.error ? null : r.status, stdout: (r.stdout ?? "").slice(0, 1 << 20) }; },
    healthz: () => new Promise((resolve) => {
      const req = request({ host: "127.0.0.1", port: 8470, path: "/healthz", method: "GET", headers: { host: "127.0.0.1:8470" }, timeout: 4000 }, (res) => {
        let b = ""; res.on("data", (c: Buffer) => { b += c.toString("utf8"); if (b.length > 256 * 1024) req.destroy(); });
        res.on("end", () => { try { resolve(JSON.parse(b)); } catch { resolve({}); } });
      });
      req.on("timeout", () => req.destroy());
      req.on("error", () => resolve(null));
      req.end();
    }),
    now: () => new Date(),
  };
}
