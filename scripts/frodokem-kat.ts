// npm run frodokem-kat -- <PQCkemKAT_31296_shake.rsp> <PQCkemKAT_43088_shake.rsp>: turns the official FrodoKEM
// known-answer files (github.com/microsoft/PQCrypto-LWEKE, FrodoKEM/KAT/, commit e1edeb3a of 15 Sep 2026) into the
// committed fixture test/fixtures/frodokem/kat-shake.json. Each file is checked against its SHA-256 first; for every
// count the fixture keeps the seed, SHA-256 of pk, sk and ct (12 to 17 MB of hex otherwise) and the shared secret
// itself, so test/frodokem.test.ts replays all 100 counts per parameter set and compares every byte through its hash.
// Offline: the files are downloaded by a person (the URLs below); this script reads them and writes the fixture.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const COMMIT = "e1edeb3af1fae0d5727683bd2f5465280ec2437a";
const FILES = {
  "FrodoKEM-976-SHAKE": { name: "PQCkemKAT_31296_shake.rsp", sha256: "e29858b32dbd88f926e2a45d3d464812642e1df7cd45fcf9c3db4b4c683f45f0" },
  "FrodoKEM-1344-SHAKE": { name: "PQCkemKAT_43088_shake.rsp", sha256: "05cdb3dad681f448da3b86eaa8404e6555593199b4311b6738fcfabf79f288dd" },
} as const;
export const FIXTURE = "test/fixtures/frodokem/kat-shake.json";

const sha = (b: string | Buffer) => createHash("sha256").update(b).digest("hex");

function parse(text: string, header: string) {
  if (!text.startsWith(`# ${header}\n`)) throw new Error(`not the ${header} KAT file`);
  return text.split(/\n\n+/).slice(1).filter((b) => b.trim()).map((block) => {
    const r: Record<string, string> = {};
    for (const line of block.split("\n")) { const m = /^(\w+) = ([0-9A-Fa-f]*)$/.exec(line.trim()); if (m) r[m[1]!] = m[2]!.toLowerCase(); }
    for (const k of ["count", "seed", "pk", "sk", "ct", "ss"]) if (r[k] === undefined) throw new Error(`${header}: a record without ${k}`);
    return { count: Number(r.count), seed: r.seed!, pk_sha256: sha(Buffer.from(r.pk!, "hex")), sk_sha256: sha(Buffer.from(r.sk!, "hex")), ct_sha256: sha(Buffer.from(r.ct!, "hex")), ss: r.ss! };
  });
}

function main(paths: string[]): void {
  const entries = Object.entries(FILES);
  if (paths.length !== entries.length) throw new Error(`give the ${entries.map(([, f]) => f.name).join(" and ")} files, in that order`);
  const sets = entries.map(([param, f], i) => {
    const raw = readFileSync(resolve(paths[i]!));
    if (sha(raw) !== f.sha256) throw new Error(`${paths[i]} is not ${f.name} at ${COMMIT.slice(0, 8)} (SHA-256 differs)`);
    const records = parse(raw.toString("utf8"), param);
    if (records.length !== 100 || records.some((r, j) => r.count !== j)) throw new Error(`${f.name}: expected counts 0..99`);
    return { parameter_set: param, file: f.name, url: `https://raw.githubusercontent.com/microsoft/PQCrypto-LWEKE/${COMMIT}/FrodoKEM/KAT/${f.name}`, file_sha256: f.sha256, records };
  });
  const out = {
    source: "github.com/microsoft/PQCrypto-LWEKE (the FrodoKEM team's reference implementation; ISO/IEC 18033-2:2006/Amd 2:2026 FrodoKEM)",
    commit: COMMIT,
    fetched: "2026-12-04",
    note: "NIST PQC KAT format: seed feeds the AES-256 CTR-DRBG of rng.c; key generation draws s||seedSE||z, encapsulation mu||salt, one randombytes() call each. pk, sk and ct are kept as SHA-256 of their bytes; ss in full; hex",
    sets,
  };
  writeFileSync(FIXTURE, `${JSON.stringify(out, null, 1)}\n`);
  console.log(`frodokem-kat: wrote ${FIXTURE}: ${sets.map((s) => `${s.parameter_set} ${s.records.length}`).join(", ")}`);
}

main(process.argv.slice(2));
