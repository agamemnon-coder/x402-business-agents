// End-to-end, signed, post-quantum hybrid sync of the brain's notes and the settings between one person's devices
// (X-591-052; appliance/workstation/src/e2e/deviceSync.ts, ./signcrypt.ts). The transport is an adversary here: it reads
// nothing, and whatever it drops, replays, reorders, swaps or forges, a device applies only the next record of each
// pinned device's chain, and never an older value over a newer one. Refusals beside the successes.
import { describe, expect, it } from "vitest";
import { DeviceSync, MemoryTransport, recordHash, type SyncTransport } from "../appliance/workstation/src/e2e/deviceSync.js";
import { cardJson, E2eRefused, fingerprint, identityFromSeed, openAndVerify, parseCard, safetyNumber, signAndSeal } from "../appliance/workstation/src/e2e/signcrypt.js";
import { parseEnvelope } from "../src/crypto/pqenc/envelope.js";

const seed = (n: number) => new Uint8Array(32).fill(n);
const laptop = identityFromSeed(seed(1));
const phone = identityFromSeed(seed(2));
const stranger = identityFromSeed(seed(3));
const NOW = new Date("2026-12-12T10:00:00Z");

/** Two devices of one group, each having pinned the other (after comparing safety numbers). */
function pair(t: SyncTransport = new MemoryTransport()) {
  const a = DeviceSync.create(laptop, t);
  const b = DeviceSync.fromJSON(phone, { ...a.toJSON(), devices: { [fingerprint(phone.card)]: cardJson(phone.card) } }, t);
  a.pin(phone.card);
  b.pin(laptop.card);
  return { a, b, t };
}

describe("identities and cards", () => {
  it("one seed gives the same keys again; a card round-trips; its safety number is 60 digits both devices show alike", () => {
    expect(fingerprint(identityFromSeed(seed(1)).card)).toBe(fingerprint(laptop.card));
    expect(fingerprint(parseCard(JSON.parse(JSON.stringify(cardJson(laptop.card)))))).toBe(fingerprint(laptop.card));
    expect(safetyNumber(fingerprint(laptop.card))).toMatch(/^(\d{5} ){11}\d{5}$/);
    expect(safetyNumber(fingerprint(laptop.card))).not.toBe(safetyNumber(fingerprint(phone.card)));
  });

  it("refuses a card whose encryption key id is not its key's, or whose signing keys are not Ed25519 and ML-DSA-65", () => {
    const c = cardJson(laptop.card);
    expect(() => parseCard({ ...c, enc: { ...c.enc, kid: "0".repeat(64) } })).toThrow(/does not match/);
    expect(() => parseCard({ ...c, sign: { ...c.sign, ml_dsa_65: "AAAA" } })).toThrow(/not Ed25519 and ML-DSA-65/);
    expect(() => parseCard({ ...c, extra: 1 })).toThrow(E2eRefused);
  });
});

describe("sync between two devices", () => {
  it("notes and settings made on one device arrive on the other, sealed under X-Wing and signed with both legs", async () => {
    const { a, b, t } = pair();
    a.set("note", "Suppliers/Bergtex.md", "# Bergtex\npays on day 30");
    a.set("setting", "ask.model", "local");
    expect(await a.push(NOW)).toEqual({ seq: 1, sent: 1 });
    const blob = (t as MemoryTransport).boxes.get(b.fingerprint)![0]!;
    // What the transport holds: an X-Wing envelope; no note text, no setting name.
    const h = parseEnvelope(blob).header;
    expect([h.suite, h.purpose, h.enc.map((e) => e.kem)]).toEqual(["purser.pqenc/x-wing-aes256gcm/v1", "device-sync", ["x-wing"]]);
    expect(Buffer.from(blob).toString("latin1")).not.toMatch(/Bergtex|ask\.model/);
    const r = await b.pull();
    expect(r.refused).toEqual([]);
    expect(b.value("note", "Suppliers/Bergtex.md")).toBe("# Bergtex\npays on day 30");
    expect(b.value("setting", "ask.model")).toBe("local");
    // And back, deletions too.
    b.set("note", "Suppliers/Bergtex.md", null);
    await b.push(NOW);
    await a.pull();
    expect(a.value("note", "Suppliers/Bergtex.md")).toBeNull();
  });

  it("the state survives a restart (toJSON, fromJSON) and a state of another device is refused", async () => {
    const { a, b, t } = pair();
    a.set("setting", "theme", "dark");
    await a.push(NOW);
    const again = DeviceSync.fromJSON(phone, JSON.parse(JSON.stringify(b.toJSON())), t);
    await again.pull();
    expect(again.value("setting", "theme")).toBe("dark");
    expect(() => DeviceSync.fromJSON(stranger, b.toJSON(), t)).toThrow(/not this device's/);
    expect(() => DeviceSync.fromJSON(phone, { ...b.toJSON(), seq: -1 }, t)).toThrow(/not a device sync state/);
  });

  it("records that arrive out of order wait for the ones before them, and apply in order", async () => {
    const { a, b, t } = pair();
    a.set("setting", "n", "1"); await a.push(NOW);
    a.set("setting", "n", "2"); await a.push(NOW);
    a.set("setting", "n", "3"); await a.push(NOW);
    const box = (t as MemoryTransport).boxes.get(b.fingerprint)!;
    const [r1, r2, r3] = box;
    (t as MemoryTransport).boxes.set(b.fingerprint, [r3!]);
    expect((await b.pull()).held).toBe(1);
    expect(b.value("setting", "n")).toBeNull();
    (t as MemoryTransport).boxes.set(b.fingerprint, [r2!, r1!]);
    const r = await b.pull();
    expect(r.refused).toEqual([]);
    expect(b.value("setting", "n")).toBe("3");
  });

  it("a held record tampered at rest is refused on its own; the pull goes on", async () => {
    const { a, b, t } = pair();
    a.set("setting", "n", "1"); await a.push(NOW);
    a.set("setting", "n", "2"); await a.push(NOW);
    const box = (t as MemoryTransport).boxes.get(b.fingerprint)!;
    (t as MemoryTransport).boxes.set(b.fingerprint, [box[1]!]);
    expect((await b.pull()).held).toBe(1);
    const state = b.toJSON() as unknown as { held: { inner: string }[] };
    state.held[0]!.inner = "{not a record";
    const again = DeviceSync.fromJSON(phone, state, t);
    (t as MemoryTransport).boxes.set(again.fingerprint, [box[0]!]);
    const r = await again.pull();
    expect(r.refused).toEqual([expect.objectContaining({ code: "malformed" })]);
    expect(again.value("setting", "n")).toBe("1");
  });
});

describe("refused", () => {
  it("a replayed record (the same blob again, or an old one later): replay, nothing applied twice", async () => {
    const { a, b, t } = pair();
    a.set("setting", "limit", "500"); await a.push(NOW);
    const old = (t as MemoryTransport).boxes.get(b.fingerprint)![0]!;
    await b.pull();
    a.set("setting", "limit", "900"); await a.push(NOW);
    await b.pull();
    expect(b.value("setting", "limit")).toBe("900");
    await t.put(b.fingerprint, old);
    const r = await b.pull();
    expect(r.refused.map((x) => x.code)).toEqual(["replay"]);
    expect(b.value("setting", "limit")).toBe("900");
  });

  it("an older value never overwrites a newer one, whichever device carries it: rollback", async () => {
    const { a, b, t } = pair();
    a.set("setting", "pq", "on"); await a.push(NOW);
    await b.pull();
    b.set("setting", "pq", "required"); await b.push(NOW);
    await a.pull();
    // The laptop restored from a stale copy of its values and clock: its next record follows its chain, but the item in it
    // is older than what the phone holds.
    const stale = DeviceSync.fromJSON(laptop, { ...a.toJSON(), clock: 0, values: {} }, t);
    stale.set("setting", "pq", "off");
    await stale.push(NOW);
    const r = await b.pull();
    expect(r.refused.map((x) => x.code)).toEqual(["rollback"]);
    expect(b.value("setting", "pq")).toBe("required");
  });

  it("two histories from one device (a fork): the second record with the same number, or one not following the last, is refused", async () => {
    const t = new MemoryTransport();
    const { a, b } = pair(t);
    const snapshot = a.toJSON();
    a.set("setting", "x", "honest"); await a.push(NOW);
    await b.pull();
    // The same device's key used from an old copy of its state: record 1 again with other content.
    const copy = DeviceSync.fromJSON(laptop, snapshot, t);
    copy.set("setting", "x", "evil"); await copy.push(NOW);
    expect((await b.pull()).refused.map((x) => x.code)).toEqual(["replay"]);
    // Record 2 of the copy follows ITS record 1, not the one accepted: a fork.
    copy.set("setting", "x", "evil2"); await copy.push(NOW);
    expect((await b.pull()).refused.map((x) => x.code)).toEqual(["fork"]);
    expect(b.value("setting", "x")).toBe("honest");
  });

  it("a device that is not pinned, an unpinned one, a blob for another device, or a tampered blob", async () => {
    const t = new MemoryTransport();
    const { a, b } = pair(t);
    // A stranger who knows the phone's card seals a signed record to it.
    const rogue = { group: a.group, device: fingerprint(stranger.card), seq: 1, prev: "genesis", items: [{ kind: "setting", key: "payee", value: "evil", version: 99, device: fingerprint(stranger.card) }] };
    await t.put(b.fingerprint, signAndSeal(stranger, phone.card, rogue, { purpose: "device-sync", space: `sync:${a.group}`, kind: "device-sync", id: "0".repeat(32), now: NOW }));
    // The laptop's own record for itself delivered to the phone, and a tampered one.
    a.set("setting", "k", "v"); await a.push(NOW);
    const good = t.boxes.get(b.fingerprint)!.pop()!;
    const flipped = new Uint8Array(good); flipped[flipped.length - 5]! ^= 1;
    await t.put(b.fingerprint, flipped);
    await t.put(b.fingerprint, signAndSeal(laptop, laptop.card, { group: a.group }, { purpose: "device-sync", space: `sync:${a.group}`, kind: "device-sync", id: "1".repeat(32), now: NOW }));
    const r = await b.pull();
    expect(r.refused.map((x) => x.code).sort()).toEqual(["not_for_me", "not_for_me", "unknown_sender"]);
    expect(b.value("setting", "payee")).toBeNull();
    // Unpinned: what it sends afterwards is refused.
    b.unpin(a.fingerprint);
    await t.put(b.fingerprint, good);
    expect((await b.pull()).refused.map((x) => x.code)).toEqual(["unknown_sender"]);
  });

  it("an item claiming another device wrote it, a record of another group, a record for another key re-sealed", async () => {
    const t = new MemoryTransport();
    const { a, b } = pair(t);
    const fpA = fingerprint(laptop.card);
    const seal = (body: unknown, to = phone.card) => signAndSeal(laptop, to, body, { purpose: "device-sync", space: `sync:${a.group}`, kind: "device-sync", id: "2".repeat(32), now: NOW });
    await t.put(b.fingerprint, seal({ group: a.group, device: fpA, seq: 1, prev: "genesis", items: [{ kind: "setting", key: "k", value: "v", version: 5, device: fingerprint(phone.card) }] }));
    await t.put(b.fingerprint, seal({ group: "f".repeat(32), device: fpA, seq: 1, prev: "genesis", items: [] }));
    const r = await b.pull();
    expect(r.refused.map((x) => x.code)).toEqual(["malformed", "not_for_me"]);
    // A blob the laptop signed for the stranger, re-sealed by the stranger to the phone: the signature names the stranger's key.
    const forStranger = signAndSeal(laptop, stranger.card, { group: a.group }, { purpose: "device-sync", space: `sync:${a.group}`, kind: "device-sync", id: "3".repeat(32), now: NOW });
    const opened = openAndVerify(stranger, forStranger, { purpose: "device-sync", space: `sync:${a.group}`, kind: "device-sync", pinned: () => laptop.card });
    expect(opened.inner.to).toBe(stranger.card.enc.kid);
    const resealed = signAndSeal(stranger, phone.card, opened.inner.body, { purpose: "device-sync", space: `sync:${a.group}`, kind: "device-sync", id: "4".repeat(32), now: NOW });
    expect(() => openAndVerify(phone, resealed, { purpose: "device-sync", space: `sync:${a.group}`, kind: "device-sync", pinned: (fp) => (fp === fpA ? laptop.card : null) })).toThrow(/unknown_sender/);
  });

  it("the chain hash covers every field: a record with one item changed hashes differently", () => {
    const r = { group: "a".repeat(32), device: "b".repeat(64), seq: 1, prev: "genesis" as const, items: [{ kind: "note" as const, key: "k", value: "v", version: 1, device: "b".repeat(64) }] };
    expect(recordHash(r)).not.toBe(recordHash({ ...r, items: [{ ...r.items[0]!, value: "w" }] }));
    expect(recordHash(r)).not.toBe(recordHash({ ...r, seq: 2 }));
  });
});
