// What the /try walk (scripts/try-live-record.ts) counts as a valid verdict on /verify (src/proof/verifyPage.ts).
// Since 4 Dec a bundle carries Purser's Ed25519 + ML-DSA-65 signature; the browser checks the Ed25519 half and has no
// ML-DSA-65, so that one check is shown NOT CHECKED (never a pass) and the verdict reads "n-1 of n checks pass".
// Valid: every check passes, or every check but that one ML-DSA-65 check passes (the walk then also runs the
// repository's verifier, npm run verify-bundle, which checks both halves). NOT VALID, or any other unchecked or failed
// check, is never valid.
const PARTIAL = /\b(\d+) of (\d+) checks pass; Purser's ML-DSA-65 signature is NOT checked in this browser\b/;

export function validVerdict(v: string): boolean {
  if (!/^(VALID|Proof valid · payment refused)\b/.test(v) || /NOT VALID/.test(v)) return false;
  if (/every check passes/.test(v)) return true;
  const m = PARTIAL.exec(v);
  return m !== null && Number(m[1]) === Number(m[2]) - 1 && Number(m[2]) > 1;
}
