// Two independent proof-bundle verifiers, held to one verdict (P14-015, P18-016; docs/proof/README.md#a-second-verifier):
// the plain JavaScript /verify and `npm run verify-bundle` run (src/proof/bundle.ts through src/proof/bundleNode.ts)
// against the second implementation (src/proof/verifyIndependent.ts: zod, node:crypto, @noble/curves,
// @noble/post-quantum, @simplewebauthn's CBOR). Breaks if, for any file here, one accepts what the other refuses, if
// they disagree on any check both make, or on the state of Purser's Ed25519 + ML-DSA signature.
//
// The files: the two committed samples; bundles signed here with ES256, RS256 and ML-DSA-65 passkeys, unsigned and
// countersigned by Purser (Ed25519 + ML-DSA-65, and + ML-DSA-87); every change the tamper matrix makes to their terms
// (kept and recomputed hash) and envelopes; and seeded random changes anywhere in each file (a character, a number,
// a type, a field removed or added, an entry dropped or swapped), some re-countersigned by Purser after the change.
// Test money only; no network; every key is made here and thrown away.
import { createHash, generateKeyPairSync, randomBytes, sign as nodeSign, type KeyObject } from "node:crypto";
import { readFileSync } from "node:fs";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import { beforeAll, describe, expect, it } from "vitest";
import { keyIdOf, rawPublicKey } from "../src/audit/checkpoint.js";
import { loadPq, mlDsaFromSeed } from "../src/audit/pq.js";
import { cryptoRefusal } from "../src/config/cryptoAgility.js";
import { canonicalTerms } from "../src/try/receipt.js";
import type { ProofBundle, ProofResult } from "../src/proof/bundle.js";
import { verifyProofBundleNode } from "../src/proof/bundleNode.js";
import { pqProofVerify, signProofBundle, type ProofSigner } from "../src/proof/bundleSignature.js";
import { applyChange, ENVELOPE, termChanges } from "../src/proof/tamperMatrix.js";
import { verifyProofBundleIndependent, type IndependentResult } from "../src/proof/verifyIndependent.js";

type J = Record<string, unknown>;
const json = (f: string) => JSON.parse(readFileSync(new URL(`../${f}`, import.meta.url), "utf8")) as J;
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const sha = (d: Uint8Array | string) => createHash("sha256").update(d).digest();
const b64u = (d: Uint8Array) => Buffer.from(d).toString("base64url");
const suiteRefusal = (s: string) => cryptoRefusal("record-suite", s);

const first = (b: unknown) => verifyProofBundleNode(b, { pqVerify: pqProofVerify });
const second = (b: unknown) => verifyProofBundleIndependent(b, { suiteRefusal });

/** Where the two disagree, said plainly; null when they agree on the verdict, Purser's signature and every shared check. */
function disagreement(a: ProofResult, b: IndependentResult): string | null {
  if (a.ok !== b.ok) return `verdict: first ${String(a.ok)}, second ${String(b.ok)} (first failed ${a.checks.filter((c) => !c.ok).map((c) => c.check).join(", ")}; second failed ${b.checks.filter((c) => !c.ok).map((c) => c.check).join(", ")})`;
  if (a.purser.state !== b.purser) return `Purser's signature: first ${a.purser.state}, second ${b.purser}`;
  for (const c of b.checks) {
    const f = a.checks.find((x) => x.check === c.check);
    if (f && f.ok !== c.ok) return `check "${c.check}": first ${String(f.ok)} (${f.detail}), second ${String(c.ok)}`;
  }
  return null;
}

// --- bundles signed here ------------------------------------------------------------------------------------------

type Alg = "es256" | "rs256" | "ml-dsa-65";
interface Passkey { cose: Uint8Array; alg: number; sign(data: Buffer): Uint8Array }

function passkey(alg: Alg): Passkey {
  if (alg === "ml-dsa-65") {
    const { publicKey, secretKey } = ml_dsa65.keygen(new Uint8Array(randomBytes(32)));
    return { alg: -49, cose: isoCBOR.encode(new Map<number, number | Uint8Array>([[1, 7], [3, -49], [-1, publicKey]])), sign: (d) => ml_dsa65.sign(d, secretKey) };
  }
  if (alg === "rs256") {
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    const j = publicKey.export({ format: "jwk" });
    return { alg: -257, cose: isoCBOR.encode(new Map<number, number | Uint8Array>([[1, 3], [3, -257], [-1, Buffer.from(j.n!, "base64url")], [-2, Buffer.from(j.e!, "base64url")]])), sign: (d) => nodeSign("sha256", d, privateKey) };
  }
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const j = publicKey.export({ format: "jwk" });
  return { alg: -7, cose: isoCBOR.encode(new Map<number, number | Uint8Array>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(j.x!, "base64url")], [-3, Buffer.from(j.y!, "base64url")]])), sign: (d) => nodeSign("sha256", d, privateKey) };
}

/** Client data as made, with a byte-order mark before it, and with a byte in it that is not UTF-8. */
const UNREADABLE: readonly [string, (cdj: Buffer) => Buffer][] = [
  ["as made", (c) => c],
  ["a byte-order mark", (c) => Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), c])],
  ["a byte that is not UTF-8", (c) => Buffer.from(c.map((x) => (x === 0x7e ? 0xff : x)))],
];

/** The template re-signed by a new passkey (scheme v1, made after the switch), optionally countersigned by Purser. */
function signedBundle(template: J, alg: Alg, purser: ProofSigner | null, client: J = {}, change: (cdj: Buffer) => Buffer = (c) => c): J {
  const b = clone(template);
  b.made_at = "2026-12-10T10:00:00.000Z";
  b.challenge_scheme = "v1";
  const challenge = sha(Buffer.concat([Buffer.from("purser/approve/v1"), Buffer.from(String(b.terms_sha256), "hex")]));
  const cdj = change(Buffer.from(JSON.stringify({ type: "webauthn.get", challenge: b64u(challenge), origin: b.origin, crossOrigin: false, ...client })));
  const ad = Buffer.concat([sha(String(b.rp_id)), Buffer.from([0x05, 0, 0, 0, 1])]);
  const k = passkey(alg);
  const sig = k.sign(Buffer.concat([ad, sha(cdj)]));
  b.assertion = { credential_id: b64u(randomBytes(16)), authenticatorData: b64u(ad), clientDataJSON: b64u(cdj), signature: b64u(sig) };
  b.public_key = { format: "cose", cose: b64u(k.cose), alg: k.alg };
  return purser ? (signProofBundle(b as unknown as ProofBundle, purser) as unknown as J) : b;
}

function purserSigner(level: 65 | 87): ProofSigner {
  const key: KeyObject = generateKeyPairSync("ed25519").privateKey;
  const publicKey = rawPublicKey(key);
  return { key, publicKey, keyId: keyIdOf(publicKey), pq: mlDsaFromSeed(new Uint8Array(randomBytes(32)), level) };
}

// --- changes ------------------------------------------------------------------------------------------------------

/** mulberry32: one fixed seed, so a failure is the same failure again. */
function prng(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
type Path = (string | number)[];
function paths(v: unknown, at: Path = []): Path[] {
  const out: Path[] = at.length ? [at] : [];
  if (Array.isArray(v)) v.forEach((x, i) => out.push(...paths(x, [...at, i])));
  else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) out.push(...paths(x, [...at, k]));
  return out;
}
const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";

/** One random change at a random place of the file; `name` says what, for a failure's message. */
function mutate(base: J, r: () => number, purser: ProofSigner | null): { b: J; name: string } {
  const b = clone(base);
  const all = paths(b);
  const p = all[Math.floor(r() * all.length)]!;
  const parent = p.slice(0, -1).reduce<unknown>((o, k) => (o as J)[k as string], b) as J & unknown[];
  const key = p.at(-1)!;
  const v = parent[key as never] as unknown;
  const pick = <T>(xs: T[]): T => xs[Math.floor(r() * xs.length)]!;
  let what: string;
  const set = (x: unknown, w: string) => { (parent as J)[key as string] = x; what = w; };
  if (typeof v === "string") {
    const i = Math.floor(r() * Math.max(1, v.length));
    pick([
      () => set(v.slice(0, i) + (v[i] === "A" ? "B" : "A") + v.slice(i + 1), "one character"),
      () => set(v.slice(0, i) + B64[Math.floor(r() * 64)] + v.slice(i + 1), "one base64url character"),
      () => set(`${v}x`, "a character added"),
      () => set(v.slice(0, -1), "the last character removed"),
      () => set("", "emptied"),
      () => set(Number.isFinite(Number(v)) && v !== "" ? Number(v) : 1, "a number instead"),
      () => set(null, "null instead"),
    ])();
  } else if (typeof v === "number") {
    pick([() => set(v + 1, "+1"), () => set(v - 1, "−1"), () => set(v + 0.5, "a fraction"), () => set(String(v), "a string instead"), () => set(v + 2 ** 32, "+2^32"), () => set(-v, "negated")])();
  } else if (typeof v === "boolean") {
    pick([() => set(!v, "flipped"), () => set(String(v), "a string instead")])();
  } else if (v === null) {
    pick([() => set("x", "a string instead of null"), () => set(0, "0 instead of null")])();
  } else if (Array.isArray(v)) {
    pick([
      () => { if (v.length) v.splice(Math.floor(r() * v.length), 1); what = "an element removed"; },
      () => { if (v.length) v.push(clone(v[Math.floor(r() * v.length)])); what = "an element repeated"; },
      () => { if (v.length > 1) v.reverse(); what = "the elements reversed"; },
      () => set({}, "an object instead of an array"),
    ])();
  } else {
    const o = v as J;
    const ks = Object.keys(o);
    pick([
      () => { if (ks.length) delete o[pick(ks)]; what = "a field removed"; },
      () => { o.tampered = "1"; what = "a field added"; },
      () => set([], "an array instead of an object"),
      () => set(null, "null instead of an object"),
    ])();
  }
  // As a forger would: terms changed with their hash and canonical text recomputed; or the file re-countersigned.
  const inTerms = p[0] === "terms";
  if (inTerms && r() < 0.5) {
    try { const c = canonicalTerms(b.terms as never); b.terms_sha256 = sha(c).toString("hex"); b.canonical = c; what! += " (terms hash recomputed)"; } catch { /* terms with no canonical form */ }
  }
  let out = b;
  if (purser && p[0] !== "purser_signature" && r() < 0.25) { out = signProofBundle(b as unknown as ProofBundle, purser) as unknown as J; what! += " (re-countersigned by Purser)"; }
  return { b: out, name: `${p.join(".")}: ${what!}` };
}

// --- the bases ----------------------------------------------------------------------------------------------------

const paid = json("docs/proof/try-paid.json");
const refused = json("docs/proof/try-refused.json");
let bases: { name: string; b: J; purser: ProofSigner | null }[];

beforeAll(async () => {
  expect(await loadPq()).toBe(true);
  const p65 = purserSigner(65), p87 = purserSigner(87);
  bases = [
    { name: "the committed paid sample", b: paid, purser: null },
    { name: "the committed refused sample", b: refused, purser: null },
    ...(["es256", "rs256", "ml-dsa-65"] as const).flatMap((alg) => [
      { name: `paid, ${alg} passkey, unsigned`, b: signedBundle(paid, alg, null), purser: null },
      { name: `paid, ${alg} passkey, Purser Ed25519 + ML-DSA-65`, b: signedBundle(paid, alg, p65), purser: p65 },
      { name: `refused, ${alg} passkey, Purser Ed25519 + ML-DSA-87`, b: signedBundle(refused, alg, p87), purser: p87 },
    ]),
  ];
});

describe("two independent proof-bundle verifiers give one verdict", () => {
  it("on every base file: each is valid to both, and Purser's signature holds to both where there is one, by keys nobody pinned", async () => {
    for (const { name, b } of bases) {
      const [a, s] = [await first(b), second(b)];
      expect(disagreement(a, s), name).toBeNull();
      expect(s.ok, `${name}: ${JSON.stringify(s.checks.filter((c) => !c.ok))}`).toBe(true);
      expect(s.purser).toBe(b.purser_signature ? "unpinned" : "none");
    }
  }, 60_000);

  // One test per base file (eleven), each with its own time limit: the same changes and the same counts, checked at the
  // end, so a busy shared runner does not time out one long test (12 Dec: 120 s on CI for all eleven at once).
  const BASES = 11, tally = { tamper: 0, random: 0, refusedBoth: 0 };
  for (let k = 0; k < BASES; k++) {
    it(`on every change the tamper matrix makes (terms with the hash kept and recomputed, the envelope): both refuse each, base ${k + 1}`, async () => {
      const { name, b } = bases[k]!;
      const changed = [
        ...termChanges(b.terms as J).flatMap((c) => (["hash kept", "hash recomputed"] as const).map((v) => ({ what: `${c.path.join(".")} ${c.change} (${v})`, b: applyChange(b, c, v) }))),
        ...ENVELOPE.map((e) => { const x = clone(b); e.apply(x); return { what: `${e.field} ${e.change}`, b: x }; }),
      ];
      for (const c of changed) {
        const [a, s] = [await first(c.b), second(c.b)];
        expect(disagreement(a, s), `${name}: ${c.what}`).toBeNull();
        expect(s.ok, `${name}: ${c.what} accepted`).toBe(false);
        tally.tamper++;
      }
    }, 120_000);

    it(`on seeded random changes anywhere in the file, some re-countersigned by Purser: the same verdict, check by check, base ${k + 1}`, async () => {
      const r = prng(0x9e3779b9 + k);
      const { name, b, purser } = bases[k]!;
      for (let i = 0; i < 220; i++) {
        const m = mutate(b, r, purser);
        const [a, s] = [await first(m.b), second(m.b)];
        expect(disagreement(a, s), `${name}, change ${i}: ${m.name}`).toBeNull();
        tally.random++;
        if (!a.ok) tally.refusedBoth++;
      }
    }, 120_000);
  }

  it("covered every base: more than 500 tamper changes, 220 random changes each, at least 80% refused by both", () => {
    expect(bases.length).toBe(BASES);
    expect(tally.tamper).toBeGreaterThan(500);
    expect(tally.random).toBe(BASES * 220);
    expect(tally.refusedBoth / tally.random).toBeGreaterThan(0.8);
  });

  it("what the second found in the first: a fraction of a cent or 2^32 cents never balance (nor lines that are not a list)", async () => {
    const changes: [string, (e: J) => void][] = [
      ["413.5 cents", (e) => { ((e.lines as J[])[0]!).debit_cents = Number((e.lines as J[])[0]!.debit_cents) + 0.5; }],
      ["2^32 cents more on one side", (e) => { ((e.lines as J[])[0]!).debit_cents = Number((e.lines as J[])[0]!.debit_cents) + 2 ** 32; }],
      ["cents as a string", (e) => { ((e.lines as J[])[0]!).debit_cents = String((e.lines as J[])[0]!.debit_cents); }],
      ["lines that are not a list", (e) => { e.lines = {}; }],
    ];
    for (const [what, change] of changes) {
      const b = clone(paid);
      change(((b.ledger as J).entries as J[])[0]!);
      const [a, s] = [await first(b), second(b)];
      // Lines that are not a list stop the first verifier with an error (fails closed); the rest fail its balance.
      expect(a.checks.find((c) => c.check === "ledger balance" || c.check === "error")?.ok, what).toBe(false);
      expect(s.checks.find((c) => c.check === "ledger balance")?.ok, what).toBe(false);
      expect([a.ok, s.ok], what).toEqual([false, false]);
    }
  });

  it("an approval whose client data says anything but crossOrigin false is refused by both (24 Dec 2026)", async () => {
    for (const crossOrigin of [false, true, "true", 1, null]) {
      const b = signedBundle(paid, "es256", null, { crossOrigin });
      const [a, s] = [await first(b), second(b)];
      expect({ crossOrigin, first: a.ok, second: s.ok }).toEqual({ crossOrigin, first: crossOrigin === false, second: crossOrigin === false });
    }
  }, 60_000);

  it("client data that is not strict UTF-8 JSON is refused by both, as Purser's own checks refuse it (24 Dec 2026)", async () => {
    for (const [what, change] of UNREADABLE) {
      const b = signedBundle(paid, "es256", null, { note: "~" }, change);
      const [a, s] = [await first(b), second(b)];
      expect({ what, first: a.ok, second: s.ok }).toEqual({ what, first: what === "as made", second: what === "as made" });
    }
  }, 60_000);

  it("refusals both make: a stripped ML-DSA half, a downgrade of Purser's suite label, a foreign key, a replayed signature over other terms", async () => {
    const p = purserSigner(65);
    const signed = signedBundle(paid, "es256", p);
    const sig = signed.purser_signature as J;
    const cases: [string, J][] = [
      ["the ML-DSA half removed (classical only)", { ...signed, purser_signature: { ...sig, pq_sig: undefined } }],
      ["the suite relabelled ML-DSA-87", { ...signed, purser_signature: { ...sig, sig_scheme: "ed25519+ml-dsa-87" } }],
      ["the suite relabelled Ed25519 alone", { ...signed, purser_signature: { ...sig, sig_scheme: "ed25519" } }],
      ["another company's Purser key", signProofBundle(signedBundle(paid, "es256", null) as unknown as ProofBundle, purserSigner(65)) as unknown as J],
      ["one byte of the ML-DSA signature changed", { ...signed, purser_signature: { ...sig, pq_sig: `${String(sig.pq_sig).slice(0, -2)}${String(sig.pq_sig).endsWith("AA") ? "AB" : "AA"}` } }],
      ["the passkey's signature replayed over terms one cent higher (hash and canonical text recomputed)", (() => {
        const x = clone(signed);
        (x.terms as J).amount = "1850.01";
        x.canonical = canonicalTerms(x.terms as never);
        x.terms_sha256 = sha(String(x.canonical)).toString("hex");
        return x;
      })()],
    ];
    for (const [what, b] of cases) {
      const x = clone(b);
      const trusted = [p.publicKey, p.pq!.publicKey];
      const [a, s] = [await verifyProofBundleNode(x, { pqVerify: pqProofVerify, trusted }), verifyProofBundleIndependent(x, { suiteRefusal, trusted })];
      expect(s.ok, what).toBe(false);
      expect(a.ok, what).toBe(false);
    }
    // Pinned: only the company's own keys count.
    expect(verifyProofBundleIndependent(signed, { trusted: [p.publicKey, p.pq!.publicKey] })).toMatchObject({ ok: true, purser: "verified" });
    expect(verifyProofBundleIndependent(signed, { trusted: [purserSigner(65).publicKey] })).toMatchObject({ ok: false, purser: "failed" });
  }, 60_000);
});
