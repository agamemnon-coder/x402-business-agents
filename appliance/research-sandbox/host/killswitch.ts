// The research sandbox's hard kill switch, the physical half (docs/security/research-sandbox.md, "Kill switch"): a
// root service reads every keyboard's evdev events and, when the configured key combination is held (default
// Ctrl+Alt+Shift+K, KILL_COMBO in /etc/purser/sandbox.conf), SIGKILLs every sandbox VM and proxy at once. It works
// whatever has the screen (the approver's browser, a console), because it reads the input devices, not a window.
// The CLI half is `purser-sandbox kill`, which calls the same killAll().
import { execFileSync } from "node:child_process";
import { createReadStream, readFileSync } from "node:fs";
import process from "node:process";
import { parseConfig } from "./config.js";

// The Linux input event codes the combination may use (linux/input-event-codes.h).
export const KEY_CODES: Record<string, number> = {
  KEY_ESC: 1, KEY_BACKSPACE: 14, KEY_TAB: 15, KEY_Q: 16, KEY_K: 37, KEY_X: 45, KEY_LEFTCTRL: 29, KEY_LEFTSHIFT: 42,
  KEY_RIGHTSHIFT: 54, KEY_LEFTALT: 56, KEY_SPACE: 57, KEY_F12: 88, KEY_RIGHTCTRL: 97, KEY_RIGHTALT: 100,
  KEY_END: 107, KEY_DELETE: 111, KEY_PAUSE: 119, KEY_LEFTMETA: 125,
};
const EV_KEY = 1;

/** Tracks held keys; true exactly when the last key of the combination goes down while the others are held. */
export class ComboDetector {
  private held = new Set<number>();
  private readonly combo: number[];
  constructor(names: string[]) {
    this.combo = names.map((n) => {
      const c = KEY_CODES[n];
      if (c === undefined) throw new Error(`unknown key ${n}`);
      return c;
    });
  }
  /** value: 1 press, 0 release, 2 autorepeat (ignored). */
  feed(type: number, code: number, value: number): boolean {
    if (type !== EV_KEY || value === 2) return false;
    if (value === 0) {
      this.held.delete(code);
      return false;
    }
    const was = this.combo.every((c) => this.held.has(c));
    this.held.add(code);
    return !was && this.combo.every((c) => this.held.has(c));
  }
}

/** struct input_event on x86-64: struct timeval (16 bytes), __u16 type, __u16 code, __s32 value = 24 bytes. */
export function* parseEvents(buf: Buffer): Generator<{ type: number; code: number; value: number }> {
  for (let off = 0; off + 24 <= buf.length; off += 24) {
    yield { type: buf.readUInt16LE(off + 16), code: buf.readUInt16LE(off + 18), value: buf.readInt32LE(off + 20) };
  }
}

/** The event devices of keyboards, from /proc/bus/input/devices (handlers include "kbd" and an eventN). */
export function keyboardDevices(procDevices: string): string[] {
  return procDevices.split(/\n\n+/).flatMap((block) => {
    const h = /^H: Handlers=(.*)$/m.exec(block)?.[1] ?? "";
    const ev = /\b(event\d+)\b/.exec(h)?.[1];
    return h.split(/\s+/).includes("kbd") && ev ? [`/dev/input/${ev}`] : [];
  });
}

/** Stop every sandbox VM and proxy now: SIGKILL, no shutdown. Used by the key combination and by `purser-sandbox kill`. */
export function killAll(run: (cmd: string, args: string[]) => void = (c, a) => { execFileSync(c, a, { stdio: "inherit" }); }): void {
  run("systemctl", ["kill", "--signal=SIGKILL", "--kill-whom=all", "purser-sandbox-vm@*.service"]);
  run("systemctl", ["stop", "purser-sandbox-vm@*.service", "purser-sandbox-proxy@*.service"]);
}

function main(): void {
  const config = parseConfig(readFileSync("/etc/purser/sandbox.conf", "utf8"));
  const devices = keyboardDevices(readFileSync("/proc/bus/input/devices", "utf8"));
  if (devices.length === 0) throw new Error("no keyboard found");
  for (const dev of devices) {
    const detector = new ComboDetector(config.killCombo);
    let rest = Buffer.alloc(0);
    createReadStream(dev).on("data", (chunk) => {
      const buf = Buffer.concat([rest, chunk as Buffer]);
      const whole = buf.length - (buf.length % 24);
      for (const e of parseEvents(buf.subarray(0, whole))) {
        if (detector.feed(e.type, e.code, e.value)) {
          process.stdout.write(`PURSER_SANDBOX_KILLSWITCH=pressed ${config.killCombo.join("+")} on ${dev}\n`);
          try {
            killAll();
          } catch (err) {
            process.stderr.write(`purser-sandbox-killswitch: ${(err as Error).message}\n`);
          }
        }
      }
      rest = buf.subarray(whole);
    });
  }
  process.stdout.write(`purser-sandbox-killswitch: listening on ${devices.join(", ")} for ${config.killCombo.join("+")}\n`);
}

if (process.argv[1]?.endsWith("purser-sandbox-killswitch.mjs")) {
  try {
    main();
  } catch (e) {
    process.stderr.write(`purser-sandbox-killswitch: ${(e as Error).message}\n`);
    process.exit(1);
  }
}
