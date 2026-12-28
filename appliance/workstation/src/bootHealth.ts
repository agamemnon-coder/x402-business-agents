// The health check after every boot (ROADMAP.md P4 756, 794, 943), in the spirit of greenboot: a few minutes after
// each boot, as root (purser-boot-health.service), Purser asks two questions and keeps the answers for the Status app
// and the Security Center (/var/lib/purser/boot-health.json, 0644: unit names, digests and sysctl names, no secret).
//
//   1. Did this image come up with its protections running? The audit, USBGuard, the firewall and Purser's two
//      sockets that hold the money path's gate and the vault (REQUIRED_UNITS). An image that passes once is
//      "known good" on this machine (its digest is kept). Only a regression rolls back by itself: a unit that was
//      active on the last healthy boot and that the new image breaks (systemd tried and it failed, or the image lost
//      the unit), on an image that never passed here, once per image, while the previous deployment is known good
//      with the same or a higher security version and no newer update is staged. Then `bootc rollback` makes the
//      previous image the next boot's default. Nothing restarts: the owner restarts when ready, as with every update
//      (no forced restart, ROADMAP.md 752). A unit the owner disabled or masked, one still starting, an image the
//      owner starts again after one rollback, or the owner's switch (REPORT_ONLY_FILE) is said, never acted on; so is
//      a previous image never seen healthy or one with a lower security version (it would reopen what the new one
//      fixed). Those rollbacks stay the owner's, behind the PIN and the key (purser-update-rollback.service, the gate).
//   2. Is the kernel as hardened as the image says? Every sysctl of 90-purser-workstation.conf read back from
//      /proc/sys, every kernel argument of kargs.d found on /proc/cmdline, no module of the image's blocklist
//      (modprobe.d/90-purser-workstation.conf) loaded, and the IOMMU live (/sys/class/iommu). Reported, never changed.
//   3. Is the firmware locked? The ThinkPad's supervisor password, boot order lock, BIOS rollback prevention and tamper
//      switch, read through think-lmi (../../hardening/src/biosSettings.ts). Reported, never changed.
//
// Pure except runBootHealth, which takes its I/O as arguments (bin/purser-boot-health.ts gives it the machine's);
// test/purser-os-ws-boot-health.test.ts holds every rule, the refusals first.
import { z } from "zod";
import { BiosReport, biosSettings } from "../../hardening/src/biosSettings.js";
import { parseBootc, securityVersion, type BootEntry } from "./updates.js";

export const STATE_FILE = "/var/lib/purser/boot-health.json";
export const SYSCTL_FILE = "/usr/lib/sysctl.d/90-purser-workstation.conf";
export const KARGS_FILE = "/usr/lib/bootc/kargs.d/10-purser-hardening.toml";
export const MODPROBE_FILE = "/usr/lib/modprobe.d/90-purser-workstation.conf";
/** The units without which this image is not safe to keep: the audit, USB, the firewall, the gate's and the vault's sockets. */
export const REQUIRED_UNITS = ["auditd.service", "usbguard.service", "firewalld.service", "purser-gated.socket", "purser-vault-broker.socket"] as const;
/** Known-good images remembered (newest last). */
export const MAX_KNOWN_GOOD = 8;
/** Checks before a verdict: units still starting get this many tries, ATTEMPT_GAP_MS apart. */
export const ATTEMPTS = 3;
export const ATTEMPT_GAP_MS = 40_000;

// ---------------------------------------------------------------------------------------------------------------
// The kernel's hardening, read back.
const Key = z.string().regex(/^[a-z0-9_]+(\.[a-z0-9_-]+){1,6}$/);
/** `key = value` lines of a sysctl.d file; comments and blank lines skipped; anything else refused. */
export function parseSysctlConf(text: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const raw of text.split("\n")) {
    const l = raw.trim();
    if (!l || l.startsWith("#") || l.startsWith(";")) continue;
    const m = /^(-?)([^=\s]+)\s*=\s*(.*)$/.exec(l);
    if (!m || !Key.safeParse(m[2]).success) throw new Error(`not a sysctl line: ${l.slice(0, 60)}`);
    out.set(m[2]!, m[3]!.trim());
  }
  return out;
}
/** /proc/sys path of a sysctl key (dots are directories). */
export const sysctlPath = (key: string) => `/proc/sys/${key.replace(/\./g, "/")}`;
/** The `kargs = [...]` list of a bootc kargs.d file. */
export function parseKargsToml(text: string): string[] {
  const m = /^kargs\s*=\s*\[(.*)\]\s*$/m.exec(text);
  if (!m) throw new Error("no kargs list");
  return [...m[1]!.matchAll(/"([^"\\]{1,200})"/g)].map((x) => x[1]!);
}
const modName = (n: string) => n.replace(/-/g, "_");
/** The modules a modprobe.d file makes unloadable (`install <module> /bin/false`), normalised to underscores. */
export function parseBlockedModules(text: string): string[] {
  return [...text.matchAll(/^install[ \t]+([A-Za-z0-9_-]{1,64})[ \t]+\/bin\/false[ \t]*$/gm)].map((m) => modName(m[1]!));
}
/** /proc/modules: the first word of each line. */
export const loadedModules = (text: string) => new Set(text.split("\n").map((l) => l.split(" ")[0] ?? "").filter((n) => /^[a-z0-9_-]{1,64}$/i.test(n)).map(modName));

export const KernelReport = z.strictObject({
  level: z.enum(["ok", "warn", "bad", "off"]),
  sysctl: z.strictObject({ checked: z.number().int().min(0).max(500), differ: z.array(z.strictObject({ key: Key, want: z.string().max(80), have: z.string().max(80) })).max(200), absent: z.array(Key).max(200) }),
  kargs: z.strictObject({ checked: z.number().int().min(0).max(100), missing: z.array(z.string().max(200)).max(100) }),
  modules: z.strictObject({ blocked: z.number().int().min(0).max(500), loaded: z.array(z.string().max(64)).max(200) }),
  iommu: z.number().int().min(0).max(64).nullable(),
  summary: z.string().max(300),
});
export type KernelReport = z.infer<typeof KernelReport>;
export interface KernelInputs {
  expected: Map<string, string>;
  /** The live value of a key, or null when it does not exist (or cannot be read). */
  live: (key: string) => string | null;
  kargs: string[];
  cmdline: string;
  blocked: string[];
  loaded: Set<string> | null;
  /** Entries in /sys/class/iommu (dmar0, dmar1 on Intel); null when it cannot be read. */
  iommu: number | null;
}
const norm = (v: string) => v.trim().replace(/\s+/g, " ");
export function kernelReport(i: KernelInputs): KernelReport {
  const differ: KernelReport["sysctl"]["differ"] = [], absent: string[] = [];
  for (const [key, want] of i.expected) {
    const have = i.live(key);
    if (have === null) absent.push(key);
    else if (norm(have) !== norm(want)) differ.push({ key, want: norm(want).slice(0, 80), have: norm(have).slice(0, 80) });
  }
  const tokens = new Set(i.cmdline.trim().split(/\s+/));
  const missing = i.kargs.filter((k) => !tokens.has(k));
  const live = i.loaded, loaded = live ? i.blocked.filter((m) => live.has(m)).sort() : [];
  const bad = differ.length > 0 || loaded.length > 0 || i.iommu === 0;
  const warn = absent.length > 0 || missing.length > 0 || i.iommu === null || live === null;
  const parts = [
    differ.length ? `${differ.length} setting${differ.length === 1 ? "" : "s"} changed (${differ.slice(0, 3).map((d) => d.key).join(", ")})` : `${i.expected.size - absent.length} settings as the image sets them`,
    missing.length ? `${missing.length} kernel argument${missing.length === 1 ? "" : "s"} missing (${missing.slice(0, 3).join(", ")})` : `${i.kargs.length} kernel arguments on`,
    live === null ? "loaded modules not reported" : loaded.length ? `blocked module loaded: ${loaded.slice(0, 3).join(", ")}` : `${i.blocked.length} modules blocked`,
    i.iommu === null ? "IOMMU not reported" : i.iommu === 0 ? "IOMMU OFF" : "IOMMU on",
  ];
  return {
    level: bad ? "bad" : warn ? "warn" : "ok",
    sysctl: { checked: i.expected.size, differ: differ.slice(0, 200), absent: absent.slice(0, 200) },
    kargs: { checked: i.kargs.length, missing: missing.slice(0, 100) },
    modules: { blocked: i.blocked.length, loaded },
    iommu: i.iommu,
    summary: parts.join("; ").slice(0, 300),
  };
}

// ---------------------------------------------------------------------------------------------------------------
// The image's health, and what to do about it.
const Digest = z.string().regex(/^sha256:[0-9a-f]{64}$/);
const When = z.string().regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,3})?Z$/);
export const ACTIONS = ["none", "rollback_queued", "rollback_failed", "rollback_needs_owner", "no_known_good", "no_rollback", "known_good_failing", "already_queued", "unknown_image", "not_a_regression", "rolled_back_before", "update_staged", "report_only"] as const;
/** The owner's switch: with this file present the check still runs and reports, and never rolls back. */
export const REPORT_ONLY_FILE = "/etc/purser/boot-health-report-only";
const UnitName = z.string().regex(/^[a-z0-9@._-]{1,80}$/);
const Unit = z.strictObject({ unit: UnitName, state: z.string().max(40), load: z.string().max(40), enabled: z.string().max(40) });
export const BootHealthState = z.strictObject({
  schema: z.literal("purser.boot-health/v1"),
  at: When,
  /** /proc/sys/kernel/random/boot_id: the desk shows "not checked this boot" when it is another boot's. */
  boot_id: z.string().regex(/^[0-9a-f-]{36}$/).nullable(),
  booted: z.strictObject({ digest: Digest.nullable(), version: z.string().max(80).nullable(), svn: z.number().int().min(1).max(9999).nullable() }),
  healthy: z.boolean(),
  units: z.array(Unit).max(20),
  /** The units that were active on the last healthy boot: only one of these failing now can be the update's fault. */
  baseline: z.array(UnitName).max(20),
  action: z.enum(ACTIONS),
  detail: z.string().max(400),
  known_good: z.array(Digest).max(MAX_KNOWN_GOOD),
  /** Images this check rolled back from, newest last: each at most once, then the owner decides. */
  rolled_back: z.array(z.strictObject({ digest: Digest, at: When })).max(MAX_KNOWN_GOOD),
  kernel: KernelReport.nullable(),
  /** The ThinkPad's BIOS security settings (think-lmi, read only); null on another maker's machine. */
  firmware: BiosReport.nullable(),
});
export type BootHealthState = z.infer<typeof BootHealthState>;
export type Action = (typeof ACTIONS)[number];
export type UnitState = z.infer<typeof Unit>;

/** The lists that outlive one check. */
export type Remembered = Pick<BootHealthState, "known_good" | "rolled_back" | "baseline">;

export interface Deploy { digest: string | null; version: string | null; svn: number | null }
export interface HealthInputs {
  at: string;
  bootId: string | null;
  booted: Deploy | null;
  rollback: Deploy | null;
  rollbackQueued: boolean;
  /** An update is already staged for the next boot: a rollback now would throw it away. */
  staged: boolean;
  reportOnly: boolean;
  /** `systemctl show -p Id,LoadState,ActiveState,UnitFileState` for each of REQUIRED_UNITS. */
  units: UnitState[];
  /** What earlier checks left (remembered): the images that passed here, the ones rolled back, and the units' baseline. */
  previous: Remembered | null;
  kernel: KernelReport | null;
  firmware?: BiosReport | null;
}

const short = (d: string | null) => (d ? d.slice(7, 19) : "unknown");
const OWNER_OFF = new Set(["disabled", "masked", "masked-runtime"]);
/** A failure the image can be blamed for: systemd tried and it failed, or the image lost the unit; never one the owner
 *  disabled or masked, never one still starting. */
const imageFault = (u: UnitState | undefined) => !!u && !OWNER_OFF.has(u.enabled.trim()) && (u.state.trim() === "failed" || ["not-found", "error", "bad-setting"].includes(u.load.trim()));

/** The verdict and the action. Rolls back only a regression (a unit active on the last healthy boot that the new image
 *  breaks), only a never-healthy image, only once per image, only to a known-good one, never down in security version. */
export function decide(i: HealthInputs): BootHealthState {
  const by = new Map(i.units.map((u) => [u.unit, u]));
  const failing = REQUIRED_UNITS.filter((u) => (by.get(u)?.state ?? "unknown").trim() !== "active");
  const healthy = failing.length === 0;
  const prevGood = i.previous?.known_good ?? [];
  const rolled = i.previous?.rolled_back ?? [];
  const baseline = healthy ? [...REQUIRED_UNITS] : i.previous?.baseline ?? [];
  const regressions = failing.filter((u) => baseline.includes(u) && imageFault(by.get(u)));
  const b = i.booted?.digest ?? null;
  let knownGood = prevGood;
  let action: Action = "none";
  let detail: string;
  if (healthy) {
    if (b) knownGood = [...prevGood.filter((d) => d !== b), b].slice(-MAX_KNOWN_GOOD);
    detail = `every protection is running (${REQUIRED_UNITS.length} units)${b ? `; image ${short(b)} is known good on this machine` : ""}`;
  } else {
    const what = failing.map((u) => { const x = by.get(u); return `${u} ${!x ? "not reported" : OWNER_OFF.has(x.enabled.trim()) ? `${x.enabled.trim()} by the owner` : x.load.trim() !== "loaded" ? `missing (${x.load.trim()})` : x.state.trim() || "unknown"}`; }).join(", ");
    const rb = i.rollback;
    if (!b) { action = "unknown_image"; detail = `${what}; bootc did not name the booted image, so nothing is rolled back`; }
    else if (prevGood.includes(b)) { action = "known_good_failing"; detail = `${what}; this image passed before on this machine, so the fault is not the update's: purser doctor says what to fix`; }
    else if (!regressions.length) { action = "not_a_regression"; detail = `${what}; not the update's doing (switched off by the owner, still starting, or no healthy boot before to compare with), so nothing is rolled back: purser doctor says what to fix`; }
    else if (i.reportOnly) { action = "report_only"; detail = `${what}; automatic rollback is off (${REPORT_ONLY_FILE}): roll back from Updates if you want the previous image`; }
    else if (rolled.some((r) => r.digest === b)) { action = "rolled_back_before"; detail = `${what}; this image was rolled back once already and you started it again, so it stays: roll back from Updates if you want`; }
    else if (i.rollbackQueued) { action = "already_queued"; detail = `${what}; a rollback is already queued for the next restart`; }
    else if (i.staged) { action = "update_staged"; detail = `${what}; a newer update is staged for the next restart and may fix it, so nothing is rolled back`; }
    else if (!rb || !rb.digest) { action = "no_rollback"; detail = `${what}; there is no previous image to go back to`; }
    else if (!prevGood.includes(rb.digest)) { action = "no_known_good"; detail = `${what}; the previous image ${short(rb.digest)} never passed this check here, so going back is the owner's choice (Updates, PIN and key)`; }
    else if (i.booted?.svn === null || i.booted?.svn === undefined || rb.svn === null || rb.svn < i.booted.svn) { action = "rollback_needs_owner"; detail = `${what}; the previous image has security version ${rb.svn ?? "none"} and this one ${i.booted?.svn ?? "none"}: going back could reopen what this update fixed, so it is the owner's choice (Updates, PIN and key)`; }
    else { action = "rollback_queued"; detail = `${what}; the previous image ${short(rb.digest)} (known good, security version ${rb.svn}) is queued for the next restart. Nothing restarts by itself`; }
  }
  const clip = (t: string) => t.trim().slice(0, 40) || "unknown";
  return BootHealthState.parse({
    schema: "purser.boot-health/v1", at: i.at, boot_id: i.bootId,
    booted: { digest: b, version: i.booted?.version ?? null, svn: i.booted?.svn ?? null },
    healthy, units: i.units.slice(0, 20).map((u) => ({ unit: u.unit, state: clip(u.state), load: clip(u.load), enabled: clip(u.enabled) })),
    baseline, action, detail: detail.slice(0, 400), known_good: knownGood,
    rolled_back: action === "rollback_queued" && b ? [...rolled, { digest: b, at: i.at }].slice(-MAX_KNOWN_GOOD) : rolled,
    kernel: i.kernel, firmware: i.firmware ?? null,
  });
}

/** `systemctl show -p Id,LoadState,ActiveState,UnitFileState u1 u2 …` into one record per required unit. */
/** What the top bar's notification needs when the check rolled back (purser-desk's state file): the image it went back
 *  from and when, once per rollback. Null for every other action, and for a record that does not parse. */
export function rollbackNotice(text: string | null): { at: string; from: string; version: string | null; detail: string } | null {
  const s = readState(text);
  if (!s || s.action !== "rollback_queued" || !s.booted.digest) return null;
  return { at: s.at, from: s.booted.digest, version: s.booted.version, detail: s.detail.slice(0, 200) };
}

export function unitsFromShow(stdout: string): UnitState[] {
  const blocks = new Map<string, Record<string, string>>();
  for (const block of stdout.split(/\n\s*\n/)) {
    const kv: Record<string, string> = {};
    for (const line of block.split("\n")) { const n = line.indexOf("="); if (n > 0) kv[line.slice(0, n)] = line.slice(n + 1).trim().slice(0, 40); }
    if (kv.Id) blocks.set(kv.Id, kv);
  }
  return REQUIRED_UNITS.map((unit) => { const kv = blocks.get(unit); return { unit, state: kv?.ActiveState || "unknown", load: kv?.LoadState || "unknown", enabled: kv?.UnitFileState || "unknown" }; });
}

/** The previous state, or null when absent or out of shape (then nothing is known good: the safe side). */
export function readState(text: string | null): BootHealthState | null {
  if (!text || text.length > 64 * 1024) return null;
  try { const p = BootHealthState.safeParse(JSON.parse(text)); return p.success ? p.data : null; } catch { return null; }
}

const Looseness = z.looseObject({ known_good: z.array(z.unknown()).catch([]), rolled_back: z.array(z.unknown()).catch([]), baseline: z.array(z.unknown()).catch([]) });
/** The lists alone, also from a record another version wrote (one field more or less and readState gives null): without
 *  them an image that was rolled back here would be staged again, and the known-good one would not be known. Each entry
 *  is parsed on its own; a crooked one is dropped, never guessed. Null when no list has anything. */
export function remembered(text: string | null): Remembered | null {
  if (!text || text.length > 64 * 1024) return null;
  let r: z.infer<typeof Looseness>;
  try { r = Looseness.parse(JSON.parse(text)); } catch { return null; }
  const keep = <T>(list: unknown[], one: z.ZodType<T>, max: number) => list.flatMap((x) => { const p = one.safeParse(x); return p.success ? [p.data] : []; }).slice(-max);
  const out = { known_good: keep(r.known_good, Digest, MAX_KNOWN_GOOD), rolled_back: keep(r.rolled_back, z.object({ digest: Digest, at: When }), MAX_KNOWN_GOOD), baseline: keep(r.baseline, UnitName, 20) };
  return out.known_good.length || out.rolled_back.length || out.baseline.length ? out : null;
}

// ---------------------------------------------------------------------------------------------------------------
// The run, with the machine passed in.
export interface Machine {
  run: (cmd: string, args: string[]) => { status: number | null; stdout: string };
  read: (path: string) => string | null;
  list: (dir: string) => string[] | null;
  write: (path: string, text: string) => void;
  sleep: (ms: number) => Promise<void>;
  now: () => Date;
}
const deployOf = (e: BootEntry | null | undefined, osRelease: string | null): Deploy | null => (e?.image ? { digest: e.image.imageDigest, version: e.image.version ?? null, svn: securityVersion(osRelease) } : null);

export function kernelFrom(m: Pick<Machine, "read" | "list">): KernelReport | null {
  const conf = m.read(SYSCTL_FILE), kargs = m.read(KARGS_FILE), mods = m.read(MODPROBE_FILE);
  if (conf === null || kargs === null || mods === null) return null;
  try {
    const dir = m.list("/sys/class/iommu");
    return kernelReport({ expected: parseSysctlConf(conf), live: (k) => m.read(sysctlPath(k)), kargs: parseKargsToml(kargs), cmdline: m.read("/proc/cmdline") ?? "", blocked: parseBlockedModules(mods), loaded: ((t) => (t === null ? null : loadedModules(t)))(m.read("/proc/modules")), iommu: dir === null ? null : dir.length });
  } catch { return null; }
}

export async function runBootHealth(m: Machine): Promise<BootHealthState> {
  const previous = remembered(m.read(STATE_FILE));
  let units: UnitState[] = [];
  for (let a = 1; a <= ATTEMPTS; a++) {
    units = unitsFromShow(m.run("systemctl", ["show", "-p", "Id,LoadState,ActiveState,UnitFileState", "--", ...REQUIRED_UNITS]).stdout);
    if (units.every((u) => u.state === "active") || a === ATTEMPTS) break;
    await m.sleep(ATTEMPT_GAP_MS);
  }
  const st = parseBootc(m.run("bootc", ["status", "--json"]).stdout);
  const host = st.ok ? st.host : null;
  const rbEntry = host?.status.rollback ?? null;
  const rbRoot = rbEntry?.ostree ? `/ostree/deploy/${rbEntry.ostree.stateroot ?? "default"}/deploy/${rbEntry.ostree.checksum}.${rbEntry.ostree.deploySerial}` : null;
  const bootId = (m.read("/proc/sys/kernel/random/boot_id") ?? "").trim();
  let state = decide({
    at: m.now().toISOString().replace(/\.\d+Z$/, "Z"),
    bootId: /^[0-9a-f-]{36}$/.test(bootId) ? bootId : null,
    booted: deployOf(host?.status.booted, m.read("/usr/lib/os-release")),
    rollback: deployOf(rbEntry, rbRoot ? m.read(`${rbRoot}/usr/lib/os-release`) : null),
    rollbackQueued: host?.status.rollbackQueued === true,
    staged: !!host?.status.staged?.image,
    reportOnly: m.read(REPORT_ONLY_FILE) !== null,
    units, previous, kernel: kernelFrom(m), firmware: biosSettings(m.list, m.read),
  });
  if (state.action === "rollback_queued") {
    const r = m.run("bootc", ["rollback"]);
    if (r.status !== 0) state = BootHealthState.parse({ ...state, action: "rollback_failed", detail: `${state.detail.split(";")[0]}; bootc rollback failed (${r.status}): roll back from Updates`.slice(0, 400), rolled_back: previous?.rolled_back ?? [] });
  }
  m.write(STATE_FILE, `${JSON.stringify(state)}\n`);
  return state;
}
