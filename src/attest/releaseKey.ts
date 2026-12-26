// The release key's own signature over a boot's PCR 11 (P05-033; docs/security/purser-os-hardening.md, 7): how a pinned
// policy follows the owner's releases without being pinned again. systemd-measure signs, for every release, the
// TPM2_PolicyPCR digest of its PCR 11 with the release's PCR key (the .pcrsig section of the UKI; the running system
// has it in /run/systemd/tpm2-pcr-signature.json, the key in tpm2-pcr-public-key.pem). The disk is sealed under the same
// signature. A policy that pins that key (pcr11_key, SHA-256 of its DER) takes a PCR 11 whose signature the laptop sends
// along; the verifier works the digest out from the quoted PCR 11 itself, so the laptop can only send a signature the
// release key really made over what it really booted. An older release the key once signed is a signed release too: an
// owner takes one out by withdrawing it (src/notary/deviceFeed.ts withdrawMeasurement).
import { createHash, createPublicKey, verify, type KeyObject } from "node:crypto";
import { z } from "zod";
import { policyPcrDigest } from "./tpm2.js";

const b64 = z.string().regex(/^[A-Za-z0-9+/]+={0,2}$/).max(2048);
/** The release key (DER SubjectPublicKeyInfo) and its signature over the PCR 11 policy digest, base64. */
export const ReleaseProof = z.strictObject({ key: b64, sig: b64 });
export type ReleaseProof = z.infer<typeof ReleaseProof>;

/** The PCR 11 policy digest (hex): what the release key signs, for the PCR 11 value given. */
export const releaseDigest = (pcr11: Buffer): string => policyPcrDigest([11], new Map([[11, pcr11]])).toString("hex");

/** Whether the pinned release key signed this PCR 11 policy digest. */
export function releaseSigned(digest: string, proof: ReleaseProof, pinnedKeySha256: string): boolean {
  const der = Buffer.from(proof.key, "base64");
  if (createHash("sha256").update(der).digest("hex") !== pinnedKeySha256) return false;
  let key: KeyObject;
  try { key = createPublicKey({ key: der, format: "der", type: "spki" }); } catch { return false; }
  if (key.asymmetricKeyType !== "rsa" || (key.asymmetricKeyDetails?.modulusLength ?? 0) < 2048) return false;
  // The key itself: PKCS #1 is the default, and Cloudflare's runtime takes no key object beside an option.
  return verify("sha256", Buffer.from(digest, "hex"), key, Buffer.from(proof.sig, "base64"));
}

const Signatures = z.object({ sha256: z.array(z.object({ pcrs: z.array(z.number().int()), pol: z.string(), sig: z.string() })).max(256) });
/** The laptop's side: the signature for this boot's PCR 11 out of systemd's own files, or null (the quote goes without). */
export function releaseProof(pcr11: Buffer, signatureJson: string | null, publicKeyPem: string | null): ReleaseProof | null {
  if (!signatureJson || !publicKeyPem) return null;
  try {
    const want = releaseDigest(pcr11);
    const s = Signatures.parse(JSON.parse(signatureJson)).sha256.find((x) => x.pcrs.length === 1 && x.pcrs[0] === 11 && x.pol === want);
    return s ? ReleaseProof.parse({ key: createPublicKey(publicKeyPem).export({ type: "spki", format: "der" }).toString("base64"), sig: s.sig }) : null;
  } catch { return null; }
}
