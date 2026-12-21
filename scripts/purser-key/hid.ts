// A real Purser Key over USB HID (Linux hidraw): CTAPHID (CTAP 2.1 §11.2) with the Purser app's vendor command 0x50,
// whose payload is the device's CTAP2-style message (a command byte and CBOR; a status byte and CBOR back), exactly as
// the emulator's channel 1 (hardware/purser-key/firmware/targets/solo2/README.md). A browser's WebAuthn never reaches
// the app; this, or the Purser extension's host, does.
//
// What the key sends is data: every report is 64 bytes on the channel the key gave us, continuation packets in order,
// an answer no longer than CTAP allows (7609 bytes), keepalives counted against a deadline, a CTAPHID error refused.
// Test money only.

import { closeSync, createReadStream, openSync, readFileSync, readdirSync, writeSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { join } from "node:path";
import { PurserKeyClient } from "./client.js";

export const CTAPHID = { INIT: 0x06, CBOR: 0x10, KEEPALIVE: 0x3b, ERROR: 0x3f, BROADCAST: 0xffffffff, REPORT: 64, MAX: 7609 } as const;
/** The Purser app's vendor command (the Solo 2's admin app has 0x51 to 0x72). */
export const PURSER_VENDOR = 0x50;
/** pid.codes 1209:BEEE, the Solo 2 with the Purser image. */
export const PURSER_USB = { vid: "1209", pid: "beee" } as const;

export interface ReportIo { write(report: Buffer): void; read(deadline: number): Promise<Uint8Array> }

/** One message as CTAPHID reports: an init packet (cid, cmd|0x80, length, 57 bytes), then continuation packets (59 bytes). */
export function packets(cid: number, cmd: number, payload: Uint8Array): Buffer[] {
  if (payload.length > CTAPHID.MAX) throw new Error("message too long for CTAPHID");
  const out: Buffer[] = [], first = Buffer.alloc(CTAPHID.REPORT);
  first.writeUInt32BE(cid >>> 0, 0); first[4] = 0x80 | cmd; first.writeUInt16BE(payload.length, 5); Buffer.from(payload.subarray(0, 57)).copy(first, 7); out.push(first);
  for (let off = 57, seq = 0; off < payload.length; off += 59, seq++) {
    if (seq > 0x7f) throw new Error("message too long for CTAPHID");
    const p = Buffer.alloc(CTAPHID.REPORT); p.writeUInt32BE(cid >>> 0, 0); p[4] = seq; Buffer.from(payload.subarray(off, off + 59)).copy(p, 5); out.push(p);
  }
  return out;
}

/** Reassemble one answer on `cid`; another channel's reports are skipped, keepalives wait until the deadline. */
export async function answer(io: ReportIo, cid: number, cmd: number, deadline: number): Promise<Uint8Array> {
  let p: Uint8Array;
  for (;;) {
    p = await io.read(deadline);
    if (p.length !== CTAPHID.REPORT) throw new Error("not a 64-byte CTAPHID report");
    if (Buffer.from(p).readUInt32BE(0) !== cid >>> 0) continue;
    if (p[4] === (0x80 | CTAPHID.KEEPALIVE)) continue; // 1: processing, 2: waiting for the touch
    break;
  }
  if (p[4] === (0x80 | CTAPHID.ERROR)) throw new Error(`the key answered with CTAPHID error 0x${p[7]!.toString(16)}`);
  if (p[4] !== (0x80 | cmd)) throw new Error("the key answered another command");
  const len = Buffer.from(p).readUInt16BE(5);
  if (len > CTAPHID.MAX) throw new Error("the key's answer is longer than CTAP allows");
  const body = Buffer.alloc(len); Buffer.from(p.subarray(7, 7 + Math.min(57, len))).copy(body, 0);
  for (let off = 57, seq = 0; off < len; off += 59, seq++) {
    const c = await io.read(deadline);
    if (c.length !== CTAPHID.REPORT || Buffer.from(c).readUInt32BE(0) !== cid >>> 0 || c[4] !== seq) throw new Error("CTAPHID continuation out of order");
    Buffer.from(c.subarray(5, 5 + Math.min(59, len - off))).copy(body, off);
  }
  return new Uint8Array(body);
}

/** CTAPHID INIT on the broadcast channel, the nonce checked; the channel the key gives. */
export async function openChannel(io: ReportIo, timeoutMs = 3000, nonce: Uint8Array = new Uint8Array(randomBytes(8))): Promise<number> {
  for (const p of packets(CTAPHID.BROADCAST, CTAPHID.INIT, nonce)) io.write(p);
  const deadline = Date.now() + timeoutMs;
  for (let i = 0; i < 8; i++) {
    const init = await answer(io, CTAPHID.BROADCAST, CTAPHID.INIT, deadline);
    if (init.length >= 17 && Buffer.from(init.subarray(0, 8)).equals(Buffer.from(nonce))) {
      const cid = Buffer.from(init).readUInt32BE(8);
      if (cid === 0 || cid === CTAPHID.BROADCAST) throw new Error("the key gave no channel");
      return cid;
    }
  }
  throw new Error("the key never answered our INIT");
}

/** A Purser Key behind a report pipe: each CTAP message on vendor command 0x50. */
export class PurserKeyHid extends PurserKeyClient {
  private cid: number | null = null;
  /** `timeoutMs` covers the person's touch (the firmware's own wait is 30 s). */
  constructor(private readonly io: ReportIo, private readonly o: { timeoutMs?: number; onKeepalive?: () => void } = {}) { super(); }

  protected async exchange(request: Buffer): Promise<Buffer> {
    this.cid ??= await openChannel(this.io);
    for (const p of packets(this.cid, PURSER_VENDOR, request)) this.io.write(p);
    return Buffer.from(await answer(this.io, this.cid, PURSER_VENDOR, Date.now() + (this.o.timeoutMs ?? 45_000)));
  }
}

/** The FIDO keys with the Purser image on this machine (/sys/class/hidraw, by USB id and FIDO usage page). */
export function findPurserKeys(root = "/"): string[] {
  const base = join(root, "sys/class/hidraw"), out: string[] = [];
  let names: string[];
  try { names = readdirSync(base).filter((n) => /^hidraw\d{1,3}$/.test(n)).sort(); } catch { return out; }
  for (const n of names) {
    try {
      const u = readFileSync(join(base, n, "device/uevent"), "utf8").slice(0, 4096);
      const d = readFileSync(join(base, n, "device/report_descriptor"));
      const id = /^HID_ID=[0-9A-Fa-f]{4}:0000([0-9A-Fa-f]{4}):0000([0-9A-Fa-f]{4})$/m.exec(u);
      const fido = d.includes(Buffer.from([0x06, 0xd0, 0xf1]));
      if (id && fido && id[1]!.toLowerCase() === PURSER_USB.vid && id[2]!.toLowerCase() === PURSER_USB.pid) out.push(`/dev/${n}`);
    } catch { /* gone, or not readable */ }
  }
  return out;
}

/** A hidraw device as a report pipe: hidraw takes report id 0 first on write; each read is one report. */
export function openHidraw(dev: string): ReportIo & { close(): void } {
  if (!/^\/dev\/hidraw\d{1,3}$/.test(dev)) throw new Error("not a hidraw device path");
  const fd = openSync(dev, "r+");
  const queue: Buffer[] = [];
  let waiter: (() => void) | null = null, failed: Error | null = null;
  const stream = createReadStream("", { fd, autoClose: false, highWaterMark: CTAPHID.REPORT });
  stream.on("data", (b) => { queue.push(Buffer.from(b as Buffer)); waiter?.(); });
  stream.on("error", (e) => { failed = e; waiter?.(); });
  return {
    write: (report) => { writeSync(fd, Buffer.concat([Buffer.of(0), report])); },
    read: async (deadline) => {
      while (!queue.length) {
        if (failed) throw failed;
        const left = deadline - Date.now();
        if (left <= 0) throw new Error("the key did not answer in time");
        await new Promise<void>((resolve) => { const t = setTimeout(resolve, left); waiter = () => { clearTimeout(t); resolve(); }; });
        waiter = null;
      }
      return new Uint8Array(queue.shift()!);
    },
    close: () => { stream.destroy(); try { closeSync(fd); } catch { /* closed */ } },
  };
}
