// Post-quantum authentication of the channels where Purser runs both ends (docs/security/post-quantum.md, "Our own
// channels"), generalised from the notary's dial-out link (notary/src/dialout.ts, which stays self-contained: the
// notary imports nothing from Purser; test/pq-channel-auth.test.ts holds the two to the same bytes).
//
// The TLS certificate may be classical (a Worker behind Cloudflare, Caddy) or ML-DSA-65 from Purser's private CA
// (src/crypto/pqCa.ts). Either way, each end ALSO proves who it is with a pinned hybrid key, Ed25519 AND ML-DSA-65
// (FIPS 204, under the channel's context string), by signing a transcript bound to THIS session:
//
//   context ‖ 0x00 ‖ role ‖ 0x00 ‖ binding (32) ‖ nonce of role A (32) ‖ nonce of role B (32)
//           ‖ SHA-256(A's keys) (32) ‖ SHA-256(B's keys) (32)
//
// where the binding is the TLS exporter (RFC 8446 7.5, RFC 9266's idea) under the channel's own label. A man in the
// middle, even one with a forged certificate, holds two TLS sessions with two exporter values, and cannot sign for
// either end without breaking Ed25519 AND ML-DSA-65. Each end signs with its own role, so a signature cannot be
// reflected back as the other end's.
//
// Where no exporter reaches the code (a Cloudflare Worker sees no TLS session of its own), the request form binds a
// signature to the request instead: method, path, SHA-256 of the body, the time and a single-use nonce, and the TLS
// binding when the transport supplies one. A man in the middle can then read (classical TLS) but cannot forge or
// replay a request.
//
// Fail closed: the scheme has its own entry on the crypto-agility switch (pq-channel-auth). Off, every handshake and
// every request proof is refused, never accepted classically instead. A peer that offers no ML-DSA key (classical-only)
// is refused unless the caller explicitly allows classical peers; Purser's own channels never do.

import { hkdfSync, randomBytes } from "node:crypto";
import { ed25519 } from "@noble/curves/ed25519.js";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { z } from "zod";
import {
  b64u, CHANNELS, ChannelRefusal, ED_PUB, ED_SIG, enc, fromB64u, gate, keySha256, MAX_SKEW_MS, ML_PUB, ML_SIG, NONCE, PQ_CHANNEL_SCHEME, REQUEST_HEADER,
  requestMessage, RequestProof, toB64u, type ChannelName, type ChannelSigner, type PublicKeys, type RequestFacts,
} from "./pqChannelRequest.js";

// The shared names and the request form's signing half live in ./pqChannelRequest.ts (no ML-DSA code there); this module
// adds the key from a seed, the checks and the handshake, and gives the whole scheme under one name.
export { CHANNELS, ChannelRefusal, keySha256, MAX_SKEW_MS, PQ_CHANNEL_SCHEME, REQUEST_HEADER, signRequest } from "./pqChannelRequest.js";
export type { ChannelName, ChannelSigner, PublicKeys, RequestFacts } from "./pqChannelRequest.js";

// --- keys -------------------------------------------------------------------------------------------------------------

/** An end's hybrid key from one 32-byte seed: Ed25519 and ML-DSA-65 seeds derived apart with HKDF-SHA256. */
export function signerFromSeed(seed: Uint8Array): ChannelSigner {
  if (seed.length !== 32) throw new Error("a channel key seed is 32 bytes");
  const edSeed = new Uint8Array(hkdfSync("sha256", seed, PQ_CHANNEL_SCHEME, "ed25519", 32));
  const ml = ml_dsa65.keygen(new Uint8Array(hkdfSync("sha256", seed, PQ_CHANNEL_SCHEME, "ml-dsa-65", 32)));
  return {
    ed25519: toB64u(ed25519.getPublicKey(edSeed)),
    ml_dsa_65: toB64u(ml.publicKey),
    sign: (m, context) => ({ ed25519: toB64u(ed25519.sign(m, edSeed)), ml_dsa_65: toB64u(ml_dsa65.sign(m, ml.secretKey, { context: enc.encode(context), extraEntropy: false })) }),
  };
}


/** Both legs must verify: one is never enough. Never throws. */
export function hybridVerifies(sig: { ed25519: string; ml_dsa_65: string }, m: Uint8Array, pub: PublicKeys, context: string): boolean {
  try {
    return ed25519.verify(fromB64u(sig.ed25519), m, fromB64u(pub.ed25519))
      && ml_dsa65.verify(fromB64u(sig.ml_dsa_65), m, fromB64u(pub.ml_dsa_65), { context: enc.encode(context) });
  } catch {
    return false;
  }
}

// --- the handshake over a TLS session ---------------------------------------------------------------------------------

/** The transcript one end signs (the dial-out's layout, byte for byte, for any channel). */
export function transcript(channel: ChannelName, role: string, binding: Uint8Array, nonceA: Uint8Array, nonceB: Uint8Array, keyA: string, keyB: string): Uint8Array {
  const ch = CHANNELS[channel];
  if (!(ch.roles as readonly string[]).includes(role)) throw new ChannelRefusal("wrong_role", `${role} is not a role of ${channel}`);
  if (binding.length !== 32 || nonceA.length !== NONCE || nonceB.length !== NONCE) throw new ChannelRefusal("bad_binding", "the binding and the nonces are 32 bytes each");
  if (!/^[0-9a-f]{64}$/.test(keyA) || !/^[0-9a-f]{64}$/.test(keyB)) throw new ChannelRefusal("bad_frame", "a key hash is 64 lowercase hex");
  return new Uint8Array(Buffer.concat([enc.encode(ch.context), Buffer.from([0]), enc.encode(role), Buffer.from([0]), binding, nonceA, nonceB, Buffer.from(keyA, "hex"), Buffer.from(keyB, "hex")]));
}

/** The hello and auth frames: the dial-out's, with ml_dsa_65 optional in the hello only so a classical peer is named as such. */
export const helloSchema = z.object({ t: z.literal("hello"), v: z.literal(1), role: z.string().regex(/^[a-z-]{1,24}$/), nonce: b64u(NONCE), ed25519: b64u(ED_PUB), ml_dsa_65: b64u(ML_PUB).optional() }).strict();
export const authSchema = z.object({ t: z.literal("auth"), ed25519: b64u(ED_SIG), ml_dsa_65: b64u(ML_SIG).optional() }).strict();
export type Hello = z.infer<typeof helloSchema>;
export type Auth = z.infer<typeof authSchema>;

/** Exporter values (RFC 8446 7.5) already authenticated in this process: one seen twice is a replayed or duplicated session. */
export class BindingReplayGuard {
  private readonly seen = new Map<string, number>();
  constructor(private readonly max = 100_000) {}
  /** Records the binding; refuses one already recorded. */
  accept(binding: Uint8Array): void {
    const k = Buffer.from(binding).toString("hex");
    if (this.seen.has(k)) throw new ChannelRefusal("replay", "this session's exporter value was already authenticated: a replayed session");
    if (this.seen.size >= this.max) this.seen.delete(this.seen.keys().next().value!);
    this.seen.set(k, Date.now());
  }
}

export interface HandshakeOptions {
  channel: ChannelName;
  role: string;
  signer: ChannelSigner;
  /** The TLS exporter for this session under CHANNELS[channel].exporterLabel, 32 bytes. */
  binding: Uint8Array;
  /** Whom this end accepts: a lookup from the peer's key hash to its name (undefined: not a peer). */
  pinned: (keySha256: string) => string | undefined;
  /** Process-wide guard against a replayed session (optional; the exporter already differs per session). */
  replay?: BindingReplayGuard;
}

/** One end of the handshake (both ends at once, after TLS): hello, then auth, each checked. */
export class ChannelHandshake {
  readonly nonce = randomBytes(NONCE);
  private peer: Hello | undefined;
  private peerName: string | undefined;
  private done = false;
  private readonly peerRole: string;

  constructor(private readonly o: HandshakeOptions) {
    gate();
    const roles = CHANNELS[o.channel].roles as readonly string[];
    if (!roles.includes(o.role)) throw new ChannelRefusal("wrong_role", `${o.role} is not a role of ${o.channel}`);
    if (o.binding.length !== 32) throw new ChannelRefusal("bad_binding", "the TLS exporter is 32 bytes");
    this.peerRole = roles.find((r) => r !== o.role)!;
  }

  hello(): Hello {
    return { t: "hello", v: 1, role: this.o.role, nonce: this.nonce.toString("base64url"), ed25519: this.o.signer.ed25519, ml_dsa_65: this.o.signer.ml_dsa_65 };
  }

  private message(role: string): Uint8Array {
    const p = this.peer!;
    const [a] = CHANNELS[this.o.channel].roles;
    const own = keySha256(this.o.signer), theirs = keySha256({ ed25519: p.ed25519, ml_dsa_65: p.ml_dsa_65! });
    const peerNonce = fromB64u(p.nonce);
    return this.o.role === a
      ? transcript(this.o.channel, role, this.o.binding, this.nonce, peerNonce, own, theirs)
      : transcript(this.o.channel, role, this.o.binding, peerNonce, this.nonce, theirs, own);
  }

  /** The peer's hello: the other role, a hybrid key, a pinned one. Returns this end's auth. */
  onHello(value: unknown): Auth {
    gate();
    if (this.peer) throw new ChannelRefusal("unexpected_frame", "a second hello");
    const r = helloSchema.safeParse(value);
    if (!r.success) throw new ChannelRefusal("bad_frame", "not a well-formed hello frame");
    const h = r.data;
    if (h.role !== this.peerRole) throw new ChannelRefusal("wrong_role", `the peer says it is ${h.role}, not ${this.peerRole}`);
    if (!h.ml_dsa_65) throw new ChannelRefusal("classical_peer", "the peer offers no ML-DSA-65 key: post-quantum authentication is required on this channel");
    const sha = keySha256({ ed25519: h.ed25519, ml_dsa_65: h.ml_dsa_65 });
    const name = this.o.pinned(sha);
    if (!name) throw new ChannelRefusal("wrong_peer_key", `the peer's key ${sha.slice(0, 16)} is not the pinned one`);
    this.peer = h;
    this.peerName = name;
    const sig = this.o.signer.sign(this.message(this.o.role), CHANNELS[this.o.channel].context);
    return { t: "auth", ed25519: sig.ed25519, ml_dsa_65: sig.ml_dsa_65 };
  }

  /** The peer's auth: both of its signatures over this session's transcript in its role. Returns the authenticated peer. */
  onAuth(value: unknown): { name: string; keySha256: string; keyId: string } {
    gate();
    if (!this.peer || this.done) throw new ChannelRefusal("unexpected_frame", "auth before hello, or twice");
    const r = authSchema.safeParse(value);
    if (!r.success) throw new ChannelRefusal("bad_frame", "not a well-formed auth frame");
    if (!r.data.ml_dsa_65) throw new ChannelRefusal("classical_peer", "the peer signed with Ed25519 alone: both legs are required");
    const pub = { ed25519: this.peer.ed25519, ml_dsa_65: this.peer.ml_dsa_65! };
    if (!hybridVerifies({ ed25519: r.data.ed25519, ml_dsa_65: r.data.ml_dsa_65 }, this.message(this.peerRole), pub, CHANNELS[this.o.channel].context)) {
      throw new ChannelRefusal("bad_signature", "the peer's signature over this session does not verify");
    }
    this.o.replay?.accept(this.o.binding);
    this.done = true;
    const sha = keySha256(pub);
    return { name: this.peerName!, keySha256: sha, keyId: sha.slice(0, 16) };
  }
}

/** A TLS socket's binding for a channel: its exporter under the channel's label (RFC 8446 7.5), empty context. */
export function exporterBinding(socket: { exportKeyingMaterial(length: number, label: string, context: Buffer): Buffer; getProtocol(): string | null }, channel: ChannelName): Uint8Array {
  if (socket.getProtocol() !== "TLSv1.3") throw new ChannelRefusal("bad_binding", `the session is ${socket.getProtocol()}, not TLS 1.3`);
  return new Uint8Array(socket.exportKeyingMaterial(32, CHANNELS[channel].exporterLabel, Buffer.alloc(0)));
}

/** Single-use nonces: true when this (key, nonce) was seen before (and records it otherwise). A Worker backs it with D1 or a Durable Object. */
export interface NonceStore { seen(key: string, nonce: string, at: Date): boolean | Promise<boolean> }

export class MemoryNonceStore implements NonceStore {
  private readonly m = new Map<string, number>();
  seen(key: string, nonce: string, at: Date): boolean {
    const now = at.getTime();
    for (const [k, t] of this.m) if (now - t > 2 * MAX_SKEW_MS) this.m.delete(k); else break;
    const id = `${key}:${nonce}`;
    if (this.m.has(id)) return true;
    this.m.set(id, now);
    return false;
  }
}

/**
 * Checks one request's proof against the pinned peer: the scheme in force, the peer's role, both signatures, the time
 * within MAX_SKEW_MS, the nonce never seen, and the TLS binding when this end has one (then it must match). Throws
 * ChannelRefusal; returns the peer's key hash.
 */
export async function verifyRequest(o: { channel: ChannelName; role: string; header: string | null | undefined; request: RequestFacts; pinned: PublicKeys; nonces: NonceStore; now?: Date; binding?: Uint8Array }): Promise<string> {
  gate();
  if (!o.header) throw new ChannelRefusal("classical_peer", `no ${REQUEST_HEADER}: post-quantum authentication is required on this channel`);
  let p: RequestProof;
  try { p = RequestProof.parse(JSON.parse(Buffer.from(o.header, "base64url").toString("utf8"))); } catch { throw new ChannelRefusal("bad_frame", `${REQUEST_HEADER} is not a well-formed proof`); }
  if (!p.ml_dsa_65) throw new ChannelRefusal("classical_peer", "the request is signed with Ed25519 alone: both legs are required");
  if (p.role !== o.role) throw new ChannelRefusal("wrong_role", `the proof is for ${p.role}, not ${o.role}`);
  if (p.key !== keySha256(o.pinned)) throw new ChannelRefusal("wrong_peer_key", `the proof's key ${p.key.slice(0, 16)} is not the pinned one`);
  const now = o.now ?? new Date();
  if (Math.abs(now.getTime() - Date.parse(p.at)) > MAX_SKEW_MS) throw new ChannelRefusal("stale", `the proof's time ${p.at} is more than ${MAX_SKEW_MS / 1000} s from this clock`);
  const binding = p.binding ? fromB64u(p.binding) : undefined;
  if (o.binding && (!binding || !Buffer.from(binding).equals(Buffer.from(o.binding)))) throw new ChannelRefusal("bad_binding", "the proof is not bound to this TLS session");
  if (!hybridVerifies({ ed25519: p.ed25519, ml_dsa_65: p.ml_dsa_65 }, requestMessage(o.channel, p.role, p.key, o.request, p.at, fromB64u(p.nonce), binding), o.pinned, CHANNELS[o.channel].context)) {
    throw new ChannelRefusal("bad_signature", "the request's signature does not verify");
  }
  if (await o.nonces.seen(p.key, p.nonce, now)) throw new ChannelRefusal("replay", "this proof was already used: a replayed request");
  return p.key;
}
