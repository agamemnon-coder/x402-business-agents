// The bank-key ceremony (docs/security/bank-key-quorum.md), apart from ./vault.ts: it seals the shares to the notaries'
// X-Wing keys (./wire.ts), which the execution guard's side of the vault never needs to load.
import { BANK_KEY_FORMAT, kemKid, sealBound, splitCredential, storeBinding, wipe, type Sealed } from "./wire.js";
import { manifestSchema, manifestSha256, type BankKeyManifest } from "./vault.js";

/** A share as it leaves the ceremony for one notary's console: sealed to that notary's key, bound to the manifest. */
export interface SealedShareFile { format: typeof BANK_KEY_FORMAT; company: string; manifest_sha256: string; notary: string; key_id: string; kem_kid: string; sealed: Sealed }

export interface CeremonyNotary { name: string; key_id: string; kemPublic: Uint8Array }

/**
 * The ceremony. `credential` is wiped before this returns, whatever happens; so is every share. What comes out holds
 * nothing that opens without k notaries' own secret keys.
 */
export function sealBankKey(credential: Uint8Array, o: {
  company: string; currency: string; k: number; notaries: readonly CeremonyNotary[];
  executors: readonly { name: string; ed25519: string; ml_dsa_65: string }[]; windowSeconds?: "60" | "120" | "300"; aloneDayMax?: string; now?: Date;
}): { manifest: BankKeyManifest; manifest_sha256: string; shares: SealedShareFile[] } {
  let split: ReturnType<typeof splitCredential> | null = null;
  try {
    for (const e of o.executors) {
      if (Buffer.from(e.ed25519, "base64url").length !== 32 || Buffer.from(e.ml_dsa_65, "base64url").length !== 1952) throw new Error(`executor ${e.name} needs an Ed25519 and an ML-DSA-65 identity key (32 and 1952 bytes, base64url)`);
    }
    split = splitCredential(credential, o.k, o.notaries.length);
    const manifest = manifestSchema.parse({
      format: BANK_KEY_FORMAT, company: o.company, rail: "airwallex", credential: "airwallex-scoped-api-key", currency: o.currency,
      set_id: split.setId, commitment: split.commitment, k: String(o.k), n: String(o.notaries.length),
      notaries: o.notaries.map((n, i) => ({ name: n.name, key_id: n.key_id, kem_kid: kemKid(n.kemPublic), x: String(i + 1) })),
      executors: o.executors.map((e) => ({ name: e.name, ed25519: e.ed25519, ml_dsa_65: e.ml_dsa_65 })), window_seconds: o.windowSeconds ?? "120",
      alone_day_max: o.aloneDayMax ?? "0.00", created_at: (o.now ?? new Date()).toISOString(),
    });
    const sha = manifestSha256(manifest);
    const shares = o.notaries.map((n, i): SealedShareFile => {
      const kid = kemKid(n.kemPublic);
      return { format: BANK_KEY_FORMAT, company: o.company, manifest_sha256: sha, notary: n.name, key_id: n.key_id, kem_kid: kid, sealed: sealBound(n.kemPublic, split!.shares[i]!, storeBinding({ company: o.company, manifest_sha256: sha, notary_key_id: n.key_id, kem_kid: kid })) };
    });
    return { manifest, manifest_sha256: sha, shares };
  } finally {
    wipe(credential, ...(split?.shares ?? []));
  }
}
