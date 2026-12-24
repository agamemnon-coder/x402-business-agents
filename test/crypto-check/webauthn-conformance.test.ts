// FIDO-style conformance cases for every TypeScript verifier of a passkey assertion in this repository, in one table:
// the runner's (src/passkey/webauthn.ts), the execution guard's re-check (src/passkey/storedSignature.ts), the Worker's
// (worker/src/webauthn.ts), the notary's (notary/src/webauthn.ts), the published package's (packages/pq-webauthn), the
// two proof-bundle verifiers (src/proof/) and the receipt's (src/try/receipt.ts); then the Purser Key's pair
// (src/passkey/purserKeyPair.ts) and the two registration verifiers.
//
// Every negative case is a good ceremony with one thing changed, signed again after the change by the right key, so only
// the check it names can refuse it (the signature cases change the signature itself). Breaks if any verifier takes a
// ceremony made for another site, another type of ceremony, another challenge, without the person present and verified,
// or a signature that is not the enrolled key's; or refuses a good one. No network; every key is made here and thrown away.
import { createHash, createPublicKey, generateKeyPairSync, randomBytes, sign as nodeSign } from "node:crypto";
import { readFileSync } from "node:fs";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import { beforeAll, describe, expect, it } from "vitest";
import { verifyAssertion as notaryVerify, type PasskeyAlg } from "../../notary/src/webauthn.js";
import { verifyAssertion as packageVerify, verifyRegistration as packageRegister } from "../../packages/pq-webauthn/src/index.js";
import type { PasskeyRow } from "../../src/passkey/ledger.js";
import { loadPasskeyMlDsa } from "../../src/passkey/mlDsa.js";
import { pairSha256, verifyPurserKeyApproval, type PairContext } from "../../src/passkey/purserKeyPair.js";
import { verifyStoredSignature } from "../../src/passkey/storedSignature.js";
import { challengeFor, rawChallengeFor, signInChallengeFor, verifyApprovalSignature, verifyEnrolmentResponse } from "../../src/passkey/webauthn.js";
import { verifyProofBundleNode } from "../../src/proof/bundleNode.js";
import { verifyProofBundleIndependent } from "../../src/proof/verifyIndependent.js";
import { verifyReceipt } from "../../src/try/receipt.js";
import { verifyAssertion as workerVerify } from "../../worker/src/webauthn.js";

type J = Record<string, unknown>;
const sha = (d: Uint8Array | string) => createHash("sha256").update(d).digest();
const b64u = (d: Uint8Array) => Buffer.from(d).toString("base64url");
const hex = (h: string) => Buffer.from(h, "hex");
const cat = (...p: Uint8Array[]) => Buffer.concat(p);
const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
type Cose = Map<number, number | Uint8Array>;

// --- the terms, the site and the keys -----------------------------------------------------------------------------

const RP = "purser.example", ORIGIN = `https://${RP}`;
const template = JSON.parse(readFileSync(new URL("../../docs/proof/try-paid.json", import.meta.url), "utf8")) as J & { terms: J; terms_sha256: string };
const HASH = template.terms_sha256;
const CHALLENGE = challengeFor(HASH);
const ID = b64u(randomBytes(16));

interface Key { alg: "ES256" | "ML-DSA-65"; cose: Cose; spki: string; xy: { x: string; y: string } | null; sign(d: Uint8Array): Buffer }

function es256(pair = generateKeyPairSync("ec", { namedCurve: "P-256" })): Key {
  const jwk = pair.publicKey.export({ format: "jwk" }), xy = { x: jwk.x!, y: jwk.y! };
  return {
    alg: "ES256", xy, spki: b64u(pair.publicKey.export({ format: "der", type: "spki" })), sign: (d) => nodeSign("sha256", d, pair.privateKey),
    cose: new Map<number, number | Uint8Array>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(xy.x, "base64url")], [-3, Buffer.from(xy.y, "base64url")]]),
  };
}
function mlDsa65(): Key {
  const { publicKey, secretKey } = ml_dsa65.keygen(new Uint8Array(randomBytes(32)));
  return {
    alg: "ML-DSA-65", xy: null, sign: (d) => Buffer.from(ml_dsa65.sign(new Uint8Array(d), secretKey)),
    spki: b64u(cat(hex("308207b2300b0609608648016503040312038207a100"), publicKey)),
    cose: new Map<number, number | Uint8Array>([[1, 7], [3, -49], [-1, publicKey]]),
  };
}
const ES = es256(), OTHER_ES = es256(), PQ = mlDsa65(), OTHER_PQ = mlDsa65();

// --- one ceremony, with one thing changed -------------------------------------------------------------------------

interface Change {
  /** Members of the client data to set (undefined: left out). */
  client?: J;
  /** The client data's bytes, from the object. */
  clientBytes?: (client: J) => Buffer;
  rp?: string; flags?: number; counter?: number;
  /** The authenticator data, changed before it is signed. */
  auth?: (a: Buffer) => Buffer;
  /** The signature, changed after it is made. */
  signature?: (s: Buffer) => Buffer;
  /** Signed by another key of the same algorithm. */
  otherKey?: boolean;
  id?: string;
  /** The last counter the verifier saw. */
  last?: number;
  /** The enrolled key as COSE, where a case is about the stored key. */
  cose?: (m: Cose) => Cose;
}

function assertion(key: Key, c: Change): AuthenticationResponseJSON {
  const client: J = { type: "webauthn.get", challenge: CHALLENGE, origin: ORIGIN, crossOrigin: false, ...c.client };
  const cdj = c.clientBytes ? c.clientBytes(client) : Buffer.from(JSON.stringify(client));
  const plain = cat(sha(c.rp ?? RP), Buffer.from([c.flags ?? 0x05]), u32(c.counter ?? 7));
  const auth = c.auth ? c.auth(plain) : plain;
  const by = c.otherKey ? (key.alg === "ES256" ? OTHER_ES : OTHER_PQ) : key;
  const good = by.sign(cat(auth, sha(cdj)));
  const id = c.id ?? ID;
  return {
    id, rawId: id, type: "public-key", clientExtensionResults: {},
    response: { clientDataJSON: b64u(cdj), authenticatorData: b64u(auth), signature: b64u(c.signature ? c.signature(good) : good) },
  };
}

// --- the verifiers ------------------------------------------------------------------------------------------------

type Verifier = (a: AuthenticationResponseJSON, key: Key, c: Change) => Promise<boolean> | boolean;
const coseOf = (key: Key, c: Change) => b64u(isoCBOR.encode((c.cose ? c.cose(new Map(key.cose)) : key.cose) as never));
const row = (key: Key, c: Change) => ({
  credential_id: ID, public_key: coseOf(key, c), counter: 0, transports: null, rp_id: RP, origin: ORIGIN,
  label: "test", aaguid: null, registration_json: "{}", enrolled_at: "2026-12-01T00:00:00.000Z", status: "ACTIVE",
}) as unknown as PasskeyRow;
function bundle(a: AuthenticationResponseJSON, key: Key, c: Change): J {
  const b = structuredClone(template) as J;
  delete b.purser_signature;
  return {
    ...b, made_at: "2026-12-10T10:00:00.000Z", challenge_scheme: "v1", rp_id: RP, origin: ORIGIN,
    assertion: { credential_id: a.id, authenticatorData: a.response.authenticatorData, clientDataJSON: a.response.clientDataJSON, signature: a.response.signature },
    public_key: { format: "cose", cose: coseOf(key, c), alg: key.alg === "ES256" ? -7 : -49 },
  };
}

const VERIFIERS: Record<string, Verifier> = {
  "the runner": async (a, k, c) => (await verifyApprovalSignature(a, HASH, row(k, c), c.last ?? 0)).ok,
  "the execution guard": (a, k, c) => verifyStoredSignature(a, HASH, row(k, c)).ok,
  "the Worker": async (a, k, c) => (await workerVerify(a.response, k.xy!, { challenge: CHALLENGE, origin: ORIGIN, rpId: RP, lastCounter: c.last ?? 0 })).ok,
  "the notary": (a, k) => notaryVerify(a as never, HASH, { credential_id: ID, alg: k.alg as PasskeyAlg, spki: k.spki, rp_id: RP, origin: ORIGIN, person: "test" } as never).ok,
  "purser-pq-webauthn": async (a, k, c) => (await packageVerify(a, { id: ID, publicKey: coseOf(k, c), signCount: c.last ?? 0 }, { challenge: CHALLENGE, origin: ORIGIN, rpId: RP })).ok,
  "the proof bundle": async (a, k, c) => (await verifyProofBundleNode(bundle(a, k, c))).ok,
  "the second bundle verifier": (a, k, c) => verifyProofBundleIndependent(bundle(a, k, c)).ok,
  "the receipt": (a, k) => verifyReceipt({
    receipt: "purser.try-sign-receipt/v1", challenge_scheme: "v1", note: "", terms: template.terms, terms_sha256: HASH, algorithm: "ES256",
    public_key: { kty: "EC", crv: "P-256", ...k.xy! }, credential_id: ID, rp_id: RP, origin: ORIGIN, assertion: a.response,
  }).ok,
};
const ALL = Object.keys(VERIFIERS);
/** What takes a post-quantum passkey (the Worker's sign-in and the receipt are ES256 by design). */
const TAKES_ML_DSA = ALL.filter((v) => v !== "the Worker" && v !== "the receipt");
/** What is handed the last counter seen (a stored signature is checked long after its counter moved on). */
const KEEPS_COUNTER = ["the runner", "the Worker", "purser-pq-webauthn"];
/** What decides on a payment or a sign-in as it happens. */
const SERVERS = ["the runner", "the execution guard", "the Worker", "the notary"];

/** Which of `names` accept the ceremony. */
async function accepting(names: string[], key: Key, c: Change): Promise<string[]> {
  const a = assertion(key, c), out: string[] = [];
  for (const n of names) if (await VERIFIERS[n]!(structuredClone(a), key, c)) out.push(n);
  return out;
}

beforeAll(async () => { expect(await loadPasskeyMlDsa()).toBe(true); });

// --- the cases ----------------------------------------------------------------------------------------------------

const GOOD: Record<string, Change> = {
  "as a browser writes it": {},
  "client data with no crossOrigin member": { client: { crossOrigin: undefined } },
  "client data with a member no one knows": { client: { other_keys_can_be_added_here: "do not compare clientDataJSON against a template" } },
  "client data with whitespace": { clientBytes: (o) => Buffer.from(JSON.stringify(o, null, 2)) },
  "a synced passkey (BE and BS)": { flags: 0x1d },
  "a passkey that can sync and has not (BE)": { flags: 0x0d },
  "extension data after the counter (ED)": { flags: 0x85, auth: (a) => cat(a, hex("a1636b6579f5")) },
  "no counter kept (0 after 0)": { counter: 0, last: 0 },
  "a counter past 2^31": { counter: 0xfffffff0, last: 0x7fffffff },
};

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
/** Refused by every verifier: the client data and the authenticator data. */
const REFUSED: Record<string, Change> = {
  "type webauthn.create": { client: { type: "webauthn.create" } },
  "type payment.get without a payment": { client: { type: "payment.get" } },
  "type in another case": { client: { type: "Webauthn.get" } },
  "no type": { client: { type: undefined } },
  "another challenge": { client: { challenge: b64u(randomBytes(32)) } },
  "the raw terms hash as challenge": { client: { challenge: rawChallengeFor(HASH) } },
  "the same 32 bytes signed as a sign-in": { client: { challenge: signInChallengeFor(HASH) } },
  "the challenge with padding": { client: { challenge: `${CHALLENGE}=` } },
  "the challenge in hex": { client: { challenge: Buffer.from(CHALLENGE, "base64url").toString("hex") } },
  "an empty challenge": { client: { challenge: "" } },
  "no challenge": { client: { challenge: undefined } },
  "the challenge given twice, the last another": { clientBytes: (o) => Buffer.from(`${JSON.stringify(o).slice(0, -1)},"challenge":"AAAA"}`) },
  "another origin": { client: { origin: "https://evil.example" } },
  "the origin over http": { client: { origin: `http://${RP}` } },
  "the origin with a slash": { client: { origin: `${ORIGIN}/` } },
  "the origin with its default port": { client: { origin: `${ORIGIN}:443` } },
  "the origin in capitals": { client: { origin: ORIGIN.replace(RP, RP.toUpperCase()) } },
  "a subdomain of the origin": { client: { origin: `https://a.${RP}` } },
  "a host that starts with ours": { client: { origin: `${ORIGIN}.evil.example` } },
  "a list of origins": { client: { origin: [ORIGIN] } },
  "no origin": { client: { origin: undefined } },
  "a frame on another site (crossOrigin)": { client: { crossOrigin: true } },
  "a frame on another site that names the top origin": { client: { crossOrigin: true, topOrigin: "https://evil.example" } },
  "client data followed by more bytes": { clientBytes: (o) => Buffer.from(`${JSON.stringify(o)}x`) },
  "client data in a list": { clientBytes: (o) => Buffer.from(JSON.stringify([o])) },
  "client data in UTF-16": { clientBytes: (o) => Buffer.from(JSON.stringify(o), "utf16le") },
  "no client data": { clientBytes: () => Buffer.alloc(0) },
  "another RP id": { rp: "evil.example" },
  "the parent domain as RP id": { rp: "example" },
  "no user present (UP)": { flags: 0x04 },
  "no user verified (UV)": { flags: 0x01 },
  "no flag at all": { flags: 0x00 },
  "synced, but nobody verified": { flags: 0x19 },
  "authenticator data one byte short": { auth: (a) => a.subarray(0, 36) },
  "no authenticator data": { auth: () => Buffer.alloc(0) },
  "a signature of another key": { otherKey: true },
  "a signature with one bit changed": { signature: (s) => { const o = Buffer.from(s); o[12]! ^= 1; return o; } },
  "a signature one byte longer": { signature: (s) => cat(s, hex("00")) },
  "a signature one byte shorter": { signature: (s) => s.subarray(0, -1) },
  "no signature": { signature: () => Buffer.alloc(0) },
};

const N = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
const int = (v: bigint) => { let h = v.toString(16); if (h.length % 2) h = `0${h}`; const b = hex(h); const p = b[0]! & 0x80 ? cat(hex("00"), b) : b; return cat(Buffer.from([2, p.length]), p); };
const der = (r: bigint, s: bigint) => { const b = cat(int(r), int(s)); return cat(Buffer.from([0x30, b.length]), b); };
const rs = (d: Buffer): [bigint, bigint] => { const n = d[3]!; return [BigInt(`0x${d.subarray(4, 4 + n).toString("hex")}`), BigInt(`0x${d.subarray(6 + n).toString("hex")}`)]; };
const raw64 = (d: Buffer) => hex(rs(d).map((v) => v.toString(16).padStart(64, "0")).join(""));

/** ES256 signatures no verifier takes: r or s out of [1, n-1], or not a DER signature. */
const BAD_ES256: Record<string, (s: Buffer) => Buffer> = {
  "r = 0": (s) => der(0n, rs(s)[1]),
  "s = 0": (s) => der(rs(s)[0], 0n),
  "r = s = 0": () => der(0n, 0n),
  "r = n": (s) => der(N, rs(s)[1]),
  "s = n": (s) => der(rs(s)[0], N),
  "s + n": (s) => der(rs(s)[0], rs(s)[1] + N),
  "r and s swapped": (s) => der(rs(s)[1], rs(s)[0]),
  "r and s as 64 bytes": raw64,
  "a length in the long form": (s) => cat(hex("3081"), s.subarray(1)),
  "an element after r and s": (s) => { const o = cat(s, hex("0500")); o[1]! += 2; return o; },
};

/** Enrolled keys no COSE reader here takes for ES256: the algorithm comes from the stored key, never the message. */
const READS_COSE = ALL.filter((v) => !["the Worker", "the notary", "the receipt"].includes(v));
const BAD_COSE: Record<string, (m: Cose) => Cose> = {
  "alg ML-DSA-65 on a P-256 key": (m) => m.set(3, -49),
  "alg ES384 on a P-256 key": (m) => m.set(3, -35),
  "curve P-384": (m) => m.set(-1, 2),
  "no curve": (m) => { m.delete(-1); return m; },
  "key type OKP": (m) => m.set(1, 1),
  "key type RSA": (m) => m.set(1, 3),
  "key type AKP": (m) => m.set(1, 7),
  "a point off the curve": (m) => { const y = Buffer.from(m.get(-3) as Uint8Array); y[31]! ^= 1; return m.set(-3, y); },
  "the point (0, 0)": (m) => m.set(-2, new Uint8Array(32)).set(-3, new Uint8Array(32)),
  "x not below the field's prime": (m) => m.set(-2, new Uint8Array(32).fill(0xff)),
  "the public key of another passkey": () => OTHER_ES.cose,
};

describe("every verifier of a passkey assertion, ES256", () => {
  it.each(Object.entries(GOOD))("takes a good one: %s", async (_n, c) => { expect(await accepting(ALL, ES, c)).toEqual(ALL); });
  it.each(Object.entries(REFUSED))("refuses %s", async (_n, c) => { expect(await accepting(ALL, ES, c)).toEqual([]); });
  it.each(Object.entries(BAD_ES256))("refuses a signature with %s", async (_n, signature) => { expect(await accepting(ALL, ES, { signature })).toEqual([]); });
  it.each(Object.entries(BAD_COSE))("refuses an enrolled key with %s", async (_n, cose) => { expect(await accepting(READS_COSE, ES, { cose })).toEqual([]); });
  it("refuses a point off the curve, given as x and y", async () => {
    const y = Buffer.from(ES.xy!.y, "base64url"); y[31]! ^= 1;
    const off: Key = { ...ES, xy: { x: ES.xy!.x, y: b64u(y) } };
    expect(await accepting(["the Worker", "the receipt"], off, {})).toEqual([]);
    expect(() => createPublicKey({ key: { kty: "EC", crv: "P-256", ...off.xy! }, format: "jwk" })).toThrow();
  });
});

describe("every verifier that takes a post-quantum passkey, ML-DSA-65", () => {
  it.each(Object.entries(GOOD))("takes a good one: %s", async (_n, c) => { expect(await accepting(TAKES_ML_DSA, PQ, c)).toEqual(TAKES_ML_DSA); });
  it.each(Object.entries(REFUSED))("refuses %s", async (_n, c) => { expect(await accepting(TAKES_ML_DSA, PQ, c)).toEqual([]); });
  it("refuses the enrolled key under another ML-DSA algorithm, with a private part, or cut short", async () => {
    const pub = PQ.cose.get(-1) as Uint8Array;
    for (const cose of [(m: Cose) => m.set(3, -48), (m: Cose) => m.set(3, -50), (m: Cose) => m.set(3, -7), (m: Cose) => m.set(-2, new Uint8Array(32)), (m: Cose) => m.set(-1, pub.slice(1))]) {
      expect(await accepting(READS_COSE, PQ, { cose })).toEqual([]);
    }
  });
  it("refuses an ES256 signature for an ML-DSA key, and the other way round", async () => {
    expect(await accepting(TAKES_ML_DSA, { ...PQ, sign: ES.sign }, {})).toEqual([]);
    expect(await accepting(ALL, { ...ES, sign: PQ.sign }, {})).toEqual([]);
  });
});

describe("the counter, where the last one is known", () => {
  it.each([[7, 7], [6, 7], [0, 7], [1, 0xffffffff]])("refuses %i after %i", async (counter, last) => { expect(await accepting(KEEPS_COUNTER, ES, { counter, last })).toEqual([]); });
  it.each([[8, 7], [1, 0], [0xffffffff, 1]])("takes %i after %i", async (counter, last) => { expect(await accepting(KEEPS_COUNTER, ES, { counter, last })).toEqual(KEEPS_COUNTER); });
});

describe("the verifiers that decide on a payment or a sign-in", () => {
  it("refuse another passkey's credential id where the ceremony names one", async () => {
    expect(await accepting(["the execution guard", "the notary", "purser-pq-webauthn"], ES, { id: b64u(randomBytes(16)) })).toEqual([]);
  });
  it("tell a challenge that ends in other spare bits from the one issued", async () => {
    const last = ALPHABET.indexOf(CHALLENGE.at(-1)!);
    expect(await accepting([...SERVERS, "purser-pq-webauthn"], ES, { client: { challenge: CHALLENGE.slice(0, -1) + ALPHABET[last ^ 1]! } })).toEqual([]);
  });
});

// --- the Purser Key: two credentials, one press -------------------------------------------------------------------

interface PairChange { client?: J; rp?: string; flags?: number; es?: Partial<Leg>; pq?: Partial<Leg>; last?: { classical: number; pq: number } }
interface Leg { counter: number; pair: (p: Buffer) => Buffer; flags: number; otherKey: boolean }
const PQ_ID = b64u(randomBytes(16));

function pairVerdict(c: PairChange): boolean {
  const cdj = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge: CHALLENGE, origin: ORIGIN, crossOrigin: false, ...c.client }));
  const counters = { es: c.es?.counter ?? 5, pq: c.pq?.counter ?? 9 };
  const named = pairSha256(sha(cdj), Buffer.from(ID, "base64url"), counters.es, Buffer.from(PQ_ID, "base64url"), counters.pq);
  const leg = (id: string, key: Key, other: Key, counter: number, o: Partial<Leg> = {}) => {
    const ext = isoCBOR.encode(new Map<string, Uint8Array>([["purser-pair", new Uint8Array(o.pair ? o.pair(named) : named)]]) as never);
    const auth = cat(sha(c.rp ?? RP), Buffer.from([o.flags ?? c.flags ?? 0x85]), u32(counter), ext);
    return { id, clientDataJSON: b64u(cdj), authenticatorData: b64u(auth), signature: b64u((o.otherKey ? other : key).sign(cat(auth, sha(cdj)))) };
  };
  const ctx = {
    rpId: RP, origins: [ORIGIN], termsSha256: HASH, last: c.last ?? { classical: 0, pq: 0 },
    pair: { classical: { id: ID, publicKey: coseOf(ES, {}) }, pq: { id: PQ_ID, publicKey: coseOf(PQ, {}) } },
  } as unknown as PairContext;
  return verifyPurserKeyApproval({ classical: leg(ID, ES, OTHER_ES, counters.es, c.es), pq: leg(PQ_ID, PQ, OTHER_PQ, counters.pq, c.pq) }, ctx).ok;
}

describe("the Purser Key's pair", () => {
  it("takes both legs of one press", () => { expect(pairVerdict({})).toBe(true); });
  it.each<[string, PairChange]>([
    ["type webauthn.create", { client: { type: "webauthn.create" } }],
    ["another challenge", { client: { challenge: b64u(randomBytes(32)) } }],
    ["the raw terms hash as challenge", { client: { challenge: rawChallengeFor(HASH) } }],
    ["another origin", { client: { origin: "https://evil.example" } }],
    ["a frame on another site", { client: { crossOrigin: true } }],
    ["another RP id", { rp: "evil.example" }],
    ["no user present", { flags: 0x84 }],
    ["no user verified", { flags: 0x81 }],
    ["nobody verified on the ES256 leg alone", { es: { flags: 0x81 } }],
    ["nobody verified on the ML-DSA leg alone", { pq: { flags: 0x81 } }],
    ["an ES256 leg that names another pair", { es: { pair: () => randomBytes(32) } }],
    ["an ML-DSA leg that names another pair", { pq: { pair: () => randomBytes(32) } }],
    ["a pair hash cut short", { es: { pair: (p) => p.subarray(1) }, pq: { pair: (p) => p.subarray(1) } }],
    ["an ES256 leg of another key", { es: { otherKey: true } }],
    ["an ML-DSA leg of another key", { pq: { otherKey: true } }],
    ["an ES256 counter that did not move", { last: { classical: 5, pq: 0 } }],
    ["an ML-DSA counter that did not move", { last: { classical: 0, pq: 9 } }],
  ])("refuses %s", (_n, c) => { expect(pairVerdict(c)).toBe(false); });
});

// --- registration -------------------------------------------------------------------------------------------------

interface RegChange { client?: J; rp?: string; flags?: number; id?: string; fmt?: string; attStmt?: Map<string, unknown>; tail?: Buffer; cose?: (m: Cose) => Cose }
const REG_CHALLENGE = b64u(randomBytes(32));

function registration(key: Key, c: RegChange): RegistrationResponseJSON {
  const client = { type: "webauthn.create", challenge: REG_CHALLENGE, origin: ORIGIN, crossOrigin: false, ...c.client };
  const cred = Buffer.from(ID, "base64url");
  const auth = cat(sha(c.rp ?? RP), Buffer.from([c.flags ?? 0x45]), u32(0), Buffer.alloc(16), Buffer.from([0, cred.length]), cred, isoCBOR.encode((c.cose ? c.cose(new Map(key.cose)) : key.cose) as never), c.tail ?? Buffer.alloc(0));
  const att = isoCBOR.encode(new Map<string, unknown>([["fmt", c.fmt ?? "none"], ["attStmt", c.attStmt ?? new Map()], ["authData", new Uint8Array(auth)]]) as never);
  const id = c.id ?? ID;
  return { id, rawId: id, type: "public-key", clientExtensionResults: {}, response: { clientDataJSON: b64u(Buffer.from(JSON.stringify(client))), attestationObject: b64u(att) } };
}
const REGISTER: Record<string, (r: RegistrationResponseJSON) => Promise<boolean>> = {
  "the runner": async (r) => (await verifyEnrolmentResponse(r, { challenge: REG_CHALLENGE, origin: ORIGIN, rp_id: RP } as Parameters<typeof verifyEnrolmentResponse>[1])).ok,
  "purser-pq-webauthn": async (r) => (await packageRegister(r, { challenge: REG_CHALLENGE, origin: ORIGIN, rpId: RP })).ok,
};

describe.each([["ES256", ES], ["ML-DSA-65", PQ]] as const)("a new %s passkey", (_alg, key) => {
  describe.each(Object.entries(REGISTER))("at %s", (_v, register) => {
    it("is taken with attestation none, device-bound or synced", async () => {
      expect(await register(registration(key, {}))).toBe(true);
      expect(await register(registration(key, { flags: 0x5d }))).toBe(true);
    });
    it.each<[string, RegChange]>([
      ["type webauthn.get", { client: { type: "webauthn.get" } }],
      ["another challenge", { client: { challenge: b64u(randomBytes(32)) } }],
      ["another origin", { client: { origin: "https://evil.example" } }],
      ["a frame on another site", { client: { crossOrigin: true } }],
      ["another RP id", { rp: "evil.example" }],
      ["no user present", { flags: 0x44 }],
      ["no user verified", { flags: 0x41 }],
      ["no attested credential flag", { flags: 0x05 }],
      ["BS without BE", { flags: 0x55 }],
      ["bytes after the key that no flag accounts for", { tail: hex("a0") }],
      ["an attestation format no one knows", { fmt: "made-up" }],
      ["attestation none with a statement", { attStmt: new Map([["sig", new Uint8Array(8)]]) }],
      ["a key with no algorithm", { cose: (m) => { m.delete(3); return m; } }],
      ["a key of an algorithm not offered (ES512)", { cose: (m) => m.set(3, -36) }],
    ])("is refused with %s", async (_n, c) => { expect(await register(registration(key, c))).toBe(false); });
  });
});
