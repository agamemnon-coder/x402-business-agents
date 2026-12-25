/**
 * The Purser Key page (ROADMAP-AGENTS.md #412, #413, #415): which FIDO security keys are plugged in, what each says about
 * itself (CTAP 2 authenticatorGetInfo, read only: no touch, no PIN, nothing signed or changed), and whether a key is
 * enrolled for this machine's unlock (pam_u2f) and as the gate's operator key (purser-gated).
 *
 * The key's answer is data from a device: the CBOR is decoded by a strict, bounded decoder below (no tags, no floats, no
 * indefinite lengths, minimal encodings, no duplicate map keys, nothing after the end) and the map is parsed with zod;
 * anything else is refused, never shown in part. The getInfo exchange itself runs in a small helper process
 * (bin/purser-key-info.ts, CTAPHID over /dev/hidraw), so a key that never answers costs a timeout, not purser-desk.
 *
 * What this page never shows: a credential id, a key handle or a public key (only a short SHA-256 fingerprint of the
 * credential id), the operator's PIN record, or anything from the vault. Money is not here: above the CFO's limit only
 * the CFO's signature over the exact terms approves (SHA-256("purser/approve/v1" || terms_sha256)), in the vault.
 */
import { createHash, randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";

/** The Purser firmware's AAGUID (hardware/purser-key, docs/runs/2026-12-19-purser-key-solo2-hardware.md). */
export const PURSER_AAGUID = "b7e32be4-9f7b-4120-affa-7eb8bafd3f2a";
/** The Solo 2's USB ids with the Purser image (pid.codes 1209:BEEE). */
export const PURSER_VID = "1209", PURSER_PID = "beee";
export const PURSER_RP = "purser.localhost";
/** COSE algorithm names (IANA COSE registry; -49 is ML-DSA-65, draft-ietf-cose-dilithium). */
export const ALG_NAMES: Record<number, { name: string; pq: boolean }> = {
  [-48]: { name: "ML-DSA-44", pq: true }, [-49]: { name: "ML-DSA-65", pq: true }, [-50]: { name: "ML-DSA-87", pq: true },
  [-7]: { name: "ES256", pq: false }, [-8]: { name: "EdDSA", pq: false }, [-35]: { name: "ES384", pq: false }, [-36]: { name: "ES512", pq: false },
  [-257]: { name: "RS256", pq: false }, [-9]: { name: "ESP256", pq: false }, [-19]: { name: "Ed25519", pq: false },
};
/** The CTAP 2 status bytes the Purser firmware adds for its refusals (the hardware record), and the common ones. */
export const CTAP_STATUS: Record<number, string> = { 0x00: "ok", 0x01: "invalid command", 0x2f: "no touch in time", 0x31: "PIN wrong", 0x32: "PIN blocked", 0xf1: "terms changed after display", 0xf3: "text-direction control in the terms", 0xf4: "another origin", 0xf6: "approval credential without terms" };

// --- CBOR (RFC 8949), strict and bounded: only what getInfo carries -----------------------------------------------------
export type Cbor = number | string | boolean | null | Uint8Array | Cbor[] | Map<number | string, Cbor>;
export const CBOR_LIMITS = { depth: 6, items: 64, bytes: 4096, text: 1024 } as const;
export class CborError extends Error {}

/** Decode exactly one CBOR item that fills `buf`; throws CborError on anything outside the strict subset. */
export function decodeCbor(buf: Uint8Array): Cbor {
  let at = 0;
  const fail = (why: string): never => { throw new CborError(`malformed CBOR at byte ${at}: ${why}`); };
  const take = (n: number) => { if (n < 0 || at + n > buf.length) fail("truncated"); const s = buf.subarray(at, at + n); at += n; return s; };
  const arg = (info: number): number => {
    if (info < 24) return info;
    if (info === 24) { const v = take(1)[0]!; if (v < 24) fail("not the shortest encoding"); return v; }
    if (info === 25) { const b = take(2), v = (b[0]! << 8) | b[1]!; if (v < 0x100) fail("not the shortest encoding"); return v; }
    if (info === 26) { const b = take(4), v = ((b[0]! << 24) >>> 0) + (b[1]! << 16) + (b[2]! << 8) + b[3]!; if (v < 0x10000) fail("not the shortest encoding"); return v; }
    if (info === 27) { const b = take(8); let v = 0n; for (const x of b) v = (v << 8n) | BigInt(x); if (v < 0x100000000n) fail("not the shortest encoding"); if (v > BigInt(Number.MAX_SAFE_INTEGER)) fail("integer too large"); return Number(v); }
    return fail(info === 31 ? "indefinite length" : "reserved length");
  };
  const item = (depth: number): Cbor => {
    if (depth > CBOR_LIMITS.depth) fail("nested too deep");
    const ib = take(1)[0]!, major = ib >> 5, info = ib & 31;
    if (major === 7) { if (info === 20) return false; if (info === 21) return true; if (info === 22) return null; return fail("float, undefined or simple value"); }
    if (major === 6) return fail("tag");
    const n = arg(info);
    if (major === 0) return n;
    if (major === 1) return -1 - n;
    if (major === 2) { if (n > CBOR_LIMITS.bytes) fail("byte string too long"); return new Uint8Array(take(n)); }
    if (major === 3) { if (n > CBOR_LIMITS.text) fail("text too long"); try { return new TextDecoder("utf-8", { fatal: true }).decode(take(n)); } catch (e) { if (e instanceof CborError) throw e; return fail("text is not UTF-8"); } }
    if (major === 4) { if (n > CBOR_LIMITS.items) fail("array too long"); const a: Cbor[] = []; for (let i = 0; i < n; i++) a.push(item(depth + 1)); return a; }
    if (n > CBOR_LIMITS.items) fail("map too long");
    const m = new Map<number | string, Cbor>();
    for (let i = 0; i < n; i++) {
      const k = item(depth + 1);
      if (typeof k !== "number" && typeof k !== "string") fail("map key is neither an integer nor text");
      if (m.has(k as number | string)) fail("duplicate map key");
      m.set(k as number | string, item(depth + 1));
    }
    return m;
  };
  const v = item(0);
  if (at !== buf.length) fail("bytes after the end");
  return v;
}

/** A CBOR map to a plain object for zod (nested maps too); keys become strings. */
function plain(v: Cbor): unknown {
  if (v instanceof Map) { const o: Record<string, unknown> = Object.create(null); for (const [k, x] of v) o[String(k)] = plain(x); return { ...o }; }
  if (Array.isArray(v)) return v.map(plain);
  return v;
}

const Bytes16 = z.instanceof(Uint8Array).refine((b) => b.length === 16, "AAGUID is not 16 bytes");
const Name = z.string().regex(/^[\x20-\x7e]{1,64}$/, "not printable ASCII");
/** authenticatorGetInfo's map (CTAP 2.1 §6.4), the members this page shows; others are allowed and ignored. */
export const GetInfoMap = z.looseObject({
  "1": z.array(Name).min(1).max(16),
  "2": z.array(Name).max(32).optional(),
  "3": Bytes16,
  "4": z.record(Name, z.boolean()).optional(),
  "5": z.number().int().min(64).max(1 << 20).optional(),
  "6": z.array(z.number().int().min(1).max(16)).max(8).optional(),
  "10": z.array(z.looseObject({ alg: z.number().int().min(-65536).max(65535), type: Name })).max(32).optional(),
  "14": z.number().int().min(0).optional(),
});

export interface KeyInfo {
  versions: string[]; extensions: string[]; aaguid: string; purserFirmware: boolean;
  options: Record<string, boolean>; maxMsgSize: number | null; pinProtocols: number[]; firmwareVersion: number | null;
  algorithms: { alg: number; name: string; pq: boolean }[]; postQuantum: boolean; purserExtensions: boolean;
}
const uuid = (b: Uint8Array) => { const h = Buffer.from(b).toString("hex"); return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`; };

/** The CTAP answer to authenticatorGetInfo (status byte, then the CBOR map), refused unless status 0 and a valid map. */
export function parseGetInfo(frame: Uint8Array): KeyInfo {
  if (frame.length < 2) throw new CborError("the key gave no getInfo answer");
  if (frame[0] !== 0) throw new CborError(`the key refused getInfo (CTAP status 0x${frame[0]!.toString(16).padStart(2, "0")}${CTAP_STATUS[frame[0]!] ? `: ${CTAP_STATUS[frame[0]!]}` : ""})`);
  const v = decodeCbor(frame.subarray(1));
  if (!(v instanceof Map) || [...v.keys()].some((k) => typeof k !== "number")) throw new CborError("getInfo is not a map with integer keys");
  const r = GetInfoMap.safeParse(plain(v));
  if (!r.success) throw new CborError(`getInfo does not have CTAP's shape: ${r.error.issues[0]?.path.join(".") ?? ""} ${r.error.issues[0]?.message ?? ""}`.trim());
  const m = r.data, aaguid = uuid(m["3"]), algs = (m["10"] ?? []).filter((a) => a.type === "public-key").map((a) => ({ alg: a.alg, name: ALG_NAMES[a.alg]?.name ?? `COSE ${a.alg}`, pq: ALG_NAMES[a.alg]?.pq ?? false }));
  const extensions = m["2"] ?? [];
  return { versions: m["1"], extensions, aaguid, purserFirmware: aaguid === PURSER_AAGUID, options: { ...(m["4"] ?? {}) }, maxMsgSize: m["5"] ?? null, pinProtocols: m["6"] ?? [], firmwareVersion: m["14"] ?? null, algorithms: algs, postQuantum: algs.some((a) => a.pq), purserExtensions: extensions.includes("purser-approval") };
}

// --- CTAPHID (CTAP 2.1 §11.2): 64-byte reports ---------------------------------------------------------------------------
export const CTAPHID = { INIT: 0x06, CBOR: 0x10, PURSER: 0x50, KEEPALIVE: 0x3b, ERROR: 0x3f, BROADCAST: 0xffffffff, REPORT: 64, MAX: 7609 } as const;
export const GET_INFO = 0x04;

/** One message as CTAPHID reports: an init packet (cid, cmd|0x80, length, 57 bytes), then continuation packets (59 bytes). */
export function ctaphidPackets(cid: number, cmd: number, payload: Uint8Array): Buffer[] {
  if (payload.length > CTAPHID.MAX) throw new Error("message too long for CTAPHID");
  const out: Buffer[] = [], first = Buffer.alloc(CTAPHID.REPORT);
  first.writeUInt32BE(cid >>> 0, 0); first[4] = 0x80 | cmd; first.writeUInt16BE(payload.length, 5); Buffer.from(payload.subarray(0, 57)).copy(first, 7); out.push(first);
  for (let off = 57, seq = 0; off < payload.length; off += 59, seq++) { const p = Buffer.alloc(CTAPHID.REPORT); p.writeUInt32BE(cid >>> 0, 0); p[4] = seq; Buffer.from(payload.subarray(off, off + 59)).copy(p, 5); out.push(p); }
  return out;
}

/** Reassemble one answer from reports read in order; keepalives are skipped, an ERROR or a wrong channel is refused. */
export function ctaphidAnswer(next: () => Uint8Array, cid: number, cmd: number): Uint8Array {
  let p: Uint8Array;
  for (let i = 0; ; i++) {
    if (i > 400) throw new Error("the key only sent keepalives");
    p = next();
    if (p.length !== CTAPHID.REPORT) throw new Error("not a 64-byte CTAPHID report");
    if (Buffer.from(p).readUInt32BE(0) !== cid >>> 0) continue; // another channel's traffic
    if (p[4] === (0x80 | CTAPHID.KEEPALIVE)) continue;
    break;
  }
  if (p[4] === (0x80 | CTAPHID.ERROR)) throw new Error(`the key answered with CTAPHID error 0x${p[7]!.toString(16)}`);
  if (p[4] !== (0x80 | cmd)) throw new Error("the key answered another command");
  const len = Buffer.from(p).readUInt16BE(5);
  if (len > CTAPHID.MAX) throw new Error("the key's answer is longer than CTAP allows");
  const body = Buffer.alloc(len); Buffer.from(p.subarray(7, 7 + Math.min(57, len))).copy(body, 0);
  for (let off = 57, seq = 0; off < len; off += 59, seq++) {
    const c = next();
    if (c.length !== CTAPHID.REPORT || Buffer.from(c).readUInt32BE(0) !== cid >>> 0 || c[4] !== seq) throw new Error("CTAPHID continuation out of order");
    Buffer.from(c.subarray(5, 5 + Math.min(59, len - off))).copy(body, off);
  }
  return new Uint8Array(body);
}

/** The whole read-only exchange over a report pipe: INIT on the broadcast channel (nonce checked), then getInfo. */
export function getInfoExchange(io: { write: (report: Buffer) => void; read: () => Uint8Array }, nonce: Uint8Array = new Uint8Array(randomBytes(8))): Uint8Array {
  for (const p of ctaphidPackets(CTAPHID.BROADCAST, CTAPHID.INIT, nonce)) io.write(p);
  let init: Uint8Array;
  for (let i = 0; ; i++) { init = ctaphidAnswer(io.read, CTAPHID.BROADCAST, CTAPHID.INIT); if (init.length >= 17 && Buffer.from(init.subarray(0, 8)).equals(Buffer.from(nonce))) break; if (i > 8) throw new Error("the key never answered our INIT"); }
  const cid = Buffer.from(init).readUInt32BE(8);
  if (cid === 0 || cid === CTAPHID.BROADCAST) throw new Error("the key gave no channel");
  // A key with Purser's own firmware speaks CTAP only on Purser's vendor command (0x50) and answers a standard CBOR
  // message with a CTAPHID error: then, and only then, the same getInfo is asked once more on that command.
  const ask = (cmd: number) => { for (const p of ctaphidPackets(cid, cmd, Uint8Array.of(GET_INFO))) io.write(p); return ctaphidAnswer(io.read, cid, cmd); };
  try { return ask(CTAPHID.CBOR); } catch (e) { if (!/CTAPHID error 0x1$/.test((e as Error).message)) throw e; return ask(CTAPHID.PURSER); }
}

// --- Finding the keys: /sys/class/hidraw -----------------------------------------------------------------------------------
export interface HidKey { dev: string; vid: string; pid: string; name: string; purserUsb: boolean }
/** FIDO's HID usage page (0xF1D0) as a report descriptor item: 06 D0 F1. */
export const isFidoDescriptor = (d: Uint8Array) => { for (let i = 0; i + 2 < d.length; i++) if (d[i] === 0x06 && d[i + 1] === 0xd0 && d[i + 2] === 0xf1) return true; return false; };
/** HID_ID=0003:00001209:0000BEEE and HID_NAME=… from a hidraw device's uevent; the name is the device's own text. */
export function parseUevent(text: string): { vid: string; pid: string; name: string } | null {
  const id = /^HID_ID=[0-9A-Fa-f]{4}:0000([0-9A-Fa-f]{4}):0000([0-9A-Fa-f]{4})$/m.exec(text);
  if (!id) return null;
  const name = (/^HID_NAME=(.*)$/m.exec(text)?.[1] ?? "").replace(/[^\x20-\x7e]/g, "").slice(0, 60);
  return { vid: id[1]!.toLowerCase(), pid: id[2]!.toLowerCase(), name: name || "FIDO security key" };
}
export function findKeys(root = "/"): HidKey[] {
  const base = join(root, "sys/class/hidraw"), out: HidKey[] = [];
  let names: string[]; try { names = readdirSync(base).filter((n) => /^hidraw\d{1,3}$/.test(n)).sort().slice(0, 32); } catch { return out; }
  for (const n of names) {
    try {
      if (!isFidoDescriptor(readFileSync(join(base, n, "device/report_descriptor")))) continue;
      const u = parseUevent(readFileSync(join(base, n, "device/uevent"), "utf8").slice(0, 4096)); if (!u) continue;
      out.push({ dev: `/dev/${n}`, ...u, purserUsb: u.vid === PURSER_VID && u.pid === PURSER_PID });
    } catch { /* gone, or not readable */ }
    if (out.length >= 4) break;
  }
  return out;
}

// --- Enrolment, never the secret parts -------------------------------------------------------------------------------------
const fp = (s: string) => createHash("sha256").update(`purser/key-page/v1\0${s}`).digest("hex").slice(0, 16);
export interface UnlockState { file: boolean; user: string; credentials: { type: string; presence: boolean; pinOrUv: boolean; id: string }[]; otherUsers: number }
/** pam_u2f's mappings (user:keyHandle,publicKey,coseType,options[:…]): how many credentials the user has and of what kind. */
export function parseU2fMappings(text: string | null, user: string): UnlockState {
  if (text === null) return { file: false, user, credentials: [], otherUsers: 0 };
  let mine: string | null = null, others = 0;
  for (const line of text.split("\n")) { const l = line.trim(); if (!l || l.startsWith("#") || l.indexOf(":") < 1) continue; const u = l.slice(0, l.indexOf(":")); if (u === user) mine = l.slice(u.length + 1); else if (/^[a-z_][a-z0-9_-]{0,31}$/.test(u)) others++; }
  const credentials = (mine ?? "").split(":").filter(Boolean).slice(0, 16).map((c) => { const [kh = "", , type = "es256", opts = ""] = c.split(","); return { type: /^[a-z0-9]{2,12}$/i.test(type) ? type.toLowerCase() : "unknown", presence: opts.includes("+presence"), pinOrUv: /\+(pin|verification)/.test(opts), id: fp(kh) }; });
  return { file: true, user, credentials, otherUsers: others };
}
export const OperatorKeyRecord = z.object({ rp_id: z.string().max(253), credential_id: z.string().regex(/^[A-Za-z0-9+/=_-]{16,512}$/), type: z.enum(["es256", "eddsa", "rs256"]) });
export interface GateKeyState { enrolled: boolean; rp: string | null; type: string | null; id: string | null; note: string | null }
export function parseOperatorKey(raw: string | null): GateKeyState {
  if (raw === null) return { enrolled: false, rp: null, type: null, id: null, note: "no operator key is enrolled: outward actions are refused until it is (run0 purser-operator-setup)" };
  let j: unknown; try { j = JSON.parse(raw); } catch { return { enrolled: false, rp: null, type: null, id: null, note: "the operator key record is not JSON: the gate refuses outward actions" }; }
  const r = OperatorKeyRecord.safeParse(j);
  if (!r.success) return { enrolled: false, rp: null, type: null, id: null, note: "the operator key record does not have its shape: the gate refuses outward actions" };
  return { enrolled: true, rp: r.data.rp_id, type: r.data.type, id: fp(r.data.credential_id), note: null };
}

// --- The reader ------------------------------------------------------------------------------------------------------------
// The desktop user cannot open a security key (72-purser-security-keys.rules: only the trusted prompt's group may, so
// desktop malware cannot ask for a touch). getInfo therefore comes from purser-key-info.socket: a sandboxed one-shot
// service in that group that ignores what the caller sends and runs only CTAPHID INIT and authenticatorGetInfo (0x04),
// never a command that could make a credential or sign. Its answer is the keys' raw frames; they are parsed here.
const Frame = z.string().max(12_000).regex(/^[A-Za-z0-9+/]*={0,2}$/);
export const ServiceAnswer = z.strictObject({ keys: z.array(z.strictObject({ dev: z.string().regex(/^\/dev\/hidraw\d{1,3}$/), frame: Frame.optional(), error: z.string().max(200).optional() })).max(8) });
export const INFO_SOCKET = "/run/purser-key-info/info.sock";
export const DEV_RE = /^\/dev\/hidraw\d{1,3}$/;

/** Each key found in /sys, with its getInfo parsed from the service's answer (or why there is none). */
export function mergeKeys(found: HidKey[], answer: unknown): (HidKey & { info: KeyInfo | null; error: string | null })[] {
  const a = ServiceAnswer.safeParse(answer);
  const byDev = new Map((a.success ? a.data.keys : []).map((k) => [k.dev, k]));
  return found.map((k) => {
    if (!a.success) return { ...k, info: null, error: "the key-info service did not answer (purser-key-info.socket)" };
    const s = byDev.get(k.dev);
    if (!s || !s.frame) return { ...k, info: null, error: s?.error ? `the key could not be read: ${s.error.replace(/[^\x20-\x7e]/g, "")}` : "the key-info service did not read this key" };
    try { return { ...k, info: parseGetInfo(new Uint8Array(Buffer.from(s.frame, "base64"))), error: null }; }
    catch (e) { return { ...k, info: null, error: e instanceof CborError ? `refused: ${e.message}` : "refused: not a getInfo answer" }; }
  });
}

export function keyReader(o: { root?: string; ask?: () => Promise<unknown>; user?: string } = {}) {
  const root = o.root ?? "/", user = o.user ?? process.env.USER ?? "purser";
  const text = (p: string) => { try { return readFileSync(join(root, p), "utf8").slice(0, 256 * 1024); } catch { return null; } };
  return {
    async read() {
      const found = findKeys(root);
      const answer = found.length && o.ask ? await o.ask().catch(() => null) : null;
      return { keys: mergeKeys(found, answer), unlock: parseU2fMappings(text("etc/security/purser-u2f-keys"), user), gate: parseOperatorKey(text("etc/purser/workstation/operator-key.json")), rp: PURSER_RP, note: "Read only: getInfo needs no touch and signs nothing. Whether the key plugged in is the enrolled one is not told here: that needs a touch, which only the enrol and the gate ask for." };
    },
  };
}

/** The enrol commands the guided buttons open, in a terminal: the first step of each is run0, which asks for the admin. */
export const ENROL = {
  unlock: (user: string) => ["run0", "/usr/libexec/purser/purser-unlock-enrol", user],
  gate: () => ["run0", "/usr/libexec/purser/purser-operator-setup"],
} as const;
export const EnrolBody = z.strictObject({ for: z.enum(["unlock", "gate"]).default("unlock") });
/** Which command to open, or why not: the operator key is set once; replacing it is a deliberate terminal step. */
export function enrolPlan(body: unknown, user: string, gateEnrolled: boolean): { ok: true; argv: string[] } | { ok: false; code: string; message: string } {
  const b = EnrolBody.safeParse(body);
  if (!b.success) return { ok: false, code: "bad_request", message: "enrol what: unlock or gate" };
  if (!/^[a-z_][a-z0-9_-]{0,31}$/.test(user)) return { ok: false, code: "no_user", message: "not a user name" };
  if (b.data.for === "gate" && gateEnrolled) return { ok: false, code: "already", message: "the operator key is already enrolled; replacing it (and the PIN) is done on purpose from a terminal: run0 purser-operator-setup" };
  return { ok: true, argv: b.data.for === "unlock" ? [...ENROL.unlock(user)] : [...ENROL.gate()] };
}

/** The sample machine (renders and tests): the record's getInfo, a Purser Key enrolled for unlock and as the gate's key. */
export function sampleKey() {
  return {
    keys: [{ dev: "/dev/hidraw3", vid: PURSER_VID, pid: PURSER_PID, name: "Purser Key (Solo 2 Hacker)", purserUsb: true, error: null,
      info: { versions: ["FIDO_2_1"], extensions: ["purser", "purser-approval"], aaguid: PURSER_AAGUID, purserFirmware: true, options: { rk: false, up: true, clientPin: false }, maxMsgSize: 7609, pinProtocols: [2, 1], firmwareVersion: null, algorithms: [{ alg: -49, name: "ML-DSA-65", pq: true }, { alg: -7, name: "ES256", pq: false }], postQuantum: true, purserExtensions: true } as KeyInfo }],
    unlock: { file: true, user: "owner", credentials: [{ type: "es256", presence: true, pinOrUv: false, id: "3f9a0c11d2e4b765" }], otherUsers: 0 } as UnlockState,
    gate: { enrolled: true, rp: "purser-os.settings", type: "es256", id: "a01c5e9b77d2f340", note: null } as GateKeyState,
    rp: PURSER_RP, note: "Sample machine.", sample: true,
  };
}
