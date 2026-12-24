// A made-up laptop for "Your key" (appliance/workstation/src/key): security keys with a PIN that blocks after 8 wrong
// tries, a LUKS disk's slots, pam_u2f's file and the owner at the key screen. It answers the same commands with the same
// words as fido2-tools, pamu2fcfg, systemd-cryptenroll, cryptsetup, lsblk and ssh-keygen; no device, disk or PIN is real.
import { createHash, randomBytes } from "node:crypto";
import { emptyRecord, type KeyRecord } from "../../appliance/workstation/src/key/facts.js";
import type { Reply, Screen, View } from "../../appliance/workstation/src/key/screen.js";
import type { Host } from "../../appliance/workstation/src/key/setup.js";
import type { Runner, RunOpts, RunResult } from "../../appliance/workstation/src/key/tools.js";
import type { VaultDoors } from "../../appliance/workstation/src/key/vaultKey.js";

export const DISK = "/dev/nvme0n1p3";
export class FakeKey {
  tries = 8; /** Every PIN the key was given, right or wrong. */ asked: string[] = [];
  readonly own = randomBytes(8).toString("hex"); touches = 0; /** How often the owner lets the light go out first. */ late = 0;
  constructor(public pin: string | null, readonly o: { hmac?: boolean; ed?: boolean; purser?: boolean; dev?: string; /** A CTAP 2.0 key. */ old?: boolean; /** A CTAP 2.1 preview key; "same": it gives one secret, PIN or not. */ pre?: "same" | "two"; /** Makes a credential without asking for the PIN (makeCredUvNotRqd). */ lax?: boolean } = {}) {}
  get dev() { return this.o.dev ?? "/dev/hidraw3"; }
  cred(rp: string) { return Buffer.from(`${this.own}|${rp}|${randomBytes(12).toString("hex")}`).toString("base64"); }
  holds(c: string, rp: string) { return Buffer.from(c, "base64").toString().startsWith(`${this.own}|${rp}|`); }
  /** null: right. Else the error libfido2 would name. */
  check(pin: string): string | null {
    this.asked.push(pin);
    if (this.tries === 0) return "FIDO_ERR_PIN_BLOCKED";
    if (pin === this.pin) { this.tries = 8; return null; }
    this.tries--; return this.tries === 0 ? "FIDO_ERR_PIN_BLOCKED" : "FIDO_ERR_PIN_INVALID";
  }
  touch(): string | null { if (this.late > 0) { this.late--; return "FIDO_ERR_ACTION_TIMEOUT"; } this.touches++; return null; }
}
export type Slot = { slot: number; type: "password" | "recovery" | "fido2" | "tpm2"; text?: string; cred?: string };
const letters = "cbdefghijklnrtuv";
export const paperText = (seed: string) => createHash("sha256").update(seed).digest("hex").split("").map((c) => letters[parseInt(c, 16)]).join("").match(/.{8}/g)!.join("-");

export class KeyWorld {
  plugged: FakeKey[] = []; slots: Slot[] = [{ slot: 0, type: "password", text: "the long disk password" }]; calls: { argv: string[]; o: RunOpts }[] = [];
  mappings = ""; kept: string | null = null; aside: string[] = []; record: KeyRecord | null = emptyRecord("owner"); doors: VaultDoors | null | "none" = "none"; signer: string | null = null; oldSigner: string | null = null;
  /** Things that go wrong, by the name of the command. */ broken = new Set<string>(); disk = true; /** The chip asks a PIN at start. */ startPin = true; /** usbguard list-devices --blocked. */ usb = ""; clock = Date.parse("2026-12-24T09:00:00Z");
  private made = 0;
  readonly run: Runner = async (argv, o = {}) => { this.calls.push({ argv, o }); if (o.signal?.aborted) return { code: null, out: "", err: "", killed: true }; return this.answer(argv, o); };
  private key(dev: string) { return this.plugged.find((k) => k.dev === dev); }
  private answer(argv: string[], o: RunOpts): RunResult {
    const bad = (err: string): RunResult => ({ code: 1, out: "", err }), good = (out = ""): RunResult => ({ code: 0, out, err: "" });
    const [cmd] = argv, last = argv.at(-1)!, typed = typeof o.stdin === "string" ? o.stdin.split("\n")[0]! : "", input = (o.input ?? "").split("\n");
    if (this.broken.has(cmd!)) return bad("broken");
    if (cmd === "fido2-token" && argv[1] === "-L") return good(this.plugged.map((k) => `${k.dev}: vendor=0x1209, product=0xbeee (SoloKeys Solo 2)\n`).join(""));
    if (cmd === "fido2-token") {
      const k = this.key(last); if (!k || k.o.purser) return bad("fido2-token: fido_dev_open");
      if (argv[1] === "-S") { if (k.pin !== null) return bad("fido_dev_set_pin: FIDO_ERR_PIN_AUTH_INVALID"); k.pin = typed; return good(); }
      return good(`proto: 0x02\nversion strings: U2F_V2, FIDO_2_0${k.o.old ? "" : k.o.pre ? ", FIDO_2_1_PRE" : ", FIDO_2_1"}\nextension strings: credProtect${k.o.hmac === false ? "" : ", hmac-secret"}\nalgorithms: es256 (public-key)${k.o.ed === false ? "" : ", eddsa (public-key)"}\naaguid: 00000000000000000000000000000000\noptions: rk, up, noplat, ${k.pin === null ? "noclientPin" : "clientPin"}\npin retries: ${k.pin === null ? "undefined" : k.tries}\n`);
    }
    if (cmd === "stat") { const k = this.key(last); return k ? good(`${parseInt(k.own.slice(0, 8), 16)}\n`) : bad("no such file"); }
    if (cmd === "fido2-cred") {
      const k = this.key(argv.at(-2)!); if (!k) return bad("fido_dev_open"); const e = (k.pin === null || k.o.lax ? null : k.check(typed)) ?? k.touch(); if (e) return bad(`fido2-cred: fido_dev_make_cred: ${e}`);
      return good(`${input[0]}\n${input[1]}\npacked\nAAAA\n${k.cred(input[1]!)}\n`);
    }
    if (cmd === "fido2-assert") {
      const k = this.key(last); if (!k) return bad("fido_dev_open"); // The real key checks the PIN before it looks for the credential.
      const e = (argv.includes("pin=true") ? k.check(typed) : null) ?? (k.holds(input[2]!, input[1]!) ? null : "FIDO_ERR_NO_CREDENTIALS") ?? (argv.includes("up=true") ? k.touch() : null); if (e) return bad(`fido2-assert: fido_dev_get_assert: ${e}`);
      return good(`${input[0]}\n${input[1]}\nAAAA\nBBBB\n${argv.includes("-h") ? `${createHash("sha256").update(`${k.own}${input[2]}${input[3]}${argv.includes("pin=true") || k.o.pre === "same" ? "" : "no pin"}`).digest("base64")}\n` : ""}`);
    }
    if (cmd === "pamu2fcfg") { const k = this.plugged[0]; if (!k) return bad("no device"); const e = k.check(typed) ?? k.touch(); return e ? bad(`error: fido_dev_make_cred (49) ${e}`) : good(`${argv[2]}:${k.cred("pam://purser-workstation")},${Buffer.from("a public key of this key").toString("base64")},es256,+presence\n`); }
    if (cmd === "lsblk") return good(JSON.stringify({ blockdevices: [{ name: "/dev/nvme0n1", fstype: null, mountpoints: [null], children: [{ name: "/dev/nvme0n1p1", fstype: "vfat", mountpoints: ["/boot/efi"] }, this.disk ? { name: DISK, fstype: "crypto_LUKS", mountpoints: [null], children: [{ name: "/dev/mapper/root", fstype: "btrfs", mountpoints: ["/sysroot", "/var"] }] } : { name: DISK, fstype: "btrfs", mountpoints: ["/"] }] }] }));
    if (cmd === "usbguard") return good(this.usb);
    if (cmd === "cryptsetup" && argv[1] === "luksDump") return good(JSON.stringify({ tokens: Object.fromEntries(this.slots.filter((s) => s.cred || s.type === "tpm2").map((s, i) => [i, s.cred ? { type: "systemd-fido2", "fido2-credential": s.cred } : { type: "systemd-tpm2", "tpm2-pin": this.startPin }])) }));
    if (cmd === "cryptsetup") { const at = argv.indexOf("--key-slot"), n = at < 0 ? null : Number(argv[at + 1]); return this.slots.some((s) => (n === null || s.slot === n) && s.text !== undefined && s.text === o.stdin) ? good() : { code: 2, out: "", err: "No key available with this passphrase." }; }
    if (cmd === "systemd-cryptenroll") {
      if (last !== DISK) throw new Error("another disk was touched");
      const free = Math.max(-1, ...this.slots.map((s) => s.slot)) + 1, opt = argv[1]!;
      if (argv.length === 2) return good(`SLOT TYPE\n${this.slots.map((s) => `${String(s.slot).padStart(4)} ${s.type}\n`).join("")}`);
      if (opt.startsWith("--wipe-slot=")) { this.slots = this.slots.filter((s) => s.slot !== Number(opt.slice(12))); return good(); }
      if (!this.slots.some((s) => s.text !== undefined && s.text === o.creds?.["cryptenroll.passphrase"])) return bad("Failed to unlock");
      if (opt === "--recovery-key") { const text = paperText(`made ${this.made++}`); this.slots.push({ slot: free, type: "recovery", text }); return good(`${text}\n`); }
      const k = this.key(opt.slice("--fido2-device=".length)); if (!k) return bad("no device");
      // The real program offers a stored PIN again and again: this one too, until it is killed at the first refusal.
      const pin = o.creds?.["cryptenroll.fido2-pin"] ?? ""; let e = k.check(pin);
      if (e) { if (!o.killOn?.test("PIN incorrect, please try again.")) while (k.tries) k.check(pin); return { code: null, out: "", err: "PIN incorrect, please try again." }; }
      e = k.touch(); if (e) return bad(e); this.slots.push({ slot: free, type: "fido2", cred: k.cred("io.systemd.cryptsetup") }); return good();
    }
    if (cmd === "ssh-keygen" && argv.includes("-t")) { const k = this.plugged[0]!, e = k.check(typed); if (e) return bad("PIN incorrect"); if (k.touch()) return bad("Key enrollment failed: device timeout"); this.signer = k.own; return good(); }
    if (cmd === "ssh-keygen") { const k = this.plugged[0]; if (!k || k.own !== this.signer) return bad("Couldn't sign message: device not found?"); if (k.touch()) return bad("sign failed: timed out"); return good("-----BEGIN SSH SIGNATURE-----\nU1NIU0lH\n-----END SSH SIGNATURE-----\n"); }
    throw new Error(`a command nobody expected: ${argv.join(" ")}`);
  }
  readonly host: Host = {
    user: "owner", keyAtStart: true, now: () => new Date(this.clock += 1000),
    mappings: { read: () => this.mappings, write: (t) => { this.mappings = t; this.kept = t.split("\n").filter((l) => l.startsWith("owner:")).map((l) => `${l}\n`).join(""); }, kept: () => this.kept }, setAside: (l) => { this.aside.push(l); },
    record: { read: () => this.record, write: (r) => { this.record = r; } }, doors: { read: () => this.doors, write: (d) => { this.doors = d; } },
    signer: { file: "/var/lib/purser-key/sign/owner", there: () => this.signer !== null, pub: () => (this.signer ? "sk-ssh-ed25519@openssh.com AAAAGnNrLXNzaC1lZDI1NTE5" : null), discard: () => { this.signer = null; }, aside: () => { this.oldSigner = this.signer; this.signer = null; }, back: () => { this.signer = this.oldSigner; } },
  };
}

/** The owner: answers each question by its title, in order, and notes all they saw. A question without an answer fails the test. */
export class Owner implements Screen {
  saw: (View & { kind: string })[] = [];
  constructor(readonly answers: [RegExp, Reply | string | ((v: View) => Reply | string)][]) {}
  async ask(v: View): Promise<Reply> {
    this.saw.push(v);
    if (v.primary === "Close") return { t: "yes" };
    const next = this.answers.shift(); if (!next || !next[0].test(v.title)) throw new Error(`the owner was asked "${v.title}" (${v.say.join(" ")}), expected ${next?.[0] ?? "nothing"}`);
    const a = typeof next[1] === "function" ? next[1](v) : next[1]; return typeof a === "string" ? { t: "text", text: a } : a;
  }
  cancelTouch = false;
  async touch<T>(v: Omit<View, "kind">, work: (s: AbortSignal) => Promise<T>) { this.saw.push({ ...v, kind: "touch" }); if (this.cancelTouch) return { t: "cancel" as const }; return { t: "done" as const, v: await work(new AbortController().signal) }; }
  get last() { return this.saw.at(-1)!; }
  get words() { return this.saw.flatMap((v) => [v.title, ...v.say]).join("\n"); }
}
