// Roughtime servers for tests (no network): each answers a request packet as RFC 10049 5.2 describes, signing with a
// long-term key it delegates to an online key, over a Merkle tree of this request and a few other clients' (so PATH
// and INDX are exercised). A server can lie about the time, sign with the wrong key, answer another nonce, or stay
// silent; the transport hands each request to the server whose key it names.

import { ed25519 } from "@noble/curves/ed25519.js";
import { DELEGATION_CONTEXT, RESPONSE_CONTEXT, decodeMessage, encodeMessage, h32, packet, toB64, unpacket, type RoughtimeServer, type RoughtimeTransport } from "../../src/time/roughtime.js";

const u32 = (n: number) => { const b = new Uint8Array(4); new DataView(b.buffer).setUint32(0, n, true); return b; };
const u64 = (n: number) => { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, BigInt(n), true); return b; };
const cat = (...p: Uint8Array[]) => { const o = new Uint8Array(p.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of p) { o.set(x, i); i += x.length; } return o; };

export interface FakeServerOptions {
  /** Seconds added to the true time (a liar). */
  offsetSeconds?: number;
  radius?: number;
  /** Sign the response with a key the delegation does not name. */
  badSignature?: boolean;
  /** Answer another nonce than the one asked. */
  wrongNonce?: boolean;
  /** Never answer. */
  silent?: boolean;
  /** How many other clients' requests share the Merkle tree (0: PATH is empty). */
  batch?: number;
}

export class FakeRoughtimeServer {
  readonly longTerm = ed25519.utils.randomSecretKey();
  readonly online = ed25519.utils.randomSecretKey();
  readonly server: RoughtimeServer;
  requests = 0;
  constructor(name: string, operator: string, private readonly clock: () => number, readonly o: FakeServerOptions = {}) {
    this.server = { name, operator, publicKey: toB64(ed25519.getPublicKey(this.longTerm)), addresses: [{ protocol: "udp", address: `${name}.test:2002` }] };
  }

  answer(request: Uint8Array): Uint8Array {
    this.requests++;
    const req = decodeMessage(unpacket(request));
    const nonce = this.o.wrongNonce ? new Uint8Array(32).fill(7) : req.get("NONC")!;
    const now = Math.floor(this.clock() / 1000) + (this.o.offsetSeconds ?? 0);
    const dele = encodeMessage(new Map([["PUBK", ed25519.getPublicKey(this.online)], ["MINT", u64(now - 86_400)], ["MAXT", u64(now + 86_400)]]));
    const cert = encodeMessage(new Map([["SIG", ed25519.sign(cat(DELEGATION_CONTEXT, dele), this.longTerm)], ["DELE", dele]]));
    // The Merkle tree: our leaf at index `batch` among `batch` other leaves (a power of two in all, or one leaf alone).
    const others = this.o.batch ?? 0;
    const leaves = [...Array.from({ length: others }, (_, i) => h32(new Uint8Array([0]), new Uint8Array([i]))), h32(new Uint8Array([0]), request)];
    let size = 1;
    while (size < leaves.length) size *= 2;
    while (leaves.length < size) leaves.push(h32(new Uint8Array([0]), new Uint8Array([0xee])));
    const index = others;
    const path: Uint8Array[] = [];
    let level = leaves;
    let i = index;
    while (level.length > 1) {
      path.push(level[i ^ 1]!);
      const next: Uint8Array[] = [];
      for (let k = 0; k < level.length; k += 2) next.push(h32(new Uint8Array([1]), level[k]!, level[k + 1]!));
      level = next;
      i >>>= 1;
    }
    const srep = encodeMessage(new Map([["VER", u32(1)], ["RADI", u32(this.o.radius ?? 3)], ["MIDP", u64(now)], ["VERS", u32(1)], ["ROOT", level[0]!]]));
    const signer = this.o.badSignature ? ed25519.utils.randomSecretKey() : this.online;
    const res = encodeMessage(new Map([["SIG", ed25519.sign(cat(RESPONSE_CONTEXT, srep), signer)], ["NONC", nonce], ["TYPE", u32(1)], ["PATH", cat(...path)], ["SREP", srep], ["CERT", cert], ["INDX", u32(index)]]));
    return packet(res);
  }
}

/** A transport to fake servers, by the key a request is sent to. */
export function fakeTransport(servers: FakeRoughtimeServer[]): RoughtimeTransport {
  return async (server, request) => {
    const s = servers.find((x) => x.server.publicKey === server.publicKey);
    if (!s || s.o.silent) throw new Error(`${server.name}: no answer`);
    return s.answer(request);
  };
}
