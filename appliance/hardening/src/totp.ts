// Anti-evil-maid at boot: a TOTP code from a secret only the TPM can give back, and only when the measured boot state
// (the PCRs) is exactly what it was at enrolment. The scheme of tpm2-totp (https://github.com/tpm2-software/tpm2-totp,
// after Matthew Garrett's tpmtotp) and Heads (https://osresearch.net/Keys/#tpm-totp): the owner enrols the secret once
// in an authenticator app; at every boot, before typing the disk PIN, they compare the code on the splash with the app.
// Same code: the firmware, its settings and Secure Boot's keys are as they were. No code (the TPM refuses to unseal) or
// a different code: something below the OS changed: do not type the PIN.
//
// tpm2-totp is not packaged in Fedora 45 (packages.fedoraproject.org has tpm2-tools, not tpm2-totp), so Purser OS does
// the same with tpm2-tools: a 20-byte secret in a TPM NV index whose read policy is TPM2_PolicyPCR over the chosen PCRs
// (appliance/hardening/mkosi.extra/usr/libexec/purser/purser-totp-enrol, purser-totp-show). This module is the
// reference for the two scripts: the TOTP (RFC 6238 over RFC 4226, HMAC-SHA-1, 30 s, 6 digits, as authenticator apps
// default to), the otpauth:// URI, which PCRs are allowed, and the exact policy digest the TPM will hold.
import { createHmac } from "node:crypto";

/** The NV index of the TOTP secret (owner range, TCG "Registry of Reserved TPM 2.0 Handles": 0x01800000-0x01BFFFFF). */
export const TOTP_NV_INDEX = 0x018094af; // tpm2-totp's own default index, so either tool can read the other's layout
export const TOTP_SECRET_BYTES = 20;
/** Firmware code (0), option ROMs (2) and the Secure Boot policy (7): the evil maid's targets below the OS. */
export const DEFAULT_PCRS = [0, 2, 7] as const;
/** Allowed: the firmware's own PCRs only. 8+ are OS-defined (11 changes with every update, 10 is IMA, 15 the disk). */
export const ALLOWED_PCRS = [0, 1, 2, 3, 4, 5, 6, 7] as const;

export function base32(bytes: Uint8Array): string {
  const A = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = 0, value = 0, out = "";
  for (const b of bytes) { value = (value << 8) | b; bits += 8; while (bits >= 5) { out += A[(value >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits > 0) out += A[(value << (5 - bits)) & 31];
  return out;
}

/** RFC 4226 HOTP (dynamic truncation), then RFC 6238's counter: floor(unix time / step). */
export function totp(secret: Uint8Array, unixSeconds: number, o: { step?: number; digits?: number; algorithm?: "sha1" | "sha256" | "sha512" } = {}): string {
  const step = o.step ?? 30, digits = o.digits ?? 6;
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(unixSeconds / step)));
  const mac = createHmac(o.algorithm ?? "sha1", secret).update(counter).digest();
  const off = mac[mac.length - 1]! & 0x0f;
  const bin = ((mac[off]! & 0x7f) << 24) | (mac[off + 1]! << 16) | (mac[off + 2]! << 8) | mac[off + 3]!;
  return String(bin % 10 ** digits).padStart(digits, "0");
}

export function otpauthUri(secret: Uint8Array, label = "Purser OS boot", issuer = "Purser Security"): string {
  return `otpauth://totp/${encodeURIComponent(`${issuer}:${label}`)}?secret=${base32(secret)}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;
}

export type PcrCheck = { ok: true; pcrs: number[]; warnings: string[] } | { ok: false; reason: string };

/** The PCR set the enrolment script accepts: firmware PCRs only, always 0 and 7, sorted and unique. */
export function checkPcrs(list: string): PcrCheck {
  if (!/^\d{1,2}(,\d{1,2})*$/.test(list)) return { ok: false, reason: "PCRs are numbers separated by commas, e.g. 0,2,7" };
  const pcrs = [...new Set(list.split(",").map(Number))].sort((a, b) => a - b);
  const bad = pcrs.filter((p) => !(ALLOWED_PCRS as readonly number[]).includes(p));
  if (bad.length) return { ok: false, reason: `PCR ${bad.join(", ")} is not a firmware PCR (0-7): it changes with the OS and would hide nothing or break every boot` };
  if (!pcrs.includes(0) || !pcrs.includes(7)) return { ok: false, reason: "PCR 0 (firmware code) and PCR 7 (Secure Boot policy) are always included" };
  const warnings: string[] = [];
  if (pcrs.includes(4)) warnings.push("PCR 4 measures the boot loader and the UKI: every update needs a new enrolment");
  if (pcrs.includes(1)) warnings.push("PCR 1 measures firmware settings; some firmware also measures changing data there (memory configuration)");
  return { ok: true, pcrs, warnings };
}

/** The TPM2_PolicyPCR digest the NV index holds as its authPolicy (src/attest/tpm2.ts, shared with attestation). */
export { pcrSelection, policyPcrDigest } from "../../../src/attest/tpm2.js";

/** What tpm2_pcrread prints for the SHA-256 bank ("  0 : 0x<hex>"), as a map. */
export function parsePcrRead(text: string): Map<number, Buffer> {
  const m = new Map<number, Buffer>();
  let inSha256 = false;
  for (const line of text.split("\n")) {
    if (/^\s*sha256:\s*$/.test(line)) { inSha256 = true; continue; }
    if (/^\s*sha\d+:\s*$/.test(line)) { inSha256 = false; continue; }
    const r = /^\s*(\d+)\s*:\s*0x([0-9A-Fa-f]{64})\s*$/.exec(line);
    if (inSha256 && r) m.set(Number(r[1]), Buffer.from(r[2]!, "hex"));
  }
  return m;
}

/** The text the boot splash shows (purser.script, "purser-totp:"): six digits split 3 + 3 for reading aloud. */
export const splashText = (code: string) => `purser-totp:${code.slice(0, 3)} ${code.slice(3)}`;
