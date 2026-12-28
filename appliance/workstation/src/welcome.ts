// Welcome (ROADMAP P0 17, P3 706 to 719): the first five minutes on Purser OS Workstation, as a guided checklist of the
// real steps of appliance/INSTALL.md part W. Every step is marked done ONLY from the machine's own state, read here:
//
//   doctor       the first-boot self-test's result (purser doctor --save; /var/lib/purser/doctor.json), no red line
//   fingerprint  `fprintd-list <user>` lists at least one finger (W3a; it only ever unlocks the screen)
//   unlock_key   /etc/security/purser-u2f-keys has this user's line with a credential (purser-unlock-enrol, W7a)
//   operator     /etc/purser/workstation/operator-key.json is a valid enrolled key (purser-operator-setup, W5)
//   disk         systemd-cryptenroll's slot list shows a tpm2 slot and the LUKS token says it needs a PIN (W4),
//                read from /var/lib/purser/disk-unlock.json (purser-disk-status, as root, lists only: it never enrols)
//   wifi         NetworkManager has an active Wi-Fi connection
//   cloud        a Purser Cloud host is set and its read-only connector token is sealed (W6)
//   claude       the Claude key is sealed and a model is picked (W6)
//   windows      the firmware lists Windows Boot Manager, so "Restart into Windows" works (BootNext, once)
//   migrate      an import from Windows or the stick finished (purser-migrate's own summary, W7)
//
// Skipping is the person's choice and is kept apart (~/.config/purser/welcome.json): a skipped step is "skipped",
// never "done", and comes back with one click. Nothing in that file can mark a step done. The TPM step shows the exact
// command and never runs it: binding the disk is the owner's act, in a terminal, with the recovery passphrase kept.
// Every command's output and every file is data: parsed, bounded, never run.
import { z } from "zod";
import type { DoctorReport } from "./doctor.js";

export const STEP_IDS = ["doctor", "fingerprint", "unlock_key", "operator", "disk", "wifi", "cloud", "claude", "windows", "migrate"] as const;
export type StepId = (typeof STEP_IDS)[number];
export const StepIdSchema = z.enum(STEP_IDS);

export const WELCOME_PATHS = {
  u2fKeys: "/etc/security/purser-u2f-keys",
  operatorKey: "/etc/purser/workstation/operator-key.json",
  operatorPin: "/etc/purser/workstation/operator-pin",
  diskStatus: "/var/lib/purser/disk-unlock.json",
  skips: ".config/purser/welcome.json",
  migrateSummary: ".local/state/purser/migrate/summary.json",
} as const;

/** What Welcome looks at, so a test can stand in for the machine. `run` is for read-only commands only. */
export interface WelcomeProbe {
  user: string;
  home: string;
  exists: (p: string) => boolean;
  read: (p: string) => string | null;
  run: (cmd: string, args: string[]) => { status: number | null; stdout: string };
  doctor: () => DoctorReport | null;
  settings: () => { cloud_host: string | null; claude_model: string | null };
  sealed: (name: string) => boolean;
  now: () => Date;
}

export type StepState = "done" | "todo" | "skipped" | "unavailable";
export interface Check { done: boolean; available: boolean; evidence: string; command?: string }
export interface StepView { id: StepId; title: string; why: string; state: StepState; evidence: string; command: string | null; open: string | null; skippable: boolean; recheck: boolean }

// ---------------------------------------------------------------------------------------------------------------
// The parsers: each takes a command's output or a file's text and says what it shows, nothing more.

const USER = /^[a-z_][a-z0-9_-]{0,31}$/;

/** `fprintd-list <user>`: how many fingers are enrolled, or null when there is no reader. */
export function parseFprintd(out: string): { reader: boolean; fingers: number } {
  const text = out.slice(0, 16 * 1024);
  if (/No devices available/i.test(text)) return { reader: false, fingers: 0 };
  const fingers = [...text.matchAll(/^\s*-\s*#\d+:\s*[a-z-]+\s*$/gm)].length;
  return { reader: /Fingerprints for user|has no fingers enrolled|Using device/i.test(text) || fingers > 0, fingers };
}

/** pam_u2f's mappings file (user:keyhandle,pubkey,type,opts[:more…]): how many credentials this user has. */
export function u2fCredentials(text: string | null, user: string): number {
  if (!text || !USER.test(user)) return 0;
  const line = text.slice(0, 256 * 1024).split("\n").find((l) => l.startsWith(`${user}:`));
  if (!line) return 0;
  return line.slice(user.length + 1).split(":").filter((c) => /^[A-Za-z0-9+/=_*-]{8,}(,[A-Za-z0-9+/=_-]{8,})?(,[a-z0-9]+)?(,[+a-z]*)?$/.test(c)).length;
}

export const OperatorKey = z.strictObject({ rp_id: z.literal("purser-os.settings"), credential_id: z.string().min(8).max(1024).regex(/^[A-Za-z0-9+/=_-]+$/), public_key_pem: z.string().max(4096).regex(/^-----BEGIN PUBLIC KEY-----\n[A-Za-z0-9+/=\n]+-----END PUBLIC KEY-----\n?$/), type: z.literal("es256") });

/** `systemd-cryptenroll <dev>` with no other argument: the keyslot table (SLOT TYPE). */
export function parseCryptenrollList(out: string): { slot: number; type: string }[] {
  const rows: { slot: number; type: string }[] = [];
  for (const l of out.slice(0, 16 * 1024).split("\n")) {
    const m = /^\s*(\d{1,2})\s+([a-z0-9-]{3,24})\s*$/.exec(l);
    if (m) rows.push({ slot: Number(m[1]), type: m[2]! });
  }
  return rows;
}

const DiskDevice = z.strictObject({
  dev: z.string().regex(/^\/dev\/(nvme\d+n\d+p\d+|sd[a-z]\d+|vd[a-z]\d+)$/),
  list: z.string().max(16 * 1024),
  tokens: z.array(z.strictObject({ type: z.string().max(40), pin: z.boolean(), pcrs: z.array(z.number().int().min(0).max(23)).max(24) })).max(32),
});
export const DiskStatus = z.strictObject({ v: z.literal(1), at: z.string().max(40), devices: z.array(DiskDevice).max(16) });
export type DiskStatus = z.infer<typeof DiskStatus>;

/** The TPM + PIN step from purser-disk-status's record: done only when systemd-cryptenroll lists a tpm2 slot, the
 * LUKS token for it asks for a PIN and binds PCR 7, and a password slot remains as the recovery key. */
export function diskCheck(text: string | null): Check & { dev: string | null } {
  let s: DiskStatus | null = null;
  if (text !== null) { try { const p = DiskStatus.safeParse(JSON.parse(text)); s = p.success ? p.data : null; } catch { s = null; } }
  if (text === null) return { done: false, available: true, evidence: "Not checked yet: press Check (it lists the disk's key slots as root, and changes nothing).", dev: null };
  if (!s) return { done: false, available: true, evidence: "The disk check's record is not readable; press Check again.", dev: null };
  if (!s.devices.length) return { done: false, available: false, evidence: "No encrypted (LUKS) partition was found: the install was not encrypted.", dev: null };
  for (const d of s.devices) {
    const slots = parseCryptenrollList(d.list);
    const tpm = slots.some((x) => x.type === "tpm2"), pass = slots.some((x) => x.type === "password" || x.type === "recovery");
    const tok = d.tokens.find((t) => t.type === "systemd-tpm2");
    if (tpm && tok?.pin && tok.pcrs.includes(7) && pass) return { done: true, available: true, evidence: `${d.dev}: TPM2 with PIN, PCR ${tok.pcrs.join("+")}; the passphrase stays as the recovery key (checked ${s.at.slice(0, 16).replace("T", " ")}).`, dev: d.dev };
    if (tpm && tok && !tok.pin) return { done: false, available: true, evidence: `${d.dev}: bound to the TPM WITHOUT a PIN. Enrol again with --tpm2-with-pin=yes (wipe the old tpm2 slot after).`, dev: d.dev };
    if (tpm && !pass) return { done: false, available: true, evidence: `${d.dev}: no passphrase slot left. Add a recovery key first (systemd-cryptenroll --recovery-key).`, dev: d.dev };
  }
  const d = s.devices[0]!;
  return { done: false, available: true, evidence: `${d.dev}: only a passphrase unlocks it; bind it to the TPM and a PIN.`, dev: d.dev };
}

/** The exact W4 command, for the owner to run in a terminal. Shown, never run by Purser. */
export function tpmCommand(dev: string | null): string {
  const d = dev && /^\/dev\/(nvme\d+n\d+p\d+|sd[a-z]\d+|vd[a-z]\d+)$/.test(dev) ? dev : "/dev/nvme0n1pN";
  return `run0 systemd-cryptenroll --tpm2-device=auto --tpm2-pcrs=7 --tpm2-with-pin=yes ${d}`;
}

/** `nmcli -t -f TYPE,STATE connection show --active`: is a Wi-Fi connection up, and is anything else up. */
export function parseNmActive(out: string): { wifi: boolean; other: boolean } {
  const rows = out.slice(0, 16 * 1024).split("\n").map((l) => l.split(":")).filter((r) => r.length === 2);
  const up = rows.filter((r) => r[1] === "activated");
  return { wifi: up.some((r) => r[0] === "802-11-wireless"), other: up.some((r) => r[0] !== "802-11-wireless" && r[0] !== "loopback") };
}

/** `efibootmgr`: does the firmware list Windows Boot Manager (what "Restart into Windows" starts, once). */
export function hasWindowsBootEntry(out: string): boolean {
  return /^Boot[0-9A-Fa-f]{4}\*?\s+Windows Boot Manager/m.test(out.slice(0, 64 * 1024));
}

export const MigrateSummary = z.strictObject({
  v: z.literal(1),
  imports: z.array(z.strictObject({ what: z.enum(["documents", "bookmarks", "wifi"]), source: z.enum(["windows", "stick"]), at: z.string().max(40), files: z.number().int().nonnegative(), bytes: z.number().int().nonnegative(), skipped: z.number().int().nonnegative(), ok: z.boolean() })).max(100),
});
export type MigrateSummary = z.infer<typeof MigrateSummary>;
export function readMigrateSummary(text: string | null): MigrateSummary {
  if (text === null) return { v: 1, imports: [] };
  try { const p = MigrateSummary.safeParse(JSON.parse(text)); return p.success ? p.data : { v: 1, imports: [] }; } catch { return { v: 1, imports: [] }; }
}

export const Skips = z.strictObject({ v: z.literal(1), skipped: z.array(StepIdSchema).max(STEP_IDS.length) });
/** The person's skips. Anything else in the file (a "done" list, a wrong shape) is ignored: it can only skip. */
export function readSkips(text: string | null): Set<StepId> {
  if (text === null) return new Set();
  try { const p = Skips.safeParse(JSON.parse(text)); return p.success ? new Set(p.data.skipped) : new Set(); } catch { return new Set(); }
}
export const SkipBody = z.strictObject({ step: StepIdSchema, skip: z.boolean() });
export function withSkip(current: Set<StepId>, body: unknown): string {
  const b = SkipBody.parse(body);
  const next = new Set(current);
  if (b.skip) next.add(b.step); else next.delete(b.step);
  return `${JSON.stringify({ v: 1, skipped: STEP_IDS.filter((s) => next.has(s)) })}\n`;
}

// ---------------------------------------------------------------------------------------------------------------
// The steps, in INSTALL.md's order. Each check reads; none writes, enrols or starts anything.

type StepDef = { id: StepId; title: string; why: string; open: string | null; skippable: boolean; recheck: boolean; check: (p: WelcomeProbe) => Check };

export const STEPS: readonly StepDef[] = [
  {
    id: "doctor", title: "The first-boot self-test", why: "purser doctor checked every Purser unit, socket, credential and file on first boot. A red line says what is wrong and how to fix it.", open: "open.status", skippable: false, recheck: true,
    check: (p) => {
      const r = p.doctor();
      if (!r) return { done: false, available: true, evidence: "No result yet: the first boot did not save one.", command: "purser doctor --save" };
      const s = `${r.summary.ok} fine, ${r.summary.warn} to look at, ${r.summary.bad} wrong (${r.as}, ${r.at.slice(0, 16).replace("T", " ")})`;
      return { done: r.overall !== "bad", available: true, evidence: r.overall === "bad" ? `${s}: fix the red lines below first.` : s, command: "purser doctor" };
    },
  },
  {
    id: "fingerprint", title: "Fingerprint for the screen", why: "Unlocks the screen faster with the ThinkPad's reader (the system's fprintd). It never approves money or opens the gate.", open: null, skippable: true, recheck: true,
    check: (p) => {
      if (!USER.test(p.user)) return { done: false, available: false, evidence: "No desktop user." };
      const r = p.run("fprintd-list", [p.user]);
      if (r.status === null) return { done: false, available: false, evidence: "fprintd is not installed." };
      const f = parseFprintd(r.stdout);
      if (!f.reader) return { done: false, available: false, evidence: "No fingerprint reader was found." };
      return { done: f.fingers > 0, available: true, evidence: f.fingers > 0 ? `${f.fingers} finger${f.fingers === 1 ? "" : "s"} enrolled.` : "No finger enrolled yet.", command: "fprintd-enroll" };
    },
  },
  {
    id: "unlock_key", title: "Security key for login and unlock", why: "From then on login and the lock screen need your password AND a touch of the key. Enrol a spare the same way.", open: "open.security", skippable: true, recheck: true,
    check: (p) => {
      const n = u2fCredentials(p.read(WELCOME_PATHS.u2fKeys), p.user);
      return { done: n > 0, available: true, evidence: n > 0 ? `${n} key${n === 1 ? "" : "s"} enrolled for ${p.user}${n === 1 ? ": enrol a spare too" : ""}.` : "No key enrolled: the password alone still logs in (the preview of W3a).", command: `run0 purser-unlock-enrol ${USER.test(p.user) ? p.user : "<you>"}` };
    },
  },
  {
    id: "operator", title: "The operator's PIN and key (the gate)", why: "Every outward action (a release, a sealed token, a VPN file) asks this PIN and a touch on the secure screen. Kept by purser-gated, out of the desktop's reach.", open: "open.security", skippable: true, recheck: true,
    check: (p) => {
      const t = p.read(WELCOME_PATHS.operatorKey);
      let key = false;
      if (t !== null) { try { key = OperatorKey.safeParse(JSON.parse(t)).success; } catch { key = false; } }
      const pin = p.exists(WELCOME_PATHS.operatorPin);
      return { done: key && pin, available: true, evidence: key && pin ? "The operator's key and PIN are enrolled." : key ? "The key is enrolled but the PIN record is missing: run the setup again." : "Not enrolled: outward actions are refused until it is.", command: "run0 /usr/libexec/purser/purser-operator-setup" };
    },
  },
  {
    id: "disk", title: "The disk: TPM and a PIN", why: "The disk opens with the TPM and your PIN, only on this machine with this firmware (PCR 7). Keep the installer's passphrase as the recovery key. Purser shows the command and checks the result; it never runs it.", open: null, skippable: true, recheck: true,
    check: (p) => { const d = diskCheck(p.read(WELCOME_PATHS.diskStatus)); return { done: d.done, available: d.available, evidence: d.evidence, command: tpmCommand(d.dev) }; },
  },
  {
    id: "wifi", title: "Wi-Fi", why: "Join your network. Networks exported from Windows come in with Move from Windows.", open: "open.settings", skippable: true, recheck: true,
    check: (p) => {
      const r = p.run("nmcli", ["-t", "-f", "TYPE,STATE", "connection", "show", "--active"]);
      if (r.status !== 0) return { done: false, available: true, evidence: "NetworkManager did not answer." };
      const n = parseNmActive(r.stdout);
      return { done: n.wifi, available: true, evidence: n.wifi ? "Connected over Wi-Fi." : n.other ? "Connected by cable; no Wi-Fi network yet." : "Not connected." };
    },
  },
  {
    id: "cloud", title: "Sign in to Purser Cloud", why: "Your company's Cloud host and a read-only key made for this laptop. The CFO approves payments there with Face ID; this machine cannot approve.", open: "open.cloud", skippable: true, recheck: true,
    check: (p) => {
      const h = p.settings().cloud_host, t = p.sealed("purser-cloud");
      return { done: !!h && t, available: true, evidence: h && t ? `Connected to ${h}, read only.` : h ? `Host ${h} is set; seal this laptop's read-only key in Settings (an owner makes it in Purser Cloud).` : "No Purser Cloud host is set." };
    },
  },
  {
    id: "claude", title: "Seal the Claude key", why: "Sealed to the TPM and never shown again; pick your model. Claude reads and drafts; it never approves.", open: "open.settings", skippable: true, recheck: true,
    check: (p) => {
      const k = p.sealed("purser-claude"), m = p.settings().claude_model;
      return { done: k && !!m, available: true, evidence: k && m ? `Key sealed; model ${m}.` : k ? "Key sealed; pick a model." : "No key sealed yet." };
    },
  },
  {
    id: "windows", title: "Restart into Windows", why: "From the Purser menu: the next start goes to Windows Boot Manager once (UEFI BootNext), so BitLocker sees its usual boot and asks no recovery key. The start after is Purser OS again.", open: null, skippable: true, recheck: true,
    check: (p) => {
      const r = p.run("efibootmgr", []);
      if (r.status !== 0) return { done: false, available: false, evidence: "Not a UEFI start, or the firmware's entries are not readable." };
      return hasWindowsBootEntry(r.stdout) ? { done: true, available: true, evidence: "The firmware lists Windows Boot Manager: Restart into Windows works." } : { done: false, available: false, evidence: "No Windows Boot Manager entry: this machine has no Windows to go back to." };
    },
  },
  {
    id: "migrate", title: "Move from Windows", why: "Documents, Desktop, Pictures, bookmarks and Wi-Fi networks, copied read-only. Nothing on Windows changes; BitLocker is left alone.", open: "open.migrate", skippable: true, recheck: true,
    check: (p) => {
      const s = readMigrateSummary(p.read(`${p.home}/${WELCOME_PATHS.migrateSummary}`));
      const done = s.imports.filter((i) => i.ok);
      return { done: done.length > 0, available: true, evidence: done.length ? `Imported: ${[...new Set(done.map((i) => i.what))].join(", ")}.` : "Nothing imported yet." };
    },
  },
];

/** One step, checked now. The state comes from the check alone; a skip can only turn "todo" into "skipped". */
export function checkStep(p: WelcomeProbe, id: StepId, skipped: ReadonlySet<StepId> = new Set()): StepView {
  const d = STEPS.find((s) => s.id === id)!;
  let c: Check;
  try { c = d.check(p); } catch { c = { done: false, available: true, evidence: "The check failed; try again." }; }
  const state: StepState = c.done === true ? "done" : skipped.has(id) && d.skippable ? "skipped" : c.available ? "todo" : "unavailable";
  return { id, title: d.title, why: d.why, state, evidence: c.evidence.slice(0, 300), command: c.command ?? null, open: d.open, skippable: d.skippable, recheck: d.recheck };
}

export interface WelcomeView { steps: StepView[]; progress: { done: number; total: number; skipped: number; unavailable: number }; next: StepId | null; user: string }

export function welcomeView(p: WelcomeProbe): WelcomeView {
  const skipped = readSkips(p.read(`${p.home}/${WELCOME_PATHS.skips}`));
  const steps = STEP_IDS.map((id) => checkStep(p, id, skipped));
  const count = (s: StepState) => steps.filter((x) => x.state === s).length;
  const relevant = steps.filter((x) => x.state !== "unavailable").length;
  return { steps, progress: { done: count("done"), total: relevant, skipped: count("skipped"), unavailable: count("unavailable") }, next: steps.find((x) => x.state === "todo")?.id ?? null, user: USER.test(p.user) ? p.user : "" };
}

/** What "Check" may start before a step is read again: only these, each read-only. The disk's lists key slots as root
 * (purser-disk-status.service, which polkit lets the desktop user start); the doctor saves its own result. Never
 * systemd-cryptenroll itself, never an enrolment. */
export function recheckCommand(id: StepId): { cmd: string; args: string[] } | null {
  if (id === "disk") return { cmd: "systemctl", args: ["start", "purser-disk-status.service"] };
  if (id === "doctor") return { cmd: "/usr/bin/purser-doctor", args: ["--save", "--json"] };
  return null;
}
