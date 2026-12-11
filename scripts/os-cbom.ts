// npm run os:cbom: the cryptography bill of materials of Purser OS (P06-044), written to docs/security/os-cbom.json.
// Each asset names its algorithm, what it protects, whether it stands against a quantum attacker (pq: post-quantum;
// hybrid: classical and post-quantum together; symmetric: a hash or cipher at 256 bits, which Grover only halves;
// classical: breakable by a large quantum computer) and the line in the image's own configuration that shows it is
// there: the generator reads each file and refuses to write a record whose evidence is gone, so the record follows the
// image, never a description of it. A classical asset names why it is still classical and what covers it.
// test/os-cbom.test.ts holds the committed record to this.
import { readFileSync, writeFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

type Quantum = "pq" | "hybrid" | "symmetric" | "classical";
interface Asset { id: string; algorithm: string; protects: string; quantum: Quantum; evidence: { file: string; line: RegExp }; why_classical?: string }

const OUT = "docs/security/os-cbom.json";
const A = "appliance/";
export const OS_ASSETS: readonly Asset[] = [
  { id: "release-slh-dsa", algorithm: "SLH-DSA (FIPS 205)", protects: "every release's SHA256SUMS, checked before an update is installed", quantum: "pq", evidence: { file: `${A}scripts/sign-release.sh`, line: /SHA256SUMS\.slh-dsa\.sig/ } },
  { id: "release-hss", algorithm: "HSS/LMS (RFC 8554, SP 800-208)", protects: "a second, stateful hash-based signature over SHA256SUMS; both must verify", quantum: "pq", evidence: { file: `${A}scripts/sign-release.sh`, line: /RFC 8554 HSS, SP 800-208/ } },
  { id: "usr-verity-hash", algorithm: "SHA-256 Merkle tree (dm-verity)", protects: "every block of the read-only /usr", quantum: "symmetric", evidence: { file: `${A}mkosi.repart/11-usr-verity.conf`, line: /^Verity=hash$/m } },
  { id: "root-disk", algorithm: "LUKS2, AES-256-XTS (systemd-repart's default)", protects: "the writable root and every key at rest", quantum: "symmetric", evidence: { file: `${A}mkosi.extra/usr/lib/repart.d/40-root.conf`, line: /^Encrypt=tpm2$/m } },
  { id: "ssh-kex", algorithm: "ML-KEM-768 + X25519 (mlkem768x25519-sha256), sntrup761x25519", protects: "remote administration (the remote-admin profile only)", quantum: "hybrid", evidence: { file: `${A}mkosi.profiles/remote-admin/mkosi.extra/usr/lib/ssh/sshd_config.d/10-purser.conf`, line: /^KexAlgorithms mlkem768x25519-sha256,sntrup761x25519-sha512/m } },
  { id: "tunnel", algorithm: "WireGuard (X25519, ChaCha20-Poly1305) with Rosenpass's post-quantum pre-shared key (Classic McEliece, ML-KEM)", protects: "the link to the notary N1", quantum: "hybrid", evidence: { file: `${A}mkosi.extra/usr/libexec/purser/purser-tunnel`, line: /rp exchange \/etc\/purser\/rosenpass\/secret dev wg0/ } },
  { id: "secure-boot-db", algorithm: "RSA-2048 (UEFI db)", protects: "systemd-boot and every UKI at boot", quantum: "classical", evidence: { file: `${A}KEYS.md`, line: /^\| `db` \| RSA-2048 \|/m }, why_classical: "UEFI Secure Boot verifies RSA and ECDSA only; the image the UKI boots is also covered by the release's SLH-DSA and HSS signatures, checked before it is installed" },
  { id: "secure-boot-pk-kek", algorithm: "RSA-2048 (UEFI PK, KEK)", protects: "the db and its updates", quantum: "classical", evidence: { file: `${A}KEYS.md`, line: /^\| `PK` \| RSA-2048 \|/m }, why_classical: "the firmware's own format; kept offline as shares, used once" },
  { id: "usr-verity-signature", algorithm: "RSA-3072 PKCS#7", protects: "the /usr root hash the kernel trusts", quantum: "classical", evidence: { file: `${A}KEYS.md`, line: /^\| `verity` \| RSA-3072 \|/m }, why_classical: "the kernel's keyring verifies PKCS#7 RSA; the same root hash is in SHA256SUMS under the post-quantum signatures" },
  { id: "pcr-policy-signature", algorithm: "RSA-2048", protects: "the expected PCR 11 values a disk unlock needs", quantum: "classical", evidence: { file: `${A}KEYS.md`, line: /^\| `pcr` \| RSA-2048 \|/m }, why_classical: "TPM 2.0 policies take RSA or ECC signatures only" },
  { id: "tpm-seal", algorithm: "TPM 2.0 storage hierarchy (RSA-2048 or ECC P-256), with a PIN", protects: "the disk key, sealed to the PCRs", quantum: "classical", evidence: { file: `${A}mkosi.extra/usr/libexec/purser/purser-firstboot`, line: /--tpm2-device=auto --tpm2-with-pin=yes/ }, why_classical: "TPM 2.0 has no post-quantum algorithm; the sealed blob never leaves the chip, and a PIN with the dictionary-attack lockout (P05-007) stands in front of it" },
  { id: "crx-signature", algorithm: "RSA-2048", protects: "the post-quantum authenticator extension's id", quantum: "classical", evidence: { file: `${A}KEYS.md`, line: /^\| `crx` \| RSA-2048 \|/m }, why_classical: "Chromium's CRX format signs with RSA or ECDSA; the extension's code is in the signed /usr" },
];

export function osCbom(list: readonly Asset[] = OS_ASSETS) {
  const assets = list.map((a) => {
    const text = readFileSync(a.evidence.file, "utf8");
    if (!a.evidence.line.test(text)) throw new Error(`${a.id}: ${a.evidence.file} no longer shows ${a.evidence.line}`);
    if (a.quantum === "classical" && !a.why_classical) throw new Error(`${a.id}: a classical asset says why`);
    return { id: a.id, algorithm: a.algorithm, protects: a.protects, quantum: a.quantum, evidence: a.evidence.file, ...(a.why_classical ? { why_classical: a.why_classical } : {}) };
  });
  const count = (q: Quantum) => assets.filter((x) => x.quantum === q).length;
  const asymmetric = assets.length - count("symmetric");
  return {
    format: "purser.os-cbom/v1",
    summary: { assets: assets.length, pq: count("pq"), hybrid: count("hybrid"), symmetric: count("symmetric"), classical: count("classical"),
      quantum_resistant_asymmetric: `${count("pq") + count("hybrid")} of ${asymmetric}` },
    assets,
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const c = osCbom();
  writeFileSync(OUT, `${JSON.stringify(c, null, 2)}\n`);
  console.log(`${OUT}: ${c.summary.assets} assets; post-quantum ${c.summary.pq}, hybrid ${c.summary.hybrid}, symmetric ${c.summary.symmetric}, classical ${c.summary.classical}`);
}
