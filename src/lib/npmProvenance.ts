// Where an npm package version was built (P17-003): the provenance its publisher's CI signed with Sigstore, as npm hands
// it out (/-/npm/v1/attestations/<name>@<version>). Checked here: the certificate chains to Sigstore's own authority
// (pinned below), its key made the signature, and the statement is about exactly this package and this sha512. The
// certificate then says which workflow of which repository ran.
// Not checked: Sigstore's transparency log, which shows the signature was made in the ten minutes the certificate
// lived. `npm audit signatures` checks that too.
import { createHash, verify, X509Certificate } from "node:crypto";
import { z } from "zod";

/**
 * Sigstore's certificate authority, the issuer first and the root last, by SHA-256. The certificates themselves are in
 * docs/security/sigstore-fulcio.pem (from sigstore/root-signing, targets/trusted_root.json).
 */
const FULCIO_PINS: readonly string[] = [
  "15d795348226b4649f750f5802592c393bee7cc53c3b86982175b7ad087efe47",
  "3ba7b6cc4e95469d4d334b49cb257ad8537076fa84b0ca87ff4ecfe6a54680c1",
];
const SLSA = /^https:\/\/slsa\.dev\/provenance\/v(?:0\.2|1)$/;

const Certificate = z.object({ rawBytes: z.string() }).passthrough();
const Bundle = z.object({
  verificationMaterial: z.object({ certificate: Certificate.optional(), x509CertificateChain: z.object({ certificates: z.array(Certificate).min(1) }).passthrough().optional() }).passthrough(),
  dsseEnvelope: z.object({ payload: z.string(), payloadType: z.string().max(100), signatures: z.array(z.object({ sig: z.string() }).passthrough()).min(1) }).passthrough(),
}).passthrough();
export const Attestations = z.object({ attestations: z.array(z.object({ predicateType: z.string().max(200), bundle: z.unknown() }).passthrough()).max(16) }).passthrough();
const Statement = z.object({ predicateType: z.string(), subject: z.array(z.object({ name: z.string(), digest: z.record(z.string(), z.string()) }).passthrough()).min(1) }).passthrough();

export interface Provenance { repository: string; workflow: string }

/** What DSSE signs: the type and the payload, each with its length. */
export const pae = (type: string, payload: Buffer): Buffer => Buffer.concat([Buffer.from(`DSSEv1 ${Buffer.byteLength(type)} ${type} ${payload.length} `), payload]);

const cert = (b64: string) => new X509Certificate(Buffer.from(b64, "base64"));

/** The pinned authority out of the PEM file; a file that holds anything else is refused. */
export function fulcioAuthority(pem: string): X509Certificate[] {
  const all = [...pem.matchAll(/-----BEGIN CERTIFICATE-----[^-]+-----END CERTIFICATE-----/g)].map((m) => new X509Certificate(m[0]));
  if (all.map((c) => createHash("sha256").update(c.raw).digest("hex")).join() !== FULCIO_PINS.join()) throw new Error("not Sigstore's pinned certificates");
  return all;
}

/** A text Fulcio put in the certificate under 1.3.6.1.4.1.57264.1.<n>: a DER UTF8String for 8 and up, bare before. */
function fulcioText(der: Buffer, n: number): string | null {
  const oid = Buffer.from([0x06, 0x0a, 0x2b, 0x06, 0x01, 0x04, 0x01, 0x83, 0xbf, 0x30, 0x01, n]), at = der.indexOf(oid);
  if (at < 0) return null;
  const take = (i: number, tag: number): Buffer | null => (der[i] === tag && der[i + 1]! < 0x80 ? der.subarray(i + 2, i + 2 + der[i + 1]!) : null);
  const octets = take(at + oid.length, 0x04);
  if (!octets) return null;
  return (n >= 8 ? (octets[0] === 0x0c ? octets.subarray(2) : Buffer.alloc(0)) : octets).toString("utf8") || null;
}

/** The build a version's attestations prove, or why they prove none. `authority`: issuer first, root last. */
export function readProvenance(p: { name: string; version: string; integrity: string }, answer: unknown, authority: readonly X509Certificate[]): Provenance | { refused: string } {
  const label = `${p.name}@${p.version}`;
  const list = Attestations.safeParse(answer);
  const slsa = list.success ? list.data.attestations.find((a) => SLSA.test(a.predicateType)) : undefined;
  if (!slsa) return { refused: `${label}: no build provenance among its attestations` };
  const bundle = Bundle.safeParse(slsa.bundle);
  if (!bundle.success) return { refused: `${label}: its provenance is not a Sigstore bundle` };
  const { verificationMaterial: m, dsseEnvelope: e } = bundle.data;
  const raw = m.certificate?.rawBytes ?? m.x509CertificateChain?.certificates[0]?.rawBytes;
  if (!raw) return { refused: `${label}: its provenance has no certificate` };
  try {
    const leaf = cert(raw);
    const signed = [leaf, ...authority].every((c, i, all) => { const by = all[i + 1] ?? c; return c.checkIssued(by) && c.verify(by.publicKey); });
    if (!signed) return { refused: `${label}: its certificate is not one Sigstore issued` };
    const payload = Buffer.from(e.payload, "base64");
    if (!e.signatures.some((s) => verify("sha256", pae(e.payloadType, payload), leaf.publicKey, Buffer.from(s.sig, "base64")))) return { refused: `${label}: its provenance is not signed by its certificate's key` };
    const st = Statement.parse(JSON.parse(payload.toString("utf8")));
    const purl = `pkg:npm/${p.name.replace(/^@/, "%40")}@${p.version}`, sha512 = Buffer.from(p.integrity.replace(/^sha512-/, ""), "base64").toString("hex");
    if (!SLSA.test(st.predicateType) || !st.subject.some((s) => s.name === purl && s.digest.sha512 === sha512)) return { refused: `${label}: its provenance is about another package or another file` };
    const by = /URI:https:\/\/((?:github|gitlab)\.com)\/([^@\s,]+)@/.exec(leaf.subjectAltName ?? "");
    const at = by ? (by[1] === "github.com" ? /^([\w.-]+\/[\w.-]+)\/(\.github\/workflows\/[^@]+)$/ : /^(.+?)\/\/(.+)$/).exec(by[2]!) : null;
    // The repository that was built: a shared workflow (the name in `by`) can live in another one.
    const built = fulcioText(leaf.raw, 12)?.replace(/^https:\/\//, "") ?? (fulcioText(leaf.raw, 5) ? `github.com/${fulcioText(leaf.raw, 5)}` : null);
    if (!by || !at || !built || !/^(?:github|gitlab)\.com\/[\w./-]+$/.test(built)) return { refused: `${label}: its certificate names no repository this knows how to read` };
    return { repository: built.toLowerCase(), workflow: `${built.toLowerCase() === `${by[1]}/${at[1]}`.toLowerCase() ? "" : `${at[1]}/`}${at[2]!}`.slice(0, 160) };
  } catch (err) {
    return { refused: `${label}: its provenance cannot be read (${err instanceof Error ? err.message.slice(0, 80) : "unknown"})` };
  }
}
