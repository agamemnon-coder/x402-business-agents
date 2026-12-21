// A real Purser Key over USB HID (scripts/purser-key/hid.ts) and the pilot ceremony (scripts/purser-key/ceremony.ts,
// npm run purser-key:pilot): CTAPHID framing with vendor command 0x50 against a fake key, and the whole ceremony over
// that framing against the Purser Key firmware itself (the emulator, behind a fake HID device that relays each 0x50
// payload, as targets/solo2/too-fast-touch-on-emulator.py does). Refusals first: a key that answers on another
// channel, out of order, with a CTAPHID error, too long or too late; the PIN guard (tries read first, below four not
// asked, asked once, a wrong PIN stops the run and never tries again: the owner's key blocks after 8); one cent changed
// after the hash refused by the key (0xF1) and by Purser. Then: enrolled, bound, approved, and the execution guard.
// Test money only.
import { afterAll, describe, expect, it } from "vitest";
import { CeremonyStop, MIN_PIN_TRIES, runCeremony } from "../scripts/purser-key/ceremony.js";
import { emulatorBinary, PurserKeyEmulator } from "../scripts/purser-key/emulator.js";
import { answer, CTAPHID, openChannel, packets, PURSER_VENDOR, PurserKeyHid, type ReportIo } from "../scripts/purser-key/hid.js";

const CID = 0x0badcafe;

/** A fake key behind 64-byte reports: INIT on broadcast, then vendor 0x50 messages relayed to `handle`. */
class FakeKey implements ReportIo {
  private out: Uint8Array[] = [];
  private inbox: Buffer[] = [];
  keepalives = 0;
  tamper: ((reports: Buffer[]) => Buffer[]) | null = null;
  constructor(private readonly handle: (payload: Buffer) => Promise<Buffer>) {}
  write(report: Buffer): void {
    expect(report.length).toBe(64);
    this.inbox.push(report);
    const first = this.inbox[0]!;
    const len = first.readUInt16BE(5), have = Math.min(57, len) + (this.inbox.length - 1) * 59;
    if (have < len) return;
    const msg = Buffer.concat([first.subarray(7, 7 + Math.min(57, len)), ...this.inbox.slice(1).map((c, i) => { expect(c[4]).toBe(i); return c.subarray(5, 5 + Math.min(59, len - 57 - i * 59)); })]);
    const cid = first.readUInt32BE(0), cmd = first[4]! & 0x7f;
    this.inbox = [];
    if (cmd === CTAPHID.INIT) {
      const body = Buffer.alloc(17); msg.copy(body, 0, 0, 8); body.writeUInt32BE(CID, 8); body[12] = 2;
      this.out.push(...packets(CTAPHID.BROADCAST, CTAPHID.INIT, body));
      return;
    }
    expect([cid, cmd]).toEqual([CID, PURSER_VENDOR]);
    void this.handle(msg).then((a) => {
      const ka = Buffer.alloc(64); ka.writeUInt32BE(CID, 0); ka[4] = 0x80 | CTAPHID.KEEPALIVE; ka[7] = 2;
      const reports = [ka, ...packets(CID, PURSER_VENDOR, a)];
      this.keepalives++;
      this.out.push(...(this.tamper ? this.tamper(reports) : reports));
    });
  }
  async read(deadline: number): Promise<Uint8Array> {
    while (!this.out.length) { if (Date.now() > deadline) throw new Error("the key did not answer in time"); await new Promise((r) => setTimeout(r, 2)); }
    return this.out.shift()!;
  }
}
const report = (cid: number, b4: number, rest: number[] = []) => { const r = Buffer.alloc(64); r.writeUInt32BE(cid >>> 0, 0); r[4] = b4; Buffer.from(rest).copy(r, 5); return new Uint8Array(r); };
const queueIo = (rs: Uint8Array[]): ReportIo => ({ write: () => {}, read: async () => { const r = rs.shift(); if (!r) throw new Error("the key did not answer in time"); return r; } });

describe("CTAPHID with vendor command 0x50: refusals", () => {
  it("skips another channel's reports and keepalives, refuses a CTAPHID error and another command", async () => {
    const ok = packets(CID, PURSER_VENDOR, Buffer.from([0x00, 0xa0]));
    expect(Buffer.from(await answer(queueIo([report(0x1234, 0x80 | PURSER_VENDOR), report(CID, 0x80 | CTAPHID.KEEPALIVE, [0, 0, 2]), ...ok]), CID, PURSER_VENDOR, Date.now() + 1000))).toEqual(Buffer.from([0x00, 0xa0]));
    await expect(answer(queueIo([report(CID, 0x80 | CTAPHID.ERROR, [0, 1, 0x0b])]), CID, PURSER_VENDOR, Date.now() + 1000)).rejects.toThrow(/CTAPHID error 0xb/);
    await expect(answer(queueIo([report(CID, 0x80 | CTAPHID.CBOR, [0, 1, 0])]), CID, PURSER_VENDOR, Date.now() + 1000)).rejects.toThrow(/another command/);
  });
  it("refuses continuation out of order, an answer longer than CTAP allows, and a report that is not 64 bytes", async () => {
    const long = packets(CID, PURSER_VENDOR, Buffer.alloc(200, 7));
    await expect(answer(queueIo([long[0]!, long[2]!, long[1]!]), CID, PURSER_VENDOR, Date.now() + 1000)).rejects.toThrow(/out of order/);
    await expect(answer(queueIo([report(CID, 0x80 | PURSER_VENDOR, [0x1d, 0xba])]), CID, PURSER_VENDOR, Date.now() + 1000)).rejects.toThrow(/longer than CTAP allows/);
    await expect(answer(queueIo([new Uint8Array(63)]), CID, PURSER_VENDOR, Date.now() + 1000)).rejects.toThrow(/64-byte/);
    expect(() => packets(CID, PURSER_VENDOR, Buffer.alloc(CTAPHID.MAX + 1))).toThrow(/too long/);
  });
  it("ignores an INIT answer with another nonce and refuses a channel of 0 or broadcast", async () => {
    const nonce = Buffer.from("12345678");
    const init = (n: Buffer, cid: number) => { const b = Buffer.alloc(17); n.copy(b); b.writeUInt32BE(cid >>> 0, 8); return packets(CTAPHID.BROADCAST, CTAPHID.INIT, b)[0]!; };
    expect(await openChannel(queueIo([init(Buffer.from("other..."), 9), init(nonce, 0x77)]), 1000, nonce)).toBe(0x77);
    await expect(openChannel(queueIo([init(nonce, 0)]), 1000, nonce)).rejects.toThrow(/no channel/);
    await expect(openChannel(queueIo([init(nonce, CTAPHID.BROADCAST)]), 1000, nonce)).rejects.toThrow(/no channel/);
  });
  it("gives up at its deadline when the key goes quiet", async () => {
    const key = new PurserKeyHid(new FakeKey(() => new Promise(() => {})), { timeoutMs: 50 });
    await expect(key.getInfo()).rejects.toThrow(/did not answer in time/);
  });
  it("carries a long message both ways intact (multi-packet, a keepalive first)", async () => {
    const fake = new FakeKey(async (p) => Buffer.concat([Buffer.of(0), p.subarray(1)]));
    const key = new PurserKeyHid(fake);
    const big = Buffer.alloc(3000, 0x41);
    const a = await (key as unknown as { exchange(b: Buffer): Promise<Buffer> }).exchange(Buffer.concat([Buffer.of(0x04), big]));
    expect(a.subarray(1).equals(big)).toBe(true);
    expect(fake.keepalives).toBe(1);
  });
});

const BIN = emulatorBinary({ build: false });
if (!BIN) console.warn("purser-key-hid.test.ts: the ceremony over HID is skipped, the Purser Key emulator is not built (cargo build -p purser-key-emulator)");

describe.skipIf(!BIN)("the pilot ceremony over HID, against the Purser Key firmware", () => {
  const RP = "purser.localhost", ORIGIN = "https://purser.localhost", PIN = "4071";
  const emus: PurserKeyEmulator[] = [];
  afterAll(() => { for (const e of emus) e.close(); });
  const start = async (pin: string | null) => {
    const emu = PurserKeyEmulator.start({ rpId: RP, origins: [ORIGIN], simulatedClock: true, timeoutMs: 1500 });
    emus.push(emu);
    emu.autoPress = 2400;
    if (pin) await emu.setPin(pin);
    return { emu, key: new PurserKeyHid(new FakeKey((p) => emu.relay(p)), { timeoutMs: 20_000 }) };
  };
  const touches: string[] = [];
  const base = { rpId: RP, origin: ORIGIN, touch: (w: string) => { touches.push(w); } };

  it("refuses to ask for a PIN when none is set (0 tries) and never sets one", async () => {
    const { key } = await start(null);
    let asked = false;
    await expect(runCeremony(key, { ...base, pin: async () => { asked = true; return PIN; } })).rejects.toThrow(/0 tries: no PIN is set, or it is blocked/);
    expect(asked).toBe(false);
  });

  it("tries the PIN exactly once: a wrong PIN stops the run, one try spent, nothing made", async () => {
    const { emu, key } = await start(PIN);
    expect(await key.pinRetries()).toBe(8);
    let asked = 0;
    await expect(runCeremony(key, { ...base, pin: async () => { asked++; return "0000"; } })).rejects.toThrow(/wrong PIN; 7 tries left\. The run stops here/);
    expect(asked).toBe(1);
    expect(await key.pinRetries()).toBe(7);
    expect(emu.screens.filter((s) => s.footer === "press-to-sign" || s.footer === "press-to-confirm")).toHaveLength(0);
    // A right PIN restores the tries (not a test of the block: that would block the owner's key).
    await key.pinAuth(PIN, new Uint8Array(32));
    expect(await key.pinRetries()).toBe(8);
  });

  it(`does not ask with fewer than ${MIN_PIN_TRIES} tries left`, async () => {
    const { key } = await start(PIN);
    key.pinRetries = async () => MIN_PIN_TRIES - 1;
    let asked = false;
    const e = await runCeremony(key, { ...base, pin: async () => { asked = true; return PIN; } }).catch((x: unknown) => x);
    expect(e).toBeInstanceOf(CeremonyStop);
    expect(String(e)).toMatch(/only 3 PIN tries are left: not asking/);
    expect(asked).toBe(false);
  });

  it("enrols, binds, refuses one cent changed on the key and at Purser, approves the exact terms, and the guard re-checks", async () => {
    const { key } = await start(PIN);
    const rec = await runCeremony(key, { ...base, pin: async () => PIN });
    const by = (s: string) => rec.steps.find((x) => x.step === s)!;
    expect(rec.steps.every((s) => s.ok)).toBe(true);
    expect(by("one cent changed (key)").detail).toMatch(/challenge_mismatch \(0xF1\), nothing signed/);
    expect(by("one cent changed (Purser)").detail).toMatch(/^refused: /);
    expect(by("bind").detail).toMatch(/post-quantum leg bound/);
    expect(rec.approved).toBe(true);
    expect(rec.termsSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(rec.counters.every((c) => c > 0)).toBe(true);
    expect(rec.pinTriesBefore).toBe(8);
    // No secret in the record: no PIN, no raw credential id.
    expect(JSON.stringify(rec)).not.toContain(PIN);
    expect(rec.hw).toMatch(/^[0-9a-f]{16}$/);
    expect(touches.some((t) => t.includes("do not touch"))).toBe(true);
  }, 60_000);
});
