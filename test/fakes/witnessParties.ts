// The witnesses of src/witness/, faked for the tests: nothing here is Sigstore, an OpenTimestamps calendar, Bitcoin or
// the owner's VPS, and nothing touches the network.
//   fakeRekor        a log with its own ECDSA P-256 key, answering as Rekor does (RFC 6962 tree, RFC 8785 SET payload,
//                    signed-note checkpoint), as test/transparency.test.ts builds it.
//   FakeCalendar     an OpenTimestamps calendar: a pending attestation now, a Bitcoin attestation once its chain mines.
//                    Its bytes are written here by hand from the format (python-opentimestamps), not with src/witness/ots.ts,
//                    so the parser is checked against an independent writer.
//   FakeBitcoin      blocks with a real proof of work at regtest difficulty (bits 0x207fffff), so headers pass the
//                    verifier's "test" network check and fail its Bitcoin (difficulty 1) check.
//   inProcessWitness the owner's witness service itself (witness-server/witness.mjs), called in-process.
import { createHash, generateKeyPairSync, randomBytes, sign, type KeyObject } from "node:crypto";
import { keyId, setPayload, type HashedRekordBody, type LogTrust, type RekorClient, type RekorEntry } from "../../src/transparency/rekor.js";
import type { OtsCalendar } from "../../src/witness/ots.js";
import type { WitnessClient } from "../../src/witness/tlog.js";
import { addCheckpoint, loadKey, parseLogVkey, type WitnessKey, type WitnessState } from "../../witness-server/witness.mjs";

const sha = (...b: Buffer[]) => createHash("sha256").update(Buffer.concat(b)).digest();
const node = (l: Buffer, r: Buffer) => sha(Buffer.from([1]), l, r);
const mth = (h: Buffer[]): Buffer => { if (h.length === 1) return h[0]!; let k = 1; while (k * 2 < h.length) k *= 2; return node(mth(h.slice(0, k)), mth(h.slice(k))); };
const path = (m: number, h: Buffer[]): Buffer[] => {
  if (h.length <= 1) return [];
  let k = 1; while (k * 2 < h.length) k *= 2;
  return m < k ? [...path(m, h.slice(0, k)), mth(h.slice(k))] : [...path(m - k, h.slice(k)), mth(h.slice(0, k))];
};
const pemOf = (k: KeyObject) => k.export({ type: "spki", format: "pem" }).toString();

export function fakeRekor(origin = "fake.rekor.test") {
  const keys = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const trust: LogTrust = { publicKeyPem: pemOf(keys.publicKey), origin };
  const logID = keyId(trust.publicKeyPem);
  const leaves: Buffer[] = Array.from({ length: 5 }, (_, i) => sha(Buffer.from(`another entry ${i}`)));
  const proposed: HashedRekordBody[] = [];
  let integratedTime = 1796385600; // 2026-12-04T12:00:00Z
  const client: RekorClient = {
    url: "https://fake.rekor.test",
    async createEntry(b) {
      proposed.push(b);
      const body = Buffer.from(JSON.stringify(b)).toString("base64");
      const index = leaves.length;
      const leaf = sha(Buffer.from([0]), Buffer.from(body, "base64"));
      leaves.push(leaf);
      const size = leaves.length, root = mth(leaves);
      const e = { body, integratedTime: integratedTime++, logID, logIndex: 900_000 + index };
      const note = `${origin} - 1\n${size}\n${root.toString("base64")}\n`;
      const cp = `${note}\n— ${origin} ${Buffer.concat([Buffer.from(logID.slice(0, 8), "hex"), sign("sha256", Buffer.from(note), keys.privateKey)]).toString("base64")}\n`;
      const entry: RekorEntry = { ...e, verification: { signedEntryTimestamp: sign("sha256", setPayload(e), keys.privateKey).toString("base64"), inclusionProof: { logIndex: index, treeSize: size, rootHash: root.toString("hex"), hashes: path(index, leaves).map((x) => x.toString("hex")), checkpoint: cp } } };
      return { uuid: `24296fb24b8ad77a${leaf.toString("hex")}`, entry };
    },
  };
  return { trust, client, keys, proposed };
}

// ---- OpenTimestamps, by hand ----

const varuint = (v: number) => { const o: number[] = []; do { let b = v & 0x7f; v >>>= 7; if (v) b |= 0x80; o.push(b); } while (v); return Buffer.from(o); };
const varbytes = (b: Buffer) => Buffer.concat([varuint(b.length), b]);
const PENDING = Buffer.from("83dfe30d2ef90c8e", "hex");
const BITCOIN = Buffer.from("0588960d73d71901", "hex");
const pendingAtt = (uri: string) => Buffer.concat([Buffer.from([0]), PENDING, varbytes(varbytes(Buffer.from(uri, "latin1")))]);
const bitcoinAtt = (h: number) => Buffer.concat([Buffer.from([0]), BITCOIN, varbytes(varuint(h))]);
const append = (b: Buffer) => Buffer.concat([Buffer.from([0xf0]), varbytes(b)]);
const prepend = (b: Buffer) => Buffer.concat([Buffer.from([0xf1]), varbytes(b)]);
const SHA256 = Buffer.from([0x08]);

export class FakeBitcoin {
  readonly headers: Record<string, string> = {};
  height = 870_000;
  time = 1796390000;
  /** A block whose Merkle root is `root`: its 80-byte header, mined at regtest difficulty. */
  mine(root: Buffer): number {
    const h = Buffer.alloc(80);
    h.writeUInt32LE(0x20000000, 0); randomBytes(32).copy(h, 4); root.copy(h, 36); h.writeUInt32LE(this.time, 68); h.writeUInt32LE(0x207fffff, 72);
    for (let nonce = 0; ; nonce++) {
      h.writeUInt32LE(nonce, 76);
      const id = createHash("sha256").update(createHash("sha256").update(h).digest()).digest();
      if (id[31]! < 0x7f) break;
    }
    const height = ++this.height;
    this.time += 600;
    this.headers[String(height)] = h.toString("hex");
    return height;
  }
}

/** A calendar: submit answers prepend(8 random bytes), sha256, pending(url); once mined, get answers the path to a block. */
export class FakeCalendar implements OtsCalendar {
  private pending = new Map<string, Buffer>();
  private done = new Map<string, Buffer>();
  constructor(readonly url: string, readonly chain: FakeBitcoin, readonly answers = true) {}
  async submit(digest: Buffer): Promise<Buffer> {
    if (!this.answers) throw new Error("down");
    const salt = randomBytes(8);
    const commitment = sha(salt, digest);
    this.pending.set(commitment.toString("hex"), commitment);
    return Buffer.concat([prepend(salt), SHA256, pendingAtt(this.url)]);
  }
  /** Puts every pending commitment in a block (a commitment → append → sha256 → sha256 path, like a one-leaf transaction). */
  mineAll(): void {
    for (const [hex, c] of this.pending) {
      const pad = randomBytes(16);
      const root = sha(sha(Buffer.concat([c, pad])));
      const height = this.chain.mine(root);
      this.done.set(hex, Buffer.concat([append(pad), SHA256, SHA256, bitcoinAtt(height)]));
    }
    this.pending.clear();
  }
  async get(commitment: Buffer): Promise<Buffer | null> {
    return this.done.get(commitment.toString("hex")) ?? null;
  }
}

/** The owner's witness service (witness-server/witness.mjs), in-process, as a WitnessClient; its state kept here. */
export function inProcessWitness(name: string, key: WitnessKey, logVkeys: string[], now: () => Date = () => new Date("2026-12-04T12:00:00Z")) {
  const signer = loadKey(name, key);
  const logs = logVkeys.map(parseLogVkey);
  const w = { state: {} as WitnessState, calls: 0, down: false };
  const client: WitnessClient = {
    name,
    async addCheckpoint(body) {
      w.calls++;
      if (w.down) throw new Error("unreachable");
      const a = addCheckpoint(w.state, body, { logs, signer, now: now() });
      if (a.status === 200) w.state = a.state;
      return { status: a.status, body: a.body };
    },
  };
  return { client, vkey: signer.vkey, w };
}
