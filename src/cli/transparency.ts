// npm run transparency -- publish [--dry] [--manifest <docs/…/manifest.json>]...
// npm run transparency -- verify [<docs/transparency/entries/<file>.json>] [--require-pq]
// npm run transparency -- keygen --out <file outside the repo> [--replace]
// npm run transparency -- cosign <entry file>     (adds the post-quantum co-signature to a committed entry)
// npm run transparency -- cosign-hybrid <entry file>   (adds the hybrid Ed25519 + ML-DSA co-signature to a committed entry)
// npm run transparency -- pq-public [--replace]   (pins the SLH-DSA co-signing key's public half)
// (src/transparency/transparency.ts.) publish: the statement (the anchor head recomputed from the repo, its Alta
// transaction, the manifests' SHA-256) signed with the Purser transparency key and sent to Sigstore's public Rekor log
// as one hashedrekord entry; the answer is checked offline before it is written to docs/transparency/entries/. --dry
// prints the statement and its digest, with no key and no network. The key comes from PURSER_TRANSPARENCY_KEY or
// PURSER_TRANSPARENCY_KEY_FILE and is never printed. verify: every committed entry (or the one named) checked offline,
// no network; exit 0 when each verifies, 1 when one does not, 2 when there is none. keygen: a new key pair.
// Post-quantum (src/transparency/pqCosign.ts): publish also co-signs the statement with SLH-DSA-SHA2-192s when
// PURSER_SEAL_SLH_DSA_SEED is set (the anchor seal's hash-based key); verify reports each entry as post-quantum verified
// or NOT (--require-pq: exit 1 unless every entry is); cosign adds the co-signature to an entry logged before; pq-public
// writes the pinned public key, docs/transparency/purser-transparency-slh-dsa.pub. The seed is never printed.
// Hybrid (src/transparency/hybridCosign.ts): publish also co-signs with the owner's Ed25519 + ML-DSA-87 key when
// PURSER_TRANSPARENCY_HYBRID_KEY (or _FILE) is set, pinned in docs/transparency/purser-transparency-hybrid.pub.json
// (made by npm run go-live:keys); cosign-hybrid adds it to an entry logged before. The key is never printed.

import { createHash } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { checkHybridCosignature, HYBRID_KEY_ENV, HYBRID_PUB_FILE, hybridCosign, loadHybridKey, readHybridPublic } from "../transparency/hybridCosign.js";
import { checkCosignature, cosignKeyFromEnv, cosignStatement, PQ_PUBLIC_KEY_FILE, PQ_SEED_ENV, readPinnedCosignKey } from "../transparency/pqCosign.js";
import { keyId } from "../transparency/rekor.js";
import { httpRekor, REKOR_URL } from "../transparency/rekor.js";
import { artifactOf, entryFiles, generateKeyFile, loadSigner, publish, purserKeyFor, readEntry, readPurserKey, rekorTrust, statementFromRepo, VERIFY_COMMAND, verifyEntry, writeEntry } from "../transparency/transparency.js";

const root = resolve(import.meta.dirname, "../..");
const [cmd, ...args] = process.argv.slice(2);
const opt = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const many = (name: string) => args.flatMap((a, i) => (a === name ? [args[i + 1] ?? ""] : []));
const usage = () => { console.error("usage: npm run transparency -- publish [--dry] [--manifest <file>]... | verify [<entry file>] [--require-pq] | keygen --out <file> [--replace] | cosign <entry file> | cosign-hybrid <entry file> | pq-public [--replace]"); process.exit(2); };
const pqKey = () => { try { return cosignKeyFromEnv(); } catch (e) { console.error((e as Error).message); return process.exit(2); } };

if (cmd === "publish") {
  let statement;
  try { statement = statementFromRepo(root, { manifests: many("--manifest") }); } catch (e) { console.error((e as Error).message); process.exit(2); }
  const digest = createHash("sha256").update(artifactOf(statement)).digest("hex");
  console.log(`anchor   ${statement.anchor.head}  height ${statement.anchor.height}  (${statement.anchor.record})`);
  console.log(`alta tx  ${statement.anchor.tx}  chain id ${statement.anchor.chain_id}`);
  for (const m of statement.manifests) console.log(`manifest ${m.sha256}  ${m.file}`);
  console.log(`digest   ${digest}  (sha256 of the statement's canonical JSON)`);
  if (args.includes("--dry")) { console.log("\ndry run: nothing signed or sent."); process.exit(0); }
  let key;
  try { key = loadSigner(root); } catch (e) { console.error(`\nnot sent: ${(e as Error).message}`); process.exit(2); }
  const pq = pqKey();
  let hybrid;
  try { hybrid = loadHybridKey(root); } catch (e) { console.error(`\nnot sent: ${(e as Error).message}`); process.exit(2); }
  if (!pq) console.log(`\nNOT SLH-DSA co-signed: ${PQ_SEED_ENV} is not set (npm run transparency -- cosign adds it later)`);
  if (!hybrid) console.log(`NOT hybrid co-signed: ${HYBRID_KEY_ENV} is not set (the owner's Ed25519 + ML-DSA-87 key, ${HYBRID_PUB_FILE})`);
  try {
    const record = await publish(root, key, httpRekor(process.env.REKOR_URL ?? REKOR_URL), rekorTrust(root), { manifests: many("--manifest"), ...(pq ? { pqKey: pq } : {}), ...(hybrid ? { hybridKey: hybrid } : {}) });
    const file = writeEntry(root, record);
    console.log(`\nlogged   ${record.log.url}  index ${record.entry.logIndex}  uuid ${record.uuid}\n         integrated ${new Date(record.entry.integratedTime * 1000).toISOString()}\nwrote    ${relative(root, file)}\ncheck    ${VERIFY_COMMAND}`);
  } catch (e) {
    console.error(`\npublish failed: ${(e as Error).message.split("\n")[0]}`);
    process.exit(1);
  }
} else if (cmd === "verify") {
  const named = args.filter((a) => !a.startsWith("--"));
  const files = named[0] ? [resolve(named[0])] : entryFiles(root);
  if (!files.length) { console.error("no transparency entry yet (docs/transparency/entries/): nothing is logged live. `npm run transparency -- publish` makes one."); process.exit(2); }
  const trust = { purserKeyPem: readPurserKey(root), log: rekorTrust(root), pqPublicKey: readPinnedCosignKey(root), hybridKey: readHybridPublic(root) };
  const requirePq = args.includes("--require-pq");
  let all = true;
  for (const f of files) {
    let r;
    try { r = readEntry(f); } catch (e) { console.error((e as Error).message); all = false; continue; }
    // Each entry against the key that logged it: a retired key only for what it logged before its retirement.
    const c = verifyEntry(r, { ...trust, purserKeyPem: purserKeyFor(root, r) }, root, { requirePq });
    console.log(`${relative(root, f)}`);
    for (const l of c.lines) console.log(`  ${l.ok ? "ok  " : "FAIL"}  ${l.what.padEnd(24)} ${l.detail}`);
    if (!c.pq.verified && c.pq.status !== "invalid") console.log(`  NOPQ  ${"post-quantum".padEnd(24)} ${c.pq.detail}`);
    console.log(`  ${c.match ? "VERIFIED" : "NOT VERIFIED"}: Rekor index ${r.entry.logIndex}; ${c.pq.verified ? `post-quantum verified (${[c.slh.verified ? "SLH-DSA-SHA2-192s" : "", c.hybrid.verified ? c.hybrid.detail.split(" by ")[0] : ""].filter(Boolean).join(" and ")} co-signature)` : "NOT post-quantum verified"}\n`);
    all &&= c.match;
  }
  process.exit(all ? 0 : 1);
} else if (cmd === "keygen") {
  const out = opt("--out");
  if (!out) usage();
  try {
    const id = generateKeyFile(root, out!, { replace: args.includes("--replace") });
    console.log(`wrote the private key to ${resolve(out!)} (mode 0600) and the public key to docs/transparency/purser-transparency.pub${args.includes("--replace") ? " (the old public key kept under docs/transparency/retired/)" : ""}\nkey id ${id}`);
  } catch (e) { console.error((e as Error).message); process.exit(2); }
} else if (cmd === "cosign") {
  // An entry logged before the co-signature existed: its statement is checked first (classically, offline), then co-signed.
  const file = args[0];
  if (!file) usage();
  const key = pqKey();
  if (!key) { console.error(`${PQ_SEED_ENV} is not set: nothing co-signed`); process.exit(2); }
  let r;
  try { r = readEntry(resolve(file!)); } catch (e) { console.error((e as Error).message); process.exit(2); }
  const purserKeyPem = readPurserKey(root);
  const c = verifyEntry(r, { purserKeyPem, log: rekorTrust(root) }, root);
  if (!c.match) { console.error(`not co-signed: the entry does not verify (${c.lines.filter((l) => !l.ok).map((l) => l.what).join(", ")})`); process.exit(1); }
  const cos = cosignStatement(r.artifact_sha256, keyId(purserKeyPem), key);
  const pinned = readPinnedCosignKey(root);
  const back = checkCosignature(cos, { statementSha256: r.artifact_sha256, classicalKeyId: keyId(purserKeyPem) }, pinned ?? Buffer.from(key.publicKey).toString("base64url"));
  if (!back.verified) { console.error(`not co-signed: ${back.detail}${pinned ? " (is the pinned key this seed's? npm run transparency -- pq-public)" : ""}`); process.exit(1); }
  writeFileSync(resolve(file!), `${JSON.stringify({ ...r, pq_cosignature: cos }, null, 2)}\n`);
  console.log(`co-signed ${relative(root, resolve(file!))} with SLH-DSA-SHA2-192s key ${cos.key_id}${pinned ? "" : `; pin its public key: npm run transparency -- pq-public`}`);
} else if (cmd === "cosign-hybrid") {
  // An entry logged before the hybrid key existed: checked first (classically, offline), then co-signed with the owner's
  // Ed25519 + ML-DSA key against its committed public halves.
  const file = args[0];
  if (!file) usage();
  let hk;
  try { hk = loadHybridKey(root); } catch (e) { console.error((e as Error).message); process.exit(2); }
  if (!hk) { console.error(`${HYBRID_KEY_ENV} is not set: nothing co-signed`); process.exit(2); }
  let r;
  try { r = readEntry(resolve(file!)); } catch (e) { console.error((e as Error).message); process.exit(2); }
  const purserKeyPem = readPurserKey(root);
  const c = verifyEntry(r, { purserKeyPem, log: rekorTrust(root) }, root);
  if (!c.match) { console.error(`not co-signed: the entry does not verify (${c.lines.filter((l) => !l.ok).map((l) => l.what).join(", ")})`); process.exit(1); }
  const cos = hybridCosign(r.artifact_sha256, keyId(purserKeyPem), hk);
  const back = checkHybridCosignature(cos, { statementSha256: r.artifact_sha256, classicalKeyId: keyId(purserKeyPem) }, readHybridPublic(root));
  if (!back.verified) { console.error(`not co-signed: ${back.detail}`); process.exit(1); }
  writeFileSync(resolve(file!), `${JSON.stringify({ ...r, hybrid_cosignature: cos }, null, 2)}\n`);
  console.log(`co-signed ${relative(root, resolve(file!))} with the hybrid key ${cos.key_id}/${cos.pq_key_id} (${cos.sig_scheme})`);
} else if (cmd === "pq-public") {
  const key = pqKey();
  if (!key) { console.error(`${PQ_SEED_ENV} is not set`); process.exit(2); }
  const out = join(root, PQ_PUBLIC_KEY_FILE);
  if (existsSync(out) && !args.includes("--replace")) { console.error(`${PQ_PUBLIC_KEY_FILE} exists: pass --replace to change the pinned key`); process.exit(2); }
  writeFileSync(out, `${Buffer.from(key.publicKey).toString("base64url")}\n`);
  console.log(`wrote ${PQ_PUBLIC_KEY_FILE} (the SLH-DSA-SHA2-192s public key; the seed stays in ${PQ_SEED_ENV})`);
} else usage();
