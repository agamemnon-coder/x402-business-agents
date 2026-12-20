// Purser Terminal and Purser Files as the system's own (appliance/workstation): Ptyxis is out of the image; Nautilus stays
// installed and hidden only for the file chooser portal (open and save dialogs), never as a launcher.
//   - purser-terminal (GJS, VTE for GTK 4): an ES module, the Purser palette and profile (terminal-core.js), never as
//     root, no network of its own; purser-desk's terminal.open starts it, never Ptyxis.
//   - purser-filemanager1 (org.freedesktop.FileManager1): ShowFolders and ShowItems only, file:// paths inside the
//     owner's home only (the refusals first), and it opens nothing but Purser Files.
//   - inode/directory opens Purser Files; no launcher, favourite or folder of the app grid names Ptyxis or Nautilus.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { transform } from "esbuild";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { PALETTE } from "../appliance/shell/src/brand.js";

const spawned = vi.hoisted(() => [] as { cmd: string; args: string[] }[]);
vi.mock("node:child_process", async (importOriginal) => {
  const real = await importOriginal<typeof import("node:child_process")>();
  const fake = () => ({ on: () => undefined, unref: () => undefined });
  return { ...real, spawn: (cmd: string, args: string[] = []) => { spawned.push({ cmd, args: [...args] }); return fake(); } };
});
const { liveBackend } = await import("../appliance/workstation/src/live.js");
const { PURSER_TERMINAL, terminalArgs, purserTerminal } = await import("../appliance/workstation/src/securityTools.js");

const WS = "appliance/workstation", ROOT = `${WS}/rootfs`;
const read = (p: string) => readFileSync(p, "utf8");
const TERMINAL = `${ROOT}/usr/libexec/purser/purser-terminal`, FM1 = `${ROOT}/usr/libexec/purser/purser-filemanager1`;

type Core = {
  PROFILE: { name: string; font: string; size: number; padding: readonly number[]; scrollback: number };
  COLORS: { foreground: string; background: string; cursor: string; header: string; palette: readonly string[] };
  css: () => string; zoom: (s: number, d: number) => number; ZOOM: { min: number; max: number };
  parseArgs: (a: string[]) => { cwd: string | null; title: string | null; command: string[] | null; errors: string[] };
  exitNote: (s: number) => string;
  subtitle: (o: { user: string; host: string; shell: string; cwd: string; home: string }) => string;
  realPath: (p: string, readlink: (p: string) => string | null) => string | null;
  safeCwd: (reported: string, home: string, readlink: (p: string) => string | null, isDir: (p: string) => boolean) => string | null;
};
type Open = {
  PURSER_APP: string; MAX_WINDOWS: number; FILEMANAGER1_XML: string;
  uriToPath: (u: unknown) => string | null; toPath: (x: unknown) => string | null; insideHome: (p: string, h: string) => boolean;
  plan: (m: string, uris: string[], home: string) => { open: string[][]; refused: string[] };
  filesQuery: (folder: unknown, item?: unknown) => string;
  unsafeText: (s: unknown) => boolean; RATE_MAX: number; RATE_TOTAL: number; RATE_WINDOW_MS: number;
  rateLimiter: (o?: { max?: number; total?: number; windowMs?: number; senders?: number }) => { take: (sender: string, n: number, now: number) => number };
};
const core = async () => (await import(join(process.cwd(), ROOT, "usr/share/purser/app/terminal-core.js"))) as Core;
const opener = async () => (await import(join(process.cwd(), ROOT, "usr/share/purser/app/files-open.js"))) as Open;
/** A script's lines without its comments: what it runs, not what it says. */
const code = (text: string) => text.split("\n").filter((l) => !/^\s*(\/\/|#|\/\*|\*)/.test(l)).join("\n");

describe("purser-terminal: a real terminal (VTE), an ES module, never root, no network of its own", () => {
  const src = read(TERMINAL);
  it("is an executable GJS ES module that parses", async () => {
    expect(src.split("\n")[0]).toBe("#!/usr/bin/env -S gjs -m");
    expect(statSync(TERMINAL).mode & 0o777).toBe(0o755);
    await expect(transform(src, { format: "esm", loader: "js" })).resolves.toBeTruthy();
    expect(src).toMatch(/^import \{[^}]+\} from "file:\/\/\/usr\/share\/purser\/app\/terminal-core\.js";$/m);
  });
  it("uses VTE for GTK 4: a Vte.Terminal per tab, the shell in a pty", () => {
    expect(src).toContain('import Vte from "gi://Vte?version=3.91";');
    expect(src).toContain("new Vte.Terminal(");
    expect(src).toContain("t.spawn_async(Vte.PtyFlags.DEFAULT, dir, argv,");
    expect(src).toContain("Vte.get_user_shell()");
    expect(src).toContain("new Adw.TabView()");
  });
  it("sets the Purser palette, the font and the padding on every tab", () => {
    expect(src).toContain("t.set_colors(rgba(COLORS.foreground), rgba(COLORS.background), palette);");
    expect(src).toContain("const palette = COLORS.palette.map(rgba);");
    expect(src).toContain("Pango.FontDescription.from_string(`${PROFILE.font} ${PROFILE.size}`)");
    expect(src).toContain("provider.load_from_string(css());");
  });
  it("tabs, copy and paste, font zoom on the keys the owner knows; the cheat-sheet from the menu", () => {
    for (const [accel, name] of [["<Control><Shift>t", "new-tab"], ["<Control><Shift>w", "close-tab"], ["<Control><Shift>c", "copy"], ["<Control><Shift>v", "paste"], ["<Control>plus", "zoom-in"], ["<Control>minus", "zoom-out"], ["<Control>0", "zoom-reset"]]) {
      expect(src, accel).toContain(`["${accel}", "${name}"]`);
      expect(src, name).toContain(`action("${name}",`);
    }
    expect(src).toContain("propagation_phase: Gtk.PropagationPhase.CAPTURE");
    expect(src).toContain('s4.append("Commands cheat-sheet", "win.commands");');
    expect(src).toContain('Gio.Subprocess.new(["/usr/libexec/purser/purser-app", "terminal"], Gio.SubprocessFlags.NONE)');
    expect(src).toContain("PROFILE · ${PROFILE.name.toUpperCase()}");
  });
  it("refuses to run as root before it opens anything, and asks for no privilege itself", () => {
    const guard = src.indexOf("if (new Gio.Credentials().get_unix_user() === 0 || GLib.get_user_name() === \"root\")");
    expect(guard).toBeGreaterThan(0);
    expect(src.slice(guard, guard + 300)).toContain("System.exit(1);");
    expect(guard).toBeLessThan(src.indexOf("new Adw.Application("));
    expect(code(src)).not.toMatch(/\b(run0|sudo|pkexec|setuid|setgid|doas)\b|\bsu -/);
  });
  it("has no network of its own: no web view, no URL opened, hyperlinks off", () => {
    expect(src).toContain("t.set_allow_hyperlink(false);");
    expect(code(src)).not.toMatch(/WebKit|Soup|launch_default_for_uri|show_uri|UriLauncher|https?:\/\/|Gio\.Socket|SocketClient/);
  });
});

describe("terminal-core.js: the Purser profile and the command line", () => {
  it("the 16 colours are the Purser palette: navy background, ink, the status colours", async () => {
    const { COLORS, PROFILE } = await core();
    expect(COLORS.palette).toHaveLength(16);
    for (const c of [...COLORS.palette, COLORS.foreground, COLORS.background, COLORS.cursor]) expect(c).toMatch(/^#[0-9a-f]{6}$/);
    expect(COLORS.background).toBe(PALETTE.bgTop);
    expect(COLORS.foreground).toBe(PALETTE.ink);
    expect(COLORS.header).toBe(PALETTE.bgBottom);
    expect(COLORS.cursor).toBe(PALETTE.info);
    expect([COLORS.palette[1], COLORS.palette[2], COLORS.palette[3], COLORS.palette[4], COLORS.palette[5], COLORS.palette[7]]).toEqual([PALETTE.bad, PALETTE.ok, PALETTE.warn, PALETTE.info, PALETTE.violet, PALETTE.muted]);
    expect(PROFILE).toMatchObject({ name: "Purser", font: "JetBrains Mono" });
    expect(Object.isFrozen(COLORS.palette)).toBe(true);
  });
  it("the stylesheet pads the terminal and paints the header in the palette", async () => {
    const { css, PROFILE } = await core();
    expect(css()).toContain(`vte-terminal { padding: ${PROFILE.padding[0]}px ${PROFILE.padding[1]}px; }`);
    expect(css()).toContain(`background: ${PALETTE.bgTop}`);
  });
  it("takes Ptyxis's subset of options and says what it does not know", async () => {
    const { parseArgs } = await core();
    expect(parseArgs(["--new-window", "--working-directory", "/home/max/repo"])).toEqual({ cwd: "/home/max/repo", title: null, command: null, errors: [] });
    expect(parseArgs(["--working-directory=/tmp", "--", "fprintd-enroll"])).toMatchObject({ cwd: "/tmp", command: ["fprintd-enroll"], errors: [] });
    expect(parseArgs(["-d", "/srv", "--title", "Claude", "--", "/usr/bin/purser-claude", "--x"])).toMatchObject({ cwd: "/srv", title: "Claude", command: ["/usr/bin/purser-claude", "--x"] });
    expect(parseArgs(["--evil"]).errors).toEqual(["unknown option: --evil"]);
    expect(parseArgs(["--working-directory"]).errors).toEqual(["--working-directory needs a value"]);
    expect(parseArgs(["--title", "a\u001b]0;x\u0007"]).title).toBeNull();
    expect(parseArgs(["--"]).command).toBeNull();
  });
  it("zooms by steps between half and three times, and back", async () => {
    const { zoom, ZOOM } = await core();
    let s = 1;
    for (let i = 0; i < 40; i++) s = zoom(s, 1);
    expect(s).toBe(ZOOM.max);
    for (let i = 0; i < 80; i++) s = zoom(s, -1);
    expect(s).toBe(ZOOM.min);
    expect(zoom(2.2, 0)).toBe(1);
  });
  it("a finished command says how it ended; the header names who, where and the shell", async () => {
    const { exitNote, subtitle } = await core();
    expect(exitNote(0)).toContain("[finished.");
    expect(exitNote(2 << 8)).toContain("exited with status 2");
    expect(exitNote(9)).toContain("stopped by signal 9");
    expect(subtitle({ user: "max", host: "purser-ws", shell: "/bin/bash", cwd: "/home/max/repo", home: "/home/max" })).toBe("max@purser-ws · bash · ~/repo");
    expect(subtitle({ user: "max", host: "h", shell: "/usr/bin/zsh", cwd: "/home/maxine", home: "/home/max" })).toBe("max@h · zsh · /home/maxine");
  });
});

describe("a new tab follows the shell's folder (OSC 7) only inside the home, links resolved", () => {
  // A small tree: /home -> /var/home (Silverblue), a link out of the home, a link loop.
  const links: Record<string, string> = { "/home": "var/home", "/var/home/max/out": "/etc", "/var/home/max/up": "../..", "/var/home/max/repo-link": "Code/repo", "/var/home/max/loop": "loop" };
  const dirs = new Set(["/var/home/max", "/var/home/max/Code/repo", "/etc", "/var", "/"]);
  const readlink = (p: string) => links[p] ?? null;
  const isDir = (p: string) => dirs.has(p);
  it("resolves every link on the way, like realpath", async () => {
    const { realPath } = await core();
    expect(realPath("/home/max/repo-link", readlink)).toBe("/var/home/max/Code/repo");
    expect(realPath("/home/max/out/passwd", readlink)).toBe("/etc/passwd");
    expect(realPath("/home/max/up", readlink)).toBe("/var");
    expect(realPath("/home/max/loop", readlink)).toBeNull();
    expect(realPath("relative", readlink)).toBeNull();
  });
  it("answers the folder only when it is real and inside the home; otherwise the starting folder is used", async () => {
    const { safeCwd } = await core();
    expect(safeCwd("/home/max/repo-link", "/home/max", readlink, isDir)).toBe("/var/home/max/Code/repo");
    expect(safeCwd("/var/home/max", "/home/max", readlink, isDir)).toBe("/var/home/max");
    for (const bad of ["/etc", "/home/max/out", "/home/max/up", "/home/max/loop", "/home/max/missing", "/home/maxine", "/home/max/../..", "relative", "/home/max/a\u202eb"]) expect(safeCwd(bad, "/home/max", readlink, isDir), bad).toBeNull();
    expect(safeCwd("/etc", "/", readlink, isDir)).toBeNull();
    const src = read(TERMINAL);
    expect(src).toContain("safeCwd(GLib.filename_from_uri(u)[0], HOME, readlink, isDir)");
    expect(src).toContain('action("new-tab", () => { const t = current(); addTab((t && cwdOf(t)) || startDir, null); });');
    expect(src.match(/get_current_directory_uri\(\)/g)).toHaveLength(1);
  });
});

describe("terminal.open starts purser-terminal, never Ptyxis", () => {
  beforeEach(() => { spawned.length = 0; });
  it("in the home, with a command, and for what needs the administrator", async () => {
    const live = liveBackend();
    expect((await live.calls["terminal.open"]!({ where: "home" }, { role: "operator" })).ok).toBe(true);
    expect((await live.calls["terminal.open"]!({ run: "fprintd-enroll" }, { role: "operator" })).ok).toBe(true);
    const mine = spawned.filter((s) => s.cmd === PURSER_TERMINAL);
    expect(mine).toHaveLength(2);
    expect(mine[0]!.args.slice(0, 2)).toEqual(["--new-window", "--working-directory"]);
    expect(mine[0]!.args).not.toContain("--");
    expect(mine[1]!.args.slice(-2)).toEqual(["--", "fprintd-enroll"]);
    expect(purserTerminal(["run0", "bootc", "status"])).toBe(true);
    expect(spawned.at(-1)).toEqual({ cmd: PURSER_TERMINAL, args: ["--new-window", "--", "run0", "bootc", "status"] });
    expect(spawned.some((s) => /ptyxis/i.test(s.cmd))).toBe(false);
    await expect(live.calls["terminal.open"]!({ where: "/etc" }, { role: "operator" })).rejects.toThrow();
  });
  it("its argv is the options purser-terminal takes, nothing else", async () => {
    const { parseArgs } = await core();
    expect(PURSER_TERMINAL).toBe("/usr/libexec/purser/purser-terminal");
    expect(existsSync(`${ROOT}${PURSER_TERMINAL}`)).toBe(true);
    for (const a of [terminalArgs("/home/max"), terminalArgs("/home/max/repo", ["/usr/bin/purser-claude"]), terminalArgs(null, ["fprintd-enroll"])]) expect(parseArgs(a).errors, a.join(" ")).toEqual([]);
    expect(parseArgs(terminalArgs("/home/max/repo", ["/usr/bin/purser-claude"]))).toMatchObject({ cwd: "/home/max/repo", command: ["/usr/bin/purser-claude"] });
  });
});

describe("purser-filemanager1: \"Show in Files\" opens Purser Files, inside the home only", () => {
  const HOME = "/home/max";
  it("refuses every path outside the home, every other scheme or host, every . or .. and every control character", async () => {
    const { plan, uriToPath, insideHome } = await opener();
    const bad = ["file:///etc", "file:///etc/passwd", "file:///home/maxine/x", "file:///home/max/../../etc", "file:///home/max/./x", "file:///home/max/%2e%2e/%2e%2e/etc", "file:///home/max%00/x",
      "file:///home/max/a%0Ab", "file://evil.example/home/max/x", "https://example.com/home/max", "/home/max/Documents", "home/max", "file:/home/max", "file:///", ""];
    for (const m of ["ShowFolders", "ShowItems"]) {
      const r = plan(m, bad, HOME);
      expect(r.open, m).toEqual([]);
      expect(r.refused, m).toEqual(bad);
    }
    expect(uriToPath("file:///home/max/%E2%82%AC%20x")).toBe("/home/max/€ x");
    expect(uriToPath("file://localhost/home/max/")).toBe("/home/max");
    expect(insideHome("/home/max", "/")).toBe(false);
    expect(insideHome("/home/max/x", "relative")).toBe(false);
    expect(plan("ShowItemProperties", ["file:///home/max/x"], HOME)).toEqual({ open: [], refused: ["file:///home/max/x"] });
  });
  it("opens only Purser Files: the folder, or the item's folder with the item selected", async () => {
    const { plan, PURSER_APP, MAX_WINDOWS } = await opener();
    expect(PURSER_APP).toBe("/usr/libexec/purser/purser-app");
    expect(plan("ShowFolders", ["file:///home/max/Documents/", "file:///home/max/Documents"], HOME)).toEqual({ open: [[PURSER_APP, "files", "/home/max/Documents"]], refused: [] });
    expect(plan("ShowItems", ["file:///home/max/Documents/Pilot%20contract.md", "file:///home/max"], HOME).open).toEqual([[PURSER_APP, "files", "/home/max/Documents", "/home/max/Documents/Pilot contract.md"], [PURSER_APP, "files", "/home/max"]]);
    const many = Array.from({ length: MAX_WINDOWS + 3 }, (_, i) => `file:///home/max/d${i}`);
    expect(plan("ShowFolders", many, HOME)).toMatchObject({ refused: many.slice(MAX_WINDOWS) });
    for (const argv of plan("ShowItems", many, HOME).open) expect(argv.slice(0, 2)).toEqual([PURSER_APP, "files"]);
  });
  it("refuses C1 controls and bidirectional marks in a path, and in a terminal title", async () => {
    const { plan, unsafeText } = await opener();
    const { parseArgs } = await core();
    for (const ch of ["\u0085", "\u009b", "\u200e", "\u200f", "\u202a", "\u202b", "\u202c", "\u202d", "\u202e", "\u2066", "\u2067", "\u2068", "\u2069", "\u007f", "\u0000"]) {
      const uri = `file:///home/max/${encodeURIComponent(`invoice${ch}fdp.exe`)}`;
      expect(plan("ShowItems", [uri], HOME), JSON.stringify(ch)).toEqual({ open: [], refused: [uri] });
      expect(unsafeText(`a${ch}b`), JSON.stringify(ch)).toBe(true);
      expect(parseArgs(["--title", `Claude${ch}x`]).title, JSON.stringify(ch)).toBeNull();
    }
    expect(unsafeText("Facturen 2026 · € é 中")).toBe(false);
    expect(plan("ShowFolders", ["file:///home/max/Facturen%202026%20%C3%A9"], HOME).open).toHaveLength(1);
  });
  it("limits each caller to 8 windows in 10 seconds, every caller together to 24; refuses the rest", async () => {
    const { rateLimiter, RATE_MAX, RATE_TOTAL, RATE_WINDOW_MS } = await opener();
    expect([RATE_MAX, RATE_TOTAL, RATE_WINDOW_MS]).toEqual([8, 24, 10000]);
    const l = rateLimiter();
    expect(l.take(":1.10", 5, 0)).toBe(5);
    expect(l.take(":1.10", 5, 1000)).toBe(3);
    expect(l.take(":1.10", 1, 9999)).toBe(0);
    expect(l.take(":1.11", 8, 2000)).toBe(8); // another caller has its own count
    expect(l.take(":1.10", 8, 10000)).toBe(5); // the first five left the window
    expect(l.take(":1.10", 8, 11000)).toBe(3);
    // New connections do not multiply it: every caller together stops at 24.
    const g = rateLimiter();
    let opened = 0;
    for (let i = 0; i < 20; i++) opened += g.take(`:1.${100 + i}`, 8, 500);
    expect(opened).toBe(RATE_TOTAL);
    expect(g.take(":1.200", 1, 500 + RATE_WINDOW_MS)).toBe(1);
    expect(l.take(":1.12", -3, 20000)).toBe(0);
    expect(l.take(":1.12", Number.NaN, 20000)).toBe(0);
    const src = read(FM1);
    expect(src).toContain("const allowed = limit.take(invocation.get_sender(), p.open.length, GLib.get_monotonic_time() / 1000);");
    expect(src).toContain("for (const argv of p.open.slice(0, allowed))");
    expect(src).toContain('"org.freedesktop.DBus.Error.LimitsExceeded"');
  });
  it("holds org.freedesktop.FileManager1 for the whole session, so a running Nautilus never answers \"Show in Files\"", () => {
    const src = read(FM1);
    expect(src).toContain("Gio.bus_own_name(Gio.BusType.SESSION, NAME, Gio.BusNameOwnerFlags.REPLACE,");
    expect(code(src)).not.toMatch(/ALLOW_REPLACEMENT|DO_NOT_QUEUE|timeout_add|IDLE/);
    expect(code(src)).not.toMatch(/\(\) => loop\.quit\(\)\);/); // losing the name never ends it: it stays queued
    expect(src).toContain("(conn) => { if (!conn) loop.quit();");
    const unit = read(`${ROOT}/usr/lib/systemd/user/purser-filemanager1.service`);
    expect(unit).toMatch(/^ExecStart=\/usr\/libexec\/purser\/purser-filemanager1$/m);
    expect(unit).toMatch(/^Type=exec$/m);
    expect(unit).toMatch(/^Restart=on-failure$/m);
    expect(unit).toMatch(/^KillMode=process$/m);
    expect(unit).toMatch(/^\[Install\]\nWantedBy=graphical-session\.target$/m);
    const cf = read(`${WS}/Containerfile`);
    expect(cf).toMatch(/systemctl --global enable [^;]*\bpurser-filemanager1\.service\b/);
    expect(cf).toContain('grep -qx "Exec=/usr/libexec/purser/purser-filemanager1" /usr/share/dbus-1/services/org.freedesktop.FileManager1.service');
    expect(cf.indexOf("COPY workstation/rootfs/ /")).toBeLessThan(cf.indexOf('grep -qx "Exec=/usr/libexec/purser/purser-filemanager1"'));
  });
  it("serves ShowFolders and ShowItems only, owns the name by D-Bus activation, never as root, spawns only what plan says", async () => {
    const { FILEMANAGER1_XML } = await opener();
    expect([...FILEMANAGER1_XML.matchAll(/<method name="([A-Za-z]+)">/g)].map((m) => m[1])).toEqual(["ShowFolders", "ShowItems"]);
    expect(FILEMANAGER1_XML).toContain('<interface name="org.freedesktop.FileManager1">');
    const src = read(FM1);
    expect(src.split("\n")[0]).toBe("#!/usr/bin/env -S gjs -m");
    expect(statSync(FM1).mode & 0o777).toBe(0o755);
    await expect(transform(src, { format: "esm", loader: "js" })).resolves.toBeTruthy();
    expect(src).toContain('import { FILEMANAGER1_XML, plan, rateLimiter } from "file:///usr/share/purser/app/files-open.js";');
    expect(src).toContain("const p = plan(method, uris, GLib.get_home_dir());");
    expect(src).toContain('invocation.return_dbus_error("org.freedesktop.DBus.Error.AccessDenied"');
    expect(src).toContain('ShowFoldersAsync(params, invocation) { answer("ShowFolders", params, invocation); },');
    expect(src.indexOf("get_unix_user() === 0")).toBeGreaterThan(0);
    expect(src.indexOf("get_unix_user() === 0")).toBeLessThan(src.indexOf("Gio.bus_own_name("));
    expect(code(src).match(/spawnv?\(|Subprocess\.new|AppInfo|launch_/g)).toEqual(["spawnv("]);
    expect(read(`${ROOT}/usr/share/dbus-1/services/org.freedesktop.FileManager1.service`)).toBe("[D-BUS Service]\nName=org.freedesktop.FileManager1\nExec=/usr/libexec/purser/purser-filemanager1\nSystemdService=purser-filemanager1.service\n");
  });
  it("purser-app takes the folder as a query Purser Files reads; a non-path adds nothing", async () => {
    const { filesQuery, toPath } = await opener();
    expect(filesQuery("file:///home/max/Documents")).toBe("&at=%2Fhome%2Fmax%2FDocuments");
    expect(filesQuery("/home/max/Documents", "/home/max/Documents/a&b=c.txt")).toBe("&at=%2Fhome%2Fmax%2FDocuments&select=%2Fhome%2Fmax%2FDocuments%2Fa%26b%3Dc.txt");
    expect(filesQuery("/home/max/Documents", "/etc/passwd")).toBe("&at=%2Fhome%2Fmax%2FDocuments");
    for (const x of [undefined, "", "relative", "https://x/y", "/a/../b", "#files"]) expect(filesQuery(x), String(x)).toBe("");
    expect(toPath("file:///media/max/USB")).toBe("/media/max/USB");
    expect(read(`${ROOT}/usr/libexec/purser/purser-app`)).toContain('import { filesQuery } from "file:///usr/share/purser/app/files-open.js";');
  });
});

describe("the image: Ptyxis out, Nautilus hidden (the file chooser portal only), Purser's own in their place", () => {
  const containerfile = read(`${WS}/Containerfile`);
  it("the Containerfile adds VTE for GTK 4, removes ptyxis, keeps nautilus hidden for the portal, then checks GNOME still stands", () => {
    expect(containerfile).toMatch(/dnf -y install \$ca --setopt=install_weak_deps=False \$common [^\n]*\bvte291-gtk4\b/);
    expect(containerfile).toContain("dnf -y mark user vte291-gtk4;");
    expect(containerfile).toContain('if rpm -q ptyxis >/dev/null 2>&1; then dnf -y remove ptyxis; fi;');
    expect(containerfile).not.toMatch(/dnf -y remove[^;]*nautilus/);
    expect(containerfile).toContain('rpm -q gnome-shell xdg-desktop-portal-gnome gjs vte291-gtk4 nautilus;');
    expect(containerfile).toMatch(/for id in [^;]*\borg\.gnome\.Nautilus\b[^;]*; do/);
    expect(containerfile).toContain('if rpm -q ptyxis >/dev/null 2>&1; then echo "ptyxis is still in the image" >&2; exit 1; fi;');
    expect(containerfile.indexOf("dnf -y mark user vte291-gtk4")).toBeLessThan(containerfile.indexOf("then dnf -y remove ptyxis"));
    expect(containerfile).toContain("ln -sf ../libexec/purser/purser-terminal /usr/bin/purser-terminal;");
  });
  it("no launcher, favourite, app folder, extension, desk page or back end names Ptyxis or Nautilus", () => {
    const files = [
      ...readdirSync(`${ROOT}/usr/share/applications`).map((f) => `${ROOT}/usr/share/applications/${f}`),
      `${ROOT}/etc/dconf/db/local.d/00-purser`, `${ROOT}/etc/dconf/db/local.d/10-purser-brand`,
      `${ROOT}/usr/libexec/purser/purser-app`, TERMINAL, FM1,
      ...readdirSync(`${ROOT}/usr/share/gnome-shell/extensions/purser@purser.os`).filter((f) => f.endsWith(".js")).map((f) => `${ROOT}/usr/share/gnome-shell/extensions/purser@purser.os/${f}`),
      ...readdirSync(`${WS}/ui`).filter((f) => f.endsWith(".js")).map((f) => `${WS}/ui/${f}`),
      ...readdirSync(`${WS}/src`).filter((f) => f.endsWith(".ts")).map((f) => `${WS}/src/${f}`),
    ];
    for (const f of files) expect(code(read(f)), f).not.toMatch(/ptyxis|nautilus/i);
    expect(existsSync(`${ROOT}/usr/share/org.gnome.Ptyxis`)).toBe(false);
    const fav = /^favorite-apps=\[([^\]]*)\]$/m.exec(read(`${ROOT}/etc/dconf/db/local.d/00-purser`))![1]!;
    expect(fav).toContain("'os.purser.Terminal.desktop'");
    expect(fav).toContain("'os.purser.Files.desktop'");
  });
  it("a folder opens in Purser Files; Terminal=true launchers in Purser Terminal", () => {
    expect(read(`${ROOT}/etc/xdg/mimeapps.list`)).toMatch(/^\[Default Applications\]\ninode\/directory=os\.purser\.Files\.desktop$/m);
    const files = read(`${ROOT}/usr/share/applications/os.purser.Files.desktop`);
    expect(files).toMatch(/^MimeType=inode\/directory;$/m);
    expect(files).toMatch(/^Exec=\/usr\/libexec\/purser\/purser-app files %U$/m);
    expect(read(`${ROOT}/etc/xdg/xdg-terminals.list`).split("\n").filter((l) => l && !l.startsWith("#"))).toEqual(["os.purser.Terminal.desktop"]);
    const term = read(`${ROOT}/usr/share/applications/os.purser.Terminal.desktop`);
    expect(term).toMatch(/^X-TerminalArgExec=--$/m);
    expect(term).toMatch(/^X-TerminalArgDir=--working-directory$/m);
  });
});
