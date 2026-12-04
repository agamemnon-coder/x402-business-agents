// The files of a FROST ceremony (npm run frost, src/cli/frost.ts; docs/security/key-custody.md): what each holds,
// encoded as JSON with lowercase hex, and parsed strictly with zod before use (a file comes from another person, a
// USB stick or a safe: data from outside). Secret files: a key share and a participant's nonces. Public files: the
// group, a commitment, the signing package, a signature share and the signature.

import { z } from "zod";
import { FrostError, fromHex, SigningNonces, SUITE, toHex, type Commitment, type GroupInfo, type KeyShare, type SignatureShare, type SigningPackage } from "./frost.js";

export const FORMATS = {
  group: "purser.frost-group/v1",
  keyShare: "purser.frost-key-share/v1",
  nonces: "purser.frost-nonces/v1",
  commitment: "purser.frost-commitment/v1",
  package: "purser.frost-signing-package/v1",
  signatureShare: "purser.frost-signature-share/v1",
  signature: "purser.frost-signature/v1",
} as const;

const hex32 = z.string().regex(/^[0-9a-f]{64}$/);
const hex64 = z.string().regex(/^[0-9a-f]{128}$/);
const id = z.number().int().min(1).max(255);
const label = z.string().min(1).max(64).regex(/^[\p{L}\p{N} ._-]+$/u);

const GroupJson = z.strictObject({
  format: z.literal(FORMATS.group),
  suite: z.literal(SUITE),
  min_participants: z.number().int().min(2).max(255),
  max_participants: z.number().int().min(2).max(255),
  group_public_key: hex32,
  participants: z.array(z.strictObject({ id, label, public_key: hex32 })).min(2).max(255),
  vss_commitment: z.array(hex32).min(2).max(255).optional(),
});
type GroupJson = z.infer<typeof GroupJson>;

const KeyShareJson = z.strictObject({ format: z.literal(FORMATS.keyShare), id, label, secret: hex32, group: GroupJson });
const NoncesJson = z.strictObject({
  format: z.literal(FORMATS.nonces), id, group_public_key: hex32, message_h4: hex64, hiding_nonce: hex32, binding_nonce: hex32,
  hiding_commitment: hex32, binding_commitment: hex32,
});
const CommitmentJson = z.strictObject({ format: z.literal(FORMATS.commitment), id, label, group_public_key: hex32, message_h4: hex64, hiding: hex32, binding: hex32 });
const PackageJson = z.strictObject({
  format: z.literal(FORMATS.package), group_public_key: hex32, message_hex: z.string().regex(/^(?:[0-9a-f]{2})*$/).max(2 * 1024 * 1024),
  digest: hex32, commitments: z.array(z.strictObject({ id, hiding: hex32, binding: hex32 })).min(1).max(255),
});
const SignatureShareJson = z.strictObject({ format: z.literal(FORMATS.signatureShare), id, share: hex32, package_digest: hex32 });

function parse<T>(schema: z.ZodType<T>, text: string, what: string): T {
  let raw: unknown;
  try { raw = JSON.parse(text); } catch { throw new FrostError("bad_parameters", `${what} is not JSON`); }
  const r = schema.safeParse(raw);
  if (!r.success) throw new FrostError("bad_parameters", `${what} is not a ${what.split(" ")[0]} file: ${r.error.issues.slice(0, 2).map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ")}`);
  return r.data;
}

const groupToJson = (g: GroupInfo): GroupJson => ({
  format: FORMATS.group, suite: SUITE, min_participants: g.minParticipants, max_participants: g.maxParticipants, group_public_key: toHex(g.groupPublicKey),
  participants: g.participants.map((p) => ({ id: p.id, label: p.label, public_key: toHex(p.publicKey) })),
  ...(g.vssCommitment ? { vss_commitment: g.vssCommitment.map(toHex) } : {}),
});

function groupFromJson(j: GroupJson): GroupInfo {
  if (j.participants.length !== j.max_participants || j.participants.some((p, i) => p.id !== i + 1) || j.min_participants > j.max_participants) {
    throw new FrostError("bad_parameters", "the group file's participants must be 1..n, in order");
  }
  if (j.vss_commitment && j.vss_commitment.length !== j.min_participants) throw new FrostError("bad_parameters", "the group file's VSS commitment has the wrong length");
  return {
    suite: SUITE, minParticipants: j.min_participants, maxParticipants: j.max_participants, groupPublicKey: fromHex(j.group_public_key, 32),
    participants: j.participants.map((p) => ({ id: p.id, label: p.label, publicKey: fromHex(p.public_key, 32) })),
    ...(j.vss_commitment ? { vssCommitment: j.vss_commitment.map((v) => fromHex(v, 32)) } : {}),
  };
}

const text = (o: unknown) => `${JSON.stringify(o, null, 2)}\n`;

export const encodeGroup = (g: GroupInfo) => text(groupToJson(g));
export const parseGroup = (t: string, what = "group file"): GroupInfo => groupFromJson(parse(GroupJson, t, what));

/** A key share file: SECRET. */
export const encodeKeyShare = (s: KeyShare) => text({ format: FORMATS.keyShare, id: s.id, label: s.label, secret: toHex(s.secret), group: groupToJson(s.group) });
export function parseKeyShare(t: string, what = "key-share file"): KeyShare {
  const j = parse(KeyShareJson, t, what);
  return { id: j.id, label: j.label, secret: fromHex(j.secret, 32), group: groupFromJson(j.group) };
}

/** A nonce file: SECRET, one use. */
export function encodeNonces(n: SigningNonces, groupPublicKey: Uint8Array): string {
  const s = n.exportSecret();
  try {
    return text({
      format: FORMATS.nonces, id: n.commitment.id, group_public_key: toHex(groupPublicKey), message_h4: toHex(n.messageHash), hiding_nonce: toHex(s.hiding), binding_nonce: toHex(s.binding),
      hiding_commitment: toHex(n.commitment.hiding), binding_commitment: toHex(n.commitment.binding),
    });
  } finally { s.hiding.fill(0); s.binding.fill(0); }
}
export function parseNonces(t: string, what = "nonce file"): { nonces: SigningNonces; groupPublicKey: Uint8Array } {
  const j = parse(NoncesJson, t, what);
  const h = fromHex(j.hiding_nonce, 32), b = fromHex(j.binding_nonce, 32);
  try {
    const nonces = new SigningNonces(j.id, h, b, fromHex(j.message_h4, 64));
    if (toHex(nonces.commitment.hiding) !== j.hiding_commitment || toHex(nonces.commitment.binding) !== j.binding_commitment) throw new FrostError("bad_parameters", `${what}: its nonces do not match its commitment`);
    return { nonces, groupPublicKey: fromHex(j.group_public_key, 32) };
  } finally { h.fill(0); b.fill(0); }
}

export const encodeCommitment = (c: Commitment, labelText: string, groupPublicKey: Uint8Array, messageH4: Uint8Array) =>
  text({ format: FORMATS.commitment, id: c.id, label: labelText, group_public_key: toHex(groupPublicKey), message_h4: toHex(messageH4), hiding: toHex(c.hiding), binding: toHex(c.binding) });
export function parseCommitment(t: string, what = "commitment file"): { commitment: Commitment; groupPublicKey: Uint8Array; messageH4: Uint8Array } {
  const j = parse(CommitmentJson, t, what);
  return { commitment: { id: j.id, hiding: fromHex(j.hiding, 32), binding: fromHex(j.binding, 32) }, groupPublicKey: fromHex(j.group_public_key, 32), messageH4: fromHex(j.message_h4, 64) };
}

export const encodePackage = (p: SigningPackage, digest: string) => text({
  format: FORMATS.package, group_public_key: toHex(p.groupPublicKey), message_hex: toHex(p.message), digest,
  commitments: p.commitments.map((c) => ({ id: c.id, hiding: toHex(c.hiding), binding: toHex(c.binding) })),
});
export function parsePackage(t: string, what = "package file"): { pkg: SigningPackage; digest: string } {
  const j = parse(PackageJson, t, what);
  return { pkg: { groupPublicKey: fromHex(j.group_public_key, 32), message: fromHex(j.message_hex), commitments: j.commitments.map((c) => ({ id: c.id, hiding: fromHex(c.hiding, 32), binding: fromHex(c.binding, 32) })) }, digest: j.digest };
}

export const encodeSignatureShare = (s: SignatureShare) => text({ format: FORMATS.signatureShare, id: s.id, share: toHex(s.share), package_digest: s.packageDigest });
export function parseSignatureShare(t: string, what = "signature-share file"): SignatureShare {
  const j = parse(SignatureShareJson, t, what);
  return { id: j.id, share: fromHex(j.share, 32), packageDigest: j.package_digest };
}

const SignatureJson = z.strictObject({
  format: z.literal(FORMATS.signature), suite: z.literal(SUITE), algorithm: z.literal("Ed25519"), group_public_key: hex32, message_sha256: hex32,
  signature: hex64, signers: z.array(z.strictObject({ id, label })).min(2), verified_by: z.array(z.string()),
});
export type SignatureFile = z.infer<typeof SignatureJson>;
export const encodeSignature = (s: Omit<SignatureFile, "format" | "suite" | "algorithm">) => text({ format: FORMATS.signature, suite: SUITE, algorithm: "Ed25519", ...s });
export const parseSignature = (t: string, what = "signature file"): SignatureFile => parse(SignatureJson, t, what);
