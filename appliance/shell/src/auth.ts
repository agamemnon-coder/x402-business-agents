// The operator's authorization for a change that loosens Purser OS's security: something they know (the settings PIN,
// checked here against a scrypt record, with a lockout) AND something they have (a touch of their own FIDO2 security
// key: an assertion with user presence over a challenge bound to the exact change, verified against the public key
// enrolled at first boot). Neither alone is enough; neither is ever logged, stored in clear or shown.
//
// The challenge follows the money path's shape (CLAUDE.md invariant 1): SHA-256("purser-os/settings/v1" ||
// SHA-256(canonical change)). A touch given for one change cannot be replayed for another.
import { spawnSync } from "node:child_process";
import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { canonical } from "./settings.js";

export const SETTINGS_RP = "purser-os.settings";
export const CHALLENGE_DOMAIN = "purser-os/settings/v1";
export const PIN_RE = /^[0-9]{8,32}$/;

/** scrypt$N$r$p$salt$hash (base64). N 2^17 on the device; the tests pass a smaller N, which the record carries. */
export function hashPin(pin: string, N = 1 << 17): string {
  if (!PIN_RE.test(pin)) throw new Error("the settings PIN is 8 to 32 digits");
  const salt = randomBytes(16);
  const hash = scryptSync(pin, salt, 32, { N, r: 8, p: 1, maxmem: 256 * 1024 * 1024 });
  return `scrypt$${N}$8$1$${salt.toString("base64")}$${hash.toString("base64")}`;
}
export function verifyPin(record: string, pin: string): boolean {
  const m = /^scrypt\$(\d+)\$(\d+)\$(\d+)\$([A-Za-z0-9+/=]+)\$([A-Za-z0-9+/=]+)$/.exec(record.trim());
  if (!m || typeof pin !== "string" || pin.length > 64) return false;
  const want = Buffer.from(m[5]!, "base64");
  const got = scryptSync(pin, Buffer.from(m[4]!, "base64"), want.length, { N: Number(m[1]), r: Number(m[2]), p: Number(m[3]), maxmem: 256 * 1024 * 1024 });
  return got.length === want.length && timingSafeEqual(got, want);
}

/** The lockout: 5 wrong PINs lock for 15 minutes, each further lockout twice as long. Kept on the state partition. */
export const Lockout = z.object({ failures: z.number().int().min(0), lockouts: z.number().int().min(0), locked_until: z.number().int().min(0) }).strict();
export type Lockout = z.infer<typeof Lockout>;
export const MAX_TRIES = 5;
export function afterFailure(l: Lockout, now: number): Lockout {
  const failures = l.failures + 1;
  if (failures < MAX_TRIES) return { ...l, failures };
  const lockouts = l.lockouts + 1;
  return { failures: 0, lockouts, locked_until: now + 15 * 60_000 * 2 ** (lockouts - 1) };
}

/** The operator's enrolled security key (first boot: fido2-cred -M, then -V to its public key). Public data only. */
export const OperatorKey = z.object({ rp_id: z.literal(SETTINGS_RP), credential_id: z.string().regex(/^[A-Za-z0-9+/=]{16,512}$/), public_key_pem: z.string().startsWith("-----BEGIN PUBLIC KEY-----"), type: z.literal("es256") }).strict();
export type OperatorKey = z.infer<typeof OperatorKey>;

/** SHA-256(domain || SHA-256(canonical(change))): what the security key signs. */
export function challengeFor(change: unknown): Buffer {
  const inner = createHash("sha256").update(canonical(change)).digest();
  return createHash("sha256").update(CHALLENGE_DOMAIN).update(inner).digest();
}

/** A touch of the operator's key over this challenge: true only if an assertion with user presence verifies. */
export type Touch = (challenge: Buffer, key: OperatorKey) => { ok: true } | { ok: false; reason: string };

/**
 * libfido2's tools (fido2-tools): fido2-token -L finds the key; fido2-assert -G -t up=true asks for the touch (input:
 * client data hash, rp id, credential id; output: client data hash, rp id, authenticator data, signature, as
 * fido2-assert(1) lists them); fido2-assert -V -p checks that output against the enrolled public key with the user
 * present flag set. The decision is that verification, never the first program's exit code alone.
 */
export const fidoTouch: Touch = (challenge, key) => {
  const list = spawnSync("fido2-token", ["-L"], { encoding: "utf8", timeout: 10_000 });
  const device = /^(\/dev\/hidraw\d+):/m.exec(list.stdout ?? "")?.[1];
  if (!device) return { ok: false, reason: "no FIDO2 security key is plugged in" };
  const input = `${challenge.toString("base64")}\n${key.rp_id}\n${key.credential_id}\n`;
  const got = spawnSync("fido2-assert", ["-G", "-t", "up=true", device], { input, encoding: "utf8", timeout: 35_000 });
  if (got.status !== 0 || !got.stdout) return { ok: false, reason: "the security key was not touched (or refused)" };
  const lines = got.stdout.split("\n");
  if (lines[0] !== challenge.toString("base64") || lines[1] !== key.rp_id) return { ok: false, reason: "the key answered another request" };
  const dir = mkdtempSync(join(tmpdir(), "purser-touch-"));
  try {
    writeFileSync(join(dir, "key.pem"), key.public_key_pem, { mode: 0o600 });
    const v = spawnSync("fido2-assert", ["-V", "-p", join(dir, "key.pem"), "es256"], { input: lines.slice(0, 4).join("\n") + "\n", encoding: "utf8", timeout: 10_000 });
    return v.status === 0 ? { ok: true } : { ok: false, reason: "the assertion did not verify with the enrolled key" };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
};

export const readText = (p: string): string | null => { try { return readFileSync(p, "utf8"); } catch { return null; } };

/**
 * First boot (purser-firstboot, step 3): enrol the operator's FIDO2 key for Settings. fido2-cred -M makes a
 * non-resident ES256 credential for rp purser-os.settings (one touch); fido2-cred -V checks that answer and writes its
 * public key. Only public data is kept: the credential id and the public key.
 */
export function enrolKey(): OperatorKey {
  const list = spawnSync("fido2-token", ["-L"], { encoding: "utf8", timeout: 10_000 });
  const device = /^(\/dev\/hidraw\d+):/m.exec(list.stdout ?? "")?.[1];
  if (!device) throw new Error("no FIDO2 security key is plugged in");
  const input = `${randomBytes(32).toString("base64")}\n${SETTINGS_RP}\noperator\n${randomBytes(16).toString("base64")}\n`;
  const made = spawnSync("fido2-cred", ["-M", device, "es256"], { input, encoding: "utf8", timeout: 60_000 });
  if (made.status !== 0 || !made.stdout) throw new Error("the security key did not make a credential (was it touched?)");
  const dir = mkdtempSync(join(tmpdir(), "purser-enrol-"));
  try {
    const v = spawnSync("fido2-cred", ["-V", "-o", join(dir, "key.pem"), "es256"], { input: made.stdout, encoding: "utf8", timeout: 10_000 });
    if (v.status !== 0) throw new Error("the new credential did not verify");
    return OperatorKey.parse({ rp_id: SETTINGS_RP, credential_id: made.stdout.split("\n")[4]!.trim(), public_key_pem: readFileSync(join(dir, "key.pem"), "utf8"), type: "es256" });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
