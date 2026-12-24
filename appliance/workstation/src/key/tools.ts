// The commands behind "Your key": fido2-token, fido2-cred, fido2-assert, pamu2fcfg, systemd-cryptenroll, cryptsetup and
// ssh-keygen, each with a fixed argv (never a shell) and a strict reader of its answer.
//
// The key's PIN blocks after 8 wrong tries, so:
//   - a PIN goes only to the key it was typed for, still in since then (PluggedKey.plug), and never again after a
//     refusal. The fido2 tools and pamu2fcfg ask once per run; a step may need a right PIN two or three times;
//   - systemd-cryptenroll with a stored PIN offers the same PIN again and again, and ssh-keygen asks up to three times.
//     Both get a PIN only after provePin() saw the same key accept it, and are killed at the first "PIN incorrect";
//   - the tries left come from the key itself (fido2-token -I), or are not shown.
// A PIN, a paper key, a credential id or a secret never goes into an argv, a message, an error or a log.
import { randomBytes } from "node:crypto";
import { parseSlots } from "./facts.js";

/** `input`: a file on a tmpfs whose path replaces INPUT in the argv; `creds`: files for $CREDENTIALS_DIRECTORY, there too,
 *  both removed after the run. With `killOn` stdin stays open, so a tool that asks a second time waits and is killed. */
export interface RunOpts { stdin?: string | Uint8Array; input?: string; creds?: Record<string, string>; signal?: AbortSignal; timeoutMs?: number; killOn?: RegExp }
export const INPUT = "{input}";
export interface RunResult { code: number | null; out: string; err: string; killed?: boolean }
export type Runner = (argv: string[], o?: RunOpts) => Promise<RunResult>;

export type Fail = "pin_wrong" | "pin_paused" | "pin_blocked" | "timeout" | "not_this_key" | "pin_required" | "cancelled" | "other";
export type Res<T> = { ok: true; v: T } | { ok: false; why: Fail };
/** What a fido2 tool's error means, from libfido2's own names; the text itself is never passed on. */
export function classify(r: RunResult): Fail {
  if (r.killed) return "cancelled";
  const e = r.err;
  if (/FIDO_ERR_PIN_INVALID|PIN incorrect|incorrect passphrase supplied|device rejected.*PIN/i.test(e)) return "pin_wrong";
  if (/FIDO_ERR_PIN_AUTH_BLOCKED/.test(e)) return "pin_paused";
  if (/FIDO_ERR_PIN_BLOCKED/.test(e)) return "pin_blocked";
  if (/FIDO_ERR_PIN_REQUIRED/.test(e)) return "pin_required";
  if (/FIDO_ERR_(USER_)?ACTION_TIMEOUT|FIDO_ERR_TIMEOUT|FIDO_ERR_OPERATION_DENIED|FIDO_ERR_KEEPALIVE_CANCEL|FIDO_ERR_USER_PRESENCE_REQUIRED|FIDO_ERR_UP_REQUIRED/.test(e)) return "timeout";
  if (/FIDO_ERR_(NO_CREDENTIALS|INVALID_CREDENTIAL)/.test(e)) return "not_this_key";
  return "other";
}

/** `plug`: the number the kernel gave this device file. It is new each time a key is put in, so the same number is the same
 *  key, still in; null when it was not read, and then it counts as another key. */
export interface PluggedKey { dev: string; vid: string; pid: string; plug: string | null }
export interface KeyFacts { versions: string[]; extensions: string[]; options: Record<string, boolean>; algorithms: { alg: number; name: string; pq: boolean }[]; purserFirmware: boolean; tries: number | null }
const DEV = /^\/dev\/hidraw\d{1,3}$/;
export function parseList(out: string): Omit<PluggedKey, "plug">[] {
  return out.split("\n").flatMap((l) => { const m = /^(\/dev\/hidraw\d{1,3}): vendor=0x([0-9a-f]{4}), product=0x([0-9a-f]{4})\b/.exec(l); return m ? [{ dev: m[1]!, vid: m[2]!, pid: m[3]! }] : []; }).slice(0, 8);
}
const ALG: Record<string, number> = { es256: -7, eddsa: -8, es384: -35, rs256: -257 };
export function parseInfo(out: string): KeyFacts | null {
  const line = (k: string) => new RegExp(`^${k}: (.{0,600})$`, "m").exec(out)?.[1] ?? null, list = (s: string | null) => (s ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  const versions = list(line("version strings")); if (!versions.length) return null;
  const options: Record<string, boolean> = {};
  for (const o of list(line("options"))) { const m = /^(no)?([A-Za-z0-9]{1,40})$/.exec(o); if (m) options[m[2]!] = !m[1]; }
  const t = /^(\d)$/.exec(line("pin retries") ?? "");
  return { versions, extensions: list(line("extension strings")), options, purserFirmware: (line("aaguid") ?? "").replace(/-/g, "") === "b7e32be49f7b4120affa7eb8bafd3f2a", tries: t && Number(t[1]) <= 8 ? Number(t[1]) : null,
    algorithms: list(line("algorithms")).flatMap((a) => { const n = /^([a-z0-9]+) \(public-key\)$/.exec(a)?.[1]; return n ? [{ alg: ALG[n] ?? 0, name: n, pq: false }] : []; }) };
}

// --- pam_u2f's mappings: user:keyHandle,publicKey,type,options[:…] ------------------------------------------------------
const CRED = /^[A-Za-z0-9+/=_-]{16,1024},[A-Za-z0-9+/=_-]{16,1024},(es256|eddsa|rs256),[+a-z]{0,40}$/;
export function mappingsOf(text: string, user: string): string[] {
  return text.split("\n").filter((l) => l.startsWith(`${user}:`)).flatMap((l) => l.slice(user.length + 1).split(":")).filter((c) => CRED.test(c));
}
/** The file with this user's keys set to exactly `creds` (none: the user's line goes); every other line stays as it is. */
export function withMappings(text: string, user: string, creds: string[]): string {
  if (creds.some((c) => !CRED.test(c))) throw new Error("not a login key line");
  const rest = text.split("\n").filter((l) => l !== "" && !l.startsWith(`${user}:`));
  return [...rest, ...(creds.length ? [`${user}:${creds.join(":")}`] : [])].map((l) => `${l}\n`).join("");
}
export const handleOf = (cred: string) => { const h = cred.split(",")[0]!.replace(/-/g, "+").replace(/_/g, "/"); return h + "=".repeat((4 - (h.length % 4)) % 4); };

// --- The paper key: systemd's recovery key, 64 letters of its own alphabet in 8 groups ------------------------------------
const MODHEX = /^[cbdefghijklnrtuv]{64}$/;
/** What the owner typed as systemd writes it, or null: capitals, spaces and missing dashes do not matter. */
export function paperKey(typed: string): string | null {
  const s = typed.toLowerCase().replace(/[\s-]/g, "");
  return MODHEX.test(s) ? s.match(/.{8}/g)!.join("-") : null;
}

export const LOGIN_RP = "pam://purser-workstation", PROOF_RP = "purser-key.proof", VAULT_RP = "purser-key.vault", DISK_RP = "io.systemd.cryptsetup";
const b64 = (n: number) => randomBytes(n).toString("base64");
const B64 = /^[A-Za-z0-9+/]{16,2048}={0,2}$/;
const TOUCH_MS = 120_000;
/** The one disk this laptop starts from: the LUKS partition under / (or /sysroot, /var). Null when that is not exactly one. */
export function rootDisk(lsblk: string): string | null {
  type N = { name?: unknown; fstype?: unknown; mountpoints?: unknown; children?: unknown };
  let j: { blockdevices?: unknown }; try { j = JSON.parse(lsblk); } catch { return null; }
  const found = new Set<string>();
  const walk = (ns: unknown, luks: string | null) => { for (const n of (Array.isArray(ns) ? ns : []) as N[]) {
    const here = n.fstype === "crypto_LUKS" && typeof n.name === "string" ? n.name : luks;
    if (here && Array.isArray(n.mountpoints) && n.mountpoints.some((m) => m === "/" || m === "/sysroot" || m === "/var")) found.add(here);
    walk(n.children, here);
  } };
  walk(j.blockdevices, null);
  const one = [...found];
  return one.length === 1 && /^\/dev\/(nvme\d+n\d+p\d+|sd[a-z]\d+|vd[a-z]\d+)$/.test(one[0]!) ? one[0]! : null;
}

export function keyTools(run: Runner) {
  const dev = (d: string) => { if (!DEV.test(d)) throw new Error("not a key"); return d; };
  const assert = async (d: string, rp: string, cred: string, o: { pin?: string; up: boolean; salt?: string; signal?: AbortSignal }): Promise<Res<string[]>> => {
    const cdh = b64(32);
    const r = await run(["fido2-assert", "-G", ...(o.salt ? ["-h"] : []), "-t", `up=${o.up}`, ...(o.pin === undefined ? [] : ["-t", "pin=true"]), "-i", INPUT, dev(d)], { stdin: o.pin === undefined ? "" : `${o.pin}\n`, input: `${cdh}\n${rp}\n${cred}\n${o.salt ? `${o.salt}\n` : ""}`, signal: o.signal, timeoutMs: TOUCH_MS });
    if (r.code !== 0) return { ok: false, why: classify(r) };
    const l = r.out.split("\n");
    return l[0] === cdh && l[1] === rp ? { ok: true, v: l } : { ok: false, why: "other" };
  };
  const make = async (d: string, rp: string, pin: string, hmac: boolean, signal?: AbortSignal): Promise<Res<string>> => {
    const cdh = b64(32);
    const r = await run(["fido2-cred", "-M", ...(hmac ? ["-h"] : []), "-i", INPUT, dev(d), "es256"], { stdin: `${pin}\n`, input: `${cdh}\n${rp}\npurser\n${b64(16)}\n`, signal, timeoutMs: TOUCH_MS });
    if (r.code !== 0) return { ok: false, why: classify(r) };
    const l = r.out.split("\n"); // client data hash, relying party, format, authenticator data, credential id, …
    return l[0] === cdh && l[1] === rp && B64.test(l[4] ?? "") ? { ok: true, v: l[4]! } : { ok: false, why: "other" };
  };
  const slots = async (disk: string) => { const r = await run(["systemd-cryptenroll", disk]); return r.code === 0 ? parseSlots(r.out) : null; };
  return {
    async keys() { const r = await run(["fido2-token", "-L"]); if (r.code !== 0) return null;
      return Promise.all(parseList(r.out).map(async (k) => { const s = await run(["stat", "-c", "%i", dev(k.dev)]), n = s.out.trim(); return { ...k, plug: s.code === 0 && /^\d{1,20}$/.test(n) ? n : null }; }));
    },
    /** Reads the key's own words and its tries left. Never a PIN. */
    async info(d: string) { const r = await run(["fido2-token", "-I", dev(d)], { timeoutMs: 8_000 }); return r.code === 0 ? parseInfo(r.out) : null; },
    async setPin(d: string, pin: string): Promise<Res<null>> { const r = await run(["fido2-token", "-S", dev(d)], { stdin: `${pin}\n${pin}\n`, timeoutMs: 20_000 }); return r.code === 0 ? { ok: true, v: null } : { ok: false, why: classify(r) }; },
    /** USB devices the laptop keeps out that could be a security key (they have the plain input interface a key has), by
     *  number only: a device chooses its own name. */
    async keptOut(): Promise<string[]> {
      const r = await run(["usbguard", "list-devices", "--blocked"], { timeoutMs: 8_000 }); if (r.code !== 0) return [];
      return r.out.split("\n").flatMap((l) => { const m = /^\d+: (?:block|reject) id ([0-9a-f]{4}:[0-9a-f]{4}) /.exec(l); return m && / with-interface .*\b03:00:00\b/.test(l) ? [m[1]!] : []; }).slice(0, 3);
    },
    /** Is the key's secret another one without its PIN? Same credential, same salt, with and without. A key that gives none
     *  without its PIN is right too. */
    async pinMatters(d: string, pin: string, signal?: AbortSignal): Promise<Res<boolean>> {
      const c = await make(d, PROOF_RP, pin, true, signal); if (!c.ok) return c;
      const salt = b64(32), a = await assert(d, PROOF_RP, c.v, { pin, up: true, salt, signal }); if (!a.ok) return a;
      const b = await assert(d, PROOF_RP, c.v, { up: true, salt, signal }); if (!b.ok) return b.why === "pin_required" ? { ok: true, v: true } : b;
      const [x, y] = [a.v[4] ?? "", b.v[4] ?? ""].map((s) => Buffer.from(s, "base64")); return x!.length === 32 && y!.length === 32 ? { ok: true, v: !x!.equals(y!) } : { ok: false, why: "other" };
    },
    /** Does this very key hold this credential? No touch, no PIN. */
    async holds(d: string, rp: string, cred: string): Promise<boolean | null> { const r = await assert(d, rp, cred, { up: false }); return r.ok ? true : r.why === "not_this_key" ? false : null; },
    /** One touch and one use of the PIN the owner just typed: true only when the key accepted exactly that PIN. */
    async provePin(d: string, pin: string, signal?: AbortSignal): Promise<Res<null>> {
      const c = await make(d, PROOF_RP, pin, false, signal); if (!c.ok) return c;
      const a = await assert(d, PROOF_RP, c.v, { pin, up: false, signal }); return a.ok ? { ok: true, v: null } : a;
    },
    async makeLogin(user: string, pin: string, signal?: AbortSignal): Promise<Res<string>> {
      const r = await run(["pamu2fcfg", "-u", user, "-o", LOGIN_RP, "-i", LOGIN_RP], { stdin: `${pin}\n`, signal, timeoutMs: TOUCH_MS });
      if (r.code !== 0) return { ok: false, why: classify(r) };
      const line = r.out.trim(), c = line.startsWith(`${user}:`) ? line.slice(user.length + 1) : "";
      return CRED.test(c) ? { ok: true, v: c } : { ok: false, why: "other" };
    },
    touchLogin: (d: string, cred: string, signal?: AbortSignal) => assert(d, LOGIN_RP, handleOf(cred), { up: true, signal }),
    makeSecret: (d: string, pin: string, signal?: AbortSignal) => make(d, VAULT_RP, pin, true, signal),
    /** The 32 bytes only this key gives for this salt, after its PIN and a touch (hmac-secret). */
    async secret(d: string, cred: string, salt: string, pin: string, signal?: AbortSignal): Promise<Res<Uint8Array>> {
      const r = await assert(d, VAULT_RP, cred, { pin, up: true, salt, signal }); if (!r.ok) return r;
      const s = Buffer.from(r.v[4] ?? "", "base64"); return s.length === 32 ? { ok: true, v: new Uint8Array(s) } : { ok: false, why: "other" };
    },

    async disk() { const r = await run(["lsblk", "-Jpo", "NAME,FSTYPE,MOUNTPOINTS"]); return r.code === 0 ? rootDisk(r.out) : null; },
    slots,
    /** Does the chip open the disk with a start PIN? Null when that was not read. */
    async chipPin(disk: string): Promise<boolean | null> {
      const r = await run(["cryptsetup", "luksDump", "--dump-json-metadata", disk]); if (r.code !== 0) return null;
      try { return Object.values((JSON.parse(r.out) as { tokens?: Record<string, Record<string, unknown>> }).tokens ?? {}).some((t) => t.type === "systemd-tpm2" && t["tpm2-pin"] === true); } catch { return null; }
    },
    /** Does this text open the disk through this slot? A check only: nothing is opened or changed. */
    async opens(disk: string, slot: number | null, text: string) { const r = await run(["cryptsetup", "open", "--test-passphrase", "--type", "luks2", "--tries", "1", ...(slot === null ? [] : ["--key-slot", String(slot)]), "--key-file", "-", disk], { stdin: text, timeoutMs: 60_000 }); return r.code === 0; },
    async addPaper(disk: string, unlock: string): Promise<string | null> {
      const r = await run(["systemd-cryptenroll", "--recovery-key", disk], { creds: { "cryptenroll.passphrase": unlock }, timeoutMs: 120_000 });
      return r.code === 0 ? paperKey(r.out.split("\n").find((l) => paperKey(l) !== null) ?? "") : null;
    },
    /** The credentials of the disk's key slots, to see (silently) whether this key already has one. */
    async diskCreds(disk: string): Promise<string[] | null> {
      const r = await run(["cryptsetup", "luksDump", "--dump-json-metadata", disk]); if (r.code !== 0) return null;
      try { return Object.values((JSON.parse(r.out) as { tokens?: Record<string, Record<string, unknown>> }).tokens ?? {}).filter((t) => t.type === "systemd-fido2" && typeof t["fido2-credential"] === "string").map((t) => t["fido2-credential"] as string); } catch { return null; }
    },
    /** Add this key beside what is there. The PIN must have been proven on this very key just before. Wipes nothing. */
    async addKey(disk: string, d: string, paper: string, provenPin: string, signal?: AbortSignal): Promise<Res<null>> {
      const r = await run(["systemd-cryptenroll", `--fido2-device=${dev(d)}`, "--fido2-with-client-pin=yes", "--fido2-with-user-presence=yes", disk], { creds: { "cryptenroll.passphrase": paper, "cryptenroll.fido2-pin": provenPin }, signal, timeoutMs: TOUCH_MS, killOn: /PIN incorrect|PIN .*try again/i });
      return r.code === 0 ? { ok: true, v: null } : { ok: false, why: classify(r) };
    },
    /** Only what the owner asked for on the screen (disk-off), and only key slots, by number. */
    async wipe(disk: string, slot: number) { const r = await run(["systemd-cryptenroll", `--wipe-slot=${Number(slot)}`, disk]); return r.code === 0; },

    /** ssh-keygen asks up to three times: a PIN proven on this key only, and it is killed at a first refusal. */
    async makeSigner(file: string, provenPin: string, signal?: AbortSignal): Promise<Res<null>> {
      const r = await run(["ssh-keygen", "-q", "-t", "ed25519-sk", "-O", "application=ssh:purser-sign", "-C", "purser-sign", "-N", "", "-f", file], { stdin: `${provenPin}\n`, signal, timeoutMs: TOUCH_MS, killOn: /PIN incorrect/ });
      return r.code === 0 ? { ok: true, v: null } : { ok: false, why: /unsupported|feature not supported/i.test(r.err) ? "other" : classify(r) };
    },
    async sign(file: string, ns: string, message: Uint8Array, signal?: AbortSignal): Promise<Res<string>> {
      const r = await run(["ssh-keygen", "-q", "-Y", "sign", "-n", ns, "-f", file], { stdin: message, signal, timeoutMs: TOUCH_MS });
      return r.code === 0 && /^-----BEGIN SSH SIGNATURE-----\n[A-Za-z0-9+/=\n]+-----END SSH SIGNATURE-----\n?$/.test(r.out) ? { ok: true, v: r.out } : { ok: false, why: /device not found|No such device/i.test(r.err) ? "not_this_key" : /incorrect passphrase/i.test(r.err) ? "pin_wrong" : /timeout|timed out|sign.*failed/i.test(r.err) ? "timeout" : classify(r) };
    },
  };
}
export type KeyTools = ReturnType<typeof keyTools>;
