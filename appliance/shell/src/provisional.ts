// The provisional second factor (December 2026: the owner has the ThinkPad's TPM, an iPhone and an M5Stack Cardputer;
// the Solo 2 arrives on 17 December). Until a FIDO2 security key is enrolled, Purser OS Settings takes the operator's
// PIN plus a TOTP code from the phone's authenticator instead of the key's touch, and fails closed everywhere else:
//
//   - every loosening and every outward action needs the PIN AND a fresh TOTP code (a code is used once: its time step
//     must be later than the last one accepted, so a code seen over a shoulder or replayed is refused);
//   - what is defined as needing the hardware key (KEY_ONLY: wiping keys, installing firmware, a duress PIN) is refused
//     while provisional, with or without a code;
//   - the first FIDO2 key is enrolled only at the local console (a virtual terminal, no SSH), with the PIN and a code;
//     enrolling it switches the TOTP fallback off for good (its sealed secret is deleted) and writes the event into the
//     hash-chained settings audit;
//   - the money path is untouched: approving a payment always needs the CFO's passkey (CLAUDE.md invariant 1); this
//     factor guards the machine's settings, never an approval.
//
// The TOTP secret is its own (not the boot TOTP's, which the splash shows at every boot): 20 random bytes, sealed with
// systemd-creds to this machine's TPM and host key, read only by settingsd (root). RFC 6238, SHA-1, 6 digits, 30 s,
// as every phone authenticator reads an otpauth:// URI (../../hardening/src/totp.ts).
import { createHash, timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { totp } from "../../hardening/src/totp.js";

export const PROVISIONAL_FILES = {
  /** The TOTP secret, sealed (systemd-creds encrypt --with-key=host+tpm2 --name=purser-settings-totp). */
  totpCred: "/etc/credstore.encrypted/purser-settings-totp.cred",
  /** The last accepted time step (replay protection). */
  totpLast: "/var/lib/purser/settings/totp-last.json",
  /** The settings audit: one JSON line per event, each naming the SHA-256 of the line before. */
  audit: "/var/lib/purser/settings/audit.jsonl",
} as const;
export const TOTP_CRED_NAME = "purser-settings-totp";
export const STEP_SECONDS = 30;
/** One step either side: a phone a little ahead or behind still works; nothing older. */
export const WINDOW = 1;

/** What needs the hardware key itself: refused while provisional, whatever code is given. */
/** What needs the hardware key itself: wiping keys, installing firmware or an image, a duress PIN set or cleared,
 *  restoring or applying a whole settings set, and sealing a secret. Refused while provisional, whatever code is given. */
export const KEY_ONLY: ReadonlySet<string> = new Set(["factory_reset", "firmware.install", "duress.set", "duress.clear", "update.install", "backup.restore", "bundle.apply", "secret.set"]);
/** Turning automatic security updates on allows installs, as update.install does: the hardware key itself, too. */
export const keyOnly = (subject: Record<string, unknown>): boolean => (typeof subject.action === "string" && KEY_ONLY.has(subject.action)) || (subject.setting === "updates.auto_security" && subject.to === true);

export type SecondFactor = "key" | "provisional" | "none";
/** Amber in the security panel while provisional; the text the shell shows. */
export const PROVISIONAL_BANNER = "PROVISIONAL: no security key";

export const TotpCode = z.string().regex(/^[0-9]{6}$/);

/** The request's TOTP code, taken off before the request is parsed strictly (settingsd and the shell's server). */
export function peelTotp(raw: unknown): { rest: unknown; totp: string | undefined; bad: boolean } {
  if (!raw || typeof raw !== "object" || Array.isArray(raw) || !Object.hasOwn(raw, "totp")) return { rest: raw, totp: undefined, bad: false };
  const { totp: code, ...rest } = raw as Record<string, unknown>;
  if (code === undefined || code === "") return { rest, totp: undefined, bad: false };
  const ok = TotpCode.safeParse(code);
  return { rest, totp: ok.success ? ok.data : undefined, bad: !ok.success };
}

export type TotpCheck = { ok: true; step: number } | { ok: false; code: "totp_required" | "totp_wrong" | "totp_replayed"; message: string };

/** RFC 6238 within ±WINDOW steps, constant-time, and only a step later than the last one accepted. */
export function checkTotp(secret: Uint8Array, code: string | undefined, nowMs: number, lastStep: number): TotpCheck {
  if (!code || !TotpCode.safeParse(code).success) return { ok: false, code: "totp_required", message: "While no security key is enrolled, the code from your phone's authenticator is needed too." };
  const now = Math.floor(nowMs / 1000 / STEP_SECONDS);
  let hit: number | null = null;
  for (let d = -WINDOW; d <= WINDOW; d++) {
    const want = Buffer.from(totp(secret, (now + d) * STEP_SECONDS));
    if (timingSafeEqual(want, Buffer.from(code)) && hit === null) hit = now + d;
  }
  if (hit === null) return { ok: false, code: "totp_wrong", message: "That code is not the authenticator's current one." };
  if (hit <= lastStep) return { ok: false, code: "totp_replayed", message: "That code was already used: wait for the next one." };
  return { ok: true, step: hit };
}

/** The console where the first key is enrolled: tty2, the operator's (tty1 is the kiosk's, never this). */
export const CONSOLE_VT = "tty2";
export const CONSOLE_DEVICE = "/dev/tty2";

/** What the machine says about tty2, read as data: the kernel's active VT (/sys/class/tty/tty0/active) and logind's
 *  session on it (show-seat seat0's ActiveSession, then that session's Type, TTY and Remote). */
export interface ConsoleState { activeVt: string | null; session: { type: string; tty: string; remote: boolean } | null }

export function readConsoleState(o: { sysRoot?: string; run: (cmd: string[]) => { status: number | null; stdout: string } }): ConsoleState {
  let activeVt: string | null;
  try { activeVt = readFileSync(join(o.sysRoot ?? "/sys", "class/tty/tty0/active"), "utf8").trim() || null; } catch { activeVt = null; }
  const id = o.run(["loginctl", "show-seat", "seat0", "-P", "ActiveSession"]).stdout.trim();
  if (!/^[A-Za-z0-9]{1,32}$/.test(id)) return { activeVt, session: null };
  const prop = (k: string) => o.run(["loginctl", "show-session", id, "-P", k]).stdout.trim();
  return { activeVt, session: { type: prop("Type"), tty: prop("TTY"), remote: prop("Remote") !== "no" } };
}

/** The first key is enrolled at tty2 only, and the check is tied to the input, not to whoever is in front:
 *  - tty2 is the active VT and logind's session there is a local tty session (not tty1, the kiosk; not remote);
 *  - the PIN and the code are read from /dev/tty2 itself, with echo off (settingsd's main), never from the caller;
 *  - the caller typed back the one-time word shown only on tty2's screen (`echoed`), so a caller somewhere else (SSH
 *    while the owner is logged in on tty2) cannot go on: they never see it. */
export function localConsole(o: { console: ConsoleState; env: Record<string, string | undefined>; echoed: boolean }): { ok: true } | { ok: false; reason: string } {
  if (o.env.SSH_CONNECTION || o.env.SSH_CLIENT || o.env.SSH_TTY) return { ok: false, reason: "this is an SSH session: the first security key is enrolled at the laptop's own console only" };
  if (o.console.activeVt !== CONSOLE_VT) return { ok: false, reason: `${CONSOLE_VT} is not the active console (${o.console.activeVt ?? "unknown"}): switch to it at the laptop (Ctrl+Alt+F2)` };
  const s = o.console.session;
  if (!s || s.type !== "tty" || s.tty !== CONSOLE_VT || s.remote) return { ok: false, reason: `logind's session in front is not a local tty session on ${CONSOLE_VT}` };
  if (!o.echoed) return { ok: false, reason: "the word shown on tty2 was not typed back: the caller is not at the laptop's console" };
  return { ok: true };
}

/** At most a few FIDO hybrid windows: not while one is open (120 s), and no more than 6 in an hour. */
export const BT_WINDOW_S = 120;
export const BT_MAX_PER_HOUR = 6;
export function btMayOpen(opens: readonly number[], nowMs: number): { ok: true } | { ok: false; reason: string } {
  const hour = opens.filter((t) => nowMs - t < 3_600_000);
  if (hour.some((t) => nowMs - t < BT_WINDOW_S * 1000)) return { ok: false, reason: "a Bluetooth window is already open" };
  if (hour.length >= BT_MAX_PER_HOUR) return { ok: false, reason: `${BT_MAX_PER_HOUR} Bluetooth windows in the last hour: wait` };
  return { ok: true };
}

// --- The settings audit: hash-chained, append-only ------------------------------------------------------------------
export const AUDIT_SCHEMA = "purser.settings-audit/v1";
const GENESIS = "0".repeat(64);
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
export const AuditEntry = z.strictObject({
  schema: z.literal(AUDIT_SCHEMA),
  seq: z.number().int().min(1),
  at: z.string().datetime(),
  event: z.string().regex(/^[a-z][a-z0-9_.]{1,60}$/),
  detail: z.record(z.string(), z.union([z.string().max(200), z.number(), z.boolean()])),
  prev_sha256: z.string().regex(/^[0-9a-f]{64}$/),
});
export type AuditEntry = z.infer<typeof AuditEntry>;

/** The next line, chained to `existing` (the file's current text). Never a PIN, a code or a secret in `detail`. */
export function auditLine(existing: string, event: string, detail: AuditEntry["detail"], now: Date): string {
  const lines = existing.split("\n").filter(Boolean);
  const prev = lines.length ? sha(lines[lines.length - 1]!) : GENESIS;
  return JSON.stringify(AuditEntry.parse({ schema: AUDIT_SCHEMA, seq: lines.length + 1, at: now.toISOString(), event, detail, prev_sha256: prev }));
}

export function verifySettingsAudit(text: string): { ok: true; count: number } | { ok: false; seq: number; reason: string } {
  let prev = GENESIS;
  const lines = text.split("\n").filter(Boolean);
  for (let i = 0; i < lines.length; i++) {
    let e: AuditEntry;
    try { e = AuditEntry.parse(JSON.parse(lines[i]!)); } catch { return { ok: false, seq: i + 1, reason: "the line does not parse" }; }
    if (e.seq !== i + 1) return { ok: false, seq: i + 1, reason: "out of sequence (a line was removed or moved)" };
    if (e.prev_sha256 !== prev) return { ok: false, seq: i + 1, reason: "the chain is broken (a line before it changed)" };
    prev = sha(lines[i]!);
  }
  return { ok: true, count: lines.length };
}
