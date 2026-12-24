// The release's two post-quantum signatures, made by Node's own OpenSSL alone (24 December 2026). release.yml's job
// `sign` holds the two secrets and runs this file: only node: built-ins and git, no package installed. The files are the
// ones scripts/pq-release-sign.ts and scripts/release-attest.ts make, byte layout for byte layout; those two, with
// @noble/post-quantum, then verify them in a job without a secret, so two implementations must agree on each release.
//
//   node scripts/release-sign.mjs sums <SHA256SUMS> --expect-key docs/security/pq-release-key.pub          > SHA256SUMS.slh-dsa.sig
//       the secret from PQ_RELEASE_SIGNING_KEY
//   node scripts/release-sign.mjs tag <tag> [--repo <dir>] --expect-key docs/security/release-attest-key.pub > <tag>.purser-attestation
//       the secret from PQ_RELEASE_ATTEST_KEY
//
// The committed public key is required, not optional: a secret for another key is refused, and the hash-based key's root
// (which would take the library to compute from the seed) is read from it. Each signature is verified with the committed
// key before anything is printed. Needs Node 24.8 or later (SLH-DSA, ML-DSA and their context strings).
import { createHash, createPrivateKey, createPublicKey, hkdfSync, sign, verify } from "node:crypto";
import { Buffer } from "node:buffer";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import console from "node:console";
import process from "node:process";

const SLH = "slh-dsa-sha2-192s", ML = "ml-dsa-87", ED = "ed25519";
const SUMS = { env: "PQ_RELEASE_SIGNING_KEY", context: "purser.release-sha256sums/v1", pub: "purser-release-key-v1", secret: "purser-release-secret-v1", file: "purser-release-signature-v1" };
const TAG = { env: "PQ_RELEASE_ATTEST_KEY", context: "purser.release-attestation/v1", pub: "purser-release-attest-key-v1", secret: "purser-release-attest-secret-v1", file: "purser-release-attestation-file-v1", statement: "purser-release-attestation-v1" };
const LEGS = [ED, ML, SLH];
const PUB_BYTES = { [ED]: 32, [ML]: 2592, [SLH]: 48 };
/** DER up to the key bytes: PKCS #8 and SubjectPublicKeyInfo (RFC 8410, RFC 9881 with the seed alone, RFC 9909). */
const PKCS8 = { [ED]: "302e020100300506032b657004220420", [ML]: "3034020100300b060960864801650304031304228020", [SLH]: "3072020100300b06096086480165030403160460" };
const SPKI = { [ED]: "302a300506032b6570032100", [ML]: "30820a32300b060960864801650304031303820a2100", [SLH]: "3040300b0609608648016503040316033100" };

const sha256 = (b) => createHash("sha256").update(b).digest("hex");
const b64 = (b) => Buffer.from(b).toString("base64");
function unb64(s, len, what) {
  const b = Buffer.from(s ?? "", "base64");
  if (b.length !== len || b64(b) !== s) throw new Error(`${what} is not ${len} bytes of base64`); // never the text: it may be the secret
  return b;
}
const privateKey = (alg, raw) => createPrivateKey({ key: Buffer.concat([Buffer.from(PKCS8[alg], "hex"), raw]), format: "der", type: "pkcs8" });
const publicKey = (alg, raw) => createPublicKey({ key: Buffer.concat([Buffer.from(SPKI[alg], "hex"), raw]), format: "der", type: "spki" });

/** One signature, returned only if it verifies with the committed public key. */
function signed(alg, secret, pub, message, context) {
  const opt = alg === ED ? {} : { context: Buffer.from(context) };
  const s = sign(null, message, { key: privateKey(alg, secret), ...opt });
  if (!verify(null, message, { key: publicKey(alg, pub), ...opt }, s)) throw new Error(`the secret key is not the committed ${alg} key's: nothing written`);
  return s;
}
function secretLine(env, name, tag, parts) {
  const words = (env[name] ?? "").trim().split(/\s+/);
  delete env[name];
  if (words[0] === "") throw new Error(`no secret key: set ${name}`);
  if (words[0] !== tag || words.length !== parts) throw new Error(`${name} is not a ${tag} line`);
  return words;
}

/** SHA256SUMS.slh-dsa.sig for these exact bytes. */
export function signSums(sums, pubText, env) {
  const [tag, alg, key, ...more] = pubText.trim().split(/\s+/);
  if (tag !== SUMS.pub || alg !== SLH || more.length) throw new Error(`the expected key is not a ${SUMS.pub} ${SLH} line`);
  const pub = unb64(key, 48, "the public key");
  const words = secretLine(env, SUMS.env, SUMS.secret, 3);
  if (words[1] !== SLH) throw new Error(`the secret key is not for ${SLH}`);
  const secret = unb64(words[2], 96, "the secret key");
  if (!secret.subarray(48).equals(pub)) throw new Error("the secret key's public key is not the expected one: refusing to sign with another key");
  const s = signed(SLH, secret, pub, sums, SUMS.context);
  secret.fill(0);
  return [SUMS.file, `algorithm: ${SLH}`, `context: ${SUMS.context}`, `key-sha256: ${sha256(pub)}`, `signed-sha256: ${sha256(sums)}`, `signature: ${b64(s)}`, ""].join("\n");
}

function git(repo, args, input) {
  const r = spawnSync("git", ["-C", repo, ...args], { maxBuffer: 2 ** 30, input });
  if (r.status !== 0) throw new Error(`git ${args[0]}: ${String(r.stderr).trim().slice(0, 200)}`);
  return r.stdout;
}
/** The statement scripts/release-attest.ts makes for a tag, computed here on its own. */
export function statement(repo, tag) {
  if (!/^[A-Za-z0-9._/-]{1,100}$/.test(tag)) throw new Error("not a tag name");
  const one = (...a) => git(repo, a).toString().trim();
  const object = one("rev-parse", "--verify", `refs/tags/${tag}`);
  if (one("cat-file", "-t", object) !== "tag") throw new Error(`${tag} is a lightweight tag: a release tag is an annotated tag object`);
  const commit = one("rev-parse", "--verify", `${object}^{commit}`), tree = one("rev-parse", "--verify", `${commit}^{tree}`);
  const entries = git(repo, ["ls-tree", "-r", "-z", "--full-tree", tree]).toString("utf8").split("\0").filter(Boolean).map((e) => {
    const tab = e.indexOf("\t"), [mode, type, oid] = e.slice(0, tab).split(" ");
    return { mode, type, oid, path: e.slice(tab + 1) };
  });
  const blobs = entries.filter((e) => e.type === "blob"), out = git(repo, ["cat-file", "--batch"], blobs.map((b) => `${b.oid}\n`).join(""));
  const digest = new Map();
  let at = 0;
  for (const b of blobs) {
    const nl = out.indexOf(0x0a, at), size = Number(out.subarray(at, nl).toString().split(" ")[2]);
    digest.set(b.oid, sha256(out.subarray(nl + 1, nl + 1 + size)));
    at = nl + size + 2;
  }
  const files = entries.map((e) => `${e.mode} ${e.type} ${digest.get(e.oid) ?? e.oid}\t${e.path}\n`).join("");
  return [TAG.statement, `object-format: ${one("rev-parse", "--show-object-format")}`, "kind: tag", `tag: ${tag}`, `tag-object: ${object}`, `tag-object-sha256: ${sha256(git(repo, ["cat-file", "tag", object]))}`,
    `commit: ${commit}`, `commit-object-sha256: ${sha256(git(repo, ["cat-file", "commit", commit]))}`, `tree: ${tree}`, `tree-sha256: ${sha256(files)}`, ""].join("\n");
}

/** <tag>.purser-attestation: Ed25519, ML-DSA-87 and SLH-DSA over the tag's statement. */
export function signTag(repo, tag, pubText, env) {
  const [head, ...legs] = pubText.trim().split(/\s+/);
  if (head !== TAG.pub || legs.length !== 3) throw new Error(`the expected key is not a ${TAG.pub} line`);
  const pub = {};
  LEGS.forEach((l, i) => {
    if (!legs[i].startsWith(`${l}:`)) throw new Error(`the public key's part ${i + 1} is not ${l}`);
    pub[l] = unb64(legs[i].slice(l.length + 1), PUB_BYTES[l], `the ${l} public key`);
  });
  const words = secretLine(env, TAG.env, TAG.secret, 2);
  const master = unb64(words[1], 64, "the secret key");
  const seed = (l, n) => Buffer.from(hkdfSync("sha256", master, TAG.context, l, n));
  // FIPS 205's secret key is the 72-byte seed and then the root; the root is the committed public key's last 24 bytes.
  const secret = { [ED]: seed(ED, 32), [ML]: seed(ML, 32), [SLH]: Buffer.concat([seed(SLH, 72), pub[SLH].subarray(24)]) };
  master.fill(0);
  const text = statement(repo, tag), message = Buffer.from(text);
  const lines = LEGS.map((l) => `${l}: ${b64(signed(l, secret[l], pub[l], message, TAG.context))}`);
  for (const l of LEGS) secret[l].fill(0);
  const fingerprint = sha256(`${TAG.pub} ${LEGS.map((l) => `${l}:${b64(pub[l])}`).join(" ")}\n`);
  return [TAG.file, `context: ${TAG.context}`, `key-sha256: ${fingerprint}`, `statement-sha256: ${sha256(message)}`, ...lines, "--- statement", text].join("\n");
}

function main([cmd, what, ...rest], env) {
  const o = {};
  for (let i = 0; i < rest.length; i += 2) {
    if (!["--expect-key", "--repo"].includes(rest[i]) || rest[i + 1] === undefined) throw new Error(`unknown option ${rest[i]}`);
    o[rest[i]] = rest[i + 1];
  }
  if (!what || !o["--expect-key"] || !["sums", "tag"].includes(cmd)) throw new Error("usage: sums <SHA256SUMS> | tag <tag> [--repo <dir>], each with --expect-key <public key file>");
  const pub = readFileSync(o["--expect-key"], "utf8");
  return cmd === "sums" ? signSums(readFileSync(what), pub, env) : signTag(o["--repo"] ?? ".", what, pub, env);
}

if (process.argv[1]?.endsWith("release-sign.mjs")) {
  try {
    process.stdout.write(main(process.argv.slice(2), process.env));
  } catch (e) {
    // OpenSSL's own message for a malformed key says nothing of its bytes; ours never repeat the secret.
    console.error(`release-sign: ${e.message}`);
    process.exitCode = 2;
  }
}
