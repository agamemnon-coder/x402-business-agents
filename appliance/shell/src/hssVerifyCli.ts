// The purser-hss-verify program (appliance/shell/bin/purser-hss-verify.ts): purser-update-verify runs it for a
// release's second post-quantum signature: HSS/LMS (RFC 8554, SP 800-208) over SHA256SUMS, as
// appliance/scripts/sign-release.sh makes it (scripts/lms-sign.ts's signature file, context purser.appliance-image/v1),
// under the HSS key this image pins. Fedora 45's OpenSSL has no LMS, so the repository's own verifier
// (src/crypto/lms/signer.ts verifySignatureFile) does it, bundled. Exit 0: it verifies; 1: refused, with the reason.
//
//   purser-hss-verify <file> <signature file> <public key file>
import { readFileSync } from "node:fs";
import { HSS_CONTEXTS, parsePublicKey, verifySignatureFile } from "../../../src/crypto/lms/signer.js";

/** Exit 0: it verifies; 1: refused (the reason on stderr); 2: usage. */
export function main(argv: string[]): number {
  if (argv.length !== 3) { process.stderr.write("usage: purser-hss-verify <file> <signature file> <public key file>\n"); return 2; }
  const [file, sigFile, keyFile] = argv as [string, string, string];
  let v;
  try {
    v = verifySignatureFile(new Uint8Array(readFileSync(file)), readFileSync(sigFile, "utf8"), parsePublicKey(readFileSync(keyFile, "utf8")), HSS_CONTEXTS.applianceImage);
  } catch (e) {
    process.stderr.write(`refused: ${(e as Error).message.slice(0, 300)}\n`);
    return 1;
  }
  if (!v.ok) { process.stderr.write(`refused: ${v.reason}\n`); return 1; }
  process.stderr.write(`${v.summary}\n`);
  return 0;
}

