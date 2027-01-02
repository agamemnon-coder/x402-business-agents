// Quantum-margin hygiene (4 Dec; docs/security/post-quantum.md, "Beyond post-quantum"): Grover's algorithm halves the
// bits a brute-force search costs, so a 128-bit key or tag keeps about 64 bits against a large quantum computer, and
// the broken hashes have no margin left at all. This test greps every code file Purser ships or runs (src, cloud/src,
// cloud/scripts, worker/src, scripts, sdk, integrations, examples, fuzz; generated *.gen.ts and *.d.ts aside; comments
// aside) and fails on: MD5/MD4, SHA-1, AES-128 (or an AES key under 256 bits), a cipher other than AES-256-GCM or
// ChaCha20-Poly1305, a GCM tag under 128 bits, an HMAC tag truncated under 128 bits, and randomBytes /
// getRandomValues of fewer than 16 bytes. Each legitimate use is allowlisted below by file and line text, with the
// reason; an allowlist entry that no longer matches anything fails too, so the list cannot go stale.
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const ROOTS = ["src", "cloud/src", "cloud/scripts", "worker/src", "scripts", "sdk", "integrations", "examples", "fuzz"];
const root = new URL("..", import.meta.url).pathname;

function files(dir: string): string[] {
  let names: string[];
  try { names = readdirSync(dir); } catch { return []; }
  return names.flatMap((f) => {
    const p = join(dir, f);
    if (f === "node_modules" || f === "dist") return [];
    return statSync(p).isDirectory() ? files(p) : /\.(ts|tsx|js|mjs|cjs)$/.test(f) && !/\.gen\.ts$|\.d\.ts$/.test(f) ? [p] : [];
  });
}

type Rule = "md5" | "sha1" | "aes-128" | "weak-cipher" | "short-gcm-tag" | "short-hmac" | "short-random";

/** Line → the rules it breaks. `code` is the line with any // comment removed. */
function hits(code: string): Rule[] {
  const out: Rule[] = [];
  if (/["'`](?:md5|md4|ripemd160)["'`]/i.test(code)) out.push("md5");
  if (/["'`](?:sha-?1|rsa-sha1|sha1WithRSAEncryption)["'`]/i.test(code)) out.push("sha1");
  if (/aes-?128|aes_128|\bA128(?:GCM|KW|CBC|CTR)\b/i.test(code)) out.push("aes-128");
  const aesLen = /name:\s*["'`]AES-[A-Z]+["'`][^}]*length:\s*(\d+)/.exec(code);
  if (aesLen && Number(aesLen[1]) < 256) out.push("aes-128");
  for (const m of code.matchAll(/create(?:Cipheriv|Decipheriv)\(\s*["'`]([^"'`]+)["'`]/g)) if (!/^(?:aes-256-gcm|chacha20-poly1305)$/i.test(m[1]!)) out.push("weak-cipher");
  for (const m of code.matchAll(/(?:authTagLength|tagLength):\s*(\d+)/g)) if (Number(m[1]) < (m[0].startsWith("tag") ? 128 : 16)) out.push("short-gcm-tag");
  if (/hmac/i.test(code)) {
    // Bytes (subarray) carry 8 bits each, base64 text 6 a character, hex text 4: under 128 bits in any of them.
    const perChar = /b64|base64/i.test(code) ? 6 : 4;
    for (const m of code.matchAll(/\.(slice|substring|substr|subarray)\(\s*0\s*,\s*(\d+)\s*\)/g)) {
      if (Number(m[2]) * (m[1] === "subarray" ? 8 : perChar) < 128) out.push("short-hmac");
    }
  }
  for (const m of code.matchAll(/(?:secureRandom(?:Bytes|Hex|B64u)|randomBytes|getRandomValues\(\s*new Uint8Array)\(\s*(\d+)\s*\)/g)) if (Number(m[1]) < 16) out.push("short-random");
  return out;
}

const stripComment = (line: string): string => {
  const t = line.trimStart();
  if (t.startsWith("//") || t.startsWith("*") || t.startsWith("/*")) return "";
  // A // that starts a comment: after code, not inside a URL ("https://").
  const i = line.search(/(?<![:"'`\\])\/\/(?![^"'`]*["'`][,;)\]}])/);
  return i >= 0 ? line.slice(0, i) : line;
};

interface Allowed { file: string; rule: Rule; line: RegExp; reason: string }

/**
 * Every legitimate use, by file, rule and the text of its line, with why it is not a margin problem. Identifiers that
 * are not secrets (a window id, a run id, a MIME boundary) need no 128 bits; a 96-bit GCM IV is the size NIST SP 800-38D
 * recommends, and its security comes from never repeating under one key, not from being guessed.
 */
const ALLOWED: Allowed[] = [
  // Not a truncated MAC: the first three characters of a session token are its format name ("pcs"/"pca"), named in a refusal.
  { file: "src/ap/accountToken.ts", rule: "short-hmac", line: /kid = mac\("purser\/account-token\/v1\/key-id", "hex"\)\.slice\(0, 8\)/, reason: "the short name of the key a token was made with, so tokens of two keys are never compared; the token itself is the whole HMAC-SHA256" },
  { file: "cloud/src/auth.ts", rule: "short-hmac", line: /cryptoRefusal\("session-mac", `\$\{token\.slice\(0, 3\)\}\/hmac-sha256`\)/, reason: "the token's three-letter format prefix in a crypto-agility refusal, not a MAC" },
  // SHA-1 fixed by a format we must produce, not chosen by us for security.
  { file: "cloud/src/walletPass.ts", rule: "sha1", line: /digest = async \(alg: "SHA-1" \| "SHA-256"/, reason: "Apple Wallet .pkpass manifest.json lists each file's SHA-1, as Apple's format fixes it; the pass is signed separately" },
  { file: "cloud/src/walletPass.ts", rule: "sha1", line: /digest\("SHA-1", data\)/, reason: "the same .pkpass manifest (Apple's format)" },
  { file: "src/workplace/wallet.ts", rule: "sha1", line: /crypto\.subtle\.digest\("SHA-1"/, reason: "the same .pkpass manifest (Apple's format), runner side" },
  { file: "scripts/cbom.ts", rule: "sha1", line: /name: "SHA-1"/, reason: "the CBOM's catalogue entry that describes the SHA-1 use above; it computes nothing" },
  { file: "scripts/cbom.ts", rule: "sha1", line: /uses: has\(\/"sha1"\//, reason: "the CBOM's pattern that finds SHA-1 uses; it computes nothing" },
  { file: "scripts/cbom.ts", rule: "sha1", line: /algorithmFamily: "SHA-1"|export type AlgorithmFamily = "SHA-1"/, reason: "CycloneDX 1.7's algorithmFamily name for the SHA-1 entry above (4 Dec), and the type that lists it; it computes nothing" },
  { file: "scripts/pq-tls-check.ts", rule: "sha1", line: /"1\.2\.840\.113549\.1\.1\.5": \{ name: "sha1WithRSAEncryption"/, reason: "the TLS check's table of certificate signature algorithms (4 Dec): it names a SHA-1 signature it reads in a certificate, to report it; it computes nothing" },
  // The id half of an API key names it and is no secret; the secret half beside it has 24 random bytes.
  { file: "src/redteam/doorSurface.ts", rule: "short-random", line: /forged: `pck_\$\{randomBytes\(8\)/, reason: "the id half of a made-up API key the red team tries (25 Dec): it opens nothing, and its secret half is 24 bytes" },
  // AES-128-GCM fixed by the Web Push standard.
  { file: "worker/src/webPush.ts", rule: "aes-128", line: /Content-Encoding: aes128gcm/, reason: "Web Push content encoding is aes128gcm by RFC 8188/8291; the browser's push service accepts nothing else. It carries a short notice to the CFO's phone, never money data" },
  { file: "worker/src/webPush.ts", rule: "aes-128", line: /"content-encoding": "aes128gcm"/, reason: "the same RFC 8291 header" },
  { file: "scripts/cbom.ts", rule: "aes-128", line: /aes128gcm|AES-128-GCM|aes-128-gcm/, reason: "the CBOM's catalogue entry and pattern for the Web Push use above; it computes nothing" },
  // The MPC-TLS prototype (mpc-tls, 4 Dec; docs/security/mpc-tls.md): TLSNotary v0.1.0-beta.1 runs MPC only over TLS 1.2
  // ECDHE P-256 with AES-128-GCM, the one suite its garbled circuits implement. Off by default (PURSER_MPC_TLS_PROTOTYPE
  // and the switch's mpc-tls-proof), never on the payment approval path; its scheme id names the suite.
  { file: "src/config/cryptoAgility.ts", rule: "aes-128", line: /"mpc-tls-proof": \["purser\.mpctls\/tlsn-0\.1\.0-beta\.1\/tls12-p256-aes128gcm\+notary-p256\/v0"\]/, reason: "the MPC-TLS prototype's scheme id on the switch, naming the only suite TLSNotary's MPC supports (TLS 1.2, AES-128-GCM); off by default" },
  { file: "src/proof/mpcTls.ts", rule: "aes-128", line: /export const MPC_TLS_SCHEME = "purser\.mpctls\/tlsn-0\.1\.0-beta\.1\/tls12-p256-aes128gcm/, reason: "the same scheme id, where the prototype's receipts are checked" },
  { file: "src/sentinel/alarms.ts", rule: "aes-128", line: /"mpc-tls-proof": \{ "purser\.mpctls\/tlsn-0\.1\.0-beta\.1\/tls12-p256-aes128gcm/, reason: "Sentinel's map of the same scheme id to its CBOM entries; it computes nothing" },
  { file: "scripts/mpc-tls/demo.ts", rule: "aes-128", line: /TLS 1\.2 ECDHE P-256 AES-128-GCM/, reason: "the prototype demo's description of the suite it records; test money, a fake bank on localhost" },
  { file: "scripts/mpc-tls/demo.ts", rule: "short-random", line: /const token = `fake-sandbox-\$\{randomBytes\(12\)/, reason: "a made-up token for the demo's fake bank on localhost, not a credential" },
  { file: "scripts/mpc-tls/fakeBank.ts", rule: "aes-128", line: /ciphers: "ECDHE-ECDSA-AES128-GCM-SHA25/, reason: "the demo's fake bank on localhost speaks the one suite TLSNotary's MPC supports; never a real host" },
  // TPM 2.0 attestation of a Purser OS laptop (purser-os-hardening, 4 Dec; src/attest/tpm2.ts): formats the TPM fixes.
  { file: "src/attest/tpm2.ts", rule: "sha1", line: /const HASH: Record<number, \{ name: string; size: number \}> = \{ \[TPM_ALG\.SHA1\]: \{ name: "sha1"/, reason: "the TPM's hash algorithm table, to read a structure that names SHA-1; a quote signed with SHA-1 is refused (line 120: sig.hash === TPM_ALG.SHA1 returns false)" },
  { file: "src/attest/eventLog.ts", rule: "sha1", line: /const SIZES: Record<number, \{ name: string; size: number \}> = \{|\[TPM_ALG\.SHA1\]: \{ name: "sha1", size: 20 \}/, reason: "the TCG event log's digest sizes, to read a log that also carries a SHA-1 bank (most firmware writes one beside SHA-256); the boot check replays and compares only the SHA-256 bank (verifyBootLog's default, its one caller src/attest/deviceAttestation.ts passes none)" },
  { file: "src/attest/tpm2.ts", rule: "weak-cipher", line: /createCipheriv\(`aes-\$\{key\.length \* 8\}-ctr`, key, vector\)/, reason: "TPM2_MakeCredential's credential blob: TPM 2.0 Part 1, 24.4, fixes AES in CFB mode with a zero IV under a one-time key from KDFa, integrity by the outer HMAC beside it; the EK's own symmetric size sets the bits" },
  // FAEST-128s (pq-families-extra, experimental, off): a signature whose security rests on AES-128 as a one-way function
  // inside a VOLE-in-the-head proof; nothing is encrypted with AES-128. The words describe the scheme; nothing computes here.
  { file: "src/crypto/pqzoo/families.ts", rule: "aes-128", line: /assumption: "AES-128 as a one-way function"/, reason: "FAEST-128s's description: AES-128 is the one-way function its signature proves knowledge of a key for, not a cipher used on data" },
  { file: "scripts/cbom.ts", rule: "aes-128", line: /a VOLE-in-the-head proof of knowledge of an AES-128 key/, reason: "the CBOM's quantum note for FAEST-128s (an experimental signature, off); it computes nothing" },
  // 96-bit GCM IVs (NIST SP 800-38D's recommended size; unique per key, from the CSPRNG).
  { file: "worker/src/pilotSeal.ts", rule: "short-random", line: /const iv = crypto\.getRandomValues\(new Uint8Array\(12\)\)/, reason: "AES-256-GCM IV, 96 bits as SP 800-38D recommends; each stored value is sealed under a key of its own place" },
  { file: "worker/src/growthDesk.ts", rule: "short-random", line: /const newId = \(kind = "GL"\)/, reason: "a Growth desk row's id, not a secret and not a key: every action needs the owner's key or session" },
  { file: "cloud/src/oidc.ts", rule: "short-random", line: /const iv = crypto\.getRandomValues\(new Uint8Array\(12\)\)/, reason: "AES-256-GCM IV of the sign-in's sealed state, 96 bits as SP 800-38D recommends" },
  { file: "cloud/src/askKey.ts", rule: "short-random", line: /const iv = crypto\.getRandomValues\(new Uint8Array\(12\)\)/, reason: "AES-256-GCM IV of a question's sealed address, 96 bits as SP 800-38D recommends; what makes the address nobody else's is that random part, and a question lives for minutes" },
  { file: "cloud/src/askKey.ts", rule: "short-random", line: /export function twoDigits\(/, reason: "the two digits both people see on their screens (10 to 99), no secret: the passkey's signature is what proves the person, and three wrong answers end the question" },
  { file: "cloud/src/wrappedEnv.ts", rule: "short-random", line: /iv = crypto\.getRandomValues\(new Uint8Array\(12\)\)/, reason: "AES-256-GCM IV, 96 bits as SP 800-38D recommends; each wrapped setting has a fresh data key of its own from the KMS" },
  { file: "cloud/src/sealed.ts", rule: "short-random", line: /const iv = secureRandomBytes\(12\)/, reason: "AES-256-GCM IV, 96 bits as SP 800-38D recommends" },
  { file: "src/audit/seal.ts", rule: "short-random", line: /const iv = secureRandomBytes\(12\)/, reason: "AES-256-GCM IV, 96 bits as SP 800-38D recommends" },
  { file: "cloud/src/tenantDek.ts", rule: "short-random", line: /const iv = secureRandomBytes\(12\)/, reason: "AES-256-GCM IV for a wrapped data key or a sealed value, 96 bits as SP 800-38D recommends" },
  { file: "cloud/src/tenantDek.ts", rule: "short-random", line: /const iv1 = secureRandomBytes\(12\), iv2 = secureRandomBytes\(12\)/, reason: "the hybrid wrap's two AES-256-GCM IVs (inner under X-Wing's secret, outer under the KEK), each 96 bits as SP 800-38D recommends, each under its own key" },
  { file: "cloud/src/tenantDek.ts", rule: "short-random", line: /id: toB64u\(secureRandomBytes\(6\)\)/, reason: "a data key's id (8 characters), unique per company by the table's key, never a secret" },
  { file: "src/ap/pdfTextPurserOs.ts", rule: "short-random", line: /randomBytes\(12\)\.toString\("hex"\)\}\.pdf/, reason: "a temporary file's name in a private directory (mkdtemp), never a secret" },
  { file: "src/fraudintel/client.ts", rule: "short-random", line: /const nonce = secureRandomBytes\(12\)/, reason: "AES-256-GCM IV of a fraud report (96 bits, SP 800-38D), under a key derived from the account's own PRF output" },
  { file: "src/icc/auth.ts", rule: "short-random", line: /contentKey = Buffer\.from\(secureRandomBytes\(32\)\.buffer\), iv = Buffer\.from\(secureRandomBytes\(12\)/, reason: "AES-256-GCM IV (96 bits) beside a 256-bit content key" },
  { file: "scripts/sealed-findings.mjs", rule: "short-random", line: /const iv = randomBytes\(12\)/, reason: "AES-256-GCM IV, 96 bits as SP 800-38D recommends" },
  // SHA-1 inside partner and standard formats, where its collision weakness is not what the protocol rests on.
  { file: "src/eidas/tsa.ts", rule: "sha1", line: /createHash\(essAlg === OID\.sha256 \? "sha256" : "sha1"\)/, reason: "an RFC 3161 token's ESS signing-certificate attribute v1 (RFC 2634 ESSCertID) names its certificate by SHA-1; v2 (RFC 5035) is SHA-256 and preferred. It only identifies the certificate: the token's CMS signature and the chain are checked separately" },
  { file: "src/icc/auth.ts", rule: "sha1", line: /oaepHash: "sha1"/, reason: "the partner's documented request JWE alg is RSA-OAEP (OAEP with SHA-1, RFC 7518), which its service requires; OAEP needs no collision resistance, and RSA is classical anyway (CBOM: RSA-OAEP)" },
  { file: "src/icc/auth.ts", rule: "sha1", line: /"RSA-OAEP": "sha1"/, reason: "the same RFC 7518 alg name mapped to its OAEP hash" },
  { file: "src/eidas/tsa.ts", rule: "short-random", line: /nonce: Uint8Array = randomBytes\(8\)/, reason: "an RFC 3161 request nonce (64 bits, as OpenSSL's ts uses): it pairs a response with its request; the token's signature, not the nonce's secrecy, is what protects it" },
  { file: "src/eidas/tsa.ts", rule: "short-random", line: /timeStampQuery\(digest, randomBytes\(8\), hash\)/, reason: "an RFC 3161 request nonce (64 bits, as OpenSSL's ts uses): it pairs a response with its request; the token's signature, not the nonce's secrecy, is what protects it" },
  // Identifiers, not secrets: guessing one gives nothing.
  { file: "src/audit/seal.ts", rule: "short-random", line: /rec:\$\{secureRandomHex\(12\)/, reason: "a sealed record's id (96 bits), not key material; the sealing key and IV are separate" },
  { file: "cloud/src/try/start.ts", rule: "short-random", line: /getRandomValues\(new Uint8Array\(8\)\)/, reason: "a /try demo world's display id, not a secret" },
  { file: "cloud/src/try/pilotFive.ts", rule: "short-random", line: /const hex = \[\.\.\.crypto\.getRandomValues\(new Uint8Array\(8\)\)\]/, reason: "a trial's company id (t_try_<16 hex>), as a /try company's: not a secret: its sessions are signed by the cloud's key" },
  { file: "scripts/engine-smoke.ts", rule: "short-random", line: /smoke-\$\{randomBytes\(5\)/, reason: "a smoke test's tenant slug" },
  { file: "src/agents/loop.ts", rule: "short-random", line: /run-\$\{spec\.agent\}/, reason: "an agent run's id in logs" },
  { file: "src/approve/client.ts", rule: "short-random", line: /getRandomValues\(new Uint8Array\(4\)\)/, reason: "a client-side display id" },
  { file: "src/business/pilotRequest.ts", rule: "short-random", line: /newReference\(bytes: Uint8Array = crypto\.getRandomValues\(new Uint8Array\(10\)\)\)/, reason: "a pilot request's human reference, not an access token" },
  { file: "src/erp/auth.ts", rule: "short-random", line: /\$\{process\.pid\}\.\$\{randomBytes\(4\)/, reason: "a temporary file name" },
  { file: "src/erp/moneybird.ts", rule: "short-random", line: /purser-\$\{Array\.from\(crypto\.getRandomValues\(new Uint8Array\(12\)\)/, reason: "a multipart MIME boundary" },
  { file: "src/vault/gdrive.ts", rule: "short-random", line: /purser_\$\{randomBytes\(12\)/, reason: "a multipart MIME boundary" },
  { file: "src/negotiate/negotiate.ts", rule: "short-random", line: /neg_\$\{/, reason: "a negotiation's id" },
  { file: "src/e2e/stopDrill.ts", rule: "short-random", line: /proposal_id: `C-\$\{secureRandomHex\(4\)/, reason: "a drill's policy-change proposal id (a label in the signed terms, 32 bits); the passkey's challenge is 32 bytes" },
  { file: "src/e2e/governanceLive.ts", rule: "short-random", line: /proposal_id: `C-\$\{secureRandomHex\(4\)/, reason: "the same proposal-id label in the live governance drill" },
  { file: "src/passkey/ledger.ts", rule: "short-random", line: /window_id: `E-\$\{secureRandomHex\(4\)/, reason: "an approval window's id; the window's challenge is 32 bytes" },
  { file: "src/passkey/securityKey.ts", rule: "short-random", line: /window_id: `S-\$\{secureRandomHex\(4\)/, reason: "a security-key window's id; its challenge is 32 bytes and user id 16" },
  { file: "src/passkey/pqLeg.ts", rule: "short-random", line: /window_id: `Q-\$\{secureRandomHex\(4\)/, reason: "a post-quantum leg's binding window id; the window's challenge is 32 bytes and its user id 16" },
  { file: "src/passkey/pqWorker.ts", rule: "short-random", line: /const handleOf = \(\) => Array\.from\(globalThis\.crypto\.getRandomValues\(new Uint8Array\(12\)\)/, reason: "the console worker's handle for a leg not yet bound (96 bits): a key into the worker's own in-memory map, used only by the page that started it; it unlocks nothing, the seed stays in the worker" },
  { file: "src/passkey/pqLegRecovery.ts", rule: "short-random", line: /recovery_id: `R-\$\{secureRandomHex\(8\)/, reason: "a leg recovery's id (64 bits), a label; the recovery's nonce beside it is 32 bytes and each confirmation is a passkey signature" },
  // 13 Dec 2026, Headless Purser (cloud/src/headless/): row ids and RFC 8291's content coding, none a secret or a key.
  { file: "cloud/src/headless/auditor.ts", rule: "short-random", line: /const id = `al_\$\{randomBytes\(12\)/, reason: "an auditor link's row id (96 bits), a label; the link's token is an HMAC-SHA256 over company and this id, and the row must stand" },
  { file: "cloud/src/headless/channels.ts", rule: "short-random", line: /id: `hq_\$\{randomBytes\(12\)/, reason: "a quarantine note's row id (96 bits), a label read only by the company's owners" },
  { file: "cloud/src/headless/routes.ts", rule: "short-random", line: /const id = `hl_\$\{randomBytes\(12\)/, reason: "a chat link's row id (96 bits), a label; the owner's session and the tenant id guard it" },
  { file: "cloud/src/headless/routes.ts", rule: "short-random", line: /const id = `he_\$\{randomBytes\(12\)/, reason: "an allow-listed sender's row id (96 bits), a label; the owner's session and the tenant id guard it" },
  { file: "cloud/src/consolePilotKeys.ts", rule: "short-random", line: /const pkRnd=\(\)=>Array\.from/, reason: "the tail of a pilot company's address (pilot-01-xxxxxx), a name; the start key that opens it is made by the server" },
  { file: "src/ap/inbox.ts", rule: "short-random", line: /`HC-\$\{randomBytes\(9\)/, reason: "the row id of a hold a person cleared (72 bits), a label in the record; the passkey signs the hold's SHA-256, never this id" },
  { file: "cloud/src/headless/push.ts", rule: "aes-128", line: /Content-Encoding: aes128gcm/, reason: "Web Push's content coding, fixed by RFC 8188 and RFC 8291 (every push service takes only aes128gcm); the message says only \"N waiting for your Face ID\", no amount" },
  { file: "cloud/src/headless/push.ts", rule: "aes-128", line: /"content-encoding": "aes128gcm"|content-e/, reason: "the same RFC 8291 content coding, named in the request header" },
  { file: "src/policy/secondChannel.ts", rule: "short-random", line: /window_id: `W-\$\{randomBytes\(8\)/, reason: "a second-device enrolment window's id (64 bits), a label; the window is opened by the CFO's passkey and expires" },
  { file: "cloud/src/tenantKeys.ts", rule: "short-random", line: /tenantId: `purser-probe:\$\{secureRandomHex\(12\)/, reason: "the encryption context of a key check's throwaway data key (96 bits), a label that keeps the probe apart from every company; nothing is sealed under it" },
  { file: "cloud/src/envelope.ts", rule: "short-random", line: /const iv = secureRandomBytes\(12\)/, reason: "AES-256-GCM IV of a BYOK envelope, 96 bits as SP 800-38D recommends; each data key seals one value" },
  { file: "src/redteam/night.ts", rule: "short-random", line: /nonce: `nonce-\$\{randomBytes\(8\)/, reason: "the red team's TAP test message nonce (replay id in a test harness against a sandbox), not a key" },
  { file: "src/visa/tapLiveRun.ts", rule: "short-random", line: /cardSuffix \?\? `tap-/, reason: "a sandbox card label" },
  { file: "src/visa/tapLiveRun.ts", rule: "short-random", line: /keyId: `purser-sourcing-live-\$\{randomBytes\(6\)/, reason: "a key's public id, not key material" },
  { file: "scripts/purser-key/hid.ts", rule: "short-random", line: /export async function openChannel\(.*randomBytes\(8\)/, reason: "the CTAPHID INIT nonce, 8 bytes as CTAP 2.1 fixes it for CTAPHID_INIT: it only pairs the key's INIT answer with this request on the broadcast channel; the PIN, the assertion and every signature are what protect the ceremony" },
];

/**
 * The files git does not ignore (21 Dec 2026): an ignored file is a local build's output, not code Purser ships or runs
 * from the repository (fuzz/.out/, the fuzz harness's bundle of a dependency, written by a local `npm run fuzz`). Without
 * git, nothing counts as ignored.
 */
function tracked(paths: string[]): string[] {
  const rels = paths.map((f) => f.slice(root.length));
  const r = spawnSync("git", ["check-ignore", "--stdin"], { cwd: root, input: rels.join("\n"), encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  const ignored = new Set(r.status === 0 ? r.stdout.split("\n").filter(Boolean) : []);
  return paths.filter((_, i) => !ignored.has(rels[i]!));
}

const found: { file: string; n: number; rule: Rule; text: string }[] = [];
for (const dir of ROOTS) {
  for (const f of tracked(files(join(root, dir)))) {
    const rel = f.slice(root.length);
    readFileSync(f, "utf8").split("\n").forEach((line, i) => {
      for (const rule of hits(stripComment(line))) found.push({ file: rel, n: i + 1, rule, text: line.trim() });
    });
  }
}
const allowedBy = (h: (typeof found)[number]) => ALLOWED.find((a) => a.file === h.file && a.rule === h.rule && a.line.test(h.text));

describe("quantum-margin hygiene: no weak or short symmetric primitive in the code", () => {
  it("scans the code (and finds the known, allowlisted uses)", () => {
    expect(found.length).toBeGreaterThan(10);
  });

  it("every hit is allowlisted with a reason", () => {
    const unexplained = found.filter((h) => !allowedBy(h)).map((h) => `${h.file}:${h.n} ${h.rule}: ${h.text.slice(0, 140)}`);
    expect(unexplained).toEqual([]);
  });

  it("every allowlist entry still matches something, and says why", () => {
    for (const a of ALLOWED) {
      expect({ a: `${a.file} ${a.rule} ${a.line}`, used: found.some((h) => allowedBy(h) === a), reason: a.reason.length > 15 }).toEqual({ a: `${a.file} ${a.rule} ${a.line}`, used: true, reason: true });
    }
  });

  it("catches what it is for (the rules on sample lines)", () => {
    const cases: [string, Rule[]][] = [
      [`createHash("md5").update(x)`, ["md5"]],
      [`createHash('sha1').update(x)`, ["sha1"]],
      [`crypto.subtle.digest("SHA-1", b)`, ["sha1"]],
      [`createCipheriv("aes-128-gcm", k, iv)`, ["aes-128", "weak-cipher"]],
      [`createCipheriv("aes-256-cbc", k, iv)`, ["weak-cipher"]],
      [`createCipheriv("des-ede3-cbc", k, iv)`, ["weak-cipher"]],
      [`{ name: "AES-GCM", length: 128 }`, ["aes-128"]],
      [`createCipheriv("aes-256-gcm", k, iv, { authTagLength: 8 })`, ["short-gcm-tag"]],
      [`{ name: "AES-GCM", iv, tagLength: 96 }`, ["short-gcm-tag"]],
      [`createHmac("sha256", k).update(m).digest("hex").slice(0, 16)`, ["short-hmac"]],
      [`createHmac("sha256", k).update(m).digest().subarray(0, 8)`, ["short-hmac"]],
      [`const key = randomBytes(8)`, ["short-random"]],
      [`crypto.getRandomValues(new Uint8Array(12))`, ["short-random"]],
      // What passes: the margins Purser uses.
      [`createHash("sha256")`, []], [`createCipheriv("aes-256-gcm", k, iv, { authTagLength: 16 })`, []], [`{ name: "AES-GCM", length: 256 }`, []],
      [`(await hmacHex(token, "v1")).slice(0, 32)`, []], [`(await hmacB64u(k, body)).slice(0, 22)`, []], [`(await hmacB64u(k, body)).slice(0, 20)`, ["short-hmac"]], [`randomBytes(32)`, []], [`randomBytes(16)`, []],
    ];
    for (const [line, rules] of cases) expect({ line, got: hits(stripComment(line)) }).toEqual({ line, got: rules });
    expect(hits(stripComment(`  // createHash("md5") in a comment`))).toEqual([]);
    expect(hits(stripComment(`const u = "https://x"; createHash("md5")`))).toEqual(["md5"]);
  });
});
