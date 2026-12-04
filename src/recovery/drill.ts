// The yearly recovery drill (docs/security/recovery-keys.md): k custodians bring their shares of a Shamir-split root
// (npm run key-split, src/crypto/shamir.ts) to one offline computer, and the drill shows that they still recover the
// key, without the key ever being written, printed or kept: the shares are combined in memory, the public fingerprint
// of what they recover is compared with the one on record, and the recovered bytes are overwritten before the drill
// reports. The record says which shares came (their x and custody category, never a custodian's name or the label
// written on the share), whether the set's commitment held, and whether the fingerprint matched.
//
// Fingerprints, by what the root is:
//   ed25519-pkcs8-pem  the runner's checkpoint key file (PKCS#8 PEM). Fingerprint: its checkpoint key id, the first 16
//                      hex of SHA-256 over the raw public key (src/audit/checkpoint.ts keyIdOf) — the key_id every
//                      checkpoint it signs carries, so the expected value is public. The full 64-hex SHA-256 is accepted
//                      too.
//   secret-sha256      a symmetric root (a Worker master secret: PURSER_CLOUD_CHECKPOINT_KEY, OAUTH_TOKEN_KEY). No public
//                      key exists, so the fingerprint is SHA-256("purser/recovery-fingerprint/v1" || 0 || secret),
//                      written down at split time with `npm run recovery-drill -- fingerprint`. A hash of a 256-bit
//                      secret: only a preimage search would open it (the share set's commitment already tells as much).

import { createHash, createPrivateKey } from "node:crypto";
import { keyIdOf, rawPublicKey } from "../audit/checkpoint.js";
import { combineShares, ShamirError, type Share } from "../crypto/shamir.js";

export const DRILL_SCHEMA = "purser.recovery-drill/v1";
export const FINGERPRINT_DOMAIN = "purser/recovery-fingerprint/v1";

export const ROOT_KINDS = ["ed25519-pkcs8-pem", "secret-sha256"] as const;
export type RootKind = (typeof ROOT_KINDS)[number];

/** Where a share is kept, as a category: the repository never holds a custodian's name or address. */
export const CUSTODY = ["owner-safe", "bank-vault", "second-person", "offline-safe", "other"] as const;
export type Custody = (typeof CUSTODY)[number];

/** Which root a set of shares is of: the roots docs/security/recovery-keys.md lists. */
export const ROOTS = ["runner-checkpoint-key", "cloud-checkpoint-master", "oauth-token-key", "seal-ed25519-seed", "seal-ml-dsa-65-seed", "seal-slh-dsa-seed", "test"] as const;
export type Root = (typeof ROOTS)[number];

export interface DrillRecord {
  schema: typeof DRILL_SCHEMA;
  root: Root;
  kind: RootKind;
  drilled_at: string;
  set_id: string;
  k: number;
  n: number;
  /** The shares presented: their x and where each was kept. Never the label on the share, never the share's value. */
  shares_presented: { x: number; custody: Custody }[];
  commitment_held: boolean;
  fingerprint: { expected: string; recovered: string | null; match: boolean };
  /** Always false: the drill keeps the recovered bytes in memory only and overwrites them before it reports. */
  secret_written: false;
  /** Why it failed, in the drill's words (a share named by x, never by its value). */
  problem: string | null;
  duration_ms: number;
  verdict: "pass" | "fail";
}

/** The fingerprint of a recovered root (see the kinds above). Throws when the bytes are not a root of that kind. */
export function fingerprintOf(kind: RootKind, secret: Uint8Array): { short: string; full: string } {
  if (kind === "secret-sha256") {
    const full = createHash("sha256").update(FINGERPRINT_DOMAIN).update(new Uint8Array([0])).update(secret).digest("hex");
    return { short: full.slice(0, 16), full };
  }
  const pem = Buffer.from(secret).toString("utf8");
  if (!pem.includes("BEGIN PRIVATE KEY")) throw new Error("the recovered bytes are not a PKCS#8 PEM key file");
  const pub = rawPublicKey(createPrivateKey(pem));
  return { short: keyIdOf(pub), full: createHash("sha256").update(Buffer.from(pub, "base64url")).digest("hex") };
}

const FP = /^(?:[0-9a-f]{16}|[0-9a-f]{64})$/;

/**
 * Runs the drill: combines the shares in memory, fingerprints what they recover, compares, wipes. Never throws on a bad
 * share set: the record says what went wrong.
 */
export function runDrill(args: { root: Root; kind: RootKind; expected: string; shares: { share: Share; custody: Custody }[]; now?: () => Date }): DrillRecord {
  const now = args.now ?? (() => new Date());
  const started = now();
  const t0 = performance.now();
  const expected = args.expected.trim().toLowerCase();
  if (!FP.test(expected)) throw new Error("the expected fingerprint is 16 or 64 lowercase hex characters");
  const first = args.shares[0]?.share;
  let recovered: string | null = null;
  let commitmentHeld = false;
  let problem: string | null = null;
  let secret: Uint8Array | null = null;
  try {
    secret = combineShares(args.shares.map((s) => s.share));
    commitmentHeld = true;
    const fp = fingerprintOf(args.kind, secret);
    recovered = expected.length === 16 ? fp.short : fp.full;
    if (recovered !== expected) problem = `the shares recover a ${args.kind} root whose fingerprint is ${recovered}, not the ${expected} on record: wrong set, or the root was rotated since the split`;
  } catch (e) {
    problem = e instanceof ShamirError ? `${e.code}: ${e.message}` : (e as Error).message;
  } finally {
    secret?.fill(0);
  }
  const ok = problem === null && recovered === expected;
  return {
    schema: DRILL_SCHEMA,
    root: args.root,
    kind: args.kind,
    drilled_at: started.toISOString(),
    set_id: first?.set_id ?? "",
    k: first?.k ?? 0,
    n: first?.n ?? 0,
    shares_presented: args.shares.map((s) => ({ x: s.share.x, custody: s.custody })).sort((a, b) => a.x - b.x),
    commitment_held: commitmentHeld,
    fingerprint: { expected, recovered, match: ok },
    secret_written: false,
    problem,
    duration_ms: Math.round(performance.now() - t0),
    verdict: ok ? "pass" : "fail",
  };
}
