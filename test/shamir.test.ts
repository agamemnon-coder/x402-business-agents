// Threshold secret sharing for key backup (src/crypto/shamir.ts; docs/security/key-management.md, "Splitting the root
// keys"). Any k of n shares recover the secret; k-1 are refused, and are consistent with every possible secret (only the
// commitment tells the true one); a damaged, altered or foreign share, or one given twice, is refused, never recovered
// from. GF(2^8) is checked against FIPS 197's worked examples and an independent log/exp table.
import fc from "fast-check";
import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  combineShares, encodeShare, gfInv, gfMul, MAX_SECRET_BYTES, parseShare, ShamirError, shareCheck, splitSecret, type Share, type ShamirErrorCode,
} from "../src/crypto/shamir.js";

const code = (f: () => unknown): ShamirErrorCode | "none" => {
  try { f(); return "none"; } catch (e) { if (e instanceof ShamirError) return e.code; throw e; }
};
const hexOf = (b: Uint8Array) => Buffer.from(b).toString("hex");
/** A share altered on purpose: the change, and its check recomputed as an attacker can. */
const forge = (s: Share, change: Partial<Omit<Share, "check">>): Share => { const t = { ...s, ...change }; return { ...t, check: shareCheck(t) }; };
const flipY = (s: Share, byte = 0, mask = 0x01): string => {
  const y = Buffer.from(s.y, "hex");
  y[byte] = y[byte]! ^ mask;
  return y.toString("hex");
};

function* subsetsOf<T>(items: T[]): Generator<T[]> {
  for (let m = 1; m < 1 << items.length; m++) yield items.filter((_, i) => m & (1 << i));
}

describe("GF(2^8)", () => {
  it("multiplies as FIPS 197 says ({57}·{83} = {c1}, {57}·{13} = {fe}) and as an independent log/exp table does", () => {
    expect(gfMul(0x57, 0x83)).toBe(0xc1);
    expect(gfMul(0x57, 0x13)).toBe(0xfe);
    // Reference: powers of the generator 3, built by repeated x·3 = x ^ xtime(x).
    const exp: number[] = [];
    const log: number[] = new Array(256).fill(-1);
    for (let i = 0, v = 1; i < 255; i++) {
      exp.push(v); log[v] = i;
      const xt = ((v << 1) ^ (v & 0x80 ? 0x1b : 0)) & 0xff;
      v = xt ^ v;
    }
    for (let a = 0; a < 256; a++) for (let b = 0; b < 256; b++) {
      const want = a === 0 || b === 0 ? 0 : exp[(log[a]! + log[b]!) % 255]!;
      if (gfMul(a, b) !== want) expect({ a, b, got: gfMul(a, b) }).toEqual({ a, b, got: want });
    }
  });

  it("inverts every non-zero element, and refuses 0", () => {
    for (let a = 1; a < 256; a++) expect(gfMul(a, gfInv(a))).toBe(1);
    expect(code(() => gfInv(0))).toBe("bad_parameters");
  });
});

describe("splitting and combining", () => {
  it("recovers the secret from every set of at least k shares, for every 2 <= k <= n <= 6", () => {
    const secret = new Uint8Array(randomBytes(33));
    for (let n = 2; n <= 6; n++) for (let k = 2; k <= n; k++) {
      const { shares } = splitSecret(secret, { k, n });
      for (const subset of subsetsOf(shares)) {
        if (subset.length >= k) expect(hexOf(combineShares(subset))).toBe(hexOf(secret));
        else expect(code(() => combineShares(subset))).toBe("too_few_shares");
      }
    }
  });

  it("takes the shares in any order, and round-trips through the share file", () => {
    const secret = new Uint8Array(randomBytes(32));
    const { shares } = splitSecret(secret, { k: 3, n: 5, labels: ["CFO", "Second director", "Offline safe", "Notary", "Bank box"] });
    const files = shares.map((s) => parseShare(encodeShare(s)));
    expect(files).toEqual(shares);
    expect(hexOf(combineShares([files[4]!, files[0]!, files[2]!]))).toBe(hexOf(secret));
    expect(shares.map((s) => s.label)).toEqual(["CFO", "Second director", "Offline safe", "Notary", "Bank box"]);
  });

  it("puts the secret in no share, and two splits of one secret share nothing", () => {
    const secret = new Uint8Array(randomBytes(32));
    const a = splitSecret(secret, { k: 2, n: 3 });
    const b = splitSecret(secret, { k: 2, n: 3 });
    for (const s of a.shares) {
      const text = encodeShare(s);
      expect(text).not.toContain(hexOf(secret));
      expect(text).not.toContain(Buffer.from(secret).toString("base64"));
    }
    expect(a.setId).not.toBe(b.setId);
    expect(a.commitment).not.toBe(b.commitment); // salted with the set id: two sets of one secret are not linkable
    expect(a.shares.map((s) => s.y)).not.toEqual(b.shares.map((s) => s.y));
  });

  it("handles the edge values: 1 byte, the largest secret, all-zero and all-0xff bytes, k = n, n = 255", () => {
    for (const secret of [new Uint8Array([0]), new Uint8Array([0xff]), new Uint8Array(32), new Uint8Array(32).fill(0xff), new Uint8Array(randomBytes(MAX_SECRET_BYTES))]) {
      const { shares } = splitSecret(secret, { k: 2, n: 3 });
      expect(hexOf(combineShares([shares[2]!, shares[1]!]))).toBe(hexOf(secret));
    }
    const s = new Uint8Array(randomBytes(4));
    const all = splitSecret(s, { k: 255, n: 255 }).shares;
    expect(hexOf(combineShares(all))).toBe(hexOf(s));
    expect(code(() => combineShares(all.slice(1)))).toBe("too_few_shares");
    const wide = splitSecret(s, { k: 2, n: 255 }).shares;
    expect(hexOf(combineShares([wide[0]!, wide[254]!]))).toBe(hexOf(s));
    expect(wide[254]!.x).toBe(255);
    const exact = splitSecret(s, { k: 2, n: 2 }).shares;
    expect(hexOf(combineShares(exact))).toBe(hexOf(s));
  });

  it("refuses bad parameters: k < 2, k > n, n > 255, fractions, an empty or too large secret, labels that do not fit", () => {
    const s = new Uint8Array([1, 2, 3]);
    expect(code(() => splitSecret(s, { k: 1, n: 3 }))).toBe("bad_parameters");
    expect(code(() => splitSecret(s, { k: 0, n: 3 }))).toBe("bad_parameters");
    expect(code(() => splitSecret(s, { k: 4, n: 3 }))).toBe("bad_parameters");
    expect(code(() => splitSecret(s, { k: 2, n: 256 }))).toBe("bad_parameters");
    expect(code(() => splitSecret(s, { k: 2.5, n: 3 }))).toBe("bad_parameters");
    expect(code(() => splitSecret(new Uint8Array(0), { k: 2, n: 3 }))).toBe("bad_secret");
    expect(code(() => splitSecret(new Uint8Array(MAX_SECRET_BYTES + 1), { k: 2, n: 3 }))).toBe("bad_secret");
    expect(code(() => splitSecret(s, { k: 2, n: 3, labels: ["a", "b"] }))).toBe("bad_parameters");
    expect(code(() => splitSecret(s, { k: 2, n: 3, labels: ["a", "a", "b"] }))).toBe("bad_parameters");
    expect(code(() => splitSecret(s, { k: 2, n: 3, labels: ["a", "b", "../c"] }))).toBe("bad_parameters");
  });
});

describe("what k-1 shares give away: nothing usable", () => {
  it("are refused as too few", () => {
    const { shares } = splitSecret(new Uint8Array(randomBytes(32)), { k: 3, n: 5 });
    expect(code(() => combineShares(shares.slice(0, 2)))).toBe("too_few_shares");
    expect(code(() => combineShares([]))).toBe("too_few_shares");
  });

  it("combined as if they were enough (k lowered and the check recomputed), fail the commitment", () => {
    const secret = new Uint8Array(randomBytes(32));
    const { shares } = splitSecret(secret, { k: 3, n: 5 });
    const lowered = shares.slice(0, 2).map((s) => forge(s, { k: 2 }));
    expect(code(() => combineShares(lowered))).toBe("commitment_mismatch");
  });

  it("are consistent with every possible secret: only the commitment tells the true one", () => {
    // k = 3: two real shares, and for each of the 256 values a one-byte secret could take, the third point of the
    // polynomial through (0, guess) and the two real shares. Each guess makes a valid-looking set; exactly one of the
    // 256 matches the commitment, so the two shares alone favour no value.
    const secret = new Uint8Array([0xa7]);
    const { shares } = splitSecret(secret, { k: 3, n: 3 });
    const [s1, s2] = [shares[0]!, shares[1]!];
    const y1 = parseInt(s1.y, 16);
    const y2 = parseInt(s2.y, 16);
    const lag = (xs: number[], ys: number[], at: number) => xs.reduce((acc, xi, i) => {
      let w = 1;
      xs.forEach((xj, j) => { if (j !== i) w = gfMul(w, gfMul(at ^ xj, gfInv(xi ^ xj))); });
      return acc ^ gfMul(ys[i]!, w);
    }, 0);
    const accepted: number[] = [];
    for (let guess = 0; guess < 256; guess++) {
      const y3 = lag([0, 1, 2], [guess, y1, y2], 3);
      const third = forge(shares[2]!, { y: y3.toString(16).padStart(2, "0") });
      const c = code(() => combineShares([s1, s2, third]));
      expect(["none", "commitment_mismatch"]).toContain(c);
      if (c === "none") accepted.push(guess);
    }
    expect(accepted).toEqual([0xa7]);
  });
});

describe("refusals", () => {
  const secret = new Uint8Array(randomBytes(32));
  const { shares } = splitSecret(secret, { k: 2, n: 3, labels: ["CFO", "Director", "Safe"] });

  it("a damaged share (a byte changed, its check not recomputed) is named and refused before anything is combined", () => {
    const damaged = { ...shares[1]!, y: flipY(shares[1]!) };
    expect(code(() => parseShare(encodeShare(damaged)))).toBe("bad_share");
    expect(() => parseShare(encodeShare(damaged), "director.json")).toThrow(/director\.json \(share 2 of 3, Director\) is damaged/);
    expect(code(() => parseShare(encodeShare({ ...shares[0]!, label: "Someone else" })))).toBe("bad_share");
  });

  it("an altered share (its check recomputed) fails the commitment with k shares, and is named with more", () => {
    const altered = forge(shares[1]!, { y: flipY(shares[1]!, 7, 0x80) });
    expect(code(() => combineShares([shares[0]!, altered]))).toBe("commitment_mismatch");
    expect(() => combineShares([shares[0]!, altered, shares[2]!])).toThrow(/share 2 \(Director\) does not match the others/);
    expect(code(() => combineShares([shares[0]!, altered, shares[2]!]))).toBe("inconsistent_shares");
  });

  it("an altered k, n, length or commitment is a share of another set", () => {
    expect(code(() => combineShares([shares[0]!, forge(shares[1]!, { k: 3 })]))).toBe("mixed_sets");
    expect(code(() => combineShares([shares[0]!, forge(shares[1]!, { commitment: "0".repeat(64) })]))).toBe("mixed_sets");
    expect(code(() => combineShares([shares[0]!, forge(shares[1]!, { set_id: "f".repeat(32) })]))).toBe("mixed_sets");
  });

  it("shares of two sets are refused, even of the same secret", () => {
    const other = splitSecret(secret, { k: 2, n: 3 }).shares;
    expect(code(() => combineShares([shares[0]!, other[1]!]))).toBe("mixed_sets");
  });

  it("the same share twice counts once, and is refused", () => {
    expect(code(() => combineShares([shares[0]!, shares[0]!]))).toBe("duplicate_x");
    expect(code(() => combineShares([shares[0]!, forge(shares[1]!, { x: 1 })]))).toBe("duplicate_x");
  });

  it("a share file that is not strictly a share is refused: x = 0, x > n, k > n, an unknown field, a short y, not JSON", () => {
    const text = (s: object) => JSON.stringify(s);
    const s = shares[0]!;
    expect(code(() => parseShare(text(forge(s, { x: 0 }))))).toBe("bad_share");
    expect(code(() => parseShare(text(forge(s, { x: 4 }))))).toBe("bad_share");
    expect(code(() => parseShare(text(forge(s, { k: 4 }))))).toBe("bad_share");
    expect(code(() => parseShare(text({ ...s, secret: "00" })))).toBe("bad_share");
    expect(code(() => parseShare(text(forge(s, { y: s.y.slice(2) }))))).toBe("bad_share");
    expect(code(() => parseShare(text({ ...s, version: 2 })))).toBe("bad_share");
    expect(code(() => parseShare("not json"))).toBe("bad_share");
    expect(code(() => parseShare("[]"))).toBe("bad_share");
  });
});

describe("properties, over random secrets and thresholds", () => {
  const setup = fc.record({
    secret: fc.uint8Array({ minLength: 1, maxLength: 64 }),
    n: fc.integer({ min: 2, max: 10 }),
    kFrac: fc.double({ min: 0, max: 1, noNaN: true }),
    seed: fc.integer(),
  }).map(({ secret, n, kFrac, seed }) => ({ secret, n, k: 2 + Math.min(n - 2, Math.floor(kFrac * (n - 1))), seed }));

  /** A shuffled pick of m shares, from the seed. */
  const pick = (shares: Share[], m: number, seed: number) => {
    const a = [...shares];
    let r = seed >>> 0;
    for (let i = a.length - 1; i > 0; i--) { r = (Math.imul(r, 1664525) + 1013904223) >>> 0; const j = r % (i + 1); [a[i], a[j]] = [a[j]!, a[i]!]; }
    return a.slice(0, m);
  };

  it("any k or more shares recover the secret; k-1 are refused", () => {
    fc.assert(fc.property(setup, fc.nat(), ({ secret, n, k, seed }, extra) => {
      const { shares } = splitSecret(secret, { k, n });
      const m = k + (extra % (n - k + 1));
      expect(hexOf(combineShares(pick(shares, m, seed)))).toBe(hexOf(secret));
      expect(code(() => combineShares(pick(shares, k - 1, seed)))).toBe("too_few_shares");
    }), { numRuns: 200 });
  });

  it("any one byte altered in any share of a k-set is refused, never recovered from", () => {
    fc.assert(fc.property(setup, fc.nat(), fc.integer({ min: 1, max: 255 }), ({ secret, n, k, seed }, at, mask) => {
      const { shares } = splitSecret(secret, { k, n });
      const set = pick(shares, k, seed);
      const victim = at % k;
      set[victim] = forge(set[victim]!, { y: flipY(set[victim]!, at % secret.length, mask) });
      expect(code(() => combineShares(set))).toBe("commitment_mismatch");
    }), { numRuns: 200 });
  });
});
