// The host side of the Purser Key emulator (hardware/purser-key/firmware/purser-key-emulator): starts the firmware as a
// child process and speaks its framed stdio protocol, playing the two things outside the device that a real ceremony
// has: the WebAuthn client (the browser and the Purser PQ Authenticator extension, which write clientDataJSON) and the
// person's finger on the confirm button. What comes back is the JSON a browser hands the page
// (RegistrationResponseJSON, AuthenticationResponseJSON), so Purser's server verifies it exactly as any passkey: the
// ES256 leg as a hardware passkey, the ML-DSA leg as a post-quantum leg (src/passkey/pqLeg.ts), no special path.
//
// Frames: one byte of channel, four bytes of big-endian length, the payload. Channel 1 carries CTAP (command byte and
// CBOR; status byte and CBOR back), channel 2 the person (press, cancel; screen events back), channel 3 the PNG of each
// screen. Test money only: this drives a software emulator, never a payment rail.

import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { PurserKeyClient } from "./client.js";

export { CMD, PurserKeyError, STATUS } from "./client.js";
export const FIRMWARE_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "hardware", "purser-key", "firmware");

export interface Screen { kind: string; footer: string; reason: string | null; png: Buffer }

/** The emulator binary: a release or debug build, built (offline, two jobs) when neither exists. Null when it cannot be built. */
export function emulatorBinary(o: { build?: boolean } = {}): string | null {
  for (const profile of ["release", "debug"]) {
    const p = join(FIRMWARE_DIR, "target", profile, "purser-key-emulator");
    if (existsSync(p)) return p;
  }
  if (o.build === false) return null;
  const r = spawnSync("cargo", ["build", "--offline", "-j2", "-p", "purser-key-emulator"], { cwd: FIRMWARE_DIR, stdio: "inherit" });
  const p = join(FIRMWARE_DIR, "target", "debug", "purser-key-emulator");
  return r.status === 0 && existsSync(p) ? p : null;
}

export interface StartOptions {
  rpId: string;
  origins: string[];
  binary?: string;
  /** Presses carry their own delay since the screen refresh (tests); otherwise the emulator measures real time. */
  simulatedClock?: boolean;
  /** Writes every screen as PNG there too. */
  screensDir?: string;
  geometry?: "epaper" | "tft";
  timeoutMs?: number;
}

export class PurserKeyEmulator extends PurserKeyClient {
  /** Every screen the device drew, in order. */
  readonly screens: Screen[] = [];
  /** When set, the scripted finger presses this many (simulated) milliseconds after each screen that asks for a press. */
  autoPress: number | null = null;
  /** A one-off action for the next screen that asks for a press, before autoPress: a press after N ms, "cancel", or "none". */
  next: (number | "cancel" | "none")[] = [];
  /** Called with each screen (an interactive runner shows it and waits for the person). */
  onScreen: ((s: Screen) => void) | null = null;
  private buf = Buffer.alloc(0);
  private pendingLine: { kind: string; footer: string; reason: string | null } | null = null;
  private waiting: { resolve: (answer: Buffer) => void; reject: (e: Error) => void } | null = null;
  private exited: Error | null = null;

  private constructor(private readonly child: ChildProcessWithoutNullStreams) {
    super();
    child.stdout.on("data", (d: Buffer) => this.onData(d));
    child.on("exit", (code) => {
      this.exited = new Error(`the Purser Key emulator exited (${code})`);
      this.waiting?.reject(this.exited);
      this.waiting = null;
    });
  }

  static start(o: StartOptions): PurserKeyEmulator {
    const bin = o.binary ?? emulatorBinary();
    if (!bin) throw new Error("the Purser Key emulator is not built (cargo build -p purser-key-emulator in hardware/purser-key/firmware)");
    const args = ["serve", "--rp-id", o.rpId, ...o.origins.flatMap((x) => ["--origin", x]), "--timeout-ms", String(o.timeoutMs ?? 5000)];
    if (o.simulatedClock) args.push("--simulated-clock");
    if (o.screensDir) args.push("--screens", o.screensDir);
    if (o.geometry) args.push("--geometry", o.geometry);
    return new PurserKeyEmulator(spawn(bin, args, { stdio: ["pipe", "pipe", "pipe"] }));
  }

  close(): void {
    this.child.stdin.end();
    this.child.kill();
  }

  private send(ch: number, payload: Uint8Array): void {
    const head = Buffer.alloc(5);
    head[0] = ch;
    head.writeUInt32BE(payload.length, 1);
    this.child.stdin.write(Buffer.concat([head, payload]));
  }

  /** The person presses confirm (after `ms` on the simulated clock), or cancel. */
  press(ms?: number): void {
    this.send(2, Buffer.from(ms === undefined ? "press" : `press ${ms}`));
  }

  cancel(): void {
    this.send(2, Buffer.from("cancel"));
  }

  private onData(d: Buffer): void {
    this.buf = Buffer.concat([this.buf, d]);
    while (this.buf.length >= 5) {
      const len = this.buf.readUInt32BE(1);
      if (this.buf.length < 5 + len) return;
      const ch = this.buf[0]!;
      const payload = this.buf.subarray(5, 5 + len);
      this.buf = this.buf.subarray(5 + len);
      if (ch === 1) {
        const w = this.waiting;
        this.waiting = null;
        w?.resolve(Buffer.from(payload));
      } else if (ch === 2) {
        const [, kind = "", footer = "", ...rest] = payload.toString("utf8").split(" ");
        this.pendingLine = { kind, footer, reason: rest.length ? rest.join(" ") : null };
      } else if (ch === 3 && this.pendingLine) {
        const s: Screen = { ...this.pendingLine, png: Buffer.from(payload) };
        this.pendingLine = null;
        this.screens.push(s);
        this.onScreen?.(s);
        if (s.footer === "press-to-sign" || s.footer === "press-to-confirm") {
          const step = this.next.shift() ?? this.autoPress;
          if (step === "cancel") this.cancel();
          else if (typeof step === "number") this.press(step);
        }
      }
    }
  }

  /** One raw exchange on channel 1 (CTAP), the device's answer as it came. */
  protected async exchange(request: Buffer): Promise<Buffer> {
    if (this.exited) throw this.exited;
    if (this.waiting) throw new Error("one command at a time");
    const answer = new Promise<Buffer>((resolve, reject) => {
      this.waiting = { resolve, reject };
    });
    this.send(1, request);
    return answer;
  }

  /** The raw channel-1 exchange, for a transport that relays to the emulator (a fake HID device in tests). */
  relay(request: Buffer): Promise<Buffer> {
    return this.exchange(request);
  }
}
