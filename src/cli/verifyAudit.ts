// npm run verify-audit: the audit log against its signed checkpoints (outside audit 1.4; src/audit/checkpoint.ts).
//
//   npm run verify-audit [-- --checkpoints <file>] [--jsonl <audit.jsonl>] [--trust <key>[,<key>]] [--known <copy>]
//                         [--max-tail-age-min <minutes>]
//       Offline: every row's hash, every checkpoint's signature, link and key, and the one against the other. The
//       ledger is KIT11_DB (or an export, --jsonl); the checkpoints are PURSER_CHECKPOINT_FILE or the file beside the
//       ledger. The pinned keys are --trust, else PURSER_CHECKPOINT_TRUST and the configured key's own. --known is a
//       copy of the checkpoint file kept earlier (it must still be a prefix: catches a file cut back to an old
//       checkpoint). --max-tail-age-min says how long a row may go uncovered (with real clocks: a few schedules).
//   npm run verify-audit -- init                   the first checkpoint over a ledger that verifies (run npm run verify first)
//   npm run verify-audit -- checkpoint [--accept-tail]
//       one checkpoint now; --accept-tail also covers money rows another process wrote and never checkpointed (after a
//       crash), once a person has looked at them
//   npm run verify-audit -- rotate --new-key <pem file> --new-pq-key <seed file>
//       a checkpoint signed with the current keys that introduces the new ones, then one signed with those. Stop the
//       runner first; then set PURSER_CHECKPOINT_KEY_FILE and PURSER_CHECKPOINT_PQ_KEY_FILE to the new files and start it
//       again. Without --new-pq-key the ML-DSA key is derived from the new Ed25519 key; refused on a chain whose ML-DSA
//       key is already a secret of its own
//   npm run verify-audit -- keygen --out <file> [--pq-out <file>]    two new keys made apart, never inside this repo,
//       mode 0600: an Ed25519 key (PKCS#8 PEM) and an ML-DSA seed (<file>.ml-dsa, or where --pq-out says: another disk or
//       another person's keeping). Prints the public halves (checkpoints are hybrid, Ed25519 + ML-DSA; pin both,
//       --trust <ed25519 key>,<ml-dsa key>), and writes them beside the first as <file>.pub.json
//
// Each checkpoint is labelled by how it was signed: Ed25519 only (written before hybrid signatures) or hybrid; a hybrid
// one passes only when both signatures verify (docs/security/post-quantum.md). So is each money row's intent (hybrid
// since 4 Dec; an Ed25519-only intent after the chain went hybrid is a downgrade).
//
// Exit code 0 when all is well, 1 on a finding, 2 on a usage or configuration error. Nothing secret is printed: the
// public key and its id only.

import { createPrivateKey, generateKeyPairSync } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { relative, resolve } from "node:path";
import { verifyCheckpointedLedger, keyIdOf, normalisePublicKey, rawPublicKey } from "../audit/checkpoint.js";
import { checkpointSigner, checkpointStore, CHECKPOINT_ENV, trustedKeys, writeCheckpoint } from "../audit/checkpointer.js";
import { HYBRID_SCHEME, HYBRID_SCHEME_87, HYBRID_SCHEMES, mlDsaFromOwnSeed, mlDsaKeyLevel, pqKeyIdOf, schemeWords } from "../audit/pq.js";
import { newChainLevel } from "../audit/checkpointer.js";
import { newPqSeedText, parsePqSeed } from "../audit/pqSeed.js";
import type { AuditRowStored } from "../audit/log.js";
import { openDb } from "../db/open.js";

const args = process.argv.slice(2);
const opt = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const command = args[0] && !args[0].startsWith("--") ? args[0] : "verify";

function fail(message: string, code = 2): never {
  console.error(message);
  process.exit(code);
}

function signerOrFail() {
  try {
    const s = checkpointSigner();
    if (!s) fail(`no checkpoint key: set ${CHECKPOINT_ENV.keyFile} to an Ed25519 PEM file (npm run verify-audit -- keygen --out <file>)`);
    return s;
  } catch (e) { fail((e as Error).message); }
}

if (command === "keygen") {
  const out = opt("--out");
  if (!out) fail("keygen needs --out <file>, outside this repository");
  const pqOut = opt("--pq-out") ?? `${out}.ml-dsa`;
  if (resolve(pqOut) === resolve(out)) fail("--pq-out is the Ed25519 key's file: the two keys go in two files");
  for (const f of [out, pqOut]) {
    const rel = relative(process.cwd(), resolve(f));
    if (!rel.startsWith("..") && !rel.startsWith("/")) fail(`${f} is inside this repository; a key never goes here. Put it with the runner's other keys.`);
    if (existsSync(f)) fail(`${f} exists; it is not overwritten`);
  }
  const { privateKey } = generateKeyPairSync("ed25519");
  writeFileSync(out, privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600, flag: "wx" });
  const pub = rawPublicKey(privateKey);
  // 4 Dec: a new chain's suite is the crypto-agility list's first hybrid one (ML-DSA-87 now); a chain keeps its own.
  const level = newChainLevel();
  // 25 Dec: the ML-DSA key is made on its own, from random bytes that share nothing with the Ed25519 key.
  const seedText = newPqSeedText();
  writeFileSync(pqOut, seedText, { mode: 0o600, flag: "wx" });
  const pq = mlDsaFromOwnSeed(parsePqSeed(seedText, pqOut, privateKey), level);
  writeFileSync(`${out}.pub.json`, `${JSON.stringify({ sig_scheme: HYBRID_SCHEMES[level], ed25519: { key_id: keyIdOf(pub), public_key: pub }, [`ml_dsa_${level}`]: { key_id: pq.keyId, public_key: pq.publicKey } }, null, 2)}\n`, { flag: "wx" });
  console.log(`key      ${out} (mode 0600)\npublic   ${pub}\nkey id   ${keyIdOf(pub)}\nML-DSA-${level} key id ${pq.keyId} (made apart, ${pqOut}, mode 0600; public key in ${out}.pub.json)\nPin both public keys where auditors can see them (--trust <ed25519>,<ml-dsa-${level}>); set ${CHECKPOINT_ENV.keyFile}=${out} and ${CHECKPOINT_ENV.pqKeyFile}=${pqOut} on the runner. Keep a copy of each in two different places: both are needed to sign.`);
  process.exit(0);
}

const db = openDb();

if (command === "init" || command === "checkpoint" || command === "rotate") {
  const signer = signerOrFail();
  let rotateTo, rotateToPqSeed;
  if (command === "rotate") {
    const file = opt("--new-key");
    if (!file) fail("rotate needs --new-key <pem file>");
    try { rotateTo = createPrivateKey(readFileSync(file, "utf8")); } catch { fail(`${file} is not a PEM private key`); }
    if (rotateTo.asymmetricKeyType !== "ed25519") fail(`${file} is not an Ed25519 key`);
    if (rawPublicKey(rotateTo) === signer.publicKey) fail("the new key is the current key");
    const pqFile = opt("--new-pq-key");
    if (pqFile) try { rotateToPqSeed = parsePqSeed(readFileSync(pqFile, "utf8"), "--new-pq-key", rotateTo); } catch (e) { fail((e as Error).message); }
  }
  const r = writeCheckpoint(db, { init: command === "init", acceptTail: args.includes("--accept-tail"), rotateTo, rotateToPqSeed });
  if (!r.ok) fail(`REFUSED  ${r.reason}`, 1);
  for (const c of r.checkpoints) console.log(`ok    checkpoint ${c.n}: ${c.entries} rows, head ${c.head.slice(0, 16)}…, key ${c.key_id}${c.pq_public_key ? ` + ML-DSA-${mlDsaKeyLevel(c.pq_public_key) ?? "?"} ${pqKeyIdOf(c.pq_public_key)}` : ""}${c.rotate_to ? `, introduces key ${c.rotate_to.key_id}` : ""}`);
  if (rotateTo) console.log(`Now set ${CHECKPOINT_ENV.keyFile} to ${opt("--new-key")}${opt("--new-pq-key") ? ` and ${CHECKPOINT_ENV.pqKeyFile} to ${opt("--new-pq-key")}` : ""} and start the runner again; key ${signer.keyId} signs nothing more.`);
  process.exit(0);
}

if (command !== "verify") fail(`unknown command ${command}: verify (the default), init, checkpoint, rotate, keygen`);

const jsonl = opt("--jsonl");
const rows: AuditRowStored[] = jsonl
  ? readFileSync(jsonl, "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l) as AuditRowStored)
  : (db.prepare("SELECT * FROM audit_log ORDER BY seq").all() as AuditRowStored[]);
let signer = null;
try { signer = checkpointSigner(); } catch (e) { console.error(`note  the configured key cannot be loaded (${(e as Error).message}); verifying with the pinned keys only`); }
const cpFile = opt("--checkpoints");
const text = cpFile ? readFileSync(cpFile, "utf8") : checkpointStore(db).read();
const trustArg = opt("--trust");
let trusted: string[];
try { trusted = trustArg ? trustArg.split(",").map(normalisePublicKey) : trustedKeys(signer); } catch (e) { fail((e as Error).message); }
if (!trusted.length) fail(`no pinned key: pass --trust <public key>, or set ${CHECKPOINT_ENV.trust} or ${CHECKPOINT_ENV.keyFile}`);
const known = opt("--known");
const ageMin = opt("--max-tail-age-min");
const res = verifyCheckpointedLedger({
  rows, checkpoints: text, trusted, known: known ? readFileSync(known, "utf8") : undefined,
  maxTailAgeMs: ageMin ? Number(ageMin) * 60_000 : undefined,
});
console.log(`${res.ok ? "ok  " : "FAIL"}  ${res.rows} audit rows, ${res.checkpoints} checkpoint(s)${res.latest ? `; latest ${res.latest.n} covers ${res.latest.entries} rows at ${res.latest.ts}, key ${res.latest.key_id}` : ""}; pinned ${trusted.map(keyIdOf).join(", ")}`);
if (res.schemes.ed25519) console.log(`note  ${res.schemes.ed25519} checkpoint(s) ${schemeWords("ed25519")}${res.hybridFrom ? `: 1..${res.hybridFrom - 1}` : ""}`);
for (const s of [HYBRID_SCHEME, HYBRID_SCHEME_87] as const) if (res.schemes[s]) console.log(`note  ${res.schemes[s]} checkpoint(s) ${schemeWords(s)}${res.hybridFrom ? `, from checkpoint ${res.hybridFrom}` : ""}`);
// 4 Dec: money rows' intents are hybrid too; those written before are Ed25519 only.
if (res.intentSchemes.ed25519) console.log(`note  ${res.intentSchemes.ed25519} money row intent(s) Ed25519 only (signed before hybrid intents)`);
for (const s of [HYBRID_SCHEME, HYBRID_SCHEME_87] as const) if (res.intentSchemes[s]) console.log(`note  ${res.intentSchemes[s]} money row intent(s) ${schemeWords(s)}`);
console.log(`note  assurance: ${res.assurance["post-quantum"]} row(s) post-quantum (a hybrid checkpoint covers them, older rows re-anchored by a later one), ${res.assurance["classical-only"]} classical-only, ${res.assurance.uncovered} not yet covered (P03-017)`);
for (const p of res.problems) console.log(`${p.code === "pq_not_checked" ? "NOT CHECKED" : "FAIL"}  ${p.code}  ${p.detail}`);
process.exit(res.ok ? 0 : 1);
