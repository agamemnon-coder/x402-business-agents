// P05-008, P06-004: the firmware's forbidden list (Secure Boot dbx), for the owner's own withdrawn systems. An update that
// adds the SHA-256 of old boot files (their Authenticode digest, which is what the firmware compares), signed offline with
// the owner's KEK, and the same bytes read back in words before a person enrols them. Pure but for openssl, which signs
// and checks; appliance/hardening/scripts/make-dbx.ts is the command, appliance/KEYS.md part 7 the procedure.
//
// The layout (UEFI specification, chapters 8.2.2 and 32.4.1): EFI_VARIABLE_AUTHENTICATION_2 = EFI_TIME, then
// WIN_CERTIFICATE_UEFI_GUID with a bare PKCS#7 SignedData, then the content, here one EFI_SIGNATURE_LIST of type
// EFI_CERT_SHA256_GUID. What is signed: the name "dbx" in UTF-16, the vendor GUID, the attributes, the time, the content.
// APPEND_WRITE is among the attributes: the firmware adds these entries, it never replaces its list by them.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export class DbxError extends Error { override name = "DbxError"; }
const no = (why: string): never => { throw new DbxError(why); };

/** A GUID's 16 bytes as UEFI stores it: the first three fields little-endian. */
export function guidBytes(g: string): Buffer {
  const m = /^([0-9a-f]{8})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{4})-([0-9a-f]{12})$/i.exec(g) ?? no(`not a GUID: ${g.slice(0, 40)}`);
  const rev = (h: string) => Buffer.from(h, "hex").reverse();
  return Buffer.concat([rev(m[1]!), rev(m[2]!), rev(m[3]!), Buffer.from(m[4]! + m[5]!, "hex")]);
}
const CERT_SHA256 = guidBytes("c1c41626-504c-4092-aca9-41f936934328");
const CERT_PKCS7 = guidBytes("4aafd29d-68df-49ee-8aa9-347d375665a7");
const DB_VENDOR = guidBytes("d719b2cb-3d3a-4596-a3bc-dad00e67656f");
/** NON_VOLATILE | BOOTSERVICE | RUNTIME | TIME_BASED_AUTHENTICATED | APPEND_WRITE. */
export const ATTRIBUTES = 0x67;
const ENTRY = 48, LIST_HEADER = 28;
export const MAX_ENTRIES = 64;

/** The Authenticode SHA-256 of a PE file (a UKI, a boot loader): all of it but its checksum, the pointer to its signatures
 *  and the signatures themselves, so a file and the same file signed again have one digest. */
export function peDigest(pe: Buffer): string {
  const bad = () => no("not a boot file (no valid PE header)");
  if (pe.length < 0x100 || pe.toString("latin1", 0, 2) !== "MZ") bad();
  const at = pe.readUInt32LE(0x3c);
  if (at < 0x40 || at + 24 + 152 > pe.length || pe.toString("latin1", at, at + 4) !== "PE\0\0") bad();
  const sections = pe.readUInt16LE(at + 6), opt = at + 24, magic = pe.readUInt16LE(opt);
  const dirs = magic === 0x20b ? opt + 112 : magic === 0x10b ? opt + 96 : bad();
  const table = opt + pe.readUInt16LE(at + 20), sum = opt + 64, security = dirs + 4 * 8, headers = pe.readUInt32LE(opt + 60);
  if (security + 8 > table || table + sections * 40 > headers || headers > pe.length) bad();
  const certAt = pe.readUInt32LE(security), certSize = pe.readUInt32LE(security + 4);
  const end = certSize ? certAt : pe.length;
  if (certSize && (certAt < headers || certAt + certSize !== pe.length)) no("the signatures are not at the end of this boot file: it is cut off or something was added");
  const h = createHash("sha256").update(pe.subarray(0, sum)).update(pe.subarray(sum + 4, security)).update(pe.subarray(security + 8, headers));
  let done = headers;
  const raw = Array.from({ length: sections }, (_, i) => ({ size: pe.readUInt32LE(table + i * 40 + 16), from: pe.readUInt32LE(table + i * 40 + 20) })).filter((s) => s.size).sort((a, b) => a.from - b.from);
  for (const s of raw) {
    if (s.from < done || s.from + s.size > end) no("a section of this boot file is not all there: it is cut off");
    h.update(pe.subarray(s.from, s.from + s.size));
    done = s.from + s.size;
  }
  return h.update(pe.subarray(done, end)).digest("hex");
}

/** SECURITY_VERSION and IMAGE_VERSION, which a UKI carries in the clear in its os-release section; null when it has none. */
export function versionsOf(pe: Buffer): { security: number | null; image: string | null } {
  const s = pe.toString("latin1");
  const sv = /^SECURITY_VERSION="?([1-9]\d?)"?$/m.exec(s)?.[1], iv = /^IMAGE_VERSION="?([0-9.]{1,40})"?$/m.exec(s)?.[1];
  return { security: sv ? Number(sv) : null, image: iv ?? null };
}

export interface BootFile { name: string; bytes: Buffer }
/** The hashes to forbid, or a refusal: nothing that must still start is among them, and only a system with a lower
 *  security version than every system that stays is withdrawn. `keep` names what runs and what is newest. */
export function withdraw(old: readonly BootFile[], keep: readonly BootFile[]): { hash: string; name: string }[] {
  if (!old.length) no("name at least one boot file to withdraw");
  if (old.length > MAX_ENTRIES) no(`at most ${MAX_ENTRIES} boot files at a time`);
  const stay = keep.map((f) => ({ name: f.name, hash: peDigest(f.bytes), ...versionsOf(f.bytes) }));
  const systems = stay.filter((k) => k.security !== null);
  if (!systems.length) no("name the system that runs and the newest one (--keep): without them this could forbid what you need");
  const out = old.map((f) => {
    const hash = peDigest(f.bytes), v = versionsOf(f.bytes);
    const same = stay.find((k) => k.hash === hash);
    if (same) no(`${f.name} is ${same.name}, which must keep starting`);
    if (v.security === null) no(`${f.name} names no security version: it is not one of Purser's systems`);
    const at = systems.find((k) => k.security! <= v.security!);
    if (at) no(`${f.name} has security version ${v.security}, and ${at.name}, which stays, has ${at.security}: only an older one is withdrawn`);
    return { hash, name: `${f.name}${v.image ? ` (${v.image})` : ""}` };
  });
  return out.filter((e, i) => out.findIndex((x) => x.hash === e.hash) === i);
}

/** One EFI_SIGNATURE_LIST of SHA-256 digests. */
export function signatureList(hashes: readonly string[], owner: string): Buffer {
  if (!hashes.length || hashes.some((h) => !/^[0-9a-f]{64}$/.test(h))) no("a list is made of SHA-256 digests");
  const head = Buffer.alloc(LIST_HEADER);
  CERT_SHA256.copy(head);
  head.writeUInt32LE(LIST_HEADER + ENTRY * hashes.length, 16);
  head.writeUInt32LE(ENTRY, 24);
  return Buffer.concat([head, ...hashes.map((h) => Buffer.concat([guidBytes(owner), Buffer.from(h, "hex")]))]);
}
function efiTime(d: Date): Buffer {
  const b = Buffer.alloc(16);
  b.writeUInt16LE(d.getUTCFullYear(), 0);
  [d.getUTCMonth() + 1, d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()].forEach((v, i) => b.writeUInt8(v, 2 + i));
  return b;
}
const toSign = (time: Buffer, esl: Buffer) => { const a = Buffer.alloc(4); a.writeUInt32LE(ATTRIBUTES); return Buffer.concat([Buffer.from("dbx", "utf16le"), DB_VENDOR, a, time, esl]); };

/** The bytes of the DER element at `at`: its header length and its content's length. */
function der(b: Buffer, at: number): { head: number; len: number } {
  const n = b[at + 1] ?? no("the signature is cut off");
  if (n < 0x80) return { head: 2, len: n };
  const k = n & 0x7f;
  if (k < 1 || k > 3 || at + 2 + k > b.length) no("the signature is malformed");
  return { head: 2 + k, len: b.readUIntBE(at + 2, k) };
}
/** ContentInfo { OID signedData, [0] SignedData } to the bare SignedData the firmware reads, and back. */
const SIGNED_DATA = Buffer.from("06092a864886f70d010702", "hex");
function bare(p7: Buffer): Buffer {
  const o = der(p7, 0), at = o.head + SIGNED_DATA.length;
  if (p7[0] !== 0x30 || !p7.subarray(o.head, at).equals(SIGNED_DATA) || p7[at] !== 0xa0) no("openssl gave no PKCS#7 signature");
  return p7.subarray(at + der(p7, at).head);
}
const wrap = (tag: number, c: Buffer) => { const l = c.length; return Buffer.concat([Buffer.from(l < 0x80 ? [tag, l] : l < 0x100 ? [tag, 0x81, l] : l < 0x10000 ? [tag, 0x82, l >> 8, l & 0xff] : [tag, 0x83, l >> 16, (l >> 8) & 0xff, l & 0xff]), c]); };

function openssl<T>(files: Record<string, Buffer>, args: (p: (n: string) => string) => string[], then: (out: Buffer, ok: boolean, err: string) => T): T {
  const dir = mkdtempSync(join(tmpdir(), "purser-dbx-"));
  try {
    for (const [n, b] of Object.entries(files)) writeFileSync(join(dir, n), b, { mode: 0o600 });
    const r = spawnSync("openssl", args((n) => join(dir, n)), { maxBuffer: 1 << 20 });
    if (r.error) no("openssl did not start");
    return then(r.stdout, r.status === 0, r.stderr.toString("utf8"));
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

/** The signed update (dbx.auth). `key` and `cert` are paths: the KEK's private key is read by openssl alone. */
export function makeDbxUpdate(o: { hashes: readonly string[]; owner: string; at: Date; key: string; cert: string }): Buffer {
  const esl = signatureList(o.hashes, o.owner), time = efiTime(o.at);
  const p7 = openssl({ data: toSign(time, esl) }, (p) => ["cms", "-sign", "-binary", "-noattr", "-md", "sha256", "-signer", o.cert, "-inkey", o.key, "-outform", "DER", "-in", p("data")],
    (out, ok) => (ok ? out : no("openssl did not sign: the KEK's key and its certificate must belong together")));
  const sig = bare(p7), head = Buffer.alloc(24);
  head.writeUInt32LE(24 + sig.length, 0); head.writeUInt16LE(0x0200, 4); head.writeUInt16LE(0x0ef1, 6);
  CERT_PKCS7.copy(head, 8);
  return Buffer.concat([time, head, sig, esl]);
}

export interface DbxUpdate { at: string; owner: string; hashes: string[]; content: Buffer; time: Buffer; signature: Buffer }
/** The bytes read back; anything that is not exactly this layout, to the last byte, is refused. */
export function parseDbxUpdate(b: Buffer): DbxUpdate {
  if (b.length < 16 + 24 + LIST_HEADER + ENTRY) no("this file is cut off");
  const time = b.subarray(0, 16), len = b.readUInt32LE(16);
  if (b.readUInt16LE(20) !== 0x0200 || b.readUInt16LE(22) !== 0x0ef1 || !b.subarray(24, 40).equals(CERT_PKCS7)) no("this is not a signed update of a Secure Boot list");
  if (len < 24 + 16 || 16 + len + LIST_HEADER > b.length) no("this file is cut off");
  const signature = b.subarray(40, 16 + len), content = b.subarray(16 + len);
  const d = der(signature, 0);
  if (signature[0] !== 0x30 || d.head + d.len !== signature.length) no("the signature is malformed");
  if (!content.subarray(0, 16).equals(CERT_SHA256) || content.readUInt32LE(20) !== 0 || content.readUInt32LE(24) !== ENTRY) no("the list holds something else than SHA-256 digests");
  if (content.readUInt32LE(16) !== content.length || (content.length - LIST_HEADER) % ENTRY !== 0 || content.length === LIST_HEADER) no("the list is cut off, or something was added to it");
  const at = new Date(Date.UTC(time.readUInt16LE(0), time[2]! - 1, time[3]!, time[4]!, time[5]!, time[6]!));
  if (!Number.isFinite(at.getTime()) || !efiTime(at).equals(time)) no("the date is not one");
  const entries = Array.from({ length: (content.length - LIST_HEADER) / ENTRY }, (_, i) => content.subarray(LIST_HEADER + i * ENTRY, LIST_HEADER + (i + 1) * ENTRY));
  const g = entries[0]!.subarray(0, 16), r = (x: Buffer) => Buffer.from(x).reverse().toString("hex");
  if (entries.some((e) => !e.subarray(0, 16).equals(g))) no("the entries name different owners");
  return { at: at.toISOString().replace(".000Z", "Z"), owner: `${r(g.subarray(0, 4))}-${r(g.subarray(4, 6))}-${r(g.subarray(6, 8))}-${g.toString("hex", 8, 10)}-${g.toString("hex", 10)}`, hashes: entries.map((e) => e.toString("hex", 16)), content, time, signature };
}
/** Whether the KEK in this certificate file signed exactly these bytes. */
export function signedBy(u: DbxUpdate, cert: string): boolean {
  return openssl({ sig: wrap(0x30, Buffer.concat([SIGNED_DATA, wrap(0xa0, u.signature)])), data: toSign(u.time, u.content) },
    (p) => ["cms", "-verify", "-binary", "-inform", "DER", "-in", p("sig"), "-content", p("data"), "-certfile", cert, "-nointern", "-CAfile", cert, "-purpose", "any", "-no_check_time", "-out", p("out")], (_, ok) => ok);
}

/** What a person reads before enrolling: the names of the files it forbids, where they were given. Refused when it is not
 *  signed by this KEK or would forbid one of the files that must keep starting. */
export function readBack(b: Buffer, cert: string, known: readonly BootFile[], keep: readonly BootFile[]): string[] {
  const u = parseDbxUpdate(b);
  if (!signedBy(u, cert)) no("this KEK did not sign this file: do not enrol it");
  const systems = keep.filter((k) => versionsOf(k.bytes).security !== null);
  if (!systems.length) no("name the system that runs and the newest one (--keep) to see that they stay allowed");
  for (const k of keep) if (u.hashes.includes(peDigest(k.bytes))) no(`this file forbids ${k.name}, which must keep starting: do not enrol it`);
  const names = new Map(known.map((f) => [peDigest(f.bytes), `${f.name}, security version ${versionsOf(f.bytes).security ?? "unknown"}`]));
  return [
    `Signed by the owner's KEK on ${u.at.slice(0, 10)}. It is added to the firmware's forbidden list; nothing is taken off that list.`,
    ...u.hashes.map((h) => `never starts again: ${names.get(h) ?? "a file that was not given here"} (SHA-256 ${h})`),
    ...keep.map((k) => `keeps starting: ${k.name}`),
    "This cannot be undone from the running system: only a reset of the Secure Boot keys in the firmware setup empties the list.",
  ];
}
