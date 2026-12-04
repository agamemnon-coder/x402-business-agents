// Roughtime, the client side (secure time, 4 Dec). Approval windows, signature windows, notary and audit timestamps all
// read a clock, and a clock is the one input a person with the machine can simply set back. Roughtime gives a time that
// a set-back clock cannot forge: each answer is an Ed25519 signature, by a key pinned here, over a time and over a hash
// of our own request, whose nonce we chose. So the answer was made after we asked, by the server whose key we pinned.
//
// The protocol is RFC 10049 (October 2026), "Roughtime: A Protocol for Rough Time Synchronization", the published form
// of draft-ietf-ntp-roughtime (last draft: -15, 17 December 2025). Section numbers below are the RFC's:
//   4     messages: a uint32 count N, N-1 uint32 offsets, N tags, then the values, all little-endian, sorted by tag
//   5     packets: "ROUGHTIM", a uint32 length, a message; UDP or TCP (servers SHOULD speak both)
//   5.1   a request: VER (1), NONC (32 bytes), TYPE (0), SRV (H(0xff || key)), ZZZZ padding to 1024 bytes
//   5.2   a response: SIG, NONC, TYPE (1), PATH, SREP {VER, RADI, MIDP, VERS, ROOT}, CERT {SIG, DELE {PUBK, MINT, MAXT}}, INDX
//   5.3   the Merkle tree: H = the first 32 bytes of SHA-512; leaf H(0x00 || request packet); node H(0x01 || left || right)
//   5.4   a valid response: CERT's SIG by the long-term key, MINT <= MIDP <= MAXT, the Merkle path to ROOT, SREP's SIG by PUBK
//   8.2   the measurement: at least three servers, queried in sequence and the sequence twice; each nonce after the first
//         is H(previous response || rand), so the responses are chained; every pair i before j must satisfy
//         MIDP_i - RADI_i <= MIDP_j + RADI_j, else a server lied (malfeasance)
//   8.4.1 the malfeasance report: {responses: [{rand, publicKey, request, response}]}, base64
// The RFC's own Appendix B report (three real responses, one server inconsistent) is this module's interoperability
// test (test/roughtime.test.ts).
//
// Pure apart from the hash and the signature check: no clock, no network. The caller hands in a transport (UDP and TCP
// for Node: src/time/roughtimeTransport.ts) and a monotonic clock, and gets back a verdict with a proof bundle that
// anyone can verify again offline (verifyProofBundle). Runs in Node and in Workers (node:crypto under nodejs_compat,
// @noble/curves for Ed25519).

import { createHash } from "node:crypto";
import { ed25519 } from "@noble/curves/ed25519.js";

/** The protocol version RFC 10049 specifies. */
export const ROUGHTIME_VERSION = 1;
/** "ROUGHTIM", the first eight bytes of every packet. */
const MAGIC = new TextEncoder().encode("ROUGHTIM");
/**
 * Context strings (RFC 10049 5.2.1, 5.2.6), each with its terminating zero byte. Spelled "RoughTime", as on the wire:
 * the RFC's prose writes "Roughtime v1 ...", but its own Appendix B responses, and the deployed servers, sign with
 * "RoughTime v1 ..." (test/roughtime.test.ts verifies Appendix B with these bytes and refuses the prose spelling).
 */
export const RESPONSE_CONTEXT = new TextEncoder().encode("RoughTime v1 response signature\0");
export const DELEGATION_CONTEXT = new TextEncoder().encode("RoughTime v1 delegation signature\0");
/** A request message is padded to this size (5.1: at least 1024 bytes over UDP). */
const REQUEST_SIZE = 1024;
/** Our own limit on what we parse: a response is never larger than our request (9.7), plus room for its header. */
const MAX_PACKET = 64 * 1024;
const MAX_TAGS = 64;

export class RoughtimeError extends Error {
  constructor(message: string) { super(message); this.name = "RoughtimeError"; }
}

// --- bytes ---------------------------------------------------------------------------------------------------------

/** H(x): the first 32 bytes of SHA-512 (5.3). */
export function h32(...parts: Uint8Array[]): Uint8Array {
  const sha = createHash("sha512");
  for (const p of parts) sha.update(p);
  return new Uint8Array(sha.digest().subarray(0, 32));
}

const concat = (...parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};
const u32 = (n: number): Uint8Array => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n >>> 0, true); return b; };
const readU32 = (b: Uint8Array, at = 0): number => new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(at, true);
const readU64 = (b: Uint8Array): bigint => new DataView(b.buffer, b.byteOffset, b.byteLength).getBigUint64(0, true);
const equal = (a: Uint8Array, b: Uint8Array): boolean => a.length === b.length && a.every((x, i) => x === b[i]);
export const toB64 = (b: Uint8Array): string => Buffer.from(b).toString("base64");
export const fromB64 = (s: string): Uint8Array => new Uint8Array(Buffer.from(s, "base64"));

// --- tags and messages (section 4) ---------------------------------------------------------------------------------

/** A tag's uint32 value: its ASCII bytes, the first byte least significant, padded with zero bytes (4.1.3). */
export function tagValue(tag: string): number {
  if (!/^[A-Z]{1,4}$/.test(tag)) throw new RoughtimeError(`not a Roughtime tag: ${tag}`);
  let v = 0;
  for (let i = 3; i >= 0; i--) v = (v * 256) + (i < tag.length ? tag.charCodeAt(i) : 0);
  return v >>> 0;
}

function tagName(v: number): string | null {
  const bytes = u32(v);
  let s = "";
  let padding = false;
  for (const b of bytes) {
    if (b === 0) { padding = true; continue; }
    if (padding || b < 0x41 || b > 0x5a) return null;
    s += String.fromCharCode(b);
  }
  return s.length ? s : null;
}

export type Message = Map<string, Uint8Array>;

/** A message: its tags sorted by value, offsets multiples of four (4.2). */
export function encodeMessage(m: Message): Uint8Array {
  const entries = [...m.entries()].map(([t, v]) => ({ t: tagValue(t), v })).sort((a, b) => a.t - b.t);
  if (!entries.length) throw new RoughtimeError("a message has at least one tag");
  const header: Uint8Array[] = [u32(entries.length)];
  let offset = 0;
  entries.forEach((e, i) => {
    if (i < entries.length - 1 && e.v.length % 4 !== 0) throw new RoughtimeError("a value's length is a multiple of four");
    if (i > 0) header.push(u32(offset));
    offset += e.v.length;
  });
  return concat(...header, ...entries.map((e) => u32(e.t)), ...entries.map((e) => e.v));
}

/** A message read back, every rule of 4.2 checked: no unknown layout, no repeated or unsorted tag, nothing out of bounds. */
export function decodeMessage(b: Uint8Array): Message {
  if (b.length < 4) throw new RoughtimeError("a message is at least four bytes");
  const n = readU32(b);
  if (n < 1 || n > MAX_TAGS) throw new RoughtimeError(`a message with ${n} tags`);
  const headerLen = 4 + 4 * (n - 1) + 4 * n;
  if (b.length < headerLen) throw new RoughtimeError("the message is shorter than its header");
  const offsets = [0];
  for (let i = 0; i < n - 1; i++) offsets.push(readU32(b, 4 + 4 * i));
  const values = b.subarray(headerLen);
  const out: Message = new Map();
  let lastTag = -1;
  for (let i = 0; i < n; i++) {
    const t = readU32(b, 4 + 4 * (n - 1) + 4 * i);
    if (t <= lastTag) throw new RoughtimeError("tags are not in ascending order");
    lastTag = t;
    const start = offsets[i]!;
    const end = i === n - 1 ? values.length : offsets[i + 1]!;
    if (start % 4 !== 0 || end < start || end > values.length) throw new RoughtimeError("an offset is out of bounds or not a multiple of four");
    const name = tagName(t);
    // Unknown tags are ignored (7: grease), but only well-formed ones are kept.
    if (name) out.set(name, values.subarray(start, end));
  }
  return out;
}

export function packet(message: Uint8Array): Uint8Array {
  return concat(MAGIC, u32(message.length), message);
}

export function unpacket(p: Uint8Array): Uint8Array {
  if (p.length < 12 || p.length > MAX_PACKET) throw new RoughtimeError("not a Roughtime packet (length)");
  if (!equal(p.subarray(0, 8), MAGIC)) throw new RoughtimeError("not a Roughtime packet (no ROUGHTIM)");
  const len = readU32(p, 8);
  if (len !== p.length - 12) throw new RoughtimeError("the packet's length field does not match");
  return p.subarray(12);
}

// --- servers -------------------------------------------------------------------------------------------------------

export interface RoughtimeServer {
  name: string;
  /** Who runs it: two servers of one operator count as one in a quorum (8.1: "not run by the same parties"). */
  operator: string;
  /** The long-term Ed25519 public key, base64 (32 bytes), pinned. */
  publicKey: string;
  addresses: { protocol: "udp" | "tcp"; address: string }[];
}

/** SRV (5.1.4): H(0xff || public key). */
export const srvOf = (publicKey: Uint8Array): Uint8Array => h32(new Uint8Array([0xff]), publicKey);

/** A request packet (5.1) for this nonce, naming the server's key. */
export function buildRequest(nonce: Uint8Array, publicKey: Uint8Array | null): Uint8Array {
  if (nonce.length !== 32) throw new RoughtimeError("a nonce is 32 bytes");
  const base: Message = new Map([["VER", u32(ROUGHTIME_VERSION)], ["NONC", nonce], ["TYPE", u32(0)]]);
  if (publicKey) base.set("SRV", srvOf(publicKey));
  const bare = encodeMessage(new Map([...base, ["ZZZZ", new Uint8Array(0)]]));
  base.set("ZZZZ", new Uint8Array(Math.max(0, REQUEST_SIZE - bare.length)));
  return packet(encodeMessage(base));
}

// --- one response (5.2, 5.3, 5.4) ----------------------------------------------------------------------------------

export interface VerifiedResponse {
  /** MIDP and RADI, in seconds (4.1.4, 5.2.5): the server vouches that true time was in (midp - radi, midp + radi). */
  midp: number;
  radi: number;
  /** The delegated key's window (5.2.6). */
  mint: number;
  maxt: number;
}

function need(m: Message, tag: string, len?: number): Uint8Array {
  const v = m.get(tag);
  if (!v) throw new RoughtimeError(`the response has no ${tag}`);
  if (len !== undefined && v.length !== len) throw new RoughtimeError(`${tag} is ${v.length} bytes, not ${len}`);
  return v;
}

function verifies(sig: Uint8Array, msg: Uint8Array, key: Uint8Array): boolean {
  try { return ed25519.verify(sig, msg, key, { zip215: false }); } catch { return false; }
}

const seconds = (b: Uint8Array): number => {
  const v = readU64(b);
  if (v > BigInt(Number.MAX_SAFE_INTEGER)) throw new RoughtimeError("a timestamp beyond any date we accept");
  return Number(v);
};

/**
 * Whether `responsePacket` is a valid answer (5.4) to `requestPacket` from the server whose long-term key is
 * `publicKey`; throws RoughtimeError naming the first check that failed.
 */
export function verifyResponse(requestPacket: Uint8Array, responsePacket: Uint8Array, publicKey: Uint8Array): VerifiedResponse {
  if (publicKey.length !== 32) throw new RoughtimeError("a pinned key is 32 bytes");
  const req = decodeMessage(unpacket(requestPacket));
  const res = decodeMessage(unpacket(responsePacket));
  const type = need(res, "TYPE", 4);
  if (readU32(type) !== 1) throw new RoughtimeError("not a response (TYPE is not 1)");
  if (!equal(need(res, "NONC", 32), need(req, "NONC", 32))) throw new RoughtimeError("the response answers another nonce");
  const sig = need(res, "SIG", 64);
  const srep = need(res, "SREP");
  const cert = decodeMessage(need(res, "CERT"));
  const dele = need(cert, "DELE");
  if (!verifies(need(cert, "SIG", 64), concat(DELEGATION_CONTEXT, dele), publicKey)) throw new RoughtimeError("the delegation is not signed by the pinned key");
  const d = decodeMessage(dele);
  const pubk = need(d, "PUBK", 32);
  const mint = seconds(need(d, "MINT", 8));
  const maxt = seconds(need(d, "MAXT", 8));
  if (!verifies(sig, concat(RESPONSE_CONTEXT, srep), pubk)) throw new RoughtimeError("the signed response does not verify with the delegated key");
  const s = decodeMessage(srep);
  const ver = readU32(need(s, "VER", 4));
  if (ver !== ROUGHTIME_VERSION) throw new RoughtimeError(`the response is version ${ver}, not ${ROUGHTIME_VERSION}`);
  const vers = need(s, "VERS");
  if (vers.length % 4 !== 0 || vers.length === 0 || vers.length > 128) throw new RoughtimeError("VERS is malformed");
  const list = Array.from({ length: vers.length / 4 }, (_, i) => readU32(vers, 4 * i));
  if (!list.includes(ver) || list.some((v, i) => i > 0 && v <= list[i - 1]!)) throw new RoughtimeError("VERS does not list VER in ascending order");
  const radi = readU32(need(s, "RADI", 4));
  if (radi === 0) throw new RoughtimeError("RADI is zero");
  const midp = seconds(need(s, "MIDP", 8));
  if (midp < mint || midp > maxt) throw new RoughtimeError("MIDP is outside the delegation's window");
  // The Merkle path (5.3.1): our request packet is a leaf under ROOT.
  const path = need(res, "PATH");
  if (path.length % 32 !== 0 || path.length > 32 * 32) throw new RoughtimeError("PATH is malformed");
  let index = readU32(need(res, "INDX", 4));
  let node = h32(new Uint8Array([0x00]), requestPacket);
  for (let i = 0; i < path.length; i += 32) {
    const sibling = path.subarray(i, i + 32);
    node = (index & 1) === 0 ? h32(new Uint8Array([0x01]), node, sibling) : h32(new Uint8Array([0x01]), sibling, node);
    index >>>= 1;
  }
  if (index !== 0 || !equal(node, need(s, "ROOT", 32))) throw new RoughtimeError("the Merkle path does not lead from our request to ROOT");
  return { midp, radi, mint, maxt };
}

// --- the measurement (8.2) -----------------------------------------------------------------------------------------

/** Sends one request packet to one server and answers its response packet (UDP or TCP: src/time/roughtimeTransport.ts). */
export type RoughtimeTransport = (server: RoughtimeServer, request: Uint8Array) => Promise<Uint8Array>;

export interface Probe {
  server: string;
  operator: string;
  publicKey: string;
  /** The 32 bytes the nonce was derived with (absent for the first probe of a measurement without a seed). */
  rand: string;
  request: string;
  response: string | null;
  /** The verified time, in seconds, when the response was valid. */
  midp: number | null;
  radi: number | null;
  /** Local monotonic milliseconds when the request left and the response came (never written into a bundle's proof). */
  sentMono: number;
  recvMono: number | null;
  error: string | null;
}

export interface Verdict {
  ok: boolean;
  /** Distinct operators whose answers agree, and those outvoted or inconsistent. */
  agree: string[];
  outvoted: string[];
  /** In milliseconds since the epoch: true time at the end of the measurement was at least lo and at most hi. */
  lo: number | null;
  hi: number | null;
  /** Why not, when not ok. */
  reason: string | null;
  /** RFC 10049 8.4.1, when two valid responses break causal order. */
  malfeasance: { responses: { rand?: string; publicKey: string; request: string; response: string }[] } | null;
}

export interface Measurement { seed: string | null; probes: Probe[]; verdict: Verdict; endMono: number }

export interface MeasureOptions {
  /** Random bytes (crypto.getRandomValues); tests pass their own. */
  random?: (n: number) => Uint8Array;
  /** A monotonic clock in milliseconds (performance.now): a wall clock set back does not move it. */
  monotonic: () => number;
  /** A value the caller chose (a nonce of its own): the first nonce is H(seed || rand), so every answer is provably after it. */
  seed?: Uint8Array;
  /** How many distinct operators must agree; default: a majority of those asked, and never fewer than two. */
  quorum?: number;
  /** Seconds of disagreement tolerated between servers beyond their own radii (default 10). */
  toleranceSeconds?: number;
  /** A response later than this (ms) after its request is not counted (8.2: an implementation-dependent maximum). */
  maxRttMs?: number;
}

const defaultRandom = (n: number): Uint8Array => crypto.getRandomValues(new Uint8Array(n));

/**
 * One measurement (8.2): every server in the given order, the sequence twice, each nonce chained to the previous valid
 * response. At least three servers of three operators are asked; the verdict needs a quorum of operators to agree.
 */
export async function measure(servers: RoughtimeServer[], transport: RoughtimeTransport, o: MeasureOptions): Promise<Measurement> {
  const operators = new Set(servers.map((s) => s.operator));
  if (servers.length < 3 || operators.size < 3) throw new RoughtimeError("a measurement asks at least three servers run by three different operators (RFC 10049 8.1)");
  const random = o.random ?? defaultRandom;
  const probes: Probe[] = [];
  let previous: Uint8Array | null = null;
  for (const server of [...servers, ...servers]) {
    const rand = random(32);
    const nonce = previous ? h32(previous, rand) : o.seed ? h32(o.seed, rand) : rand;
    const key = fromB64(server.publicKey);
    const request = buildRequest(nonce, key);
    const sentMono = o.monotonic();
    const probe: Probe = { server: server.name, operator: server.operator, publicKey: server.publicKey, rand: toB64(rand), request: toB64(request), response: null, midp: null, radi: null, sentMono, recvMono: null, error: null };
    try {
      const response = await transport(server, request);
      probe.recvMono = o.monotonic();
      probe.response = toB64(response);
      if (o.maxRttMs !== undefined && probe.recvMono - sentMono > o.maxRttMs) throw new RoughtimeError(`answered after ${Math.round(probe.recvMono - sentMono)} ms, more than ${o.maxRttMs}`);
      const v = verifyResponse(request, response, key);
      probe.midp = v.midp;
      probe.radi = v.radi;
      previous = response;
    } catch (e) {
      probe.error = (e instanceof Error ? e.message : String(e)).slice(0, 200);
    }
    probes.push(probe);
  }
  const endMono = o.monotonic();
  return { seed: o.seed ? toB64(o.seed) : null, probes, verdict: decide(probes, { endMono, quorum: o.quorum, toleranceSeconds: o.toleranceSeconds }), endMono };
}

/**
 * The verdict over valid probes: causal order between every pair (8.2), then the largest set of operators whose
 * intervals agree within the tolerance (one point in time inside all of them), which must be a quorum. A server whose
 * answers break causal order, disagree with each other, or fall outside the agreeing set is outvoted. With monotonic
 * times (a live measurement) each interval is carried forward to the end of the measurement; without them (a bundle
 * read back offline) the intervals are compared as answered, and no ceiling is given.
 */
export function decide(probes: Probe[], o: { endMono?: number; quorum?: number; toleranceSeconds?: number } = {}): Verdict {
  const valid = probes.filter((p) => p.midp !== null && p.radi !== null && p.response);
  const asked = new Set(probes.map((p) => p.operator));
  const quorum = Math.max(2, o.quorum ?? Math.floor(asked.size / 2) + 1);
  const tol = (o.toleranceSeconds ?? 10) * 1000;
  // Causal order (8.2): for i received before j, MIDP_i - RADI_i <= MIDP_j + RADI_j.
  const broken: [string, string][] = [];
  let report: Verdict["malfeasance"] = null;
  for (let i = 0; i < valid.length; i++) {
    for (let j = i + 1; j < valid.length; j++) {
      const a = valid[i]!;
      const b = valid[j]!;
      if (a.midp! - a.radi! > b.midp! + b.radi!) {
        report ??= { responses: probes.filter((p) => p.response).map((p, k) => ({ ...(k > 0 ? { rand: p.rand } : {}), publicKey: p.publicKey, request: p.request, response: p.response! })) };
        broken.push([a.operator, b.operator]);
      }
    }
  }
  // Each operator's interval at the end of the measurement, the intersection of its own probes'.
  const intervals = new Map<string, { lo: number; hi: number } | null>();
  for (const p of valid) {
    const carried = o.endMono !== undefined && p.recvMono !== null;
    const lo = (p.midp! - p.radi!) * 1000 + (carried ? Math.max(0, o.endMono! - p.recvMono!) : 0);
    // Offline the upper bound is the one at the response itself: answers seconds apart, within the tolerance.
    const hi = (p.midp! + p.radi!) * 1000 + (carried ? Math.max(0, o.endMono! - p.sentMono) : 0);
    const had = intervals.get(p.operator);
    if (had === null) continue;
    const next = had ? { lo: Math.max(had.lo, lo), hi: Math.min(had.hi, hi) } : { lo, hi };
    intervals.set(p.operator, next.lo - tol <= next.hi ? next : null);
  }
  // An operator inconsistent with itself is out; a party to a causal-order break still takes part in the vote below,
  // whose majority decides which side lied: the liar is the one left outside the agreeing set.
  const candidates = [...intervals.entries()].filter((e): e is [string, { lo: number; hi: number }] => e[1] !== null);
  // The point covered by the most intervals, each widened by the tolerance (Marzullo's sweep).
  const edges = candidates.flatMap(([op, iv]) => [{ at: iv.lo - tol, d: 1, op }, { at: iv.hi + tol, d: -1, op }]).sort((x, y) => x.at - y.at || y.d - x.d);
  let best = 0;
  let count = 0;
  let bestAt = Number.NaN;
  for (const e of edges) {
    count += e.d;
    if (count > best) { best = count; bestAt = e.at; }
  }
  const agree = candidates.filter(([, iv]) => iv.lo - tol <= bestAt && bestAt <= iv.hi + tol).map(([op]) => op).sort();
  const outvoted = [...asked].filter((op) => !agree.includes(op)).sort();
  const fail = (reason: string): Verdict => ({ ok: false, agree, outvoted, lo: null, hi: null, reason, malfeasance: report });
  if (agree.length < quorum) return fail(`only ${agree.length} of ${asked.size} operators agree (${agree.join(", ") || "none"}); a quorum is ${quorum}`);
  // A causal-order break between two operators who both agree with the majority means the tolerance hid a lie.
  if (broken.some(([a, b]) => agree.includes(a) && agree.includes(b))) return fail("two agreeing servers break causal order; no time is trusted from this measurement");
  const mine = agree.map((op) => intervals.get(op)!);
  // A ceiling only from a live measurement: carried forward with the monotonic clock to its end.
  const live = o.endMono !== undefined && valid.every((p) => p.recvMono !== null);
  return { ok: true, agree, outvoted, lo: Math.max(...mine.map((iv) => iv.lo)), hi: live ? Math.min(...mine.map((iv) => iv.hi)) : null, reason: null, malfeasance: report };
}

// --- the proof bundle ----------------------------------------------------------------------------------------------

/** What a measurement proves, for the record: every request and response, and the verdict. Verifiable offline. */
export interface ProofBundle {
  scheme: "purser/roughtime-proof/v1";
  rfc: "RFC 10049";
  seed: string | null;
  probes: { server: string; operator: string; publicKey: string; rand: string; request: string; response: string | null; error: string | null }[];
  verdict: { agree: string[]; outvoted: string[]; lo: number; hi: number | null; quorum: number; tolerance_seconds: number };
  malfeasance: Verdict["malfeasance"];
}

export function proofBundleOf(m: Measurement, o: { quorum?: number; toleranceSeconds?: number } = {}): ProofBundle {
  if (!m.verdict.ok || m.verdict.lo === null) throw new RoughtimeError(`no quorum: ${m.verdict.reason}`);
  const asked = new Set(m.probes.map((p) => p.operator)).size;
  return {
    scheme: "purser/roughtime-proof/v1", rfc: "RFC 10049", seed: m.seed,
    probes: m.probes.map((p) => ({ server: p.server, operator: p.operator, publicKey: p.publicKey, rand: p.rand, request: p.request, response: p.response, error: p.error })),
    verdict: { agree: m.verdict.agree, outvoted: m.verdict.outvoted, lo: m.verdict.lo, hi: m.verdict.hi, quorum: Math.max(2, o.quorum ?? Math.floor(asked / 2) + 1), tolerance_seconds: o.toleranceSeconds ?? 10 },
    malfeasance: m.verdict.malfeasance,
  };
}

/**
 * Verifies a proof bundle again, offline, against the pinned servers: each key is one we pin, each request carries the
 * nonce the chain says (the seed's, then H(previous valid response || rand)), each response verifies, and a quorum of
 * operators agrees. Answers the floor it proves: true time was at least `lo` (ms) when the last response came.
 */
export function verifyProofBundle(b: ProofBundle, pinned: RoughtimeServer[], o: { seed?: Uint8Array } = {}): { lo: number; agree: string[] } {
  if (b.scheme !== "purser/roughtime-proof/v1") throw new RoughtimeError("not a Roughtime proof bundle");
  const byKey = new Map(pinned.map((s) => [s.publicKey, s]));
  if (o.seed && b.seed !== toB64(o.seed)) throw new RoughtimeError("the bundle was not measured from this seed");
  let previous: Uint8Array | null = null;
  const probes: Probe[] = [];
  b.probes.forEach((p, i) => {
    const server = byKey.get(p.publicKey);
    if (!server || server.operator !== p.operator) throw new RoughtimeError(`probe ${i} names a key that is not pinned`);
    const req = fromB64(p.request);
    const rand = fromB64(p.rand);
    const nonce = need(decodeMessage(unpacket(req)), "NONC", 32);
    const want = previous ? h32(previous, rand) : b.seed ? h32(fromB64(b.seed), rand) : rand;
    if (!equal(nonce, want)) throw new RoughtimeError(`probe ${i}'s nonce is not chained to the one before it`);
    let midp: number | null = null;
    let radi: number | null = null;
    if (p.response) {
      try {
        const v = verifyResponse(req, fromB64(p.response), fromB64(p.publicKey));
        midp = v.midp;
        radi = v.radi;
        previous = fromB64(p.response);
      } catch { /* a response that does not verify counts as none, as it did when measured */ }
    }
    probes.push({ server: p.server, operator: p.operator, publicKey: p.publicKey, rand: p.rand, request: p.request, response: p.response, midp, radi, sentMono: 0, recvMono: null, error: p.error });
  });
  const v = decide(probes, { quorum: b.verdict.quorum, toleranceSeconds: b.verdict.tolerance_seconds });
  if (!v.ok || v.lo === null) throw new RoughtimeError(`the bundle proves no quorum: ${v.reason}`);
  return { lo: v.lo, agree: v.agree };
}

/** The SHA-256 of a bundle's canonical JSON, for an audit row. */
export function bundleSha256(b: ProofBundle): string {
  return createHash("sha256").update(JSON.stringify(b)).digest("hex");
}
