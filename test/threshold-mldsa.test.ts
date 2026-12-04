// Threshold ML-DSA, the research prototype (src/crypto/threshold/mlDsa.ts, docs/security/threshold-mldsa.md): t of n
// parties produce ONE signature that @noble/post-quantum's unmodified ml_dsa verify accepts under ONE standard public
// key; one share cannot sign; a party that cheats is named or the run aborts, never a wrong signature; a signature over
// other terms fails; nothing a party sends carries a secret; and the crypto-agility switch keeps it off by default.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { inspect } from "node:util";
import { ml_dsa44, ml_dsa65, ml_dsa87 } from "@noble/post-quantum/ml-dsa.js";
import { afterEach, describe, expect, it } from "vitest";
import { CRYPTO_ALLOW_LIST, CRYPTO_DISABLE_ENV, KNOWN_SCHEMES, setCryptoOverride } from "../src/config/cryptoAgility.js";
import { secureRandomBytes } from "../src/crypto/random.js";
import {
  combine, dealerKeygen, exportKeyShare, importKeyShare, LAB, partitionFor, round1, round2, round3, runLocally, subsetsOf, THRESHOLD_SCHEME_IDS,
  thresholdParams, thresholdSchemeRefusal, ThresholdMlDsaError, type GroupInfo, type KeyShare, type Level, type Round2Message, type Round3Message,
} from "../src/crypto/threshold/mlDsa.js";
import * as R from "../src/crypto/threshold/mlDsaRing.js";

const SLOW = 120_000;
const lab = { lab: LAB } as const;
const VERIFY = { 44: ml_dsa44, 65: ml_dsa65, 87: ml_dsa87 } as const;
const utf8 = (s: string) => new TextEncoder().encode(s);
// What a notary co-signs today, as one common message every signer of a quorum must agree on (docs/security/threshold-mldsa.md).
const TERMS = utf8(JSON.stringify({ terms_sha256: "9f2c6a1e5d0b4c3a8e7f6d5c4b3a29180716253443526170819a0b1c2d3e4f50", request_id: "req_ap_2026_0042" }));
const OTHER_TERMS = utf8(JSON.stringify({ terms_sha256: "9f2c6a1e5d0b4c3a8e7f6d5c4b3a29180716253443526170819a0b1c2d3e4f51", request_id: "req_ap_2026_0042" }));
const CONTEXT = utf8("purser.notary/threshold-v0");

afterEach(() => { setCryptoOverride(null); delete process.env[CRYPTO_DISABLE_ENV]; });

const keys = new Map<string, { group: GroupInfo; shares: KeyShare[] }>();
function keyFor(level: Level, t: number, n: number) {
  const id = `${level}/${t}/${n}`;
  if (!keys.has(id)) keys.set(id, dealerKeygen({ level, t, n }, lab));
  return keys.get(id)!;
}

/** One attempt, every round by hand, with hooks where a cheating party or coordinator steps in. */
function attempt(group: GroupInfo, shares: KeyShare[], act: number[], o: { messageFor?: (party: number) => Uint8Array; r2?: (m: Round2Message[]) => Round2Message[]; r3?: (m: Round3Message[]) => Round3Message[] } = {}) {
  const session = secureRandomBytes(32);
  const one = act.map((i) => round1(shares.find((s) => s.party === i)!, session, lab));
  const r1 = one.map((x) => x.message);
  const r2 = one.map((x) => round2(x.state, { act, message: o.messageFor?.(x.state.share.party) ?? TERMS, context: CONTEXT, round1: r1 }));
  const r2sent = o.r2 ? o.r2(r2) : r2;
  const r3 = one.map((x) => round3(x.state, { round2: r2sent }));
  const r3sent = o.r3 ? o.r3(r3) : r3;
  const run = () => combine(group, { session: Buffer.from(session).toString("hex"), act, message: TERMS, context: CONTEXT, round1: r1, round2: r2sent, round3: r3sent }, lab);
  return { one, r1, r2, r3, run };
}

const codeOf = (f: () => unknown): { code: string; parties: readonly number[] } => {
  try { f(); } catch (e) { if (e instanceof ThresholdMlDsaError) return { code: e.code, parties: e.parties }; throw e; }
  return { code: "none", parties: [] };
};

describe("FIPS 204 arithmetic, checked against an independent implementation", () => {
  it.each([44, 65, 87] as const)("ML-DSA-%i: the public key computed here from @noble's secret key is @noble's public key", (level) => {
    const p = R.ML_DSA[level];
    const { publicKey, secretKey } = VERIFY[level].keygen();
    const bits = p.eta === 2 ? 3 : 4;
    let off = 128; // ρ, K, tr (FIPS 204 skEncode, Algorithm 24)
    const read = (count: number) => Array.from({ length: count }, () => { const len = 32 * bits; const v = R.unpackBits(secretKey.slice(off, off + len), bits, R.N); off += len; return Int32Array.from(v, (x) => p.eta - x); });
    const s1 = read(p.l), s2 = read(p.k);
    const rho = secretKey.slice(0, 32);
    const t = R.addVec(R.matVec(R.expandA(rho, p), s1.map(R.nttOf)), s2.map((x) => Int32Array.from(x, R.modQ)));
    expect(Buffer.from(R.pkEncode(rho, t.map((x) => Int32Array.from(x, R.power2RoundHigh)))).equals(Buffer.from(publicKey))).toBe(true);
  });

  it("NTT and its inverse round-trip, and multiply as the negacyclic ring does", () => {
    const a = Int32Array.from({ length: R.N }, (_, i) => (i * 7919) % R.Q), b = Int32Array.from({ length: R.N }, (_, i) => (i === 1 ? 1 : 0));
    expect(Array.from(R.invNtt(R.nttOf(a)))).toEqual(Array.from(a));
    // a·X: coefficients shift up by one, the top one wraps with its sign flipped (X^256 = -1).
    const ax = R.invNtt(R.pointwise(R.nttOf(a), R.nttOf(b)));
    expect(ax[0]).toBe(R.modQ(-a[255]!));
    expect(Array.from(ax.slice(1))).toEqual(Array.from(a.slice(0, 255)));
  });
});

describe("the kill switch: off by default", () => {
  it("the switch knows the three levels and its committed list names none of them", () => {
    expect([...KNOWN_SCHEMES["threshold-signature"]].sort()).toEqual(Object.values(THRESHOLD_SCHEME_IDS).sort());
    expect(CRYPTO_ALLOW_LIST["threshold-signature"]).toEqual([]);
    for (const level of [44, 65, 87] as const) expect(thresholdSchemeRefusal(level)).toMatch(/disabled by the crypto-agility switch/);
  });

  it("every entry point refuses without the prototype's acknowledgement, naming the switch; no override can turn it on", () => {
    const { group, shares } = keyFor(65, 2, 3);
    for (const f of [() => dealerKeygen({ level: 65, t: 2, n: 3 }), () => round1(shares[0]!, secureRandomBytes(32)), () => importKeyShare(exportKeyShare(shares[0]!)),
      () => combine(group, { session: "00".repeat(32), act: [0, 1], message: TERMS, round1: [], round2: [], round3: [] })]) {
      expect(codeOf(f).code).toBe("disabled");
      expect(() => f()).toThrow(/threshold-signature:purser\.thmldsa\/ml-dsa-65\/v0 is disabled by the crypto-agility switch/);
    }
    setCryptoOverride({ allow: { "threshold-signature": [...KNOWN_SCHEMES["threshold-signature"]] } });
    expect(thresholdSchemeRefusal(65)).not.toBeNull();
    expect(() => round1(shares[0]!, secureRandomBytes(32), { lab: "yes" as typeof LAB })).toThrow(/crypto-agility switch/);
  });

  it("nothing on the money path imports it: no module outside its own folder does", () => {
    const hits: string[] = [];
    const walk = (dir: string) => {
      for (const f of readdirSync(dir)) {
        const p = join(dir, f);
        if (f === "node_modules" || f === "dist" || p === join("src", "crypto", "threshold")) continue;
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(ts|js|mjs)$/.test(f) && /(from|import)\s*\(?\s*["'][^"']*threshold\/mlDsa/.test(readFileSync(p, "utf8"))) hits.push(p);
      }
    };
    for (const d of ["src", "cloud/src", "notary/src", "worker/src"]) walk(d);
    expect(hits).toEqual([]);
  });
});

describe("parameters and the share partition (the paper's Alg. 6)", () => {
  it("2-of-3 at ML-DSA-65 uses the paper's Figure 10 row", () => {
    expect(thresholdParams(65, 2, 3)).toMatchObject({ K: 5, nu: 6, r: 540212, rPrime: 540378, dim: 2816 });
    expect(thresholdParams(44, 2, 3)).toMatchObject({ K: 3, nu: 3, r: 310060, rPrime: 310138 });
    expect(thresholdParams(87, 2, 3)).toMatchObject({ K: 4, nu: 7, r: 631601, rPrime: 631703 });
    expect(codeOf(() => thresholdParams(65, 1, 3)).code).toBe("bad_parameters");
    expect(codeOf(() => thresholdParams(65, 2, 7)).code).toBe("bad_parameters");
  });

  it("for every 2 ≤ t ≤ n ≤ 6 and every signing set: each secret used exactly once, by a signer who holds it, balanced", () => {
    for (let n = 2; n <= 6; n++) for (let t = 2; t <= n; t++) {
      const sets = subsetsOf(t, n);
      const binom = (a: number, b: number): number => (b === 0 ? 1 : (binom(a, b - 1) * (a - b + 1)) / b);
      for (let mask = 0; mask < 1 << n; mask++) {
        const act = Array.from({ length: n }, (_, i) => i).filter((i) => mask & (1 << i));
        if (act.length !== t) continue;
        const part = partitionFor(t, n, act);
        const used = [...part.values()].flat().sort((a, b) => a - b);
        expect({ t, n, act, used }).toEqual({ t, n, act, used: [...sets].sort((a, b) => a - b) });
        for (const [party, ms] of part) {
          for (const m of ms) expect(m & (1 << party)).not.toBe(0);
          expect(ms.length).toBeLessThanOrEqual(Math.ceil(binom(n, t - 1) / t));
        }
      }
    }
  });
});

describe("t of n make one standard ML-DSA signature", () => {
  it.each([[0, 1], [0, 2], [1, 2]])("2-of-3, ML-DSA-65, signers %i and %i: the unmodified @noble ml_dsa65.verify accepts it", (a, b) => {
    const { group, shares } = keyFor(65, 2, 3);
    const { signature, attempts } = runLocally(group, shares, { act: [a, b], message: TERMS, context: CONTEXT }, lab);
    expect(signature).toHaveLength(3309);
    expect(group.publicKey).toHaveLength(1952);
    expect(ml_dsa65.verify(signature, TERMS, group.publicKey, { context: CONTEXT })).toBe(true);
    expect(attempts.at(-1)!.ok).toBe(true);
  }, SLOW);

  it.each([[44, 2, 3], [87, 2, 3], [65, 2, 2], [65, 3, 3], [44, 2, 5], [44, 3, 5]] as const)("ML-DSA-%i, %i-of-%i: accepted by the standard verifier", (level, t, n) => {
    const { group, shares } = keyFor(level, t, n);
    const act = Array.from({ length: t }, (_, i) => n - 1 - i).sort();
    const { signature } = runLocally(group, shares, { act, message: TERMS }, lab);
    expect(VERIFY[level].verify(signature, TERMS, group.publicKey)).toBe(true);
  }, SLOW);

  it("a key share survives its file: exported, parsed back, it still signs", () => {
    const { group, shares } = keyFor(65, 2, 3);
    const back = importKeyShare(JSON.parse(JSON.stringify(exportKeyShare(shares[1]!))), lab);
    const { signature } = runLocally(group, [shares[0]!, back], { act: [0, 1], message: TERMS }, lab);
    expect(ml_dsa65.verify(signature, TERMS, group.publicKey)).toBe(true);
  }, SLOW);
});

describe("one share cannot sign", () => {
  it("fewer than t signers are refused at every round and at combine", () => {
    const { group, shares } = keyFor(65, 2, 3);
    const { state, message } = round1(shares[0]!, secureRandomBytes(32), lab);
    expect(codeOf(() => round2(state, { act: [0], message: TERMS, round1: [message] }))).toEqual({ code: "too_few_participants", parties: [] });
    expect(codeOf(() => combine(group, { session: message.session, act: [0], message: TERMS, round1: [message], round2: [], round3: [] }, lab)).code).toBe("too_few_participants");
    expect(codeOf(() => runLocally(group, shares, { act: [2], message: TERMS }, lab)).code).toBe("too_few_participants");
  });

  it("a party playing a second signer with the secrets it holds (the one it lacks set to zero) is named, and gets no signature", () => {
    const { group, shares } = keyFor(65, 2, 3);
    const mine = exportKeyShare(shares[0]!); // party 0 holds the sets {0,1} and {0,2}; {1,2} it never saw
    const zero = { s1: Array.from({ length: 5 }, () => new Array<number>(R.N).fill(0)), s2: Array.from({ length: 6 }, () => new Array<number>(R.N).fill(0)) };
    const forged = importKeyShare({ ...mine, party: 1, secrets: [mine.secrets.find((s) => s.set === 0b011)!, { set: 0b110, ...zero }] }, lab);
    expect(codeOf(() => runLocally(group, [shares[0]!, forged], { act: [0, 1], message: TERMS }, lab))).toEqual({ code: "bad_share", parties: [1] });
    // Without the verification shares nobody is named, but nothing verifies either: every attempt aborts.
    const blind: GroupInfo = { level: group.level, t: group.t, n: group.n, publicKey: group.publicKey };
    expect(codeOf(() => runLocally(blind, [shares[0]!, forged], { act: [0, 1], message: TERMS, maxAttempts: 6 }, lab)).code).toBe("no_valid_signature");
  }, SLOW);
});

describe("a cheating party or coordinator: named, or the run aborts, never a wrong signature", () => {
  /** An attempt in which party 2 answered at least one instance, so its answer can be tampered with. */
  function answeredBy2(group: GroupInfo, shares: KeyShare[], tamper: (m: Round3Message) => Round3Message) {
    for (;;) {
      let any = false;
      const a = attempt(group, shares, [0, 2], { r3: (ms) => ms.map((m) => (m.party === 2 && m.responses.some((r) => r !== null) ? ((any = true), tamper(m)) : m)) });
      if (any) return a;
    }
  }
  const nudged = (m: Round3Message): Round3Message => ({
    ...m,
    responses: m.responses.map((r) => { if (r === null) return null; const z = R.unpackSigned24(new Uint8Array(Buffer.from(r, "base64")), 5); z[0]![0] = z[0]![0]! + 1; return Buffer.from(R.packSigned24(z)).toString("base64"); }),
  });

  it("a response off by one coefficient is named (bad_share); without verification shares the run aborts", () => {
    const { group, shares } = keyFor(65, 2, 3);
    expect(codeOf(answeredBy2(group, shares, nudged).run)).toEqual({ code: "bad_share", parties: [2] });
    const blind: GroupInfo = { level: group.level, t: group.t, n: group.n, publicKey: group.publicKey };
    for (let i = 0; i < 3; i++) expect(codeOf(answeredBy2(blind, shares, nudged).run).code).toBe("no_valid_signature");
  }, SLOW);

  it("a response replayed from another session is named", () => {
    const { group, shares } = keyFor(65, 2, 3);
    const old = answeredBy2(group, shares, (m) => m).r3.find((m) => m.party === 2)!;
    expect(codeOf(answeredBy2(group, shares, (m) => ({ ...m, responses: old.responses })).run)).toEqual({ code: "bad_share", parties: [2] });
  }, SLOW);

  it("a reveal that does not match its round-1 hash is named, by the honest signer and by combine", () => {
    const { group, shares } = keyFor(65, 2, 3);
    const other = attempt(group, shares, [0, 2]).r2.find((m) => m.party === 2)!;
    const swap = (ms: Round2Message[]) => ms.map((m) => (m.party === 2 ? { ...m, w: other.w } : m));
    // The honest signer (party 0) checks every reveal before it answers, and refuses.
    expect(codeOf(() => attempt(group, shares, [0, 2], { r2: swap }))).toEqual({ code: "commitment_mismatch", parties: [2] });
    // So does combine, before it reads any response.
    const a = attempt(group, shares, [0, 2]);
    const session = a.r1[0]!.session;
    expect(codeOf(() => combine(group, { session, act: [0, 2], message: TERMS, context: CONTEXT, round1: a.r1, round2: swap(a.r2), round3: a.r3 }, lab))).toEqual({ code: "commitment_mismatch", parties: [2] });
  }, SLOW);

  it("a coordinator who shows one signer other terms is caught: transcript_mismatch, naming that signer", () => {
    const { group, shares } = keyFor(65, 2, 3);
    const a = attempt(group, shares, [0, 2], { messageFor: (p) => (p === 0 ? OTHER_TERMS : TERMS) });
    expect(codeOf(a.run)).toEqual({ code: "transcript_mismatch", parties: [0] });
  }, SLOW);

  it("signer state is single use: round 2 and round 3 run once; a party outside the set, or a malformed message, is refused", () => {
    const { shares } = keyFor(65, 2, 3);
    const session = secureRandomBytes(32);
    const a = round1(shares[0]!, session, lab), b = round1(shares[1]!, session, lab);
    const r1 = [a.message, b.message];
    const r2 = [round2(a.state, { act: [0, 1], message: TERMS, round1: r1 }), round2(b.state, { act: [0, 1], message: TERMS, round1: r1 })];
    expect(codeOf(() => round2(a.state, { act: [0, 1], message: TERMS, round1: r1 })).code).toBe("state_reused");
    round3(a.state, { round2: r2 });
    expect(codeOf(() => round3(a.state, { round2: r2 })).code).toBe("state_reused");
    const c = round1(shares[2]!, session, lab);
    expect(codeOf(() => round2(c.state, { act: [0, 1], message: TERMS, round1: r1 })).code).toBe("not_a_participant");
    const d = round1(shares[2]!, session, lab);
    expect(codeOf(() => round2(d.state, { act: [0, 2], message: TERMS, round1: [r1[0], { ...d.message, commitment: "zz" }] })).code).toBe("bad_message");
    expect(codeOf(() => round2(d.state, { act: [0, 2], message: TERMS, round1: [r1[0], { ...d.message, extra: 1 }] })).code).toBe("bad_message");
  }, SLOW);
});

describe("what a signature binds", () => {
  it("a signature over the terms fails for other terms, another context and another group's key", () => {
    const { group, shares } = keyFor(65, 2, 3);
    const { signature } = runLocally(group, shares, { act: [1, 2], message: TERMS, context: CONTEXT }, lab);
    expect(ml_dsa65.verify(signature, TERMS, group.publicKey, { context: CONTEXT })).toBe(true);
    expect(ml_dsa65.verify(signature, OTHER_TERMS, group.publicKey, { context: CONTEXT })).toBe(false);
    expect(ml_dsa65.verify(signature, TERMS, group.publicKey)).toBe(false);
    expect(ml_dsa65.verify(signature, TERMS, keyFor(65, 2, 2).group.publicKey, { context: CONTEXT })).toBe(false);
  }, SLOW);
});

describe("transcripts carry no secret shares", () => {
  it("every message parses to public fields only, and none contains any secret polynomial, partial sum or share file", () => {
    const { group, shares } = keyFor(65, 2, 3);
    const a = attempt(group, shares, [0, 1]);
    const sent = JSON.stringify({ r1: a.r1, r2: a.r2, r3: a.r3 });
    for (const m of a.r1) expect(Object.keys(m).sort()).toEqual(["commitment", "level", "party", "scheme", "session"]);
    for (const m of a.r2) expect(Object.keys(m).sort()).toEqual(["party", "scheme", "session", "w"]);
    for (const m of a.r3) expect(Object.keys(m).sort()).toEqual(["party", "responses", "scheme", "session", "transcript"]);
    // Every secret polynomial, each set's and each signer's partial sum, in every encoding a leak could take.
    const polys: Int32Array[] = [];
    for (const s of shares) for (const x of exportKeyShare(s).secrets) for (const p of [...x.s1, ...x.s2]) polys.push(Int32Array.from(p));
    const encodings = (p: Int32Array) => {
      const b24 = R.packSigned24([p]), b4 = R.packBits(Array.from(p, (c) => 4 - c), 4), bq = R.packModQ([Int32Array.from(p, R.modQ)]);
      return [b24, b4, bq].flatMap((b) => [Buffer.from(b).toString("base64").slice(4, 40), Buffer.from(b).toString("hex").slice(8, 80)]);
    };
    for (const p of polys) for (const e of encodings(p)) expect(sent.includes(e)).toBe(false);
    expect(sent).not.toMatch(/"s1"|"s2"|secrets/);
  }, SLOW);

  it("key shares and signer state print as redacted: JSON, util.inspect and Object.keys show no secret", () => {
    const { shares } = keyFor(65, 2, 3);
    const share = shares[0]!;
    const { state } = round1(share, secureRandomBytes(32), lab);
    for (const shown of [JSON.stringify(share), inspect(share, { depth: 9 }), JSON.stringify(state), inspect(state, { depth: 9 }), JSON.stringify(Object.keys(share))]) {
      expect(shown).not.toMatch(/Int32Array|Float64Array|\[\s*-?\d+,\s*-?\d+,\s*-?\d+/);
    }
    expect(JSON.stringify(share)).toContain("[redacted]");
  });

  it("a destroyed share cannot start a round", () => {
    const { shares } = dealerKeygen({ level: 44, t: 2, n: 2 }, lab);
    shares[0]!.destroy();
    expect(codeOf(() => round1(shares[0]!, secureRandomBytes(32), lab)).code).toBe("bad_parameters");
    expect(() => exportKeyShare(shares[0]!)).toThrow(/destroyed/);
  });
});
