// npm run hqc-kat -- <hqc-1 .rsp> <hqc-3 .rsp> <hqc-5 .rsp>: turns the HQC team's official known-answer files for the
// HQC specification v5.1 (the reference implementation, gitlab.com/pqc-hqc/hqc, tag v5.1.0 = commit 06567ccb of
// 26 October 2026, kats/ref/hqc-N/PQCkemKAT_32.rsp) into the committed fixture test/fixtures/hqc/kat-v5.1.json. Each
// file is checked against its SHA-256 first (the same three files sit under kats/x86_64/avx256/, identical; building
// the reference at that tag and running its test_kat_hqc_N regenerates them byte for byte, checked on 4 Dec 2026). Per
// count the fixture keeps the seed, SHA-256 of pk and ct, and sk (32 bytes: seed_kem) and ss in full, so
// test/hqc.test.ts replays all 100 counts per parameter set through the NIST KAT DRBG and compares every byte.
// Offline: a person downloads the files (the URLs below); this script reads them and writes the fixture.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

export const COMMIT = "06567ccbad10580d78dd7863b15d23f41076d57f";
const FILES = {
  "HQC-1": { id: "hqc-128-v5.1", path: "kats/ref/hqc-1/PQCkemKAT_32.rsp", sha256: "c3f6ce304a00685e3aa356ef7cd81dbb35d985a1ff7123610bed9582e3638c1e" },
  "HQC-3": { id: "hqc-192-v5.1", path: "kats/ref/hqc-3/PQCkemKAT_32.rsp", sha256: "7dcb2b670d1e108c0d7dc0c88b466c63c121de5ac4f96fd2e868c7040065a4ff" },
  "HQC-5": { id: "hqc-256-v5.1", path: "kats/ref/hqc-5/PQCkemKAT_32.rsp", sha256: "e5066df4ec3dbe012d60a4a66ce5e0c2f1996d11af8a8eb66333f15b51095edb" },
} as const;
export const FIXTURE = "test/fixtures/hqc/kat-v5.1.json";

const sha = (b: string | Buffer) => createHash("sha256").update(b).digest("hex");

function parse(text: string, header: string) {
  if (!text.startsWith(`# ${header}\n`)) throw new Error(`not the ${header} KAT file`);
  return text.split(/\n\n+/).slice(1).filter((b) => b.trim()).map((block) => {
    const r: Record<string, string> = {};
    for (const line of block.split("\n")) { const m = /^(\w+) = ([0-9A-Fa-f]*)$/.exec(line.trim()); if (m) r[m[1]!] = m[2]!.toLowerCase(); }
    for (const k of ["count", "seed", "pk", "sk", "ct", "ss"]) if (r[k] === undefined) throw new Error(`${header}: a record without ${k}`);
    return { count: Number(r.count), seed: r.seed!, pk_sha256: sha(Buffer.from(r.pk!, "hex")), sk: r.sk!, ct_sha256: sha(Buffer.from(r.ct!, "hex")), ss: r.ss! };
  });
}

function main(paths: string[]): void {
  const entries = Object.entries(FILES);
  if (paths.length !== entries.length) throw new Error(`give the ${entries.map(([, f]) => f.path).join(", ")} files, in that order`);
  const sets = entries.map(([param, f], i) => {
    const raw = readFileSync(resolve(paths[i]!));
    if (sha(raw) !== f.sha256) throw new Error(`${paths[i]} is not ${f.path} at ${COMMIT.slice(0, 8)} (SHA-256 differs)`);
    const records = parse(raw.toString("utf8"), param);
    if (records.length !== 100 || records.some((r, j) => r.count !== j)) throw new Error(`${f.path}: expected counts 0..99`);
    return { parameter_set: param, id: f.id, file: f.path, url: `https://gitlab.com/pqc-hqc/hqc/-/raw/${COMMIT}/${f.path}`, file_sha256: f.sha256, records };
  });
  const out = {
    source: "gitlab.com/pqc-hqc/hqc (the HQC team's reference implementation, tag v5.1.0; HQC specification v5.1, 2026-11-09)",
    commit: COMMIT,
    fetched: "2026-12-04",
    note: "NIST PQC KAT format: seed feeds the AES-256 CTR-DRBG of lib/nist-rng/rng.c; key generation draws seed_kem (32 bytes, which is sk), encapsulation m (k bytes) then salt (16 bytes), each its own randombytes() call. pk and ct as SHA-256 of their bytes; sk and ss in full; hex",
    sets,
  };
  writeFileSync(FIXTURE, `${JSON.stringify(out, null, 1)}\n`);
  console.log(`hqc-kat: wrote ${FIXTURE}: ${sets.map((s) => `${s.parameter_set} ${s.records.length}`).join(", ")}`);
}

if (process.argv[1]?.endsWith("hqc-kat.ts")) main(process.argv.slice(2));
