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
export const STATE = "/var/lib/purser/guard/state.json";
export const DEFENSE_FINDINGS = "/var/lib/purser-sandbox/defense/findings.jsonl";

export type Severity = "critical" | "high" | "medium" | "low";
const RANK: Record<Severity, number> = { critical: 3, high: 2, medium: 1, low: 0 };
export const KINDS = ["usb-burst", "pin-burst", "journal-integrity", "selftest-regression", "firewall-spike", "link-drop", "defense-finding", "honeyfile-read", "recovery-record", "security-version", "config-drift", "radio-unblocked"] as const;
export type Kind = (typeof KINDS)[number];

export interface Signals {
  at: string;
  usb_blocked: number;
  pin_failures: number;
  pin_locked: boolean;
  journal_ok: boolean | null;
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
  /** X-591-134: the radio types that are on now (rfkill: neither soft- nor hard-blocked); null when unknown. */
  radios?: string[] | null;
  /** When the gate last turned a radio on (ms since the epoch), from RADIO_GRANT; null when never or unknown. */
  radio_grant_at?: number | null;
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
  last: { selftest: Record<string, boolean> | null; link: string; fw_baseline: number; defense_seen: string[]; radios?: string[] | null };
}
export const emptyState = (): State => ({ at: "", findings: [], actions: [], proposals: [], last: { selftest: null, link: "", fw_baseline: 0, defense_seen: [], radios: null } });

const BOOT_CHAIN = new Set(["secure_boot", "pcr11_policy", "boot_integrity", "lockdown"]);

/** The detectors: each a pure function of this minute's signals and what the guard remembered. */
export function detect(s: Signals, last: State["last"]): Finding[] {
  const out: Finding[] = [];
  const f = (kind: Kind, severity: Severity, summary: string, key = "") => out.push({ id: `${kind}${key ? `-${key}` : ""}-${s.at.slice(0, 16).replace(/[^0-9]/g, "")}`, kind, severity, at: s.at, summary });
  if (s.usb_blocked >= 3) f("usb-burst", "high", `${s.usb_blocked} USB devices blocked in 10 minutes`);
  else if (s.usb_blocked >= 1) f("usb-burst", "low", `${s.usb_blocked} USB device(s) blocked`);
  if (s.pin_locked) f("pin-burst", "critical", "the settings PIN is locked out after wrong tries");
  else if (s.pin_failures >= 3) f("pin-burst", "high", `${s.pin_failures} wrong settings PINs in 10 minutes`);
  if (s.journal_ok === false) f("journal-integrity", "critical", "journalctl --verify fails: the sealed journal was changed or damaged");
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
  if (s.drift && s.drift.length) f("config-drift", "high", `${s.drift.length} managed file(s) differ from what Settings writes: ${s.drift.slice(0, 5).join(", ")}`);
  // X-591-134: a radio that came on since the last pass, with no grant from the gate just before: not the owner's. The
  // first pass (nothing remembered) and an unknown reading are not findings.
  if (s.radios && last.radios) {
    const came = s.radios.filter((t) => !last.radios!.includes(t)), granted = s.radio_grant_at != null && Date.parse(s.at) - s.radio_grant_at <= GRANT_WINDOW_MS && Date.parse(s.at) >= s.radio_grant_at;
    if (came.length && !granted) f("radio-unblocked", "high", `${came.join(", ")} turned on without the owner's PIN and key`);
  }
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
    if (f.kind === "recovery-record" || f.kind === "security-version") { add(auto, "lock_screen", f, f.kind === "recovery-record" ? "the recovery record was edited" : "an older release is running"); add(proposals, "drop_link", f, "stop co-signing until the machine is checked"); }
  }
  return { auto, proposals };
}

export interface GuardEnv { root: string; run: (cmd: string[]) => { status: number | null; stdout: string }; now: () => number; log: (e: Record<string, unknown>) => void }

/** Run one action's commands. Anything outside GUARD_ACTIONS is refused: the guard has no other verbs. */
export function execute(env: GuardEnv, action: string): { ok: boolean; detail: string } {
  if (!(GUARD_ACTIONS as readonly string[]).includes(action)) { env.log({ event: "guard.refused", action: String(action).slice(0, 40), why: "not a tightening action" }); return { ok: false, detail: "the guard can only alert, lock, reject USB, drop the link or turn the radios off" }; }
  const cmds = COMMANDS[action as GuardAction];
  const failed = cmds.map((c) => env.run([...c])).filter((r) => r.status !== 0).length;
  return { ok: failed === 0, detail: failed ? `${failed} command(s) failed` : "done" };
}

const lines = (s: string) => s.split("\n").filter(Boolean);
const Rfkill = z.object({ rfkilldevices: z.array(z.object({ type: z.string().regex(/^[a-z0-9]{1,20}$/), soft: z.string().max(20), hard: z.string().max(20) }).passthrough()).max(64) });
/** This minute's local signals, from the journal, purser-status, the notary's link and the Defense console's findings. */
export function collect(env: GuardEnv): Signals {
  const at = new Date(env.now()).toISOString();
  const j = (args: string[]) => lines(env.run(["journalctl", "-o", "json", "--no-pager", "--since=-10min", ...args]).stdout).map((l) => { try { return JSON.parse(l) as Record<string, unknown>; } catch { return null; } }).filter((x): x is Record<string, unknown> => !!x);
  const usb = j(["-u", "usbguard.service"]).filter((e) => /\b(block|reject)\b/i.test(String(e.MESSAGE ?? ""))).length;
  const settingsEvents = j(["-u", "purser-settingsd.service"]).map((e) => String(e.MESSAGE ?? ""));
  const pin = settingsEvents.filter((m) => m.includes('"reason":"pin_wrong"')).length;
  let pinLocked = false;
  try { pinLocked = (JSON.parse(readFileSync(join(env.root, "/var/lib/purser/settings/lockout.json"), "utf8")) as { locked_until?: number }).locked_until! > env.now(); } catch { /* none */ }
  const verify = env.run(["journalctl", "--verify", "--quiet"]);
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
  // X-591-134: the radios that are on (rfkill --json); unknown when rfkill is missing or says something else.
  let radios: string[] | null = null;
  const rf = env.run(["rfkill", "--json"]);
  if (rf.status === 0) { const p = Rfkill.safeParse((() => { try { return JSON.parse(rf.stdout) as unknown; } catch { return null; } })()); if (p.success) radios = [...new Set(p.data.rfkilldevices.filter((d) => d.soft === "unblocked" && d.hard === "unblocked").map((d) => d.type))].sort(); }
  let grantAt: number | null = null;
  try { const g = z.object({ at: z.number().int().positive() }).safeParse(JSON.parse(readFileSync(join(env.root, RADIO_GRANT), "utf8"))); if (g.success) grantAt = g.data.at; } catch { /* never granted */ }
  return { at, usb_blocked: usb, pin_failures: pin, pin_locked: pinLocked, journal_ok: verify.status === null ? null : verify.status === 0, selftest, fw_drops: fw, link, defense, honey_reads: honeyReads, recovery_ok: recoveryOk, svn_ok: svnOk, drift, radios, radio_grant_at: grantAt };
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
  };
  saveState(env.root, st);
  return st;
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
