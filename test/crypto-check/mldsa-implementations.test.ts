// Every ML-DSA-87 (FIPS 204) in this repository gives the same answers. An approval's post-quantum half is made in one
// place (the browser's worker, the Purser Key) and checked in others (the engine, the execution guard, a relying party
// with packages/pq-webauthn, /verify in the browser), by different libraries; a signature one of them takes and another
// refuses is an approval that is lost, or one that should not count. Held here, each through the function the product
// calls:
//   noble          @noble/post-quantum, the engine's library
//   passkey check  src/passkey/mlDsa.ts mlDsaVerifies, the execution guard's (noble and OpenSSL must both accept)
//   worker         the browser worker exactly as it is shipped (cloud/src/pqWorker.gen.ts), its "verify"
//   pq-webauthn    packages/pq-webauthn verifySignature
//   libcrux wasm   src/crypto/libcrux (Rust, WebAssembly)
//   OpenSSL        node:crypto of the Node that runs this; it signs too from Node 24
//   Purser Key     hardware/purser-key/firmware/purser-key-core (libcrux, Rust), when its test binary is built:
//                    cd hardware/purser-key/firmware
//                    cargo test --locked -p purser-key-core --features ml-dsa-87 --test mldsa_vectors
//                  (PURSER_KEY_MLDSA_BIN names a binary built elsewhere); without it, its tests are skipped by name.
// Official vectors (NIST ACVP, C2SP Wycheproof, test/fixtures/pq-vectors) first, then keys, messages and signatures of
// our own: each signer's signature through every verifier, and signatures altered in the ways FIPS 204 must refuse.
// Breaks if: an implementation gives a vector another verdict; two of them disagree on any signature; a seed gives two
// public keys, or the device's signature differs from noble's for the same randomness; the browser signs without fresh
// randomness, gives out its seed, or makes a wrapping key that can be exported.
import { spawnSync } from "node:child_process";
import { createHash, createPrivateKey, createPublicKey, sign as nodeSign, verify as nodeVerify } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PQ_WORKER_JS } from "../../cloud/src/pqWorker.gen.js";
import { ML_DSA as COSE_ML_DSA } from "../../packages/pq-webauthn/src/cose.js";
import { verifySignature } from "../../packages/pq-webauthn/src/signature.js";
import { hex, PREHASH, type AcvpGroup, type VectorFile, type WyGroup } from "../../scripts/pq-vectors.js";
import { loadLibcruxNode } from "../../src/crypto/libcrux/mlDsa.js";
import { mlDsaSpkiDer } from "../../src/crypto/pqVerify.js";
import { loadPasskeyMlDsa, ML_DSA_COSE, mlDsaVerifies } from "../../src/passkey/mlDsa.js";
import type { LegRecord } from "../../src/passkey/pqClient.js";
import type { handle as Handle } from "../../src/passkey/pqWorker.js";

const ROOT = resolve(import.meta.dirname, "../..");
const NONE = new Uint8Array(0), ZERO = new Uint8Array(32);
const H = (b: Uint8Array) => Buffer.from(b).toString("hex");
const fixture = (id: string) => JSON.parse(readFileSync(join(ROOT, `test/fixtures/pq-vectors/${id}.json`), "utf8")) as VectorFile<AcvpGroup & WyGroup>;
/** Reproducible bytes: the same keys and messages on every run. */
let counter = 0;
const bytes = (n: number) => new Uint8Array(createHash("shake256", { outputLength: n }).update(`mldsa-implementations ${counter++}`).digest());

// --- The implementations --------------------------------------------------------------------------------------------
type Verify = (pk: Uint8Array, msg: Uint8Array, sig: Uint8Array, ctx: Uint8Array) => boolean | Promise<boolean>;
interface Verifier { name: string; /** Takes a FIPS 204 context; the others check the empty one only, as WebAuthn asks. */ context: boolean; verify: Verify }
const no = (f: () => boolean): boolean => { try { return f(); } catch { return false; } }; // a throw is a refusal

const worker = ((await import(`data:text/javascript;base64,${Buffer.from(PQ_WORKER_JS).toString("base64")}`)) as { handle: typeof Handle }).handle;
const libcrux = (await loadLibcruxNode()).forLevel(87);
await loadPasskeyMlDsa();
const params = ML_DSA_COSE[-50]!;
const openssl = (pk: Uint8Array) => createPublicKey({ key: Buffer.from(mlDsaSpkiDer(87, pk)), format: "der", type: "spki" });
/** A seed as the PKCS#8 of RFC 9881 (the seed-only choice). */
const opensslKey = (seed: Uint8Array) => createPrivateKey({ key: Buffer.concat([Buffer.from("3034020100300b060960864801650304031304228020", "hex"), seed]), format: "der", type: "pkcs8" });
const node = `Node ${process.versions.node}, OpenSSL ${process.versions.openssl}`;
const opensslContext = no(() => {
  const k = ml_dsa87.keygen(ZERO), c = Uint8Array.of(1), s = ml_dsa87.sign(c, k.secretKey, { context: c });
  return nodeVerify(null, c, { key: openssl(k.publicKey), context: c } as never, s) && !nodeVerify(null, c, openssl(k.publicKey), s);
});
const opensslSigns = no(() => nodeSign(null, ZERO, opensslKey(ZERO)).length === 4627);

const VERIFIERS: Verifier[] = [
  { name: "noble", context: true, verify: (pk, m, s, context) => no(() => ml_dsa87.verify(s, m, pk, { context })) },
  { name: "passkey check", context: false, verify: (pk, m, s) => no(() => mlDsaVerifies({ alg: -50, params, pub: pk }, m, s)) },
  { name: "worker", context: false, verify: async (pk, m, s) => { const r = await worker({ id: 1, op: "verify", name: "ML-DSA-87", public_key: pk, signature: s, data: m }); return r.ok && r.value === true; } },
  { name: "pq-webauthn", context: false, verify: (pk, m, s) => verifySignature({ kty: "AKP", alg: -50, params: COSE_ML_DSA[-50]!, pub: pk }, m, s) },
  { name: "libcrux wasm", context: true, verify: (pk, m, s, context) => no(() => libcrux.verify(s, m, pk, { context })) },
  { name: "OpenSSL", context: opensslContext, verify: (pk, m, s, context) => no(() => nodeVerify(null, m, context.length ? ({ key: openssl(pk), context } as never) : openssl(pk), s)) },
];

/** The newest build of purser-key-core/tests/mldsa_vectors.rs, or null. */
function deviceBinary(): string | null {
  const named = process.env.PURSER_KEY_MLDSA_BIN;
  if (named) return existsSync(named) ? named : null;
  const dir = join(ROOT, "hardware/purser-key/firmware/target/debug/deps");
  if (!existsSync(dir)) return null;
  const all = readdirSync(dir).filter((f) => /^mldsa_vectors-[0-9a-f]+$/.test(f)).map((f) => join(dir, f));
  return all.sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0] ?? null;
}
const DEVICE = deviceBinary();
/** Asks the device's code: one line a job, one line an answer. */
function device(jobs: [op: "pk" | "sign" | "verify", ...args: Uint8Array[]][]): string[] {
  const dir = mkdtempSync(join(tmpdir(), "mldsa-jobs-"));
  try {
    const file = join(dir, "jobs");
    writeFileSync(file, jobs.map(([op, ...a]) => [op, ...a.map((x) => H(x) || "-")].join(" ")).join("\n"));
    const r = spawnSync(DEVICE!, ["--exact", "answers_a_job_file"], { env: { ...process.env, PURSER_KEY_MLDSA_JOBS: file }, encoding: "utf8" });
    if (r.status !== 0) throw new Error(`the Purser Key's test binary failed: ${r.stdout}${r.stderr}`);
    return readFileSync(`${file}.out`, "utf8").trimEnd().split("\n");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
if (!DEVICE) console.warn("mldsa-implementations.test.ts: the Purser Key's ML-DSA is skipped, its test binary is not built (see the header)");

// --- The cases ------------------------------------------------------------------------------------------------------
interface Case { what: string; pk: Uint8Array; msg: Uint8Array; ctx: Uint8Array; sig: Uint8Array; valid: boolean }

const vectors: Case[] = [
  ...fixture("wycheproof-mldsa-87-verify").testGroups.flatMap((g) => g.tests.map((t) => ({
    what: `Wycheproof tcId ${t.tcId} (${String(t.comment)})`, pk: hex(g.publicKey), msg: hex(t.msg), ctx: hex(t.ctx ?? ""), sig: hex(t.sig), valid: t.result === "valid",
  }))),
  ...fixture("acvp-ml-dsa-sigver").testGroups.filter((g) => g.parameterSet === "ML-DSA-87" && g.signatureInterface === "external" && g.preHash === "pure").flatMap((g) => g.tests.map((t) => ({
    what: `ACVP sigVer tcId ${t.tcId} (${String(t.reason)})`, pk: hex(t.pk), msg: hex(t.message), ctx: hex(t.context), sig: hex(t.signature), valid: t.testPassed === true,
  }))),
];

// ML-DSA-87's signature: c-tilde (64) ‖ z (7 x 640: 20-bit fields, gamma1 - z) ‖ 75 hint positions ‖ 8 running counts.
const Z = 64, HINT = 64 + 7 * 640, COUNTS = HINT + 75, BOUND = (1 << 19) - 120;
function withZ(sig: Uint8Array, i: number, z: number): Uint8Array {
  const s = sig.slice(), at = Z + 5 * (i >> 1), v = (1 << 19) - z;
  if (i & 1) { s[at + 2] = (s[at + 2]! & 0x0f) | ((v & 0x0f) << 4); s[at + 3] = (v >> 4) & 0xff; s[at + 4] = v >> 12; }
  else { s[at] = v & 0xff; s[at + 1] = (v >> 8) & 0xff; s[at + 2] = (s[at + 2]! & 0xf0) | (v >> 16); }
  return s;
}
const edited = (sig: Uint8Array, f: (s: Uint8Array) => void) => { const s = sig.slice(); f(s); return s; };

/** What must be refused, made from one good signature. */
function altered(seed: Uint8Array, msg: Uint8Array, ctx: Uint8Array, good: Uint8Array): Case[] {
  const { publicKey: pk, secretKey } = ml_dsa87.keygen(seed);
  const count = good[COUNTS + 7]!, first = good[COUNTS]!;
  const sigs: [string, Uint8Array][] = [
    ["one byte short", good.slice(0, -1)], ["one byte long", new Uint8Array([...good, 0])], ["empty", NONE], ["an ML-DSA-65 signature's length", good.slice(0, 3309)],
    ...[BOUND, -BOUND, BOUND + 1, 1 << 19].map((z): [string, Uint8Array] => [`a z coefficient of ${z}`, withZ(good, bytes(1)[0]! * 7, z)]),
    ["a hint count over omega", edited(good, (s) => { s[COUNTS + 7] = 76; })],
    ["every hint count 255", edited(good, (s) => { s.fill(255, COUNTS); })],
    ["a hint count that goes back", edited(good, (s) => { s[COUNTS + 6] = count; s[COUNTS + 7] = count - 1; })],
    ["no hints", edited(good, (s) => { s.fill(0, HINT); })],
    ...(first >= 2 ? [
      ["two hint positions swapped", edited(good, (s) => { [s[HINT], s[HINT + 1]] = [s[HINT + 1]!, s[HINT]!]; })],
      ["a hint position twice", edited(good, (s) => { s[HINT + 1] = s[HINT]!; })],
    ] as [string, Uint8Array][] : []),
    ...(count < 75 ? [["a byte after the last hint", edited(good, (s) => { s[COUNTS - 1] = 1; })]] as [string, Uint8Array][] : []),
    ...Array.from({ length: 12 }, (_, i): [string, Uint8Array] => { const r = bytes(3), at = i % 3 === 0 ? r[0]! % 64 : i % 3 === 1 ? HINT + (r[0]! % 83) : (r[0]! | (r[1]! << 8)) % 4627; return [`bit ${r[2]! & 7} of byte ${at}`, edited(good, (s) => { s[at]! ^= 1 << (r[2]! & 7); })]; }),
    // The other interfaces of FIPS 204 over the same message: another kind of signature, never this one.
    ["the internal interface's signature", ml_dsa87.internal.sign(msg, secretKey, { extraEntropy: false })],
    ["HashML-DSA's signature", ml_dsa87.prehash(PREHASH["SHA2-512"]!).sign(msg, secretKey, { context: ctx })],
  ];
  const c = (what: string, o: Partial<Case>): Case => ({ what, pk, msg, ctx, sig: good, valid: false, ...o });
  return [
    ...sigs.map(([what, sig]) => c(what, { sig })),
    c("another message", { msg: new Uint8Array([...msg, 0]) }),
    c("another key", { pk: edited(pk, (k) => { k[40]! ^= 1; }) }), c("a key one byte short", { pk: pk.slice(1) }),
    c("another context", { ctx: new Uint8Array([...ctx.slice(0, 200), 7]) }), c("a context of 256 bytes", { ctx: new Uint8Array(256) }),
    ...(ctx.length ? [c("its context left out", { ctx: NONE }), c("its context moved into the message", { ctx: NONE, msg: new Uint8Array([...ctx, ...msg]) })] : []),
    c("the prehash as the message", { msg: new Uint8Array(createHash("sha512").update(msg).digest()), sig: ml_dsa87.prehash(PREHASH["SHA2-512"]!).sign(msg, secretKey, { context: ctx }) }),
  ];
}

/** Every case one verifier can be asked, and those it answered wrongly. */
async function wrong(v: Verifier, cases: Case[]): Promise<{ asked: number; wrong: string[] }> {
  const mine = cases.filter((c) => v.context || c.ctx.length === 0), out: string[] = [];
  for (const c of mine) if ((await v.verify(c.pk, c.msg, c.sig, c.ctx)) !== c.valid) out.push(`${c.what}: ${c.valid ? "refused" : "ACCEPTED"}`);
  return { asked: mine.length, wrong: out };
}
function deviceWrong(cases: Case[]): { asked: number; wrong: string[] } {
  const mine = cases.filter((c) => c.ctx.length === 0);
  const said = device(mine.map((c) => ["verify", c.pk, c.msg, c.sig]));
  return { asked: mine.length, wrong: mine.filter((c, i) => said[i] !== String(c.valid)).map((c) => `${c.what}: ${c.valid ? "refused" : "ACCEPTED"}`) };
}

/** Our own cases: keys, messages (0 to 900 bytes) and contexts (none, short, 255 bytes), deterministic and hedged. */
const made = Array.from({ length: 6 }, (_, i) => {
  const seed = bytes(32), msg = i === 0 ? NONE : bytes(i * 180), ctx = i % 2 === 0 ? NONE : bytes(i === 1 ? 255 : 20), rnd = i < 2 ? ZERO : bytes(32);
  const { publicKey, secretKey } = ml_dsa87.keygen(seed);
  return { seed, msg, ctx, rnd, publicKey, sig: ml_dsa87.sign(msg, secretKey, { context: ctx, extraEntropy: rnd }) };
});
const good = made.map((m, i): Case => ({ what: `noble's signature ${i}`, pk: m.publicKey, msg: m.msg, ctx: m.ctx, sig: m.sig, valid: true }));
const bad = made.flatMap((m) => altered(m.seed, m.msg, m.ctx, m.sig));

describe("every ML-DSA-87 verifier gives the official vectors their verdict, and refuses what we alter", () => {
  for (const v of VERIFIERS) {
    const what = v.name === "OpenSSL" ? `OpenSSL (${node}${v.context ? "" : ", the empty context only"})` : v.name;
    it(`${what}: Wycheproof and ACVP`, async () => {
      const r = await wrong(v, vectors);
      expect(r.wrong).toEqual([]);
      expect(r.asked).toBeGreaterThan(v.context ? 180 : 165);
    }, 30_000);
    it(`${what}: noble's signatures pass, ${bad.length} altered ones do not`, async () => {
      expect((await wrong(v, [...good, ...bad])).wrong).toEqual([]);
    }, 30_000);
  }
});

describe.skipIf(!opensslSigns)(`OpenSSL signs (${opensslSigns ? node : `skipped: ${node} cannot sign ML-DSA`})`, () => {
  it("the same seed gives noble's public key, and every verifier takes its signature", async () => {
    const theirs = made.map((m, i): Case => {
      const k = opensslKey(m.seed);
      expect(H(createPublicKey(k).export({ format: "der", type: "spki" }))).toBe(H(mlDsaSpkiDer(87, m.publicKey)));
      return { what: `OpenSSL's signature ${i}`, pk: m.publicKey, msg: m.msg, ctx: m.ctx, sig: new Uint8Array(nodeSign(null, m.msg, m.ctx.length ? ({ key: k, context: m.ctx } as never) : k)), valid: true };
    });
    for (const v of VERIFIERS) expect((await wrong(v, theirs)).wrong, v.name).toEqual([]);
    if (DEVICE) expect(deviceWrong(theirs).wrong).toEqual([]);
  }, 30_000);
});

describe.skipIf(!DEVICE)(`the Purser Key's ML-DSA-87 (${DEVICE ? "libcrux, Rust" : "skipped: its test binary is not built, see this file's header"})`, () => {
  it("gives the vectors their verdict, and refuses what we alter", () => {
    for (const cases of [vectors, [...good, ...bad]]) {
      const r = deviceWrong(cases);
      expect(r.wrong).toEqual([]);
      expect(r.asked).toBeGreaterThan(50);
    }
  }, 30_000);

  it("derives the public key noble does, and signs the same bytes for the same randomness", async () => {
    const mine = made.filter((m) => m.ctx.length === 0);
    expect(device(mine.map((m) => ["pk", m.seed]))).toEqual(mine.map((m) => H(m.publicKey)));
    const sigs = device(mine.map((m) => ["sign", m.seed, m.msg, m.rnd]));
    expect(sigs).toEqual(mine.map((m) => H(m.sig)));
    const theirs = mine.map((m, i): Case => ({ what: `the device's signature ${i}`, pk: m.publicKey, msg: m.msg, ctx: NONE, sig: hex(sigs[i]), valid: true }));
    for (const v of VERIFIERS) expect((await wrong(v, theirs)).wrong, v.name).toEqual([]);
  }, 30_000);
});

describe("the browser's key, in the worker as it is shipped", () => {
  afterEach(() => { vi.restoreAllMocks(); });
  const rp = { rpId: "purser.test", origin: "https://purser.test" };
  const challenge = Buffer.from(bytes(32)).toString("base64url");
  const value = async <T>(r: ReturnType<typeof Handle>): Promise<T> => { const x = await r; if (!x.ok) throw new Error(x.error); return x.value as T; };

  it("signs with fresh randomness, for every verifier; its seed leaves only wrapped, under a key that cannot be exported", async () => {
    // The worker's seed is the first 32 random bytes it asks for: kept here to look for it in what comes out.
    const drawn: { at: Uint8Array; was: string }[] = [];
    const random = globalThis.crypto.getRandomValues.bind(globalThis.crypto);
    vi.spyOn(globalThis.crypto, "getRandomValues").mockImplementation(((b: Uint8Array) => { random(b as Uint8Array<ArrayBuffer>); drawn.push({ at: b, was: H(b) }); return b; }) as typeof random);
    const derive = vi.spyOn(globalThis.crypto.subtle, "deriveKey"), importKey = vi.spyOn(globalThis.crypto.subtle, "importKey");

    const leg = await value<{ handle: string; credential_id: string; registration: { response: { attestationObject: string } } }>(worker({ id: 1, op: "create", partner: "cGFydG5lcg", challenge, rp }));
    const seed = drawn.find((d) => d.at.length === 32)!;
    const { publicKey } = ml_dsa87.keygen(hex(seed.was));
    expect(Buffer.from(leg.registration.response.attestationObject, "base64url").includes(publicKey)).toBe(true); // it is the seed

    const prf = bytes(32);
    const bound = await value<{ wrap: Pick<LegRecord, "version" | "partner_credential_id" | "company_id" | "wrapped_seed" | "iv"> }>(worker({ id: 2, op: "bind", handle: leg.handle, prf: prf.slice().buffer, company_id: "co_test" }));
    expect(H(seed.at)).toBe(H(ZERO)); // overwritten once it is wrapped
    const record: LegRecord = { ...bound.wrap, credential_id: leg.credential_id, alg: -50 };

    interface Answer { response: { clientDataJSON: string; authenticatorData: string; signature: string } }
    const buffers = [prf.slice().buffer, prf.slice().buffer];
    const answers: Answer[] = [];
    for (const [i, b] of buffers.entries()) answers.push(await value<Answer>(worker({ id: 3 + i, op: "assert", record, prf: b, challenge, rp })));
    for (const b of buffers) expect(H(new Uint8Array(b))).toBe(H(ZERO));

    const cases = answers.map((a, i): Case => {
      const from = (s: string) => Buffer.from(s, "base64url");
      const msg = new Uint8Array(Buffer.concat([from(a.response.authenticatorData), createHash("sha256").update(from(a.response.clientDataJSON)).digest()]));
      return { what: `the worker's signature ${i}`, pk: publicKey, msg, ctx: NONE, sig: new Uint8Array(from(a.response.signature)), valid: true };
    });
    expect(H(cases[0]!.msg)).toBe(H(cases[1]!.msg));
    expect(H(cases[0]!.sig)).not.toBe(H(cases[1]!.sig)); // hedged: one message, two signatures
    for (const v of VERIFIERS) expect((await wrong(v, cases)).wrong, v.name).toEqual([]);
    if (DEVICE) expect(deviceWrong(cases).wrong).toEqual([]);

    const said = JSON.stringify([leg, bound, answers]);
    for (const secret of [Buffer.from(seed.was, "hex"), Buffer.from(prf)]) for (const form of ["hex", "base64url", "base64"] as const) expect(said).not.toContain(secret.toString(form));
    expect(derive.mock.calls.length).toBeGreaterThanOrEqual(3);
    for (const c of derive.mock.calls) expect(c[3]).toBe(false); // extractable
    for (const c of importKey.mock.calls) expect(c[3]).toBe(false);
  }, 30_000);
});
