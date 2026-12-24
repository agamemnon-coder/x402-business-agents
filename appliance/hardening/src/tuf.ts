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
import { createHash } from "node:crypto";
import { slh_dsa_sha2_192s as slh } from "@noble/post-quantum/slh-dsa.js";
import { z } from "zod";
import { hybridSign, hybridVerify, HybridSignature, type HybridKeys, type PublicHybrid } from "../../shell/src/admin.js";
import { keyPath } from "../../shell/src/releaseFiles.js";
import { canonical } from "../../shell/src/settings.js";

export const SPEC = "purser.tuf-timestamp/v1";
export const CONTEXT = "purser.appliance-timestamp/v1";
export const MAX_LIFETIME_DAYS = 31;
export const FILE = "timestamp.json";
export const TPATHS = {
  releaseKey: keyPath("slh-dsa"),
  timestampKeys: keyPath("timestamp"),
  trusted: "/var/lib/purser/update/timestamp.trusted.json",
  freshness: "/var/lib/purser/update-check/freshness.json",
} as const;

const hex64 = z.string().regex(/^[0-9a-f]{64}$/);
export const Signed = z.object({
  _type: z.literal("timestamp"),
  spec: z.literal(SPEC),
  version: z.number().int().min(1).max(2 ** 31),
  expires: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/),
  release: z.object({ version: z.string().regex(/^[0-9]+(\.[0-9]+){1,5}$/), channel: z.enum(["stable", "candidate"]) }).strict(),
  meta: z.object({ SHA256SUMS: z.object({ sha256: hex64, length: z.number().int().min(1).max(1 << 20) }).strict() }).strict(),
}).strict();
export type Signed = z.infer<typeof Signed>;
export const Timestamp = z.object({
  signed: Signed,
  signatures: z.object({ slh_dsa: z.object({ key_sha256: hex64, sig: z.string().max(30000) }).strict(), hybrid: HybridSignature }).strict(),
}).strict();
export type Timestamp = z.infer<typeof Timestamp>;
export const Trusted = z.object({ version: z.number().int().min(1), signed_sha256: hex64, expires: z.string() }).strict();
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

export type Code = "missing" | "malformed" | "wrong_key" | "bad_signature" | "expired" | "too_long" | "rollback" | "mismatch" | "mix_and_match";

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
