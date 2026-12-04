// The request form of Purser's post-quantum channel proof (./pqChannelAuth.ts, "the request form"), apart from the
// verifier: framing a request and signing it with a ChannelSigner needs no ML-DSA code of its own, so the runner's
// clients (src/cloudsync/client.ts, src/lib/cloudTokens.ts), which the engine's Worker bundle reaches, import this and
// load @noble/post-quantum only on first use (signerFromSeedLazy; test/passkey-pq.test.ts holds the bundle to it).
// pqChannelAuth.ts re-exports all of it: its importers are unchanged.

import { createHash, hkdfSync, randomBytes } from "node:crypto";
import { ed25519 } from "@noble/curves/ed25519.js";
import { z } from "zod";
import { cryptoRefusal } from "../config/cryptoAgility.js";

/** The scheme's entry on the crypto-agility switch (src/config/cryptoAgility.ts, kind pq-channel-auth). */
export const PQ_CHANNEL_SCHEME = "purser.pq-channel/ed25519+ml-dsa-65/v1";

/** Purser's own channels: each has its context string (FIPS 204 context, and the transcript's first bytes), its TLS exporter label and its two roles (A first in the transcript). */
export const CHANNELS = {
  /** N2 (the ThinkPad's appliance) dials out to N1's hub: notary/src/dialout.ts speaks exactly this. */
  "notary-dial-out": { context: "purser.notary/dial-out/v1", exporterLabel: "EXPORTER-purser-notary-dial-out-v1", roles: ["hub", "notary"] },
  /** The runner's sync with Purser Cloud (/v1/sync): the request form, since the Worker sees no TLS session. */
  "cloud-sync": { context: "purser.cloud-sync/v1", exporterLabel: "EXPORTER-purser-cloud-sync-v1", roles: ["cloud", "runner"] },
  /** Purser to a notary over the private CA's mutual TLS (beside the end-to-end notary link, src/notary/link.ts). */
  "notary-mtls": { context: "purser.notary/mtls/v1", exporterLabel: "EXPORTER-purser-notary-mtls-v1", roles: ["notary", "purser"] },
} as const;
export type ChannelName = keyof typeof CHANNELS;

export const enc = new TextEncoder();
export const NONCE = 32, ED_PUB = 32, ML_PUB = 1952, ED_SIG = 64, ML_SIG = 3309;
export const b64u = (n: number) => z.string().length(Math.ceil((n * 4) / 3)).regex(/^[A-Za-z0-9_-]+$/);
export const toB64u = (b: Uint8Array) => Buffer.from(b).toString("base64url");
export const fromB64u = (s: string) => new Uint8Array(Buffer.from(s, "base64url"));
export const sha256 = (...parts: Uint8Array[]) => { const h = createHash("sha256"); for (const p of parts) h.update(p); return new Uint8Array(h.digest()); };

/** Why a channel refused. The connection (or request) is refused after every one. */
export class ChannelRefusal extends Error {
  constructor(readonly code: "switched_off" | "classical_peer" | "wrong_role" | "wrong_peer_key" | "bad_signature" | "replay" | "unexpected_frame" | "bad_frame" | "bad_binding" | "stale", message: string) { super(message); }
}

/** Null, or why the scheme may not be used now (the kill switch). */
export const channelRefusal = (): string | null => cryptoRefusal("pq-channel-auth", PQ_CHANNEL_SCHEME);
export const gate = () => { const r = channelRefusal(); if (r) throw new ChannelRefusal("switched_off", r); };

// --- keys -------------------------------------------------------------------------------------------------------------

export interface PublicKeys { ed25519: string; ml_dsa_65: string }
/** Who signs for one end: its public keys and a hybrid signature over a message under a context. */
export interface ChannelSigner extends PublicKeys { sign(message: Uint8Array, context: string): { ed25519: string; ml_dsa_65: string } }

/** ML-DSA-65 as @noble/post-quantum gives it: the one part of a signer that needs the library. */
export interface MlDsa65 { keygen(seed: Uint8Array): { publicKey: Uint8Array; secretKey: Uint8Array }; sign(m: Uint8Array, sk: Uint8Array, o: { context: Uint8Array; extraEntropy: false }): Uint8Array }

/** An end's hybrid key from one 32-byte seed: Ed25519 and ML-DSA-65 seeds derived apart with HKDF-SHA256, given the library. */
export function signerWith(ml_dsa65: MlDsa65, seed: Uint8Array): ChannelSigner {
  if (seed.length !== 32) throw new Error("a channel key seed is 32 bytes");
  const edSeed = new Uint8Array(hkdfSync("sha256", seed, PQ_CHANNEL_SCHEME, "ed25519", 32));
  const ml = ml_dsa65.keygen(new Uint8Array(hkdfSync("sha256", seed, PQ_CHANNEL_SCHEME, "ml-dsa-65", 32)));
  return {
    ed25519: toB64u(ed25519.getPublicKey(edSeed)),
    ml_dsa_65: toB64u(ml.publicKey),
    sign: (m, context) => ({ ed25519: toB64u(ed25519.sign(m, edSeed)), ml_dsa_65: toB64u(ml_dsa65.sign(m, ml.secretKey, { context: enc.encode(context), extraEntropy: false })) }),
  };
}

/** signerFromSeed (./pqChannelAuth.ts), with the library loaded on first use: for code the engine's Worker reaches. */
export async function signerFromSeedLazy(seed: Uint8Array): Promise<ChannelSigner> {
  return signerWith((await import("@noble/post-quantum/ml-dsa.js")).ml_dsa65, seed);
}

/** SHA-256(raw Ed25519 public ‖ raw ML-DSA-65 public), hex: what each end pins of the other (the dial-out's keySha256). */
export const keySha256 = (p: PublicKeys): string => Buffer.from(sha256(fromB64u(p.ed25519), fromB64u(p.ml_dsa_65))).toString("hex");

// --- the request form (an end that sees no TLS session: a Worker) -----------------------------------------------------

export const REQUEST_HEADER = "x-purser-pq-channel";
export const MAX_SKEW_MS = 120_000;
export const RequestProof = z.object({
  v: z.literal(1), scheme: z.literal(PQ_CHANNEL_SCHEME), role: z.string().regex(/^[a-z-]{1,24}$/), key: z.string().regex(/^[0-9a-f]{64}$/),
  at: z.string().datetime(), nonce: b64u(16), binding: b64u(32).optional(), ed25519: b64u(ED_SIG), ml_dsa_65: b64u(ML_SIG).optional(),
}).strict();
export type RequestProof = z.infer<typeof RequestProof>;

export interface RequestFacts { method: string; path: string; body: Uint8Array | string | null }

export function requestMessage(channel: ChannelName, role: string, key: string, r: RequestFacts, at: string, nonce: Uint8Array, binding: Uint8Array | undefined): Uint8Array {
  const body = r.body === null ? new Uint8Array(0) : typeof r.body === "string" ? enc.encode(r.body) : r.body;
  return new Uint8Array(Buffer.concat([
    enc.encode(CHANNELS[channel].context), Buffer.from([0]), enc.encode("request"), Buffer.from([0]), enc.encode(role), Buffer.from([0]),
    enc.encode(r.method.toUpperCase()), Buffer.from([0]), enc.encode(r.path), Buffer.from([0]), sha256(body), Buffer.from(key, "hex"),
    enc.encode(at), Buffer.from([0]), nonce, binding ? Buffer.concat([Buffer.from([1]), binding]) : Buffer.from([0]),
  ]));
}

/** The proof one request carries (the header's value): both signatures over the request, the time and a fresh nonce. */
export function signRequest(o: { channel: ChannelName; role: string; signer: ChannelSigner; request: RequestFacts; now?: Date; binding?: Uint8Array }): string {
  gate();
  if (o.binding && o.binding.length !== 32) throw new ChannelRefusal("bad_binding", "a binding is 32 bytes");
  const at = (o.now ?? new Date()).toISOString(), nonce = randomBytes(16), key = keySha256(o.signer);
  const sig = o.signer.sign(requestMessage(o.channel, o.role, key, o.request, at, nonce, o.binding), CHANNELS[o.channel].context);
  const proof: RequestProof = { v: 1, scheme: PQ_CHANNEL_SCHEME, role: o.role, key, at, nonce: toB64u(nonce), ...(o.binding ? { binding: toB64u(o.binding) } : {}), ...sig };
  return Buffer.from(JSON.stringify(proof)).toString("base64url");
}

