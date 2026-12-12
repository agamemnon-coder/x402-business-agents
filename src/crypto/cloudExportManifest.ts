// The signed manifest of a Purser Cloud staged export, the company's archive (12 Dec 2026; cloud/src/exports.ts,
// docs/security/post-quantum.md): the manifest names its signer's composite key (Ed25519 + ML-DSA-65, its scheme inside
// what both keys sign) and carries both signatures beside it, over the manifest's canonical JSON (RFC 8785) without
// them. Each part is listed with its SHA-256, so the signature vouches for every part too.
//
// What the download adds and the signature does not cover: each part's url and link (fresh 15-minute links, made at each
// download). The verifier takes them out before it checks; a part's bytes are checked by their SHA-256 anyway.
//
// Refused: a manifest with either signature stripped (missing_ed25519, missing_ml_dsa_65), with its signer stripped or
// changed to another scheme (no downgrade), with a signature that does not verify, signed by a key other than the one
// pinned, and (with the parts at hand) a part missing or whose bytes do not hash to the manifest's SHA-256. A manifest made before
// 12 Dec 2026, or by a cloud without its signing secret, has no signer: it is reported unsigned, never valid.
import { createHash } from "node:crypto";
import { jcs, type Json } from "@metalntwx/metal-pay/mandates";
import { COMPOSITE_SCHEME, verifyComposite, type CompositeKey, type CompositeRefusal, type CompositeSignature, type CompositeSigner } from "./compositeSig.js";

const enc = new TextEncoder();

/** The bytes a manifest's two signatures are over: its canonical JSON without them, and without the download's links. */
export function manifestSigningBytes(manifest: Record<string, unknown>): Uint8Array {
  const { signatures: _drop, ...rest } = manifest;
  const parts = Array.isArray(rest.parts) ? (rest.parts as unknown[]).map((p) => {
    if (!p || typeof p !== "object") return p;
    const { url: _u, link: _l, ...keep } = p as Record<string, unknown>;
    return keep;
  }) : rest.parts;
  return enc.encode(jcs({ ...rest, ...(parts !== undefined ? { parts } : {}) } as unknown as Json));
}

/** Signs a manifest: names the signer inside it (sig_scheme, signer), then both signatures beside it. */
export function signManifest<T extends Record<string, unknown>>(manifest: T, signer: CompositeSigner): T & { sig_scheme: typeof COMPOSITE_SCHEME; signer: CompositeKey; signatures: CompositeSignature } {
  const named = { ...manifest, sig_scheme: COMPOSITE_SCHEME, signer: { scheme: signer.scheme, key_id: signer.key_id, ed25519: signer.ed25519, ml_dsa_65: signer.ml_dsa_65 } };
  return { ...named, signatures: signer.sign("exportManifest", manifestSigningBytes(named)) };
}

export interface ManifestPart { table: string; n: number; rows: number; bytes: number; sha256: string }
export type ManifestVerdict =
  | { ok: true; key_id: string; parts: number; parts_checked: number; pinned: boolean }
  | { ok: false; code: "unsigned" | "not_a_manifest" | "part_changed" | "part_missing" | CompositeRefusal; why: string };

/**
 * Checks a manifest (as downloaded, or as stored): both signatures with the key it names, that key the pinned one when
 * one is given, and, when `partBytes` is given ("<table>-<n>" to its bytes, or null), every part the manifest lists:
 * one it does not give is refused (part_missing), never passed over. Never throws.
 */
export function verifyManifest(manifest: unknown, o: { pinned?: { ed25519: string; ml_dsa_65: string } | null; partBytes?: (name: string) => Uint8Array | null } = {}): ManifestVerdict {
  if (!manifest || typeof manifest !== "object" || Array.isArray(manifest)) return { ok: false, code: "not_a_manifest", why: "not a JSON object" };
  const m = manifest as Record<string, unknown>;
  if (typeof m.format !== "string" || !Array.isArray(m.parts)) return { ok: false, code: "not_a_manifest", why: "no format or parts: not an export manifest" };
  if (m.signer === undefined && m.signatures === undefined && m.sig_scheme === undefined) return { ok: false, code: "unsigned", why: "the manifest carries no signature (made before 12 Dec 2026, or by a cloud without its signing secret): nothing vouches for it" };
  if (m.sig_scheme !== COMPOSITE_SCHEME) return { ok: false, code: "scheme", why: `the manifest says sig_scheme ${JSON.stringify(m.sig_scheme ?? null).slice(0, 60)}, not ${COMPOSITE_SCHEME}: refused (no downgrade)` };
  const c = verifyComposite("exportManifest", manifestSigningBytes(m), m.signer, m.signatures, o.pinned ?? null);
  if (!c.ok) return c;
  let checked = 0;
  for (const raw of m.parts as unknown[]) {
    const p = raw as Partial<ManifestPart>;
    if (!o.partBytes) break;
    const name = `${String(p.table)}-${String(p.n)}`;
    const bytes = o.partBytes(name);
    if (!bytes) return { ok: false, code: "part_missing", why: `part ${name}, which the signed manifest lists, is not there: an export with a part left out is not the export that was signed` };
    if (createHash("sha256").update(bytes).digest("hex") !== p.sha256) return { ok: false, code: "part_changed", why: `part ${name} does not hash to the SHA-256 the signed manifest lists: it was changed` };
    checked++;
  }
  return { ok: true, key_id: c.key_id, parts: (m.parts as unknown[]).length, parts_checked: checked, pinned: !!o.pinned };
}
