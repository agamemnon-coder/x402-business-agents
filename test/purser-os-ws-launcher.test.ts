// Purser OS Workstation's start screen (the GNOME Shell 49 extension purser@purser.os), checked without GNOME:
//   - the session starts on the desktop (and the Cockpit), never on GNOME's overview: hasOverview is off until
//     startup-complete, and given back in disable() when the start has not completed;
//   - the Super key (Mutter's overlay-key: GNOME's handler blocked, Purser's connected; both undone on stop), the hot
//     corner and the top bar's Purser button (GNOME's Activities hidden, shown again on stop) open the Purser launcher;
//   - the launcher lists every desk app in Purser's folders (dconf 00-purser), searches with palette.js, and only opens
//     apps and the palette's actions: no gate action, no approval, no Lockdown switch;
//   - the Purser bar replaces the dash: Purser's apps only as pins, Super+1..9 bound and removed, GNOME's
//     switch-to-application keys given up in dconf; nothing of it exists on the lock screen;
//   - no GNOME accent colour, no logError, GNOME 49 ES modules only.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DESK_APPS, launcherSections, paletteResults, pinnedApps } from "../appliance/workstation/rootfs/usr/share/gnome-shell/extensions/purser@purser.os/palette.js";

const ROOT = "appliance/workstation/rootfs";
const EXT = `${ROOT}/usr/share/gnome-shell/extensions/purser@purser.os`;
const read = (p: string) => readFileSync(p, "utf8");
const ext = read(`${EXT}/extension.js`);
const launcher = read(`${EXT}/launcher.js`);
const bar = read(`${EXT}/bar.js`);
const css = read(`${EXT}/stylesheet.css`);
const schema = read(`${EXT}/schemas/org.gnome.shell.extensions.purser.gschema.xml`);
const dconf = read(`${ROOT}/etc/dconf/db/local.d/00-purser`);

/** The body of a method of the default export class (from its name to the next method at the same indentation). */
function method(name: string): string {
  const start = ext.indexOf(`\n  ${name}(`);
  expect(start, name).toBeGreaterThan(0);
  const rest = ext.slice(start + 1);
  const end = rest.slice(1).search(/\n {2}(?:\/\/ ----|[a-zA-Z_]+\([^)]*\) \{)/);
  return end < 0 ? rest : rest.slice(0, end + 1);
}

/** dconf 00-purser's app folders, as GNOME reads them: [{id, name, apps}] in folder-children's order. */
function dconfFolders(): { id: string; name: string; apps: string[] }[] {
  const children = /\[org\/gnome\/desktop\/app-folders\]\nfolder-children=\[([^\]]*)\]/.exec(dconf)![1]!.match(/'([^']+)'/g)!.map((s) => s.slice(1, -1));
  return children.map((id) => {
    const sec = dconf.split(`[org/gnome/desktop/app-folders/folders/${id}]\n`)[1]!.split("\n[")[0]!;
    return { id, name: /^name='([^']*)'/m.exec(sec)![1]!, apps: (/^apps=\[([^\]]*)\]/m.exec(sec)?.[1] ?? "").match(/'([^']+)'/g)?.map((s) => s.slice(1, -1)) ?? [] };
  });
}

describe("the session starts on the desktop, never on GNOME's overview", () => {
  it("hasOverview is off while GNOME starts up, and given back at startup-complete or in disable()", () => {
    expect(method("enable")).toContain("this._skipStartupOverview();");
    const skip = method("_skipStartupOverview");
    expect(skip).toMatch(/if \(!Main\.layoutManager\._startingUp \|\| this\._startupId\) return;/);
    expect(skip).toMatch(/this\._hadOverview = Main\.sessionMode\.hasOverview;\s*Main\.sessionMode\.hasOverview = false;/);
    expect(skip).toMatch(/Main\.layoutManager\.connect\("startup-complete",/);
    expect(skip).toMatch(/if \(Main\.overview\.visible\) Main\.overview\.hide\(\);/);
    expect(method("_endStartup")).toMatch(/Main\.layoutManager\.disconnect\(this\._startupId\);\s*this\._startupId = 0;\s*Main\.sessionMode\.hasOverview = this\._hadOverview;/);
    expect(method("disable")).toContain("this._endStartup();");
  });
  it("lands on the Cockpit by default (or the empty desktop), by the start-screen key", () => {
    expect(schema).toMatch(/<key name="start-screen" type="s">[\s\S]*<choice value="cockpit"\/>[\s\S]*<choice value="desktop"\/>[\s\S]*<default>'cockpit'<\/default>/);
    expect(method("_skipStartupOverview")).toContain('get_string("start-screen") === "cockpit") openApp(APPS.cockpit)');
  });
});

describe("Super, the hot corner and the Purser button open the Purser launcher", () => {
  const start = method("_startSession"), stop = method("_stopSession");
  it("Super: GNOME's overlay-key handler is blocked and Purser's connected; both undone when the session stops", () => {
    const take = method("_takeSuperKey"), give = method("_giveSuperKeyBack");
    expect(take).toContain('GObject.signal_handler_find(global.display, { signalId: "overlay-key" })');
    expect(take).toContain("GObject.signal_handler_block(global.display, id);");
    expect(take).toMatch(/this\._overlayId = global\.display\.connect\("overlay-key", \(\) => \{[\s\S]*this\.toggleLauncher\(\);/);
    expect(take).toMatch(/Main\.actionMode & \(Shell\.ActionMode\.NORMAL \| Shell\.ActionMode\.OVERVIEW\)/);
    expect(give).toContain("global.display.disconnect(this._overlayId)");
    expect(give).toContain("GObject.signal_handler_unblock(global.display, this._shellOverlayId)");
    expect(start).toContain("this._takeSuperKey();");
    expect(stop).toContain("this._giveSuperKeyBack();");
    expect(schema).toMatch(/<key name="super-key" type="b">\s*<default>true<\/default>/);
  });
  it("the hot corner is Purser's own (GNOME's stays off), opens the launcher, and goes with the session", () => {
    expect(dconf).toContain("enable-hot-corners=false");
    expect(start).toContain('this._corner = this._settings.get_boolean("hot-corner") ? new HotCorner(() => this.toggleLauncher()) : null;');
    expect(stop).toMatch(/this\._corner\?\.destroy\(\);\s*this\._corner = null;/);
    expect(launcher).toMatch(/class HotCorner \{[\s\S]*addChrome\(this\._actor, \{ affectsInputRegion: true, trackFullscreen: true \}\)[\s\S]*destroy\(\) \{[\s\S]*Main\.layoutManager\.disconnect\(this\._monitorsId\)[\s\S]*this\._actor\.destroy\(\)/);
  });
  it("the top bar's Activities is hidden for the Purser button (mark and word) and shown again on stop", () => {
    expect(start).toMatch(/this\._activities = Main\.panel\.statusArea\.activities \?\? null;\s*this\._activities\?\.container\.hide\(\);/);
    expect(start).toMatch(/new PurserActivities\(this\._mark, \(\) => this\.toggleLauncher\(\)\);\s*Main\.panel\.addToStatusArea\(`\$\{this\.uuid\}-activities`, this\._purserButton, 0, "left"\);/);
    expect(stop).toMatch(/this\._purserButton\?\.destroy\(\);\s*this\._purserButton = null;\s*this\._activities\?\.container\.show\(\);/);
    expect(launcher).toMatch(/class PurserActivities extends PanelMenu\.Button[\s\S]*text: "Purser"/);
  });
  it("the launcher is user-session only: none without the indicator, closed when the session stops (lock, disable)", () => {
    expect(method("toggleLauncher")).toMatch(/if \(!this\._indicator \|\| Date\.now\(\) - \(this\._launcherClosedAt \?\? 0\) < 300\) return;/);
    expect(stop).toMatch(/this\._launcher\?\.close\(\);\s*this\._launcher = null;/);
    // The lock screen's own rules stay: on lock the session stops and only the status line is drawn.
    expect(method("_syncMode")).toMatch(/this\._stopSession\(\);\s*this\._showLock\(\);/);
    expect(read(`${EXT}/lockscreen.js`)).not.toMatch(/launcher|PurserBar|toggleLauncher/);
  });
  it("the launcher is modal while open and lets go of its grab and timer when it goes", () => {
    expect(launcher).toContain("Main.pushModal(this, { actionMode: Shell.ActionMode.SYSTEM_MODAL })");
    expect(launcher).toMatch(/close\(\) \{[\s\S]*Main\.popModal\(this\._grab\)/);
    expect(launcher).toMatch(/_onDestroy\(\) \{\s*if \(this\._clock\) GLib\.source_remove\(this\._clock\);[\s\S]*this\._bgManager\?\.destroy\(\);/);
    expect(launcher).toContain("St.Settings.get().enable_animations"); // reduced motion: no fade or zoom
    expect(launcher).toMatch(/if \(sym === Clutter\.KEY_Escape\)/);
  });
});

describe("the launcher lists every desk app, in Purser's folders", () => {
  const installed = [
    { id: "os.purser.CloudBrowser.desktop", name: "Purser Cloud Browser" },
    { id: "org.gnome.Settings.desktop", name: "Settings" },
  ];
  it("dconf's four folders in order; every desk app exactly once; GNOME apps only when installed", () => {
    const sections = launcherSections(dconfFolders(), installed);
    expect(sections.map((s) => s.title)).toEqual(["Security", "Work", "Build", "System"]);
    const all = sections.flatMap((s) => s.apps.map((a) => a.desktop));
    for (const d of DESK_APPS) expect(all.filter((x) => x === d.desktop), d.id).toHaveLength(1);
    expect(new Set(all).size).toBe(all.length);
    expect(all).toContain("os.purser.CloudBrowser.desktop");
    expect(all).toContain("org.gnome.Settings.desktop");
    expect(all).not.toContain("org.gnome.Calculator.desktop"); // in the System folder, but not installed here
    expect(sections[1]!.apps[0]).toMatchObject({ desktop: "os.purser.Cockpit.desktop", title: "Cockpit", desk: "cockpit" });
  });
  it("a desk app in no folder joins Work; with no folders at all, every desk app is in one Purser section", () => {
    const folders = dconfFolders().map((f) => ({ ...f, apps: f.apps.filter((a) => a !== "os.purser.Meet.desktop") }));
    expect(launcherSections(folders, []).find((s) => s.title === "Work")!.apps.map((a) => a.desktop)).toContain("os.purser.Meet.desktop");
    const one = launcherSections([], []);
    expect(one).toHaveLength(1);
    expect(one[0]!.apps.map((a) => a.desktop)).toEqual(DESK_APPS.map((d) => d.desktop));
    expect(launcherSections(null as never, null as never)[0]!.apps).toHaveLength(DESK_APPS.length);
  });
  it("its search is the palette's (apps, views, a sum), and its own 'All apps' is left out of its results", () => {
    expect(launcher).toContain("paletteResults(q, this._o.apps, MAX_RESULTS + 1).filter((r) => r.run !== \"apps\")");
    expect(paletteResults("cock", [])[0]).toMatchObject({ run: "app", app: "os.purser.Cockpit.desktop" });
  });
  it("tiles and results run through extension.js runItem; an unindexed desk app opens through purser-app <id>", () => {
    expect(method("toggleLauncher")).toContain("run: (r) => runItem(this, r)");
    expect(ext).toMatch(/const desk = DESK_APPS\.find\(\(d\) => d\.desktop === desktop\);\s*if \(desk\) spawn\(\["\/usr\/libexec\/purser\/purser-app", desk\.id\]\);/);
    expect(ext).toContain('case "apps": ext.toggleLauncher(); break;');
  });
});

describe("the launcher and the bar never act through the gate", () => {
  it("they open apps and the palette's actions only: no approval, no gate, no Lockdown switch, no process of their own", () => {
    for (const [f, src] of [["launcher.js", launcher], ["bar.js", bar]] as const) {
      expect(src, f).not.toMatch(/approve\(|\/api\/approv|terms_sha256|signedApproval|purser-gated|\bgate\b|lockdown\.(on|off)|set_boolean\(|Subprocess|spawn\(|https?:\/\//i);
    }
  });
});

describe("the Purser bar replaces GNOME's dash", () => {
  const start = method("_startSession"), stop = method("_stopSession");
  it("GNOME's dash stays hidden; the bar is built with the session and destroyed with it (with every signal)", () => {
    expect(start).toContain("this._syncDash();");
    expect(start).toMatch(/this\._bar = this\._settings\.get_boolean\("bar"\) \? new PurserBar\(/);
    expect(stop).toMatch(/this\._bar\?\.destroy\(\);\s*this\._bar = null;/);
    expect(start).toMatch(/this\._favId = this\._shell\.connect\("changed::favorite-apps"/);
    expect(stop).toMatch(/if \(this\._favId\) this\._shell\.disconnect\(this\._favId\);/);
    expect(bar).toMatch(/destroy\(\) \{[\s\S]*for \(const \[obj, id\] of this\._sigs\) obj\.disconnect\(id\);[\s\S]*this\.actor\.destroy\(\)[\s\S]*this\._edge\.destroy\(\);\s*this\._label\.destroy\(\);/);
    expect(bar).toMatch(/if \(this\._idle\) GLib\.source_remove\(this\._idle\);\s*if \(this\._later\) GLib\.source_remove\(this\._later\);/);
  });
  it("Super+1..9 are the extension's keys, bound with the session and removed when it stops; GNOME's give them up", () => {
    expect(ext).toContain("const PIN_KEYS = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `open-pin-${n}`);");
    expect(start).toMatch(/PIN_KEYS\.forEach\(\(key, i\) => Main\.wm\.addKeybinding\(key, this\._settings,/);
    expect(stop).toContain("for (const key of PIN_KEYS) Main.wm.removeKeybinding(key);");
    for (let n = 1; n <= 9; n++) {
      expect(schema).toContain(`<key name="open-pin-${n}" type="as">\n      <default><![CDATA[['<Super>${n}']]]></default>`);
      expect(dconf).toContain(`switch-to-application-${n}=@as []`);
    }
  });
  it("pins only Purser's own apps from GNOME's favourites, in order, at most 10", () => {
    expect(pinnedApps(["os.purser.Cockpit.desktop", "org.mozilla.firefox.desktop", "org.gnome.Ptyxis.desktop", "os.purser.Ask.desktop", "os.purser.Cockpit.desktop", "os.purser.x/../y.desktop", 7 as never])).toEqual(["os.purser.Cockpit.desktop", "os.purser.Ask.desktop"]);
    expect(pinnedApps(Array.from({ length: 14 }, (_, i) => `os.purser.App${i}.desktop`))).toHaveLength(10);
    expect(pinnedApps(null as never)).toEqual([]);
    const favs = /^favorite-apps=\[([^\]]*)\]/m.exec(dconf)![1]!.match(/'([^']+)'/g)!.map((s) => s.slice(1, -1));
    for (const p of pinnedApps(favs)) expect(p).toMatch(/^os\.purser\.[A-Za-z0-9]+\.desktop$/);
    expect(pinnedApps(favs).length).toBeGreaterThanOrEqual(5);
  });
  it("is not on the lock screen: only _startSession builds it (the unlock-dialog mode runs the status line only)", () => {
    expect(ext.match(/new PurserBar\(/g)).toHaveLength(1);
    expect(method("_showLock")).not.toMatch(/Bar|launcher|HotCorner|PurserActivities/);
  });
  it("its status cluster is dots from state.js (guard, vault, approvals), no clock; it slides away from a window", () => {
    expect(bar).toContain('const STATUS = ["guard", "vault", "approvals"];');
    expect(bar).toContain("indicatorView(raw, Date.now())");
    expect(bar).not.toMatch(/DateTime|%H:%M|WallClock/);
    expect(bar).toMatch(/r\.x < a\.x \+ a\.w && r\.x \+ r\.width > a\.x && r\.y < a\.y \+ a\.h && r\.y \+ r\.height > a\.y/);
    expect(method("onState")).toContain("this._bar?.update(raw);");
  });
});

describe("in the Purser theme, in GNOME 49's way", () => {
  it("styles the launcher, the bar and the Purser button, and what is left of GNOME's overview", () => {
    for (const sel of [".purser-launcher {", ".purser-launcher-entry {", ".purser-launcher-tile {", ".purser-launcher-section {", ".purser-launcher-window {", ".purser-bar {", ".purser-bar-tile {", ".purser-bar-running {", ".purser-bar-tooltip {", ".purser-activities-label {", ".window-caption {", ".window-close {"]) expect(css, sel).toContain(sel);
    expect(css).toMatch(/\.purser-launcher-tile \{[^}]*min-height: 92px/);
    expect(css).toMatch(/\.purser-bar-mark \{ width: 44px; height: 44px;/);
  });
  it("no GNOME accent colour anywhere in the extension", () => {
    const accents = /-st-accent|@accent_color|#3584e4|#1c71d8|#62a0ea|#1a5fb4|#99c1f1|#2190a4|#3a944a|#c88800|#ed5b00|#e62d42|#d56199|#9141ac|#6f8396/i;
    expect(css.replace(/\/\*[\s\S]*?\*\//g, "")).not.toMatch(accents);
    for (const src of [launcher, bar, ext]) expect(src).not.toMatch(accents);
  });
  it("GNOME 49 ES modules only; console.error, never logError; no sync file or D-Bus reads", () => {
    for (const src of [launcher, bar]) {
      expect(src).not.toMatch(/\bimports\.(gi|misc|ui)\b|\blogError\(|ExtensionUtils|Lang\.Class|\.load_contents\(|_sync\(|get_contents\(/);
      expect(src).toMatch(/^import St from "gi:\/\/St";$/m);
      expect(src).toMatch(/^import \* as Main from "resource:\/\/\/org\/gnome\/shell\/ui\/main\.js";$/m);
    }
    expect(launcher).toContain("console.error(");
  });
});
