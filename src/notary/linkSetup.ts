// The post-quantum notary link in production (docs/security/bank-key-quorum.md, docs/security/post-quantum.md "The link
// to the approval notaries"): where a host is configured for it, every request to the approval notaries, the
// co-signature asks and the bank-key release alike, goes sealed and signed over the link (./link.ts linkTransport),
// never in plaintext. The configuration, from the host's environment:
//
//   PURSER_NOTARY_LINK_SEED       a file holding Purser's 32-byte link seed as 64 hex characters (mode 0600; a secret of
//                                 this host): Purser's link identity is derived from it (linkIdentityFromSeed)
//   PURSER_NOTARY_LINK_PINS       a JSON file { "<notary base URL>": { ed25519, ml_dsa_65, key_id, kem_public_key } }:
//                                 each notary's co-signing keys and X-Wing link key as its console printed them
//                                 (notary.link_key); public. While a notary's link key changes, a list of two such
//                                 objects: the key in use, then the next; take the first out once it is gone
//   PURSER_NOTARY_LINK_PLAINTEXT  optional: notary base URLs, comma-separated, still reached in plaintext (a notary not
//                                 moved to the link yet); every other base without a pin gets nothing
//
// Neither seed nor pins set: no link, the notaries are reached over HTTPS as before. Fail closed: one without the other
// (or either set but empty), a seed that is not 32 bytes of hex or readable by others, pins that do not parse or whose
// key_id is not their keys': every notary call is refused (the payment waits for the notaries), never sent in plaintext
// instead. The client installs the link at the point of use (./client.ts notaryTransportOf), whichever entry point runs.
//
// Loaded only when the link is configured (./client.ts useNotaryLinkFromEnv imports this file on the first call): the
// link seals with X-Wing and signs with ML-DSA-65, which a host without the link, and the engine's bundle, never load.

import { readFileSync, statSync } from "node:fs";
import { z } from "zod";
import type { NotaryTransport } from "./client.js";
import { linkIdentityFromSeed, linkKeyId, linkTransport, pinOf, type LinkIdentity, type LinkPin } from "./link.js";

export const LINK_SEED_ENV = "PURSER_NOTARY_LINK_SEED";
export const LINK_PINS_ENV = "PURSER_NOTARY_LINK_PINS";
export const LINK_PLAINTEXT_ENV = "PURSER_NOTARY_LINK_PLAINTEXT";

const Base = z.string().max(300).regex(/^https?:\/\/[^/\s]+(?:\/[^/\s]+)*$/, "a notary base URL, no trailing slash");
const Pin = z.strictObject({
  ed25519: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  ml_dsa_65: z.string().regex(/^[A-Za-z0-9_-]{2603}$/),
  key_id: z.string().regex(/^[0-9a-f]{16}$/),
  kem_public_key: z.string().regex(/^[A-Za-z0-9_-]{1,2000}$/),
}).refine((p) => linkKeyId(p.ed25519, p.ml_dsa_65) === p.key_id, "the key_id is not the SHA-256 of these keys");
/** One pin, or two while the notary's link key changes: the key in use, then the next (it answers under either). */
const PinOrTwo = z.union([Pin, z.tuple([Pin, Pin]).refine(([a, b]) => a.kem_public_key !== b.kem_public_key, "the two pins hold the same link key").transform(([a, b]): LinkPin => ({ ...a, next: b }))]);
const Pins = z.record(Base, PinOrTwo).refine((r) => Object.keys(r).length > 0 && Object.keys(r).length <= 16, "one to sixteen notaries");

export interface NotaryLinkSetup {
  /** The link transport over `inner` (what carries the sealed request to `<base>/v1/link`). */
  wrap(inner: NotaryTransport): NotaryTransport;
  /** The notary bases with a pinned link key. */
  bases: string[];
  /** Purser's public link keys, for each notary's NOTARY_LINK_PURSER_KEYS. */
  purser: { ed25519: string; ml_dsa_65: string; key_id: string };
}

/** Purser's link identity from the seed file (64 hex characters, mode 0600). */
export function linkIdentityFromFile(file: string): LinkIdentity {
  if (process.platform !== "win32" && (statSync(file).mode & 0o077) !== 0) throw new Error(`${file} is readable by others; chmod 600 it`);
  const hex = readFileSync(file, "utf8").trim();
  if (!/^[0-9a-f]{64}$/.test(hex)) throw new Error(`${file} is not a 32-byte link seed (64 hex characters)`);
  return linkIdentityFromSeed(new Uint8Array(Buffer.from(hex, "hex")));
}

/** The link from the environment; null when it configures none. Throws on a half or malformed configuration. */
export function notaryLinkFromEnv(env: NodeJS.ProcessEnv = process.env): NotaryLinkSetup | null {
  const seed = env[LINK_SEED_ENV], pinsFile = env[LINK_PINS_ENV];
  // Unset, both: no link. Set, even empty: the link is meant, and anything short of both files refuses (an empty
  // PURSER_NOTARY_LINK_SEED= is a misconfiguration, never "no link", which would send in plaintext).
  if (seed === undefined && pinsFile === undefined) return null;
  if (!seed || !pinsFile) {
    const empty = [seed === "" ? LINK_SEED_ENV : null, pinsFile === "" ? LINK_PINS_ENV : null].filter(Boolean).join(" and ");
    if (empty) throw new Error(`${empty} set but empty: the notary link needs both ${LINK_SEED_ENV} and ${LINK_PINS_ENV}`);
    throw new Error(`the notary link needs both ${LINK_SEED_ENV} and ${LINK_PINS_ENV}; only ${seed ? LINK_SEED_ENV : LINK_PINS_ENV} is set`);
  }
  const me = linkIdentityFromFile(seed);
  let raw: unknown;
  try { raw = JSON.parse(readFileSync(pinsFile, "utf8")); } catch { throw new Error(`${LINK_PINS_ENV} (${pinsFile}) is not a JSON file`); }
  const parsed = Pins.safeParse(raw);
  if (!parsed.success) throw new Error(`${LINK_PINS_ENV} refused (${parsed.error.issues[0]?.message ?? "malformed"}); it is { "<notary base URL>": { ed25519, ml_dsa_65, key_id, kem_public_key } }`);
  const pins: Record<string, LinkPin> = parsed.data;
  const plaintext = new Set((env[LINK_PLAINTEXT_ENV] ?? "").split(",").map((s) => s.trim()).filter(Boolean));
  for (const b of plaintext) {
    if (!Base.safeParse(b).success) throw new Error(`${LINK_PLAINTEXT_ENV} names ${b.slice(0, 80)}, which is not a notary base URL`);
    if (Object.hasOwn(pins, b)) throw new Error(`${LINK_PLAINTEXT_ENV} names ${b}, which has a link key pinned: link only`);
  }
  const pub = pinOf(me);
  return {
    bases: Object.keys(pins).sort(),
    purser: { ed25519: pub.ed25519, ml_dsa_65: pub.ml_dsa_65, key_id: pub.key_id },
    wrap: (inner) => linkTransport(inner, me, (base) => (Object.hasOwn(pins, base) ? pins[base]! : null), { plaintextFor: (base) => plaintext.has(base) }),
  };
}
