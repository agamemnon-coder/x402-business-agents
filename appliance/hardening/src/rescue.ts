// The signed rescue USB (docs/security/purser-os-hardening.md, 11): a small image that boots on the X1 Carbon under the
// owner's own Secure Boot keys (its UKI is signed with the same db key as a release, its /usr is verity-signed with the
// same verity key), and whose SHA256SUMS carries the release key's SLH-DSA-SHA2-192s signature under its OWN context,
// purser.appliance-rescue/v1: a rescue signature never verifies as a release (purser.appliance-image/v1) or a
// timestamp (purser.appliance-timestamp/v1), and the other way round. It can check the disk, roll the A/B slot back,
// export the logs and re-enrol the disk's TPM key slot after a hardware change. It never holds a key: the owner types
// the recovery key when a step needs it, and nothing it writes to the stick is secret.
import { createHash } from "node:crypto";
import { slh_dsa_sha2_192s as slh } from "@noble/post-quantum/slh-dsa.js";

export const RESCUE_CONTEXT = "purser.appliance-rescue/v1";
const ctx = new TextEncoder().encode(RESCUE_CONTEXT);
const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
export const RESCUE_TAG = "purser-rescue-signature-v1";

/** The rescue image's signature file over its SHA256SUMS (the owner's offline machine, like sign-release.sh). */
export function signRescue(sums: Uint8Array, secretKey: Uint8Array): string {
  const sig = slh.sign(sums, secretKey, { context: ctx });
  const pub = secretKey.slice(secretKey.length - 48);
  if (!slh.verify(sig, sums, pub, { context: ctx })) throw new Error("the rescue signature just made does not verify");
  return [RESCUE_TAG, `context: ${RESCUE_CONTEXT}`, `key-sha256: ${sha256(pub)}`, `signed-sha256: ${sha256(sums)}`, `signature: ${Buffer.from(sig).toString("base64")}`, ""].join("\n");
}

export type RescueVerdict = { ok: true; summary: string } | { ok: false; reason: string };
/** Check a rescue image's SHA256SUMS before writing it to a stick (`purser-hardening rescue-verify`, or by hand). */
export function verifyRescue(sums: Uint8Array, file: string, publicKey: Uint8Array): RescueVerdict {
  const f = new Map(file.split("\n").slice(1).map((l) => /^([a-z0-9-]+): (\S+)$/.exec(l)).filter((m): m is RegExpExecArray => !!m).map((m) => [m[1]!, m[2]!] as const));
  if (!file.startsWith(`${RESCUE_TAG}\n`)) return { ok: false, reason: "not a Purser rescue signature" };
  if (f.get("context") !== RESCUE_CONTEXT) return { ok: false, reason: `signed for ${f.get("context") ?? "nothing"}, not ${RESCUE_CONTEXT}` };
  if (f.get("key-sha256") !== sha256(publicKey)) return { ok: false, reason: "signed by another key than the release key" };
  if (f.get("signed-sha256") !== sha256(sums)) return { ok: false, reason: "SHA256SUMS is not the file that was signed" };
  let ok: boolean;
  try { ok = slh.verify(Buffer.from(f.get("signature") ?? "", "base64"), sums, publicKey, { context: ctx }); } catch { ok = false; }
  return ok ? { ok: true, summary: `rescue image SHA256SUMS ${sha256(sums).slice(0, 16)}… signed by the release key` } : { ok: false, reason: "the SLH-DSA signature does not verify" };
}

/** What the rescue image may contain: no private key, no credential, no secret of any kind (the test walks its tree). */
export const FORBIDDEN_IN_RESCUE = [/\.key$/, /\.secret/, /private/i, /credstore/, /\.pem$/, /_key$/] as const;
