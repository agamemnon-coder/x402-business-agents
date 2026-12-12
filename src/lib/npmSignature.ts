// The npm registry's signature on a package version (X-591-016): ECDSA P-256 with SHA-256 over
// `${name}@${version}:${integrity}`, by one of the registry's keys (https://registry.npmjs.org/-/npm/v1/keys), as
// `npm audit signatures` checks it. Pure and offline: the keys and the signatures come in as data, so a recorded
// verification (docs/security/ai-bom-signatures.json) is checked again by test/ai-bom-signatures.test.ts without the network.
import { createPublicKey, verify } from "node:crypto";
import { z } from "zod";

export const RegistryKey = z.object({
  keyid: z.string().regex(/^SHA256:[A-Za-z0-9+/=]{20,64}$/),
  keytype: z.literal("ecdsa-sha2-nistp256"),
  scheme: z.literal("ecdsa-sha2-nistp256"),
  key: z.string().regex(/^[A-Za-z0-9+/]+={0,2}$/).max(400),
  expires: z.string().datetime().nullable(),
});
export type RegistryKey = z.infer<typeof RegistryKey>;
export const RegistrySignature = z.object({ keyid: z.string().max(80), sig: z.string().regex(/^[A-Za-z0-9+/]+={0,2}$/).max(200) });
export type RegistrySignature = z.infer<typeof RegistrySignature>;

/** Why a package version's registry signatures do not hold, or null when one valid signature by a current key does. */
export function npmSignatureRefusal(p: { name: string; version: string; integrity: string; signatures: readonly RegistrySignature[]; publishedAt?: string | null }, keys: readonly RegistryKey[]): string | null {
  if (!/^sha512-[A-Za-z0-9+/]+={0,2}$/.test(p.integrity)) return `${p.name}@${p.version}: no sha512 integrity to check`;
  if (!p.signatures.length) return `${p.name}@${p.version}: the registry gave no signature`;
  const message = Buffer.from(`${p.name}@${p.version}:${p.integrity}`);
  const reasons: string[] = [];
  for (const s of p.signatures) {
    const k = keys.find((x) => x.keyid === s.keyid);
    if (!k) { reasons.push(`no registry key ${s.keyid}`); continue; }
    // A key that has expired still verifies what was published before it expired, never after.
    if (k.expires && (!p.publishedAt || Date.parse(p.publishedAt) >= Date.parse(k.expires))) { reasons.push(`key ${s.keyid} expired ${k.expires}`); continue; }
    let ok: boolean;
    try { ok = verify("sha256", message, createPublicKey({ key: Buffer.from(k.key, "base64"), format: "der", type: "spki" }), Buffer.from(s.sig, "base64")); } catch { ok = false; }
    if (ok) return null;
    reasons.push(`the signature by ${s.keyid} does not verify`);
  }
  return `${p.name}@${p.version}: ${[...new Set(reasons)].join("; ")}`;
}
