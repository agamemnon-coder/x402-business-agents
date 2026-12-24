// The files behind "Your key" on the real machine, and the turn-taking around the key screen. Root only, but for the
// record (dates and counts). Every write is a new file renamed over the old one, so a power cut leaves one or the other.
import { execFile } from "node:child_process";
import { chmodSync, closeSync, existsSync, fsyncSync, linkSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { emptyRecord, KEY_AT_START, parseRecord, PLAIN_LOOK, RECORD_FILE } from "./facts.js";
import { hostRunner } from "./run.js";
import { socketScreen } from "./screen.js";
import { keySteps, type Host, type KeySteps } from "./setup.js";
import { keyTools, withMappings } from "./tools.js";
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
  const p = (f: string) => join(root || "/", f), dir = p(KEY_PATHS.dir), rec = p(KEY_PATHS.record), doors = join(dir, "vault", `${user}.json`), signer = join(dir, "sign", user), truth = join(dir, "login", user);
  mkdirSync(dir, { recursive: true, mode: 0o755 }); for (const d of ["vault", "sign", "aside", "login"]) mkdirSync(join(dir, d), { recursive: true, mode: 0o700 });
  return {
    user, now, keyAtStart: KEY_AT_START,
    mappings: { read: () => textOr(p(KEY_PATHS.mappings), ""), kept: () => (existsSync(truth) ? readFileSync(truth, "utf8") : null), write: (t) => {
      // /etc belongs to one version of the system, /var to the laptop: going back a version brings an old /etc back, with a
      // key on trial or a lost one in it. So the owner's line is kept in /var first, and each start makes /etc match it.
      const mine = linesOf(t, user);
      try { writeWhole(truth, mine, 0o600); } catch (e) {
        if (mine) throw e;
        // Taking keys off must work on a full disk too: emptying a file asks for no room.
        try { if (existsSync(truth)) truncateSync(truth); } catch { /* the line in /etc still goes, below */ }
      }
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
/** Only this user's lines of the list of login keys. */
export const linesOf = (text: string, user: string) => text.split("\n").filter((l) => l.startsWith(`${user}:`)).map((l) => `${l}\n`).join("");
/** At each start: the owner's line in /etc is made what /var says. True when it was not. Without a kept line (nothing was
 *  ever set up on this version) /etc is left as it is, and kept from then on. */
export function matchKept(host: Host): boolean {
  const now = host.mappings.read(), kept = host.mappings.kept(), mine = linesOf(now, host.user);
  if (kept === null) { if (mine) host.mappings.write(now); return false; }
  if (kept === mine) return false;
  host.mappings.write(withMappings(now, host.user, []) + linesOf(kept, host.user)); return true;
}
/** Is the owner's desktop in front of someone now, and not locked? What can not be read counts as locked. The key screen
 *  is not for whoever finds a locked laptop with a key in it. `front` false: only the lock, for when the key screen is in front. */
export async function desktopOpen(user: string, run: (args: string[]) => Promise<string> = (a) => sh("loginctl", a), front = true): Promise<boolean> {
  try {
    const id = (await run(["show-user", user, "-p", "Display", "--value"])).trim(); if (!/^[\w-]{1,32}$/.test(id)) return false;
    const s = (await run(["show-session", id, "-p", "Active", "-p", "LockedHint"])).split("\n").map((l) => l.trim());
    return (!front || s.includes("Active=yes")) && s.includes("LockedHint=no");
  } catch { return false; }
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
/** Takes the turn, or says no: two questions at once on one screen would let one hide behind the other. A turn left by a
 *  dead program is not taken over: purser-key-tidy, which runs whenever such a program ends, first brings the owner back
 *  and removes what was typed, and ends the turn last. */
export function takeTurn(run: string = KEY_PATHS.run, pid = process.pid): (() => void) | null {
  // The number is in the file before the file has its name, so nobody ever sees an empty one.
  const f = join(run, "busy"), mine = join(run, `busy.${pid}`); writeFileSync(mine, String(pid), { mode: 0o600 });
  try { linkSync(mine, f); return () => rmSync(f, { force: true }); } catch { return null; } finally { rmSync(mine, { force: true }); }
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
/** `known: false`: whoever is at the laptop has not signed in, so the owner's three words are not shown to them.
 *  Show the key screen, do the work, and go back to where the owner was, whatever happens. Null: the screen is in use. */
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
