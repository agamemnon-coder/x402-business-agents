// Classic McEliece mceliece6688128f (ISO/IEC 18033-2:2006/Amd 2:2026), EXPERIMENTAL and off by default, as the second
// leg of the archive suite purser.pqenc/x-wing+classic-mceliece-6688128f-iso-aes256gcm/v1 (./suites.ts): X-Wing AND
// Classic McEliece through combineFamilies (./kems.ts), so an archive stays secret while module lattices (ML-KEM-768)
// OR binary Goppa codes OR X25519 hold. Never instead of X-Wing: it is always the second leg.
//
// Why it is here at all: the owner decided (4 Dec 2026) to have every post-quantum family as an extra leg. The BSI's
// note of 29 September 2026 advises against Classic McEliece in new developments after structural cryptanalysis of
// Goppa codes (key recovery estimated at 2^99 to 2^102 for the sets TR-02102-1 recommends, not yet peer reviewed, no
// practical attack) and limits its recommendation to hybrid use; the owner treats that as advice, not a rule for this
// company, and uses it only hybrid, behind the switch (docs/security/post-quantum.md, "Classic McEliece").
//
// Why mceliece6688128f: the ISO standard does not include mceliece348864 (only 460896 and up; classic.mceliece.org/
// iso.html), the team recommends the mceliece6* sizes for long-term security (ibid.), and the structural attacks of
// 2024 to 2026 cost more the larger the code, so an archive leg takes the margin; "f" for its faster key generation
// (the same keys' distribution, the same KATs' procedure). Category 5; X-Wing beside it is category 3.
//
// Sizes: public key 1,044,992 bytes, secret key 13,932, ciphertext 208, shared secret 32 (the team's api.h; liboqs).
// The public key lives only in the recipient's key files (keys.ts: recipient.pub, about 1.4 MB as base64url JSON, and
// recipient.key), on the machines that seal and open archives: never in Purser Cloud, a request or an envelope (an
// envelope carries only the 208-byte ciphertext and SHA-256 of the key, inside the HPKE info).
//
// Implementation: liboqs 0.17.0-rc1 in WebAssembly (src/crypto/pqzoo/), held to all 10 counts of the official KAT file
// (mceliece-kat-20221023, kem/mceliece6688128f). Key generation is derived from a 48-byte seed through the NIST KAT
// generator, the procedure that made the KAT file; encapsulation's randomness is 48 bytes from the caller (the OS
// CSPRNG, src/crypto/random.ts) through the same generator. Decapsulation is the team's (implicit rejection).

import { ZOO } from "../pqzoo/families.js";
import { ZOO_SEED_BYTES, zooModule } from "../pqzoo/wasm.js";
import type { Kem } from "./kems.js";

const ID = "classic-mceliece-6688128f-iso" as const;
const def = ZOO[ID];

export const CLASSIC_MCELIECE_6688128F: Kem = {
  id: ID,
  families: ["code-based (binary Goppa codes, Classic McEliece mceliece6688128f)"],
  publicKeyBytes: def.publicKey,
  secretKeyBytes: def.secretKey,
  encBytes: def.ciphertext!,
  seedBytes: ZOO_SEED_BYTES,
  encapRandomBytes: ZOO_SEED_BYTES,
  keygen(seed) { return zooModule(ID).keypairFromSeed(seed); },
  encap(publicKey, randomness) {
    const { ciphertext, sharedSecret } = zooModule(ID).encaps(publicKey, randomness);
    return { enc: ciphertext, sharedSecret };
  },
  decap(enc, secretKey) { return zooModule(ID).decaps(enc, secretKey); },
};
