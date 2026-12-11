// The official post-quantum test vectors (docs/security/pq-assurance.md): how one case of NIST's ACVP (FIPS 204 ML-DSA,
// FIPS 205 SLH-DSA) or C2SP Wycheproof (ML-DSA) is run against @noble/post-quantum, the library Purser signs and
// verifies with. One function per kind of case, each returning whether the library gave exactly the expected bytes or
// verdict; test/pq-vectors.test.ts runs every committed case (test/fixtures/pq-vectors/) through them, and
// scripts/pq-vectors-fetch.ts --all runs every case of the full source files.
//
// The vectors are data: each field is read as a hex string of the length its kind allows, nothing in them is run. The
// prehash variants (HashML-DSA, HashSLH-DSA) hash with node:crypto under the hash's NIST OID, so the digest is
// OpenSSL's, not noble's own.

import { createHash } from "node:crypto";
import { ml_dsa44, ml_dsa65, ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import * as slh from "@noble/post-quantum/slh-dsa.js";
import { ml_kem1024, ml_kem512, ml_kem768 } from "@noble/post-quantum/ml-kem.js";

type MlDsa = typeof ml_dsa65;
type SlhDsa = typeof slh.slh_dsa_sha2_192s;
type PrehashFn = Parameters<MlDsa["prehash"]>[0];

export const ML_DSA: Readonly<Record<string, MlDsa>> = { "ML-DSA-44": ml_dsa44, "ML-DSA-65": ml_dsa65, "ML-DSA-87": ml_dsa87 };
/** FIPS 203's three parameter sets; ML-KEM-1024 is the one CNSA 2.0 asks for (X-PLAN-022). */
export const ML_KEM: Readonly<Record<string, typeof ml_kem768>> = { "ML-KEM-512": ml_kem512, "ML-KEM-768": ml_kem768, "ML-KEM-1024": ml_kem1024 };

/** FIPS 205's twelve parameter sets (ACVP names) and noble's object for each. */
export const SLH_DSA: Readonly<Record<string, SlhDsa>> = {
  "SLH-DSA-SHA2-128s": slh.slh_dsa_sha2_128s, "SLH-DSA-SHA2-128f": slh.slh_dsa_sha2_128f,
  "SLH-DSA-SHA2-192s": slh.slh_dsa_sha2_192s, "SLH-DSA-SHA2-192f": slh.slh_dsa_sha2_192f,
  "SLH-DSA-SHA2-256s": slh.slh_dsa_sha2_256s, "SLH-DSA-SHA2-256f": slh.slh_dsa_sha2_256f,
  "SLH-DSA-SHAKE-128s": slh.slh_dsa_shake_128s, "SLH-DSA-SHAKE-128f": slh.slh_dsa_shake_128f,
  "SLH-DSA-SHAKE-192s": slh.slh_dsa_shake_192s, "SLH-DSA-SHAKE-192f": slh.slh_dsa_shake_192f,
  "SLH-DSA-SHAKE-256s": slh.slh_dsa_shake_256s, "SLH-DSA-SHAKE-256f": slh.slh_dsa_shake_256f,
};

/** A hash for the prehash variants: node:crypto's, with its NIST OID (2.16.840.1.101.3.4.2.x) and the length FIPS 204/205 fix. */
function nodeHash(alg: string, outputLen: number, blockLen: number, oidLast: number): PrehashFn {
  const xof = alg.startsWith("shake");
  const create = () => {
    const h = createHash(alg, xof ? { outputLength: outputLen } : undefined);
    const self = {
      outputLen, blockLen,
      update(d: Uint8Array) { h.update(d); return self; },
      digest: () => new Uint8Array(h.digest()),
      digestInto(out: Uint8Array) { out.set(self.digest()); },
      destroy() { /* nothing held */ },
    };
    return self;
  };
  const fn = (msg: Uint8Array) => create().update(msg).digest();
  return Object.assign(fn, { outputLen, blockLen, create, oid: Uint8Array.of(0x06, 0x09, 0x60, 0x86, 0x48, 0x01, 0x65, 0x03, 0x04, 0x02, oidLast) }) as unknown as PrehashFn;
}

/** ACVP's hash names → the hash (FIPS 204 section 5.4 and FIPS 205 section 10.2: SHAKE128 256 bits, SHAKE256 512 bits). */
export const PREHASH: Readonly<Record<string, PrehashFn>> = {
  "SHA2-256": nodeHash("sha256", 32, 64, 1), "SHA2-384": nodeHash("sha384", 48, 128, 2), "SHA2-512": nodeHash("sha512", 64, 128, 3),
  "SHA2-224": nodeHash("sha224", 28, 64, 4), "SHA2-512/224": nodeHash("sha512-224", 28, 128, 5), "SHA2-512/256": nodeHash("sha512-256", 32, 128, 6),
  "SHA3-224": nodeHash("sha3-224", 28, 144, 7), "SHA3-256": nodeHash("sha3-256", 32, 136, 8), "SHA3-384": nodeHash("sha3-384", 48, 104, 9),
  "SHA3-512": nodeHash("sha3-512", 64, 72, 10), "SHAKE-128": nodeHash("shake128", 32, 168, 11), "SHAKE-256": nodeHash("shake256", 64, 136, 12),
};

const HEX = /^(?:[0-9a-fA-F]{2})*$/;
/** A hex field of a vector, as bytes; anything else is refused (the vectors are data). */
export function hex(s: unknown, what = "field"): Uint8Array {
  if (typeof s !== "string" || !HEX.test(s) || s.length > 400_000) throw new Error(`${what} is not a hex string`);
  return new Uint8Array(Buffer.from(s, "hex"));
}
const same = (a: Uint8Array, b: string) => Buffer.from(a).toString("hex") === b.toLowerCase();

/**
 * One case's outcome: pass, and when not, why; threw when the library threw (a rejection, for an invalid case); policy
 * when the case uses a HashML-DSA / HashSLH-DSA prehash weaker than the parameter set and noble refused it, as it does
 * by design (below), instead of producing the vector's bytes.
 */
export interface Outcome { pass: boolean; why?: string; threw?: boolean; policy?: string }
const ok: Outcome = { pass: true };
const fail = (why: string): Outcome => ({ pass: false, why });

/** The parameter set's security strength in bits (FIPS 204 Table 1 categories 2/3/5 → 128/192/256; FIPS 205 n×8). */
const STRENGTH: Readonly<Record<string, number>> = { "ML-DSA-44": 128, "ML-DSA-65": 192, "ML-DSA-87": 256 };
const strengthOf = (parameterSet: string) => STRENGTH[parameterSet] ?? Number(/-(128|192|256)[sf]$/.exec(parameterSet)?.[1] ?? 0);

/**
 * noble refuses a prehash whose collision resistance (half its output, in bits) is below the parameter set's strength
 * (its reading of FIPS 204 section 5.4.1 and FIPS 205 section 10.2.2: SHA2-224 under ML-DSA-44, SHA2-256 under
 * ML-DSA-65, ...). ACVP tests every approved hash with every parameter set, so those cases are refusals here; Purser
 * never uses a prehash variant. Runs the case when the hash is strong enough; otherwise expects exactly that refusal.
 */
function prehashCase(parameterSet: string, hashAlg: unknown, run: () => Outcome): Outcome {
  const h = lib(PREHASH, hashAlg) as unknown as { outputLen: number };
  if ((h.outputLen * 8) / 2 >= strengthOf(parameterSet)) return run();
  try {
    run();
  } catch (e) {
    const m = (e as Error).message;
    return /security strength too low/.test(m) ? { pass: true, threw: true, policy: `${String(hashAlg)} under ${parameterSet}: ${m}` } : fail(`refused for another reason: ${m}`);
  }
  return fail(`${String(hashAlg)} under ${parameterSet} was expected to be refused (prehash weaker than the parameter set)`);
}

function lib<T>(table: Readonly<Record<string, T>>, name: unknown): T {
  const l = typeof name === "string" ? table[name] : undefined;
  if (!l) throw new Error(`unknown parameter set ${String(name)}`);
  return l;
}

// ---------- ACVP (usnistgov/ACVP-Server gen-val/json-files, internalProjection.json) ----------

export interface AcvpGroup { tgId: number; testType: string; parameterSet: string; deterministic?: boolean; signatureInterface?: "external" | "internal"; preHash?: "pure" | "preHash" | "none"; externalMu?: boolean; cornerCase?: string; tests: AcvpTest[] }
export interface AcvpTest { tcId: number; [k: string]: unknown }

export function acvpMlDsaKeyGen(g: AcvpGroup, t: AcvpTest): Outcome {
  const { publicKey, secretKey } = lib(ML_DSA, g.parameterSet).keygen(hex(t.seed, "seed"));
  if (!same(publicKey, t.pk as string)) return fail("public key differs");
  return same(secretKey, t.sk as string) ? ok : fail("secret key differs");
}

/** FIPS 203 ML-KEM.KeyGen_internal(d, z): the seed is d || z. */
export function acvpMlKemKeyGen(g: AcvpGroup, t: AcvpTest): Outcome {
  const seed = new Uint8Array([...hex(t.d, "d"), ...hex(t.z, "z")]);
  const { publicKey, secretKey } = lib(ML_KEM, g.parameterSet).keygen(seed);
  if (!same(publicKey, t.ek as string)) return fail("encapsulation key differs");
  return same(secretKey, t.dk as string) ? ok : fail("decapsulation key differs");
}

/**
 * FIPS 203 encapsulation (with ACVP's m), decapsulation (the shared secret, or the implicit-rejection value for a
 * modified ciphertext: either way exactly k), and the two key checks of section 7 (an invalid key is refused).
 */
export function acvpMlKemEncapDecap(g: AcvpGroup & { function?: string }, t: AcvpTest): Outcome {
  const l = lib(ML_KEM, g.parameterSet);
  switch (g.function) {
    case "encapsulation": {
      const { cipherText, sharedSecret } = l.encapsulate(hex(t.ek, "ek"), hex(t.m, "m"));
      if (!same(cipherText, t.c as string)) return fail("ciphertext differs");
      return same(sharedSecret, t.k as string) ? ok : fail("shared secret differs");
    }
    case "decapsulation":
      return same(l.decapsulate(hex(t.c, "c"), hex(t.dk, "dk")), t.k as string) ? ok : fail("shared secret differs");
    case "encapsulationKeyCheck":
    case "decapsulationKeyCheck": {
      let refused = false;
      try {
        if (g.function === "encapsulationKeyCheck") l.encapsulate(hex(t.ek, "ek"), new Uint8Array(32));
        else l.decapsulate(new Uint8Array(l.lengths.cipherText!), hex(t.dk, "dk"));
      } catch { refused = true; }
      if (t.testPassed === true) return refused ? fail("a valid key was refused") : ok;
      return refused ? { pass: true, threw: true } : fail(`an invalid key was accepted (${String(t.reason)})`);
    }
    default: return fail(`unknown ML-KEM function ${String(g.function)}`);
  }
}

export function acvpMlDsaSigGen(g: AcvpGroup, t: AcvpTest): Outcome {
  const l = lib(ML_DSA, g.parameterSet);
  const extraEntropy = g.deterministic ? false : hex(t.rnd, "rnd");
  const sk = hex(t.sk, "sk");
  let sig: Uint8Array;
  if (g.signatureInterface === "internal") sig = l.internal.sign(g.externalMu ? hex(t.mu, "mu") : hex(t.message, "message"), sk, { extraEntropy, externalMu: g.externalMu === true });
  else if (g.preHash === "preHash") return prehashCase(g.parameterSet, t.hashAlg, () => same(l.prehash(lib(PREHASH, t.hashAlg)).sign(hex(t.message, "message"), sk, { context: hex(t.context, "context"), extraEntropy }), t.signature as string) ? ok : fail("signature differs"));
  else sig = l.sign(hex(t.message, "message"), sk, { context: hex(t.context, "context"), extraEntropy });
  return same(sig, t.signature as string) ? ok : fail("signature differs");
}

/** A verification's outcome against the expected verdict; a throw is a refusal (rethrown when asked, for prehashCase). */
function verdict(f: () => boolean, expected: boolean, rethrow = false): Outcome {
  let r: boolean, threw = false;
  try { r = f(); } catch (e) { if (rethrow) throw e; r = false; threw = true; }
  if (r !== true && r !== false) return fail(`verify returned ${String(r)}`);
  return r === expected ? { pass: true, ...(threw ? { threw } : {}) } : { pass: false, why: expected ? "a valid signature was refused" : "an invalid signature was accepted", ...(threw ? { threw } : {}) };
}

export function acvpMlDsaSigVer(g: AcvpGroup, t: AcvpTest): Outcome {
  const l = lib(ML_DSA, g.parameterSet);
  const sig = hex(t.signature, "signature"), pk = hex(t.pk, "pk");
  if (g.signatureInterface === "internal") {
    const m = g.externalMu ? hex(t.mu, "mu") : hex(t.message, "message");
    return verdict(() => l.internal.verify(sig, m, pk, { externalMu: g.externalMu === true }), t.testPassed === true);
  }
  const m = hex(t.message, "message"), context = hex(t.context, "context");
  if (g.preHash === "preHash") return prehashCase(g.parameterSet, t.hashAlg, () => verdict(() => l.prehash(lib(PREHASH, t.hashAlg)).verify(sig, m, pk, { context }), t.testPassed === true, true));
  return verdict(() => l.verify(sig, m, pk, { context }), t.testPassed === true);
}

export function acvpSlhDsaKeyGen(g: AcvpGroup, t: AcvpTest): Outcome {
  const seed = Buffer.concat([hex(t.skSeed, "skSeed"), hex(t.skPrf, "skPrf"), hex(t.pkSeed, "pkSeed")]);
  const { publicKey, secretKey } = lib(SLH_DSA, g.parameterSet).keygen(new Uint8Array(seed));
  if (!same(publicKey, t.pk as string)) return fail("public key differs");
  return same(secretKey, t.sk as string) ? ok : fail("secret key differs");
}

export function acvpSlhDsaSigGen(g: AcvpGroup, t: AcvpTest): Outcome {
  const l = lib(SLH_DSA, g.parameterSet);
  const extraEntropy = g.deterministic ? false : hex(t.additionalRandomness, "additionalRandomness");
  const sk = hex(t.sk, "sk"), m = hex(t.message, "message");
  let sig: Uint8Array;
  if (g.signatureInterface === "internal") sig = l.internal.sign(m, sk, { extraEntropy });
  else if (g.preHash === "preHash") return prehashCase(g.parameterSet, t.hashAlg, () => same(l.prehash(lib(PREHASH, t.hashAlg)).sign(m, sk, { context: hex(t.context, "context"), extraEntropy }), t.signature as string) ? ok : fail("signature differs"));
  else sig = l.sign(m, sk, { context: hex(t.context, "context"), extraEntropy });
  return same(sig, t.signature as string) ? ok : fail("signature differs");
}

export function acvpSlhDsaSigVer(g: AcvpGroup, t: AcvpTest): Outcome {
  const l = lib(SLH_DSA, g.parameterSet);
  const sig = hex(t.signature, "signature"), pk = hex(t.pk, "pk"), m = hex(t.message, "message");
  if (g.signatureInterface === "internal") return verdict(() => l.internal.verify(sig, m, pk), t.testPassed === true);
  const context = hex(t.context, "context");
  if (g.preHash === "preHash") return prehashCase(g.parameterSet, t.hashAlg, () => verdict(() => l.prehash(lib(PREHASH, t.hashAlg)).verify(sig, m, pk, { context }), t.testPassed === true, true));
  return verdict(() => l.verify(sig, m, pk, { context }), t.testPassed === true);
}

// ---------- Wycheproof (C2SP/wycheproof testvectors_v1, mldsa_*_test.json) ----------

export interface WyGroup { type: string; publicKey?: string; publicKeyDer?: string; privateSeed?: string; privateKey?: string; tests: WyTest[]; [k: string]: unknown }
export interface WyTest { tcId: number; comment?: string; msg?: string; mu?: string; ctx?: string; rnd?: string; sig?: string; result: "valid" | "invalid" | "acceptable"; flags?: string[] }

export function wyVerify(alg: string, g: WyGroup, t: WyTest): Outcome {
  const l = lib(ML_DSA, alg);
  return verdict(() => {
    const pk = hex(g.publicKey, "publicKey"), sig = hex(t.sig, "sig"), m = hex(t.msg, "msg");
    return t.ctx === undefined ? l.verify(sig, m, pk) : l.verify(sig, m, pk, { context: hex(t.ctx, "ctx") });
  }, t.result === "valid");
}

/** A Wycheproof signing case (seed or expanded private key): the exact signature for a valid case, a refusal for an invalid one. */
export function wySign(alg: string, g: WyGroup, t: WyTest): Outcome {
  const l = lib(ML_DSA, alg);
  let sig: Uint8Array;
  try {
    let sk: Uint8Array;
    if (g.privateSeed !== undefined) {
      const k = l.keygen(hex(g.privateSeed, "privateSeed"));
      if (g.publicKey !== undefined && !same(k.publicKey, g.publicKey)) return t.result === "valid" ? fail("public key from the seed differs") : ok;
      sk = k.secretKey;
    } else sk = hex(g.privateKey, "privateKey");
    const extraEntropy = t.rnd === undefined ? false : hex(t.rnd, "rnd");
    sig = t.mu !== undefined
      ? l.internal.sign(hex(t.mu, "mu"), sk, { externalMu: true, extraEntropy })
      : l.sign(hex(t.msg, "msg"), sk, { extraEntropy, ...(t.ctx === undefined ? {} : { context: hex(t.ctx, "ctx") }) });
  } catch (e) {
    return t.result === "valid" ? { pass: false, why: `refused: ${(e as Error).message}`, threw: true } : { pass: true, threw: true };
  }
  if (t.result !== "valid") return fail("an invalid signing case produced a signature");
  return same(sig, t.sig ?? "") ? ok : fail("signature differs");
}

// ---------- The committed fixtures ----------

/** A fixture file: where its cases came from and the selected groups, in the source's own shape. */
export interface VectorFile<G> { source: string; kind: VectorKind; parameterSet?: string; selection: string; testGroups: G[] }
export type VectorKind =
  | "acvp-ml-dsa-keygen" | "acvp-ml-dsa-siggen" | "acvp-ml-dsa-sigver"
  | "acvp-slh-dsa-keygen" | "acvp-slh-dsa-siggen" | "acvp-slh-dsa-sigver"
  | "acvp-ml-kem-keygen" | "acvp-ml-kem-encapdecap"
  | "wycheproof-ml-dsa-verify" | "wycheproof-ml-dsa-sign";

/** Runs one case of a fixture of the given kind. */
export function runCase(kind: VectorKind, parameterSet: string | undefined, g: AcvpGroup | WyGroup, t: AcvpTest | WyTest): Outcome {
  switch (kind) {
    case "acvp-ml-dsa-keygen": return acvpMlDsaKeyGen(g as AcvpGroup, t as AcvpTest);
    case "acvp-ml-dsa-siggen": return acvpMlDsaSigGen(g as AcvpGroup, t as AcvpTest);
    case "acvp-ml-dsa-sigver": return acvpMlDsaSigVer(g as AcvpGroup, t as AcvpTest);
    case "acvp-slh-dsa-keygen": return acvpSlhDsaKeyGen(g as AcvpGroup, t as AcvpTest);
    case "acvp-slh-dsa-siggen": return acvpSlhDsaSigGen(g as AcvpGroup, t as AcvpTest);
    case "acvp-slh-dsa-sigver": return acvpSlhDsaSigVer(g as AcvpGroup, t as AcvpTest);
    case "acvp-ml-kem-keygen": return acvpMlKemKeyGen(g as AcvpGroup, t as AcvpTest);
    case "acvp-ml-kem-encapdecap": return acvpMlKemEncapDecap(g as AcvpGroup, t as AcvpTest);
    case "wycheproof-ml-dsa-verify": return wyVerify(parameterSet!, g as WyGroup, t as WyTest);
    case "wycheproof-ml-dsa-sign": return wySign(parameterSet!, g as WyGroup, t as WyTest);
  }
}
