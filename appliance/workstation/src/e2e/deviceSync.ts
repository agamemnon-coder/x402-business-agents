// End-to-end sync of the brain's notes and the settings between one person's devices (X-591-052): encrypted to each
// device (X-Wing: X25519 AND ML-KEM-768), signed by the device that wrote it (Ed25519 AND ML-DSA-65), through any
// transport that only carries sealed blobs (./signcrypt.ts). The transport, a relay, a folder or a bucket, sees sizes and
// timing; it can drop, delay, reorder, replay or swap blobs, and none of that changes what a device accepts.
//
// A sync group: the person's devices, each pinned by its card after comparing safety numbers on both screens (pin). Each
// device sends records: { group, device, seq, prev, items }, where seq counts that device's records from 1 and prev is
// the hash of its previous record (a chain per device). A receiving device accepts a device's record only as the next
// one of that chain:
//   - seq at or below the last one accepted from that device: refused, replay;
//   - seq the next one but prev not the hash of the last accepted: refused, fork (the device, or something holding its
//     key, wrote two histories; or the transport rewrote one);
//   - seq further ahead: held back as a gap until the records before it arrive (a later pull retries it), never applied
//     out of order;
//   - a record from a device not pinned, or not for this group, or with an item that claims another device wrote it:
//     refused.
// An item is { kind: note | setting, key, value (null: deleted), version, device }: a Lamport clock per group. An item
// applies only when (version, device) is above what the device holds for that key: an older value never overwrites a
// newer one (refused, rollback), whichever device or blob carries it.
//
// The state (what each device last accepted, the values with their versions) is what makes replay and rollback
// refusable: the caller keeps it, sealed at rest (the file vault, ../files/vault.ts); toJSON and fromJSON carry it.

import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { cardJson, CardSchema, E2eRefused, fingerprint, openAndVerify, parseCard, signAndSeal, type Identity, type PublicCard } from "./signcrypt.js";

export const SYNC_KIND = "device-sync";

/** Carries sealed blobs to a device (by its fingerprint). It is never trusted with anything but delivery. */
export interface SyncTransport {
  put(device: string, blob: Uint8Array): Promise<void>;
  /** Every blob waiting for the device, removed from the transport. */
  take(device: string): Promise<Uint8Array[]>;
}

/** A transport in memory (tests, or two devices in one process). */
export class MemoryTransport implements SyncTransport {
  readonly boxes = new Map<string, Uint8Array[]>();
  async put(device: string, blob: Uint8Array): Promise<void> { this.boxes.set(device, [...(this.boxes.get(device) ?? []), blob]); }
  async take(device: string): Promise<Uint8Array[]> { const b = this.boxes.get(device) ?? []; this.boxes.delete(device); return b; }
}

const hex64 = z.string().regex(/^[0-9a-f]{64}$/);
const ItemSchema = z.strictObject({
  kind: z.enum(["note", "setting"]),
  key: z.string().min(1).max(512).regex(/^[^\0]+$/),
  value: z.string().max(1_000_000).nullable(),
  version: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  device: hex64,
});
export type SyncItem = z.infer<typeof ItemSchema>;
const RecordSchema = z.strictObject({
  group: z.string().regex(/^[0-9a-f]{32}$/),
  device: hex64,
  seq: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  prev: z.union([hex64, z.literal("genesis")]),
  items: z.array(ItemSchema).max(10_000),
});
type SyncRecord = z.infer<typeof RecordSchema>;

const Held = z.strictObject({ inner: z.string(), from: hex64 });
const StateSchema = z.strictObject({
  format: z.literal("purser.devsync.state/v1"),
  group: z.string().regex(/^[0-9a-f]{32}$/),
  devices: z.record(hex64, CardSchema),
  seq: z.number().int().min(0),
  head: z.union([hex64, z.literal("genesis")]),
  clock: z.number().int().min(0),
  peers: z.record(hex64, z.strictObject({ seq: z.number().int().min(0), head: z.union([hex64, z.literal("genesis")]) })),
  values: z.record(z.string(), ItemSchema),
  pending: z.array(ItemSchema),
  held: z.array(Held),
});
export type SyncState = z.infer<typeof StateSchema>;

/** The hash a record is chained by: over its fields in a fixed order, so both ends compute the same bytes. */
export function recordHash(r: SyncRecord): string {
  const canon = JSON.stringify({ group: r.group, device: r.device, seq: r.seq, prev: r.prev, items: r.items.map((i) => ({ kind: i.kind, key: i.key, value: i.value, version: i.version, device: i.device })) });
  return createHash("sha256").update("purser.devsync/record/v1\n").update(canon).digest("hex");
}

const slot = (kind: SyncItem["kind"], key: string) => `${kind}:${key}`;
/** Whether item a is newer than b: the higher version, and on a tie the higher device fingerprint (every device agrees). */
const newer = (a: SyncItem, b: SyncItem | undefined) => !b || a.version > b.version || (a.version === b.version && a.device > b.device);

export interface PullResult { applied: SyncItem[]; refused: { from: string; code: string; message: string }[]; held: number }

export class DeviceSync {
  private constructor(private readonly me: Identity, private readonly state: SyncState, private readonly transport: SyncTransport) {}

  /** A new group with this device in it (the first device makes the group's id). */
  static create(me: Identity, transport: SyncTransport, group = randomBytes(16).toString("hex")): DeviceSync {
    const fp = fingerprint(me.card);
    return new DeviceSync(me, { format: "purser.devsync.state/v1", group, devices: { [fp]: cardJson(me.card) }, seq: 0, head: "genesis", clock: 0, peers: {}, values: {}, pending: [], held: [] }, transport);
  }

  /** The state as kept between runs (untrusted when read back: parsed, and this device must be in it). */
  static fromJSON(me: Identity, json: unknown, transport: SyncTransport): DeviceSync {
    const r = StateSchema.safeParse(json);
    if (!r.success) throw new E2eRefused("malformed", `not a device sync state: ${r.error.issues[0]?.path.join(".")} ${r.error.issues[0]?.message}`);
    if (!r.data.devices[fingerprint(me.card)]) throw new E2eRefused("not_for_me", "this state is not this device's");
    return new DeviceSync(me, r.data, transport);
  }

  toJSON(): SyncState { return JSON.parse(JSON.stringify(this.state)) as SyncState; }
  get group(): string { return this.state.group; }
  get fingerprint(): string { return fingerprint(this.me.card); }

  /**
   * Pins another device of the group by its card, once the person compared its safety number with this one's on both
   * screens. A device already pinned with other keys is refused: a new device is a new pin, never a silent change.
   */
  pin(card: PublicCard): string {
    const fp = fingerprint(card);
    const had = this.state.devices[fp];
    if (!had) {
      for (const c of Object.values(this.state.devices)) if (c.enc.kid === card.enc.kid || (c.sign.ed25519 === card.sign.ed25519)) throw new E2eRefused("key_changed", "a device already pinned holds one of these keys: refused");
      this.state.devices[fp] = cardJson(card);
    }
    return fp;
  }

  /** Removes a device (lost or sold): nothing more is sent to it, and nothing from it is accepted. */
  unpin(fp: string): void {
    if (fp === this.fingerprint) throw new E2eRefused("key_changed", "a device does not unpin itself");
    delete this.state.devices[fp];
    delete this.state.peers[fp];
  }

  /** The value held for a note or a setting (null: deleted or never set). */
  value(kind: SyncItem["kind"], key: string): string | null { return this.state.values[slot(kind, key)]?.value ?? null; }

  /** A change made on this device: applied here at once, sent with the next push. */
  set(kind: SyncItem["kind"], key: string, value: string | null): SyncItem {
    const item = ItemSchema.parse({ kind, key, value, version: ++this.state.clock, device: this.fingerprint });
    this.state.values[slot(kind, key)] = item;
    this.state.pending.push(item);
    return item;
  }

  /** Sends the changes made since the last push, as the next record of this device's chain, to every other pinned device. */
  async push(now = new Date()): Promise<{ seq: number; sent: number } | null> {
    if (!this.state.pending.length) return null;
    const rec: SyncRecord = { group: this.state.group, device: this.fingerprint, seq: this.state.seq + 1, prev: this.state.head, items: this.state.pending };
    const others = Object.entries(this.state.devices).filter(([fp]) => fp !== this.fingerprint);
    const id = randomBytes(16).toString("hex");
    const blobs = others.map(([fp, c]) => [fp, signAndSeal(this.me, parseCard(c), rec, { purpose: "device-sync", space: `sync:${this.state.group}`, kind: SYNC_KIND, id, now })] as const);
    for (const [fp, blob] of blobs) await this.transport.put(fp, blob);
    this.state.seq = rec.seq;
    this.state.head = recordHash(rec);
    this.state.pending = [];
    return { seq: rec.seq, sent: blobs.length };
  }

  /** Takes what waits for this device and applies every record that is the next of its device's chain. */
  async pull(): Promise<PullResult> {
    const out: PullResult = { applied: [], refused: [], held: 0 };
    const pinned = (fp: string) => (this.state.devices[fp] && fp !== this.fingerprint ? parseCard(this.state.devices[fp]) : null);
    const ready: { rec: SyncRecord; from: string }[] = [];
    // A held record that no longer reads (state tampered at rest) is refused on its own, never aborting the pull.
    for (const h of this.state.held) {
      let rec: unknown;
      try { rec = JSON.parse(h.inner); } catch { rec = null; }
      const r = RecordSchema.safeParse(rec);
      if (r.success) ready.push({ rec: r.data, from: h.from });
      else out.refused.push({ from: h.from, code: "malformed", message: "a held record no longer reads: refused" });
    }
    this.state.held = [];
    for (const blob of await this.transport.take(this.fingerprint)) {
      try {
        const o = openAndVerify(this.me, blob, { purpose: "device-sync", space: `sync:${this.state.group}`, kind: SYNC_KIND, pinned });
        const r = RecordSchema.safeParse(o.inner.body);
        if (!r.success) throw new E2eRefused("malformed", "the record does not parse");
        if (r.data.group !== this.state.group) throw new E2eRefused("not_for_me", "a record of another sync group");
        if (r.data.device !== o.fingerprint) throw new E2eRefused("malformed", "the record names another device than the one that signed it");
        if (r.data.items.some((i) => i.device !== o.fingerprint)) throw new E2eRefused("malformed", "an item claims another device wrote it");
        ready.push({ rec: r.data, from: o.fingerprint });
      } catch (e) {
        if (!(e instanceof E2eRefused)) throw e;
        out.refused.push({ from: "unknown", code: e.code, message: e.message });
      }
    }
    // Each device's records in chain order; a record ahead of its chain waits.
    ready.sort((a, b) => (a.from === b.from ? a.rec.seq - b.rec.seq : a.from < b.from ? -1 : 1));
    for (const { rec, from } of ready) {
      if (!this.state.devices[from]) { out.refused.push({ from, code: "unknown_sender", message: "the device was unpinned" }); continue; }
      const peer = this.state.peers[from] ?? { seq: 0, head: "genesis" as const };
      if (rec.seq <= peer.seq) { out.refused.push({ from, code: "replay", message: `record ${rec.seq} of ${from.slice(0, 12)}… was accepted already (last ${peer.seq})` }); continue; }
      if (rec.seq > peer.seq + 1) { this.state.held.push({ inner: JSON.stringify(rec), from }); out.held++; continue; }
      if (rec.prev !== peer.head) { out.refused.push({ from, code: "fork", message: `record ${rec.seq} of ${from.slice(0, 12)}… does not follow the record accepted before it` }); continue; }
      this.state.peers[from] = { seq: rec.seq, head: recordHash(rec) };
      for (const item of rec.items) {
        this.state.clock = Math.max(this.state.clock, item.version);
        const k = slot(item.kind, item.key);
        if (newer(item, this.state.values[k])) { this.state.values[k] = item; out.applied.push(item); } else out.refused.push({ from, code: "rollback", message: `${k} version ${item.version} is not newer than the one held (${this.state.values[k]!.version})` });
      }
    }
    // A record still ahead of its chain (held) is tried again on the next pull.
    return out;
  }
}
