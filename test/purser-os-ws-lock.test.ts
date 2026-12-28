// Purser OS Workstation's lock screen, login, top bar, notifications and Quick Settings (GNOME Shell 49), checked as
// files (GNOME cannot run here):
//   - the extension stays loaded on the lock screen (session-modes user + unlock-dialog), so its Purser styling holds
//     there; on lock it tears the user session's parts down (nothing opens an app or approves from a locked screen) and
//     shows only a status line in words: the guard, the vault, updates and Lockdown Mode, nothing reactive;
//   - the status line says no approvals, counts, names or versions to whoever stands at the laptop;
//   - the top bar's security indicator is Lockdown Mode on, off, or not checked (never "off" without a live answer);
//   - no GNOME blue: purser-gdm-background replaces GNOME's accent in the shell's own theme resource (refused when any
//     is left), and the extension's stylesheet carries Purser teal for every accent the shell draws;
//   - nothing is weakened: a fingerprint only unlocks the screen (GNOME's prompt), never approves; no face unlock.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { lockStatus, lockdownView } from "../appliance/workstation/rootfs/usr/share/gnome-shell/extensions/purser@purser.os/state.js";

const ROOT = "appliance/workstation/rootfs";
const EXT = `${ROOT}/usr/share/gnome-shell/extensions/purser@purser.os`;
const read = (p: string) => readFileSync(p, "utf8");
const ext = read(`${EXT}/extension.js`);
const lock = read(`${EXT}/lockscreen.js`);
const css = read(`${EXT}/stylesheet.css`);
const gdm = read(`${ROOT}/usr/libexec/purser/purser-gdm-background`);
const dconf = read(`${ROOT}/etc/dconf/db/local.d/00-purser`);
const meta = JSON.parse(read(`${EXT}/metadata.json`)) as Record<string, unknown>;

const NOW = Date.parse("2026-12-20T10:00:00Z");
const live = (o: Record<string, unknown> = {}) => ({ at: new Date(NOW - 5_000).toISOString(), guard: { state: "ok", incidents: 0 }, vault: { state: "ready" }, n1: "authenticated", approvals: { waiting: 0 }, update: { state: "current", due: false }, ...o });

/** The body of a method of the default export class (from its name to the next method at the same indentation). */
function method(name: string): string {
  const start = ext.indexOf(`\n  ${name}(`);
  expect(start, name).toBeGreaterThan(0);
  const rest = ext.slice(start + 1);
  const end = rest.slice(1).search(/\n {2}(?:\/\/ ----|[a-zA-Z_]+\([^)]*\) \{)/);
  return end < 0 ? rest : rest.slice(0, end + 1);
}

describe("the extension on the lock screen", () => {
  it("stays loaded there (user and unlock-dialog), so its Purser styling holds on the lock screen", () => {
    expect(meta["session-modes"]).toEqual(["user", "unlock-dialog"]);
    expect(meta["shell-version"]).toContain("49");
  });
  it("follows the session mode: on lock the user session's parts go and the status line comes; on unlock the reverse", () => {
    expect(method("enable")).toMatch(/this\._modeId = Main\.sessionMode\.connect\("updated", \(\) => this\._syncMode\(\)\);\s*this\._syncMode\(\);/);
    expect(method("disable")).toMatch(/Main\.sessionMode\.disconnect\(this\._modeId\)[\s\S]*this\._hideLock\(\);\s*this\._stopSession\(\);/);
    const sync = method("_syncMode");
    expect(sync).toMatch(/if \(Main\.sessionMode\.isLocked \|\| Main\.sessionMode\.currentMode === "unlock-dialog"\) \{\s*this\._stopSession\(\);\s*this\._showLock\(\);\s*\} else \{\s*this\._hideLock\(\);\s*this\._startSession\(\);/);
    expect(method("_showLock")).toContain("new LockStatus(readState, this._lastRaw)");
    expect(method("_hideLock")).toMatch(/this\._lock\?\.destroy\(\);\s*this\._lock = null;/);
    // Idempotent both ways: a second lock or unlock adds nothing twice and removes nothing that is not there.
    expect(method("_startSession")).toMatch(/^ {2}_startSession\(\) \{\s*if \(this\._indicator\) return;/);
    expect(method("_stopSession")).toMatch(/^ {2}_stopSession\(\) \{\s*if \(!this\._indicator && !this\._quick\) return;/);
    // On lock: no keybinding, no indicator menu, no Quick Settings tile, no idle hold (a Meet call holds idle, not a lock).
    const stop = method("_stopSession");
    for (const r of [/Main\.wm\.removeKeybinding\(LAUNCHER_KEY\)/, /this\._indicator\?\.destroy\(\)/, /this\._quick\?\.destroy\(\)/, /this\._release\(\)/, /this\._palette\?\.close\(\)/]) expect(stop, String(r)).toMatch(r);
  });
  it("the status line is seen, never touched: not reactive, outside the input region, no button, no app, no process", () => {
    expect(lock).toMatch(/new St\.Widget\(\{ style_class: "purser-lock-frame", reactive: false, can_focus: false/);
    expect(lock).toMatch(/new St\.BoxLayout\(\{ style_class: "purser-lock-status", reactive: false/);
    expect(lock).toContain("Main.layoutManager.addTopChrome(this._frame, { affectsInputRegion: false");
    expect(lock).not.toMatch(/St\.Button|reactive: true|connect\("(clicked|button-press-event|key-press-event)"|Subprocess|spawn|openApp|launch\(|DBus|Soup|https?:\/\//);
    expect(lock).not.toMatch(/approve\(|\/api\/approv|terms_sha256|signedApproval/);
  });
  it("reads only the local state file, asynchronously, and removes its poll and handler when it goes", () => {
    expect(ext).toMatch(/function readState\(done\) \{\s*const path = GLib\.build_filenamev\(\[GLib\.get_user_runtime_dir\(\), "purser", "state\.json"\]\);\s*Gio\.File\.new_for_path\(path\)\.load_contents_async\(/);
    expect(lock).toMatch(/GLib\.timeout_add_seconds\(GLib\.PRIORITY_LOW, LOCK_POLL_S,/);
    expect(lock).toContain("export const LOCK_POLL_S = 30;");
    expect(lock).toMatch(/destroy\(\) \{\s*this\._dead = true;\s*if \(this\._poll\) GLib\.source_remove\(this\._poll\);[\s\S]*Main\.layoutManager\.disconnect\(this\._monitorsId\)[\s\S]*this\._frame\?\.destroy\(\)/);
    expect(lock).toMatch(/this\._read\(\(raw\) => \{ if \(!this\._dead\) this\._draw\(raw\); \}\)/);
  });
  it("GNOME Shell 49 only: ES modules, no legacy imports, console.error not logError, no sync reads", () => {
    for (const f of readdirSync(EXT).filter((n) => n.endsWith(".js"))) {
      const src = read(join(EXT, f));
      expect(src, f).not.toMatch(/\bimports\.(gi|misc|ui)\b|\blogError\(|ExtensionUtils|imports\.lang|Lang\.Class|\.load_contents\(|_sync\(/);
    }
    expect(lock).toMatch(/^import St from "gi:\/\/St";$/m);
    expect(lock).toMatch(/^import \* as Main from "resource:\/\/\/org\/gnome\/shell\/ui\/main\.js";$/m);
  });
});

describe("the lock screen's status line (state.js lockStatus)", () => {
  it("the guard, the vault and updates, in words, with a level each", () => {
    const v = lockStatus(live(), NOW);
    expect(v.live).toBe(true);
    expect(v.items.map((i) => [i.id, i.value, i.level])).toEqual([["guard", "OK", "ok"], ["vault", "Ready", "ok"], ["updates", "None waiting", "ok"]]);
    expect(v.text).toBe("Guard: OK  ·  Vault: Ready  ·  Updates: None waiting");
    expect(v.lockdown).toBe(false);
  });
  it("updates: a staged one waits for the restart, and no check is 'Not checked', never 'None waiting'", () => {
    const u = (update: unknown) => lockStatus(live({ update }), NOW).items[2];
    expect(u({ state: "staged", due: true, version: "45.212" })).toMatchObject({ value: "Ready for the next restart", level: "warn" });
    expect(u({ state: "rolled_back", due: false, version: "45.212" })).toMatchObject({ value: "None waiting", level: "ok" });
    for (const x of [{ state: "not_checked", due: false }, { due: false }, {}, null, { state: "fine", due: false }]) expect(u(x), JSON.stringify(x)).toMatchObject({ value: "Not checked", level: "off" });
  });
  it("says no counts, approvals, names or versions to whoever stands at a locked laptop", () => {
    const v = lockStatus(live({ guard: { state: "incident", incidents: 7 }, approvals: { waiting: 12 }, update: { due: true, version: "2026.12.20" }, uptime: { down: [{ id: "cloud", label: "Purser Cloud" }] } }), NOW);
    expect(v.items.find((i) => i.id === "guard")).toMatchObject({ value: "Needs attention", level: "bad" });
    expect(v.items.find((i) => i.id === "updates")).toMatchObject({ value: "Ready to install", level: "warn" });
    expect(v.text).not.toMatch(/\d/);
    expect(v.text).not.toMatch(/approv|Purser Cloud|2026/i);
  });
  it("the vault's states; sealed waits (amber), degraded or down is not ready (red)", () => {
    expect(lockStatus(live({ vault: { state: "sealed" } }), NOW).items[1]).toMatchObject({ value: "Sealed", level: "warn" });
    for (const state of ["degraded", "down"]) expect(lockStatus(live({ vault: { state } }), NOW).items[1]).toMatchObject({ value: "Not ready", level: "bad" });
  });
  it("nothing is OK without a live answer: stale, missing or strange is Not checked everywhere, and no Lockdown claim", () => {
    for (const raw of [null, undefined, "x", 42, [], live({ at: "2020-01-01T00:00:00Z" }), live({ at: new Date(NOW + 3_600_000).toISOString() }), { guard: { state: "ok" } }]) {
      const v = lockStatus(raw, NOW);
      expect(v.live, JSON.stringify(raw)).toBe(false);
      expect(v.items.every((i) => i.value === "Not checked" && i.level === "off"), JSON.stringify(raw)).toBe(true);
      expect(v.lockdown).toBe(false);
    }
    expect(lockStatus(live({ guard: { state: "panic" }, vault: { state: "open" } }), NOW).items.slice(0, 2).map((i) => i.value)).toEqual(["Not checked", "Not checked"]);
  });
  it("Lockdown Mode is shown when on, first in the line", () => {
    const v = lockStatus(live({ lockdown: { on: true, since: "2026-12-20T08:15:00Z" } }), NOW);
    expect(v.lockdown).toBe(true);
    expect(v.text).toMatch(/ {2}· {2}Lockdown Mode on$/);
    expect(lock).toMatch(/if \(v\.lockdown\) this\._line\.add_child\(new St\.Label\(\{ style_class: "purser-lock-chip lockdown", text: "Lockdown Mode"/);
  });
});

describe("the top bar's security indicator (state.js lockdownView)", () => {
  it("on only when a live state says exactly true; off when it says otherwise; unknown without a live answer", () => {
    expect(lockdownView(live({ lockdown: { on: true, since: "2026-12-20T08:15:00Z" } }), NOW)).toEqual({ state: "on", label: "Lockdown", accessible: "Lockdown Mode is on since 08:15 UTC" });
    expect(lockdownView(live({ lockdown: { on: true } }), NOW)).toMatchObject({ state: "on", accessible: "Lockdown Mode is on" });
    for (const on of [false, "true", 1, null]) expect(lockdownView(live({ lockdown: { on } }), NOW).state, String(on)).toBe("off");
    expect(lockdownView(live(), NOW)).toMatchObject({ state: "off", label: "" });
    // A stale file that once said "on" is not shown as on, nor as off: the indicator cannot see the machine.
    expect(lockdownView(live({ at: "2020-01-01T00:00:00Z", lockdown: { on: true } }), NOW).state).toBe("unknown");
    expect(lockdownView(null, NOW).state).toBe("unknown");
  });
  it("is drawn in the indicator from the same state, named for a screen reader, and switches nothing", () => {
    expect(ext).toContain("const ld = lockdownView(this._raw, now);");
    expect(ext).toContain("this._shield.style_class = `purser-shield ${ld.state}`;");
    expect(ext).toContain("this._shield.accessible_name = ld.accessible;");
    expect(ext).toMatch(/box\.add_child\(this\._mark\);\s*box\.add_child\(this\._shield\);/);
    expect(ext).not.toMatch(/lockdown\.(on|off)"|purser-gated|set_boolean\("lockdown/);
    for (const sel of [".purser-shield {", ".purser-shield.on {", ".purser-shield.unknown .purser-shield-icon", ".purser-shield-label {"]) expect(css, sel).toContain(sel);
  });
});

describe("the Purser look: lock screen, notifications, Quick Settings, top bar", () => {
  it("the lock screen's clock and date in Purser type (Mona Sans, then Inter) on the login horizon (purser-login.jpg kept)", () => {
    expect(css).toMatch(/\.unlock-dialog-clock \.unlock-dialog-clock-time \{ font-family: "Mona Sans", "Inter", sans-serif; font-size: 88pt; font-weight: 640; letter-spacing: -0\.03em; color: #eef4f6; font-feature-settings: "tnum";/);
    expect(css).toMatch(/\.unlock-dialog-clock \.unlock-dialog-clock-date \{ font-family: "Mona Sans", "Inter", sans-serif;[^}]*color: #a5b8c5;/);
    expect(dconf).toContain("[org/gnome/desktop/screensaver]\npicture-uri='file:///usr/share/backgrounds/purser/purser-login.jpg'");
    expect(gdm).toContain('img="/usr/share/backgrounds/purser/purser-login.jpg"');
    for (const sel of [".purser-lock-frame {", ".purser-lock-status {", ".purser-lock-dot.ok", ".purser-lock-dot.bad", ".purser-lock-chip.lockdown"]) expect(css, sel).toContain(sel);
  });
  it("notifications: navy glass, white titles, Purser buttons (GNOME 49's selectors)", () => {
    for (const sel of [".message .message-header .message-source-title", ".message .message-close-button", ".notification-banner {", ".notification-button, .message-list-clear-button {", ".message:lower-in-stack", ".unlock-dialog-notifications-container .message"]) expect(css, sel).toContain(sel);
  });
  it("Quick Settings: GNOME 49's menu button and header in Purser teal; the Purser tile stays (teal when all holds)", () => {
    expect(css).toContain(".quick-toggle-has-menu .quick-toggle-menu-button:checked { background-color: #3fd0bf; color: #07121d; }");
    expect(css).toContain(".quick-toggle-menu .header .icon.active { background-color: #3fd0bf; color: #07121d; }");
    expect(css).toContain(".quick-toggle:checked, .quick-menu-toggle .quick-toggle:checked { background-color: #3fd0bf; color: #07121d; }");
    expect(css).toContain(".purser-quick:checked .quick-toggle, .quick-toggle.purser-quick:checked { background-color: #3fd0bf; color: #07121d; }");
    expect(ext).toMatch(/tile\.add_style_class_name\("purser-quick"\)/);
  });
  it("the top bar: near-black with a hairline in the session, see-through on the lock and login screens", () => {
    expect(css).toMatch(/#panel \{ background-color: rgba\(7, 18, 29, 0\.92\); border-bottom: 1px solid/);
    expect(css).toContain("#panel.unlock-screen, #panel.login-screen { background-color: transparent; border-bottom-color: transparent; }");
  });
  it("no GNOME blue in the extension: its accent and blues are not used; every accent the shell draws is Purser teal", () => {
    const rules = css.replace(/\/\*[\s\S]*?\*\//g, "");
    expect(rules).not.toMatch(/-st-accent|#3584e4|#1c71d8|#62a0ea|#1a5fb4|#99c1f1|@accent_color/i);
    for (const sel of [".toggle-switch:checked {", ".check-box:checked StIcon {", ".slider {", ".button:default, .button.default {", ".calendar .calendar-day.calendar-today {", ".candidate-box:selected {", "StEntry {"]) {
      const rule = rules.slice(rules.indexOf(sel), rules.indexOf("}", rules.indexOf(sel)));
      expect(rule, sel).toMatch(/#3fd0bf/);
    }
  });
});

describe("the login screen (purser-gdm-background)", () => {
  it("styles the login and the lock screen in the same rebuilt theme, with the bar and Quick Settings to match", () => {
    for (const s of [".login-dialog .login-dialog-prompt-entry", ".login-dialog .login-dialog-button.default", ".unlock-dialog-clock .unlock-dialog-clock-time", "#panel.login-screen, #panel.unlock-screen { background-color: transparent; }", ".quick-toggle:checked { background-color: #3fd0bf; color: #07121d; }", ".login-dialog .login-dialog-user-list-item:logged-in .user-icon { border-color: #3fd0bf; }"]) expect(gdm, s).toContain(s);
    expect(gdm).toContain("sed -i -e 's/-st-accent-fg-color/#07121d/g' -e 's/-st-accent-color/#3fd0bf/g' \"$out\"");
    expect(spawnSync("bash", ["-n", `${ROOT}/usr/libexec/purser/purser-gdm-background`]).status).toBe(0);
  });

  const hasGlib = spawnSync("sh", ["-c", "command -v glib-compile-resources && command -v gresource"]).status === 0;
  const dirs: string[] = [];
  const tmp = () => { const d = mkdtempSync(join(tmpdir(), "purser-gdm-")); dirs.push(d); return d; };
  afterAll(() => { for (const d of dirs) rmSync(d, { recursive: true, force: true }); });
  /** A fake GNOME theme resource with the given dark stylesheet; returns the root and the script's result. */
  function run(darkCss: string) {
    const root = tmp(), src = tmp();
    mkdirSync(join(root, "usr/share/gnome-shell"), { recursive: true });
    mkdirSync(join(root, "usr/share/backgrounds/purser"), { recursive: true });
    writeFileSync(join(root, "usr/share/backgrounds/purser/purser-login.jpg"), "jpg");
    writeFileSync(join(src, "gnome-shell-dark.css"), darkCss);
    writeFileSync(join(src, "gnome-shell-light.css"), ".toggle-switch:checked { background: -st-accent-color; color: -st-accent-fg-color; }\n");
    writeFileSync(join(src, "theme.xml"), '<?xml version="1.0"?><gresources><gresource prefix="/org/gnome/shell/theme"><file>gnome-shell-dark.css</file><file>gnome-shell-light.css</file></gresource></gresources>');
    const res = join(root, "usr/share/gnome-shell/gnome-shell-theme.gresource");
    expect(spawnSync("sh", ["-c", 'glib-compile-resources --sourcedir="$1" --target="$2" "$3"', "sh", src, res, join(src, "theme.xml")]).status).toBe(0);
    const before = readFileSync(res);
    const r = spawnSync("bash", [`${ROOT}/usr/libexec/purser/purser-gdm-background`, root], { encoding: "utf8" });
    const extract = (f: string) => spawnSync("gresource", ["extract", res, `/org/gnome/shell/theme/${f}`], { encoding: "utf8" }).stdout;
    return { r, extract, unchanged: () => readFileSync(res).equals(before) };
  }
  it.skipIf(!hasGlib)("replaces GNOME's accent with Purser teal in every stylesheet of the theme, functions included", () => {
    const { r, extract } = run(".quick-toggle:checked { background-color: -st-accent-color; color: -st-accent-fg-color; }\n.x { background-color: st-transparentize(-st-accent-color, 0.7); }\n");
    expect(r.status, r.stderr).toBe(0);
    for (const f of ["gnome-shell-dark.css", "gnome-shell-light.css"]) {
      const out = extract(f);
      expect(out, f).not.toContain("-st-accent");
      expect(out, f).toContain("Purser OS: the lock screen, the same type as the login");
    }
    expect(extract("gnome-shell-dark.css")).toContain(".quick-toggle:checked { background-color: #3fd0bf; color: #07121d; }\n.x { background-color: st-transparentize(#3fd0bf, 0.7); }");
  });
  it.skipIf(!hasGlib)("refuses, and leaves GNOME's resource as it was, when any GNOME accent would be left (a new keyword)", () => {
    const root = run(".y { color: -st-accent-bg-color; }\n");
    expect(root.r.status).not.toBe(0);
    expect(root.r.stderr).toMatch(/GNOME's accent is left in .*gnome-shell-dark\.css: refused/);
    expect(root.unchanged()).toBe(true);
  });
});

describe("nothing is weakened", () => {
  it("a fingerprint only unlocks the screen through GNOME's own prompt: the shell code never asks fprintd, never approves", () => {
    for (const f of readdirSync(EXT).filter((n) => n.endsWith(".js"))) {
      const src = read(join(EXT, f));
      expect(src, f).not.toMatch(/fprint|Fprint|net\.reactivated|Gdm\.|UserVerifier|authPrompt|approve\(|\/api\/approv|terms_sha256|signedApproval/);
    }
    expect(ext).toContain("Approvals are made on the vault's screen, never here");
  });
  it("no face unlock anywhere in the image (no howdy, no face PAM module)", () => {
    const containerfile = read("appliance/workstation/Containerfile");
    expect(containerfile).not.toMatch(/howdy|pam_face|facerecognition/i);
    const pam = spawnSync("grep", ["-rliE", "howdy|pam_face", ROOT], { encoding: "utf8" });
    expect(pam.stdout.trim()).toBe("");
    expect(lock).toMatch(/a fingerprint only unlocks the screen, never approves; no face unlock/);
  });
  it("the lock stays as it was: at once, not switchable, no notification text on the lock screen", () => {
    expect(dconf).toContain("lock-delay=uint32 0");
    expect(dconf).toContain("[org/gnome/desktop/notifications]\nshow-in-lock-screen=false");
    expect(read(`${ROOT}/etc/dconf/db/local.d/locks/purser`)).toContain("/org/gnome/desktop/notifications/show-in-lock-screen");
  });
});
