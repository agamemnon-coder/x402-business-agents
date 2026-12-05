// npm run audit-pack -- --from YYYY-MM-DD --to YYYY-MM-DD [--out <file>]
// The signed audit pack of a period for an auditor (src/audit/pack.ts): every payment decision, approval (method,
// passkey, approved terms hash), policy version and change, refusal and hold, and reconciliation in the days from..to
// (inclusive, UTC), with the audit chain from its genesis hash, a manifest of SHA-256 hashes and an Ed25519 signature
// by the audit checkpoint key (PURSER_CHECKPOINT_KEY_FILE, as npm run verify-audit uses). The ledger is KIT11_DB.
// Check it with npm run verify-audit-pack -- <file> --trust <public key>. Exit 0 when written, 1 when refused (a ledger
// that does not verify), 2 on a usage or configuration error.
// Since 5 Dec 2026 (controls B4) the owner may pick a KMS or an HSM for the manifest keys instead of the key file:
// PURSER_SIGNER=aws-kms | gcp-kms | pkcs11 with PURSER_SIGNER_ED25519_KEY and PURSER_SIGNER_ML_DSA_KEY
// (src/crypto/signer/fromConfig.ts); the key file stays the default.

import { writeFileSync } from "node:fs";
import { buildAuditPack, buildAuditPackSigned, packSummary } from "../audit/pack.js";
import { hybridSignerConfig, openHybridSigner, runnerSignerAccess, type HybridSigner } from "../crypto/signer/fromConfig.js";
import { checkpointSigner, CHECKPOINT_ENV } from "../audit/checkpointer.js";
import { openDb } from "../db/open.js";

const args = process.argv.slice(2);
const opt = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const fail = (message: string, code: number): never => { console.error(message); process.exit(code); };

const from = opt("--from"), to = opt("--to");
if (!from || !to) fail("usage: npm run audit-pack -- --from YYYY-MM-DD --to YYYY-MM-DD [--out <file>]", 2);
let kms: HybridSigner | null = null;
try {
  const cfg = hybridSignerConfig(process.env);
  if (cfg) kms = await openHybridSigner(cfg, runnerSignerAccess(process.env));
} catch (e) { fail(`the manifest signer (PURSER_SIGNER) cannot be used: ${(e as Error).message}`, 2); }
let signer;
if (!kms) {
  try { signer = checkpointSigner(); } catch (e) { fail((e as Error).message, 2); }
  if (!signer) fail(`no signing key: set ${CHECKPOINT_ENV.keyFile} to the audit checkpoint key (npm run verify-audit -- keygen --out <file>, outside this repository), or PURSER_SIGNER to a KMS or HSM`, 2);
}
let pack;
try { pack = kms ? await buildAuditPackSigned(openDb(), { from: from!, to: to! }, kms) : buildAuditPack(openDb(), { from: from!, to: to! }, signer!); } catch (e) { fail(`REFUSED  ${(e as Error).message}`, /not a day|ends .* before/.test((e as Error).message) ? 2 : 1); }
const out = opt("--out") ?? `purser-audit-pack-${from}_${to}.json`;
writeFileSync(out, `${JSON.stringify(pack, null, 1)}\n`);
console.log(`${out}`);
for (const l of packSummary(pack!)) console.log(l);
console.log(`check it: npm run verify-audit-pack -- ${out} --trust ${pack!.manifest.public_key}`);
