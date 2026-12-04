// npm run anchor:seal -- public | seal <record.json> [--out <file>] | verify <record.json> <seal.json> --trust <trust.json>
// The anchor seal (src/anchor/rootSeal.ts; docs/security/post-quantum.md, "Beyond post-quantum"): Ed25519, ML-DSA-65 and
// SLH-DSA-SHA2-192s over the root of a committed anchor record (docs/runs/<date>-anchor.json) or Merkle record
// (docs/runs/<date>-alta-merkle.json), so it stays verifiable if elliptic curves and module lattices both fall.
//
//   public   prints the public keys to pin (a trust file), from the seeds in the environment; never a secret.
//   seal     recomputes the record's root from the repo (offline) and refuses when it differs, then seals it with the
//            keys from PURSER_SEAL_ED25519_SEED, PURSER_SEAL_SLH_DSA_SEED and (optional) PURSER_SEAL_ML_DSA_65_SEED,
//            each its own secret (base64url), and writes <record>.seal.json. No network. PURSER_SEAL_FALCON_512_ROUND3_KEY
//            (a Falcon-512 round 3 secret key, base64url; PRE-STANDARD) is used only when the four-leg suite with it is
//            listed on the crypto-agility switch, which it is not by default; Falcon signing belongs on this machine only.
//   verify   recomputes the root from the repo and checks the seal against it with the pinned keys of the trust file:
//            every leg must verify; prints MATCH or REFUSED with the reason. Exit 0 on MATCH, 1 on REFUSED, 2 on misuse.

import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { z } from "zod";
import { computeAnchorHead, type AnchorSource } from "../anchor/head.js";
import { merkleTree } from "../anchor/merkle.js";
import { sealKeysFromEnv, sealRoot, sealTrustOf, subjectOfRecord, verifySeal, type SealSubject, type SealTrust } from "../anchor/rootSeal.js";

const repo = resolve(import.meta.dirname, "../..");
const args = process.argv.slice(2);
const cmd = args[0] ?? "";
const flag = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const readJson = (p: string): unknown => JSON.parse(readFileSync(resolve(p), "utf8"));
const fail = (msg: string, code = 2): never => { console.error(msg); process.exit(code); };

const Parts = z.array(z.object({ name: z.string(), file: z.string(), kind: z.enum(["audit-rows", "audit-links", "journal-digest", "record-digest"]) }));
const Payments = z.array(z.object({ approval_sha256: z.string() }));

/** The record's subject, recomputed from the repo: an anchor head from its own list of sources, a Merkle root from its leaves. */
function recomputed(rec: unknown): SealSubject {
  const stated = subjectOfRecord(rec);
  if (stated.schema === "purser.anchor/v1") {
    const sources: AnchorSource[] = Parts.parse((rec as { parts: unknown }).parts).map(({ name, file, kind }) => ({ name, file, kind }));
    const h = computeAnchorHead(repo, sources);
    if (h.head !== stated.root || h.height !== stated.count) fail(`REFUSED  the record's head ${stated.root} (${stated.count}) is not the repo's ${h.head} (${h.height})`, 1);
    return stated;
  }
  const leaves = Payments.parse((rec as { payments: unknown }).payments).map((p) => p.approval_sha256);
  const t = merkleTree(leaves);
  if (t.root !== stated.root || leaves.length !== stated.count) fail(`REFUSED  the record's root ${stated.root} (${stated.count}) is not the recomputed ${t.root} (${leaves.length})`, 1);
  return stated;
}

const Trust = z.strictObject({ "ed25519": z.string(), "ml-dsa-65": z.string().optional(), "ml-dsa-87": z.string().optional(), "slh-dsa-sha2-192s": z.string(), "falcon-512-round3": z.string().optional() });

const isMain = process.argv[1]?.endsWith("anchorSeal.ts");
if (isMain && cmd === "public") {
  console.log(JSON.stringify(sealTrustOf(await sealKeysFromEnv()), null, 2));
} else if (isMain && cmd === "seal") {
  const file = args[1] ?? fail("usage: npm run anchor:seal -- seal <record.json> [--out <file>]");
  const subject = recomputed(readJson(file));
  const seal = await sealRoot(subject, await sealKeysFromEnv());
  const out = flag("--out") ?? file.replace(/\.json$/, ".seal.json");
  writeFileSync(out, `${JSON.stringify(seal, null, 2)}\n`);
  console.log(`sealed ${subject.schema} ${subject.root} (${subject.count})\nsuite  ${seal.suite}\nwrote  ${out}`);
} else if (isMain && cmd === "verify") {
  const [file, sealFile] = [args[1], args[2]];
  const trustFile = flag("--trust");
  if (!file || !sealFile || !trustFile) fail("usage: npm run anchor:seal -- verify <record.json> <seal.json> --trust <trust.json>");
  const trust: SealTrust = Trust.parse(readJson(trustFile!)) as SealTrust;
  const r = await verifySeal(readJson(sealFile!), recomputed(readJson(file!)), trust);
  if (r.ok) console.log(`MATCH    ${r.suite}: ${r.legs.map((l, i) => `${l} (${r.families[i]})`).join(", ")} all verify`);
  else console.log(`REFUSED  ${r.reason}: ${r.detail}`);
  process.exit(r.ok ? 0 : 1);
} else if (isMain) {
  fail("usage: npm run anchor:seal -- public | seal <record.json> [--out <file>] | verify <record.json> <seal.json> --trust <trust.json>");
}
