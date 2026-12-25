// TUF-style freshness for Purser OS releases (The Update Framework, https://theupdateframework.github.io/specification/latest/,
// sections "timestamp.json" and "Detailed client workflow", 5.4: check the signatures, check for a rollback attack, check
// for a freeze attack). A release's SHA256SUMS is signed but never expires; a mirror or a network attacker could then
// keep serving the last good release for ever (a freeze: "no update" looks the same as "an update is withheld"), or
// serve an older signed timestamp. Each release (and each refresh, at least every MAX_LIFETIME_DAYS) now carries
// timestamp.json:
//
//   signed:      { _type: "timestamp", spec, version (only rises), expires, release: { version, channel },
//                  meta: { "SHA256SUMS": { sha256, length } } }
//   signatures:  slh_dsa  SLH-DSA-SHA2-192s (FIPS 205) by the release key already pinned in the image, context
//                         purser.appliance-timestamp/v1 (not the SHA256SUMS context: one signature can never stand for
//                         the other);
//                hybrid   Ed25519 + ML-DSA-65 (FIPS 204) by the timestamp key pinned in the image, the scheme of
//                         Purser OS's signed bundles (appliance/shell/src/admin.ts).
//
// The device refuses, before anything is written: a missing timestamp, either signature missing or by another key,
// an expired one, one valid for longer than MAX_LIFETIME_DAYS, a version lower than the highest it has seen (or the
// same version with other content), and a SHA256SUMS other than the one the timestamp names.
//
// Two more signed roles stand beside it (P07-006; TUF "snapshot" and "targets", client workflow 5.5 and 5.6), so no
// mirror can join parts of different releases, each once validly signed:
//
//   targets.json   by the release key (SLH-DSA, context purser.appliance-targets/v1): every file of one release with its
//                  hash AND length, the release's version, channel and security version; exactly SHA256SUMS's files.
//   snapshot.json  by the timestamp key (Ed25519 + ML-DSA-65): which targets.json, by version, hash and length, is
//                  current. The timestamp names the snapshot the same way.
//
// Order: timestamp -> snapshot -> targets -> SHA256SUMS -> files. Each version only rises on a device; each expires.
// The security version in targets may not be below the running image's, before a byte is written (P07-008).
import { createHash } from "node:crypto";
import { slh_dsa_sha2_192s as slh } from "@noble/post-quantum/slh-dsa.js";
import { z } from "zod";
import { hybridSign, hybridVerify, HybridSignature, type HybridKeys, type PublicHybrid } from "../../shell/src/admin.js";
import { canonical } from "../../shell/src/settings.js";

export const SPEC = "purser.tuf-timestamp/v1";
export const CONTEXT = "purser.appliance-timestamp/v1";
export const MAX_LIFETIME_DAYS = 31;
export const FILE = "timestamp.json";
export const TPATHS = {
  releaseKey: "/usr/lib/purser/appliance-release-key.pub",
  timestampKeys: "/usr/lib/purser/appliance-timestamp-keys.json",
  trusted: "/var/lib/purser/update/timestamp.trusted.json",
  freshness: "/var/lib/purser/update-check/freshness.json",
} as const;

const hex64 = z.string().regex(/^[0-9a-f]{64}$/);
const Version = z.number().int().min(1).max(2 ** 31);
const Expires = z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/);
const ReleaseOf = z.object({ version: z.string().regex(/^[0-9]+(\.[0-9]+){1,5}$/), channel: z.enum(["stable", "candidate"]) }).strict();
/** One role naming another role's file: its version, hash and length. */
export const Pointer = z.object({ version: Version, sha256: hex64, length: z.number().int().min(1).max(1 << 20) }).strict();
export type Pointer = z.infer<typeof Pointer>;
export const Signed = z.object({
  _type: z.literal("timestamp"),
  spec: z.literal(SPEC),
  version: z.number().int().min(1).max(2 ** 31),
  expires: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/),
  release: z.object({ version: z.string().regex(/^[0-9]+(\.[0-9]+){1,5}$/), channel: z.enum(["stable", "candidate"]) }).strict(),
  meta: z.object({
    SHA256SUMS: z.object({ sha256: hex64, length: z.number().int().min(1).max(1 << 20) }).strict(),
    // Always there in a release (checkRepository refuses one without it).
    "snapshot.json": Pointer.optional(),
  }).strict(),
}).strict();
export type Signed = z.infer<typeof Signed>;
export const Timestamp = z.object({
  signed: Signed,
  signatures: z.object({ slh_dsa: z.object({ key_sha256: hex64, sig: z.string().max(30000) }).strict(), hybrid: HybridSignature }).strict(),
}).strict();
export type Timestamp = z.infer<typeof Timestamp>;
export const Trusted = z.object({
  version: z.number().int().min(1), signed_sha256: hex64, expires: z.string(),
  snapshot: z.object({ version: Version, signed_sha256: hex64 }).strict().optional(),
  targets: z.object({ version: Version, signed_sha256: hex64 }).strict().optional(),
}).strict();
export type Trusted = z.infer<typeof Trusted>;

const sha256 = (b: Uint8Array | string) => createHash("sha256").update(b).digest("hex");
const ctx = new TextEncoder().encode(CONTEXT);
export const signedBytes = (s: Signed) => new TextEncoder().encode(canonical(s));

/** Release side (appliance/hardening/bin, `timestamp sign`, on the owner's offline machine). */
export function signTimestamp(s: Signed, slhSecretKey: Uint8Array, hybrid: HybridKeys): Timestamp {
  const parsed = Signed.parse(s);
  const bytes = signedBytes(parsed);
  const sig = slh.sign(bytes, slhSecretKey, { context: ctx });
  const pub = slhSecretKey.slice(slhSecretKey.length - 48);
  if (!slh.verify(sig, bytes, pub, { context: ctx })) throw new Error("the SLH-DSA signature just made does not verify");
  return { signed: parsed, signatures: { slh_dsa: { key_sha256: sha256(pub), sig: Buffer.from(sig).toString("base64") }, hybrid: hybridSign(bytes, hybrid) } };
}

export const SNAPSHOT_FILE = "snapshot.json";
export const TARGETS_FILE = "targets.json";
export const TARGETS_CONTEXT = "purser.appliance-targets/v1";
/** targets.json changes only with a release; it still expires, so a forgotten device says so. */
export const MAX_TARGETS_DAYS = 400;

export const SnapshotSigned = z.object({ _type: z.literal("snapshot"), spec: z.literal("purser.tuf-snapshot/v1"), version: Version, expires: Expires, meta: z.object({ "targets.json": Pointer }).strict() }).strict();
export type SnapshotSigned = z.infer<typeof SnapshotSigned>;
export const Snapshot = z.object({ signed: SnapshotSigned, signatures: z.object({ hybrid: HybridSignature }).strict() }).strict();
const FileName = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._+-]{0,199}$/);
export const TargetsSigned = z.object({
  _type: z.literal("targets"), spec: z.literal("purser.tuf-targets/v1"), version: Version, expires: Expires,
  release: ReleaseOf, security_version: z.number().int().min(1).max(64),
  targets: z.record(FileName, z.object({ sha256: hex64, length: z.number().int().min(0).max(2 ** 40) }).strict()),
}).strict();
export type TargetsSigned = z.infer<typeof TargetsSigned>;
export const Targets = z.object({ signed: TargetsSigned, signatures: z.object({ slh_dsa: z.object({ key_sha256: hex64, sig: z.string().max(30000) }).strict() }).strict() }).strict();

const bytesOf = (o: unknown) => new TextEncoder().encode(canonical(o));
const pointerTo = (version: number, file: string): Pointer => ({ version, sha256: sha256(file), length: Buffer.byteLength(file) });

/** Release side: the three signed files of one release, as text (`release-sign`, on the owner's offline machine). */
export function signRepository(o: { version: number; now: Date; timestampDays: number; release: Signed["release"]; securityVersion: number; sums: Uint8Array; lengths: Readonly<Record<string, number>>; slhSecretKey: Uint8Array; hybrid: HybridKeys }): { timestamp: string; snapshot: string; targets: string } {
  const listed = parseSums(Buffer.from(o.sums).toString("utf8"));
  const bad = snapshotRefusal(Buffer.from(o.sums).toString("utf8"), o.release.version);
  if (bad || !listed) throw new Error(bad ?? "SHA256SUMS does not have its shape");
  const at = (days: number) => new Date(o.now.getTime() + days * 86400_000).toISOString().replace(/\.\d+Z$/, "Z");
  const targets: TargetsSigned["targets"] = {};
  for (const [name, h] of listed) {
    const length = o.lengths[name];
    if (length === undefined) throw new Error(`the length of ${name} is not known: every file of the release must be here to sign it`);
    targets[name] = { sha256: h, length };
  }
  const tSigned = TargetsSigned.parse({ _type: "targets", spec: "purser.tuf-targets/v1", version: o.version, expires: at(365), release: o.release, security_version: o.securityVersion, targets });
  const pub = o.slhSecretKey.slice(o.slhSecretKey.length - 48);
  const tCtx = new TextEncoder().encode(TARGETS_CONTEXT);
  const sig = slh.sign(bytesOf(tSigned), o.slhSecretKey, { context: tCtx });
  if (!slh.verify(sig, bytesOf(tSigned), pub, { context: tCtx })) throw new Error("the SLH-DSA signature just made does not verify");
  const targetsFile = `${JSON.stringify({ signed: tSigned, signatures: { slh_dsa: { key_sha256: sha256(pub), sig: Buffer.from(sig).toString("base64") } } }, null, 1)}\n`;
  const sSigned = SnapshotSigned.parse({ _type: "snapshot", spec: "purser.tuf-snapshot/v1", version: o.version, expires: at(o.timestampDays), meta: { "targets.json": pointerTo(o.version, targetsFile) } });
  const snapshotFile = `${JSON.stringify({ signed: sSigned, signatures: { hybrid: hybridSign(bytesOf(sSigned), o.hybrid) } }, null, 1)}\n`;
  const t = signTimestamp({ _type: "timestamp", spec: SPEC, version: o.version, expires: at(o.timestampDays), release: o.release,
    meta: { SHA256SUMS: { sha256: sha256(o.sums), length: o.sums.length }, "snapshot.json": pointerTo(o.version, snapshotFile) } }, o.slhSecretKey, o.hybrid);
  return { timestamp: `${JSON.stringify(t, null, 2)}\n`, snapshot: snapshotFile, targets: targetsFile };
}

/** SHA256SUMS as name -> hash; null when a line is not one. */
function parseSums(text: string): Map<string, string> | null {
  const out = new Map<string, string>();
  for (const line of text.split("\n")) {
    if (line === "") continue;
    const m = /^([0-9a-f]{64}) {2}([A-Za-z0-9._+-]{1,200})$/.exec(line);
    if (!m || out.has(m[2]!)) return null;
    out.set(m[2]!, m[1]!);
  }
  return out;
}

export type Code = "missing" | "malformed" | "wrong_key" | "bad_signature" | "expired" | "too_long" | "rollback" | "mismatch" | "mix_and_match" | "security_version";

/**
 * P07-006, mix-and-match (TUF 5.5, "snapshot"): the SHA256SUMS a timestamp names is the snapshot of exactly one release.
 * Every line is "<sha256>  <plain name>", no name twice, one image manifest, and every release file named for a
 * version (purser-appliance_<version>...) is named for the timestamp's version: a list that joins files of two releases,
 * each validly signed once, is refused before any file is read. Null when consistent.
 */
export function snapshotRefusal(sums: string, release: string): string | null {
  const names = new Set<string>();
  let manifests = 0;
  for (const line of sums.split("\n")) {
    if (line === "") continue;
    const m = /^[0-9a-f]{64} {2}([A-Za-z0-9._+-]{1,200})$/.exec(line);
    if (!m) return "SHA256SUMS has a line that is not \"<sha256>  <plain file name>\"";
    const name = m[1]!;
    if (names.has(name)) return `SHA256SUMS names ${name} twice`;
    names.add(name);
    const v = /^purser-appliance_([0-9]+(?:\.[0-9]+){1,5})(?=[._])/.exec(name)?.[1];
    if (v !== undefined && v !== release) return `SHA256SUMS joins ${name} (release ${v}) to release ${release}: files of two releases are never installed together`;
    if (/^purser-appliance_[0-9.]+\.image\.json$/.test(name)) manifests++;
  }
  return manifests === 1 ? null : `SHA256SUMS names ${manifests} image manifests, not one`;
}
export type Freshness =
  | { ok: true; version: number; expires: string; release: string; days_left: number; trusted: Trusted }
  | { ok: false; code: Code; reason: string };

export interface Keys { slhPublicKey: Uint8Array; timestampKeys: readonly PublicHybrid[] }

/**
 * The device's check (TUF 5.4): signatures, then rollback, then freeze; then the snapshot it names. `trusted` is the
 * highest timestamp this machine accepted before (null: none yet). On success, the new trusted record to store.
 */
export function checkFreshness(text: string | null, sums: Uint8Array | null, keys: Keys, trusted: Trusted | null, now: Date): Freshness {
  if (text === null) return { ok: false, code: "missing", reason: `the release has no ${FILE}: refused (a release without signed freshness could be a frozen one)` };
  let t: Timestamp;
  try { t = Timestamp.parse(JSON.parse(text)); } catch { return { ok: false, code: "malformed", reason: `${FILE} is not a Purser timestamp` }; }
  const bytes = signedBytes(t.signed);
  if (t.signatures.slh_dsa.key_sha256 !== sha256(keys.slhPublicKey)) return { ok: false, code: "wrong_key", reason: "the SLH-DSA signature is by another key than this image's release key" };
  let slhOk: boolean;
  try { slhOk = slh.verify(Buffer.from(t.signatures.slh_dsa.sig, "base64"), bytes, keys.slhPublicKey, { context: ctx }); } catch { slhOk = false; }
  if (!slhOk) return { ok: false, code: "bad_signature", reason: "the SLH-DSA signature over the timestamp does not verify" };
  const hv = hybridVerify(bytes, t.signatures.hybrid, keys.timestampKeys);
  if (!hv.ok) return { ok: false, code: hv.reason.includes("key") ? "wrong_key" : "bad_signature", reason: `the hybrid signature: ${hv.reason}` };
  const signedSha = sha256(bytes);
  if (trusted) {
    if (t.signed.version < trusted.version) return { ok: false, code: "rollback", reason: `timestamp version ${t.signed.version} is older than ${trusted.version}, which this machine already trusted (rollback refused)` };
    if (t.signed.version === trusted.version && signedSha !== trusted.signed_sha256) return { ok: false, code: "rollback", reason: `timestamp version ${t.signed.version} was seen before with other content: refused` };
  }
  const expires = Date.parse(t.signed.expires);
  if (!(expires > now.getTime())) return { ok: false, code: "expired", reason: `the timestamp expired at ${t.signed.expires}: refused (freeze attack, or a release nobody refreshed)` };
  if (expires - now.getTime() > MAX_LIFETIME_DAYS * 86400_000) return { ok: false, code: "too_long", reason: `the timestamp is valid until ${t.signed.expires}, more than ${MAX_LIFETIME_DAYS} days away: refused` };
  if (sums !== null) {
    if (sums.length !== t.signed.meta.SHA256SUMS.length || sha256(sums) !== t.signed.meta.SHA256SUMS.sha256) return { ok: false, code: "mismatch", reason: "SHA256SUMS is not the one the timestamp names" };
    const text = Buffer.from(sums).toString("utf8");
    const named = /^[0-9a-f]{64} {2}purser-appliance_([0-9.]+)\.image\.json$/m.exec(text)?.[1];
    if (named !== t.signed.release.version) return { ok: false, code: "mismatch", reason: `the timestamp is for ${t.signed.release.version}, SHA256SUMS for ${named ?? "nothing"}` };
    const mixed = snapshotRefusal(text, t.signed.release.version);
    if (mixed) return { ok: false, code: "mix_and_match", reason: mixed };
  }
  return { ok: true, version: t.signed.version, expires: t.signed.expires, release: t.signed.release.version, days_left: Math.floor((expires - now.getTime()) / 86400_000), trusted: { version: t.signed.version, signed_sha256: signedSha, expires: t.signed.expires } };
}

export interface RepositoryFiles { timestamp: string | null; snapshot: string | null; targets: string | null }
/** `lengths`: the sizes of the files that are here (all of them at install; only the small ones in an update check). */
export interface Device { trusted: Trusted | null; now: Date; securityVersion: number; lengths?: Readonly<Record<string, number>>; allFiles?: boolean }

/**
 * The device's whole check, in TUF's order: the timestamp (checkFreshness, with SHA256SUMS), the snapshot it names, the
 * targets that names, and SHA256SUMS and the files against the targets. A role that fails stops the walk: nothing it
 * names is read as true. On success the new trusted record holds all three versions.
 */
export function checkRepository(files: RepositoryFiles, sums: Uint8Array | null, keys: Keys, d: Device): Freshness {
  const no = (code: Code, reason: string): Freshness => ({ ok: false, code, reason });
  const f = checkFreshness(files.timestamp, sums, keys, d.trusted, d.now);
  if (!f.ok) return f;
  const named = Timestamp.parse(JSON.parse(files.timestamp!)).signed.meta["snapshot.json"];
  if (!named) return no("missing", "the timestamp names no snapshot.json: refused (parts of two releases could not be told apart)");

  /** A role's file is the one the role above it names, byte for byte. */
  const isNamed = (what: string, text: string | null, p: Pointer): Freshness | null => {
    if (text === null) return no("missing", `the release has no ${what}: refused`);
    if (Buffer.byteLength(text) !== p.length || sha256(text) !== p.sha256) return no("mix_and_match", `${what} is not the one this release names: files of two releases are never installed together`);
    return null;
  };
  /** Its own version and date: named version, never lower than before, never the same with other content, not expired. */
  const isCurrent = (what: string, s: { version: number; expires: string }, bytes: Uint8Array, p: Pointer, before: { version: number; signed_sha256: string } | undefined, days: number): Freshness | null => {
    if (s.version !== p.version) return no("mix_and_match", `${what} is version ${s.version}; version ${p.version} is named: refused`);
    if (before && (s.version < before.version || (s.version === before.version && sha256(bytes) !== before.signed_sha256))) return no("rollback", `${what} version ${s.version} is older than, or differs from, version ${before.version}, which this machine already trusted (rollback refused)`);
    const left = Date.parse(s.expires) - d.now.getTime();
    if (!(left > 0)) return no("expired", `${what} expired at ${s.expires}: refused`);
    if (left > days * 86400_000) return no("too_long", `${what} is valid until ${s.expires}, more than ${days} days away: refused`);
    return null;
  };

  let bad = isNamed(SNAPSHOT_FILE, files.snapshot, named);
  if (bad) return bad;
  let snap: z.infer<typeof Snapshot>;
  try { snap = Snapshot.parse(JSON.parse(files.snapshot!)); } catch { return no("malformed", `${SNAPSHOT_FILE} is not a Purser snapshot`); }
  const snapBytes = bytesOf(snap.signed);
  const hv = hybridVerify(snapBytes, snap.signatures.hybrid, keys.timestampKeys);
  if (!hv.ok) return no(hv.reason.includes("key") ? "wrong_key" : "bad_signature", `${SNAPSHOT_FILE}, the hybrid signature: ${hv.reason}`);
  bad = isCurrent(SNAPSHOT_FILE, snap.signed, snapBytes, named, d.trusted?.snapshot, MAX_LIFETIME_DAYS);
  if (bad) return bad;

  const tp = snap.signed.meta["targets.json"];
  bad = isNamed(TARGETS_FILE, files.targets, tp);
  if (bad) return bad;
  let t: z.infer<typeof Targets>;
  try { t = Targets.parse(JSON.parse(files.targets!)); } catch { return no("malformed", `${TARGETS_FILE} is not a Purser targets file`); }
  const tBytes = bytesOf(t.signed);
  if (t.signatures.slh_dsa.key_sha256 !== sha256(keys.slhPublicKey)) return no("wrong_key", `${TARGETS_FILE} is signed by another key than this image's release key`);
  let slhOk: boolean;
  try { slhOk = slh.verify(Buffer.from(t.signatures.slh_dsa.sig, "base64"), tBytes, keys.slhPublicKey, { context: new TextEncoder().encode(TARGETS_CONTEXT) }); } catch { slhOk = false; }
  if (!slhOk) return no("bad_signature", `the SLH-DSA signature over ${TARGETS_FILE} does not verify`);
  bad = isCurrent(TARGETS_FILE, t.signed, tBytes, tp, d.trusted?.targets, MAX_TARGETS_DAYS);
  if (bad) return bad;
  const tsRelease = Timestamp.parse(JSON.parse(files.timestamp!)).signed.release;
  if (t.signed.release.version !== tsRelease.version || t.signed.release.channel !== tsRelease.channel) return no("mix_and_match", `${TARGETS_FILE} is for ${t.signed.release.version} (${t.signed.release.channel}), the timestamp for ${tsRelease.version} (${tsRelease.channel}): refused`);

  // The files: exactly SHA256SUMS's, with the same hashes; and each one here has the length the release key signed.
  if (sums !== null) {
    const listed = parseSums(Buffer.from(sums).toString("utf8"));
    const names = Object.keys(t.signed.targets);
    const other = !listed || listed.size !== names.length ? "" : names.find((n) => listed.get(n) !== t.signed.targets[n]!.sha256);
    if (other !== undefined) return no("mix_and_match", `SHA256SUMS and ${TARGETS_FILE} do not name the same files${other ? ` (${other})` : ""}: refused`);
  }
  for (const [name, want] of Object.entries(t.signed.targets)) {
    const have = d.lengths?.[name];
    if (have === undefined) { if (d.allFiles) return no("missing", `${name} is not here: refused`); continue; }
    if (have !== want.length) return no("mismatch", `${name} is ${have} bytes, the release says ${want.length}: refused`);
  }
  if (t.signed.security_version < d.securityVersion) return no("security_version", `the release's security version ${t.signed.security_version} is below ${d.securityVersion}, which this machine runs: refused (an older release with known holes)`);
  return { ...f, trusted: { ...f.trusted, snapshot: { version: snap.signed.version, signed_sha256: sha256(snapBytes) }, targets: { version: t.signed.version, signed_sha256: sha256(tBytes) } } };
}
