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
export function keyLogSignerFromSeed(seed: Uint8Array, logId: string): KeyLogSigner {
  if (seed.length !== 32) throw new Error("a log key's seed is 32 bytes");
  if (!/^[0-9a-f]{32}$/.test(logId)) throw new Error("a log id is 32 lowercase hex characters");
  const key = createPrivateKey({ key: Buffer.concat([PKCS8_ED25519, Buffer.from(seed)]), format: "der", type: "pkcs8" });
  const publicKey = rawPublicKey(key);
  const pq = mlDsaFromSeed(seed);
  return { key, publicKey, keyId: keyIdOf(publicKey), pq, pqPublicKey: pq.publicKey, logId };
}

/**
 * The company's log key and blinded id, derived from the Worker secret (its text without surrounding white space) and
 * the company's id. Throws on a secret too weak to be one, naming the setting, never its value.
 */
export function keyLogSigner(secret: string, tenantId: string, name = "PURSER_CLOUD_CHECKPOINT_KEY", salt = SALT): KeyLogSigner {
  const text = secret.trim();
  if (text.length < MIN_SECRET || !/^[A-Za-z0-9+/=_-]+$/.test(text)) throw new Error(`${name} is not a log secret: it must be at least ${MIN_SECRET} characters of base64 or hex`);
  const ikm = Buffer.from(text, "utf8");
  const seed = new Uint8Array(hkdfSync("sha256", ikm, salt, `signing-key/${tenantId}`, 32));
  const logId = Buffer.from(hkdfSync("sha256", ikm, salt, `log-id/${tenantId}`, 16)).toString("hex");
  return keyLogSignerFromSeed(seed, logId);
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
