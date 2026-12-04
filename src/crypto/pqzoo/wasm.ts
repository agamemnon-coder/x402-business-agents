// The one door to the experimental families' WebAssembly modules (./families.ts; wasm/pq-zoo/zoo.c is the other side).
// Synchronous: a module is compiled once, on first use, and every call runs to completion before the next.
//
// Where it runs:
//   Node     zooModule(id) reads the module next to this file, checks its SHA-256 against ./families.ts, and compiles it.
//   Workers  a Worker cannot compile WebAssembly from bytes at run time: it imports the .wasm file as a module
//            (wrangler's default rule for *.wasm gives a WebAssembly.Module) and hands it to registerZooModule, as
//            src/crypto/libcrux/mlDsa.ts's libcruxFromModule is used. Verification needs nothing else: the module's only
//            host import that matters is randomness (crypto.getRandomValues), which verification never draws.
//
// Keys: a key pair is derived from a 48-byte seed through the NIST PQC known-answer generator (AES-256 CTR_DRBG), the
// exact procedure that made the official known-answer files, so the KAT test checks seed-to-key derivation byte for
// byte. Signing draws fresh randomness from the host (the OS CSPRNG). Every buffer that held a secret is zeroed in the
// module before it is freed (zoo_free), and copies in JavaScript are the caller's to drop.

import { ZOO, type ZooId } from "./families.js";

/** The 48-byte seed a key is derived from (the NIST KAT DRBG's entropy input). */
export const ZOO_SEED_BYTES = 48;

interface Exports {
  memory: WebAssembly.Memory;
  _initialize(): void;
  zoo_size(i: number): number;
  zoo_alloc(n: number): number;
  zoo_free(p: number, n: number): void;
  zoo_rng_seed(p: number): void;
  zoo_rng_host(): void;
  zoo_keypair(pk: number, sk: number): number;
  zoo_sign?(sig: number, siglenOut: number, msg: number, mlen: number, sk: number): number;
  zoo_verify?(msg: number, mlen: number, sig: number, siglen: number, pk: number): number;
  zoo_encaps?(ct: number, ss: number, pk: number): number;
  zoo_decaps?(ss: number, ct: number, sk: number): number;
}

export class ZooError extends Error {
  constructor(message: string) { super(message); this.name = "ZooError"; }
}

export interface ZooSizes { publicKey: number; secretKey: number; third: number; sharedSecret: number; kind: "signature" | "kem" }

/** One instantiated module: the raw operations, each with its randomness stated. */
export interface ZooInstance {
  readonly id: ZooId;
  readonly sizes: ZooSizes;
  /** A key pair from a 48-byte seed (deterministic: the NIST KAT DRBG seeded with it). */
  keypairFromSeed(seed: Uint8Array): { publicKey: Uint8Array; secretKey: Uint8Array };
  /** A signature with the host's randomness; `drbg: "continue"` (the KAT test only) draws from the DRBG seeded last. */
  sign(message: Uint8Array, secretKey: Uint8Array, o?: { drbg?: "continue" }): Uint8Array;
  verify(message: Uint8Array, signature: Uint8Array, publicKey: Uint8Array): boolean;
  /** Encapsulation with randomness from the KAT DRBG seeded with `seed` (48 bytes), or continuing the last keypair's. */
  encaps(publicKey: Uint8Array, seed: Uint8Array | "continue"): { ciphertext: Uint8Array; sharedSecret: Uint8Array };
  decaps(ciphertext: Uint8Array, secretKey: Uint8Array): Uint8Array;
  /** The KAT procedure: seed the DRBG once, then keypair (and sign or encapsulate) continue from it. */
  seedDrbg(seed: Uint8Array): void;
  keypairFromDrbg(): { publicKey: Uint8Array; secretKey: Uint8Array };
  /** The module's linear memory now, in bytes (it grows on demand and never shrinks). */
  memoryBytes(): number;
}

const MAX_CHUNK = 65_536;
function hostRandom(memory: () => WebAssembly.Memory) {
  return (ptr: number, len: number): void => {
    const view = new Uint8Array(memory().buffer, ptr, len);
    for (let off = 0; off < len; off += MAX_CHUNK) crypto.getRandomValues(view.subarray(off, Math.min(len, off + MAX_CHUNK)));
  };
}

/** The WASI functions liboqs's libc can reach (an error message, an abort): none does anything but refuse. */
function wasiStubs(memory: () => WebAssembly.Memory) {
  const EBADF = 8;
  return {
    fd_write: (_fd: number, _iov: number, _n: number, nwritten: number) => { new DataView(memory().buffer).setUint32(nwritten, 0, true); return EBADF; },
    fd_close: () => EBADF,
    fd_seek: () => EBADF,
    fd_fdstat_get: () => EBADF,
    proc_exit: (code: number) => { throw new ZooError(`the module aborted (exit ${code})`); },
    random_get: (ptr: number, len: number) => { hostRandom(memory)(ptr, len); return 0; },
  };
}

/** A module (compiled) as an instance of the family `id`; its sizes must be the table's. */
export function zooFromModule(id: ZooId, mod: WebAssembly.Module): ZooInstance {
  const ref: { x?: Exports } = {};
  const memory = () => ref.x!.memory;
  const inst = new WebAssembly.Instance(mod, { purser: { random: hostRandom(memory) }, wasi_snapshot_preview1: wasiStubs(memory) });
  const x = inst.exports as unknown as Exports;
  ref.x = x;
  x._initialize();
  x.zoo_rng_host();
  const def = ZOO[id];
  const sizes: ZooSizes = { publicKey: x.zoo_size(0), secretKey: x.zoo_size(1), third: x.zoo_size(2), sharedSecret: x.zoo_size(3), kind: x.zoo_size(4) === 1 ? "signature" : "kem" };
  const want = { publicKey: def.publicKey, secretKey: def.secretKey, third: def.signature ?? def.ciphertext ?? 0, sharedSecret: def.sharedSecret ?? 0, kind: def.kind };
  if (JSON.stringify(sizes) !== JSON.stringify(want)) throw new ZooError(`${id}: the module's sizes ${JSON.stringify(sizes)} are not ${JSON.stringify(want)}`);

  const alloc = (n: number): number => { const p = x.zoo_alloc(n); if (!p) throw new ZooError(`${id}: out of memory (${n} bytes)`); return p; };
  const put = (b: Uint8Array): number => { const p = alloc(b.length); new Uint8Array(x.memory.buffer, p, b.length).set(b); return p; };
  const get = (p: number, n: number): Uint8Array => new Uint8Array(x.memory.buffer, p, n).slice();
  /** Runs f with buffers it allocates, freeing (and zeroing) every one afterwards, whatever happens. */
  const scoped = <T>(f: (a: (n: number) => number, p: (b: Uint8Array) => number) => T): T => {
    const held: [number, number][] = [];
    try { return f((n) => { const q = alloc(n); held.push([q, n]); return q; }, (b) => { const q = put(b); held.push([q, b.length]); return q; }); }
    finally { for (const [q, n] of held) x.zoo_free(q, n); }
  };
  const need = (what: string, b: Uint8Array, n: number) => { if (!(b instanceof Uint8Array) || b.length !== n) throw new ZooError(`${id}: ${what} is ${b?.length ?? "no"} bytes, not ${n}`); };
  const seedDrbg = (seed: Uint8Array) => { need("a seed", seed, ZOO_SEED_BYTES); scoped((_a, p) => x.zoo_rng_seed(p(seed))); };
  const keypairNow = () => scoped((a) => {
    const pk = a(sizes.publicKey), sk = a(sizes.secretKey);
    if (x.zoo_keypair(pk, sk) !== 0) throw new ZooError(`${id}: key generation failed`);
    return { publicKey: get(pk, sizes.publicKey), secretKey: get(sk, sizes.secretKey) };
  });

  return {
    id, sizes,
    memoryBytes: () => x.memory.buffer.byteLength,
    seedDrbg,
    keypairFromDrbg: keypairNow,
    keypairFromSeed(seed) {
      seedDrbg(seed);
      try { return keypairNow(); } finally { x.zoo_rng_host(); }
    },
    sign(message, secretKey, o = {}) {
      if (sizes.kind !== "signature" || !x.zoo_sign) throw new ZooError(`${id} is not a signature scheme`);
      need("the secret key", secretKey, sizes.secretKey);
      if (o.drbg !== "continue") x.zoo_rng_host(); // never a KAT generator's state left from an earlier call
      try {
        return scoped((a, p) => {
          const sig = a(sizes.third), len = a(4), msg = p(message), sk = p(secretKey);
          if (x.zoo_sign!(sig, len, msg, message.length, sk) !== 0) throw new ZooError(`${id}: signing failed`);
          const n = new DataView(x.memory.buffer).getUint32(len, true);
          if (n > sizes.third) throw new ZooError(`${id}: a ${n}-byte signature`);
          return get(sig, n);
        });
      } finally { if (o.drbg !== "continue") x.zoo_rng_host(); }
    },
    verify(message, signature, publicKey) {
      if (sizes.kind !== "signature" || !x.zoo_verify) return false;
      if (publicKey.length !== sizes.publicKey || signature.length === 0 || signature.length > sizes.third) return false;
      return scoped((_a, p) => x.zoo_verify!(p(message), message.length, p(signature), signature.length, p(publicKey)) === 0);
    },
    encaps(publicKey, seed) {
      if (sizes.kind !== "kem" || !x.zoo_encaps) throw new ZooError(`${id} is not a KEM`);
      need("the public key", publicKey, sizes.publicKey);
      if (seed !== "continue") seedDrbg(seed);
      try {
        return scoped((a, p) => {
          const ct = a(sizes.third), ss = a(sizes.sharedSecret), pk = p(publicKey);
          if (x.zoo_encaps!(ct, ss, pk) !== 0) throw new ZooError(`${id}: encapsulation failed`);
          return { ciphertext: get(ct, sizes.third), sharedSecret: get(ss, sizes.sharedSecret) };
        });
      } finally { x.zoo_rng_host(); }
    },
    decaps(ciphertext, secretKey) {
      if (sizes.kind !== "kem" || !x.zoo_decaps) throw new ZooError(`${id} is not a KEM`);
      need("the ciphertext", ciphertext, sizes.third);
      need("the secret key", secretKey, sizes.secretKey);
      return scoped((a, p) => {
        const ss = a(sizes.sharedSecret), ct = p(ciphertext), sk = p(secretKey);
        if (x.zoo_decaps!(ss, ct, sk) !== 0) throw new ZooError(`${id}: decapsulation failed`);
        return get(ss, sizes.sharedSecret);
      });
    },
  };
}

const registered = new Map<ZooId, WebAssembly.Module>();
const instances = new Map<ZooId, ZooInstance>();

/** Workers: hand in the module wrangler imported (a WebAssembly.Module); Node reads its own. */
export function registerZooModule(id: ZooId, mod: WebAssembly.Module): void {
  registered.set(id, mod);
  instances.delete(id);
}

/** The module's bytes, read next to this file (Node), refused unless their SHA-256 is the table's. */
export function zooModuleBytes(id: ZooId): Uint8Array {
  const p = (globalThis as { process?: { getBuiltinModule?: (id: string) => unknown } }).process;
  const fs = p?.getBuiltinModule?.("node:fs") as { readFileSync(path: URL): Uint8Array } | undefined;
  const nodeCrypto = p?.getBuiltinModule?.("node:crypto") as { createHash(alg: string): { update(b: Uint8Array): { digest(enc: "hex"): string } } } | undefined;
  if (!fs || !nodeCrypto) throw new ZooError(`${id}: this runtime cannot read the module; register it (registerZooModule)`);
  const bytes = fs.readFileSync(new URL(`./${ZOO[id].wasm}`, import.meta.url));
  const sum = nodeCrypto.createHash("sha256").update(bytes).digest("hex");
  if (sum !== ZOO[id].wasmSha256) throw new ZooError(`${id}: ${ZOO[id].wasm} has SHA-256 ${sum}, not the pinned ${ZOO[id].wasmSha256} (src/crypto/pqzoo/families.ts): refused`);
  return bytes;
}

/** The family's instance, compiled on first use. A call that traps drops it, so the next use starts clean. */
export function zooModule(id: ZooId): ZooInstance {
  const have = instances.get(id);
  if (have) return have;
  const mod = registered.get(id) ?? new WebAssembly.Module(zooModuleBytes(id) as Uint8Array<ArrayBuffer>);
  const inst = guard(id, zooFromModule(id, mod));
  instances.set(id, inst);
  return inst;
}

function guard(id: ZooId, inst: ZooInstance): ZooInstance {
  const wrap = <A extends unknown[], R>(f: (...a: A) => R) => (...a: A): R => {
    try { return f(...a); } catch (e) { if (!(e instanceof ZooError)) instances.delete(id); throw e; }
  };
  return {
    id: inst.id, sizes: inst.sizes, memoryBytes: inst.memoryBytes,
    keypairFromSeed: wrap(inst.keypairFromSeed), sign: wrap(inst.sign), verify: wrap(inst.verify), encaps: wrap(inst.encaps),
    decaps: wrap(inst.decaps), seedDrbg: wrap(inst.seedDrbg), keypairFromDrbg: wrap(inst.keypairFromDrbg),
  };
}
