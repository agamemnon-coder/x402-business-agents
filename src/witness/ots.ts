// OpenTimestamps (https://opentimestamps.org): a digest is committed, through a path of hash operations, into a Bitcoin
// block's Merkle root. Nothing in the proof is signed: it relies only on SHA-256 and on Bitcoin's proof of work, which
// is why it survives a quantum computer that breaks RSA and ECDSA (Grover's search does not undo SHA-256's preimage
// resistance in practice; docs/security/long-term-evidence.md says what is assumed).
//
// The format, as python-opentimestamps defines it (opentimestamps/core/{timestamp,op,notary,serialize}.py, opened
// 4 Dec 2026): a detached proof is the magic "\0OpenTimestamps\0\0Proof\0\xbf\x89\xe2\xe8\x84\xe8\x92\x94", the major
// version 1, the file hash op (0x08 SHA-256), the digest, then a timestamp tree. A tree node is a run of
// "0xff <tag or attestation>" entries ended by one without 0xff; 0x00 starts an attestation (an 8-byte tag and a
// varbytes payload), any other byte is an operation (0xf0 append <varbytes>, 0xf1 prepend <varbytes>, 0x08 sha256,
// 0xf2 reverse, 0xf3 hexlify) followed by the subtree of its result. Integers are unsigned LEB128.
// Attestations read here: pending (83dfe30d2ef90c8e, a calendar URI: a promise, not yet a proof) and Bitcoin
// (0588960d73d71901, a block height: the message at that node must equal the block header's Merkle root).
//
// Calendars (opentimestamps-server otsserver/rpc.py and the client's calendar.py): POST <calendar>/digest with the raw
// digest (at most 64 bytes) answers a serialized timestamp for it; GET <calendar>/timestamp/<hex commitment> answers
// the upgraded timestamp once the calendar's transaction is in a block (404 while pending). The client adds a random
// 16-byte nonce and hashes before submitting, so the calendar never sees the digest itself; so does stamp() here.
//
// Verification is offline: the proof and the 80-byte headers of the blocks it names, fetched once (Esplora
// GET /block-height/:height then GET /block/:hash/header) and kept with the receipts. Each header's proof of work is
// checked against its own target (and, for Bitcoin, at least difficulty 1); that it is on the main chain is not
// something one header can show, and the result says so.

import { createHash } from "node:crypto";
import { secureRandomBytes } from "../crypto/random.js";

export const OTS_MAGIC = Buffer.from("004f70656e54696d657374616d7073000050726f6f6600bf89e2e884e89294", "hex");
const TAG_PENDING = "83dfe30d2ef90c8e";
const TAG_BITCOIN = "0588960d73d71901";
const MAX_MSG = 4096;
const MAX_DEPTH = 256;

export type OtsOp = { op: "append" | "prepend"; arg: Buffer } | { op: "sha256" | "reverse" | "hexlify" };
export type Attestation = { kind: "pending"; uri: string } | { kind: "bitcoin"; height: number } | { kind: "unknown"; tag: string; payload: Buffer };
export interface OtsNode { msg: Buffer; attestations: Attestation[]; ops: { op: OtsOp; next: OtsNode }[] }

const OP_TAG: Record<string, number> = { sha256: 0x08, append: 0xf0, prepend: 0xf1, reverse: 0xf2, hexlify: 0xf3 };

export function applyOp(o: OtsOp, msg: Buffer): Buffer {
  let r: Buffer;
  switch (o.op) {
    case "append": r = Buffer.concat([msg, o.arg]); break;
    case "prepend": r = Buffer.concat([o.arg, msg]); break;
    case "sha256": r = createHash("sha256").update(msg).digest(); break;
    case "reverse": r = Buffer.from(msg).reverse(); break;
    case "hexlify": r = Buffer.from(msg.toString("hex"), "latin1"); break;
  }
  if (r.length > MAX_MSG) throw new Error("an operation's result is longer than 4096 bytes");
  return r;
}

class Reader {
  at = 0;
  constructor(readonly b: Buffer) {}
  bytes(n: number): Buffer { if (this.at + n > this.b.length) throw new Error("the proof ends early"); const r = this.b.subarray(this.at, this.at + n); this.at += n; return r; }
  byte(): number { return this.bytes(1)[0]!; }
  varuint(): number {
    let v = 0, shift = 0;
    for (;;) {
      const x = this.byte();
      v += (x & 0x7f) * 2 ** shift;
      if (!(x & 0x80)) break;
      shift += 7;
      if (shift > 49) throw new Error("an integer in the proof is too large");
    }
    return v;
  }
  varbytes(max: number, min = 0): Buffer { const n = this.varuint(); if (n > max || n < min) throw new Error("a length in the proof is out of range"); return this.bytes(n); }
}

const varuint = (v: number) => { const out: number[] = []; do { let b = v % 128; v = Math.floor(v / 128); if (v > 0) b |= 0x80; out.push(b); } while (v > 0); return Buffer.from(out); };
const varbytes = (b: Buffer) => Buffer.concat([varuint(b.length), b]);

function readAttestation(r: Reader): Attestation {
  const tag = r.bytes(8).toString("hex");
  const payload = r.varbytes(8192);
  const p = new Reader(payload);
  if (tag === TAG_PENDING) {
    const uri = p.varbytes(1000).toString("latin1");
    if (!/^[A-Za-z0-9._/:-]+$/.test(uri)) throw new Error("a pending attestation's URI has characters the format refuses");
    if (p.at !== payload.length) throw new Error("bytes after a pending attestation's URI");
    return { kind: "pending", uri };
  }
  if (tag === TAG_BITCOIN) {
    const height = p.varuint();
    if (height > 2 ** 32 - 1 || p.at !== payload.length) throw new Error("a Bitcoin attestation's height is malformed");
    return { kind: "bitcoin", height };
  }
  return { kind: "unknown", tag, payload: Buffer.from(payload) };
}

function readOp(r: Reader, tag: number): OtsOp {
  if (tag === 0xf0 || tag === 0xf1) return { op: tag === 0xf0 ? "append" : "prepend", arg: Buffer.from(r.varbytes(MAX_MSG, 1)) };
  const name = Object.keys(OP_TAG).find((k) => OP_TAG[k] === tag);
  if (!name || name === "append" || name === "prepend") throw new Error(`an operation this verifier does not know (0x${tag.toString(16)})`);
  return { op: name as "sha256" | "reverse" | "hexlify" };
}

function readNode(r: Reader, msg: Buffer, depth: number): OtsNode {
  if (depth > MAX_DEPTH) throw new Error("the proof is nested too deep");
  const node: OtsNode = { msg, attestations: [], ops: [] };
  const one = (tag: number) => {
    if (tag === 0x00) node.attestations.push(readAttestation(r));
    else {
      const op = readOp(r, tag);
      node.ops.push({ op, next: readNode(r, applyOp(op, msg), depth + 1) });
    }
  };
  let tag = r.byte();
  while (tag === 0xff) { one(r.byte()); tag = r.byte(); }
  one(tag);
  return node;
}

const attBytes = (a: Attestation): Buffer => {
  const [tag, payload] = a.kind === "pending" ? [TAG_PENDING, varbytes(Buffer.from(a.uri, "latin1"))] : a.kind === "bitcoin" ? [TAG_BITCOIN, varuint(a.height)] : [a.tag, a.payload];
  return Buffer.concat([Buffer.from([0x00]), Buffer.from(tag, "hex"), varbytes(payload)]);
};
const opBytes = (o: OtsOp): Buffer => Buffer.concat([Buffer.from([OP_TAG[o.op]!]), "arg" in o ? varbytes(o.arg) : Buffer.alloc(0)]);

/** Serializes a node as python-opentimestamps does (attestations, then operations, each sorted; 0xff before all but the last). */
export function serializeNode(n: OtsNode): Buffer {
  const atts = n.attestations.map(attBytes).sort(Buffer.compare);
  const ops = n.ops.map((o) => ({ head: opBytes(o.op), body: serializeNode(o.next) })).sort((a, b) => Buffer.compare(a.head, b.head));
  const items = [...atts, ...ops.map((o) => Buffer.concat([o.head, o.body]))];
  if (!items.length) throw new Error("an empty timestamp cannot be serialized");
  return Buffer.concat(items.map((x, i) => (i < items.length - 1 ? Buffer.concat([Buffer.from([0xff]), x]) : x)));
}

/** A timestamp tree as a calendar sends it, for the message it commits to. */
export function parseTimestamp(bytes: Buffer, msg: Buffer): OtsNode {
  const r = new Reader(bytes);
  const n = readNode(r, msg, 0);
  if (r.at !== bytes.length) throw new Error("bytes after the timestamp");
  return n;
}

export interface Detached { digest: Buffer; root: OtsNode }

/** A detached .ots proof (SHA-256 file hash only: the only one written here). */
export function parseDetached(bytes: Buffer): Detached {
  const r = new Reader(bytes);
  if (!r.bytes(OTS_MAGIC.length).equals(OTS_MAGIC)) throw new Error("not an OpenTimestamps proof");
  if (r.byte() !== 1) throw new Error("an OpenTimestamps proof of another major version");
  if (r.byte() !== 0x08) throw new Error("the proof's file hash is not SHA-256");
  const digest = Buffer.from(r.bytes(32));
  const root = readNode(r, digest, 0);
  if (r.at !== bytes.length) throw new Error("bytes after the proof");
  return { digest, root };
}

export const serializeDetached = (d: Detached) => Buffer.concat([OTS_MAGIC, Buffer.from([1, 0x08]), d.digest, serializeNode(d.root)]);

/** Merges `b` into `a` (same message): attestations and operations added, subtrees merged. */
export function mergeNode(a: OtsNode, b: OtsNode): void {
  if (!a.msg.equals(b.msg)) throw new Error("two timestamps for different messages cannot be merged");
  for (const x of b.attestations) if (!a.attestations.some((y) => attBytes(y).equals(attBytes(x)))) a.attestations.push(x);
  for (const o of b.ops) {
    const same = a.ops.find((p) => opBytes(p.op).equals(opBytes(o.op)));
    if (same) mergeNode(same.next, o.next); else a.ops.push(o);
  }
}

/** Every attestation in the tree, with the message it attests. */
export function attestations(n: OtsNode): { msg: Buffer; att: Attestation }[] {
  return [...n.attestations.map((att) => ({ msg: n.msg, att })), ...n.ops.flatMap((o) => attestations(o.next))];
}

/** A calendar server, as a port: submit a digest, fetch the upgraded timestamp of a commitment (null while pending). */
export interface OtsCalendar { url: string; submit(digest: Buffer): Promise<Buffer>; get(commitment: Buffer): Promise<Buffer | null> }

export class OtsError extends Error {}

/** The public aggregators the reference client submits to by default (otsclient/cmds.py). */
export const DEFAULT_CALENDARS = ["https://a.pool.opentimestamps.org", "https://b.pool.opentimestamps.org", "https://a.pool.eternitywall.com", "https://ots.btc.catallaxy.com"] as const;
/**
 * The calendars a pending attestation may name, as the reference client's default whitelist has them
 * (opentimestamps/calendar.py DEFAULT_CALENDAR_WHITELIST): the aggregators answer with these calendars' URIs.
 */
export const DEFAULT_CALENDAR_WHITELIST = ["https://*.calendar.opentimestamps.org", "https://*.calendar.eternitywall.com", "https://*.calendar.catallaxy.com"] as const;

/** Whether a calendar URI is allowed by a pattern list ("*" stands for one or more DNS labels, never a "/"). */
export function calendarAllowed(uri: string, patterns: readonly string[]): boolean {
  const u = uri.replace(/\/$/, "");
  return patterns.some((p) => new RegExp(`^${p.replace(/\/$/, "").replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, "[A-Za-z0-9-]+(?:\\.[A-Za-z0-9-]+)*")}$`).test(u));
}

/** A calendar over HTTPS. Errors carry the status only. */
export function httpCalendar(url: string, fetcher: typeof fetch = fetch): OtsCalendar {
  if (!/^https:\/\/[A-Za-z0-9.-]+(:\d+)?$/.test(url)) throw new OtsError("a calendar is an https:// origin");
  const headers = { accept: "application/vnd.opentimestamps.v1", "user-agent": "purser-witness" };
  return {
    url,
    async submit(digest) {
      if (digest.length > 64) throw new OtsError("a calendar takes at most 64 bytes");
      const res = await fetcher(`${url}/digest`, { method: "POST", headers: { ...headers, "content-type": "application/x-www-form-urlencoded" }, body: new Uint8Array(digest), signal: AbortSignal.timeout(30_000) });
      if (res.status !== 200) throw new OtsError(`${url}: HTTP ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    },
    async get(commitment) {
      const res = await fetcher(`${url}/timestamp/${commitment.toString("hex")}`, { headers, signal: AbortSignal.timeout(30_000) });
      if (res.status === 404) return null;
      if (res.status !== 200) throw new OtsError(`${url}: HTTP ${res.status}`);
      return Buffer.from(await res.arrayBuffer());
    },
  };
}

/**
 * Stamps a SHA-256 digest with every calendar that answers (at least one must): digest → append a random 16-byte nonce
 * → SHA-256 → submitted, as the reference client does. Returns the detached proof (pending attestations).
 */
export async function stamp(digest: Buffer, calendars: OtsCalendar[], nonce: Buffer = Buffer.from(secureRandomBytes(16))): Promise<{ proof: Detached; answered: string[]; failed: string[] }> {
  if (digest.length !== 32) throw new OtsError("a SHA-256 digest is 32 bytes");
  const root: OtsNode = { msg: digest, attestations: [], ops: [] };
  const appended: OtsNode = { msg: applyOp({ op: "append", arg: nonce }, digest), attestations: [], ops: [] };
  const tip: OtsNode = { msg: applyOp({ op: "sha256" }, appended.msg), attestations: [], ops: [] };
  appended.ops.push({ op: { op: "sha256" }, next: tip });
  root.ops.push({ op: { op: "append", arg: nonce }, next: appended });
  const answered: string[] = [], failed: string[] = [];
  for (const c of calendars) {
    try { mergeNode(tip, parseTimestamp(await c.submit(tip.msg), tip.msg)); answered.push(c.url); } catch { failed.push(c.url); }
  }
  if (!answered.length) throw new OtsError(`no calendar answered (${failed.join(", ")})`);
  return { proof: { digest, root }, answered, failed };
}

/**
 * Asks each pending attestation's calendar (only those the whitelist allows) for the upgraded timestamp and merges what
 * comes back. Returns how many were upgraded. The proof is changed in place.
 */
export async function upgrade(d: Detached, whitelist: readonly string[], calendarOf: (uri: string) => OtsCalendar = httpCalendar): Promise<number> {
  let n = 0;
  const visit = async (node: OtsNode) => {
    for (const a of [...node.attestations]) {
      if (a.kind !== "pending" || !calendarAllowed(a.uri, whitelist)) continue;
      const c = calendarOf(a.uri.replace(/\/$/, ""));
      const got = await c.get(node.msg).catch(() => null);
      if (got) { mergeNode(node, parseTimestamp(got, node.msg)); n++; }
    }
    for (const o of node.ops) await visit(o.next);
  };
  await visit(d.root);
  return n;
}

// ---- Bitcoin block headers, offline ----

export interface BlockHeader { hash: string; merkleRoot: Buffer; time: number; bits: number }

/** The difficulty-1 target (bits 0x1d00ffff), the easiest a Bitcoin main-chain block may be. */
const DIFF1 = 0xffffn << 208n;

/** An 80-byte header read and its proof of work checked (sha256d of the header, as a little-endian number, at most its target). */
export function readHeader(hex: string, network: "bitcoin" | "test" = "bitcoin"): BlockHeader {
  if (!/^[0-9a-f]{160}$/.test(hex)) throw new OtsError("a block header is 80 bytes of hex");
  const h = Buffer.from(hex, "hex");
  const bits = h.readUInt32LE(72);
  const exp = BigInt(bits >>> 24), mant = BigInt(bits & 0x007fffff);
  if (bits & 0x00800000 || mant === 0n) throw new OtsError("the header's target is not a positive number");
  const target = exp <= 3n ? mant >> (8n * (3n - exp)) : mant << (8n * (exp - 3n));
  const id = createHash("sha256").update(createHash("sha256").update(h).digest()).digest();
  const work = BigInt(`0x${Buffer.from(id).reverse().toString("hex")}`);
  if (work > target) throw new OtsError("the header's proof of work does not meet its own target");
  if (network === "bitcoin" && target > DIFF1) throw new OtsError("the header's target is easier than Bitcoin's minimum (difficulty 1)");
  return { hash: Buffer.from(id).reverse().toString("hex"), merkleRoot: h.subarray(36, 68), time: h.readUInt32LE(68), bits };
}

export interface OtsVerdict {
  /** Each Bitcoin attestation that verified: the block, and its header's time (ISO). */
  bitcoin: { height: number; block: string; time: string }[];
  /** Calendars that only promised (pending): not a proof. */
  pending: string[];
  problems: string[];
}

/**
 * The proof checked offline against the digest it must commit to and the headers kept with it. A Bitcoin attestation
 * without its header, or whose header's Merkle root is not the attested message, is a problem; a pending attestation
 * from a calendar not in `calendars` is a problem (an unknown calendar); an attestation of an unknown kind is ignored.
 */
export function verifyOts(bytes: Buffer, digest: Buffer, o: { calendars: readonly string[]; headers: Record<string, string>; network?: "bitcoin" | "test" }): OtsVerdict {
  const v: OtsVerdict = { bitcoin: [], pending: [], problems: [] };
  let d: Detached;
  try { d = parseDetached(bytes); } catch (e) { v.problems.push(`the proof cannot be read: ${(e as Error).message}`); return v; }
  if (!d.digest.equals(digest)) { v.problems.push(`the proof is for ${d.digest.toString("hex").slice(0, 12)}…, not ${digest.toString("hex").slice(0, 12)}…`); return v; }
  for (const { msg, att } of attestations(d.root)) {
    if (att.kind === "pending") {
      if (calendarAllowed(att.uri, o.calendars)) { if (!v.pending.includes(att.uri)) v.pending.push(att.uri); }
      else v.problems.push(`a pending attestation from an unknown calendar: ${att.uri}`);
    } else if (att.kind === "bitcoin") {
      const hex = o.headers[String(att.height)];
      if (!hex) { v.problems.push(`no header kept for Bitcoin block ${att.height}`); continue; }
      try {
        const h = readHeader(hex, o.network ?? "bitcoin");
        if (!h.merkleRoot.equals(msg)) { v.problems.push(`block ${att.height}'s Merkle root is not the attested message`); continue; }
        v.bitcoin.push({ height: att.height, block: h.hash, time: new Date(h.time * 1000).toISOString() });
      } catch (e) { v.problems.push(`block ${att.height}: ${(e as Error).message}`); }
    }
  }
  return v;
}

/** Fetches the headers a proof names from an Esplora API (e.g. https://blockstream.info/api): height → header hex. */
export async function fetchHeaders(bytes: Buffer, esplora: string, fetcher: typeof fetch = fetch): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const { att } of attestations(parseDetached(bytes).root)) {
    if (att.kind !== "bitcoin" || out[String(att.height)]) continue;
    const hash = (await (await fetcher(`${esplora}/block-height/${att.height}`, { signal: AbortSignal.timeout(20_000) })).text()).trim();
    if (!/^[0-9a-f]{64}$/.test(hash)) throw new OtsError(`no block hash for height ${att.height}`);
    const header = (await (await fetcher(`${esplora}/block/${hash}/header`, { signal: AbortSignal.timeout(20_000) })).text()).trim();
    if (readHeader(header).hash !== hash) throw new OtsError(`the header of block ${att.height} does not hash to ${hash}`);
    out[String(att.height)] = header;
  }
  return out;
}
