// Signed tree heads of a company's approver-key log (docs/security/key-transparency.md): {log, size, root, ts} signed
// with Ed25519 AND ML-DSA-65 (FIPS 204, context "purser.keylog.head/v1"; src/audit/pq.ts). A head verifies only when
// both signatures do, each against a key the verifier pinned: a forger who breaks one scheme still has to forge the
// other. The heads are what leaves Purser: the CFO's console, the SDKs and the outside witness hold them, and check
// that each new one only appended to the last one they saw (a consistency proof, ./merkle.ts).
//
// The log key is the company's own, and no new secret: in Purser Cloud its Ed25519 seed is HKDF-SHA256 over the Worker
// secret PURSER_CLOUD_CHECKPOINT_KEY with its own salt ("purser.keylog/v1") and info ("signing-key/" + the company's
// id), so it is not the checkpoint key and signs nothing a checkpoint verifier accepts; its ML-DSA-65 half is derived
// from that seed as the checkpoints' is (src/audit/pq.ts mlDsaFromSeed). The company's blinded log id comes from the
// same secret (info "log-id/" + the company's id, 16 bytes): stable, but nobody without the secret can tell whose log
// a head belongs to. Whoever can write the database cannot sign a head; whoever holds the secret can, which is why the
// heads go to the witness and to the CFO's own devices, who see a fork (docs/security/key-transparency.md, threat model).
//
// Since 26 Dec 2026 (P03-012) the ML-DSA-65 half can come from a second Worker secret, PURSER_CLOUD_CHECKPOINT_PQ_KEY, made
// apart from the first: then one leaked secret does not sign a head. The keys before sign the new ones over (handOverHolds).

import { createPrivateKey, createPublicKey, hkdfSync, sign as edSign, verify as edVerify, type KeyObject } from "node:crypto";
import { z } from "zod";
import { keyIdOf, rawPublicKey } from "../audit/checkpoint.js";
import { HYBRID_SCHEME, mlDsaFromSeed, pqKeyIdOf, pqSign, pqVerify, type PqContext, type PqSigner } from "../audit/pq.js";
import { canonicalJson } from "./entry.js";

export const KEYLOG_HEAD_SCHEMA = "purser.keylog.head/v1";
const SALT = "purser.keylog/v1";
/** PKCS#8 for an Ed25519 private key, up to its 32-byte seed. */
const PKCS8_ED25519 = Buffer.from("302e020100300506032b657004220420", "hex");
/** As long as 32 random bytes in base64 at least (openssl rand -base64 32 gives 44 characters). */
const MIN_SECRET = 43;

const headOf = <V extends string>(v: V) => z.object({
  v: z.literal(v),
  log: z.string().regex(/^[0-9a-f]{32}$/),
  size: z.number().int().min(0).max(1_000_000),
  root: z.string().regex(/^[0-9a-f]{64}$/),
  ts: z.string().max(40),
  key_id: z.string().regex(/^[0-9a-f]{16}$/),
  pq_key_id: z.string().regex(/^[0-9a-f]{16}$/),
  sig_scheme: z.literal(HYBRID_SCHEME),
  sig: z.string().regex(/^[A-Za-z0-9_-]{86}$/),
  pq_sig: z.string().regex(/^[A-Za-z0-9_-]+$/).max(5000),
}).strict();
export type HeadOf<V extends string> = Omit<z.infer<ReturnType<typeof headOf<string>>>, "v"> & { v: V };
export const TreeHead = headOf(KEYLOG_HEAD_SCHEMA);
export type TreeHead = HeadOf<typeof KEYLOG_HEAD_SCHEMA>;

/** The public half of a log key, as a verifier pins it: Ed25519 raw (32 bytes) and ML-DSA-65 raw (1952), base64url. */
export interface KeyLogPublicKeys { publicKey: string; pqPublicKey: string }

export interface KeyLogSigner extends KeyLogPublicKeys {
  key: KeyObject;
  keyId: string;
  pq: PqSigner;
  /** The company's blinded log id. */
  logId: string;
}

/** A company's log key and blinded id from a seed of 32 bytes and an id of 16 (tests; the cloud derives both: keyLogSigner). */
export function keyLogSignerFromSeed(seed: Uint8Array, logId: string, pqSeed: Uint8Array = seed): KeyLogSigner {
  if (seed.length !== 32 || pqSeed.length !== 32) throw new Error("a log key's seed is 32 bytes");
  if (!/^[0-9a-f]{32}$/.test(logId)) throw new Error("a log id is 32 lowercase hex characters");
  const key = createPrivateKey({ key: Buffer.concat([PKCS8_ED25519, Buffer.from(seed)]), format: "der", type: "pkcs8" });
  const publicKey = rawPublicKey(key);
  const pq = mlDsaFromSeed(pqSeed);
  return { key, publicKey, keyId: keyIdOf(publicKey), pq, pqPublicKey: pq.publicKey, logId };
}

/**
 * The company's log key and blinded id, derived from the Worker secret (its text without surrounding white space) and
 * the company's id. Throws on a secret too weak to be one, naming the setting, never its value. `pq`: the secret of the
 * ML-DSA half alone; never the first one again, or one leak would give both halves.
 */
export function keyLogSigner(secret: string, tenantId: string, name = "PURSER_CLOUD_CHECKPOINT_KEY", salt = SALT, pq?: { secret: string; name?: string } | undefined): KeyLogSigner {
  const textOf = (s: string, n: string): string => {
    const t = s.trim();
    if (t.length < MIN_SECRET || !/^[A-Za-z0-9+/=_-]+$/.test(t)) throw new Error(`${n} is not a log secret: it must be at least ${MIN_SECRET} characters of base64 or hex`);
    return t;
  };
  const text = textOf(secret, name), pqName = pq?.name ?? "PURSER_CLOUD_CHECKPOINT_PQ_KEY", pqText = pq ? textOf(pq.secret, pqName) : null;
  if (pqText === text) throw new Error(`${pqName} is the same as ${name}: the two must be made apart`);
  const ikm = Buffer.from(text, "utf8");
  const seed = new Uint8Array(hkdfSync("sha256", ikm, salt, `signing-key/${tenantId}`, 32));
  const logId = Buffer.from(hkdfSync("sha256", ikm, salt, `log-id/${tenantId}`, 16)).toString("hex");
  return keyLogSignerFromSeed(seed, logId, pqText === null ? seed : new Uint8Array(hkdfSync("sha256", Buffer.from(pqText, "utf8"), `${salt}/ml-dsa`, `signing-key/${tenantId}`, 32)));
}

/** The Worker's secrets a log's keys come from (cloud/src/keylog/setup.ts, ../approvallog/setup.ts). */
export interface LogSecrets { secret: string | undefined; previousSecret?: string | undefined; pqSecret?: string | undefined; pqPreviousSecret?: string | undefined }
/** The log's signer now, and those that may have signed its last head before a secret was changed or the second one set, each made when it is asked for. */
export function logSigners(a: LogSecrets & { secret: string }, tenantId: string, salt = SALT): { now: KeyLogSigner; before: (() => KeyLogSigner)[] } {
  const PREV = "PURSER_CLOUD_CHECKPOINT_KEY_PREVIOUS", mk = (ed: string, name: string | undefined, pq?: string, pqName?: string) => () => keyLogSigner(ed, tenantId, name, salt, pq ? { secret: pq, ...(pqName ? { name: pqName } : {}) } : undefined);
  const { secret, previousSecret: prev, pqSecret: pq, pqPreviousSecret: pqPrev } = a;
  return { now: mk(secret, undefined, pq)(), before: [
    ...(prev ? [mk(prev, PREV, pq)] : []), ...(pq && pqPrev ? [mk(secret, undefined, pqPrev, "PURSER_CLOUD_CHECKPOINT_PQ_KEY_PREVIOUS")] : []),
    ...(pq ? [mk(secret, undefined), ...(prev ? [mk(prev, PREV)] : [])] : [])] };
}
/**
 * The signer before that made this head and may hand the log over, or null. `seen`: the head D1 last saw (its anchor). A log
 * that moved on is never taken back: once D1 saw a head of the keys now, one of the keys before counts no more.
 */
export function handsOver<V extends string>(heads: { refusal(raw: unknown, pinned: KeyLogPublicKeys, logId: string): string | null }, head: unknown, s: { now: KeyLogSigner; before: (() => KeyLogSigner)[] }, logId: string, seen: string | null): KeyLogSigner | null {
  if (!s.before.length || heads.refusal(head, s.now, logId) === null) return null;
  const at = ((): { key_id?: unknown; pq_key_id?: unknown } | null => { try { return seen ? JSON.parse(seen) as Pick<HeadOf<V>, "key_id" | "pq_key_id"> : null; } catch { return null; } })();
  for (const make of s.before) {
    const old = make();
    if (at && (at.key_id !== old.keyId || at.pq_key_id !== old.pq.keyId)) continue;
    if (heads.refusal(head, old, logId) === null) return old;
  }
  return null;
}

/** One kind of log's heads: their schema `v` (in the signed body) and their own ML-DSA context, so no log's head passes for another kind's. */
export function treeHeads<V extends string>(v: V, use: PqContext) {
  const schema = headOf(v);
  return {
    /** A stored head as an object, or a throw. */
    parse: (raw: unknown): HeadOf<V> => schema.parse(raw) as HeadOf<V>,

    /** A head over `size` entries with `root`, signed with both keys. */
    sign(s: KeyLogSigner, size: number, root: string, ts: string): HeadOf<V> {
      const body = { v, log: s.logId, size, root, ts, key_id: s.keyId, pq_key_id: s.pq.keyId, sig_scheme: HYBRID_SCHEME };
      const msg = canonicalJson(body);
      return { ...body, sig: edSign(null, Buffer.from(msg, "utf8"), s.key).toString("base64url"), pq_sig: pqSign(use, msg, s.pq) };
    },

    /**
     * Why a head is not one the pinned keys signed for this log, or null when both its signatures verify. An ML-DSA-65
     * half that cannot be checked here (the library is not loaded) is a refusal: never read as verified.
     */
    refusal(raw: unknown, pinned: KeyLogPublicKeys, logId: string): string | null {
      const parsed = schema.safeParse(raw);
      if (!parsed.success) return "the tree head is malformed";
      const { sig, pq_sig, ...body } = parsed.data as HeadOf<V>;
      if (body.log !== logId) return "the tree head is another log's";
      if (body.key_id !== keyIdOf(pinned.publicKey) || body.pq_key_id !== pqKeyIdOf(pinned.pqPublicKey)) return "the tree head is signed by a key that is not the log's";
      const msg = canonicalJson(body);
      try {
        const pub = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: pinned.publicKey }, format: "jwk" });
        if (!edVerify(null, Buffer.from(msg, "utf8"), pub, Buffer.from(sig, "base64url"))) return "the tree head's Ed25519 signature does not verify";
      } catch {
        return "the tree head's Ed25519 signature does not verify";
      }
      const pq = pqVerify(use, msg, pq_sig, pinned.pqPublicKey);
      if (pq === "unavailable") return "the tree head's ML-DSA-65 signature could not be checked here (the library is not loaded)";
      return pq ? null : "the tree head's ML-DSA-65 signature does not verify";
    },
  };
}

const keyLogHeads = treeHeads(KEYLOG_HEAD_SCHEMA, "keyLogHead");
/** A head of the approver-key log, signed with both keys; and why one is not the pinned keys' for this log, or null. */
export const signTreeHead = keyLogHeads.sign;
export const headRefusal = keyLogHeads.refusal;

/**
 * What the keys before say when the log moves to new ones (26 Dec 2026): over this very tree, these are the keys from now on.
 * Signed with both halves of the old keys, so who pinned those can take the new ones without another way. Its `v` is its own,
 * so it is never a head and no head is this.
 */
const HAND_OVER_V = "purser.keylog.hand-over/v1";
const HandOver = z.object({
  v: z.literal(HAND_OVER_V), log: z.string().regex(/^[0-9a-f]{32}$/), size: z.number().int().min(0).max(1_000_000), root: z.string().regex(/^[0-9a-f]{64}$/), ts: z.string().max(40),
  key_id: z.string().regex(/^[0-9a-f]{16}$/), pq_key_id: z.string().regex(/^[0-9a-f]{16}$/), to: z.object({ ed25519: z.string().regex(/^[A-Za-z0-9_-]{43}$/), ml_dsa_65: z.string().regex(/^[A-Za-z0-9_-]+$/).max(3000) }).strict(),
  sig: z.string().regex(/^[A-Za-z0-9_-]{86}$/), pq_sig: z.string().regex(/^[A-Za-z0-9_-]+$/).max(5000),
}).strict();
export type HandOver = z.infer<typeof HandOver>;
export const handOverHolds = {
  sign(old: KeyLogSigner, next: KeyLogSigner, h: { size: number; root: string }, ts: string): HandOver {
    const body = { v: HAND_OVER_V, log: next.logId, size: h.size, root: h.root, ts, key_id: old.keyId, pq_key_id: old.pq.keyId, to: { ed25519: next.publicKey, ml_dsa_65: next.pqPublicKey } } as const, msg = canonicalJson(body);
    return { ...body, sig: edSign(null, Buffer.from(msg, "utf8"), old.key).toString("base64url"), pq_sig: pqSign("keyLogHead", msg, old.pq) };
  },
  /** Why this is not the pinned keys' word for the new ones, or null when both signatures hold. */
  refusal(raw: unknown, pinned: KeyLogPublicKeys, logId: string): string | null {
    const p = HandOver.safeParse(raw);
    if (!p.success) return "the hand-over is malformed";
    const { sig, pq_sig, ...body } = p.data, msg = canonicalJson(body);
    if (body.log !== logId) return "the hand-over is another log's";
    if (body.key_id !== keyIdOf(pinned.publicKey) || body.pq_key_id !== pqKeyIdOf(pinned.pqPublicKey)) return "the hand-over is signed by a key that is not the log's";
    try { if (!edVerify(null, Buffer.from(msg, "utf8"), createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: pinned.publicKey }, format: "jwk" }), Buffer.from(sig, "base64url"))) return "the hand-over's Ed25519 signature does not verify"; } catch { return "the hand-over's Ed25519 signature does not verify"; }
    return pqVerify("keyLogHead", msg, pq_sig, pinned.pqPublicKey) === true ? null : "the hand-over's ML-DSA-65 signature does not verify";
  },
};
