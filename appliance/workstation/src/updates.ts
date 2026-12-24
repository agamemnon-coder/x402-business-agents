// The Updates center (ROADMAP.md P4, "Updates and rollback"): what bootc booted, staged and keeps for rollback, whether
// each image is signed by the owner's key, the staged image's own release notes, and the four things a person can do:
// check now, stage, restart to update, roll back. Each is refused, with the reason, when it is not safe:
//
//   - an image is "verified" only when bootc recorded that it enforced containers-policy for it (signature
//     "containerPolicy"), it came from Purser's repository over the registry, the policy on this machine requires a
//     sigstore signature with a key for that repository, and that key is the owner's key the image itself ships in /usr
//     (same SPKI SHA-256). Anything else is refused and the page says which link of the chain is missing;
//   - a staged image whose security version (SECURITY_VERSION in its own os-release, appliance/security-version) is
//     below the booted one's, or that names none while the booted one does, is refused: purser-svn would not bless it.
//     Refused is also dropped, right after staging (dropBelowFloor, purser-update-floor, the stage unit's ExecStopPost):
//     a staged image starts at any restart, not only at this page's button.
//     A lower version or an older build date with the same security version is a downgrade warning, not a refusal;
//   - staging and restarting wait for AC power or a battery at or above BATTERY_MIN, and never happen during a call
//     (a Purser Meet window open, or any program holding the camera);
//   - roll back goes through purser-gated only (the PIN on the secure screen and a touch of the key), bound to the
//     digest of the rollback deployment the page showed; this module never starts the rollback unit itself;
//   - after the first boot of a new image, purser doctor runs; a red result offers the rollback (through the gate).
//
// bootc status --json needs root: the root units (check, stage, rollback) leave a snapshot at
// /var/lib/purser/bootc-status.json (purser-bootc-status), which the desk reads when it cannot ask bootc itself.
// Every input (bootc's JSON, the policy, os-release, the notes) is parsed with zod and refused when malformed; the
// release notes are data shown as text, never followed.
import { createHash, createPublicKey } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";

export const REPO = "ghcr.io/agamemnon-coder/purser-os-workstation";
/** The owner's image-signing key as the signed image ships it (read-only /usr). */
export const OWNER_KEY = "/usr/share/purser/workstation/image-signing.pub";
/** Where a policy may point for the key: the image's own copy, or the copy W3 put on /etc before the first switch. */
export const KEY_PATHS = [OWNER_KEY, "/etc/pki/containers/purser-ws.pub"] as const;
export const POLICY = "/etc/containers/policy.json";
export const SNAPSHOT = "/var/lib/purser/bootc-status.json";
export const NOTES = "usr/share/purser/workstation/release-notes.json";
export const BATTERY_MIN = 50;
const MAX_STATUS = 256 * 1024;

// ---------------------------------------------------------------------------------------------------------------
// bootc status --json (bootc 1.x, org.containers.bootc/v1; v1alpha1 is the same shape from bootc 0.1.x).
const Printable = (n: number) => z.string().max(n).regex(/^[\x20-\x7e]*$/, "printable ASCII only");
const Digest = z.string().regex(/^sha256:[0-9a-f]{64}$/);
const ImageRef = z.string().min(3).max(300).regex(/^[a-z0-9][a-z0-9.:/_@-]*$/i, "not an image reference");
const Signature = z.union([z.literal("containerPolicy"), z.literal("insecure"), z.strictObject({ ostreeRemote: z.string().regex(/^[\w.-]{1,64}$/) })]);
const ImageReference = z.object({ image: ImageRef, transport: z.string().regex(/^[a-z-]{2,24}$/), signature: Signature.nullable().optional() });
const ImageStatus = z.object({
  image: ImageReference,
  version: Printable(80).nullable().optional(),
  timestamp: z.string().regex(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d{1,9})?(Z|[+-]\d\d:\d\d)$/).nullable().optional(),
  imageDigest: Digest,
  architecture: Printable(20).optional(),
});
const Ostree = z.object({ checksum: z.string().regex(/^[0-9a-f]{64}$/), deploySerial: z.number().int().min(0).max(1_000_000), stateroot: z.string().regex(/^[A-Za-z0-9_.-]{1,64}$/).optional() });
const BootEntry = z.object({ image: ImageStatus.nullable(), cachedUpdate: ImageStatus.nullable().optional(), incompatible: z.boolean(), pinned: z.boolean(), store: Printable(40).nullable().optional(), ostree: Ostree.nullable().optional() });
export const BootcHost = z.object({
  apiVersion: z.enum(["org.containers.bootc/v1", "org.containers.bootc/v1alpha1"]),
  kind: z.literal("BootcHost"),
  metadata: z.object({ name: Printable(64).optional() }).optional(),
  spec: z.object({ image: ImageReference.nullable().optional(), bootOrder: z.enum(["default", "rollback"]).optional() }).optional(),
  status: z.object({ booted: BootEntry, staged: BootEntry.nullable().optional(), rollback: BootEntry.nullable().optional(), rollbackQueued: z.boolean().optional(), type: z.literal("bootcHost").nullable().optional() }),
});
export type BootcHost = z.infer<typeof BootcHost>;
export type BootEntry = z.infer<typeof BootEntry>;

/** bootc's JSON, or a refusal that says why. Oversized, non-JSON, another API, or any field out of shape is refused. */
export function parseBootc(text: string | null): { ok: true; host: BootcHost } | { ok: false; reason: string } {
  if (text === null || text.trim() === "") return { ok: false, reason: "bootc gave no status" };
  if (text.length > MAX_STATUS) return { ok: false, reason: "bootc's status is larger than any real one" };
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { return { ok: false, reason: "bootc's status is not JSON" }; }
  const p = BootcHost.safeParse(raw);
  if (!p.success) { const i = p.error.issues[0]!; return { ok: false, reason: `bootc's status is malformed at ${i.path.join(".") || "the top"}: ${i.message}`.slice(0, 200) }; }
  return { ok: true, host: p.data };
}

// ---------------------------------------------------------------------------------------------------------------
// The signature chain: bootc's record, the repository, the policy, the owner's key.
const Requirement = z.object({ type: z.string().max(40), keyPath: z.string().max(200).optional(), keyPaths: z.array(z.string().max(200)).max(8).optional(), signedIdentity: z.object({ type: z.string().max(40) }).passthrough().optional() }).passthrough();
const Policy = z.object({ default: z.array(Requirement).max(8), transports: z.record(z.string().max(40), z.record(z.string().max(300), z.array(Requirement).max(8))).optional() });

/** The repository of an image reference: without its tag or digest. */
export function repositoryOf(ref: string): string {
  const noDigest = ref.split("@")[0]!;
  const slash = noDigest.lastIndexOf("/"), colon = noDigest.lastIndexOf(":");
  return colon > slash ? noDigest.slice(0, colon) : noDigest;
}

/** SHA-256 of a PEM public key's SPKI DER, hex; null when it is not a public key. */
export function keyFingerprint(pem: string | null): string | null {
  if (!pem || pem.length > 8192) return null;
  try { return createHash("sha256").update(createPublicKey(pem).export({ type: "spki", format: "der" })).digest("hex"); } catch { return null; }
}

export interface PolicyVerdict { ok: boolean; why: string; keyPath?: string }
/** containers-policy for Purser's repository: every scope that covers it is exactly one sigstoreSigned requirement, with
 *  a key path Purser ships and matchRepository. A policy that accepts anything for it, or names another key, is refused. */
export function policyVerdict(policyText: string | null): PolicyVerdict {
  if (!policyText) return { ok: false, why: "no signature policy on this machine (/etc/containers/policy.json)" };
  let raw: unknown; try { raw = JSON.parse(policyText); } catch { return { ok: false, why: "the signature policy is not JSON" }; }
  const p = Policy.safeParse(raw);
  if (!p.success) return { ok: false, why: "the signature policy is malformed" };
  const docker = p.data.transports?.docker ?? {};
  // The repository's own scope and any narrower one (a tag or a digest of it), which would win over it. Wider scopes
  // (the registry, the namespace) are overridden by the repository's own rule.
  const scopes = Object.keys(docker).filter((s) => s === REPO || s.startsWith(`${REPO}:`) || s.startsWith(`${REPO}@`));
  if (!docker[REPO]) return { ok: false, why: `the signature policy has no rule for ${REPO}: the default applies` };
  let keyPath: string | undefined;
  for (const s of scopes) {
    const reqs = docker[s]!;
    if (reqs.length !== 1) return { ok: false, why: `the policy for ${s} has ${reqs.length} requirements, not one sigstore signature` };
    const r = reqs[0]!;
    if (r.type !== "sigstoreSigned") return { ok: false, why: `the policy for ${s} is ${r.type}, not sigstoreSigned` };
    if (!r.keyPath || r.keyPaths) return { ok: false, why: `the policy for ${s} does not name exactly one key` };
    if (!(KEY_PATHS as readonly string[]).includes(r.keyPath)) return { ok: false, why: `the policy for ${s} names a key Purser does not ship (${r.keyPath})` };
    if (r.signedIdentity?.type !== "matchRepository") return { ok: false, why: `the policy for ${s} does not bind the signature to the repository` };
    if (keyPath && keyPath !== r.keyPath) return { ok: false, why: "the policy names two different keys for Purser's repository" };
    keyPath = r.keyPath;
  }
  return { ok: true, why: `sigstore signature required, key ${keyPath}`, keyPath };
}

export interface Trust { verified: boolean; why: string; fingerprint: string | null }
/** One image: verified only when every link holds; otherwise the first link that does not, in words. */
export function imageTrust(img: z.infer<typeof ImageStatus> | null | undefined, policy: PolicyVerdict, keyPem: (path: string) => string | null): Trust {
  const no = (why: string): Trust => ({ verified: false, why, fingerprint: null });
  if (!img) return no("no image");
  if (img.image.transport !== "registry") return no(`not pulled from the registry (transport ${img.image.transport})`);
  if (repositoryOf(img.image.image) !== REPO) return no(`not Purser's repository: ${repositoryOf(img.image.image)}`);
  const s = img.image.signature;
  if (s !== "containerPolicy") return no(s === "insecure" ? "bootc pulled it without checking any signature (insecure)" : s && typeof s === "object" ? `bootc checked it against the ostree remote ${s.ostreeRemote}, not the owner's key` : "bootc did not enforce the signature policy for it (bootc switch --enforce-container-sigpolicy)");
  if (!policy.ok || !policy.keyPath) return no(policy.why);
  const owner = keyFingerprint(keyPem(OWNER_KEY));
  if (!owner) return no(`the owner's key is missing or not a public key (${OWNER_KEY})`);
  const used = policy.keyPath === OWNER_KEY ? owner : keyFingerprint(keyPem(policy.keyPath));
  if (used !== owner) return no(`the policy's key (${policy.keyPath}) is not the owner's key`);
  return { verified: true, why: `signed by the owner's key ${owner.slice(0, 16)}…, checked by containers-policy when bootc pulled it`, fingerprint: owner };
}

// ---------------------------------------------------------------------------------------------------------------
// Versions: the security version (a floor that only rises) and the release version (a warning).
export function osReleaseField(text: string | null, key: "SECURITY_VERSION" | "IMAGE_VERSION"): string | null {
  if (!text || text.length > 16_384) return null;
  const m = new RegExp(`^${key}=("?)([^"\\n]{1,80})\\1$`, "m").exec(text);
  return m ? m[2]! : null;
}
export function securityVersion(osRelease: string | null): number | null {
  const v = osReleaseField(osRelease, "SECURITY_VERSION");
  return v && /^[1-9]\d{0,3}$/.test(v) ? Number(v) : null;
}
/** -1, 0 or 1 for dotted numeric versions (a leading v ignored); null when either is not one. */
export function compareVersions(a: string | null | undefined, b: string | null | undefined): number | null {
  const parse = (v: string | null | undefined) => (v && /^v?\d{1,9}(\.\d{1,9}){0,5}$/.test(v) ? v.replace(/^v/, "").split(".").map(Number) : null);
  const x = parse(a), y = parse(b);
  if (!x || !y) return null;
  for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] ?? 0) - (y[i] ?? 0); if (d) return d < 0 ? -1 : 1; }
  return 0;
}

export interface Assessment { level: "ok" | "warn" | "refuse"; why: string[] }
/** The staged image against the booted one: a lower security version is refused; a lower version or date warns. */
export function assessStaged(booted: { version: string | null; built: string | null; svn: number | null }, staged: { version: string | null; built: string | null; svn: number | null }, tpmFloor: number | null = null): Assessment {
  const refuse: string[] = [], warn: string[] = [];
  const floor = Math.max(booted.svn ?? 0, tpmFloor ?? 0) || null;
  if (staged.svn === null && floor !== null) refuse.push(`the staged image names no security version; this machine is at ${floor}`);
  else if (staged.svn !== null && floor !== null && staged.svn < floor) refuse.push(`security version ${staged.svn} is below ${floor}: an older release, which purser-svn would not bless`);
  else if (staged.svn === null) warn.push("neither image names a security version");
  const c = compareVersions(staged.version, booted.version);
  if (c !== null && c < 0) warn.push(`downgrade: ${staged.version} is older than the booted ${booted.version}`);
  else if (c === null && staged.version !== booted.version) warn.push(`the versions cannot be compared (${staged.version ?? "none"} and ${booted.version ?? "none"})`);
  if (staged.built && booted.built && Date.parse(staged.built) < Date.parse(booted.built)) warn.push(`built ${staged.built.slice(0, 10)}, before the booted image (${booted.built.slice(0, 10)})`);
  return { level: refuse.length ? "refuse" : warn.length ? "warn" : "ok", why: [...refuse, ...warn] };
}

/**
 * After staging: an image assessStaged refuses is taken away before any restart can start it, and bootc is asked again
 * whether it is gone. Not ok (the unit fails, and the journal says why): bootc's answer cannot be read, or the image is
 * still there. Nothing staged, or an image at or above the floor: nothing is touched.
 * The floor is the booted image's own security version. No program passes tpmFloor yet: the workstation image does not
 * ship purser-svn, so nothing on it counts a version in the TPM, and a machine rolled back to an older image takes that
 * older image's version as its floor.
 */
export function dropBelowFloor(d: { status: () => string | null; readText: (path: string) => string | null; drop: () => void; tpmFloor?: number | null }): { ok: boolean; dropped: boolean; why: string } {
  const svnOf = (e: BootEntry | null | undefined) => { const root = deploymentRoot(e); return root ? securityVersion(d.readText(`${root}/usr/lib/os-release`)) : null; };
  const before = parseBootc(d.status());
  if (!before.ok) return { ok: false, dropped: false, why: `whether the staged image may start is not known: ${before.reason}` };
  const { booted, staged } = before.host.status;
  if (!staged) return { ok: true, dropped: false, why: "nothing is staged" };
  const at = { version: null, built: null };
  const a = assessStaged({ ...at, svn: svnOf(booted) ?? securityVersion(d.readText("/usr/lib/os-release")) }, { ...at, svn: svnOf(staged) }, d.tpmFloor ?? null);
  if (a.level !== "refuse") return { ok: true, dropped: false, why: "the staged image is at or above this machine's security version" };
  d.drop();
  const after = parseBootc(d.status());
  if (!after.ok || after.host.status.staged) return { ok: false, dropped: false, why: `${a.why[0]!}; it could not be dropped and may start at the next restart: do not restart, run "run0 rpm-ostree cleanup --pending"` };
  return { ok: true, dropped: true, why: `dropped the staged image: ${a.why[0]!}` };
}

// ---------------------------------------------------------------------------------------------------------------
// Release notes from the staged image's own files (its deployment's /usr): data, shown as text.
const unsafeChar = (c: number) => c < 0x20 || c === 0x7f || (c >= 0x202a && c <= 0x202e) || (c >= 0x2066 && c <= 0x2069);
const NoteText = z.string().min(1).max(300).refine((s) => ![...s].some((ch) => unsafeChar(ch.codePointAt(0)!)), "control or bidi characters");
export const ReleaseNotes = z.strictObject({ schema: z.literal("purser.ws-release-notes/v1"), title: NoteText, notes: z.array(NoteText).min(1).max(30) });
export type ReleaseNotes = z.infer<typeof ReleaseNotes>;
export function parseNotes(text: string | null): { ok: true; notes: ReleaseNotes } | { ok: false; reason: string } {
  if (text === null) return { ok: false, reason: "this image carries no release notes" };
  if (text.length > 32_768) return { ok: false, reason: "the release notes are larger than allowed" };
  let raw: unknown; try { raw = JSON.parse(text); } catch { return { ok: false, reason: "the release notes are not JSON" }; }
  const p = ReleaseNotes.safeParse(raw);
  return p.success ? { ok: true, notes: p.data } : { ok: false, reason: "the release notes are malformed; not shown" };
}
/** Where a deployment's files are: /ostree/deploy/<stateroot>/deploy/<checksum>.<serial>. */
export function deploymentRoot(e: BootEntry | null | undefined): string | null {
  const o = e?.ostree; if (!o) return null;
  return `/ostree/deploy/${o.stateroot ?? "default"}/deploy/${o.checksum}.${o.deploySerial}`;
}

// ---------------------------------------------------------------------------------------------------------------
// Power and calls.
export interface PowerSupply { name: string; type: string; online: boolean | null; capacity: number | null; scope: string | null }
/** /sys/class/power_supply, or null when it cannot be read at all. */
export function readPowerSupplies(root = "/"): PowerSupply[] | null {
  const dir = join(root, "sys/class/power_supply");
  let names: string[]; try { names = readdirSync(dir).filter((n) => /^[\w.:-]{1,64}$/.test(n)).slice(0, 32); } catch { return null; }
  const read = (n: string, f: string) => { try { return readFileSync(join(dir, n, f), "utf8").trim().slice(0, 40); } catch { return null; } };
  return names.map((n) => {
    const on = read(n, "online"), cap = read(n, "capacity");
    return { name: n, type: read(n, "type") ?? "Unknown", online: on === "1" ? true : on === "0" ? false : null, capacity: cap && /^\d{1,3}$/.test(cap) ? Math.min(100, Number(cap)) : null, scope: read(n, "scope") };
  });
}
export interface Verdict { ok: boolean; why: string }
export function powerVerdict(ps: PowerSupply[] | null, min = BATTERY_MIN): Verdict {
  if (ps === null) return { ok: false, why: "the power state could not be read" };
  if (ps.some((p) => (p.type === "Mains" || p.type === "USB") && p.online === true)) return { ok: true, why: "on AC power" };
  const batteries = ps.filter((p) => p.type === "Battery" && p.scope !== "Device");
  if (!batteries.length) return { ok: true, why: "no battery: on mains" };
  const low = batteries.find((b) => b.capacity === null || b.capacity < min);
  if (low) return { ok: false, why: low.capacity === null ? `the battery's charge (${low.name}) could not be read` : `on battery at ${low.capacity}%: plug in, or wait for ${min}%` };
  return { ok: true, why: `on battery at ${Math.min(...batteries.map((b) => b.capacity!))}% (at least ${min}%)` };
}
export interface CallState { meeting: boolean; camera: string[] }
export function callVerdict(c: CallState | null): Verdict {
  if (c === null) return { ok: false, why: "whether a call is on could not be read" };
  if (c.meeting) return { ok: false, why: "a Purser Meet call is open: after the call" };
  if (c.camera.length) return { ok: false, why: `the camera is in use (${c.camera.slice(0, 3).join(", ")}): after the call` };
  return { ok: true, why: "no call" };
}

// ---------------------------------------------------------------------------------------------------------------
// The page and its actions.
export interface DoctorLike { checks: { id: string; level: "ok" | "warn" | "bad"; label: string; detail: string }[] }
export type GateAnswer = { ok: true } | { ok: false; code: string; reason: string };
export interface UpdateDeps {
  /** bootc status --json: bootc itself when it answers (root), else the root units' snapshot. */
  status: () => string | null;
  /** A file on this machine (the policy, the keys, a deployment's os-release and notes). */
  readText: (path: string) => string | null;
  power: () => PowerSupply[] | null;
  call: () => CallState | null;
  /** Start one of the two units the desktop user may start (polkit). */
  start: (unit: "purser-update-check.service" | "purser-update-stage.service") => boolean;
  reboot: () => boolean;
  /** purser-gated: authorize on the secure screen (PIN and key), then execute with the grant. The only way to roll back. */
  gate: (action: { kind: "update.rollback"; to: string }) => Promise<GateAnswer>;
  doctor: () => Promise<DoctorLike>;
  /** The digest last seen booted and healthy (the desk's state file). */
  record: { read: () => string | null; write: (digest: string) => void };
  tpmFloor?: () => number | null;
  batteryMin?: number;
}
export interface ImageCard { version: string | null; digest: string; ref: string; built: string | null; svn: number | null; trust: Trust; pinned: boolean }
export interface UpdatesView {
  booted: ImageCard; staged: ImageCard | null; rollback: ImageCard | null;
  notes: { ok: true; notes: ReleaseNotes } | { ok: false; reason: string } | null;
  assessment: Assessment | null; power: Verdict; call: Verdict;
  can: { stage: Verdict; restart: Verdict; rollback: Verdict };
  rollbackQueued: boolean;
}
export type Result<T = null> = { ok: true; data: T; message: string } | { ok: false; code: string; reason: string };

export function createUpdates(d: UpdateDeps) {
  const min = d.batteryMin ?? BATTERY_MIN;
  const card = (e: BootEntry | null | undefined, pol: PolicyVerdict): ImageCard | null => {
    const img = e?.image; if (!e || !img) return null;
    const root = deploymentRoot(e);
    return { version: img.version ?? osReleaseField(root ? d.readText(`${root}/usr/lib/os-release`) : null, "IMAGE_VERSION"), digest: img.imageDigest, ref: img.image.image, built: img.timestamp ?? null, svn: securityVersion(root ? d.readText(`${root}/usr/lib/os-release`) : null), trust: imageTrust(img, pol, d.readText), pinned: e.pinned };
  };

  function view(): Result<UpdatesView> {
    const p = parseBootc(d.status());
    if (!p.ok) return { ok: false, code: "bootc", reason: p.reason };
    const pol = policyVerdict(d.readText(POLICY));
    const st = p.host.status;
    const booted = card(st.booted, pol);
    if (!booted) return { ok: false, code: "bootc", reason: "bootc names no booted image" };
    if (booted.svn === null) booted.svn = securityVersion(d.readText("/usr/lib/os-release"));
    const staged = card(st.staged, pol), rollback = card(st.rollback, pol);
    const stagedRoot = deploymentRoot(st.staged);
    const assessment = staged ? assessStaged(booted, staged, d.tpmFloor?.() ?? null) : null;
    const power = powerVerdict(d.power(), min), call = callVerdict(d.call());
    const both = (a: Verdict, b: Verdict): Verdict => (!a.ok ? a : !b.ok ? b : { ok: true, why: `${a.why}; ${b.why}` });
    const restart: Verdict = !staged ? { ok: false, why: "nothing is staged" }
      : !staged.trust.verified ? { ok: false, why: `the staged image is refused: ${staged.trust.why}` }
        : assessment?.level === "refuse" ? { ok: false, why: assessment.why[0]! }
          : both(power, call);
    const rb: Verdict = !rollback ? { ok: false, why: "there is no previous image" }
      : !rollback.trust.verified ? { ok: false, why: `the previous image is refused: ${rollback.trust.why}` }
        : st.rollbackQueued ? { ok: false, why: "a rollback is already queued for the next restart" }
          : { ok: true, why: "with your PIN and key, on the secure screen" };
    return { ok: true, message: "", data: {
      booted, staged, rollback, assessment, power, call, rollbackQueued: st.rollbackQueued === true,
      notes: staged && stagedRoot ? parseNotes(d.readText(`${stagedRoot}/${NOTES}`)) : staged ? { ok: false, reason: "the staged image's files could not be located" } : null,
      can: { stage: both(power, call), restart, rollback: rb },
    } };
  }

  return {
    view,
    /** Ask the registry whether a newer signed image exists (metadata only: no rule but the unit's own). */
    check(): Result {
      return d.start("purser-update-check.service") ? { ok: true, data: null, message: "Checked for a newer signed image" } : { ok: false, code: "failed", reason: "the update check did not start" };
    },
    /** Download and stage: on AC power or a charged battery, never during a call. */
    stage(): Result {
      const v = view(); if (!v.ok) return v;
      if (!v.data.can.stage.ok) return { ok: false, code: "not_now", reason: v.data.can.stage.why };
      return d.start("purser-update-stage.service") ? { ok: true, data: null, message: "Staging the newest signed image; it applies at the next restart" } : { ok: false, code: "failed", reason: "staging did not start" };
    },
    /** Restart into the staged image: only a verified one, never a lower security version, never on low battery or in a call. */
    restart(): Result {
      const v = view(); if (!v.ok) return v;
      if (!v.data.can.restart.ok) return { ok: false, code: v.data.staged && !v.data.staged.trust.verified ? "unsigned" : v.data.assessment?.level === "refuse" ? "downgrade" : v.data.staged ? "not_now" : "nothing_staged", reason: v.data.can.restart.why };
      return d.reboot() ? { ok: true, data: null, message: `Restarting into ${v.data.staged!.version ?? v.data.staged!.digest.slice(0, 19)}` } : { ok: false, code: "failed", reason: "the restart was refused" };
    },
    /** Roll back: through purser-gated (PIN and key), bound to the rollback deployment's digest. Nothing else. */
    async rollback(expect?: string): Promise<Result> {
      const v = view(); if (!v.ok) return v;
      if (!v.data.can.rollback.ok) return { ok: false, code: "refused", reason: v.data.can.rollback.why };
      const to = v.data.rollback!.digest;
      if (expect !== undefined && expect !== to) return { ok: false, code: "changed", reason: "the previous image changed since the page was shown: read it again" };
      const g = await d.gate({ kind: "update.rollback", to }).catch((): GateAnswer => ({ ok: false, code: "gate", reason: "the gate did not answer" }));
      return g.ok ? { ok: true, data: null, message: "The previous image starts at the next restart" } : { ok: false, code: g.code, reason: g.reason };
    },
    /** After the first boot of a new image: purser doctor. Red offers the rollback; green records this image as good. */
    async afterBoot(): Promise<Result<{ updated: boolean; healthy: boolean; bad: string[]; offerRollback: boolean }>> {
      const v = view(); if (!v.ok) return v;
      const last = d.record.read(), now = v.data.booted.digest;
      if (last === null || last === now) { if (last === null) d.record.write(now); return { ok: true, message: "", data: { updated: false, healthy: true, bad: [], offerRollback: false } }; }
      const rep = await d.doctor().catch((): DoctorLike => ({ checks: [{ id: "doctor", level: "bad", label: "purser doctor", detail: "did not run" }] }));
      const bad = rep.checks.filter((c) => c.level === "bad").map((c) => `${c.label}: ${c.detail}`.slice(0, 200));
      if (!bad.length) { d.record.write(now); return { ok: true, message: "The new image passed purser doctor", data: { updated: true, healthy: true, bad, offerRollback: false } }; }
      return { ok: true, message: "The new image failed purser doctor: roll back with your PIN and key", data: { updated: true, healthy: false, bad, offerRollback: v.data.can.rollback.ok } };
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------
// The live machine: bootc (or the root units' snapshot), /sys, the camera, systemctl, purser-gated.
export interface LiveUpdateOptions {
  home: string;
  /** purser-gated's authorize then execute, as purser-desk asks it (live.ts). */
  gate: (action: { kind: "update.rollback"; to: string }) => Promise<GateAnswer>;
  /** A Purser Meet window is open (meet.ts). */
  meeting: () => boolean;
  /** Programs holding /dev/video* open (meet.ts cameraUsers). */
  camera: () => string[];
  doctor: () => Promise<DoctorLike>;
  run: (cmd: string, args: string[]) => { status: number | null; stdout: string };
}
export function liveUpdates(o: LiveUpdateOptions) {
  const readText = (p: string) => { try { return readFileSync(p, "utf8").slice(0, 1 << 20); } catch { return null; } };
  const recordFile = join(o.home, ".local/state/purser/updates-last-good");
  return createUpdates({
    status: () => { const r = o.run("bootc", ["status", "--json"]); return r.status === 0 ? r.stdout : readText(SNAPSHOT); },
    readText,
    power: () => readPowerSupplies(),
    call: () => { try { return { meeting: o.meeting(), camera: o.camera() }; } catch { return null; } },
    start: (unit) => o.run("systemctl", ["start", ...(unit === "purser-update-stage.service" ? ["--no-block"] : []), unit]).status === 0,
    reboot: () => o.run("systemctl", ["reboot"]).status === 0,
    gate: o.gate,
    doctor: o.doctor,
    record: {
      read: () => { const t = readText(recordFile)?.trim() ?? null; return t && /^sha256:[0-9a-f]{64}$/.test(t) ? t : null; },
      write: (digest) => { try { mkdirSync(dirname(recordFile), { recursive: true }); writeFileSync(recordFile, `${digest}\n`, { mode: 0o600 }); } catch { /* best effort: the check runs again */ } },
    },
  });
}
