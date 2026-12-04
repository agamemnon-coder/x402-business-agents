// npx tsx test/fixtures/pqzoo/makeRecords.ts: writes records.json beside it, ONCE (4 December 2026), and never again
// for the same ids: records made under today's version ids (mayo-1-r3, uov-Is-pkc-skc-r3, sqisign-p324-3-r3,
// faest-128s-r3, classic-mceliece-6688128f-iso), which test/pq-zoo.test.ts verifies on every run, so that adding a
// later version of a scheme (a new id) can never leave these unverifiable. Throwaway keys from fixed public seeds
// (seedOf below, also in the test): no secret is committed, only what a verifier sees (records and public keys).
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { MERKLE_SCHEMA } from "../../../src/anchor/merkle.js";
import { sealKeysFromSeeds, sealRoot, sealTrustOf, ZOO_SEAL_SUITES } from "../../../src/anchor/rootSeal.js";
import { extraLegKeyFromSeed, signExtraLeg } from "../../../src/crypto/pqzoo/artifactLeg.js";
import { ZOO_SIG_IDS } from "../../../src/crypto/pqzoo/families.js";
import { recipientKid, sealToRecipient } from "../../../src/crypto/pqenc/envelope.js";
import { resolveSuite, SUITE_X_WING_MCELIECE } from "../../../src/crypto/pqenc/suites.js";
import { isAsyncKem } from "../../../src/crypto/pqenc/kems.js";

/** A fixed, public seed: n bytes of SHAKE256("purser.pq-zoo test seed" || tag). Test keys only. */
export const seedOf = (n: number, tag: number): Uint8Array => new Uint8Array(createHash("shake256", { outputLength: n }).update(`purser.pq-zoo test seed ${tag}`).digest());
export const SUBJECT = { schema: MERKLE_SCHEMA, root: "3f".repeat(32), count: 19 } as const;
export const RELEASE = new TextEncoder().encode("a1b2c3  purser-1.7.1.tgz\n");
export const CONTEXT = "purser.release-sha256sums/v1";
export const ARCHIVE = { tenant: "co_fixture", purpose: "invoice-archive", contentType: "text/plain" } as const;

async function main(): Promise<void> {
  const keys = await sealKeysFromSeeds({ ed25519: seedOf(32, 1), mlDsa65: seedOf(32, 2), slhDsa: seedOf(72, 3), zoo: Object.fromEntries(ZOO_SIG_IDS.map((id, i) => [id, seedOf(48, 10 + i)])) });
  const now = new Date("2026-12-04T12:00:00.000Z");
  const seals = [];
  for (const id of ZOO_SIG_IDS) seals.push(await sealRoot(SUBJECT, keys, { suite: ZOO_SEAL_SUITES[id], allowedSuites: [ZOO_SEAL_SUITES[id]], now }));
  const legs = ZOO_SIG_IDS.map((id, i) => ({ id, public_key: Buffer.from(extraLegKeyFromSeed(id, seedOf(48, 20 + i)).publicKey).toString("base64"), file: signExtraLeg(id, seedOf(48, 20 + i), CONTEXT, RELEASE, { allowed: [id] }) }));
  const suite = resolveSuite(SUITE_X_WING_MCELIECE, { allowedSuites: [SUITE_X_WING_MCELIECE] });
  if (suite.kind !== "kem" || isAsyncKem(suite.kem)) throw new Error("not a synchronous KEM suite");
  const { publicKey } = suite.kem.keygen(seedOf(suite.kem.seedBytes, 30));
  const envelope = sealToRecipient({ ...ARCHIVE, plaintext: new TextEncoder().encode("invoice archive, 2026\n"), now }, { suite: suite.id, kems: [...suite.kems], kid: recipientKid(suite.kems, publicKey), publicKey }, { allowedSuites: [SUITE_X_WING_MCELIECE] });
  const out = {
    note: "Records made on 4 December 2026 under the experimental families' first version ids, verified by test/pq-zoo.test.ts on every run. Keys from fixed public seeds (makeRecords.ts seedOf: SHAKE256 of a public label): test keys only.",
    seal_trust: sealTrustOf(keys),
    seals,
    release_legs: legs,
    mceliece_envelope: Buffer.from(envelope).toString("base64"),
  };
  writeFileSync(new URL("./records.json", import.meta.url), `${JSON.stringify(out, null, 1)}\n`);
  console.log("wrote test/fixtures/pqzoo/records.json");
}

if (process.argv[1]?.endsWith("makeRecords.ts")) await main();
