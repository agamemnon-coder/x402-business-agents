// npm run witness -- publish --store <dir> --sources <sources.json> [--witnesses <witnesses.json>] [--no-rekor] [--no-tsa] [--no-ots]
// npm run witness -- upgrade --store <dir> [--esplora https://blockstream.info/api]
// npm run witness -- verify  --store <dir> --source <ref> --checkpoints <file> --trust <public key>... [--witnesses <file>] [--network test]
// npm run witness -- verify  --store <dir> --source <ref> --tree-head <size>:<root hex> [--witnesses <file>]
// npm run witness -- log-key --out <file outside the repo>
// npm run witness -- log-pq-key --out <file outside the repo>
// npm run witness -- log-vkey
// npm run witness -- list-sign --chain <file> --doc <version.json> --key <Ed25519 PEM file>...
// (src/witness/; docs/security/long-term-evidence.md, docs/security/witness-vps.md.)
//
// publish: the latest head of each source, blinded, in one batch, to Sigstore Rekor (signed by the transparency key:
// PURSER_TRANSPARENCY_KEY or PURSER_TRANSPARENCY_KEY_FILE), to an RFC 3161 TSA beside it (PURSER_WITNESS_TSA_URL;
// Rekor v2 gives no time of its own), to the OpenTimestamps calendars, and to the named witnesses of witnesses.json
// ([{"label": "vps-windows", "url": "https://<host>/witness", "vkey": "<its vkey>"}], every key pinned) through the
// head log (its keys: PURSER_HEAD_LOG_KEY or PURSER_HEAD_LOG_KEY_FILE, and since 25 Dec 2026 a second one, ML-DSA-87:
// PURSER_HEAD_LOG_PQ_KEY or PURSER_HEAD_LOG_PQ_KEY_FILE; once a head has both signatures every later one must). sources.json: [{"ref": "<company>",
// "checkpoints": "<file>", "trusted": ["<checkpoint public key>"]}, {"ref": "key-transparency", "tree_head":
// {"size": <n>, "root": "<hex>"}}]. A witness that is not configured is left out and named; a run no witness took
// keeps nothing and exits 1.
// upgrade: each batch's OpenTimestamps proof asked of its calendars again, and the Bitcoin headers it names fetched.
// verify: offline. Exit 0 when every head is witnessed, 1 on a conflict, 3 when heads are not witnessed yet. Pins:
// Rekor's and Purser's committed keys, PURSER_TSA_CERTS (SHA-256 of TSA certificates; unset: the TSA's trust is not
// checked, and said so), PURSER_HEAD_LOG_VKEY and the witness list's vkeys; PURSER_HEAD_LOG_PQ_VKEY, the log's ML-DSA-87
// key, asked of every head from tree size PURSER_HEAD_LOG_PQ_FROM (1 when not set) on. Older heads verify as before.
// log-key: a new head-log key; prints its vkey (public), for each witness's WITNESS_LOG_VKEYS.
// log-pq-key: the log's second key, ML-DSA-87; prints its vkey, for PURSER_HEAD_LOG_PQ_VKEY.
// The witnesses file (P14-009, src/witness/membership.ts): a chain of signed versions, checked from PURSER_WITNESS_GENESIS
// (the SHA-256 of version 1); each later version signed by the keys the one before pinned, a witness leaving only by a
// revocation, whose cosignatures count only before it and only on a batch an independent time (Rekor, TSA) dates
// before it. A plain list is read only while no genesis is pinned, and said
// to be unsigned. list-sign: appends a version, signed by the given keys, to the chain file and prints its hash.

import { createPrivateKey } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, resolve } from "node:path";
import { requestTimestamp } from "../eidas/tsa.js";
import { httpRekor, keyId, REKOR_URL } from "../transparency/rekor.js";
import { loadSigner, readPurserKey, rekorTrust } from "../transparency/transparency.js";
import { DEFAULT_ORIGIN, generateLogKey, generateLogPqKey, loadLogKey, loadLogPqKey, logVkey } from "../witness/keys.js";
import { DEFAULT_CALENDAR_WHITELIST, DEFAULT_CALENDARS, fetchHeaders, httpCalendar, parseDetached, serializeDetached, upgrade } from "../witness/ots.js";
import { loadWitnesses, signWitnessList, verifyWitnessChain, witnessChainSchema, witnessListDocSchema, witnessListHash, type LoadedWitnesses } from "../witness/membership.js";
import { publishHeads, readWitnessList, WitnessStore, type CompanyInput, type PublishDeps, type TreeHeadInput } from "../witness/publish.js";
import { formatVkey, httpWitness, logPqVkey, parseVkey, SIG_TYPE } from "../witness/tlog.js";
import { verifyTreeHead, verifyWitnessedChain, type WitnessTrust, type WitnessVerifyResult } from "../witness/verify.js";

const root = resolve(import.meta.dirname, "../..");
const [cmd, ...args] = process.argv.slice(2);
const opt = (name: string) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const many = (name: string) => args.flatMap((a, i) => (a === name ? [args[i + 1] ?? ""] : []));
const env = process.env;
const origin = env.PURSER_HEAD_LOG_ORIGIN ?? DEFAULT_ORIGIN;
const list = (v: string | undefined) => (v ?? "").split(",").map((s) => s.trim()).filter(Boolean);
const calendars = () => (list(env.PURSER_OTS_CALENDARS).length ? list(env.PURSER_OTS_CALENDARS) : [...DEFAULT_CALENDARS]);
const whitelist = () => (list(env.PURSER_OTS_WHITELIST).length ? list(env.PURSER_OTS_WHITELIST) : [...DEFAULT_CALENDAR_WHITELIST]);
const noWitnesses: LoadedWitnesses = { witnesses: [], revoked: [], quorum: 1, unsigned: false, version: null };
const witnesses = (): LoadedWitnesses => {
  if (!opt("--witnesses")) return noWitnesses;
  const w = loadWitnesses(readFileSync(resolve(opt("--witnesses")!), "utf8"), env.PURSER_WITNESS_GENESIS, readWitnessList);
  console.log(w.unsigned ? "witnesses unsigned plain list (no PURSER_WITNESS_GENESIS pinned)" : `witnesses signed list version ${w.version}, quorum ${w.quorum}, ${w.revoked.length} revoked`);
  return w;
};
const usage = () => { console.error("usage: npm run witness -- publish --store <dir> --sources <file> [--witnesses <file>] | upgrade --store <dir> | verify --store <dir> --source <ref> (--checkpoints <file> --trust <key>... | --tree-head <size>:<root>) | log-key --out <file> | log-pq-key --out <file> | log-vkey | list-sign --chain <file> --doc <file> --key <pem>..."); process.exit(2); };
const fail = (e: unknown, code = 2): never => { console.error((e as Error).message.split("\n")[0]); process.exit(code); };

const storeDir = opt("--store");
/** The log's second key as the verifier pins it, or nothing: a value that is no such key stops the check. */
function logPqTrust() {
  const v = env.PURSER_HEAD_LOG_PQ_VKEY, from = env.PURSER_HEAD_LOG_PQ_FROM ?? "1";
  if (!v) return {};
  if (!/^[1-9]\d{0,8}$/.test(from)) return fail(new Error("PURSER_HEAD_LOG_PQ_FROM is a tree size"));
  try {
    const vkey = parseVkey(v);
    if (vkey.type === SIG_TYPE.other) return { logPq: { vkey, from: Number(from) } };
  } catch { /* said below */ }
  return fail(new Error("PURSER_HEAD_LOG_PQ_VKEY is no ML-DSA-87 vkey (npm run witness -- log-vkey prints it second)"));
}

if (cmd === "publish") {
  if (!storeDir || !opt("--sources")) usage();
  const store = new WitnessStore(resolve(storeDir!));
  const companies: CompanyInput[] = [], others: TreeHeadInput[] = [];
  try {
    const cfg = JSON.parse(readFileSync(resolve(opt("--sources")!), "utf8")) as { ref: string; checkpoints?: string; trusted?: string[]; tree_head?: { size: number; root: string } }[];
    for (const c of cfg) {
      if (c.tree_head) others.push({ source: c.ref, n: c.tree_head.size, id: c.tree_head.root, salt: store.salt(c.ref) });
      else companies.push({ ref: c.ref, salt: store.salt(c.ref), checkpoints: readFileSync(resolve(c.checkpoints ?? ""), "utf8"), trusted: c.trusted ?? [] });
    }
  } catch (e) { fail(e); }
  const deps: PublishDeps = { now: new Date() };
  const left: string[] = [];
  if (!args.includes("--no-rekor")) {
    try { deps.rekor = { client: httpRekor(env.REKOR_URL ?? REKOR_URL), trust: rekorTrust(root), key: loadSigner(root), publicKeyPem: readPurserKey(root) }; } catch (e) { left.push(`rekor (${(e as Error).message})`); }
  }
  if (!args.includes("--no-tsa")) {
    const url = env.PURSER_WITNESS_TSA_URL;
    if (url && /^https:\/\//.test(url)) deps.tsa = { url, stamp: (d) => requestTimestamp(url, d) };
    else left.push("RFC 3161 TSA (PURSER_WITNESS_TSA_URL is not an https:// URL)");
  }
  if (!args.includes("--no-ots")) deps.ots = { calendars: calendars().map((u) => httpCalendar(u)) };
  let named: LoadedWitnesses["witnesses"] = [];
  try { named = witnesses().witnesses; } catch (e) { fail(e); }
  if (!named.length) left.push("cosigning witnesses (no --witnesses list)");
  else {
    try {
      const key = loadLogKey(root), pq = loadLogPqKey(root, key);
      if (!pq) left.push("the head log's second, post-quantum signature (no PURSER_HEAD_LOG_PQ_KEY or _FILE)");
      deps.headLog = { state: store.headLog(origin), key, ...(pq ? { pq } : {}), witnesses: named.map((w) => ({ client: httpWitness(w.vkey.name, w.url), vkey: w.vkey })) };
    } catch (e) { left.push(`cosigning witnesses (${(e as Error).message})`); }
  }
  for (const l of left) console.log(`left out  ${l}`);
  try {
    const r = await publishHeads(companies, deps, new Set(store.sources().flatMap((c) => store.receipts(c).map((x) => x.commitment))), others);
    for (const s of r.skipped) console.log(`skipped   ${s.source}: ${s.why}`);
    if (!r.batch) { console.log("nothing new to publish"); process.exit(0); }
    store.keep(r);
    console.log(`batch     ${r.batch.digest}  (${r.receipts.length} head${r.receipts.length === 1 ? "" : "s"})`);
    if (r.batch.rekor) console.log(`rekor     index ${r.batch.rekor.entry.logIndex}`);
    if (r.batch.tsa) console.log(`tsa       ${r.batch.tsa.url}`);
    if (r.batch.ots) console.log(`ots       pending at ${r.batch.ots.calendars.join(", ")} (npm run witness -- upgrade, in a few hours)`);
    if (r.batch.headlog) console.log(`head log  ${r.batch.headlog.origin} size ${r.batch.headlog.size}, cosigned`);
    for (const m of r.batch.missed) console.log(`missed    ${m}`);
  } catch (e) { fail(e, 1); }
} else if (cmd === "upgrade") {
  if (!storeDir) usage();
  const store = new WitnessStore(resolve(storeDir!));
  const headers = store.headers();
  let n = 0;
  for (const b of store.batches()) {
    if (!b.ots) continue;
    const d = parseDetached(Buffer.from(b.ots.proof, "base64"));
    if (await upgrade(d, whitelist())) { b.ots.proof = serializeDetached(d).toString("base64"); store.writeBatch(b); n++; }
    try { Object.assign(headers, await fetchHeaders(serializeDetached(d), opt("--esplora") ?? "https://blockstream.info/api")); } catch (e) { console.error(`headers: ${(e as Error).message}`); }
  }
  store.writeHeaders(headers);
  console.log(`upgraded ${n} proof(s); ${Object.keys(headers).length} Bitcoin header(s) kept`);
} else if (cmd === "verify") {
  const ref = opt("--source"), file = opt("--checkpoints"), th = opt("--tree-head");
  if (!storeDir || !ref || (!file && !th)) usage();
  const store = new WitnessStore(resolve(storeDir!));
  const trust: WitnessTrust = {
    rekor: { purserKeyPem: readPurserKey(root), log: rekorTrust(root) },
    tsa: list(env.PURSER_TSA_CERTS).length ? { trustedCerts: list(env.PURSER_TSA_CERTS) } : {},
    ots: { calendars: whitelist(), headers: store.headers(), network: opt("--network") === "test" ? "test" : "bitcoin" },
  };
  let loaded = noWitnesses;
  try { loaded = witnesses(); } catch (e) { fail(e); }
  const named = loaded.witnesses;
  if (env.PURSER_HEAD_LOG_VKEY && named.length) trust.headLog = { log: parseVkey(env.PURSER_HEAD_LOG_VKEY), ...logPqTrust(), witnesses: named.map((w) => w.vkey), quorum: loaded.quorum, revoked: loaded.revoked.map((r) => ({ vkey: r.vkey, from: r.from, reason: r.reason })) };
  const base = { salt: store.salt(ref!), receipts: store.receipts(ref!), batches: (d: string) => store.batch(d), trust };
  let r: WitnessVerifyResult;
  if (th) {
    const m = /^(\d+):([0-9a-f]{64})$/.exec(th);
    if (!m) fail(new Error("--tree-head <size>:<root hash, 64 hex>"));
    r = verifyTreeHead({ ...base, n: Number(m![1]), id: m![2]! });
  } else r = verifyWitnessedChain({ ...base, checkpoints: readFileSync(resolve(file!), "utf8"), trusted: many("--trust") });
  console.log(`rekor key ${keyId(trust.rekor!.log.publicKeyPem).slice(0, 16)}…   tsa ${trust.tsa?.trustedCerts ? "pinned" : "not pinned"}   witnesses ${named.map((w) => w.label).join(", ") || "none pinned"}`);
  for (const h of r.heads) console.log(`  ${String(h.n).padStart(5)}  ${h.status.padEnd(16)} ${h.existed_by ? `existed by ${h.existed_by}` : ""}  ${h.witnesses.map((w) => `${w.kind}:${w.by}`).join(", ")}`);
  for (const p of r.problems) console.log(`  ${p.code.toUpperCase()}${p.n ? ` (${p.n})` : ""}: ${p.detail}`);
  console.log(r.verdict === "witnessed" ? "WITNESSED" : r.verdict === "conflict" ? "CONFLICT" : "NOT WITNESSED (yet)");
  process.exit(r.verdict === "witnessed" ? 0 : r.verdict === "conflict" ? 1 : 3);
} else if (cmd === "log-key") {
  const out = opt("--out");
  if (!out) usage();
  try { console.log(`wrote the head-log key to ${resolve(out!)} (mode 0600). Its vkey (public; each witness's WITNESS_LOG_VKEYS, and PURSER_HEAD_LOG_VKEY for verifiers):\n${generateLogKey(root, out!, origin)}`); } catch (e) { fail(e); }
} else if (cmd === "log-pq-key") {
  const out = opt("--out");
  if (!out) usage();
  try { console.log(`wrote the head log's second key to ${resolve(out!)} (mode 0600; ML-DSA-87, made apart from the first). Its vkey (public; PURSER_HEAD_LOG_PQ_VKEY for verifiers):\n${generateLogPqKey(root, out!, origin)}`); } catch (e) { fail(e); }
} else if (cmd === "log-vkey") {
  try {
    const key = loadLogKey(root), pq = loadLogPqKey(root, key);
    console.log([formatVkey(logVkey(origin, key)), ...(pq ? [formatVkey(logPqVkey(origin, pq))] : [])].join("\n"));
  } catch (e) { fail(e); }
} else if (cmd === "list-sign") {
  // The owner's tool: one more version of the witness list, signed by the keys given (each an Ed25519 private key PEM,
  // named as the version before pins it: the file's name without .pem), appended to the chain file.
  const chainFile = opt("--chain"), docFile = opt("--doc"), keys = many("--key");
  if (!chainFile || !docFile || !keys.length) usage();
  try {
    const chain = existsSync(resolve(chainFile!)) ? witnessChainSchema.parse(JSON.parse(readFileSync(resolve(chainFile!), "utf8"))).chain : [];
    const doc = witnessListDocSchema.parse(JSON.parse(readFileSync(resolve(docFile!), "utf8")));
    const signers = keys.map((k) => { const key = createPrivateKey(readFileSync(resolve(k), "utf8")); return { name: basename(k).replace(/\.pem$/, ""), key }; });
    const next = [...chain, signWitnessList(doc, signers)];
    const genesis = env.PURSER_WITNESS_GENESIS ?? (doc.version === 1 ? witnessListHash(doc) : "");
    const check = verifyWitnessChain({ chain: next }, genesis);
    if (!check.ok) fail(new Error(`not appended: ${check.problems.join("; ")}`));
    writeFileSync(resolve(chainFile!), `${JSON.stringify({ chain: next }, null, 2)}\n`);
    console.log(`appended version ${doc.version} (${witnessListHash(doc)})${doc.version === 1 ? ": pin this hash as PURSER_WITNESS_GENESIS where the witness command runs" : ""}`);
  } catch (e) { fail(e); }
} else usage();
