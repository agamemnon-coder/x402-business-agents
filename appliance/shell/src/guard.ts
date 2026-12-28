// The appliance's own guard: Sentinel Guard's pattern (signals, detectors, findings, a fixed playbook) applied to this
// machine's local signals. Run every minute by purser-guard.timer (purser-settingsd --guard, root, the same sandbox as
// settingsd). Read-only towards everything but its own state file and the four actions below.
//
// It may only TIGHTEN. Its whole vocabulary is GUARD_ACTIONS: alert, lock the screen, reject new USB devices, drop the
// link to N1. There is no action that unlocks, allows, brings a link up, enables or changes a setting; undoing any of
// them is the operator's, in Settings, with the PIN and the security key. Alert and lock act at once (cheap to undo:
// the approver logs in again); rejecting USB and dropping the link stop the keyboard's or the notary's work, so they are
// proposals a person confirms with the operator PIN and a touch of the security key: a forged signal cannot take the
// notary offline by itself. Findings of the Defense console (defense.ts) are advice: they raise an alert, never an action.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";

export const GUARD_ACTIONS = ["alert", "lock_screen", "block_usb", "drop_link", "block_radios"] as const;
export type GuardAction = (typeof GUARD_ACTIONS)[number];
/** Acts at once. The others are proposals (PIN + key). */
export const AUTO: ReadonlySet<GuardAction> = new Set<GuardAction>(["alert", "lock_screen", "block_radios"]);
/** The only commands the guard ever runs, by action. Each one only takes something away. */
export const COMMANDS: Readonly<Record<GuardAction, readonly (readonly string[])[]>> = {
  alert: [],
  lock_screen: [["loginctl", "terminate-user", "approver"]],
  block_usb: [["usbguard", "set-parameter", "InsertedDevicePolicy", "reject"], ["usbguard", "set-parameter", "ImplicitPolicyTarget", "reject"]],
  drop_link: [["networkctl", "down", "wg0"]],
  // X-591-134: every radio off (airplane mode). Cheap to undo, and only through the gate: the owner's PIN and key.
  block_radios: [["rfkill", "block", "all"]],
};
/** Where the workstation's gate (purser-gated, "radio.on") writes when the owner turned a radio on with PIN and key. */
export const RADIO_GRANT = "/var/lib/purser-gate/radio-grant.json";
/** A radio that came on within this long of the gate's grant is the owner's; any other is not. */
export const GRANT_WINDOW_MS = 10 * 60_000;
/** The workstation's Lockdown Mode (purser-gated "lockdown.on", workstation/src/lockdown.ts): its state, the gate's. */
export const LOCKDOWN_STATE = "/var/lib/purser-gate/lockdown.json";
export const STATE = "/var/lib/purser/guard/state.json";
export const DEFENSE_FINDINGS = "/var/lib/purser-sandbox/defense/findings.jsonl";

export type Severity = "critical" | "high" | "medium" | "low";
const RANK: Record<Severity, number> = { critical: 3, high: 2, medium: 1, low: 0 };
export const KINDS = ["usb-burst", "pin-burst", "journal-integrity", "selftest-regression", "firewall-spike", "link-drop", "defense-finding", "honeyfile-read", "recovery-record", "security-version", "config-drift", "radio-unblocked", "lockdown-breach", "program-refused", "protection-off"] as const;
export type Kind = (typeof KINDS)[number];

export interface Signals {
  at: string;
  usb_blocked: number;
  pin_failures: number;
  pin_locked: boolean;
  journal_ok: boolean | null;
  /** Each journal file's own `journalctl --verify` verdict (PASS true, FAIL false); null when the output named none. */
  journal_files?: Record<string, boolean> | null;
  selftest: Record<string, boolean> | null;
  fw_drops: number;
  link: string;
  defense: DefenseFinding[];
  /** Reads of the decoy credentials (/etc/purser/honey/, audit key purser-honey) in the last ten minutes. */
  honey_reads?: number;
  /** purser-recovery-record check: every recovery the TPM counted has its line (true), one has none (false), unknown (null). */
  recovery_ok?: boolean | null;
  /** purser-svn check: this image is not below the TPM's security version (true), it is (false), unknown (null). */
  svn_ok?: boolean | null;
  /** P06-031: the managed files that differ from what settingsd writes for settings.json; null when unknown. */
  drift?: string[] | null;
  /** P06-031: what changed in /etc outside Settings (the appliance, etcBaseline.ts), one line for this pass; null: nothing, or unknown. */
  etc?: { severity: Severity; summary: string } | null;
  /** P20-008: the protections that should run and do not (the workstation, src/drift.ts); null when unknown. */
  off?: string[] | null;
  /** X-591-134: the radio types that are on now (rfkill: neither soft- nor hard-blocked); null when unknown. */
  radios?: string[] | null;
  /** When the gate last turned a radio on (ms since the epoch), from RADIO_GRANT; null when never or unknown. */
  radio_grant_at?: number | null;
  /** The radio that grant was for ("all": every one); left out when the grant does not say. */
  radio_grant_for?: string;
  /** Lockdown Mode: on, and whether the Wi-Fi in use was kept; null when off or unknown. */
  lockdown?: { on: boolean; wifi: boolean } | null;
  /** P06-024: starts the program list refused in the last ten minutes ("<when> <path>", from fapolicyd's journal lines). */
  programs?: string[];
  /** USB devices USBGuard allowed in the last ten minutes (an allow while Lockdown Mode rejects every new device). */
  usb_allowed?: number;
}
export const DefenseFinding = z.strictObject({
  schema: z.literal("purser.defense-finding/v1"),
  id: z.string().regex(/^[a-z0-9-]{4,80}$/),
  run: z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/),
  target: z.string().max(80),
  severity: z.enum(["critical", "high", "medium", "low"]),
  title: z.string().max(200),
  advice: z.string().max(1200),
  evidence: z.string().max(400),
  at: z.string().max(40),
});
export type DefenseFinding = z.infer<typeof DefenseFinding>;

export interface Finding { id: string; kind: Kind; severity: Severity; at: string; summary: string }
export interface Planned { id: string; action: GuardAction; finding: string; reason: string }
export interface State {
  at: string;
  findings: Finding[];
  actions: (Planned & { at: string; status: "done" | "failed" })[];
  proposals: (Planned & { at: string })[];
  last: {
    selftest: Record<string, boolean> | null; link: string; fw_baseline: number; defense_seen: string[]; radios?: string[] | null;
    /** The journal files that verified clean (the baseline): only one of these that now fails is a regression. null:
     *  no pass has read the files yet (a fresh install, or a state written before this field). */
    journal_clean?: string[] | null;
    /** The whole journal's last verdict, for when the per-file lines cannot be read. */
    journal_ok?: boolean | null;
    /** The refused starts already told: ten minutes of journal are read each minute, and one refusal is one finding. */
    programs?: string[];
    /** The drift already told: a file that stays changed is one finding, not one a minute. */
    drift?: string[] | null;
    /** False when the last pass could not compare: what was told is then not an answer about now. */
    drift_known?: boolean;
    /** The protections off at the last pass (one off twice in a row is a finding: a restart takes a moment), and told. */
    off?: string[] | null;
    off_told?: string[];
  };
}
export const emptyState = (): State => ({ at: "", findings: [], actions: [], proposals: [], last: { selftest: null, link: "", fw_baseline: 0, defense_seen: [], radios: null, journal_clean: null, journal_ok: null } });

const BOOT_CHAIN = new Set(["secure_boot", "pcr11_policy", "boot_integrity", "lockdown"]);

/** The detectors: each a pure function of this minute's signals and what the guard remembered. */
export function detect(s: Signals, last: State["last"]): Finding[] {
  const out: Finding[] = [];
  const f = (kind: Kind, severity: Severity, summary: string, key = "") => out.push({ id: `${kind}${key ? `-${key}` : ""}-${s.at.slice(0, 16).replace(/[^0-9]/g, "")}`, kind, severity, at: s.at, summary });
  if (s.usb_blocked >= 3) f("usb-burst", "high", `${s.usb_blocked} USB devices blocked in 10 minutes`);
  else if (s.usb_blocked >= 1) f("usb-burst", "low", `${s.usb_blocked} USB device(s) blocked`);
  if (s.pin_locked) f("pin-burst", "critical", "the settings PIN is locked out after wrong tries");
  else if (s.pin_failures >= 3) f("pin-burst", "high", `${s.pin_failures} wrong settings PINs in 10 minutes`);
  // The journal's seal. A fresh install often holds files that were never closed cleanly (a power cut, the installer's
  // own reboot): `journalctl --verify` fails on them from the first minute, and that is no attack. So the first pass
  // only takes a baseline, and only a file that verified clean before and fails now is a finding (once, when it turns).
  // Without per-file lines, the same rule for the whole journal: clean before, failing now.
  if (s.journal_files) {
    const clean = last.journal_clean;
    const regressed = clean ? Object.keys(s.journal_files).filter((p) => s.journal_files![p] === false && clean.includes(p)).sort() : [];
    if (regressed.length) f("journal-integrity", "critical", `journalctl --verify fails on ${regressed.length} journal file(s) that verified clean before: ${regressed.slice(0, 3).map((p) => p.slice(p.lastIndexOf("/") + 1)).join(", ")}`);
  } else if (s.journal_ok === false && last.journal_ok === true) f("journal-integrity", "critical", "journalctl --verify fails: the sealed journal was changed or damaged since it last verified clean");
  if (s.selftest && last.selftest) {
    const regressed = Object.keys(s.selftest).filter((k) => last.selftest![k] === true && s.selftest![k] === false);
    if (regressed.length) f("selftest-regression", regressed.some((k) => BOOT_CHAIN.has(k)) ? "critical" : "high", `self-test regressed: ${regressed.join(", ")}`);
  }
  const spike = Math.max(30, 5 * last.fw_baseline);
  if (s.fw_drops > spike) f("firewall-spike", s.fw_drops > 4 * spike ? "high" : "medium", `${s.fw_drops} firewall drops in 10 minutes (baseline ${last.fw_baseline})`);
  if (/^authenticated/.test(last.link) && !/^authenticated/.test(s.link)) f("link-drop", "medium", `the link to N1 dropped (${s.link || "no state"})`);
  for (const d of s.defense) if (!last.defense_seen.includes(d.id)) f("defense-finding", d.severity, `Defense research: ${d.title}`, d.id);
  // X-PLAN-051: nothing honest reads a decoy credential; a read is someone looking where keys are kept.
  if ((s.honey_reads ?? 0) > 0) f("honeyfile-read", "critical", `${s.honey_reads} read(s) of a decoy credential in /etc/purser/honey/ in 10 minutes`);
  // P07-009 / P07-008: the TPM-anchored records. Unknown (no TPM answer) is not a finding; false is.
  if (s.recovery_ok === false) f("recovery-record", "critical", "a recovery the TPM counted has no line in the record on the ESP: the record was edited");
  if (s.svn_ok === false) f("security-version", "critical", "this image is below the security version the TPM holds: an older release is running");
  // P06-031: a managed file changed by anyone but settingsd. An alert: the owner looks, and Settings writes it again.
  const drifted = (s.drift ?? []).filter((x) => !(last.drift ?? []).includes(x));
  if (drifted.length) f("config-drift", "high", `${s.drift!.length} managed file(s) changed outside Settings: ${drifted.slice(0, 5).join(", ")}`);
  if (s.etc) f("config-drift", s.etc.severity, s.etc.summary);
  // P20-008: a protection that stopped and stayed off for two passes. An alert here; the workstation pauses its agents.
  const off = (s.off ?? []).filter((x) => (last.off ?? []).includes(x) && !(last.off_told ?? []).includes(x));
  if (off.length) f("protection-off", "critical", `not running: ${off.join(", ")}`);
  // X-591-134: a radio that came on since the last pass, with no grant from the gate just before: not the owner's. The
  // first pass (nothing remembered) and an unknown reading are not findings.
  if (s.radios && last.radios) {
    // The grant counts for the radio it names: Wi-Fi turned on by the owner does not let Bluetooth in with it.
    const granted = s.radio_grant_at != null && Date.parse(s.at) - s.radio_grant_at <= GRANT_WINDOW_MS && Date.parse(s.at) >= s.radio_grant_at, of = s.radio_grant_for ?? "all";
    const came = s.radios.filter((t) => !last.radios!.includes(t) && !(granted && (of === "all" || of === t)));
    if (came.length) f("radio-unblocked", "high", `${came.join(", ")} turned on without the owner's PIN and key`);
  }
  // Lockdown Mode holds while it is on: no radio but the Wi-Fi it kept, no USB device let in. Either one breaking is
  // someone undoing it outside the gate; the guard turns the radios off and locks the screen.
  if (s.lockdown?.on) {
    const extra = (s.radios ?? []).filter((t) => !(t === "wlan" && s.lockdown!.wifi));
    if (extra.length) f("lockdown-breach", "high", `Lockdown Mode is on, yet ${extra.join(", ")} is on`, "radio");
    if ((s.usb_allowed ?? 0) > 0) f("lockdown-breach", "critical", `Lockdown Mode is on, yet USBGuard let ${s.usb_allowed} device(s) in`, "usb");
  }
  // P06-024: a program was kept from starting out of Downloads, a temporary folder or a stick. It did not run, so this
  // only tells: the owner either knows it (purser-programs allow) or has something to look at.
  const refused = (s.programs ?? []).filter((x) => !(last.programs ?? []).includes(x));
  if (refused.length) f("program-refused", refused.length >= 10 ? "high" : "medium", `${refused.length} start(s) of a program that is not on the list refused: ${[...new Set(refused.map((x) => x.slice(x.indexOf(" ") + 1)))].slice(0, 3).join(", ")}`);
  return out;
}

/** The playbook: what each finding may lead to. Only GUARD_ACTIONS; defense findings only ever alert. */
export function plan(findings: readonly Finding[]): { auto: Planned[]; proposals: Planned[] } {
  const auto: Planned[] = [], proposals: Planned[] = [];
  const add = (list: Planned[], action: GuardAction, f: Finding, reason: string) => {
    if (!list.some((p) => p.action === action)) list.push({ id: `${action}-${f.id}`.slice(0, 120), action, finding: f.id, reason });
  };
  for (const f of findings) {
    if (RANK[f.severity] >= RANK.medium) add(auto, "alert", f, f.summary);
    if (f.kind === "defense-finding") continue; // advice only
    if (f.kind === "pin-burst" && RANK[f.severity] >= RANK.high) add(auto, "lock_screen", f, "someone is guessing the settings PIN");
    if (f.kind === "usb-burst" && f.severity === "high") { add(auto, "lock_screen", f, "a burst of unknown USB devices"); add(proposals, "block_usb", f, "reject every new USB device until reboot"); }
    if (f.kind === "journal-integrity") add(auto, "lock_screen", f, "the evidence may have been changed");
    if (f.kind === "selftest-regression" && f.severity === "critical") { add(auto, "lock_screen", f, "the boot chain no longer verifies"); add(proposals, "drop_link", f, "stop co-signing until the boot chain verifies again"); }
    if (f.kind === "firewall-spike" && f.severity === "high") add(proposals, "drop_link", f, "a flood of refused traffic");
    if (f.kind === "honeyfile-read") { add(auto, "lock_screen", f, "someone read a decoy credential"); add(proposals, "drop_link", f, "stop co-signing until the machine is checked"); }
    if (f.kind === "radio-unblocked") add(auto, "block_radios", f, "a radio came on outside the gate: every radio off until the owner turns one on with PIN and key");
    if (f.kind === "lockdown-breach") { add(auto, f.id.startsWith("lockdown-breach-radio") ? "block_radios" : "lock_screen", f, "Lockdown Mode was undone outside the gate"); if (f.severity === "critical") add(proposals, "block_usb", f, "reject every new USB device until reboot"); }
    if (f.kind === "recovery-record" || f.kind === "security-version") { add(auto, "lock_screen", f, f.kind === "recovery-record" ? "the recovery record was edited" : "an older release is running"); add(proposals, "drop_link", f, "stop co-signing until the machine is checked"); }
  }
  return { auto, proposals };
}

export interface GuardEnv { root: string; run: (cmd: string[]) => { status: number | null; stdout: string; stderr?: string }; now: () => number; log: (e: Record<string, unknown>) => void }

/** `journalctl --verify`'s verdict per file: its "PASS: <path>" and "FAIL: <path> (why)" lines (stderr, in systemd's own
 *  words), for files under the journal's directories only. null when it named none (an old journalctl, no output). */
export function parseJournalVerify(out: string): Record<string, boolean> | null {
  const files: Record<string, boolean> = Object.create(null) as Record<string, boolean>;
  let n = 0;
  for (const l of out.split("\n")) {
    const m = /^(PASS|FAIL): (\/(?:var|run)\/log\/journal\/[A-Za-z0-9@._~:/-]{1,240}\.journal~?)(?:\s|$)/.exec(l.trim());
    if (!m || m[2]!.includes("/../")) continue;
    if (!(m[2]! in files)) { if (++n > 2000) break; files[m[2]!] = true; }
    if (m[1] === "FAIL") files[m[2]!] = false;
  }
  return n ? { ...files } : null;
}

/** Run one action's commands. Anything outside GUARD_ACTIONS is refused: the guard has no other verbs. */
export function execute(env: GuardEnv, action: string): { ok: boolean; detail: string } {
  if (!(GUARD_ACTIONS as readonly string[]).includes(action)) { env.log({ event: "guard.refused", action: String(action).slice(0, 40), why: "not a tightening action" }); return { ok: false, detail: "the guard can only alert, lock, reject USB, drop the link or turn the radios off" }; }
  const cmds = COMMANDS[action as GuardAction];
  const failed = cmds.map((c) => env.run([...c])).filter((r) => r.status !== 0).length;
  return { ok: failed === 0, detail: failed ? `${failed} command(s) failed` : "done" };
}

const lines = (s: string) => s.split("\n").filter(Boolean);
const Rfkill = z.object({ rfkilldevices: z.array(z.object({ type: z.string().regex(/^[a-z0-9]{1,20}$/), soft: z.string().max(20), hard: z.string().max(20) }).passthrough()).max(64) });
/** The radios' part of the signals: what is on, when the gate last turned one on, and Lockdown Mode. */
export function collectRadios(env: GuardEnv): Pick<Signals, "radios" | "radio_grant_at" | "radio_grant_for" | "lockdown"> {
  // X-591-134: the radios that are on (rfkill --json); unknown when rfkill is missing or says something else.
  let radios: string[] | null = null;
  const rf = env.run(["rfkill", "--json"]);
  if (rf.status === 0) { const p = Rfkill.safeParse((() => { try { return JSON.parse(rf.stdout) as unknown; } catch { return null; } })()); if (p.success) radios = [...new Set(p.data.rfkilldevices.filter((d) => d.soft === "unblocked" && d.hard === "unblocked").map((d) => d.type))].sort(); }
  let grantAt: number | null = null, grantFor: string | undefined;
  try { const g = z.object({ at: z.number().int().positive(), radio: z.string().max(20).optional() }).safeParse(JSON.parse(readFileSync(join(env.root, RADIO_GRANT), "utf8"))); if (g.success) { grantAt = g.data.at; grantFor = g.data.radio; } } catch { /* never granted */ }
  let lockdown: Signals["lockdown"] = null;
  let lockText: string | null = null;
  try { lockText = readFileSync(join(env.root, LOCKDOWN_STATE), "utf8"); } catch { /* never turned on */ }
  if (lockText !== null) {
    const l = z.object({ on: z.boolean(), wifi: z.string().nullable() }).passthrough().safeParse((() => { try { return JSON.parse(lockText) as unknown; } catch { return null; } })());
    // A state file that is there but unreadable counts as on (it only tightens), keeping no Wi-Fi.
    lockdown = l.success ? (l.data.on ? { on: true, wifi: l.data.wifi !== null } : null) : { on: true, wifi: false };
  }
  return { radios, radio_grant_at: grantAt, ...(grantFor === undefined ? {} : { radio_grant_for: grantFor }), lockdown };
}

/** This minute's local signals, from the journal, purser-status, the notary's link and the Defense console's findings. */
export function collect(env: GuardEnv): Signals {
  const at = new Date(env.now()).toISOString();
  const j = (args: string[]) => lines(env.run(["journalctl", "-o", "json", "--no-pager", "--since=-10min", ...args]).stdout).map((l) => { try { return JSON.parse(l) as Record<string, unknown>; } catch { return null; } }).filter((x): x is Record<string, unknown> => !!x);
  const usbEvents = j(["-u", "usbguard.service"]).map((e) => String(e.MESSAGE ?? ""));
  const usb = usbEvents.filter((m) => /\b(block|reject)\b/i.test(m)).length;
  const usbAllowed = usbEvents.filter((m) => /\btarget=allow\b|\bdevice.*\ballow(ed)?\b/i.test(m) && !/\b(block|reject)\b/i.test(m)).length;
  const settingsEvents = j(["-u", "purser-settingsd.service"]).map((e) => String(e.MESSAGE ?? ""));
  const pin = settingsEvents.filter((m) => m.includes('"reason":"pin_wrong"')).length;
  let pinLocked = false;
  try { pinLocked = (JSON.parse(readFileSync(join(env.root, "/var/lib/purser/settings/lockout.json"), "utf8")) as { locked_until?: number }).locked_until! > env.now(); } catch { /* none */ }
  // fapolicyd's own words for a refusal ("rule=3 dec=deny_syslog perm=execute … : path=/tmp/x"). The path is whatever a
  // file was named: only plain characters of it are kept, and it is never run or opened.
  const programs = j(["-u", "fapolicyd.service"]).flatMap((e) => {
    const m = /\bdec=deny\w* perm=execute\b.* : path=(.+)/.exec(String(e.MESSAGE ?? ""));
    return m ? [`${String(e.__REALTIME_TIMESTAMP ?? "").replace(/[^0-9]/g, "").slice(0, 20)} ${m[1]!.replace(/[^\x20-\x7e]/g, "?").slice(0, 120)}`] : [];
  }).slice(-200);
  const verify = env.run(["journalctl", "--verify"]);
  const journalFiles = parseJournalVerify(`${verify.stdout}\n${verify.stderr ?? ""}`);
  const fw = j(["-k"]).filter((e) => /purser-nft-(in|out|fwd)-drop/.test(String(e.MESSAGE ?? ""))).length;
  let selftest: Record<string, boolean> | null = null;
  try { selftest = Object.fromEntries((JSON.parse(env.run(["/usr/bin/purser-status", "--self-test", "--json"]).stdout) as { id: string; ok: boolean }[]).map((c) => [String(c.id).slice(0, 40), !!c.ok])); } catch { /* no answer */ }
  let link = "";
  try { link = String((JSON.parse(readFileSync(join(env.root, "/run/purser-notary/link.json"), "utf8")) as { state?: string }).state ?? ""); } catch { /* none */ }
  const defense: DefenseFinding[] = [];
  try { for (const l of lines(readFileSync(join(env.root, DEFENSE_FINDINGS), "utf8")).slice(-200)) { const r = DefenseFinding.safeParse(JSON.parse(l)); if (r.success) defense.push(r.data); } } catch { /* none yet */ }
  // The decoys' reads: the audit records under the purser-honey key, one SYSCALL record per read.
  const honey = env.run(["ausearch", "-k", "purser-honey", "-ts", "recent", "--format", "raw"]);
  const honeyReads = honey.status === 0 ? lines(honey.stdout).filter((l) => l.startsWith("type=SYSCALL")).length : 0;
  // P06-031: settingsd compares the managed files with what it writes (purser-settingsd --drift, read-only); the guard
  // imports nothing of the settings. A JSON list of paths; anything else is unknown.
  let drift: string[] | null = null;
  const d = env.run(["/usr/libexec/purser/purser-settingsd", "--drift"]);
  if (d.status === 0) { try { const v = JSON.parse(d.stdout) as unknown; if (Array.isArray(v) && v.every((x) => typeof x === "string")) drift = v.map((x) => x.slice(0, 200)).slice(0, 100); } catch { /* unknown */ } }
  // 0 holds, 1 fails; anything else (3: the TPM did not answer, 127: not installed) is unknown.
  const tri = (cmd: string[]): boolean | null => { const st = env.run(cmd).status; return st === 0 ? true : st === 1 ? false : null; };
  const recoveryOk = tri(["/usr/libexec/purser/purser-recovery-record", "check"]);
  const svnOk = tri(["/usr/libexec/purser/purser-svn", "check"]);
  return { at, usb_blocked: usb, usb_allowed: usbAllowed, programs, pin_failures: pin, pin_locked: pinLocked, journal_ok: verify.status === null ? null : verify.status === 0, journal_files: journalFiles, selftest, fw_drops: fw, link, defense, honey_reads: honeyReads, recovery_ok: recoveryOk, svn_ok: svnOk, drift, ...collectRadios(env) };
}

export function loadState(root: string): State {
  try { const s = JSON.parse(readFileSync(join(root, STATE), "utf8")) as State; return { ...emptyState(), ...s, last: { ...emptyState().last, ...s.last } }; } catch { return emptyState(); }
}
function saveState(root: string, s: State): void {
  const f = join(root, STATE);
  mkdirSync(dirname(f), { recursive: true });
  writeFileSync(`${f}.part`, `${JSON.stringify(s)}\n`, { mode: 0o640 });
  renameSync(`${f}.part`, f);
}

/** One pass: collect, detect, act on what may act at once, keep the rest as proposals. */
export function guardPass(env: GuardEnv, signals = collect(env)): State {
  const st = loadState(env.root);
  const findings = detect(signals, st.last);
  const { auto, proposals } = plan(findings);
  for (const p of auto) {
    const r = execute(env, p.action);
    env.log({ event: "guard.action", action: p.action, finding: p.finding, reason: p.reason, ok: r.ok });
    st.actions.push({ ...p, at: signals.at, status: r.ok ? "done" : "failed" });
  }
  for (const p of proposals) if (!st.proposals.some((x) => x.action === p.action)) { st.proposals.push({ ...p, at: signals.at }); env.log({ event: "guard.proposal", action: p.action, finding: p.finding, reason: p.reason }); }
  st.findings = [...st.findings, ...findings].slice(-60);
  st.actions = st.actions.slice(-60);
  st.at = signals.at;
  st.last = {
    selftest: signals.selftest ?? st.last.selftest,
    link: signals.link,
    fw_baseline: Math.round((st.last.fw_baseline * 9 + Math.min(signals.fw_drops, 1000)) / 10),
    defense_seen: [...new Set([...st.last.defense_seen, ...signals.defense.map((d) => d.id)])].slice(-500),
    // After turning them off, the radios that stay remembered are none: the next minute compares with that.
    radios: signals.radios === undefined || signals.radios === null ? st.last.radios ?? null : auto.some((p) => p.action === "block_radios") ? [] : signals.radios,
    // The baseline moves with the files: a clean file stays in it, a failing one leaves it (found once, above), a file
    // journald rotated away is dropped, and a new file joins once it verifies clean.
    journal_clean: signals.journal_files ? Object.keys(signals.journal_files).filter((p) => signals.journal_files![p]).sort().slice(0, 2000) : st.last.journal_clean ?? null,
    journal_ok: signals.journal_ok ?? st.last.journal_ok ?? null,
    programs: (signals.programs ?? st.last.programs ?? []).slice(-200),
    // An unknown answer (null) keeps what was told; a file or a protection that is right again may be told again later.
    drift: signals.drift ?? st.last.drift ?? null,
    drift_known: !!signals.drift,
    off: signals.off ?? (signals.off === null ? st.last.off ?? null : null),
    off_told: signals.off ? [...(st.last.off_told ?? []).filter((x) => signals.off!.includes(x)), ...signals.off.filter((x) => (st.last.off ?? []).includes(x) && !(st.last.off_told ?? []).includes(x))] : st.last.off_told ?? [],
  };
  saveState(env.root, st);
  return st;
}

/** The radios alone, at once (purser-radio-watch.service, started by udev when a radio comes on): the same detectors and
 *  the same action as the minute's pass. It leaves the guard's own time (st.at) alone, so it never makes a guard that
 *  stopped look alive. */
export function radioPass(env: GuardEnv): Finding[] {
  const st = loadState(env.root), at = new Date(env.now()).toISOString(), r = collectRadios(env);
  const quiet: Signals = { at, usb_blocked: 0, pin_failures: 0, pin_locked: false, journal_ok: null, selftest: null, fw_drops: 0, link: st.last.link, defense: [], ...r };
  const findings = detect(quiet, st.last);
  if (!findings.length) return []; // the owner's own, or nothing to compare with yet: the minute's pass remembers it
  const { auto } = plan(findings);
  for (const p of auto) {
    const x = execute(env, p.action);
    env.log({ event: "guard.action", action: p.action, finding: p.finding, reason: p.reason, ok: x.ok });
    st.actions.push({ ...p, at, status: x.ok ? "done" : "failed" });
  }
  st.findings = [...st.findings, ...findings].slice(-60);
  st.actions = st.actions.slice(-60);
  if (auto.some((p) => p.action === "block_radios")) st.last.radios = [];
  saveState(env.root, st);
  return findings;
}

/** A person confirmed a proposal (settingsd checked the PIN and the key first): run it, and drop it from the list. */
export function confirm(env: GuardEnv, id: string): { ok: boolean; detail: string } {
  const st = loadState(env.root);
  const p = st.proposals.find((x) => x.id === id);
  if (!p) return { ok: false, detail: "no such proposal (already done or dismissed)" };
  const r = execute(env, p.action);
  st.proposals = st.proposals.filter((x) => x.id !== id);
  st.actions.push({ ...p, at: new Date(env.now()).toISOString(), status: r.ok ? "done" : "failed" });
  saveState(env.root, st);
  env.log({ event: "guard.confirmed", action: p.action, proposal: id, ok: r.ok });
  return r;
}

/** Dismiss a proposal: nothing is run; it is logged. */
export function dismiss(env: GuardEnv, id: string): { ok: boolean } {
  const st = loadState(env.root);
  const before = st.proposals.length;
  st.proposals = st.proposals.filter((x) => x.id !== id);
  if (st.proposals.length === before) return { ok: false };
  saveState(env.root, st);
  env.log({ event: "guard.dismissed", proposal: id });
  return { ok: true };
}
