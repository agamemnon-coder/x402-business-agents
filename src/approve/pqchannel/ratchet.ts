// The post-quantum approval channel's ratchet (docs/security/app-enclave.md, "The approval channel"): how Purser and
// the person's app keep a channel whose keys renew all the time, so that a key stolen today opens neither yesterday's
// messages (forward secrecy) nor, after one round trip, tomorrow's (post-compromise security). It carries approval
// requests to the app and approvals back; it never makes an approval valid: that is the passkey's and the leg's
// signatures over the exact terms (src/passkey/pqLeg.ts), checked whatever the channel says.
//
// Modelled on, and simpler than (read 4 Dec 2026):
//   Signal, The PQXDH Key Agreement Protocol, revision 3 (2023-05-24, updated 2024-01-23):
//     https://signal.org/docs/specifications/pqxdh/  (a KEM to the recipient's published key opens the session)
//   Signal, The Double Ratchet Algorithm, revision 4 (2025-11-04): https://signal.org/docs/specifications/doubleratchet/
//     (KDF chains: a root chain fed by fresh shared secrets, sending and receiving chains, one key per message)
//   Signal, "Signal Protocol and Post-Quantum Ratchets" (SPQR, 2 Oct 2025): https://signal.org/blog/spqr/
//   Apple, "iMessage with PQ3" (21 Feb 2024): https://security.apple.com/blog/imessage-pq3/  (a post-quantum initial
//     key establishment, then a periodic post-quantum rekey "to self-heal from key compromise")
// What is NOT taken from them: no out-of-order delivery (a message must be the next one: a late or repeated one is
// refused and the sender sends again), no skipped-message keys, no header encryption, no chunking of KEM keys (SPQR's
// erasure codes: an approval channel can afford a 1216-byte key in every message). Each of those is a feature this
// channel does without, which makes it small enough to test completely.
//
// The construction, exactly:
//   Suite purser.pqchannel/x-wing-ratchet/v1, on the crypto-agility switch (kind pq-channel-suite): refused, fail
//   closed, at every send and every open once it is off.
//   KEM: X-Wing (ML-KEM-768 + X25519, draft-connolly-cfrg-xwing-kem; src/crypto/pqenc/kems.ts, held to its vectors), so
//   every encapsulation is a fresh ML-KEM-768 encapsulation and an X25519 one: a step is secret while either holds.
//   KDF: HKDF-SHA-256 (RFC 5869); AEAD: AES-256-GCM; both from src/crypto/pqenc/hpke.ts.
//
//   Opening (the app, once): RFC 9180 HPKE base mode to Purser's channel key pk_S with the registered X-Wing suite
//     (0x647a, 0x0001, 0x0002): enc, exporter_secret = SetupBaseS(pk_S, info = L("init", sid, leg, SHA-256(pk_S))).
//     rk_a2s = Export(L("rk", "a2s"), 32), rk_s2a = Export(L("rk", "s2a"), 32). The app's first chain key is
//     HKDF-Expand(rk_a2s, L("ck0", "a2s"), 32); Purser's first message must make a KEM step (it has no chain before).
//     The opening message (hello) carries enc and the app's first ratchet key, and inside it the bound leg's ML-DSA
//     signature over SHA-256("purser/pqchannel/hello/v1" ‖ SHA-256 of the opening), checked by src/approve/pqchannel/
//     server.ts: only the app holding the leg opens a channel for it; only the holder of sk_S can answer it.
//   Each direction has its own root key, advanced only by that direction's sender, so the two never diverge.
//   A KEM step, sender to the peer's newest published key pk_P (id = first 16 bytes of SHA-256(pk_P), hex):
//     (ct, ss) = X-Wing.Encap(pk_P); prk = HKDF-Extract(salt = rk_d, ikm = ss);
//     rk_d = HKDF-Expand(prk, L("rk", d, id, SHA-256(ct)), 32); ck_d = HKDF-Expand(prk, L("ck", d, id, SHA-256(ct)), 32).
//   A sender makes a KEM step when the peer has published a key it has not encapsulated to yet (every round trip),
//   when it has no chain yet, and otherwise every REKEY_EVERY messages (fresh sender randomness to the same key).
//   Each message: mk = HMAC-SHA-256(ck, 0x01), ck = HMAC-SHA-256(ck, 0x02); key ‖ nonce = HKDF-Expand(mk, L("msg"), 44);
//   AES-256-GCM with the header's exact bytes as associated data. Keys are used once and dropped.
//   Ratchet keys: each side publishes its newest X-Wing key in every message; when the peer encapsulates to it, the
//   side makes a new one (and publishes that), and drops every key older than one the peer has used.
//   L(label, parts...) = "purser.pqchannel/v1 " ‖ label, then each part as a 4-byte big-endian length and its bytes.
//
// A refusal (ChannelError) changes nothing: every open works on a copy of the state, kept only when the message opens.

import { createHash } from "node:crypto";
import { z } from "zod";
import { cryptoRefusal } from "../../config/cryptoAgility.js";
import { secureRandomBytes, secureRandomB64u } from "../../crypto/random.js";
import { aeadOpen, aeadSeal, AEAD_AES_256_GCM, concatBytes, hkdfExpand, hkdfExtract, hpkeSuiteId, KDF_HKDF_SHA256, KEM_X_WING, keySchedule, labeledExpand } from "../../crypto/pqenc/hpke.js";
import { X_WING } from "../../crypto/pqenc/kems.js";

export const CHANNEL_SUITE = "purser.pqchannel/x-wing-ratchet/v1";
export const CHANNEL_VERSION = "purser.pqchannel/v1";
/** A KEM step at least this often in a direction, even when the peer has not answered. */
export const REKEY_EVERY = 8;
/** The tag of what the bound leg signs to open a channel: never an approval's challenge (purser/approve/v1). */
export const HELLO_TAG = "purser/pqchannel/hello/v1";

export type Role = "purser" | "app";
const peerOf = (r: Role): Role => (r === "purser" ? "app" : "purser");
const dirOf = (from: Role) => (from === "purser" ? "s2a" : "a2s");
const HPKE_SUITE = hpkeSuiteId(KEM_X_WING, KDF_HKDF_SHA256, AEAD_AES_256_GCM);
const utf8 = (s: string) => new TextEncoder().encode(s);
const b64u = (b: Uint8Array) => Buffer.from(b).toString("base64url");
const unb64u = (s: string) => new Uint8Array(Buffer.from(s, "base64url"));
const sha256 = (b: Uint8Array) => new Uint8Array(createHash("sha256").update(b).digest());

export type ChannelErrorCode = "malformed" | "suite_disabled" | "wrong_session" | "wrong_recipient" | "replay" | "out_of_order" | "unknown_key" | "no_chain" | "decrypt_failed" | "not_authenticated" | "closed";

/** A refusal: nothing was opened or sent, and the state is as it was. */
export class ChannelError extends Error {
  constructor(readonly code: ChannelErrorCode, message: string) { super(`${code}: ${message}`); this.name = "ChannelError"; }
}

/** L(label, parts...). */
export function label(name: string, ...parts: (Uint8Array | string)[]): Uint8Array {
  const out: Uint8Array[] = [utf8(`purser.pqchannel/v1 ${name}`)];
  for (const p of parts) {
    const b = typeof p === "string" ? utf8(p) : p;
    const n = new Uint8Array(4);
    new DataView(n.buffer).setUint32(0, b.length);
    out.push(n, b);
  }
  return concatBytes(...out);
}

/** A ratchet key's id: the first 16 bytes of SHA-256 of the X-Wing public key, hex. */
export const keyIdOf = (publicKey: Uint8Array): string => Buffer.from(sha256(publicKey).subarray(0, 16)).toString("hex");

interface OwnKey { id: string; publicKey: Uint8Array; secretKey: Uint8Array }
interface Chain { rk: Uint8Array; ck: Uint8Array | null; seq: number; epoch: number; sinceKem: number }

export interface ChannelState {
  suite: typeof CHANNEL_SUITE;
  sid: string;
  role: Role;
  /** The post-quantum leg this channel belongs to (its credential id). */
  leg: string;
  send: Chain;
  recv: Chain;
  /** This side's ratchet keys, oldest first; the last is the one it publishes. */
  own: OwnKey[];
  /** The peer's newest published key, and whether this side has encapsulated to it yet. */
  peer: { id: string; publicKey: Uint8Array; used: boolean } | null;
  rekeyEvery: number;
}

function killSwitch(): void {
  const off = cryptoRefusal("pq-channel-suite", CHANNEL_SUITE);
  if (off) throw new ChannelError("suite_disabled", off);
}

function newKey(): OwnKey {
  const { publicKey, secretKey } = X_WING.keygen(secureRandomBytes(32));
  return { id: keyIdOf(publicKey), publicKey, secretKey };
}

function kemStep(c: Chain, ss: Uint8Array, ct: Uint8Array, toId: string, d: string): void {
  const prk = hkdfExtract(c.rk, ss);
  const ctHash = sha256(ct);
  c.rk = hkdfExpand(prk, label("rk", d, toId, ctHash), 32);
  c.ck = hkdfExpand(prk, label("ck", d, toId, ctHash), 32);
  c.epoch += 1;
  c.sinceKem = 0;
}

/** One message key from the chain, and the chain moved on (HMAC-SHA-256(ck, 1) and (ck, 2), as HKDF-Extract writes HMAC). */
function messageKey(c: Chain): { key: Uint8Array; nonce: Uint8Array } {
  if (!c.ck) throw new ChannelError("no_chain", "no chain key in this direction yet");
  const mk = hkdfExtract(c.ck, Uint8Array.of(1));
  c.ck = hkdfExtract(c.ck, Uint8Array.of(2));
  const kn = hkdfExpand(mk, label("msg"), 44);
  return { key: kn.subarray(0, 32), nonce: kn.subarray(32) };
}

const clone = (s: ChannelState): ChannelState => ({
  ...s,
  send: { ...s.send, rk: s.send.rk.slice(), ck: s.send.ck?.slice() ?? null },
  recv: { ...s.recv, rk: s.recv.rk.slice(), ck: s.recv.ck?.slice() ?? null },
  own: s.own.map((k) => ({ ...k })),
  peer: s.peer ? { ...s.peer } : null,
});

const B64U = z.string().regex(/^[A-Za-z0-9_-]*$/);
const KEY_ID = z.string().regex(/^[0-9a-f]{32}$/);
/** A message's header: data from the wire, parsed strictly. */
export const Header = z.object({
  v: z.literal(CHANNEL_VERSION),
  suite: z.string().max(120),
  sid: z.string().regex(/^[A-Za-z0-9_-]{22}$/),
  from: z.enum(["purser", "app"]),
  to: z.enum(["purser", "app"]),
  seq: z.number().int().min(0).max(2 ** 32),
  ek: z.object({ id: KEY_ID, key: B64U.max(2000) }).strict(),
  kem: z.object({ to: KEY_ID, ct: B64U.max(2000) }).strict().optional(),
  init: z.object({ enc: B64U.max(2000), server_key: KEY_ID, leg: z.string().regex(/^[A-Za-z0-9_-]{1,1024}$/) }).strict().optional(),
}).strict();
export type Header = z.infer<typeof Header>;
const Wire = z.object({ h: B64U.max(8000), c: B64U.max(200_000) }).strict();

/** The wire form's two parts: the header's exact bytes, and the ciphertext. */
export function parseWire(wire: string): { headerBytes: Uint8Array; header: Header; ciphertext: Uint8Array } {
  let raw: unknown;
  try { raw = JSON.parse(wire); } catch { throw new ChannelError("malformed", "the message is not JSON"); }
  const w = Wire.safeParse(raw);
  if (!w.success) throw new ChannelError("malformed", "the message is not { h, c }");
  const headerBytes = unb64u(w.data.h);
  let h: unknown;
  try { h = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(headerBytes)); } catch { throw new ChannelError("malformed", "the header is not JSON"); }
  const header = Header.safeParse(h);
  if (!header.success) throw new ChannelError("malformed", `the header is not ${CHANNEL_VERSION}`);
  return { headerBytes, header: header.data, ciphertext: unb64u(w.data.c) };
}

function peerKeyOf(h: Header): { id: string; publicKey: Uint8Array } {
  const pk = unb64u(h.ek.key);
  if (pk.length !== X_WING.publicKeyBytes || keyIdOf(pk) !== h.ek.id) throw new ChannelError("malformed", "the published ratchet key is not an X-Wing key of its id");
  return { id: h.ek.id, publicKey: pk };
}

/** Seals `plaintext` as this side's next message. Returns the wire form and the new state (the caller keeps it). */
export function seal(state: ChannelState, plaintext: Uint8Array, extra: { init?: Header["init"] } = {}): { wire: string; state: ChannelState } {
  killSwitch();
  const s = clone(state);
  const d = dirOf(s.role);
  const header: Header = { v: CHANNEL_VERSION, suite: CHANNEL_SUITE, sid: s.sid, from: s.role, to: peerOf(s.role), seq: s.send.seq, ek: { id: s.own.at(-1)!.id, key: b64u(s.own.at(-1)!.publicKey) } };
  if (extra.init) header.init = extra.init;
  if (s.peer && (!s.peer.used || !s.send.ck || s.send.sinceKem >= s.rekeyEvery)) {
    const { enc, sharedSecret } = X_WING.encap(s.peer.publicKey, secureRandomBytes(X_WING.encapRandomBytes));
    kemStep(s.send, sharedSecret, enc, s.peer.id, d);
    header.kem = { to: s.peer.id, ct: b64u(enc) };
    s.peer.used = true;
  }
  const { key, nonce } = messageKey(s.send);
  const headerBytes = utf8(JSON.stringify(header));
  const c = aeadSeal(key, nonce, headerBytes, plaintext);
  s.send.seq += 1;
  s.send.sinceKem += 1;
  return { wire: JSON.stringify({ h: b64u(headerBytes), c: b64u(c) }), state: s };
}

/**
 * Opens the peer's next message. Refuses (ChannelError, the state untouched) a message for another session or
 * recipient, one already seen (replay) or not the next (reordered), one to a ratchet key this side no longer holds, and
 * one whose header or ciphertext changed. Returns the plaintext and the new state.
 */
export function open(state: ChannelState, wire: string): { plaintext: Uint8Array; header: Header; state: ChannelState } {
  killSwitch();
  const { headerBytes, header: h, ciphertext } = parseWire(wire);
  return openParsed(state, headerBytes, h, ciphertext);
}

/** X-Wing refuses some strings of the right length by throwing (an X25519 part that gives the all-zero secret): a refusal here. */
function decapsulate(ct: Uint8Array, k: { publicKey: Uint8Array; secretKey: Uint8Array }): Uint8Array {
  try { return X_WING.decap(ct, k.secretKey, k.publicKey); } catch { throw new ChannelError("malformed", "the KEM ciphertext is not an X-Wing ciphertext"); }
}

function openParsed(state: ChannelState, headerBytes: Uint8Array, h: Header, ciphertext: Uint8Array): { plaintext: Uint8Array; header: Header; state: ChannelState } {
  if (h.suite !== CHANNEL_SUITE) throw new ChannelError("suite_disabled", `the suite ${h.suite.slice(0, 80)} is not this channel's (${CHANNEL_SUITE})`);
  if (h.sid !== state.sid) throw new ChannelError("wrong_session", "the message belongs to another channel");
  if (h.to !== state.role || h.from !== peerOf(state.role)) throw new ChannelError("wrong_recipient", `the message is from ${h.from} to ${h.to}, and this side is ${state.role}`);
  if (h.seq < state.recv.seq) throw new ChannelError("replay", `message ${h.seq} was already received (next: ${state.recv.seq})`);
  if (h.seq > state.recv.seq) throw new ChannelError("out_of_order", `message ${h.seq} is not the next one (${state.recv.seq}): resend in order`);
  const s = clone(state);
  const published = peerKeyOf(h);
  let used: number | null = null;
  if (h.kem) {
    used = s.own.findIndex((k) => k.id === h.kem!.to);
    if (used < 0) throw new ChannelError("unknown_key", "the message is encrypted to a ratchet key this side does not hold");
    const k = s.own[used]!;
    const ct = unb64u(h.kem.ct);
    if (ct.length !== X_WING.encBytes) throw new ChannelError("malformed", "the KEM ciphertext is not an X-Wing ciphertext");
    kemStep(s.recv, decapsulate(ct, k), ct, k.id, dirOf(s.role === "purser" ? "app" : "purser"));
  }
  const { key, nonce } = messageKey(s.recv);
  const plaintext = aeadOpen(key, nonce, headerBytes, ciphertext);
  if (!plaintext) throw new ChannelError("decrypt_failed", "the message does not open: changed, or not for this channel's keys");
  // Opened: the state moves on.
  s.recv.seq += 1;
  if (used !== null) {
    // Keys older than the one the peer used are gone; when it used the newest, a new one is made and published.
    s.own = s.own.slice(used);
    if (s.own.length === 1) s.own.push(newKey());
  }
  if (!s.peer || s.peer.id !== published.id) s.peer = { ...published, used: false };
  return { plaintext, header: h, state: s };
}

/** Purser's channel key: an X-Wing key pair from a 32-byte seed the owner keeps as a secret (never in code or logs). */
export function channelServerKey(seed: Uint8Array): { publicKey: Uint8Array; secretKey: Uint8Array; id: string } {
  const { publicKey, secretKey } = X_WING.keygen(seed);
  return { publicKey, secretKey, id: keyIdOf(publicKey) };
}

function roots(sharedSecret: Uint8Array, sid: string, leg: string, serverPublicKey: Uint8Array): { a2s: Uint8Array; s2a: Uint8Array } {
  const ks = keySchedule(HPKE_SUITE, sharedSecret, label("init", sid, leg, sha256(serverPublicKey)));
  return {
    a2s: labeledExpand(HPKE_SUITE, ks.exporterSecret, "sec", label("rk", "a2s"), 32),
    s2a: labeledExpand(HPKE_SUITE, ks.exporterSecret, "sec", label("rk", "s2a"), 32),
  };
}

/** What the bound leg signs to open the channel: SHA-256(HELLO_TAG ‖ SHA-256(L("hello", sid, leg, enc, first key))), base64url. */
export function helloChallenge(sid: string, leg: string, enc: Uint8Array, firstKey: Uint8Array): string {
  const opening = sha256(label("hello", sid, leg, enc, firstKey));
  return Buffer.from(sha256(concatBytes(utf8(HELLO_TAG), opening))).toString("base64url");
}

/**
 * The app opens a channel to Purser's key `serverPublicKey` for its leg `leg`: HPKE (X-Wing) to it, its first ratchet
 * key, and `hello` (built from the challenge the leg must sign) sealed as message 0. Returns the wire form and state.
 */
export function initiate(serverPublicKey: Uint8Array, leg: string, hello: (challenge: string) => Uint8Array, o: { rekeyEvery?: number } = {}): { wire: string; state: ChannelState } {
  killSwitch();
  if (serverPublicKey.length !== X_WING.publicKeyBytes) throw new ChannelError("malformed", "Purser's channel key is not an X-Wing public key");
  const sid = secureRandomB64u(16);
  const { enc, sharedSecret } = X_WING.encap(serverPublicKey, secureRandomBytes(X_WING.encapRandomBytes));
  const r = roots(sharedSecret, sid, leg, serverPublicKey);
  const first = newKey();
  const state: ChannelState = {
    suite: CHANNEL_SUITE, sid, role: "app", leg, rekeyEvery: o.rekeyEvery ?? REKEY_EVERY, own: [first], peer: null,
    send: { rk: r.a2s, ck: hkdfExpand(r.a2s, label("ck0", "a2s"), 32), seq: 0, epoch: 0, sinceKem: 0 },
    recv: { rk: r.s2a, ck: null, seq: 0, epoch: 0, sinceKem: 0 },
  };
  return seal(state, hello(helloChallenge(sid, leg, enc, first.publicKey)), { init: { enc: b64u(enc), server_key: keyIdOf(serverPublicKey), leg } });
}

/**
 * Purser receives an opening message: decapsulates with its channel key, derives the roots, opens message 0. The
 * caller must then check the hello inside (the leg's signature over `challenge`) before keeping the state.
 */
export function accept(server: { publicKey: Uint8Array; secretKey: Uint8Array }, wire: string, o: { rekeyEvery?: number } = {}): { plaintext: Uint8Array; header: Header; state: ChannelState; challenge: string } {
  killSwitch();
  const { headerBytes, header: h, ciphertext } = parseWire(wire);
  if (!h.init || h.seq !== 0 || h.from !== "app" || h.to !== "purser") throw new ChannelError("malformed", "not an opening message");
  if (h.init.server_key !== keyIdOf(server.publicKey)) throw new ChannelError("wrong_recipient", "the opening message is for another channel key of Purser's");
  const enc = unb64u(h.init.enc);
  if (enc.length !== X_WING.encBytes) throw new ChannelError("malformed", "the opening's encapsulation is not X-Wing's");
  const r = roots(decapsulate(enc, server), h.sid, h.init.leg, server.publicKey);
  const state: ChannelState = {
    suite: CHANNEL_SUITE, sid: h.sid, role: "purser", leg: h.init.leg, rekeyEvery: o.rekeyEvery ?? REKEY_EVERY, own: [newKey()], peer: null,
    send: { rk: r.s2a, ck: null, seq: 0, epoch: 0, sinceKem: 0 },
    recv: { rk: r.a2s, ck: hkdfExpand(r.a2s, label("ck0", "a2s"), 32), seq: 0, epoch: 0, sinceKem: 0 },
  };
  const opened = openParsed(state, headerBytes, h, ciphertext);
  return { ...opened, challenge: helloChallenge(h.sid, h.init.leg, enc, peerKeyOf(h).publicKey) };
}

// --- State as JSON (to keep it between requests; it holds secret keys: keep it where secrets are kept) ---------------

const Bytes = B64U.max(4000);
const ChainJson = z.object({ rk: Bytes, ck: Bytes.nullable(), seq: z.number().int().min(0), epoch: z.number().int().min(0), sinceKem: z.number().int().min(0) }).strict();
const StateJson = z.object({
  suite: z.literal(CHANNEL_SUITE), sid: z.string(), role: z.enum(["purser", "app"]), leg: z.string(), rekeyEvery: z.number().int().min(1).max(1000),
  send: ChainJson, recv: ChainJson,
  own: z.array(z.object({ id: KEY_ID, publicKey: Bytes, secretKey: Bytes }).strict()).min(1).max(8),
  peer: z.object({ id: KEY_ID, publicKey: Bytes, used: z.boolean() }).strict().nullable(),
}).strict();

export function stateToJson(s: ChannelState): string {
  const chain = (c: Chain) => ({ rk: b64u(c.rk), ck: c.ck ? b64u(c.ck) : null, seq: c.seq, epoch: c.epoch, sinceKem: c.sinceKem });
  return JSON.stringify({ suite: s.suite, sid: s.sid, role: s.role, leg: s.leg, rekeyEvery: s.rekeyEvery, send: chain(s.send), recv: chain(s.recv),
    own: s.own.map((k) => ({ id: k.id, publicKey: b64u(k.publicKey), secretKey: b64u(k.secretKey) })), peer: s.peer ? { id: s.peer.id, publicKey: b64u(s.peer.publicKey), used: s.peer.used } : null });
}

export function stateFromJson(text: string): ChannelState {
  const p = StateJson.safeParse(JSON.parse(text));
  if (!p.success) throw new ChannelError("malformed", "the stored channel state does not parse");
  const j = p.data;
  const chain = (c: z.infer<typeof ChainJson>): Chain => ({ rk: unb64u(c.rk), ck: c.ck === null ? null : unb64u(c.ck), seq: c.seq, epoch: c.epoch, sinceKem: c.sinceKem });
  return { suite: j.suite, sid: j.sid, role: j.role, leg: j.leg, rekeyEvery: j.rekeyEvery, send: chain(j.send), recv: chain(j.recv),
    own: j.own.map((k) => ({ id: k.id, publicKey: unb64u(k.publicKey), secretKey: unb64u(k.secretKey) })), peer: j.peer ? { id: j.peer.id, publicKey: unb64u(j.peer.publicKey), used: j.peer.used } : null };
}
