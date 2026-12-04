// The rig for the PQ key host's tests (test/linux-node-pq-key-host.test.ts): a software TPM (swtpm, socket mode, on
// 127.0.0.1), tpm2-tools pointed at it through TPM2TOOLS_TCTI to move PCRs as a changed boot would, fake dialogs (a
// zenity and a pinentry that answer from files the test writes, and log what they were shown), and a native messaging
// client that starts the host as Chrome does: the caller's origin as the only argument, framed JSON on stdin/stdout.
// Nothing here reaches the network: swtpm listens on the loopback only, and the host is a local process.

import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { decodeNativeMessages, encodeNativeMessage } from "../../src/passkey/pqKeyHost.js";

export const ROOT = resolve(import.meta.dirname, "../..");
export const HOST_BIN = process.env.PURSER_PQ_KEY_HOST_BIN ?? join(ROOT, "node-linux/pq-key-host/target/debug/purser-pq-key-host");
export const EXTENSION_ORIGIN = `chrome-extension://${"abcdefghijklmnop".repeat(2)}/`;
export const RP_ID = "purser.test";
export const ORIGIN = "https://purser.test";

const which = (cmd: string) => spawnSync("sh", ["-c", `command -v ${cmd}`], { encoding: "utf8" }).status === 0;

/** Why these tests cannot run here, or null when they can. */
export function rigUnavailable(): string | null {
  if (process.platform !== "linux") return "the key host is Linux only";
  for (const c of ["swtpm", "tpm2_pcrextend", "tpm2_pcrread"]) if (!which(c)) return `${c} is not installed (apt-get install -y swtpm tpm2-tools)`;
  if (!existsSync(HOST_BIN)) return `the key host is not built (cd node-linux/pq-key-host && cargo build --locked), looked for ${HOST_BIN}`;
  return null;
}

export class SoftTpm {
  readonly dir: string;
  port: number;
  private pid: number | null = null;

  constructor(dir: string, port: number) {
    this.dir = dir;
    this.port = port;
    mkdirSync(join(dir, "state"), { recursive: true });
  }

  get tcti(): string {
    return `swtpm:host=127.0.0.1,port=${this.port}`;
  }

  /** Starts swtpm (PCRs start at their reset values, as at a power-on; the TPM's seeds persist in its state dir). */
  start(samePort = false): void {
    const pidFile = join(this.dir, "swtpm.pid");
    rmSync(pidFile, { force: true });
    const launch = () => spawnSync("swtpm", [
      "socket", "--tpm2", "--tpmstate", `dir=${join(this.dir, "state")}`,
      "--server", `type=tcp,port=${this.port},bindaddr=127.0.0.1`, "--ctrl", `type=tcp,port=${this.port + 1},bindaddr=127.0.0.1`,
      "--flags", "not-need-init,startup-clear", "--daemon", "--pid", `file=${pidFile}`,
    ], { encoding: "utf8" });
    let r = launch();
    // Another process on this machine may hold the port pair: take the next one (the TPM's state is in its directory).
    // After a restart the config names this port: wait for it to be free again instead.
    for (let i = 0; i < 20 && r.status !== 0 && /in use/i.test(r.stderr); i++) {
      if (samePort) spawnSync("sleep", ["0.1"]);
      else this.port = freePortPair();
      r = launch();
    }
    if (r.status !== 0) throw new Error(`swtpm did not start: ${r.stderr}`);
    for (let i = 0; i < 50 && !existsSync(pidFile); i++) spawnSync("sleep", ["0.05"]);
    this.pid = Number(readFileSync(pidFile, "utf8").trim());
    // Ready when a TPM command answers.
    for (let i = 0; i < 50; i++) {
      if (this.tools(["tpm2_pcrread", "sha256:7"]).status === 0) return;
      spawnSync("sleep", ["0.05"]);
    }
    throw new Error("swtpm did not answer");
  }

  /** A reboot: PCRs back to their reset values; sealed blobs stay valid on this TPM. */
  restart(): void {
    this.stop();
    this.start(true);
  }

  /** Powers off: TPM2_Shutdown first (an orderly shutdown), or the TPM counts the power loss as a failed try. */
  stop(): void {
    if (this.pid) {
      this.tools(["tpm2_shutdown"]);
      try { process.kill(this.pid, "SIGTERM"); } catch { /* already gone */ }
      for (let i = 0; i < 50; i++) {
        try { process.kill(this.pid, 0); spawnSync("sleep", ["0.05"]); } catch { break; }
      }
    }
    this.pid = null;
  }

  tools(args: string[]) {
    const [cmd, ...rest] = args;
    return spawnSync(cmd!, rest, { encoding: "utf8", env: { ...process.env, TPM2TOOLS_TCTI: this.tcti } });
  }

  /** Extends a PCR (sha256 bank) with a digest, as a different boot component would. */
  extend(pcr: number, digestHex: string): void {
    const r = this.tools(["tpm2_pcrextend", `${pcr}:sha256=${digestHex}`]);
    if (r.status !== 0) throw new Error(`tpm2_pcrextend: ${r.stderr}`);
  }

  pcr(pcr: number): Buffer {
    const out = join(this.dir, `pcr${pcr}.bin`);
    const r = this.tools(["tpm2_pcrread", `sha256:${pcr}`, "-o", out]);
    if (r.status !== 0) throw new Error(`tpm2_pcrread: ${r.stderr}`);
    return readFileSync(out);
  }

  lockoutCounter(): number {
    const r = this.tools(["tpm2_getcap", "properties-variable"]);
    const m = /TPM2_PT_LOCKOUT_COUNTER:\s*0x([0-9A-Fa-f]+)/.exec(r.stdout);
    if (!m) throw new Error(`tpm2_getcap: ${r.stderr}`);
    return parseInt(m[1]!, 16);
  }
}

let nextPort = 20000 + Math.floor(Math.random() * 20000) * 2;
export const freePortPair = () => (nextPort += 2);

export interface Rig {
  dir: string;
  tpm: SoftTpm;
  configPath: string;
  dataDir: string;
  /** PINs pinentry will answer, in order ("CANCEL" cancels). */
  pins(list: string[]): void;
  /** Answers the confirmation window gives, in order. */
  confirms(list: ("yes" | "no")[]): void;
  /** What the confirmation window was shown (the --text argument of each call). */
  shown(): string[];
  /** The Assuan commands pinentry received (never the PIN, which it answers from a file). */
  pinentryLog(): string[];
  writeConfig(patch?: Record<string, unknown>): void;
  cleanup(): void;
}

export function makeRig(tpm?: SoftTpm): Rig {
  const dir = mkdtempSync(join(tmpdir(), "purser-pqkh-"));
  const t = tpm ?? new SoftTpm(join(dir, "tpm"), freePortPair());
  if (!tpm) t.start();
  const fakes = join(dir, "fakes");
  mkdirSync(fakes, { recursive: true });
  const zenity = join(fakes, "zenity");
  writeFileSync(zenity, `#!/bin/bash
D=${JSON.stringify(fakes)}
text=""
while [ $# -gt 0 ]; do if [ "$1" = "--text" ]; then text="$2"; shift; fi; shift; done
printf '%s\\n\\x1e\\n' "$text" >> "$D/shown"
a=$(head -n1 "$D/confirms" 2>/dev/null); sed -i 1d "$D/confirms" 2>/dev/null
[ "$a" = "yes" ] && exit 0 || exit 1
`);
  const pinentry = join(fakes, "pinentry");
  writeFileSync(pinentry, `#!/bin/bash
D=${JSON.stringify(fakes)}
echo "OK Pleased to meet you"
while IFS= read -r line; do
  printf '%s\\n' "$line" >> "$D/pinentry.log"
  case "$line" in
    GETPIN) p=$(head -n1 "$D/pins" 2>/dev/null); sed -i 1d "$D/pins" 2>/dev/null
      if [ -z "$p" ] || [ "$p" = "CANCEL" ]; then echo "ERR 83886179 Operation cancelled <Pinentry>"; else echo "D $p"; echo "OK"; fi;;
    BYE) echo "OK closing connection"; exit 0;;
    *) echo "OK";;
  esac
done
`);
  chmodSync(zenity, 0o755);
  chmodSync(pinentry, 0o755);
  const configPath = join(dir, "pq-key-host.json");
  const dataDir = join(dir, "data");
  const rig: Rig = {
    dir, tpm: t, configPath, dataDir,
    pins: (list) => writeFileSync(join(fakes, "pins"), list.map((p) => `${p}\n`).join("")),
    confirms: (list) => writeFileSync(join(fakes, "confirms"), list.map((p) => `${p}\n`).join("")),
    shown: () => (existsSync(join(fakes, "shown")) ? readFileSync(join(fakes, "shown"), "utf8").split("\n\x1e\n").filter(Boolean) : []),
    pinentryLog: () => (existsSync(join(fakes, "pinentry.log")) ? readFileSync(join(fakes, "pinentry.log"), "utf8").split("\n").filter(Boolean) : []),
    writeConfig: (patch = {}) => {
      writeFileSync(configPath, JSON.stringify({
        v: 1, allowedOrigin: EXTENSION_ORIGIN, relyingParties: [{ rpId: RP_ID, origins: [ORIGIN] }], tcti: t.tcti, dataDir,
        pcrPolicy: { mode: "literal", pcrs: [0, 2, 4, 7, 9] }, confirm: { kind: "zenity", program: zenity }, pinentry, ...patch,
      }, null, 2), { mode: 0o644 });
    },
    cleanup: () => { if (!tpm) t.stop(); rmSync(dir, { recursive: true, force: true }); },
  };
  rig.writeConfig();
  return rig;
}

/** Starts the host as Chrome would and exchanges framed messages with it. */
export async function callHost(rig: Rig, messages: (unknown | Buffer)[], opts: { origin?: string; args?: string[] } = {}): Promise<{ answers: unknown[]; code: number | null }> {
  const args = opts.args ?? [opts.origin ?? EXTENSION_ORIGIN];
  const child = spawn(HOST_BIN, args, { env: { PATH: "/usr/bin:/bin", HOME: rig.dir, PURSER_PQ_KEY_HOST_CONFIG: rig.configPath }, stdio: ["pipe", "pipe", "inherit"] });
  let buf = Buffer.alloc(0);
  child.stdin.on("error", () => { /* the host stopped reading (a refused caller or frame): what it answered is checked */ });
  child.stdout.on("data", (d: Buffer) => { buf = Buffer.concat([buf, d]); });
  for (const m of messages) child.stdin.write(Buffer.isBuffer(m) ? m : encodeNativeMessage(m));
  child.stdin.end();
  const code = await new Promise<number | null>((ok) => child.on("close", ok));
  return { answers: decodeNativeMessages(buf).messages, code };
}
