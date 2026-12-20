// Purser OS Workstation: the launcher (Super+Space) lists every app the desk has, and every Purser desktop file is one
// GNOME accepts and shows in a folder of the app grid:
//   - palette.js DESK_APPS, appliance/workstation/src/actions.ts APPS and ui/desk.js APPS name the same apps (the desk's
//     order and titles), each with the desktop file purser-app opens it from; typing an app's title finds it first;
//   - DESK_PANES are views the desk really has (the Security Center's tabs, ui/system.js's pages), opened only as
//     purser-app <app>/<sub> after extension.js finds the id in DESK_PANES; purser-app takes only an own app key and
//     one lowercase word;
//   - every os.purser.*.desktop parses under the Desktop Entry rules desktop-file-validate enforces (and passes it
//     with no error or warning where the tool is installed), has Keywords, an icon in the image and a folder in dconf.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { APPS } from "../appliance/workstation/src/actions.js";
import { DESK_APPS, DESK_PANES, paletteResults } from "../appliance/workstation/rootfs/usr/share/gnome-shell/extensions/purser@purser.os/palette.js";

const WS = "appliance/workstation";
const ROOT = `${WS}/rootfs`;
const EXT = `${ROOT}/usr/share/gnome-shell/extensions/purser@purser.os`;
const APPDIR = `${ROOT}/usr/share/applications`;
const read = (p: string) => readFileSync(p, "utf8");
const desk = read(`${WS}/ui/desk.js`);
const purserApp = read(`${ROOT}/usr/libexec/purser/purser-app`);
const ext = read(`${EXT}/extension.js`);

/** ui/desk.js's own list: var APPS = [["cockpit", "Cockpit", "HOME"], ...] (plain JSON). */
function deskApps(): [string, string][] {
  const m = /\n {2}var APPS = (\[\[[^\n]*\]\]);\n/.exec(desk);
  if (!m) throw new Error("ui/desk.js: var APPS not found");
  return (JSON.parse(m[1]!) as string[][]).map(([id, title]) => [id!, title!]);
}

describe("the launcher lists every app the desk has", () => {
  it("palette.js DESK_APPS, actions.ts APPS and ui/desk.js APPS are the same apps, in the desk's order and titles", () => {
    const fromDesk = deskApps();
    expect(DESK_APPS.map((a) => a.id)).toEqual(fromDesk.map(([id]) => id));
    expect(DESK_APPS.map((a) => a.title)).toEqual(fromDesk.map(([, t]) => t));
    expect([...DESK_APPS.map((a) => a.id)].sort()).toEqual([...APPS].sort());
    expect(new Set(DESK_APPS.map((a) => a.id)).size).toBe(DESK_APPS.length);
    for (const id of ["terminal", "cockpit", "observe", "files", "security", "settings"]) expect(DESK_APPS.map((a) => a.id)).toContain(id);
  });

  it("each app opens through its own desktop file: purser-app <id>, named in purser-app's table", () => {
    // Two launchers start more than the page: Terminal is purser-terminal (the page is its cheat-sheet), and Files
    // takes the folder another app opens (%U: it is the inode/directory handler).
    const exec: Record<string, string> = { terminal: "/usr/libexec/purser/purser-terminal", files: "/usr/libexec/purser/purser-app files %U" };
    for (const a of DESK_APPS) {
      const file = `${APPDIR}/${a.desktop}`;
      expect(existsSync(file), a.desktop).toBe(true);
      expect(read(file).split("\n").find((l) => l.startsWith("Exec=")), a.desktop).toBe(`Exec=${exec[a.id] ?? `/usr/libexec/purser/purser-app ${a.id}`}`);
      expect(purserApp, a.id).toContain(`${a.id}: "${a.desktop.slice("os.purser.".length, -".desktop".length)}"`);
    }
  });

  it("typing an app's title finds that app first, also when GNOME has indexed none of the files", () => {
    for (const a of DESK_APPS) expect(paletteResults(a.title, [])[0], a.title).toMatchObject({ run: "app", app: a.desktop });
    for (const [q, desktop] of [["terminal", "os.purser.Terminal.desktop"], ["observ", "os.purser.Observability.desktop"], ["cockpit", "os.purser.Cockpit.desktop"], ["files", "os.purser.Files.desktop"]] as const) {
      expect(paletteResults(q, [])[0], q).toMatchObject({ app: desktop });
    }
  });

  it("an installed os.purser file shows once, under the desk's title; GNOME's own apps after Purser's", () => {
    const installed = [{ id: "os.purser.Terminal.desktop", name: "Purser Terminal", keywords: "shell" }, { id: "org.example.OtherTerminal.desktop", name: "Other Terminal", keywords: "shell console" }];
    const r = paletteResults("terminal", installed);
    expect(r.filter((x) => x.app === "os.purser.Terminal.desktop")).toHaveLength(1);
    expect(r[0]).toMatchObject({ title: "Terminal", subtitle: "Purser app", app: "os.purser.Terminal.desktop" });
    expect(r.findIndex((x) => x.app === "org.example.OtherTerminal.desktop")).toBeGreaterThan(0);
    const empty = paletteResults("", installed, 9);
    expect(empty[0]).toMatchObject({ app: "os.purser.Cockpit.desktop" });
    expect(empty.some((x) => x.app === "org.example.OtherTerminal.desktop")).toBe(false);
  });

  it("the red team, the self-audit, the tamper timeline and the system pages are views the desk really has", () => {
    const tabs = /tabs\(\[(\["home", "Home"\][^\n]*?)\], sub, function \(x\) \{ go\("security", x\); \}\)/.exec(desk);
    expect(tabs).not.toBeNull();
    const security = (JSON.parse(`[${tabs![1]}]`) as string[][]).map(([id]) => id);
    const system = [...read(`${WS}/ui/system.js`).matchAll(/^ {4}\["([a-z]+)", "/gm)].map((m) => m[1]);
    expect(system.length).toBeGreaterThanOrEqual(10);
    expect(DESK_PANES.filter((p) => p.app === "settings").map((p) => p.sub)).toEqual(system);
    for (const p of DESK_PANES.filter((x) => x.app === "security")) expect(security, p.sub).toContain(p.sub);
    expect(DESK_PANES.map((p) => p.id)).toEqual(expect.arrayContaining(["security/redteam", "settings/about"]));
    for (const p of DESK_PANES) {
      expect(p.id).toBe(`${p.app}/${p.sub}`);
      expect(p.sub).toMatch(/^[a-z]{1,24}$/);
      expect(paletteResults(p.title, [])[0], p.title).toMatchObject({ run: "pane", pane: p.id });
    }
    expect(paletteResults("red team", [])[0]).toMatchObject({ run: "pane", pane: "security/redteam" });
    // A pane never outranks the action it shares a word with: "lock" still locks.
    expect(paletteResults("lock", [])[0]).toMatchObject({ run: "lock" });
  });

  it("extension.js opens a pane only by an id DESK_PANES names; purser-app takes an own app key and one word", () => {
    expect(ext).toContain('import { DESK_APPS, DESK_PANES, POWER, QUICK_APPS, paletteResults, pinnedApps } from "./palette.js";');
    expect(ext).toContain('case "pane": { const p = DESK_PANES.find((x) => x.id === r.pane); if (p) spawn(["/usr/libexec/purser/purser-app", `${p.app}/${p.sub}`]); break; }');
    expect(purserApp).toContain('const app = Object.hasOwn(APPS, askedApp) ? askedApp : "security";');
    expect(purserApp).toContain("const sub = app === askedApp && /^[a-z]{1,24}$/.test(askedSub) ? askedSub : \"\";");
    expect(purserApp).toContain("const target = `${ORIGIN}/?window=${app}${opened}#${app}${sub ? `/${sub}` : \"\"}`;");
    expect(purserApp).toContain('const opened = app === "files" && !sub ? filesQuery(ARGV[1], ARGV[2]) : "";');
    expect(purserApp).not.toMatch(/ARGV\[0\] in APPS/);
  });
});

// The Desktop Entry Specification's registered categories (1.0, appendix A and B) for the ones Purser uses, with the
// main categories an additional one needs beside it (desktop-file-validate's "requires another category").
const MAIN = new Set(["AudioVideo", "Audio", "Video", "Development", "Education", "Game", "Graphics", "Network", "Office", "Science", "Settings", "System", "Utility"]);
const ADDITIONAL: Record<string, string[]> = {
  Finance: ["Office"], WordProcessor: ["Office"], Spreadsheet: ["Office"], Presentation: ["Office"],
  Security: ["Settings", "System"], Monitor: ["System", "Network"], HardwareSettings: ["Settings"],
  FileManager: ["System", "FileTools"], FileTools: ["Utility", "System"], VideoConference: ["Network"], TerminalEmulator: ["System"], WebBrowser: ["Network"],
};
const KEYS = new Set(["Type", "Version", "Name", "GenericName", "NoDisplay", "Comment", "Icon", "Hidden", "OnlyShowIn", "NotShowIn", "DBusActivatable", "TryExec", "Exec", "Path", "Terminal", "Actions", "MimeType", "Categories", "Implements", "Keywords", "StartupNotify", "StartupWMClass", "URL", "PrefersNonDefaultGPU", "SingleMainWindow"]);
const BOOLEAN = new Set(["NoDisplay", "Hidden", "DBusActivatable", "Terminal", "StartupNotify", "PrefersNonDefaultGPU", "SingleMainWindow"]);

/** Parse a .desktop file into its groups; throws on a line desktop-file-validate rejects. */
function parseDesktop(text: string): Map<string, Map<string, string>> {
  const groups = new Map<string, Map<string, string>>();
  let cur: Map<string, string> | null = null;
  text.split("\n").forEach((line, n) => {
    if (line === "" || line.startsWith("#")) return;
    const g = /^\[([^[\]]+)\]$/.exec(line);
    if (g) {
      if (groups.has(g[1]!)) throw new Error(`line ${n + 1}: group ${g[1]} twice`);
      cur = new Map();
      groups.set(g[1]!, cur);
      return;
    }
    if (!cur) throw new Error(`line ${n + 1}: a key before the first group`);
    const kv = /^([A-Za-z0-9-]+)(\[[A-Za-z_@.]+\])?=(.*)$/.exec(line);
    if (!kv) throw new Error(`line ${n + 1}: not Key=Value: ${line}`);
    const key = kv[1]! + (kv[2] ?? "");
    if (cur.has(key)) throw new Error(`line ${n + 1}: ${key} twice`);
    cur.set(key, kv[3]!);
  });
  if ([...groups.keys()][0] !== "Desktop Entry") throw new Error("the first group is not [Desktop Entry]");
  return groups;
}

const list = (v: string | undefined) => (v ?? "").split(";").slice(0, -1);

describe("every Purser desktop file is valid, findable and in the app grid", () => {
  const files = readdirSync(APPDIR).filter((f) => /^os\.purser\..+\.desktop$/.test(f)).sort();
  const dconf = read(`${ROOT}/etc/dconf/db/local.d/00-purser`);
  const folderOf = new Map<string, string>();
  for (const folder of ["purser-security", "purser-work", "purser-build", "purser-system"]) {
    const m = new RegExp(`\\[org/gnome/desktop/app-folders/folders/${folder}\\]\\n(?:[^\\[]*\\n)?apps=\\[([^\\]]*)\\]`).exec(dconf);
    expect(m, folder).not.toBeNull();
    for (const id of m![1]!.split(",").map((s) => s.trim().replace(/^'|'$/g, ""))) {
      expect(folderOf.has(id), `${id} is in two folders`).toBe(false);
      folderOf.set(id, folder);
    }
  }

  it("there is one for every desk app, and more than a handful", () => {
    expect(files.length).toBeGreaterThanOrEqual(DESK_APPS.length);
    for (const a of DESK_APPS) expect(files).toContain(a.desktop);
  });

  for (const f of files) {
    it(f, () => {
      const groups = parseDesktop(read(`${APPDIR}/${f}`));
      const e = groups.get("Desktop Entry")!;
      for (const k of e.keys()) expect(KEYS.has(k.replace(/\[.*\]$/, "")) || k.startsWith("X-"), `unknown key ${k}`).toBe(true);
      for (const k of BOOLEAN) if (e.has(k)) expect(e.get(k), k).toMatch(/^(true|false)$/);
      expect(e.get("Type")).toBe("Application");
      expect(e.get("Name")).toMatch(/^Purser |^Ask Purser$|^Welcome to Purser|^Move from Windows$/);
      expect(e.get("Comment")?.length ?? 0).toBeGreaterThan(10);
      expect(e.get("Comment")).not.toBe(e.get("Name"));
      // Exec: an absolute program the image installs, then plain words or a field code.
      const exec = (e.get("Exec") ?? "").split(" ");
      expect(exec[0]).toMatch(/^\/usr\/libexec\/purser\/[a-z-]+$/);
      expect(existsSync(`${ROOT}${exec[0]}`), exec[0]).toBe(true);
      for (const a of exec.slice(1)) expect(a).toMatch(/^([a-z]+|%[uUfF])$/);
      // Icon: a name (not a path) the image's hicolor theme has.
      expect(e.get("Icon")).toMatch(/^os\.purser\.[A-Za-z]+$/);
      expect(existsSync(`${ROOT}/usr/share/icons/hicolor/scalable/apps/${e.get("Icon")}.svg`), e.get("Icon")).toBe(true);
      // Categories: registered, ;-terminated, at least one main, every additional one beside a category it needs.
      expect(e.get("Categories")).toMatch(/;$/);
      const cats = list(e.get("Categories"));
      expect(new Set(cats).size).toBe(cats.length);
      expect(cats.some((c) => MAIN.has(c)), "a main category").toBe(true);
      for (const c of cats) {
        expect(MAIN.has(c) || c in ADDITIONAL, `unregistered category ${c}`).toBe(true);
        if (c in ADDITIONAL) expect(ADDITIONAL[c]!.some((r) => cats.includes(r)), `${c} needs one of ${ADDITIONAL[c]!.join(", ")}`).toBe(true);
      }
      // Keywords: ;-terminated, at least three, none empty or twice.
      expect(e.get("Keywords"), "Keywords").toMatch(/^[^;]+(;[^;]+)*;$/);
      const kw = list(e.get("Keywords"));
      expect(kw.length).toBeGreaterThanOrEqual(3);
      expect(new Set(kw.map((k) => k.toLowerCase())).size, "a keyword twice").toBe(kw.length);
      // In one of Purser's four folders of the app grid.
      expect(folderOf.get(f), `${f} is in no app folder`).toMatch(/^purser-(security|work|build|system)$/);
    });
  }

  const validator = spawnSync("sh", ["-c", "command -v desktop-file-validate"]).status === 0;
  it.runIf(validator)("desktop-file-validate passes each with no error or warning (hints allowed)", () => {
    for (const f of files) {
      const r = spawnSync("desktop-file-validate", [join(APPDIR, f)], { encoding: "utf8" });
      expect(r.status, `${f}: ${r.stdout}${r.stderr}`).toBe(0);
      expect(`${r.stdout}${r.stderr}`, f).not.toMatch(/: (error|warning): /);
    }
  });
});
