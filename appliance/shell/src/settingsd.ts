// purser-settingsd: the one privileged part of the Purser OS shell. Root, socket-activated on /run/purser/settingsd.sock
// (group purser-shell, 0660), no network (PrivateNetwork=yes), its writes confined to the configuration it owns
// (ReadWritePaths in purser-settingsd.service). The web-facing shell (server.ts, user purser-shell, no network, no
// writes) can only ask it, one strict JSON request per connection; this process decides everything again itself:
//   - read:   what the screens show, read-only (purser-status, N2's state and log, the slots, the keys, the journal,
//             the firewall and its live sets, the time, USB devices, Wi-Fi networks, the recovery slot);
//   - change: one setting. Tightening is applied at once. Loosening needs the operator's settings PIN (scrypt, 5 tries
//             then a lockout that doubles) AND a touch of the operator's enrolled FIDO2 key over this exact change
//             (auth.ts). Every change, and every refusal, is logged to the journal (PURSER_SETTINGS_EVENT=), never the PIN;
//   - action: allow one blocked USB device until it is unplugged (loosen), forget a Wi-Fi network (tighten), check for
//             an update now (read-only), factory reset (PIN + key + the machine's name typed).
// Provisional (provisional.ts): until the first FIDO2 key is enrolled, a fresh TOTP code from the owner's phone takes
// the touch's place for loosening, never for KEY_ONLY actions; the first key then switches that fallback off for good.
// `purser-settingsd --apply` (purser-settings-apply.service, every boot) renders every file from the settings again, so
// an edit by hand in /etc does not survive a reboot and a missing settings file means the strict defaults.
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, renameSync, writeSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { isatty } from "node:tty";
import { dirname, join } from "node:path";
import { z } from "zod";
import { afterFailure, challengeFor, enrolKey, fidoTouch, hashPin, Lockout, MAX_TRIES, OperatorKey, readText, verifyPin, type Touch } from "./auth.js";
import { POLICIES, RULES, SETS } from "./firewall.js";
import { ROLE_FILES } from "./admin.js";
import { collect, guardPass, STATE, type GuardEnv } from "./guard.js";
import { ETC_STATE, etcDrift, etcFinding, type EtcState, ownFiles, parseEtcState, takeOwn } from "./etcBaseline.js";
import { keepSealed, tpmSeal } from "./eventSeal.js";
import { commands, defaults, DEFS, propose, render, Settings, type Direction } from "./settings.js";
import { v2, V2_ACTIONS, V2_READS } from "./v2.js";
import { HPATHS } from "../../hardening/src/settings.js";
import { hardening, HARDENING_ACTIONS, HARDENING_READS } from "../../hardening/src/service.js";
import { otpauthUri } from "../../hardening/src/totp.js";
import { auditLine, BT_WINDOW_S, btMayOpen, checkTotp, CONSOLE_DEVICE, type ConsoleState, keyOnly, localConsole, readConsoleState, peelTotp, PROVISIONAL_BANNER, PROVISIONAL_FILES, TOTP_CRED_NAME, type SecondFactor } from "./provisional.js";
import { deviceDisplay, giveBack, type SecureScreen, secureScreen } from "./secureScreen.js";

export const SOCKET = "/run/purser/settingsd.sock";
export const FILES = {
  settings: "/etc/purser/settings/settings.json",
  pin: "/etc/purser/settings/operator-pin",
  key: "/etc/purser/settings/operator-key.json",
  lockout: "/var/lib/purser/settings/lockout.json",
  keyHost: "/etc/purser/pq-key-host.json",
} as const;

const READS = ["status", "notary", "updates", "keys", "activity", "firewall", "time", "usb", "wifi", "recovery", "settings", "selftest", ...V2_READS, ...HARDENING_READS] as const;
const ActionRequest = z.discriminatedUnion("action", [
  z.object({ op: z.literal("action"), action: z.literal("usb.allow_once"), device: z.number().int().min(1).max(1_000_000), pin: z.string().max(64).optional() }).strict(),
  z.object({ op: z.literal("action"), action: z.literal("wifi.forget"), network: z.string().regex(/^[A-Za-z0-9=._ -]{1,96}\.(psk|open|8021x)$/) }).strict(),
  z.object({ op: z.literal("action"), action: z.literal("update.check") }).strict(),
  // The iPhone's passkey in the kiosk (profile phone-passkey): a Bluetooth LE window for FIDO hybrid only, 120 s at most.
  z.object({ op: z.literal("action"), action: z.literal("bluetooth.hybrid"), state: z.enum(["open", "close"]), pin: z.string().max(64).optional() }).strict(),
  z.object({ op: z.literal("action"), action: z.literal("factory_reset"), pin: z.string().max(64).optional(), confirm: z.string().max(64) }).strict(),
  ...V2_ACTIONS,
  ...HARDENING_ACTIONS,
]);
/** Every action settingsd knows (the "every button maps to a real call" test holds the UI to this list). */
export const ACTIONS = ActionRequest.options.map((o) => o.shape.action.value);
export { READS };
export const Request = z.union([
  z.object({ op: z.literal("read"), what: z.enum(READS) }).strict(),
  z.object({ op: z.literal("change"), key: z.string().max(64), value: z.unknown(), pin: z.string().max(64).optional() }).strict(),
  ActionRequest,
]);
export type Request = z.infer<typeof Request>;
export type Reply = { ok: true; [k: string]: unknown } | { ok: false; code: string; message: string; [k: string]: unknown };

export interface Run { status: number | null; stdout: string; stderr: string }
export interface Env {
  /** A prefix for every path (tests write under a temporary root; "" on the device). */
  root: string;
  run: (cmd: string[], input?: string) => Run;
  /** The provisional TOTP secret, unsealed (null when none). Default: systemd-creds decrypt of its credential. */
  totpSecret?: () => Uint8Array | null;
  touch: Touch;
  /** P06-026: where the PIN is typed. Set on the device: a request that carries a PIN or a code is then refused (it went
   *  through the web shell), and a loosening is asked here. Not set: the caller gives the PIN (the tests, the console). */
  secure?: SecureScreen;
  now: () => number;
  log: (event: Record<string, unknown>) => void;
  hostname: () => string;
}

export const deviceEnv = (): Env => ({
  root: "",
  run: (cmd, input) => { const r = spawnSync(cmd[0]!, cmd.slice(1), { input, encoding: "utf8", timeout: 20_000, maxBuffer: 4 << 20 }); return { status: r.status, stdout: r.stdout ?? "", stderr: r.stderr ?? "" }; },
  touch: fidoTouch,
  now: () => Date.now(),
  log: (e) => process.stdout.write(`PURSER_SETTINGS_EVENT=${JSON.stringify(e)}\n`),
  hostname: () => readText("/etc/hostname")?.trim() || "purser-security",
  secure: secureScreen(deviceDisplay()),
});

const fail = (code: string, message: string, extra: Record<string, unknown> = {}): Reply => ({ ok: false, code, message, ...extra });

/**
 * P06-031: every file the settings decide, compared with what settingsd's render() writes for the settings.json on
 * disk: content, mode, and presence (a file render() removes must be absent). The paths that differ, sorted; null when
 * settings.json is missing or unreadable (unknown, not clean).
 */
export function configDrift(root: string): string[] | null {
  let settings: Settings;
  try {
    const r = Settings.safeParse(JSON.parse(readFileSync(join(root, "/etc/purser/settings/settings.json"), "utf8")));
    if (!r.success) return null;
    settings = r.data;
  } catch { return null; }
  const out: string[] = [];
  for (const f of render(settings)) {
    const at = join(root, f.path);
    let text: string | null = null, mode = 0;
    try { text = readFileSync(at, "utf8"); mode = statSync(at).mode & 0o777; } catch { /* absent */ }
    if (f.content === null ? text !== null : text !== f.content || mode !== f.mode) out.push(f.path);
  }
  return out.sort();
}

/** P06-031: /etc against the running image, once a minute; what it saw is kept for the next pass. Unknown is said, never "clean". */
export function etcPass(root: string, log: (e: object) => void): ReturnType<typeof etcFinding> {
  const read = (p: string) => { try { return readFileSync(join(root, p), "utf8"); } catch { return null; } };
  const image = /^IMAGE_VERSION="?([0-9A-Za-z._-]{1,80})"?$/m.exec(read("/usr/lib/os-release") ?? "")?.[1] ?? "";
  const r = etcDrift(root, image, managedFiles(), parseEtcState(read(ETC_STATE)));
  if (!r) { log({ event: "guard.etc_unknown", why: "/etc could not be compared with the image" }); return null; }
  keepEtc(root, r.state);
  return etcFinding(r);
}
function keepEtc(root: string, state: EtcState): void {
  const f = join(root, ETC_STATE);
  mkdirSync(dirname(f), { recursive: true });
  writeFileSync(`${f}.part`, JSON.stringify(state), { mode: 0o600 });
  renameSync(`${f}.part`, f);
}
/** A change made in Settings is no finding "outside Settings": what it wrote is taken as seen. Before the guard's first look there is nothing to keep. */
function noted(root: string, raw: unknown, handle: (raw: unknown) => Reply): Reply {
  if ((raw as { op?: unknown } | null)?.op === "read") return handle(raw);
  const before = ownFiles(root), r = handle(raw);
  try {
    const kept = r.ok ? parseEtcState(readText(join(root, ETC_STATE))) : null;
    if (kept) keepEtc(root, takeOwn(root, before, kept));
  } catch { /* the guard then tells of it: a line too many, never one too few */ }
  return r;
}
/** Every file Settings may write, whatever it is set to now: those have their own check (configDrift). */
const managedFiles = (): string[] => [...render(defaults()).map((f) => f.path), ...Object.values(HPATHS)].filter((p) => p.startsWith("/etc/"));

export function settingsd(env: Env) {
  const p = (path: string) => join(env.root, path);
  const write = (path: string, content: string | null, mode: number) => {
    const f = p(path);
    if (content === null) { rmSync(f, { force: true }); return; }
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(`${f}.part`, content, { mode });
    chmodSync(`${f}.part`, mode);
    renameSync(`${f}.part`, f);
  };
  const cloudHostFromKeyHost = (): string => {
    try { return String((JSON.parse(readText(p(FILES.keyHost)) ?? "{}") as { relyingParties?: { rpId?: string }[] }).relyingParties?.[0]?.rpId ?? ""); } catch { return ""; }
  };
  const load = (): Settings => {
    const text = readText(p(FILES.settings));
    if (text !== null) {
      const parsed = Settings.safeParse((() => { try { return JSON.parse(text) as unknown; } catch { return null; } })());
      if (parsed.success) return parsed.data;
      env.log({ event: "settings.unreadable", action: "strict defaults used" });
    }
    return defaults(cloudHostFromKeyHost());
  };
  const save = (s: Settings) => write(FILES.settings, `${JSON.stringify(s, null, 2)}\n`, 0o644);
  const applyFiles = (s: Settings) => { for (const f of render(s)) write(f.path, f.content, f.mode); };
  const lockout = (): Lockout => { const r = Lockout.safeParse((() => { try { return JSON.parse(readText(p(FILES.lockout)) ?? "") as unknown; } catch { return null; } })()); return r.success ? r.data : { failures: 0, lockouts: 0, locked_until: 0 }; };
  const enrolled = () => existsSync(p(FILES.pin)) && OperatorKey.safeParse((() => { try { return JSON.parse(readText(p(FILES.key)) ?? "") as unknown; } catch { return null; } })()).success;

  /** key: PIN + FIDO2 key (the design); provisional: PIN + the phone's TOTP, until the first key; none: refuse. */
  const secondFactor = (): SecondFactor => enrolled() ? "key" : existsSync(p(FILES.pin)) && existsSync(p(PROVISIONAL_FILES.totpCred)) ? "provisional" : "none";
  const totpSecret = env.totpSecret ?? (() => {
    const r = env.run(["systemd-creds", "decrypt", `--name=${TOTP_CRED_NAME}`, p(PROVISIONAL_FILES.totpCred), "-"]);
    const hex = r.status === 0 ? r.stdout.trim() : "";
    return /^[0-9a-f]{40}$/.test(hex) ? Buffer.from(hex, "hex") : null;
  });
  const lastStep = (): number => { const r = z.object({ step: z.number().int().min(0) }).safeParse((() => { try { return JSON.parse(readText(p(PROVISIONAL_FILES.totpLast)) ?? "") as unknown; } catch { return null; } })()); return r.success ? r.data.step : 0; };
  const audit = (event: string, detail: Record<string, string | number | boolean>) => {
    const f = p(PROVISIONAL_FILES.audit);
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(f, `${auditLine(readText(f) ?? "", event, detail, new Date(env.now()))}\n`, { flag: "a", mode: 0o600 });
  };
  /** The request's TOTP code (handle() takes it off the request before parsing it strictly), for authorize only. */
  let requestTotp: string | undefined;
  /** The person asked for the secure screen (the page's "Go to the secure screen"), and that screen while it is open. */
  let onScreen = false, screen: ((line?: string) => void) | undefined;
  /** The PIN (and the code) from the secure screen; a reply when it is not asked yet, or nobody answered. */
  function fromScreen(subject: Record<string, unknown>, role: "operator" | "auditor", code: boolean): { pin: string } | Reply {
    if (!onScreen) return fail("pin_required", "This change loosens security: confirm it on the secure screen.", { secure_screen: true, ...(code ? { second_factor: "totp" } : {}) });
    const a = env.secure!({ subject, who: role, code });
    if (!a.ok) { env.log({ event: "settings.refused", reason: "secure_screen", subject }); return fail("not_confirmed", a.reason, { why: a.why }); }
    screen = a.close;
    if (code) requestTotp = a.code;
    return { pin: a.pin };
  }
  /** PIN, then the provisional code, for the operator while no key is enrolled. Same lockout as the PIN. */
  function authorizeProvisional(subject: Record<string, unknown>, pin: string | undefined): Reply | null {
    if (keyOnly(subject)) { env.log({ event: "settings.refused", reason: "needs_security_key", subject }); return fail("needs_security_key", "This needs a security key, which is not enrolled yet (provisional): it stays refused until one is."); }
    const l = lockout();
    if (l.locked_until > env.now()) return fail("locked", "Too many wrong PINs or codes: locked for now.", { until: new Date(l.locked_until).toISOString() });
    if (env.secure) { const s = fromScreen(subject, "operator", true); if ("ok" in s) return s; pin = s.pin; }
    if (!pin) return fail("pin_required", "This change loosens security: the operator's PIN and the code from the phone's authenticator are needed (no security key yet).", { second_factor: "totp" });
    if (!requestTotp) { env.log({ event: "settings.refused", reason: "totp_required", subject }); return fail("totp_required", "While no security key is enrolled, the code from your phone's authenticator is needed too.", { second_factor: "totp" }); }
    const bad = (reason: string) => {
      const next = afterFailure(l, env.now());
      write(FILES.lockout, JSON.stringify(next), 0o600);
      env.log({ event: "settings.refused", reason, subject });
      return next.locked_until > env.now() ? fail("locked", "Too many wrong PINs or codes: locked for now.", { until: new Date(next.locked_until).toISOString() }) : null;
    };
    if (!verifyPin(readText(p(FILES.pin)) ?? "", pin)) return bad("pin_wrong") ?? fail("pin_wrong", "Wrong PIN.", { tries_left: MAX_TRIES - afterFailure(l, env.now()).failures });
    const secret = totpSecret();
    if (!secret) { env.log({ event: "settings.refused", reason: "totp_unreadable", subject }); return fail("totp_unavailable", "The provisional code's secret could not be unsealed: loosening is refused."); }
    const t = checkTotp(secret, requestTotp, env.now(), lastStep());
    if (!t.ok && t.code === "totp_replayed") { env.log({ event: "settings.refused", reason: "totp_replayed", subject }); return fail(t.code, t.message); }
    if (!t.ok) return bad(t.code) ?? fail(t.code, t.message);
    write(PROVISIONAL_FILES.totpLast, JSON.stringify({ step: t.step }), 0o600);
    write(FILES.lockout, JSON.stringify({ ...l, failures: 0 }), 0o600);
    env.log({ event: "settings.authorized", via: "pin+totp", provisional: true, subject });
    return null;
  }

  const enrolledAs = (role: "operator" | "auditor") => role === "operator" ? enrolled() : existsSync(p(ROLE_FILES.auditor.pin)) && OperatorKey.safeParse((() => { try { return JSON.parse(readText(p(ROLE_FILES.auditor.key)) ?? "") as unknown; } catch { return null; } })()).success;

  /** PIN, then the key's touch over `subject`, with this role's own credential. Both, or nothing. */
  function authorize(subject: Record<string, unknown>, pin: string | undefined, role: "operator" | "auditor" = "operator"): Reply | null {
    if (role === "operator" && secondFactor() === "provisional") return authorizeProvisional(subject, pin);
    if (!enrolledAs(role)) return fail("not_enrolled", role === "operator" ? "No operator PIN and security key are enrolled (purser-firstboot, step 3): loosening is refused." : "No auditor PIN and key are enrolled (run0 /usr/libexec/purser/purser-settingsd --enrol-role auditor).");
    const files = ROLE_FILES[role];
    if (role !== "operator") subject = { ...subject, role }; // the operator's challenges are unchanged from v1
    const l = lockout();
    if (l.locked_until > env.now()) return fail("locked", "Too many wrong PINs: locked for now.", { until: new Date(l.locked_until).toISOString() });
    if (env.secure) { const s = fromScreen(subject, role, false); if ("ok" in s) return s; pin = s.pin; }
    if (!pin) return fail("pin_required", "This change loosens security: the operator's PIN and security key are needed.");
    if (!verifyPin(readText(p(files.pin)) ?? "", pin)) {
      const next = afterFailure(l, env.now());
      write(FILES.lockout, JSON.stringify(next), 0o600);
      env.log({ event: "settings.refused", reason: "pin_wrong", subject });
      return next.locked_until > env.now()
        ? fail("locked", "Too many wrong PINs: locked for now.", { until: new Date(next.locked_until).toISOString() })
        : fail("pin_wrong", "Wrong PIN.", { tries_left: MAX_TRIES - next.failures });
    }
    write(FILES.lockout, JSON.stringify({ ...l, failures: 0 }), 0o600);
    const key = OperatorKey.parse(JSON.parse(readText(p(files.key)) ?? ""));
    const t = env.touch(challengeFor(subject), key);
    if (!t.ok) { env.log({ event: "settings.refused", reason: "key_not_touched", detail: t.reason, subject }); return fail("key_not_touched", t.reason); }
    return null;
  }

  function change(key: string, value: unknown, pin?: string): Reply {
    const d = DEFS.find((x) => x.key === key);
    if (!d) return fail("unknown_setting", `No setting ${key}.`);
    let c;
    try { c = propose(load(), key, value); } catch { return fail("bad_value", `Not a value for ${key}.`); }
    if (c.direction === "same") return { ok: true, direction: "same" as Direction, applied: false };
    if (c.direction === "loosen") {
      const refused = authorize({ setting: key, from: c.from, to: c.to }, pin);
      if (refused) return refused;
    }
    applyFiles(c.next);
    save(c.next);
    const ran = commands(key, c.next).map((cmd) => ({ cmd: cmd.join(" "), status: env.run(cmd).status }));
    env.log({ event: "settings.changed", setting: key, from: c.from, to: c.to, direction: c.direction, authorized: c.direction === "loosen" ? "pin+key" : "tightening", effect: d.effect });
    return { ok: true, direction: c.direction, applied: true, effect: d.effect, writes: d.writes, ran };
  }

  function action(r: Extract<Request, { action: "usb.allow_once" | "wifi.forget" | "update.check" | "factory_reset" }>): Reply {
    switch (r.action) {
      case "usb.allow_once": {
        if (existsSync(p("/etc/purser/lockdown.conf"))) return fail("lockdown", "Lockdown Mode is on: no new USB device is allowed.");
        const refused = authorize({ action: "usb.allow_once", device: r.device }, r.pin);
        if (refused) return refused;
        // Not permanent: usbguard allow-device without -p; the device is blocked again when it is unplugged.
        const res = env.run(["usbguard", "allow-device", String(r.device)]);
        env.log({ event: "settings.changed", action: "usb.allow_once", device: r.device, direction: "loosen", authorized: "pin+key", status: res.status });
        return res.status === 0 ? { ok: true, direction: "loosen" } : fail("failed", "usbguard did not allow the device.");
      }
      case "wifi.forget": {
        const file = join("/var/lib/iwd", r.network);
        rmSync(p(file), { force: true });
        env.log({ event: "settings.changed", action: "wifi.forget", network: r.network, direction: "tighten" });
        return { ok: true, direction: "tighten" };
      }
      case "update.check": {
        const res = env.run(["systemctl", "start", "--no-block", "purser-update-check.service"]);
        return res.status === 0 ? { ok: true, started: true } : fail("failed", "The update check could not start.");
      }
      case "factory_reset": {
        if (r.confirm !== env.hostname()) return fail("confirm_mismatch", "Type the machine's name exactly to confirm.");
        const refused = authorize({ action: "factory_reset", confirm: r.confirm }, r.pin);
        if (refused) return refused;
        env.log({ event: "settings.factory_reset", direction: "loosen", authorized: "pin+key+typed" });
        // systemd >= 258: factory-reset.target sets FactoryResetRequest; at the next boot systemd-repart in the initrd
        // erases the partitions marked FactoryReset=yes (the encrypted state partition, repart.d/40-root.conf).
        const a = env.run(["systemctl", "start", "factory-reset.target"]);
        if (a.status !== 0) return fail("failed", "The factory reset could not be requested.");
        env.run(["systemctl", "--no-block", "reboot"]);
        return { ok: true, rebooting: true };
      }
    }
  }

  function read(what: Exclude<(typeof READS)[number], (typeof V2_READS)[number] | (typeof HARDENING_READS)[number]>): Reply {
    const sh = (cmd: string[]) => env.run(cmd);
    const json = (path: string) => { try { return JSON.parse(readText(p(path)) ?? "") as unknown; } catch { return null; } };
    switch (what) {
      case "status": {
        const r = sh(["/usr/bin/purser-status", "--json"]);
        let status: Record<string, string> = {};
        try { status = z.record(z.string(), z.string()).parse(JSON.parse(r.stdout)); } catch { /* shown as unknown */ }
        const sentinel = z.object({ score: z.number().min(0).max(100), at: z.string().max(40) }).strict().safeParse(json("/var/lib/purser/sentinel/score.json"));
        const egress = z.object({ host: z.string(), last_ok: z.string(), last_refused: z.string(), refused: z.number() }).safeParse(json("/run/purser-egress/state.json"));
        return { ok: true, status, second_factor: secondFactor(), ...(secondFactor() === "provisional" ? { banner: PROVISIONAL_BANNER } : {}), sentinel: sentinel.success ? sentinel.data : null, egress: egress.success ? egress.data : null };
      }
      case "notary": {
        const active = sh(["systemctl", "show", "-P", "ActiveState", "purser-notary-n2.service"]).stdout.trim() || "unknown";
        const link = z.object({ state: z.string(), since: z.string(), hub: z.string(), hub_key_id: z.string(), served: z.number(), last_error: z.string().optional() }).safeParse(json("/run/purser-notary/link.json"));
        const sealed = z.object({ key_id: z.string(), sealed_at: z.string(), binding: z.string() }).passthrough().safeParse(json("/var/lib/purser/notary-n2-sealed.json"));
        const Line = z.object({ type: z.literal("notarized"), company: z.string().max(80), terms_sha256: z.string().regex(/^[0-9a-f]{64}$/), request_id: z.string().max(80), cosignature: z.object({ notarized_at: z.string().max(40), key_id: z.string().max(40) }).passthrough() }).passthrough();
        const lines = (readText(p("/var/lib/purser/notary/notarized.jsonl")) ?? "").split("\n").filter(Boolean).slice(-8).reverse();
        const recent = lines.map((l) => { try { const x = Line.parse(JSON.parse(l)); return { at: x.cosignature.notarized_at, company: x.company, request_id: x.request_id, terms_sha256: x.terms_sha256, key_id: x.cosignature.key_id }; } catch { return null; } }).filter(Boolean);
        return { ok: true, service: active, link: link.success ? link.data : null, key: sealed.success ? { key_id: sealed.data.key_id, sealed_at: sealed.data.sealed_at, binding: sealed.data.binding } : null, recent };
      }
      case "updates": {
        const osr = readText(p("/usr/lib/os-release")) ?? "";
        const current = /^IMAGE_VERSION=(.*)$/m.exec(osr)?.[1]?.replace(/"/g, "") ?? "";
        let ukis: { version: string; tries: string; installed: string }[] = [];
        try {
          ukis = readdirSync(p("/efi/EFI/Linux")).map((f) => /^purser-appliance_([0-9.]+?)(?:\+(\d+)(?:-(\d+))?)?\.efi$/.exec(f)).filter((m): m is RegExpExecArray => !!m)
            .map((m) => ({ version: m[1]!, tries: m[2] === undefined ? "blessed" : `on trial: ${m[2]} left${m[3] ? `, ${m[3]} failed` : ""}`, installed: statSync(p(join("/efi/EFI/Linux", m[0]))).mtime.toISOString().replace(/\.\d+Z$/, "Z") }));
        } catch { /* no ESP here */ }
        const lv = /^([0-9.]+) (\S+)$/.exec((readText(p("/var/lib/purser/update/last-verified-boot")) ?? "").trim());
        ukis.sort((a, b) => b.version.localeCompare(a.version, "en", { numeric: true }));
        const previous = ukis.find((u) => u.version !== current) ?? null;
        const conf = readText(p("/etc/purser/update.conf")) ?? "";
        const check = z.object({ checked_at: z.string(), source: z.string(), available: z.string(), verified: z.boolean(), detail: z.string() }).strict().safeParse(json("/var/lib/purser/update-check/check.json"));
        return { ok: true, current, previous, slots: ukis, last_verified_boot: lv ? { version: lv[1], at: lv[2] } : null, last_update: ukis.map((u) => u.installed).sort().pop() ?? "", floor: (readText(p("/var/lib/purser/update/version-floor")) ?? "").trim(), channel: /^CHANNEL=(.*)$/m.exec(conf)?.[1] ?? "stable", check: check.success ? check.data : null, freshness: json("/var/lib/purser/update-check/freshness.json"), rebuild: json("/var/lib/purser/update-check/rebuild.json"), github: json("/var/lib/purser/fetch/updates.json"), github_on: load().integrations.updates_github, auto: { on: load().updates.auto_security, restart_hour: load().updates.restart_hour, state: json("/var/lib/purser/update/auto.json") } };
      }
      case "keys": {
        const hostVersion = sh(["/usr/libexec/purser/pq-key-host", "--version"]);
        const kh = json(FILES.keyHost) as { relyingParties?: { rpId?: string }[]; secondFactor?: unknown } | null;
        const present = presentTokens(env.root);
        const s = load();
        return { ok: true, keyHost: { runs: hostVersion.status === 0, version: hostVersion.stdout.trim().slice(0, 80), configured: !!kh, rp: kh?.relyingParties?.[0]?.rpId ?? "", secondFactor: !!kh?.secondFactor }, operatorKey: enrolled(), second_factor: secondFactor(), ...(secondFactor() === "provisional" ? { banner: PROVISIONAL_BANNER } : {}), enrolled: s.usb.enrolled, present };
      }
      case "activity": {
        const r = sh(["journalctl", "-o", "json", "--no-pager", "-n", "150", "-u", "purser-*", "-u", "usbguard.service", "-u", "nftables.service", "-u", "chronyd.service"]);
        const entries = r.stdout.split("\n").filter(Boolean).map((l) => { try { const e = JSON.parse(l) as Record<string, unknown>; return { ts: Number(e.__REALTIME_TIMESTAMP ?? 0) / 1000, unit: String(e._SYSTEMD_UNIT ?? e.SYSLOG_IDENTIFIER ?? ""), priority: Number(e.PRIORITY ?? 6), message: String(typeof e.MESSAGE === "string" ? e.MESSAGE : "").slice(0, 240) }; } catch { return null; } }).filter(Boolean).reverse();
        const sealed = (() => { try { return readdirSync(p("/var/log/journal")).some((d) => existsSync(p(join("/var/log/journal", d, "fss")))); } catch { return false; } })();
        return { ok: true, entries, sealed };
      }
      case "firewall": {
        const sets: Record<string, string[]> = {};
        for (const name of SETS) {
          const r = sh(["nft", "-j", "list", "set", "inet", "purser", name]);
          try {
            const j = JSON.parse(r.stdout) as { nftables?: { set?: { elem?: unknown[] } }[] };
            const elem = j.nftables?.find((x) => x.set)?.set?.elem ?? [];
            sets[name] = elem.map((e) => typeof e === "string" ? e : JSON.stringify(e)).slice(0, 32);
          } catch { sets[name] = []; }
        }
        return { ok: true, policies: POLICIES, rules: RULES, sets };
      }
      case "time": {
        const t = sh(["chronyc", "-n", "-c", "tracking"]).stdout.trim().split(",");
        const auth = sh(["chronyc", "-n", "-c", "authdata"]).stdout.trim().split("\n").filter(Boolean).map((l) => l.split(","));
        const src = sh(["chronyc", "-n", "-c", "sources"]).stdout.trim().split("\n").filter(Boolean).map((l) => l.split(","));
        const leap = t[t.length - 1] ?? "";
        return { ok: true, synced: t.length > 10 && leap !== "Not synchronised", reference: t[1] ?? "", stratum: t[2] ?? "", offset_s: t[4] ?? "", leap,
          sources: src.map((x) => ({ state: x[1] ?? "", name: x[2] ?? "", reach: x[5] ?? "", nts: auth.some((a) => a[0] === x[2] && a[1] === "NTS") })), min_sources: load().time.min_sources };
      }
      case "usb": {
        const r = sh(["usbguard", "list-devices"]);
        const devices = r.stdout.split("\n").map((l) => /^(\d+): (allow|block|reject) id ([0-9a-f]{4}):([0-9a-f]{4}) serial "([^"]*)" name "([^"]*)".*?with-connect-type "([^"]*)"/.exec(l))
          .filter((m): m is RegExpExecArray => !!m).map((m) => ({ id: Number(m[1]), target: m[2], vendor: m[3], product: m[4], serial: m[5]!.slice(0, 64), name: m[6]!.slice(0, 64), connect: m[7] }));
        return { ok: true, devices, enrolled: load().usb.enrolled };
      }
      case "wifi": {
        let networks: string[] = [];
        try { networks = readdirSync(p("/var/lib/iwd")).filter((f) => /\.(psk|open|8021x)$/.test(f)); } catch { /* none */ }
        const rf = sh(["rfkill", "-J", "-o", "TYPE,SOFT,HARD"]);
        return { ok: true, networks, radio: load().radios.wifi, rfkill: rf.stdout.slice(0, 2000) };
      }
      case "recovery": {
        const r = sh(["systemd-cryptenroll", "/dev/disk/by-partlabel/purser-appliance-root"]);
        const slots = r.stdout.split("\n").map((l) => /^\s*(\d+)\s+([a-z0-9-]+)\s*$/.exec(l)).filter((m): m is RegExpExecArray => !!m).map((m) => ({ slot: Number(m[1]), type: m[2] }));
        return { ok: true, slots, recovery: slots.some((s) => s.type === "recovery") };
      }
      case "selftest": {
        // purser-status --self-test --json: the same checks the CLI runs, read-only, one verdict and fix each.
        const r = sh(["/usr/bin/purser-status", "--self-test", "--json"]);
        const Check = z.object({ id: z.string().max(40), label: z.string().max(80), ok: z.boolean(), detail: z.string().max(400), fix: z.string().max(300) }).strict();
        try { return { ok: true, at: new Date(env.now()).toISOString(), checks: z.array(Check).max(40).parse(JSON.parse(r.stdout)) }; } catch { return fail("failed", "purser-status --self-test gave no answer."); }
      }
      case "settings": {
        return { ok: true, settings: load(), enrolled: enrolled(), lockout: lockout(), hostname: env.hostname(), defs: DEFS.map((d) => ({ key: d.key, effect: d.effect, writes: d.writes })) };
      }
    }
  }

  /** A bundle's or a backup's new state, already decided (v2.ts applySettings): the files, the save, the commands. */
  function commit(next: Settings, keys: string[], how: string): void {
    applyFiles(next);
    save(next);
    for (const key of keys) for (const cmd of commands(key, next)) env.run(cmd);
    env.log({ event: "settings.changed", settings: keys, authorized: how, via: "bundle" });
  }
  const more = v2({ p, run: env.run, now: env.now, log: env.log, hostname: env.hostname, load, authorize, commit, read: (w) => read(w) });
  const isV2Read = (w: string): w is (typeof V2_READS)[number] => (V2_READS as readonly string[]).includes(w);
  // appliance/hardening: Lockdown Mode, auto reboot, duress PIN, per-app network, DispVMs, firmware, backups.
  const hard = hardening({ p, run: env.run, now: env.now, log: env.log, load, authorize: (s, pin) => authorize(s, pin), operatorPinRecord: () => readText(p(FILES.pin)) ?? "" });
  const isHardRead = (w: string): w is (typeof HARDENING_READS)[number] => (HARDENING_READS as readonly string[]).includes(w);
  const isHardAction = (a: string) => HARDENING_ACTIONS.some((o) => o.shape.action.value === a);

  function handle(raw: unknown): Reply {
    const peeled = peelTotp(raw);
    if (peeled.bad) return fail("bad_request", "A code is six digits.");
    let rest = peeled.rest;
    if (env.secure) {
      const o = z.record(z.string(), z.unknown()).safeParse(rest);
      if (peeled.totp !== undefined || (o.success && "pin" in o.data)) { env.log({ event: "settings.refused", reason: "pin_not_here" }); return fail("pin_not_here", "The PIN is typed on the secure screen only, never in this window."); }
      if (o.success && "on_screen" in o.data) { const { on_screen, ...others } = o.data; if (on_screen !== true) return fail("bad_request", "on_screen is true or not there."); onScreen = true; rest = others; }
    }
    requestTotp = peeled.totp;
    try { return handleParsed(rest); } finally { requestTotp = undefined; onScreen = false; const c = screen; screen = undefined; c?.(); }
  }
  function handleParsed(raw: unknown): Reply {
    const r = Request.safeParse(raw);
    if (!r.success) return fail("bad_request", "Not a request settingsd knows.");
    const q = r.data;
    if (q.op === "read") return isV2Read(q.what) ? more.read(q.what) : isHardRead(q.what) ? hard.read(q.what) : read(q.what as Parameters<typeof read>[0]);
    if (q.op === "change") return change(q.key, q.value, q.pin);
    if (q.action === "bluetooth.hybrid") {
      // Only with the profile installed; LE, unpaired, undiscoverable, closed by its own timer (hybrid-policy.json).
      if (!existsSync(p("/usr/libexec/purser/purser-bt-hybrid"))) return fail("not_installed", "This image has no phone-passkey profile: Bluetooth stays off.");
      // Opening a radio loosens: the operator's factor (PIN + key, or PIN + code while provisional), and a rate limit.
      // Closing always works, for anyone who may ask settingsd.
      if (q.state === "open") {
        const opensFile = "/var/lib/purser/settings/bt-hybrid.json";
        const opens = z.array(z.number()).max(64).catch([]).parse((() => { try { return JSON.parse(readText(p(opensFile)) ?? "[]") as unknown; } catch { return []; } })());
        const may = btMayOpen(opens, env.now());
        if (!may.ok) return fail("rate_limited", may.reason);
        const refused = authorize({ action: "bluetooth.hybrid", state: "open" }, q.pin);
        if (refused) return refused;
        write(opensFile, JSON.stringify([...opens.filter((t) => env.now() - t < 3_600_000), env.now()]), 0o600);
      }
      const r = env.run(["/usr/libexec/purser/purser-bt-hybrid", q.state, ...(q.state === "open" ? [String(BT_WINDOW_S)] : [])]);
      env.log({ event: "settings.bluetooth_hybrid", state: q.state, status: r.status, direction: q.state === "open" ? "loosen (120 s, LE only)" : "tighten" });
      return r.status === 0 ? { ok: true, state: q.state, window_seconds: q.state === "open" ? 120 : 0 } : fail("failed", "The Bluetooth window could not be changed; it is closed.");
    }
    if (q.action === "usb.allow_once" || q.action === "wifi.forget" || q.action === "update.check" || q.action === "factory_reset") return action(q);
    if (isHardAction(q.action)) return hard.action(q as Parameters<typeof hard.action>[0]);
    return more.action(q as Parameters<typeof more.action>[0]);
  }

  /** First boot without a security key: seal the TOTP secret once the owner typed a current code from the phone. Never
   *  after a key is enrolled (the fallback is not added back), and never without the operator's PIN set. */
  function enrolTotp(secret: Uint8Array, code: string, replace?: { pin: string; code: string }): Reply {
    if (enrolled()) return fail("key_enrolled", "A security key is enrolled: the TOTP fallback is off for good.");
    if (!existsSync(p(FILES.pin))) return fail("no_pin", "Set the operator's settings PIN first.");
    // A sealed secret is replaced only with the PIN and a current code of the secret in force (never silently).
    if (existsSync(p(PROVISIONAL_FILES.totpCred))) {
      if (!replace) return fail("totp_exists", "A provisional code is already set: replacing it needs the PIN and a current code from it.");
      requestTotp = replace.code;
      try { const refused = authorizeProvisional({ action: "totp.replace" }, replace.pin); if (refused) return refused; } finally { requestTotp = undefined; }
    }
    if (secret.length !== 20) return fail("bad_secret", "The secret is 20 bytes.");
    const t = checkTotp(secret, code, env.now(), 0);
    if (!t.ok) return fail(t.code, "That is not the authenticator's current code: scan the QR code again and type the code it shows.");
    const cred = p(PROVISIONAL_FILES.totpCred);
    mkdirSync(dirname(cred), { recursive: true, mode: 0o700 });
    const r = env.run(["systemd-creds", "encrypt", "--with-key=host+tpm2", `--name=${TOTP_CRED_NAME}`, "-", cred], Buffer.from(secret).toString("hex"));
    if (r.status !== 0) return fail("seal_failed", "systemd-creds could not seal the secret to the TPM.");
    write(PROVISIONAL_FILES.totpLast, JSON.stringify({ step: t.step }), 0o600);
    audit("second_factor.provisional", { mode: "pin+totp", reason: "no security key at first boot" });
    env.log({ event: "settings.second_factor", mode: "provisional" });
    return { ok: true, second_factor: "provisional" };
  }

  /** The first FIDO2 key while provisional: the local console only, the PIN and a fresh code, then the key; the TOTP
   *  fallback is switched off (its sealed secret deleted) and the hash-chained audit records it. */
  function enrolFirstKey(o: { pin: string; code: string; console: ConsoleState; echoed: boolean; env: Record<string, string | undefined>; makeKey: () => OperatorKey }): Reply {
    if (secondFactor() !== "provisional") return fail("not_provisional", enrolled() ? "A security key is already enrolled." : "Nothing is enrolled: this is purser-firstboot's step.");
    const local = localConsole(o);
    if (!local.ok) { env.log({ event: "settings.refused", reason: "not_local_console" }); audit("second_factor.refused", { reason: "not_local_console" }); return fail("not_local_console", local.reason); }
    requestTotp = o.code;
    try {
      const refused = authorizeProvisional({ action: "key.enrol_first" }, o.pin);
      if (refused) { audit("second_factor.refused", { reason: String(refused.code) }); return refused; }
    } finally { requestTotp = undefined; }
    const key = OperatorKey.parse(o.makeKey());
    write(FILES.key, `${JSON.stringify(key)}\n`, 0o644);
    rmSync(p(PROVISIONAL_FILES.totpCred), { force: true });
    rmSync(p(PROVISIONAL_FILES.totpLast), { force: true });
    audit("second_factor.key_enrolled", { mode: "pin+key", totp_fallback: "off", credential_sha256: createHash("sha256").update(key.credential_id).digest("hex") });
    env.log({ event: "settings.second_factor", mode: "key", totp_fallback: "off" });
    return { ok: true, second_factor: "key" };
  }

  /** Every boot: the files from the settings (or the strict defaults), and the radio's state. */
  function applyAll(): void {
    const s = load();
    applyFiles(s);
    env.run(["rfkill", s.radios.wifi ? "unblock" : "block", "wlan"]);
    env.log({ event: "settings.applied", from: existsSync(p(FILES.settings)) ? "settings.json" : "strict defaults" });
  }

  return { handle: (raw: unknown) => noted(env.root, raw, handle), applyAll, load, secondFactor, enrolTotp, enrolFirstKey };
}

/** The USB security keys the Keys screen names, by vendor (and product): present or not. */
export function presentTokens(root: string): { name: string; present: boolean }[] {
  const seen: string[] = [];
  try {
    for (const d of readdirSync(join(root, "/sys/bus/usb/devices"))) {
      const v = readText(join(root, "/sys/bus/usb/devices", d, "idVendor"))?.trim();
      const pr = readText(join(root, "/sys/bus/usb/devices", d, "idProduct"))?.trim();
      if (v && pr) seen.push(`${v}:${pr}`);
    }
  } catch { /* no sysfs here */ }
  const has = (re: RegExp) => seen.some((x) => re.test(x));
  return [
    { name: "Purser Key", present: has(/^303a:/) },
    { name: "Solo 2", present: has(/^1209:beee$/) },
    { name: "YubiKey", present: has(/^1050:/) },
  ];
}

/** The socket server: one JSON line in, one JSON line out, at most 16 KiB, then the connection closes. */
export function serve(d: ReturnType<typeof settingsd>): Server {
  return createServer((sock) => {
    let buf = "";
    sock.setTimeout(60_000, () => sock.destroy());
    sock.on("data", (chunk) => {
      buf += chunk.toString("utf8");
      if (buf.length > 16384) { sock.end(`${JSON.stringify(fail("bad_request", "too long"))}\n`); return; }
      const nl = buf.indexOf("\n");
      if (nl < 0) return;
      let reply: Reply;
      try { reply = d.handle(JSON.parse(buf.slice(0, nl))); } catch { reply = fail("bad_request", "not JSON"); }
      sock.end(`${JSON.stringify(reply)}\n`);
    });
    sock.on("error", () => sock.destroy());
  });
}

/** One line (at most 128 bytes) from a file descriptor, byte by byte: never more than the line. */
function readLineFd(fd: number): string {
  const buf = Buffer.alloc(1);
  let line = "";
  while (line.length < 128) {
    let n: number;
    try { n = readSync(fd, buf, 0, 1, null); } catch (e) { if ((e as NodeJS.ErrnoException).code === "EAGAIN") continue; throw e; }
    if (n === 0 || buf[0] === 0x0a) break;
    line += String.fromCharCode(buf[0]!);
  }
  return line.replace(/\r$/, "").trim();
}

/** One line from this process's terminal, with echo off for a PIN; never the rest of stdin. */
export function readLineSync(prompt: string, secret: boolean): string {
  process.stdout.write(prompt);
  const tty = isatty(0);
  if (secret && tty) spawnSync("stty", ["-echo"], { stdio: ["inherit", "ignore", "ignore"] });
  try { return readLineFd(0); } finally { if (secret && tty) { spawnSync("stty", ["echo"], { stdio: ["inherit", "ignore", "ignore"] }); process.stdout.write("\n"); } }
}

/** The first key's enrolment input, tied to tty2 itself: a one-time word shown on tty2 that the caller must type back,
 *  then the PIN (echo off) and the code read from tty2, never from the caller. Paths are parameters for the tests. */
export function consoleEnrolment(o: { tty?: string; sysRoot?: string; run: (cmd: string[]) => { status: number | null; stdout: string }; callerLine: (prompt: string) => string; word?: string }): { console: ConsoleState; echoed: boolean; pin: string; code: string } {
  const state = readConsoleState({ sysRoot: o.sysRoot, run: o.run });
  const dev = o.tty ?? CONSOLE_DEVICE;
  const word = o.word ?? randomBytes(3).toString("hex");
  let rfd = -1, wfd = -1;
  try {
    rfd = openSync(dev, "r");
    wfd = openSync(dev, "a");
    const tty = isatty(rfd);
    writeSync(wfd, `\nPurser OS: enrolling the first security key. Type this word where you started it: ${word}\n`);
    const echoed = o.callerLine("Type the word shown on tty2: ") === word;
    writeSync(wfd, "Operator's settings PIN (not shown): ");
    if (tty) spawnSync("stty", ["-F", dev, "-echo"], { stdio: "ignore" });
    let pin: string;
    try { pin = readLineFd(rfd); } finally { if (tty) spawnSync("stty", ["-F", dev, "echo"], { stdio: "ignore" }); writeSync(wfd, "\n"); }
    writeSync(wfd, "The 6-digit code from your phone's authenticator: ");
    const code = readLineFd(rfd);
    return { console: state, echoed, pin, code };
  } catch {
    return { console: state, echoed: false, pin: "", code: "" };
  } finally {
    if (rfd >= 0) closeSync(rfd);
    if (wfd >= 0) closeSync(wfd);
  }
}

/** One setting from root's own terminal (--set): asked for the PIN only when it loosens. */
export function setFromTerminal(d: Pick<ReturnType<typeof settingsd>, "handle">, key: string | undefined, value: string | undefined, ask: (code: boolean) => { pin: string; totp?: string }): Reply {
  if (!key || value === undefined) return fail("bad_request", "usage: run0 /usr/libexec/purser/purser-settingsd --set <setting> <value as JSON>");
  let v: unknown;
  try { v = JSON.parse(value) as unknown; } catch { v = value; }
  const r = d.handle({ op: "change", key, value: v });
  return !r.ok && r.code === "pin_required" ? d.handle({ op: "change", key, value: v, ...ask(r.second_factor === "totp") }) : r;
}

export function main(argv = process.argv.slice(2)): void {
  // The daemon asks on the secure screen; root's own commands below ask on the terminal they were started from.
  const d = settingsd(argv.length ? { ...deviceEnv(), secure: undefined } : deviceEnv());
  if (argv[0] === "--apply") { d.applyAll(); return; }
  // The way when the secure screen does not open: the operator on tty2, run0 /usr/libexec/purser/purser-settingsd --set <setting> <value>.
  // The same check of the same PIN (read from this terminal, not shown), key and lockout, and the same log line.
  if (argv[0] === "--set") { const r = setFromTerminal(d, argv[1], argv[2], (code) => ({ pin: readLineSync("Operator's settings PIN (not shown): ", true), ...(code ? { totp: readLineSync("The 6-digit code from your phone: ", false) } : {}) })); process.stdout.write(`${r.ok ? "Changed." : `Not changed: ${r.message}`}\n`); process.exitCode = r.ok ? 0 : 1; return; }
  // First boot only (purser-firstboot, as root): the operator's settings PIN, read from stdin (the script asked for
  // it twice without echo), and the operator's FIDO2 key. Neither is reachable over the socket.
  if (argv[0] === "--set-pin") {
    const [a, b] = readFileSync(0, "utf8").split("\n");
    if (!a || a !== b) throw new Error("the two PINs differ");
    mkdirSync(dirname(FILES.pin), { recursive: true, mode: 0o700 });
    writeFileSync(FILES.pin, `${hashPin(a)}\n`, { mode: 0o600 });
    return;
  }
  // The appliance's own guard, every minute (purser-guard.timer): local signals, detectors, tighten-only actions.
  // P06-031: the managed files that differ from what Settings writes, for the guard (read-only); exit 3 when unknown.
  if (argv[0] === "--drift") { const d = configDrift("/"); if (d === null) process.exit(3); process.stdout.write(`${JSON.stringify(d)}\n`); return; }
  if (argv[0] === "--guard") {
    const e = deviceEnv(), log = (x: object) => process.stdout.write(`PURSER_GUARD_EVENT=${JSON.stringify(x)}\n`);
    const env: GuardEnv = { root: "", run: (c) => e.run(c), now: e.now, log };
    const st = guardPass(env, { ...collect(env), etc: etcPass("/", log) });
    // P06-030: this pass's findings in a log the TPM seals. The log never stops the guard: what it did is done by now.
    try {
      const r = keepSealed(dirname(STATE), st, st.at, tpmSeal((c, input) => { const x = spawnSync(c[0]!, c.slice(1), { input, timeout: 20_000 }); return { status: x.status, stdout: x.stdout ?? Buffer.alloc(0) }; }));
      if (r.state === "changed" || r.state === "tpm_silent") log({ event: r.state === "changed" ? "guard.log_changed" : "guard.log_unsealed", why: r.why });
    } catch (x) { log({ event: "guard.log_failed", why: String((x as Error).message).slice(0, 160) }); }
    return;
  }
  // The auditor's own credential (read-only role: the exports), enrolled by the operator: a PIN on stdin twice, then a touch.
  if (argv[0] === "--enrol-role" && argv[1] === "auditor") {
    const [a, b] = readFileSync(0, "utf8").split("\n");
    if (!a || a !== b) throw new Error("the two PINs differ");
    writeFileSync(ROLE_FILES.auditor.pin, `${hashPin(a)}\n`, { mode: 0o600 });
    writeFileSync(ROLE_FILES.auditor.key, `${JSON.stringify(enrolKey())}\n`, { mode: 0o644 });
    return;
  }
  // First boot without a security key (purser-firstboot): the provisional TOTP. A random secret, shown once as an
  // otpauth:// URI (and a QR code when qrencode is there), confirmed by a current code typed on stdin, then sealed.
  if (argv[0] === "--enrol-totp") {
    const secret = randomBytes(20);
    const uri = otpauthUri(secret, "Purser OS settings (provisional)");
    const qr = spawnSync("qrencode", ["-t", "ANSIUTF8", uri], { encoding: "utf8" });
    // Replacing a sealed code needs the PIN and a current code of the one in force (settingsd.enrolTotp).
    const replace = existsSync(PROVISIONAL_FILES.totpCred) ? { pin: readLineSync("Operator's settings PIN (not shown): ", true), code: readLineSync("A current code of the code in force: ", false) } : undefined;
    process.stdout.write(`${qr.status === 0 ? qr.stdout : ""}Add this to the iPhone's authenticator (Settings, Passwords, or any TOTP app):\n${uri}\n`);
    const code = readLineSync("Then type the 6-digit code it shows: ", false);
    const r = d.enrolTotp(secret, code, replace);
    secret.fill(0);
    if (!r.ok) throw new Error(r.message);
    process.stdout.write("Provisional second factor set: the PIN plus this code, until the first security key is enrolled.\n");
    return;
  }
  if (argv[0] === "--enrol-key") {
    // While provisional, the first key needs the local console, the PIN and a code (stdin: PIN, then the code).
    if (d.secondFactor() === "provisional") {
      // Tied to tty2's own input: the word shown there, the PIN and the code read from /dev/tty2 (consoleEnrolment).
      const input = consoleEnrolment({ run: (cmd) => { const x = spawnSync(cmd[0]!, cmd.slice(1), { encoding: "utf8" }); return { status: x.status, stdout: x.stdout ?? "" }; }, callerLine: (prompt) => readLineSync(prompt, false) });
      const r = d.enrolFirstKey({ ...input, env: process.env, makeKey: enrolKey });
      if (!r.ok) throw new Error(r.message);
      process.stdout.write("Security key enrolled: PIN + key from now on; the TOTP fallback is off and recorded in the settings audit.\n");
      return;
    }
    if (d.secondFactor() === "key") throw new Error("a security key is already enrolled");
    writeFileSync(FILES.key, `${JSON.stringify(enrolKey())}\n`, { mode: 0o644 });
    return;
  }
  if (!argv.length) giveBack(deviceDisplay());
  const server = serve(d);
  if (process.env.LISTEN_FDS === "1") server.listen({ fd: 3 });
  else server.listen(SOCKET);
}
