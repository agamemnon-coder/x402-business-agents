// The notary link: how a notary that cannot be reached from the internet (N2, on the owner's ThinkPad behind home NAT)
// still answers. The notary DIALS OUT to a hub (N1's notary process, notary/src/dialoutHub.ts) and keeps one long-lived
// connection open; the hub relays requests for that notary over it and carries the answers back. Nothing on the
// notary's machine listens. docs/security/linux-node.md, "Notary N2: the outbound link".
//
// Layers, from the bottom:
//   1. TLS 1.3 only, with X25519MLKEM768 as the ONLY key exchange group both ends offer (a classical-only peer fails
//      the handshake): the confidentiality of everything on the link is hybrid post-quantum.
//   2. The hub's TLS certificate is pinned (since 4 Dec): the hub keeps one (selfCert.ts linkCert) and the notary trusts
//      only it (HUB_CERT in notary-link.conf), with certificate validation on, so another certificate fails the TLS
//      handshake. Above that, each end proves who it is with its pinned hybrid notary key (Ed25519 + ML-DSA-65, the keys
//      of notary/src/keys.ts) by signing the transcript below, which binds the TLS session's exporter value (RFC 8446
//      7.5): a man in the middle has two TLS sessions with two exporter values, and cannot sign for either end. A forger
//      must break Ed25519 AND ML-DSA-65.
//   3. Frames: a 4-byte big-endian length, then UTF-8 JSON, at most MAX_FRAME bytes, parsed with zod (strict) before
//      anything reads them: what comes over the link is data, never an instruction to run anything.
//
// Handshake (both ends at once, after TLS): each sends hello {role, nonce, its public keys}; each checks the peer's
// role is the other one and the SHA-256 of the peer's public keys is the pinned one, then sends auth = both signatures
// over
//   "purser.notary/dial-out/v1" ‖ 0x00 ‖ role ‖ 0x00 ‖ exporter (32) ‖ hub nonce (32) ‖ notary nonce (32)
//                         ‖ SHA-256(hub keys) (32) ‖ SHA-256(notary keys) (32)
// with its own role (so an end's signature can never be reflected back as the other's), ML-DSA-65 under the context
// string "purser.notary/dial-out/v1". The context differs from the co-signature's and the policy receipt's
// (notary/src/cosign.ts), so a link signature can never pass for either.
//
// After the handshake: the hub sends req {id, method, path, body, client}; ids start at 1 and only go up (a repeated
// or older id ends the connection: a replay is refused); the notary answers res {id, status, body}. Either end may
// send ping {id} and gets pong {id}. Anything else, or anything before the handshake completed, ends the connection.

import { createHash, createPublicKey, randomBytes, sign, verify } from "node:crypto";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { z } from "zod";
import type { NotaryKeys } from "./keys.js";

export const LINK_CONTEXT = "purser.notary/dial-out/v1";
/** The TLS exporter label (RFC 8446 7.5): the link's 32 bytes of channel binding. */
export const EXPORTER_LABEL = "EXPORTER-purser-notary-dial-out-v1";
/** The only TLS 1.3 key exchange group offered by either end. */
export const TLS_GROUP = "X25519MLKEM768";
export const MAX_FRAME = 1024 * 1024;
/** The paths a hub may relay: the notary's own HTTP routes (notary/src/http.ts), nothing else. /v1/link and
 * /v1/link-key are the post-quantum end-to-end link's (HPKE to the notary's own key, branch pq-phase3): relayed as they
 * are, so the hub carries a sealed body it cannot read; a notary without that link answers them 404. */
export const RELAY_PATHS = ["/healthz", "/v1/keys", "/v1/notarize", "/v1/enrol", "/v1/link", "/v1/link-key"] as const;
export type Role = "hub" | "notary";

const enc = new TextEncoder();
const HEX64 = /^[0-9a-f]{64}$/;
const b64u = (bytes: number) => z.string().length(Math.ceil((bytes * 4) / 3)).regex(/^[A-Za-z0-9_-]+$/);
const ED_PUB = 32, ML_PUB = 1952, ED_SIG = 64, ML_SIG = 3309, NONCE = 32;

export const helloSchema = z.object({ t: z.literal("hello"), v: z.literal(1), role: z.enum(["hub", "notary"]), nonce: b64u(NONCE), ed25519: b64u(ED_PUB), ml_dsa_65: b64u(ML_PUB) }).strict();
export const authSchema = z.object({ t: z.literal("auth"), ed25519: b64u(ED_SIG), ml_dsa_65: b64u(ML_SIG) }).strict();
const id = z.number().int().min(1).max(Number.MAX_SAFE_INTEGER);
export const reqSchema = z.object({
  t: z.literal("req"),
  id,
  method: z.enum(["GET", "POST"]),
  path: z.enum(RELAY_PATHS),
  body: z.string().max(256 * 1024).nullable(),
  /** The caller's address as the hub saw it: for the notary's rate limit and log only, never trusted for anything else. */
  client: z.string().regex(/^[0-9A-Za-z.:_-]{1,64}$/),
}).strict();
export const resSchema = z.object({ t: z.literal("res"), id, status: z.number().int().min(100).max(599), body: z.record(z.string(), z.unknown()) }).strict();
export const pingSchema = z.object({ t: z.enum(["ping", "pong"]), id }).strict();
/** Attestation on the link (docs/security/purser-os-hardening.md, 7): after the handshake a hub that requires it sends
 * a fresh 32-byte nonce; the notary answers with its TPM quote's evidence (or null: it has none), which the hub checks
 * with its injected verifier (Purser's src/attest/linkAttestation.ts: attestDevice and mayCoSign). Until a passing
 * answer the hub relays nothing to that notary; a failing one ends the link. Evidence is data: the hub's verifier parses
 * it with zod. */
export const attestReqSchema = z.object({ t: z.literal("attest-req"), nonce: b64u(NONCE) }).strict();
export const attestSchema = z.object({ t: z.literal("attest"), nonce: b64u(NONCE), evidence: z.record(z.string(), z.unknown()).nullable() }).strict();
/** A lost-laptop report (src/notary/revocation.ts LostReport and the owner's assertion), forwarded by the hub to the
 * notary's machine: data the device verifies itself with the owner's pinned passkeys (purser-lost-check). */
export const lostSchema = z.object({ t: z.literal("lost"), notice: z.record(z.string(), z.unknown()) }).strict();
export type Hello = z.infer<typeof helloSchema>;
export type Auth = z.infer<typeof authSchema>;
export type Req = z.infer<typeof reqSchema>;
export type Res = z.infer<typeof resSchema>;

/** Why the link refused something. The connection is closed after every refusal. */
export class LinkRefusal extends Error {
  constructor(readonly code: string, message: string) { super(message); }
}

/** SHA-256 of the raw Ed25519 public key ‖ the raw ML-DSA-65 public key, hex: what each end pins of the other. Its
 * first 16 hex are the notary's key_id (notary/src/keys.ts). */
export function keySha256(pub: { ed25519: string; ml_dsa_65: string }): string {
  return createHash("sha256").update(Buffer.from(pub.ed25519, "base64url")).update(Buffer.from(pub.ml_dsa_65, "base64url")).digest("hex");
}

export function transcript(role: Role, exporter: Uint8Array, hubNonce: Uint8Array, notaryNonce: Uint8Array, hubKey: string, notaryKey: string): Uint8Array {
  if (exporter.length !== 32 || hubNonce.length !== NONCE || notaryNonce.length !== NONCE) throw new LinkRefusal("bad_transcript", "the exporter and the nonces are 32 bytes each");
  if (!HEX64.test(hubKey) || !HEX64.test(notaryKey)) throw new LinkRefusal("bad_transcript", "a key hash is 64 lowercase hex");
  return Buffer.concat([enc.encode(LINK_CONTEXT), Buffer.from([0]), enc.encode(role), Buffer.from([0]), exporter, hubNonce, notaryNonce, Buffer.from(hubKey, "hex"), Buffer.from(notaryKey, "hex")]);
}

export function signTranscript(k: NotaryKeys, m: Uint8Array): Auth {
  return {
    t: "auth",
    ed25519: sign(null, m, k.ed25519).toString("base64url"),
    ml_dsa_65: Buffer.from(ml_dsa65.sign(m, k.mlDsaSecret, { context: enc.encode(LINK_CONTEXT), extraEntropy: false })).toString("base64url"),
  };
}

/** Both signatures must verify: one is not enough. */
export function transcriptVerifies(a: Auth, m: Uint8Array, pub: { ed25519: string; ml_dsa_65: string }): boolean {
  try {
    const ed = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: pub.ed25519 }, format: "jwk" });
    return verify(null, m, ed, Buffer.from(a.ed25519, "base64url"))
      && ml_dsa65.verify(Buffer.from(a.ml_dsa_65, "base64url"), m, Buffer.from(pub.ml_dsa_65, "base64url"), { context: enc.encode(LINK_CONTEXT) });
  } catch {
    return false;
  }
}

/** Parses a frame's JSON with the schema, or refuses. */
export function parseFrame<T>(schema: z.ZodType<T>, value: unknown, what: string): T {
  const r = schema.safeParse(value);
  if (!r.success) throw new LinkRefusal("bad_frame", `not a well-formed ${what} frame`);
  return r.data;
}

/**
 * One end of the handshake. `pinned` says whom this end accepts: the notary passes the hub's key hash; the hub passes
 * a lookup from key hash to the peer's name (undefined: not one of its peers).
 */
export class Handshake {
  readonly nonce = randomBytes(NONCE);
  private peer: Hello | undefined;
  private peerName: string | undefined;
  private done = false;

  constructor(private readonly o: { role: Role; keys: NotaryKeys; exporter: Uint8Array; pinned: (keySha256: string) => string | undefined }) {
    if (o.exporter.length !== 32) throw new LinkRefusal("bad_transcript", "the exporter is 32 bytes");
  }

  hello(): Hello {
    return { t: "hello", v: 1, role: this.o.role, nonce: this.nonce.toString("base64url"), ed25519: this.o.keys.ed25519Public, ml_dsa_65: this.o.keys.mlDsaPublic };
  }

  private own(): string { return keySha256({ ed25519: this.o.keys.ed25519Public, ml_dsa_65: this.o.keys.mlDsaPublic }); }

  private message(role: Role): Uint8Array {
    const p = this.peer!;
    const peerNonce = Buffer.from(p.nonce, "base64url");
    const [hubNonce, notaryNonce] = this.o.role === "hub" ? [this.nonce, peerNonce] : [peerNonce, this.nonce];
    const [hubKey, notaryKey] = this.o.role === "hub" ? [this.own(), keySha256(p)] : [keySha256(p), this.own()];
    return transcript(role, this.o.exporter, hubNonce, notaryNonce, hubKey, notaryKey);
  }

  /** The peer's hello: the other role, a pinned key. Returns this end's auth. */
  onHello(value: unknown): Auth {
    if (this.peer) throw new LinkRefusal("unexpected_frame", "a second hello");
    const h = parseFrame(helloSchema, value, "hello");
    if (h.role === this.o.role) throw new LinkRefusal("wrong_role", `the peer says it is a ${h.role} too`);
    const name = this.o.pinned(keySha256(h));
    if (!name) throw new LinkRefusal("wrong_peer_key", `the peer's key ${keySha256(h).slice(0, 16)} is not the pinned one`);
    this.peer = h;
    this.peerName = name;
    return signTranscript(this.o.keys, this.message(this.o.role));
  }

  /** The peer's auth: both of its signatures over the transcript in its role. Returns the authenticated peer. */
  onAuth(value: unknown): { name: string; keySha256: string; keyId: string } {
    if (!this.peer || this.done) throw new LinkRefusal("unexpected_frame", "auth before hello, or twice");
    const a = parseFrame(authSchema, value, "auth");
    const peerRole: Role = this.o.role === "hub" ? "notary" : "hub";
    if (!transcriptVerifies(a, this.message(peerRole), this.peer)) throw new LinkRefusal("bad_signature", "the peer's signature over this session does not verify");
    this.done = true;
    const sha = keySha256(this.peer);
    return { name: this.peerName!, keySha256: sha, keyId: sha.slice(0, 16) };
  }
}

/** The notary's side of the request ids: each must be larger than the last (a replayed or reordered request ends the link). */
export class RequestIds {
  private last = 0;
  accept(n: number): void {
    if (n <= this.last) throw new LinkRefusal("replay", `request id ${n} is not after ${this.last}`);
    this.last = n;
  }
}

/** Length-prefixed JSON frames from a byte stream. */
export class FrameReader {
  private buf: Buffer = Buffer.alloc(0);
  push(chunk: Buffer): unknown[] {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    const out: unknown[] = [];
    for (;;) {
      if (this.buf.length < 4) return out;
      const n = this.buf.readUInt32BE(0);
      if (n === 0 || n > MAX_FRAME) throw new LinkRefusal("bad_frame", `a frame of ${n} bytes`);
      if (this.buf.length < 4 + n) return out;
      const text = this.buf.subarray(4, 4 + n).toString("utf8");
      this.buf = this.buf.subarray(4 + n);
      try { out.push(JSON.parse(text)); } catch { throw new LinkRefusal("bad_frame", "a frame that is not JSON"); }
    }
  }
}

export function frame(value: unknown): Buffer {
  const body = Buffer.from(JSON.stringify(value), "utf8");
  if (body.length > MAX_FRAME) throw new LinkRefusal("bad_frame", "frame too large");
  const head = Buffer.alloc(4);
  head.writeUInt32BE(body.length);
  return Buffer.concat([head, body]);
}

/** The TLS options both ends use: TLS 1.3 only, X25519MLKEM768 only. */
export const TLS_OPTIONS = { minVersion: "TLSv1.3", maxVersion: "TLSv1.3", ecdhCurve: TLS_GROUP } as const;
