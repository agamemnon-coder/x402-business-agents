// The files behind "Your key" on the real machine, and the turn-taking around the key screen. Root only, but for the
// record (dates and counts). Every write is a new file renamed over the old one, so a power cut leaves one or the other.
import { execFile } from "node:child_process";
import { chmodSync, closeSync, existsSync, fsyncSync, linkSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { emptyRecord, parseRecord, PLAIN_LOOK, RECORD_FILE } from "./facts.js";
import { hostRunner } from "./run.js";
import { socketScreen } from "./screen.js";
import { keySteps, type Host, type KeySteps } from "./setup.js";
import { keyTools } from "./tools.js";
import { parseDoors } from "./vaultKey.js";
import { desktopOwner } from "../signin.js";

export const KEY_PATHS = { mappings: "/etc/security/purser-u2f-keys", dir: "/var/lib/purser-key", run: "/run/purser-key", record: RECORD_FILE } as const;
/** The lost-key step starts on console 5, where there is nothing to go back to: then to the sign-in screen. */
const SCREEN_VT = "8", LOST_VT = "5";

export function writeWhole(file: string, text: string, mode: number): void {
  mkdirSync(dirname(file), { recursive: true, mode: 0o755 });
  const part = `${file}.${process.pid}.part`; rmSync(part, { force: true });
  try {
    const fd = openSync(part, "wx", mode); try { writeFileSync(fd, text); fsyncSync(fd); } finally { closeSync(fd); }
    // A full disk must never put half a file in the place of a whole one.
    if (readFileSync(part, "utf8") !== text) throw new Error("the file was not written whole");
    chmodSync(part, mode); renameSync(part, file);
  } catch (e) { rmSync(part, { force: true }); throw e; }
  const d = openSync(dirname(file), "r"); try { fsyncSync(d); } finally { closeSync(d); }
}
const textOr = (f: string, none: string) => (existsSync(f) ? readFileSync(f, "utf8") : none);

export function fileHost(user: string, root = "", now = () => new Date()): Host {
  const p = (f: string) => join(root || "/", f), dir = p(KEY_PATHS.dir), rec = p(KEY_PATHS.record), doors = join(dir, "vault", `${user}.json`), signer = join(dir, "sign", user);
  mkdirSync(dir, { recursive: true, mode: 0o755 }); for (const d of ["vault", "sign", "aside"]) mkdirSync(join(dir, d), { recursive: true, mode: 0o700 });
  return {
    user, now,
    mappings: { read: () => textOr(p(KEY_PATHS.mappings), ""), write: (t) => {
      // No key left: no file. Older pam_u2f (before 1.3.1) refuses everyone when the file is there without their line.
      if (t.split("\n").some((l) => l.trim() && !l.startsWith("#"))) writeWhole(p(KEY_PATHS.mappings), t, 0o644); else rmSync(p(KEY_PATHS.mappings), { force: true });
    } },
    setAside: (l) => writeWhole(join(dir, "aside", `${now().toISOString().replace(/[:.]/g, "-")}.keys`), `${l}\n`, 0o600),
    record: { read: () => (existsSync(rec) ? parseRecord(readFileSync(rec, "utf8"), user) : emptyRecord(user)), write: (r) => writeWhole(rec, `${JSON.stringify(r)}\n`, 0o644) },
    doors: { read: () => (existsSync(doors) ? parseDoors(readFileSync(doors, "utf8")) : "none"), write: (d) => writeWhole(doors, `${JSON.stringify(d)}\n`, 0o600) },
    signer: {
      file: signer, there: () => existsSync(signer),
      pub: () => { const t = textOr(`${signer}.pub`, "").trim().split(" ").slice(0, 2).join(" "); return /^sk-ssh-ed25519@openssh\.com [A-Za-z0-9+/=]+$/.test(t) ? t : null; },
      aside: () => { for (const x of ["", ".pub"]) if (existsSync(`${signer}${x}`)) renameSync(`${signer}${x}`, `${signer}.old${x}`); },
      back: () => { for (const x of ["", ".pub"]) if (existsSync(`${signer}.old${x}`)) renameSync(`${signer}.old${x}`, `${signer}${x}`); },
      discard: () => { rmSync(signer, { force: true }); rmSync(`${signer}.pub`, { force: true }); },
    },
  };
}
export const ownerHere = () => desktopOwner(textOr("/etc/group", ""), textOr("/etc/passwd", ""));
export const uidOf = (user: string) => Number(textOr("/etc/passwd", "").split("\n").find((l) => l.startsWith(`${user}:`))?.split(":")[2] ?? NaN);
/** The owner's three words (the gate's phrase), which only the trusted screens show, so a copy of this screen on the desktop is not believed. */
function words(): string | null {
  try { const w = (JSON.parse(readFileSync("/etc/purser/workstation/phrase.json", "utf8")) as { phrase?: unknown }).phrase; return Array.isArray(w) && w.length === 3 && w.every((x) => typeof x === "string" && /^[a-z]{3,12}$/.test(x)) ? w.join(" · ") : null; } catch { return null; }
}

/** The owner's keyboard layout for the key screen, from the system's own setting: a PIN typed on another layout would be a
 *  wrong PIN and cost a try. Empty when it is not plainly there. */
export function xkbEnv(conf: string): string {
  const get = (k: string) => new RegExp(`Option\\s+"${k}"\\s+"([a-z0-9_,-]{1,60})"`, "i").exec(conf)?.[1] ?? null, l = get("XkbLayout"), v = get("XkbVariant");
  return l ? `XKB_DEFAULT_LAYOUT=${l}\n${v ? `XKB_DEFAULT_VARIANT=${v}\n` : ""}` : "";
}

// --- One at a time ---------------------------------------------------------------------------------------------------------
/** Takes the turn, or says no: two questions at once on one screen would let one hide behind the other. */
export function takeTurn(run: string = KEY_PATHS.run, pid = process.pid, alive = (p: number) => { try { process.kill(p, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === "EPERM"; } }): (() => void) | null {
  // The number is in the file before the file has its name, so nobody ever sees an empty one and takes it for a dead one.
  const f = join(run, "busy"), mine = join(run, `busy.${pid}`); writeFileSync(mine, String(pid), { mode: 0o600 });
  for (let i = 0; i < 2; i++) {
    try { linkSync(mine, f); rmSync(mine, { force: true }); return () => rmSync(f, { force: true }); }
    catch { const p = Number(textOr(f, "")); if (Number.isInteger(p) && p > 0 && alive(p)) { rmSync(mine, { force: true }); return null; } rmSync(f, { force: true }); }
  }
  rmSync(mine, { force: true }); return null;
}
/** Is one of the owner's own set-up steps on the key screen now (they may ask to swap keys)? A question from the desktop does
 *  not count, nor does the lost-key step: a program there could keep one open. */
export function settingUp(run: string = KEY_PATHS.run, cmdline = (p: number) => textOr(`/proc/${p}/cmdline`, "")): boolean {
  const p = Number(textOr(join(run, "busy"), "")); return Number.isInteger(p) && p > 0 && /purser-key-setup\.mjs\0(?!lost\0)/.test(cmdline(p));
}
/** After a cancel the desktop may ask again only after a pause that grows, so no program can wear the owner down. */
export const PAUSES = [0, 5, 30, 120] as const;
export function mayAsk(state: { n: number; at: number } | null, now: number): boolean { return !state || now - state.at >= PAUSES[Math.min(state.n, PAUSES.length - 1)]! * 1000 || now < state.at; }
export function calm(run: string = KEY_PATHS.run, now = () => Date.now()) {
  const f = join(run, "cancelled"), read = () => { try { const j = JSON.parse(readFileSync(f, "utf8")) as { n: number; at: number }; return Number.isInteger(j.n) && Number.isFinite(j.at) ? j : null; } catch { return null; } };
  return { may: () => mayAsk(read(), now()), cancelled: () => writeFileSync(f, JSON.stringify({ n: Math.min((read()?.n ?? 0) + 1, 9), at: now() }), { mode: 0o600 }), fine: () => rmSync(f, { force: true }) };
}

const sh = (cmd: string, args: string[]) => new Promise<string>((ok, bad) => execFile(cmd, args, { timeout: 20_000 }, (e, out) => (e ? bad(e) : ok(String(out)))));
/** `known: false`: whoever is at the laptop has not signed in, so the owner's three words are not shown to them. */
/** Show the key screen, do the work, and go back to where the owner was, whatever happens. Null: the screen is in use. */
export async function withScreen<T>(user: string, work: (s: KeySteps) => Promise<T>, o: { known?: boolean } = {}): Promise<T | null> {
  mkdirSync(KEY_PATHS.run, { recursive: true, mode: 0o750 });
  const release = takeTurn(); if (!release) return null;
  const host = fileHost(user); let from = "1";
  try {
    from = /^\d{1,2}$/.exec((await sh("fgconsole", []).catch(() => "1")).trim())?.[0] ?? "1"; if (from === SCREEN_VT || from === LOST_VT) from = "1";
    writeFileSync(join(KEY_PATHS.run, "from"), from, { mode: 0o600 }); // for purser-key-tidy, when this program is ended
    const gid = Number(textOr("/etc/group", "").split("\n").find((l) => l.startsWith("purser-vaultui:"))?.split(":")[2] ?? NaN);
    const screen = await socketScreen({ path: join(KEY_PATHS.run, "screen.sock"), gid: Number.isInteger(gid) ? gid : null, look: host.record.read()?.look ?? PLAIN_LOOK, words: o.known === false ? null : words(), start: async () => { writeFileSync(join(KEY_PATHS.run, "xkb.env"), xkbEnv(textOr("/etc/X11/xorg.conf.d/00-keyboard.conf", "")), { mode: 0o644 }); await sh("systemctl", ["start", "purser-key-screen.service"]); await sh("chvt", [SCREEN_VT]); } });
    try { return await work(keySteps({ tools: keyTools(hostRunner(KEY_PATHS.run)), screen, host })); } finally { screen.close(); }
  } finally {
    await sh("chvt", [from]).catch(() => undefined);
    await sh("systemctl", ["stop", "purser-key-screen.service"]).catch(() => undefined);
    release();
  }
}
