// purser-settingsd's hardening calls (appliance/hardening; docs/security/purser-os-hardening.md): what the Security
// Center reads, and the actions behind its buttons. settingsd.ts parses every request first (zod, strict) and hands
// these here; the rules are settingsd's own: a read changes nothing, a tightening is one click, a loosening (and
// anything that can destroy keys, install firmware or reveal data) needs the operator's PIN AND a touch of the
// security key (authorize), and every change and refusal is logged, never a PIN.
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { z } from "zod";
import { verifyPin } from "../../shell/src/auth.js";
import { eventsView } from "../../shell/src/eventSeal.js";
import { STATE as GUARD_STATE } from "../../shell/src/guard.js";
import type { Settings } from "../../shell/src/settings.js";
import { cpuProtections } from "./cpu.js";
import { CAB, FIRMWARE_STICK, panel } from "./firmware.js";
import { checkDuressPin, DURESS_NV_BYTES, DURESS_NV_INDEX, duressFile, duressRecord } from "./graphene.js";
import { APP_ID, commands, defaults, Hardening, HPATHS, propose, render } from "./settings.js";
import { Overrides, parsePermissions, rows, type Perms } from "./flatpakPerms.js";
import { TOTP_NV_INDEX } from "./totp.js";

const pin = z.string().max(64).optional();
export const HARDENING_ACTIONS = [
  z.object({ op: z.literal("action"), action: z.literal("hardening.set"), key: z.enum(["lockdown", "auto_reboot_hours", "duress.scope", "apps.network", "apps.perm"]), value: z.unknown(), pin }).strict(),
  z.object({ op: z.literal("action"), action: z.literal("duress.set"), duress_pin: z.string().max(64), scope: z.enum(["vault", "disk"]), pin }).strict(),
  z.object({ op: z.literal("action"), action: z.literal("duress.clear"), pin }).strict(),
  z.object({ op: z.literal("action"), action: z.literal("dispvm.convert"), file: z.string().regex(/^[A-Za-z0-9._ -]{1,120}$/) }).strict(),
  z.object({ op: z.literal("action"), action: z.literal("backup.run") }).strict(),
  z.object({ op: z.literal("action"), action: z.literal("firmware.install"), file: z.string().regex(CAB), pin }).strict(),
  z.object({ op: z.literal("action"), action: z.literal("attest.now") }).strict(),
  // X-591-054: the panic lock. It only takes away, so no PIN: anyone at the machine may pull it.
  z.object({ op: z.literal("action"), action: z.literal("panic.lock") }).strict(),
  // X-591-054: travel mode. Starting it only tightens (no PIN); ending it is the operator's (PIN and key).
  z.object({ op: z.literal("action"), action: z.literal("travel.start") }).strict(),
  z.object({ op: z.literal("action"), action: z.literal("travel.end"), pin }).strict(),
] as const;
export const HARDENING_READS = ["hardening", "firmware"] as const;
type HAction = z.infer<(typeof HARDENING_ACTIONS)[number]>;
type Reply = { ok: true; [k: string]: unknown } | { ok: false; code: string; message: string; [k: string]: unknown };

export interface HardeningCtx {
  p: (path: string) => string;
  run: (cmd: string[], input?: string) => { status: number | null; stdout: string; stderr: string };
  now: () => number;
  log: (e: Record<string, unknown>) => void;
  load: () => Settings;
  authorize: (subject: Record<string, unknown>, pin: string | undefined) => Reply | null;
  /** The operator's PIN record (to keep the duress PIN different from it). */
  operatorPinRecord: () => string;
}

const fail = (code: string, message: string, extra: Record<string, unknown> = {}): Reply => ({ ok: false, code, message, ...extra });
const json = (t: string | null): unknown => { try { return JSON.parse(t ?? ""); } catch { return null; } };
const TRAVEL_FILE = "/var/lib/purser/travel.json";
/** Travel mode's reboot: within this many hours (one of REBOOT_HOURS), unless the operator chose shorter. */
const TRAVEL_REBOOT_HOURS = 6;
const KERNEL_ARGS = ["lockdown=confidentiality", "init_on_free=1", "slab_nomerge", "random.trust_cpu=off", "spectre_v2=on", "proc_mem.force_override=ptrace", "systemd.ssh_auto=no"] as const;

export function hardening(c: HardeningCtx) {
  const readText = (path: string) => { try { return readFileSync(c.p(path), "utf8"); } catch { return null; } };
  const write = (path: string, content: string | null, mode: number) => {
    const f = c.p(path);
    if (content === null) { rmSync(f, { force: true }); return; }
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(`${f}.part`, content, { mode }); chmodSync(`${f}.part`, mode); renameSync(`${f}.part`, f);
  };
  const load = (): Hardening => {
    const r = Hardening.safeParse(json(readText(HPATHS.settings)));
    if (!r.success && readText(HPATHS.settings) !== null) c.log({ event: "hardening.unreadable", action: "defaults used" });
    return r.success ? r.data : defaults();
  };
  const commit = (next: Hardening, key: string) => {
    for (const f of render(next, c.load().usb.enrolled)) write(f.path, f.content, f.mode);
    write(HPATHS.settings, `${JSON.stringify(next, null, 2)}\n`, 0o644);
    return commands(key, next).map((cmd) => ({ cmd: cmd.join(" "), status: c.run(cmd).status }));
  };

  function set(key: string, value: unknown, p?: string): Reply {
    let ch;
    let base: Perms | undefined;
    if (key === "apps.perm") {
      const app = (value as { app?: unknown } | null)?.app;
      if (typeof app !== "string" || !APP_ID.test(app)) return fail("bad_value", "Not an app id.");
      const r = c.run(["flatpak", "info", "--system", "--show-permissions", app]);
      if (r.status !== 0) return fail("not_found", "No such app installed.");
      base = parsePermissions(r.stdout);
    }
    try { ch = propose(load(), key, value, base); } catch { return fail("bad_value", `Not a value for ${key}.`); }
    if (ch.direction === "same") return { ok: true, direction: "same", applied: false };
    if (ch.direction !== "tighten") {
      const refused = c.authorize({ hardening: key, from: ch.from, to: ch.to }, p);
      if (refused) return refused;
    }
    const ran = commit(ch.next, key);
    c.log({ event: "hardening.changed", setting: key, from: ch.from, to: ch.to, direction: ch.direction, authorized: ch.direction === "tighten" ? "tightening" : "pin+key" });
    return { ok: true, direction: ch.direction, applied: true, ran };
  }

  function action(r: HAction): Reply {
    switch (r.action) {
      case "hardening.set": return set(r.key, r.value, r.pin);
      case "duress.set": {
        const ok = checkDuressPin(r.duress_pin, (x) => verifyPin(c.operatorPinRecord(), x));
        if (!ok.ok) return fail("bad_value", ok.reason);
        const refused = c.authorize({ action: "duress.set", scope: r.scope }, r.pin);
        if (refused) return refused;
        const rec = duressRecord(r.duress_pin, r.scope);
        write(HPATHS.duressHash, duressFile(rec), 0o600);
        // The same record in the TPM, for the disk prompt (the root file system is still locked there).
        const tmp = join("/run/purser-hardening", `duress-${randomBytes(6).toString("hex")}`);
        mkdirSync(c.p("/run/purser-hardening"), { recursive: true, mode: 0o700 });
        writeFileSync(c.p(tmp), rec, { mode: 0o600 });
        const idx = `0x${DURESS_NV_INDEX.toString(16).padStart(8, "0")}`;
        c.run(["tpm2_nvundefine", "-C", "o", idx]);
        const def = c.run(["tpm2_nvdefine", "-C", "o", "-s", String(DURESS_NV_BYTES), "-a", "ownerwrite|ownerread|authread|authwrite", idx]);
        const wr = c.run(["tpm2_nvwrite", "-C", "o", "-i", tmp, idx]);
        rmSync(c.p(tmp), { force: true });
        const next = { ...load(), duress: { enabled: true, scope: r.scope } };
        commit(next, "duress");
        c.log({ event: "hardening.changed", setting: "duress", to: { enabled: true, scope: r.scope }, authorized: "pin+key", tpm: def.status === 0 && wr.status === 0 });
        return def.status === 0 && wr.status === 0 ? { ok: true, applied: true, tpm: true } : { ok: true, applied: true, tpm: false, message: "Set for the login only: the TPM did not take the record, so the disk prompt does not check it." };
      }
      case "duress.clear": {
        const refused = c.authorize({ action: "duress.clear" }, r.pin);
        if (refused) return refused;
        write(HPATHS.duressHash, null, 0o600);
        c.run(["tpm2_nvundefine", "-C", "o", `0x${DURESS_NV_INDEX.toString(16).padStart(8, "0")}`]);
        commit({ ...load(), duress: { enabled: false, scope: load().duress.scope } }, "duress");
        c.log({ event: "hardening.changed", setting: "duress", to: { enabled: false }, authorized: "pin+key" });
        return { ok: true, applied: true };
      }
      case "dispvm.convert": {
        // The inbox is the only place a file is taken from; the unit does the rest as its own user.
        if (!existsSync(c.p(join("/var/lib/purser/dispvm/inbox", r.file)))) return fail("not_found", "No such file in the DispVM inbox.");
        const res = c.run(["systemctl", "start", "--no-block", `purser-dispvm-convert@${Buffer.from(r.file).toString("hex")}.service`]);
        c.log({ event: "dispvm.requested", bytes_name: r.file.length });
        return res.status === 0 ? { ok: true, started: true } : fail("failed", "The DispVM could not start.");
      }
      case "backup.run": {
        const res = c.run(["systemctl", "start", "--no-block", "purser-backup.service"]);
        return res.status === 0 ? { ok: true, started: true } : fail("failed", "The backup could not start.");
      }
      case "firmware.install": {
        if (load().lockdown) return fail("lockdown", "Lockdown Mode is on: firmware is not installed.");
        if (!existsSync(c.p(join(FIRMWARE_STICK, r.file)))) return fail("not_found", "No such cabinet file on the firmware stick.");
        const refused = c.authorize({ action: "firmware.install", file: r.file }, r.pin);
        if (refused) return refused;
        const res = c.run(["fwupdmgr", "install", "--no-reboot-check", "--json", join(FIRMWARE_STICK, r.file)]);
        c.log({ event: "firmware.install", file: r.file, status: res.status, authorized: "pin+key" });
        return res.status === 0 ? { ok: true, installed: true, reboot: true } : fail("failed", "fwupd refused the cabinet (signature, device or version).");
      }
      case "attest.now": {
        const res = c.run(["systemctl", "start", "--no-block", "purser-attest.service"]);
        return res.status === 0 ? { ok: true, started: true } : fail("failed", "The attestation could not start.");
      }
      case "panic.lock": {
        const p = panic();
        c.log({ event: "panic.lock", ...p });
        return { ok: true, at: new Date(c.now()).toISOString(), ...p };
      }
      case "travel.start": {
        // Lockdown on and a reboot within six hours (keys back to rest after a reboot, as GrapheneOS's auto reboot),
        // then the panic lock. Each a tightening: no PIN. What was set before is kept for the operator to restore.
        const before = load();
        const lockdown = set("lockdown", true);
        const rank = (h: number) => (h === 0 ? Infinity : h);
        const reboot = rank(before.auto_reboot_hours) > TRAVEL_REBOOT_HOURS ? set("auto_reboot_hours", TRAVEL_REBOOT_HOURS) : { ok: true };
        const p = panic();
        const since = new Date(c.now()).toISOString();
        write(TRAVEL_FILE, `${JSON.stringify({ since, before: { lockdown: before.lockdown, auto_reboot_hours: before.auto_reboot_hours } })}\n`, 0o600);
        const now = load();
        c.log({ event: "travel.start", lockdown: now.lockdown, auto_reboot_hours: now.auto_reboot_hours, ...p });
        if (!lockdown.ok || !reboot.ok) return fail("failed", "Travel mode could not set Lockdown or the reboot; the panic lock was pulled.", { since, ...p });
        return { ok: true, since, lockdown: now.lockdown, auto_reboot_hours: now.auto_reboot_hours, ...p };
      }
      case "travel.end": {
        const refused = c.authorize({ action: "travel.end" }, r.pin);
        if (refused) return refused;
        write(TRAVEL_FILE, null, 0o600);
        c.log({ event: "travel.end", authorized: "pin+key" });
        return { ok: true, ended: true, note: "Lockdown and the reboot hours stay as they are: turn them back in Settings (PIN and key)." };
      }
    }
  }

  /** X-591-054: stop every agent first, then drop the link to N1 (no co-signing), then end the approver's session. Each
   *  step runs whatever the one before did; undoing any of them is the operator's (PIN and key) or a reboot. */
  function panic(): { agents_stopped: boolean; link_dropped: boolean; screen_locked: boolean } {
    const agents = c.run(["systemctl", "stop", "purser-assistant@*.service"]).status === 0;
    const link = c.run(["networkctl", "down", "wg0"]).status === 0;
    const screen = c.run(["loginctl", "terminate-user", "approver"]).status === 0;
    const out = { agents_stopped: agents, link_dropped: link, screen_locked: screen };
    write("/var/lib/purser/panic/last.json", `${JSON.stringify({ at: new Date(c.now()).toISOString(), ...out })}\n`, 0o600);
    return out;
  }

  function read(what: (typeof HARDENING_READS)[number]): Reply {
    if (what === "firmware") {
      const sec = c.run(["fwupdmgr", "security", "--json", "--force"]).stdout;
      const dev = c.run(["fwupdmgr", "get-devices", "--json"]).stdout;
      let cabs: string[] = [];
      try { cabs = readdirSync(c.p(FIRMWARE_STICK)).filter((f) => CAB.test(f)); } catch { /* no stick */ }
      return { ok: true, ...panel(sec, dev, new Date(c.now())), cabs };
    }
    const h = load();
    const cmdline = readText("/proc/cmdline") ?? "";
    const flat = c.run(["flatpak", "list", "--app", "--columns=application"]).stdout.split("\n").map((s) => s.trim()).filter((s) => /^[A-Za-z][A-Za-z0-9_.-]{2,200}$/.test(s));
    const totp = c.run(["tpm2_nvreadpublic", `0x${TOTP_NV_INDEX.toString(16)}`]).status === 0;
    const preload = (readText("/etc/ld.so.preload") ?? "").includes("libhardened_malloc");
    return {
      ok: true, settings: h,
      totp: { enrolled: totp },
      malloc: { hardened: preload },
      kernel: KERNEL_ARGS.map((a) => ({ arg: a, on: cmdline.split(/\s+/).includes(a) })),
      // P05-031: the CPU's control-flow protections and the vulnerabilities the kernel reports unmitigated (read only).
      cpu: cpuProtections(readText("/proc/cpuinfo") ?? "", (() => {
        const dir = "/sys/devices/system/cpu/vulnerabilities";
        try { return Object.fromEntries(readdirSync(c.p(dir)).slice(0, 64).map((n) => [n, (readText(`${dir}/${n}`) ?? "").slice(0, 200)])); } catch { return {}; }
      })(), readText("/proc/self/status")),
      apps: flat.slice(0, 64).map((app) => ({ app, network: !h.lockdown && h.apps.network[app] === true,
        perms: rows(parsePermissions(c.run(["flatpak", "info", "--system", "--show-permissions", app]).stdout), h.apps.perms[app] ?? Overrides.parse({})) })),
      freshness: json(readText("/var/lib/purser/update-check/freshness.json")),
      attestation: json(readText("/var/lib/purser/attest/last.json")),
      events: eventsView(dirname(c.p(GUARD_STATE))),
      backup: json(readText("/var/lib/purser/backup/last.json")),
      travel: json(readText(TRAVEL_FILE)),
      npu: { device: existsSync(c.p("/dev/accel/accel0")), model: (readText("/var/lib/purser/npu/model.sha256") ?? "").trim().slice(0, 64) },
      dispvm: { files: (() => { try { return readdirSync(c.p("/var/lib/purser/dispvm/inbox")).filter((f) => /^[A-Za-z0-9._ -]{1,120}$/.test(f)).slice(0, 32); } catch { return []; } })() },
    };
  }

  /** Every boot (purser-hardening-apply.service): the files again from the settings, or the defaults. */
  function applyAll(): void {
    const h = load();
    for (const f of render(h, c.load().usb.enrolled)) write(f.path, f.content, f.mode);
    if (h.lockdown) for (const cmd of commands("lockdown", h)) c.run(cmd);
    c.log({ event: "hardening.applied", lockdown: h.lockdown, auto_reboot_hours: h.auto_reboot_hours });
  }

  return { action, read, load, applyAll };
}
