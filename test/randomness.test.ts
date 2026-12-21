// Every secret, key, nonce, challenge and token comes from the OS CSPRNG (src/crypto/random.ts), and this test holds it
// there (docs/security/post-quantum.md, "Randomness"): Math.random appears in src/, cloud/src/ and worker/src/ only
// where a reason below says it is not a secret; the named call sites draw from the secure source; and what they draw
// is fresh and full length. Payout request ids are deterministic on purpose (src/payouts/requestId.ts, invariant 3):
// they are not secrets and nothing here asks them to be random.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { decoyChallenge, newChallenge } from "../cloud/src/auth.js";
import { fromB64, randomToken } from "../cloud/src/crypto.js";
import { seal, sealKey, sealKeyring, sealWith } from "../cloud/src/sealed.js";
import type { Sql } from "../cloud/src/store.js";
import { sealText } from "../src/audit/seal.js";
import { healthTested, MAX_RANDOM_BYTES, RandomnessError, secureRandomB64u, secureRandomBytes, secureRandomHex, selfTestRandom, type RandomSource } from "../src/crypto/random.js";
import { openDb } from "../src/db/open.js";
import { openEnrolment } from "../src/passkey/ledger.js";

const ROOTS = ["src", "cloud/src", "worker/src"];

/** Math.random where it is not a secret: each file, how many uses, and why none of them needs to be unpredictable. */
const MATH_RANDOM_ALLOWED: Record<string, { uses: number; why: string }> = {
  "src/db/open.ts": { uses: 1, why: "jitter between retries on a busy SQLite lock; spreads the retries, guards nothing" },
  "src/seller/standIns.ts": { uses: 2, why: "Scenario Lab stand-ins: a made-up order nonce and transaction hash for a lab sale that reaches no chain; only distinct, never checked as secret" },
  "cloud/src/try/stage.ts": { uses: 1, why: "samples about 1% of requests to sweep old /try stage rows; housekeeping, not access" },
  "cloud/src/try/metrics.ts": { uses: 1, why: "samples a few requests to sweep old /try metric rows; housekeeping, not access" },
  "src/lib/aiChain.ts": { uses: 1, why: "full jitter between retries of a Claude call after a 429, 5xx or 529 (the default when no random is injected); spreads the retries, guards nothing" },
  "cloud/src/store.ts": { uses: 1, why: "jitter before the one retry of a plain SELECT after a transient D1 error (the default when no random is injected); spreads the retry, guards nothing" },
};

function sources(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (name !== "node_modules") out.push(...sources(p));
    } else if (/\.(ts|tsx|js|mjs)$/.test(name)) out.push(p);
  }
  return out;
}

/** The file's code lines: comment lines dropped, so a comment may name what the code must not call. */
const codeOf = (file: string): string => readFileSync(file, "utf8").split("\n").filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join("\n");
const count = (s: string, re: RegExp): number => (s.match(new RegExp(re.source, "g")) ?? []).length;

describe("Math.random stays out of anything secret", () => {
  const found = new Map<string, number>();
  for (const root of ROOTS) for (const f of sources(root)) {
    const n = count(codeOf(f), /Math\.random\b/);
    if (n) found.set(f.split("\\").join("/"), n);
  }

  it("appears only in the allow-listed files, each a non-secret use with its reason", () => {
    const unlisted = [...found.keys()].filter((f) => !(f in MATH_RANDOM_ALLOWED));
    expect(unlisted, "Math.random in a file not on the allow list: draw from src/crypto/random.ts, or list it with the reason it is no secret").toEqual([]);
    for (const [f, a] of Object.entries(MATH_RANDOM_ALLOWED)) {
      expect(a.why.length, f).toBeGreaterThan(20);
      expect(found.get(f) ?? 0, `${f}: the allow list says ${a.uses} use(s); a new one needs its own reason, a removed one its entry gone`).toBe(a.uses);
    }
  });

  it("the scan finds what it looks for (it read the trees)", () => {
    expect(found.size).toBeGreaterThan(0);
    expect(sources("src").length).toBeGreaterThan(100);
  });
});

/** Each security-relevant call site and the expression that must stand there: the secure source, its format unchanged. */
const CALL_SITES: { file: string; what: string; must: RegExp; times?: number }[] = [
  // The helpers the call sites below go through.
  { file: "cloud/src/crypto.ts", what: "cloud randomToken draws from the secure source", must: /return toB64u\(secureRandomBytes\(bytes\)\);/ },
  { file: "worker/src/core.ts", what: "relay Worker random base64url", must: /const randomB64u = secureRandomB64u;/ },
  { file: "worker/src/trySign.ts", what: "/try Worker random bytes", must: /const random = secureRandomBytes;/ },
  // WebAuthn challenges (32 bytes).
  { file: "cloud/src/auth.ts", what: "cloud sign-in, step-up and decoy challenges", must: /const challenge = randomToken\(32\);/, times: 2 },
  { file: "src/passkey/ledger.ts", what: "runner passkey enrolment challenge and user id", must: /challenge: secureRandomB64u\(32\),\s*\n\s*user_id: secureRandomB64u\(16\),/ },
  { file: "src/passkey/securityKey.ts", what: "security key enrolment challenge and user id", must: /challenge: secureRandomB64u\(32\), user_id: secureRandomB64u\(16\)/ },
  { file: "worker/src/core.ts", what: "relay phone sign-in challenge", must: /const challenge = randomB64u\(32\);/ },
  { file: "worker/src/trySign.ts", what: "/try passkey challenge", must: /const challenge = toB64u\(random\(32\)\);/ },
  // Session tokens.
  { file: "cloud/src/sessions.ts", what: "cloud session id", must: /`ses_\$\{randomToken\(12\)/ },
  { file: "src/servers/approvals.ts", what: "approvals page form token", must: /const t = secureRandomHex\(32\);/ },
  { file: "src/servers/payables.ts", what: "payables page form token", must: /const t = secureRandomHex\(32\);/ },
  { file: "worker/src/trySign.ts", what: "/try session token", must: /const token = toB64u\(random\(32\)\);/ },
  // API keys and agent tokens.
  { file: "cloud/src/auth.ts", what: "cloud API key secrets", must: /const secret = randomToken\(32\);/, times: 2 },
  // Platform admin keys: npm run cloud:admin-key draws the 32 bytes here; adminKeyOf, which /tools/admin-key runs too, makes
  // the key of exactly 32 bytes and refuses any other count (test/admin-key-page.test.ts holds the page to crypto.getRandomValues).
  { file: "cloud/src/adminKeys.ts", what: "platform admin keys", must: /random: secureRandomBytes\(32\),/ },
  { file: "cloud/src/adminKeys.ts", what: "platform admin keys: 32 bytes, no other count", must: /if \(a\.random\.length !== 32 \|\|/ },
  { file: "src/policy/principals.ts", what: "agent principal keys", must: /`pk_\$\{secureRandomB64u\(24\)\}`/ },
  { file: "src/policy/agentTokens.ts", what: "agent card tokens", must: /`ptok_\$\{secureRandomHex\(20\)\}`/ },
  { file: "src/policy/taskTokens.ts", what: "task tokens", must: /`ptask_\$\{secureRandomB64u\(24\)\}`/ },
  // Sealed data: AES-GCM with a 96-bit random IV, new for every value.
  { file: "cloud/src/sealed.ts", what: "cloud sealed tokens and fields (v1 and v2)", must: /const iv = secureRandomBytes\(12\);/, times: 2 },
  { file: "src/audit/seal.ts", what: "erasable audit text", must: /const iv = secureRandomBytes\(12\);/ },
  { file: "src/audit/seal.ts", what: "erasable audit text: a record's own key", must: /key = Buffer\.from\(secureRandomBytes\(32\)\)\.toString\("base64"\);/ },
  { file: "src/icc/auth.ts", what: "ICC request JWE content key and IV", must: /contentKey = Buffer\.from\(secureRandomBytes\(32\)\.buffer\), iv = Buffer\.from\(secureRandomBytes\(12\)\.buffer\);/ },
  // Signed-request, offer, card-action and quorum nonces.
  { file: "src/policy/agentIdentity.ts", what: "signed agent request nonce", must: /nonce: r\.nonce \?\? secureRandomB64u\(18\),/ },
  { file: "src/negotiate/offers.ts", what: "signed offer nonce", must: /nonce: o\.nonce \?\? b64u\(secureRandomBytes\(18\)\),/ },
  { file: "cloud/src/agentCards.ts", what: "agent card action nonce", must: /nonce: randomToken\(12\)/ },
  { file: "src/metal/fourEyes.ts", what: "four-eyes quorum nonce lane", must: /random: Uint8Array = secureRandomBytes\(24\)/ },
  // The salt that blinds a company's published checkpoint heads (src/witness/heads.ts): guessable, it would name the company.
  { file: "src/witness/heads.ts", what: "a company's witness salt", must: /return Buffer\.from\(secureRandomBytes\(32\)\)\.toString\("hex"\);/ },
  // Threshold ML-DSA, the prototype (src/crypto/threshold/mlDsa.ts): a predictable hyperball sample gives away a key share.
  { file: "src/crypto/threshold/mlDsa.ts", what: "threshold ML-DSA signing randomness (hyperball samples)", must: /const rnd = secureRandomBytes\(m \* 8\);/ },
  { file: "src/crypto/threshold/mlDsa.ts", what: "threshold ML-DSA dealer: each set's secret seed", must: /const seed = secureRandomBytes\(64\);/ },
];

describe("the secret-making call sites draw from the secure source", () => {
  it.each(CALL_SITES)("$file: $what", ({ file, must, times = 1 }) => {
    expect(count(readFileSync(file, "utf8"), must)).toBe(times);
  });

  it("the files that make WebAuthn challenges, tokens, keys and sealed IVs call no other random source", () => {
    const weak = /Math\.random|randomBytes\(|crypto\.getRandomValues\(/;
    for (const file of new Set(CALL_SITES.map((c) => c.file))) expect(weak.test(codeOf(file)), file).toBe(false);
  });
});

describe("src/crypto/random.ts", () => {
  afterEach(() => { vi.restoreAllMocks(); vi.resetModules(); });

  const fixed = (bytes: number[]): RandomSource => (into) => { into.set(bytes.slice(0, into.length)); };
  const repeating: RandomSource = (into) => { into.fill(7); };
  const replaying: RandomSource = (into) => { for (let i = 0; i < into.length; i++) into[i] = i; };

  it("its self-test refuses a source that is all zero, one byte repeated, or the same twice", () => {
    expect(() => selfTestRandom(() => {})).toThrow(/all zero/);
    expect(() => selfTestRandom(repeating)).toThrow(/one byte repeated/);
    expect(() => selfTestRandom(replaying)).toThrow(/two draws gave the same bytes/);
    expect(() => selfTestRandom(fixed(Array.from({ length: 32 }, (_, i) => (i * 37) & 0xff)))).toThrow(RandomnessError);
  });

  it("its self-test passes the OS source", () => {
    expect(() => selfTestRandom()).not.toThrow();
  });

  it("issues nothing when the OS source is broken (a stub that leaves the buffer zero)", async () => {
    vi.resetModules();
    vi.spyOn(globalThis.crypto, "getRandomValues").mockImplementation(((a: unknown) => a) as never);
    const fresh = await import("../src/crypto/random.js");
    expect(() => fresh.secureRandomBytes(32)).toThrow(/random source is broken/);
    expect(() => fresh.secureRandomB64u(32)).toThrow(/random source is broken/);
  });

  it("gives the length asked, in the formats the call sites wrote before", () => {
    expect(secureRandomBytes(12)).toHaveLength(12);
    expect(secureRandomHex(20)).toMatch(/^[0-9a-f]{40}$/);
    expect(secureRandomB64u(32)).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(secureRandomB64u(24)).toMatch(/^[A-Za-z0-9_-]{32}$/);
    // The same encoding as Node's Buffer#toString("base64url"), which the routed call sites used.
    const b = secureRandomBytes(18);
    let s = "";
    for (const x of b) s += String.fromCharCode(x);
    expect(btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")).toBe(Buffer.from(b).toString("base64url"));
    expect(() => secureRandomBytes(0)).toThrow(RangeError);
    expect(() => secureRandomBytes(MAX_RANDOM_BYTES + 1)).toThrow(RangeError);
    expect(() => secureRandomBytes(1.5)).toThrow(RangeError);
    expect(secureRandomBytes(MAX_RANDOM_BYTES)).toHaveLength(MAX_RANDOM_BYTES);
  });

  it("tests every draw, not only the first (finding 6): a source that sticks after its first draw is refused on the second", async () => {
    vi.resetModules();
    const real = globalThis.crypto.getRandomValues.bind(globalThis.crypto);
    let calls = 0;
    let stuck: Uint8Array | null = null;
    vi.spyOn(globalThis.crypto, "getRandomValues").mockImplementation(((a: Uint8Array<ArrayBuffer>) => {
      calls++;
      // The start-up self-test's two draws and the first real draw are fine; from then on it replays the last output.
      if (calls <= 3) { real(a); stuck = a.slice(); return a; }
      a.set(stuck!.subarray(0, a.length));
      return a;
    }) as never);
    const fresh = await import("../src/crypto/random.js");
    const first = fresh.secureRandomBytes(32);
    expect(first).toHaveLength(32);
    expect(() => fresh.secureRandomBytes(32)).toThrow(/a draw of 32 bytes repeats the one before it/);
    expect(() => fresh.secureRandomHex(32)).toThrow(/random source is broken/);
  });

  it("healthTested refuses a stuck, zeroed or one-byte block on any draw, and passes a working source", () => {
    let k = 0;
    const counting: RandomSource = (into) => { k++; for (let i = 0; i < into.length; i++) into[i] = (i * 31 + k * 97) & 0xff; };
    const ok = healthTested(counting);
    for (let i = 0; i < 5; i++) expect(ok(32)).toHaveLength(32);
    // Sticks after its first draw.
    const sticky = healthTested((into) => { for (let i = 0; i < into.length; i++) into[i] = (i * 13 + 5) & 0xff; });
    expect(sticky(16)).toHaveLength(16);
    expect(() => sticky(16)).toThrow(/repeats the one before it/);
    expect(() => sticky(16)).toThrow(/repeats the one before it/); // a stuck source stays refused
    // A large block is compared on its first 64 bytes, a stuck one is refused all the same.
    const big = healthTested((into) => { for (let i = 0; i < into.length; i++) into[i] = (i * 7 + 1) & 0xff; });
    big(MAX_RANDOM_BYTES);
    expect(() => big(MAX_RANDOM_BYTES)).toThrow(/repeats/);
    // An unfilled or one-byte block of 16 bytes or more, even on the very first draw.
    expect(() => healthTested(() => {})(16)).toThrow(/all zero/);
    expect(() => healthTested((into) => { into.fill(9); })(24)).toThrow(/one byte repeated/);
    // Below 16 bytes an all-zero block is not refused on its own (a working generator gives one of 4 zero bytes at 2^-32);
    // below 4 bytes neither is a repeat (it would refuse a working generator one draw in 256).
    expect(healthTested(() => {})(8)).toHaveLength(8);
    const tiny = healthTested((into) => { into.fill(1); });
    tiny(2);
    expect(tiny(2)).toHaveLength(2);
  });

  it("does not repeat: 2,000 tokens of 16 bytes are 2,000 different tokens", () => {
    const seen = new Set(Array.from({ length: 2_000 }, () => secureRandomB64u(16)));
    expect(seen.size).toBe(2_000);
  });
});

describe("what the call sites draw is fresh and full length", () => {
  const fakeSql = { run: async () => ({ changes: 1 }), first: async () => ({ n: 0 }), all: async () => [], batch: async () => {}, exec: async () => {} } as unknown as Sql;
  const now = new Date("2026-12-04T10:00:00Z");

  it("two cloud sign-in challenges differ and carry 32 bytes each", async () => {
    const a = await newChallenge(fakeSql, "t_one", now);
    const b = await newChallenge(fakeSql, "t_one", now);
    const c = await decoyChallenge(fakeSql, now);
    for (const x of [a, b, c]) {
      expect(x.challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(fromB64(x.challenge).byteLength).toBe(32);
    }
    expect(new Set([a.challenge, b.challenge, c.challenge]).size).toBe(3);
    expect(new Set([a.challenge_id, b.challenge_id, c.challenge_id]).size).toBe(3);
  });

  it("two runner passkey enrolment windows differ in challenge, user id and window id, each at full length", () => {
    const db = openDb(":memory:");
    const a = openEnrolment(db, { rpId: "purser.example", origin: "https://purser.example" }, now).window;
    const b = openEnrolment(db, { rpId: "purser.example", origin: "https://purser.example" }, now).window;
    for (const w of [a, b]) {
      expect(Buffer.from(w.challenge, "base64url")).toHaveLength(32);
      expect(w.challenge).toMatch(/^[A-Za-z0-9_-]{43}$/);
      expect(Buffer.from(w.user_id, "base64url")).toHaveLength(16);
      expect(w.window_id).toMatch(/^E-[0-9a-f]{8}$/);
    }
    expect(a.challenge).not.toBe(b.challenge);
    expect(a.user_id).not.toBe(b.user_id);
    expect(a.window_id).not.toBe(b.window_id);
  });

  it("cloud tokens are 32 random bytes and never the same twice", () => {
    const a = randomToken(32), b = randomToken(32);
    expect(fromB64(a).byteLength).toBe(32);
    expect(a).not.toBe(b);
  });

  it("cloud sealing uses a new 96-bit IV for the same value sealed twice (v1 and v2)", async () => {
    const keyB64 = Buffer.from(secureRandomBytes(32)).toString("base64");
    const key = await sealKey(keyB64);
    const v1 = [await seal(key, "same token", "aad"), await seal(key, "same token", "aad")].map((s) => s.split(".")[1]!);
    const ring = await sealKeyring(keyB64);
    const v2 = [await sealWith(ring, "oauth", "same token", "aad"), await sealWith(ring, "oauth", "same token", "aad")].map((s) => s.split(".")[2]!);
    for (const [x, y] of [v1, v2] as [string, string][]) {
      expect(fromB64(x).byteLength).toBe(12);
      expect(fromB64(y).byteLength).toBe(12);
      expect(x).not.toBe(y);
    }
  });

  it("erasable audit text sealed twice under one key has two different 96-bit IVs", () => {
    const db = openDb(":memory:");
    const a = sealText(db, "the same words", "person:u1", now);
    const b = sealText(db, "the same words", "person:u1", now);
    const blob = (ref: string) => Buffer.from((db.prepare("SELECT sealed FROM audit_blobs WHERE sha256 = ?").get(ref) as { sealed: string }).sealed, "base64");
    expect(a.erasable).not.toBe(b.erasable);
    expect(blob(a.erasable).subarray(0, 12).equals(blob(b.erasable).subarray(0, 12))).toBe(false);
  });
});
