// npm run pq-zoo-kat -- fixture <MAYO_1.rsp> <Is-pkc-skc.rsp> <SQIsign_p324_3.rsp> <faest_128s.rsp> <mceliece6688128f kat_kem.rsp>
//   Turns the official known-answer files of the five experimental families (src/crypto/pqzoo/families.ts) into the
//   committed fixture test/fixtures/pqzoo/kat.json. Each file is checked against its SHA-256 first (below, with the
//   package it comes from and that package's SHA-256, as downloaded on 4 December 2026). For every count the fixture
//   keeps the seed and the shared secret in full, and SHA-256 of the message, public key, secret key and signed message
//   or ciphertext (the files are 0.8 to 21 MB of hex), so test/pq-zoo.test.ts replays them through the modules.
//   Offline: a person downloads the packages (the URLs below) and extracts the files; this reads them.
// npm run pq-zoo-kat -- check [--record]
//   Replays EVERY count of every family through the committed WebAssembly modules (key generation from the KAT seed,
//   signing or encapsulation with the KAT generator, verification or decapsulation) and prints the result and timings;
//   --record writes docs/evidence/pq-zoo-kat-<date>.json. The test suite replays all counts of the fast families and
//   the first counts of the slow ones (FAEST-128s and SQIsign sign for about a second in WebAssembly); this runs them all.
// npm run pq-zoo-kat -- bench [--record]
//   Times each module in WebAssembly on this machine (key generation from a seed, signing or encapsulation,
//   verification or decapsulation; the median of several runs) with its sizes; --record writes
//   docs/evidence/pq-zoo-bench-<date>.json.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { ZOO, LIBOQS, type ZooId } from "../src/crypto/pqzoo/families.js";
import { zooModule } from "../src/crypto/pqzoo/wasm.js";
import { NistDrbg } from "../test/fixtures/frodokem/nistDrbg.js";

export const FIXTURE = "test/fixtures/pqzoo/kat.json";
const NIST = "https://csrc.nist.gov/csrc/media/Projects/pqc-dig-sig/documents";

/** The official files, in the order the command takes them. `order` is how the .rsp's sm puts signature and message. */
export const FILES: readonly { id: ZooId; header: string; member: string; sha256: string; package: string; packageSha256: string; order?: "sig-msg" | "msg-sig" }[] = [
  { id: "mayo-1-r3", header: "MAYO-1", member: "MAYO/KAT/PQCsignKAT_24_MAYO_1.rsp", sha256: "4b25af7e1aadcf28831abe0627170b39cf45f603ced5a52ba2e0655d7e638497", package: `${NIST}/MAYO.zip`, packageSha256: "aeadab9e7a9262bf43a1b763f49043cae842bb3179fd0d7c4f067b72eeb16eeb", order: "sig-msg" },
  // UOV's KATs (1.7 GB) are not in UOV-R3.zip: its KAT/KAT_download_link.txt points to the team's UOV-KAT-round3.zip
  // (1,829,107,484 bytes, Google Drive file 1mwf6Rj2TdQmLRLj04T6MkESF_D-GwyCt); the header names the field size,
  // OV(16,160,64), which round 3 calls Is.
  { id: "uov-Is-pkc-skc-r3", header: "OV(16,160,64)-pkc-skc", member: "UOV-KAT-round3.zip: KAT/Is-pkc-skc/PQCsignKAT_32.rsp", sha256: "461679a78490f47c7b5b91024868828274946a798d55d52718166ab882155ed4", package: `${NIST}/UOV-R3.zip (KAT/KAT_download_link.txt)`, packageSha256: "13a1c0e9b3c17022c79e611f27e1210471d7ee0a65b4df6cccb872e8b115c7b9", order: "msg-sig" },
  { id: "sqisign-p324-3-r3", header: "SQIsign_p324_3", member: "SQIsign/KAT/PQCsignKAT_270_SQIsign_p324_3.rsp", sha256: "b632c926c72692f850a71b7f7bb338fb1aeee0d9f3362aa35a8ac6255ca3155b", package: `${NIST}/sqisign.zip`, packageSha256: "c2136c49a103f94b69e1a79b3385ad087184b0daee08954ad6807e860edf2261", order: "sig-msg" },
  { id: "faest-128s-r3", header: "faest_128s", member: "nist_submission_round3/KAT/faest_128s/PQCsignKAT_faest_128s.rsp", sha256: "04423aa7096a9f0fbcbbce0358508716ba8f6a53983e9623ad363abd4fbe44a7", package: `${NIST}/FAEST_round3.zip`, packageSha256: "cd3d2228db4244a825e8931daf90c1ca6f795184339358f1b32c4f14fd64bc48", order: "msg-sig" },
  { id: "classic-mceliece-6688128f-iso", header: "kem/mceliece6688128f", member: "mceliece-kat-20221023/KAT/kem/mceliece6688128f/kat_kem.rsp", sha256: "7b64c9882a00bc984e0ca9d3748d0b1bd9215d1bcf921643ee88d28d539303d8", package: "https://classic.mceliece.org/nist/mceliece-kat-20221023.tar.gz", packageSha256: "e63963668d05b78c37bf33994579a12e5792ca086d8d7f2a65df1abc3739dbc3" },
];

export interface KatRecord { count: number; seed: string; mlen?: number; msg_sha256?: string; pk_sha256: string; sk_sha256: string; sm_sha256?: string; ct_sha256?: string; ss?: string }
export interface KatSet { id: ZooId; header: string; member: string; package: string; package_sha256: string; file_sha256: string; order?: string; records: KatRecord[] }

const sha = (b: Uint8Array | string) => createHash("sha256").update(b).digest("hex");
const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");

function parse(text: string, f: (typeof FILES)[number]): KatRecord[] {
  if (!text.startsWith(`# ${f.header}\n`)) throw new Error(`${f.id}: not the ${f.header} KAT file`);
  const kem = ZOO[f.id].kind === "kem";
  return text.split(/\n\s*\n/).slice(1).filter((b) => b.trim()).map((block) => {
    const r: Record<string, string> = {};
    for (const line of block.split("\n")) { const m = /^(\w+) = ([0-9A-Fa-f]*)$/.exec(line.trim()); if (m) r[m[1]!] = m[2]!.toLowerCase(); }
    const need = kem ? ["count", "seed", "pk", "sk", "ct", "ss"] : ["count", "seed", "mlen", "msg", "pk", "sk", "smlen", "sm"];
    for (const k of need) if (r[k] === undefined) throw new Error(`${f.id}: a record without ${k}`);
    const b = (k: string) => Buffer.from(r[k]!, "hex");
    return kem
      ? { count: Number(r.count), seed: r.seed!, pk_sha256: sha(b("pk")), sk_sha256: sha(b("sk")), ct_sha256: sha(b("ct")), ss: r.ss! }
      : { count: Number(r.count), seed: r.seed!, mlen: Number(r.mlen), msg_sha256: sha(b("msg")), pk_sha256: sha(b("pk")), sk_sha256: sha(b("sk")), sm_sha256: sha(b("sm")) };
  });
}

function fixture(paths: string[]): void {
  if (paths.length !== FILES.length) throw new Error(`give the ${FILES.map((f) => f.member).join(", ")} files, in that order`);
  const sets: KatSet[] = FILES.map((f, i) => {
    const raw = readFileSync(resolve(paths[i]!));
    if (sha(raw) !== f.sha256) throw new Error(`${paths[i]} is not ${f.member} (SHA-256 ${sha(raw)}, pinned ${f.sha256})`);
    const records = parse(raw.toString("utf8"), f);
    const want = ZOO[f.id].kind === "kem" ? 10 : 100;
    if (records.length !== want || records.some((r, j) => r.count !== j)) throw new Error(`${f.id}: expected counts 0..${want - 1}`);
    return { id: f.id, header: f.header, member: f.member, package: f.package, package_sha256: f.packageSha256, file_sha256: f.sha256, ...(f.order ? { order: f.order } : {}), records };
  });
  const out = {
    source: "the official known-answer files of each submission package (NIST additional signatures round 3, September 2026; Classic McEliece round 4, 23 October 2022)",
    fetched: "2026-12-04",
    implementation: `liboqs ${LIBOQS.version} (${LIBOQS.commit}), one WebAssembly module per family (src/crypto/pqzoo/)`,
    note: "NIST PQC KAT format: the request generator (AES-256 CTR_DRBG seeded with bytes 0..47) gives each count its seed and message; key generation and signing or encapsulation draw from the same DRBG seeded with the count's seed. Hex; large values as SHA-256 of their bytes",
    sets,
  };
  writeFileSync(FIXTURE, `${JSON.stringify(out, null, 1)}\n`);
  console.log(`pq-zoo-kat: wrote ${FIXTURE}: ${sets.map((s) => `${s.id} ${s.records.length}`).join(", ")}`);
}

/** The seeds and messages of the request file, regenerated: the generator seeded with bytes 0..47. */
export function katRequests(count: number, kem: boolean): { seed: Uint8Array; msg: Uint8Array }[] {
  const drbg = new NistDrbg(Uint8Array.from({ length: 48 }, (_, i) => i));
  return Array.from({ length: count }, (_, i) => ({ seed: drbg.bytes(48), msg: kem ? new Uint8Array(0) : drbg.bytes(33 * (i + 1)) }));
}

/** One count replayed through the family's module: what it gives, hashed as the fixture keeps it. */
export function replay(set: KatSet, r: KatRecord, msg: Uint8Array): KatRecord & { verified: boolean } {
  const m = zooModule(set.id);
  const seed = new Uint8Array(Buffer.from(r.seed, "hex"));
  m.seedDrbg(seed);
  const { publicKey, secretKey } = m.keypairFromDrbg();
  if (ZOO[set.id].kind === "kem") {
    const { ciphertext, sharedSecret } = m.encaps(publicKey, "continue");
    const back = m.decaps(ciphertext, secretKey);
    return { count: r.count, seed: r.seed, pk_sha256: sha(publicKey), sk_sha256: sha(secretKey), ct_sha256: sha(ciphertext), ss: hex(sharedSecret), verified: hex(back) === hex(sharedSecret) };
  }
  const sig = m.sign(msg, secretKey, { drbg: "continue" });
  const sm = set.order === "msg-sig" ? Buffer.concat([msg, sig]) : Buffer.concat([sig, msg]);
  return { count: r.count, seed: r.seed, mlen: msg.length, msg_sha256: sha(msg), pk_sha256: sha(publicKey), sk_sha256: sha(secretKey), sm_sha256: sha(sm), verified: m.verify(msg, sig, publicKey) };
}

function check(record: boolean): void {
  const kat = JSON.parse(readFileSync(FIXTURE, "utf8")) as { sets: KatSet[] };
  const results = kat.sets.map((set) => {
    const reqs = katRequests(set.records.length, ZOO[set.id].kind === "kem");
    const t0 = performance.now();
    let pass = 0;
    const failed: number[] = [];
    for (const r of set.records) {
      const got = replay(set, r, reqs[r.count]!.msg);
      const { verified, ...rest } = got;
      if (verified && JSON.stringify(rest) === JSON.stringify(r) && reqs[r.count]!.seed.every((b, i) => b === Buffer.from(r.seed, "hex")[i])) pass++;
      else failed.push(r.count);
    }
    const ms = performance.now() - t0;
    console.log(`pq-zoo-kat: ${set.id}: ${pass}/${set.records.length} counts match ${set.member} (${(ms / set.records.length).toFixed(0)} ms per count)${failed.length ? `; FAILED ${failed.join(", ")}` : ""}`);
    return { id: set.id, file: set.member, file_sha256: set.file_sha256, counts: set.records.length, matched: pass, failed, ms_per_count: Math.round(ms / set.records.length) };
  });
  if (record) {
    const day = new Date().toISOString().slice(0, 10);
    const path = `docs/evidence/pq-zoo-kat-${day}.json`;
    writeFileSync(path, `${JSON.stringify({ schema: "purser.pq-zoo-kat/v1", date: day, node: process.version, implementation: `liboqs ${LIBOQS.version} (${LIBOQS.commit}) in WebAssembly`, modules: Object.fromEntries(kat.sets.map((s) => [s.id, ZOO[s.id].wasmSha256])), note: "each count: key generation from the KAT seed, then signing or encapsulation from the same generator, compared with the official file (pk, sk, sm or ct through SHA-256, ss in full), and the signature verified or the ciphertext decapsulated; ms per count is all of that, in WebAssembly on this machine", results }, null, 1)}\n`);
    console.log(`pq-zoo-kat: wrote ${path}`);
  }
  if (results.some((r) => r.failed.length)) process.exitCode = 1;
}

function bench(record: boolean): void {
  const median = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); return Math.round(s[Math.floor(s.length / 2)]! * 100) / 100; };
  const time = (f: () => unknown, n: number) => Array.from({ length: n }, () => { const t = performance.now(); f(); return performance.now() - t; });
  const rows = (Object.keys(ZOO) as ZooId[]).map((id) => {
    const m = zooModule(id), d = ZOO[id];
    const n = d.kind === "kem" ? 3 : id === "faest-128s-r3" || id === "sqisign-p324-3-r3" ? 5 : 15;
    const seed = new Uint8Array(48).fill(7);
    const kp = m.keypairFromSeed(seed);
    const keygen = median(time(() => m.keypairFromSeed(seed), n));
    if (d.kind === "kem") {
      const r = new Uint8Array(48).fill(9);
      const { ciphertext } = m.encaps(kp.publicKey, r);
      return { id, public_key: d.publicKey, secret_key: d.secretKey, ciphertext: d.ciphertext, keygen_ms: keygen, encaps_ms: median(time(() => m.encaps(kp.publicKey, r), n)), decaps_ms: median(time(() => m.decaps(ciphertext, kp.secretKey), n)), memory_bytes: m.memoryBytes() };
    }
    const msg = new TextEncoder().encode("purser.pq-zoo bench: a release's SHA256SUMS, 64 bytes of it ....");
    const sig = m.sign(msg, kp.secretKey);
    return { id, public_key: d.publicKey, secret_key: d.secretKey, signature: d.signature, keygen_ms: keygen, sign_ms: median(time(() => m.sign(msg, kp.secretKey), n)), verify_ms: median(time(() => m.verify(msg, sig, kp.publicKey), Math.max(n, 9))), memory_bytes: m.memoryBytes() };
  });
  for (const r of rows) console.log(`pq-zoo-kat: bench ${JSON.stringify(r)}`);
  if (record) {
    const day = new Date().toISOString().slice(0, 10);
    const path = `docs/evidence/pq-zoo-bench-${day}.json`;
    writeFileSync(path, `${JSON.stringify({ schema: "purser.pq-zoo-bench/v1", date: day, node: process.version, cpu: "the machine that ran it (a shared Linux build host, 4 cores); medians of 3 to 15 runs, wall clock, one thread", implementation: `liboqs ${LIBOQS.version} (${LIBOQS.commit}), portable C (OQS_OPT_TARGET=generic) in WebAssembly`, rows }, null, 1)}\n`);
    console.log(`pq-zoo-kat: wrote ${path}`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const [cmd, ...rest] = process.argv.slice(2);
  if (cmd === "fixture") fixture(rest);
  else if (cmd === "check") check(rest.includes("--record"));
  else if (cmd === "bench") bench(rest.includes("--record"));
  else throw new Error("pq-zoo-kat: fixture <files...> | check [--record] | bench [--record]");
}
