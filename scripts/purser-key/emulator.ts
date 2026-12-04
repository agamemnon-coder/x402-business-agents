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
import { createHash, createHmac } from "node:crypto";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { AuthenticationResponseJSON, RegistrationResponseJSON } from "@simplewebauthn/server";
import { isoCBOR } from "@simplewebauthn/server/helpers";

export const FIRMWARE_DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "hardware", "purser-key", "firmware");
const CMD = { makeCredential: 0x01, getAssertion: 0x02, getInfo: 0x04, clientPin: 0x06 } as const;

/** The device's refusal statuses (purser-key-app/src/ctap.rs), by name. */
export const STATUS: Record<number, string> = {
  0x02: "invalid_parameter", 0x12: "invalid_cbor", 0x14: "missing_parameter", 0x26: "unsupported_algorithm", 0x27: "operation_denied", 0x2b: "unsupported_option",
  0x2e: "no_credentials", 0x2f: "user_action_timeout", 0x31: "pin_invalid", 0x32: "pin_blocked", 0x33: "pin_auth_invalid", 0x35: "pin_not_set", 0x36: "puat_required",
  0xf1: "challenge_mismatch", 0xf2: "cannot_show", 0xf3: "unsafe_text", 0xf4: "client_data", 0xf5: "too_fast", 0xf6: "blind_signing", 0xf7: "client_data_hash", 0xf8: "rp", 0xf9: "counter",
};

export class PurserKeyError extends Error {
  constructor(readonly status: number, readonly code: string) {
    super(`the Purser Key refused: ${code} (0x${status.toString(16)})`);
    this.name = "PurserKeyError";
  }
}

export interface Screen { kind: string; footer: string; reason: string | null; png: Buffer }

const b64u = (b: Uint8Array) => Buffer.from(b).toString("base64url");
const sha256 = (b: Uint8Array | string) => createHash("sha256").update(b).digest();
type CborMap = Map<number | string, unknown>;

function field(m: CborMap, k: number | string): Uint8Array {
  const v = m.get(k);
  if (!(v instanceof Uint8Array)) throw new Error(`the Purser Key's answer has no bytes at ${String(k)}`);
  return v;
}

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

export class PurserKeyEmulator {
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

  /** One CTAP command; the answer's CBOR map, or a PurserKeyError with the device's status. */
  async ctap(cmd: number, body?: Map<number, unknown>): Promise<CborMap> {
    if (this.exited) throw this.exited;
    if (this.waiting) throw new Error("one command at a time");
    const answer = new Promise<Buffer>((resolve, reject) => {
      this.waiting = { resolve, reject };
    });
    this.send(1, Buffer.concat([Buffer.of(cmd), body ? Buffer.from(isoCBOR.encode(body as never)) : Buffer.alloc(0)]));
    const a = await answer;
    if (a[0] !== 0) throw new PurserKeyError(a[0]!, STATUS[a[0]!] ?? "error");
    return a.length > 1 ? isoCBOR.decodeFirst<CborMap>(new Uint8Array(a.subarray(1))) : new Map();
  }

  async getInfo(): Promise<CborMap> {
    return this.ctap(CMD.getInfo);
  }

  async setPin(pin: string): Promise<void> {
    await this.ctap(CMD.clientPin, new Map<number, unknown>([[1, 2], [2, 3], [5, Buffer.from(pin, "utf8")]]));
  }

  /** pinUvAuthParam over `cdh` with a fresh one-use PIN token (the emulator's plain PIN transport; see authenticator.rs). */
  async pinAuth(pin: string, cdh: Uint8Array): Promise<Uint8Array> {
    const a = await this.ctap(CMD.clientPin, new Map<number, unknown>([[1, 2], [2, 5], [6, sha256(pin)]]));
    return createHmac("sha256", field(a, 2)).update(cdh).digest();
  }

  /** navigator.credentials.create through the device: an approval credential (ES256 or ML-DSA) made inside it. */
  async makeCredential(o: { rpId: string; origin: string; challenge: string; alg: -7 | -49 | -50; pin: string; approval?: boolean; userId?: Uint8Array }): Promise<RegistrationResponseJSON> {
    const clientDataJSON = Buffer.from(JSON.stringify({ type: "webauthn.create", challenge: o.challenge, origin: o.origin, crossOrigin: false }));
    const cdh = sha256(clientDataJSON);
    const body = new Map<number, unknown>([
      [1, cdh], [2, new Map([["id", o.rpId]])], [3, new Map([["id", o.userId ?? Buffer.from("cfo")]])],
      [4, [new Map<string, unknown>([["alg", o.alg], ["type", "public-key"]])]],
      [6, new Map([["purser-approval", o.approval !== false]])], [8, await this.pinAuth(o.pin, cdh)], [9, 2],
    ]);
    const a = await this.ctap(CMD.makeCredential, body);
    const authData = field(a, 2);
    const idLen = Buffer.from(authData).readUInt16BE(53);
    const id = b64u(authData.subarray(55, 55 + idLen));
    const attestationObject = isoCBOR.encode(new Map<string, unknown>([["fmt", "none"], ["attStmt", new Map()], ["authData", authData]]) as never);
    return { id, rawId: id, type: "public-key", clientExtensionResults: {}, authenticatorAttachment: "cross-platform",
      response: { clientDataJSON: b64u(clientDataJSON), attestationObject: b64u(attestationObject), transports: ["usb"] } };
  }

  /**
   * The Purser approval: getAssertion with the ES256 credential and the `purser` extension. The device draws the terms
   * (or the binding of its two keys), recomputes the hash, refuses unless `challenge` is SHA-256("purser/approve/v1" ‖ it),
   * waits for the press and signs both legs. `terms`: the canonical terms bytes (src/lib/terms.ts canonicalTerms).
   */
  async approve(o: { rpId: string; origin: string; challenge: string; hwId: string; pqId: string; pin: string } & ({ terms: string } | { bind: true })): Promise<{ credential: AuthenticationResponseJSON; pq: AuthenticationResponseJSON }> {
    const clientDataJSON = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge: o.challenge, origin: o.origin, crossOrigin: false }));
    const cdh = sha256(clientDataJSON);
    const pqId = Buffer.from(o.pqId, "base64url");
    const ext = "terms" in o
      ? new Map<string, unknown>([["pq", pqId], ["terms", Buffer.from(o.terms, "utf8")], ["clientDataJSON", clientDataJSON]])
      : new Map<string, unknown>([["bind", pqId], ["clientDataJSON", clientDataJSON]]);
    const body = new Map<number, unknown>([
      [1, o.rpId], [2, cdh], [3, [new Map<string, unknown>([["id", Buffer.from(o.hwId, "base64url")], ["type", "public-key"]])]],
      [4, new Map([["purser", ext]])], [5, new Map([["up", true]])], [6, await this.pinAuth(o.pin, cdh)], [7, 2],
    ]);
    const a = await this.ctap(CMD.getAssertion, body);
    const pq = (a.get(8) as CborMap | undefined)?.get("purser") as CborMap | undefined;
    if (!pq) throw new Error("the Purser Key's answer has no post-quantum leg");
    const leg = (id: Uint8Array, authenticatorData: Uint8Array, signature: Uint8Array): AuthenticationResponseJSON => ({
      id: b64u(id), rawId: b64u(id), type: "public-key", clientExtensionResults: {}, authenticatorAttachment: "cross-platform",
      response: { clientDataJSON: b64u(clientDataJSON), authenticatorData: b64u(authenticatorData), signature: b64u(signature) },
    });
    return {
      credential: leg(field(a.get(1) as CborMap, "id"), field(a, 2), field(a, 3)),
      pq: leg(field(pq, "id"), field(pq, "authData"), field(pq, "signature")),
    };
  }
}
