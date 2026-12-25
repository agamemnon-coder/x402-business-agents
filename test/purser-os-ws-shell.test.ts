// Purser OS Workstation's shell (the GNOME Shell 49 extension purser@purser.os), checked without GNOME:
//   - enable() and disable() are symmetric: everything one adds (indicator, Quick Settings, keybinding, the dash's
//     visibility, the idle inhibitor, timers, signal handlers) the other removes;
//   - Super+Space is a key in the extension's schema, the schema compiles (--strict) and the Containerfile compiles it;
//     GNOME's input-source switch no longer holds Super+Space, and Super+L still locks;
//   - no stylesheet rule sizes one of GNOME's hit targets (no dead zones), and the dock's rules stay for when it is on;
//   - every Quick Settings and launcher action opens a desktop file the image installs, or a power action through
//     GNOME's dialogs, the screen shield, or purser-boot-windows.service behind the confirm dialog;
//   - the launcher's ranking and calculator (no eval), and the display plan over Mutter's GetCurrentState;
//   - the Meet hold inhibits idle only (flag 8), never suspend, and is bounded; nothing approves money.
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { planDisplay } from "../appliance/workstation/rootfs/usr/share/gnome-shell/extensions/purser@purser.os/display.js";
import { ACTIONS, POWER, QUICK_APPS, calc, paletteResults, rank } from "../appliance/workstation/rootfs/usr/share/gnome-shell/extensions/purser@purser.os/palette.js";

const ROOT = "appliance/workstation/rootfs";
const EXT = `${ROOT}/usr/share/gnome-shell/extensions/purser@purser.os`;
const read = (p: string) => readFileSync(p, "utf8");
const ext = read(`${EXT}/extension.js`);
const css = read(`${EXT}/stylesheet.css`);
const schema = read(`${EXT}/schemas/org.gnome.shell.extensions.purser.gschema.xml`);
const dconf = read(`${ROOT}/etc/dconf/db/local.d/00-purser`);
const containerfile = read("appliance/workstation/Containerfile");

/** The body of a method of the default export class (from its name to the next method at the same indentation). */
function method(name: string): string {
  const start = ext.indexOf(`\n  ${name}(`);
  expect(start, name).toBeGreaterThan(0);
  const rest = ext.slice(start + 1);
  const end = rest.slice(1).search(/\n {2}(?:\/\/ ----|[a-zA-Z_]+\([^)]*\) \{)/);
  return end < 0 ? rest : rest.slice(0, end + 1);
}

describe("enable and disable are symmetric", () => {
  // The user session's parts are built by _startSession() (from enable(), and on unlock) and torn down by _stopSession()
  // (from disable(), and on lock): the lock screen runs only the status line (test/purser-os-ws-lock.test.ts).
  const on = method("enable") + method("_startSession"), off = method("disable") + method("_stopSession");
  it("each thing enable() adds, disable() removes", () => {
    const pairs: [RegExp, RegExp][] = [
      [/addToStatusArea\(this\.uuid, this\._indicator/, /this\._indicator\?\.destroy\(\)/],
      [/quickSettings\.addExternalIndicator\(this\._quick\)/, /this\._quick\?\.destroy\(\)/],
      [/Main\.wm\.addKeybinding\(LAUNCHER_KEY,/, /Main\.wm\.removeKeybinding\(LAUNCHER_KEY\)/],
      [/this\._syncDash\(\)/, /this\._showDash\(\)/],
      [/this\._dashId = this\._settings\.connect/, /this\._settings\.disconnect\(this\._dashId\)/],
      [/this\._privacyId = this\._privacy\.connect/, /this\._privacy\.disconnect\(this\._privacyId\)/],
      [/this\._holdSetId = this\._settings\.connect/, /this\._settings\.disconnect\(this\._holdSetId\)/],
      [/this\._syncHold\(\)/, /this\._release\(\)/],
      [/this\._cancel = new Gio\.Cancellable\(\)/, /this\._cancel\?\.cancel\(\)/],
    ];
    for (const [add, remove] of pairs) {
      expect(on, String(add)).toMatch(add);
      expect(off, String(remove)).toMatch(remove);
    }
    expect(off).toMatch(/this\._palette\?\.close\(\)/);
  });
  it("hides the dash with no height left (no empty strip) and restores GNOME's own sizing", () => {
    expect(method("_hideDash")).toMatch(/dash\.hide\(\);\s*dash\.height = 0;/);
    expect(method("_showDash")).toMatch(/dash\.show\(\);\s*dash\.height = -1;\s*dash\.setMaxSize\(-1, -1\);/);
    expect(schema).toMatch(/<key name="hide-dash" type="b">\s*<default>true<\/default>/);
  });
  it("Quick Settings items are destroyed with their indicator, and the companion binding is undone", () => {
    expect(ext).toMatch(/Gio\.Settings\.unbind\(this\._companion, "checked"\);\s*this\.quickSettingsItems\.forEach\(\(i\) => i\.destroy\(\)\)/);
    expect(ext).toMatch(/class PurserQuick extends QuickSettings\.SystemIndicator/);
    expect(ext).toMatch(/new QuickSettings\.QuickMenuToggle\(/);
  });
  it("the indicator's timers and handlers are removed with it, and reads stay asynchronous", () => {
    expect(ext).toMatch(/destroy\(\) \{\s*if \(this\._poll\) GLib\.source_remove\(this\._poll\);\s*if \(this\._petTimer\) GLib\.source_remove\(this\._petTimer\);/);
    expect(ext).toContain("load_contents_async");
    expect(ext).not.toMatch(/load_contents\(|get_contents\(|_sync\(|\.call_sync\(/);
  });
});

describe("Super+Space", () => {
  it("is a key in the extension's schema, bound with Main.wm.addKeybinding in the normal session and the overview", () => {
    expect(schema).toMatch(/<key name="launcher" type="as">\s*<default><!\[CDATA\[\['<Super>space'\]\]\]><\/default>/);
    expect(ext).toContain('const LAUNCHER_KEY = "launcher";');
    expect(ext).toMatch(/Main\.wm\.addKeybinding\(LAUNCHER_KEY, this\._settings, Meta\.KeyBindingFlags\.IGNORE_AUTOREPEAT, Shell\.ActionMode\.NORMAL \| Shell\.ActionMode\.OVERVIEW,/);
    expect(schema).toMatch(/<key name="launcher-mode" type="s">[\s\S]*<choice value="palette"\/>[\s\S]*<choice value="search"\/>/);
    expect(ext).toContain("Main.overview.focusSearch()");
  });
  it("the schema compiles strictly and the Containerfile compiles it (and ships no .d.ts)", (ctx) => {
    expect(containerfile).toContain("glib-compile-schemas --strict /usr/share/gnome-shell/extensions/purser@purser.os/schemas;");
    expect(containerfile).toContain("rm -f /usr/share/gnome-shell/extensions/purser@purser.os/*.d.ts;");
    const tool = spawnSync("glib-compile-schemas", ["--version"]);
    if (tool.status !== 0) return ctx.skip("glib-compile-schemas is not installed here"); // not installed here; the image build runs it
    const dir = mkdtempSync(join(tmpdir(), "purser-schema-"));
    const r = spawnSync("glib-compile-schemas", ["--strict", "--targetdir", dir, `${EXT}/schemas`], { encoding: "utf8" });
    expect(r.status, r.stderr).toBe(0);
    expect(existsSync(join(dir, "gschemas.compiled"))).toBe(true);
    rmSync(dir, { recursive: true, force: true });
  });
  it("GNOME's input-source switch gives Super+Space up; Super+L still locks (not rebound)", () => {
    expect(dconf).toContain("[org/gnome/desktop/wm/keybindings]\nswitch-input-source=['XF86Keyboard']\nswitch-input-source-backward=['<Shift>XF86Keyboard']");
    expect(dconf).not.toMatch(/<Super>space/);
    expect(dconf).not.toMatch(/^screensaver=/m);
  });
});

describe("the stylesheet", () => {
  // GNOME's own hit targets: a rule that names one may colour it, round it or draw inside it (an inset shadow), never
  // size it: no width, height, min/max, margin, padding or border width.
  const TARGETS = /\.(overview-tile|app-folder|app-well-app|quick-toggle|quick-menu-toggle|quick-toggle-arrow|icon-button|panel-button|popup-menu-item|modal-dialog-button|page-navigation-arrow|show-apps|dash-item-container|calendar-day|message|list-search-result|grid-search-result)(?![\w-])/;
  it("no rule sizes a hit target", () => {
    let checked = 0;
    for (const rule of css.replace(/\/\*[\s\S]*?\*\//g, "").split("}")) {
      const [sel = "", body = ""] = rule.split("{");
      if (!TARGETS.test(sel) || /purser-|running-dot|dash-separator/.test(sel)) continue; // drawn marks, not targets
      checked++;
      expect(body, sel.trim()).not.toMatch(/(^|[;\s])(width|height|min-width|min-height|max-width|max-height|margin(-[a-z]+)?|padding(-[a-z]+)?|border(-[a-z]+)?-width)\s*:/);
      expect(body, sel.trim()).not.toMatch(/(^|[;\s])border(-(top|right|bottom|left))?\s*:\s*\d/);
    }
    expect(checked).toBeGreaterThan(20);
  });
  it("the app grid: glass cards drawn inside the tile, larger labels, Purser's folders raised; no blurred shadow on a tile", () => {
    expect(css).toMatch(/\.icon-grid \.overview-tile \{ background-color: rgba\([^)]+\); box-shadow: inset 0 0 0 1px/);
    expect(css).toMatch(/\.overview-tile \.overview-label, \.app-well-app \.overview-label \{[^}]*font-size: 1\.08em/);
    expect(css).toMatch(/\.app-folder \{ background-color: [^}]*box-shadow: inset/);
    for (const rule of css.split("}")) if (/\.overview-tile|\.app-folder[^-]/.test(rule.split("{")[0] ?? "")) expect(rule).not.toMatch(/box-shadow:\s*0 \d+px \d+px/);
  });
  it("keeps the dock's rules for when the owner turns it back on, and styles Purser's own parts", () => {
    expect(css).toContain(".dash-background {");
    for (const sel of [".purser-palette {", ".purser-palette-entry {", ".purser-palette-row {", ".purser-palette-row:selected", ".purser-quick"]) expect(css, sel).toContain(sel);
    expect(css).toMatch(/\.purser-palette-row \{ min-height: 44px;/);
  });
});

describe("Quick Settings and the launcher map to real apps and units", () => {
  const apps = new Set(readdirSync(`${ROOT}/usr/share/applications`));
  it("every app Quick Settings and the indicator open is a desktop file in the image", () => {
    expect(QUICK_APPS.length).toBeGreaterThanOrEqual(6);
    for (const a of QUICK_APPS) expect(apps.has(a.desktop), a.desktop).toBe(true);
    for (const id of ["security", "approvals", "status", "ask", "settings", "devices"]) expect(QUICK_APPS.map((a) => a.id)).toContain(id);
    expect(ext).toContain("const APPS = Object.fromEntries(QUICK_APPS.map((a) => [a.id, a.desktop]));");
  });
  it("power: lock, log out, restart, shut down through GNOME; Windows only through the confirm dialog and its unit", () => {
    expect(POWER.map((p) => p.run)).toEqual(["lock", "logout", "restart", "poweroff", "windows"]);
    for (const p of POWER) if (p.argv) expect(ext, p.id).toContain(`spawn(${JSON.stringify(p.argv).replace(/,/g, ", ")})`);
    expect(ext).toContain('case "lock": Main.screenShield.lock(true); break;');
    expect(ext).toContain('case "windows": new WindowsDialog().open(); break;');
    const win = POWER.find((p) => p.run === "windows");
    expect(win).toMatchObject({ confirm: true, unit: "purser-boot-windows.service" });
    expect(existsSync(`${ROOT}/usr/lib/systemd/system/purser-boot-windows.service`)).toBe(true);
    // The unit is started only inside the dialog's default button, after the confirm; Cancel is first and Escape.
    expect(ext.match(/purser-boot-windows\.service/g)).toHaveLength(2); // the comment and the dialog's action
    expect(ext).toMatch(/class WindowsDialog[\s\S]*addButton\(\{ label: "Annuleren · Cancel", action: \(\) => this\.close\(\), key: Clutter\.KEY_Escape \}\);\s*this\.addButton\(\{ label: "Herstart naar Windows", isDefault: true, action: \(\) => \{\s*this\.close\(\);\s*spawn\(\["systemctl", "start", "--no-block", "purser-boot-windows\.service"\]\);/);
    expect(ext).not.toMatch(/systemctl", "reboot|"reboot"\]|efibootmgr/);
  });
  it("every launcher action is one extension.js runs", () => {
    for (const a of ACTIONS) expect(ext, a.run).toMatch(new RegExp(`case "${a.run}":`));
    for (const run of ["app", "copy", "search", "apps", "overview", "display"]) expect(ext).toContain(`case "${run}":`);
  });
  it("nothing approves money: no approval call, no terms hash, Approvals only opens its app", () => {
    for (const f of ["extension.js", "palette.js", "display.js"]) expect(read(`${EXT}/${f}`), f).not.toMatch(/approve\(|\/api\/approv|terms_sha256|signedApproval/);
    expect(ext).toContain("Approvals are made on the vault's screen, never here");
  });
});

describe("the launcher's ranking and calculator", () => {
  const installed = [
    { id: "os.purser.SecurityCenter.desktop", name: "Security Center" },
    { id: "org.gnome.Settings.desktop", name: "Settings" },
    { id: "os.purser.Settings.desktop", name: "Purser Settings" },
    { id: "org.mozilla.firefox.desktop", name: "Firefox", keywords: "web browser internet" },
  ];
  it("ranks a prefix first, then a word inside, then a scattered match; nothing for no match", () => {
    expect(rank("set", [{ title: "Purser Settings" }, { title: "Settings" }, { title: "Reset" }]).map((r) => r.title)).toEqual(["Settings", "Purser Settings", "Reset"]);
    expect(rank("sc", [{ title: "Security Center" }, { title: "Status" }]).map((r) => r.title)).toEqual(["Security Center"]);
    expect(rank("zzz", [{ title: "Settings" }])).toEqual([]);
  });
  it("lists Purser's apps and actions when empty; ends with Search everything when typed", () => {
    const empty = paletteResults("", installed);
    expect(empty[0]).toMatchObject({ run: "app", app: "os.purser.Cockpit.desktop" }); // the desk's first app (DESK_APPS)
    expect(empty.some((r) => r.app === "org.mozilla.firefox.desktop")).toBe(false);
    const web = paletteResults("browser", installed);
    expect(web[0]).toMatchObject({ app: "org.mozilla.firefox.desktop" });
    expect(web.at(-1)).toMatchObject({ run: "search", text: "browser" });
    expect(paletteResults("lock", installed)[0]).toMatchObject({ run: "lock" });
    expect(paletteResults("windows", installed).map((r) => r.run)).toContain("windows");
  });
  it("the calculator: + - * / % and parentheses, comma decimals; no eval, null for anything else", () => {
    expect(calc("2*(3+4)")).toBe(14);
    expect(calc("1,5 + 1")).toBe(2.5);
    expect(calc("10 % 3")).toBe(1);
    expect(calc("0.1+0.2")).toBe(0.3);
    expect(calc("-5")).toBeNull(); // a number alone is not a sum
    expect(calc("1/0")).toBeNull();
    expect(calc("2^3")).toBeNull();
    expect(calc("process.exit(1)")).toBeNull();
    expect(calc("(1+2")).toBeNull();
    expect(paletteResults("12*12", [])[0]).toMatchObject({ run: "copy", text: "144" });
    expect(read(`${EXT}/palette.js`)).not.toMatch(/\beval\(|new Function|Function\(/);
  });
});

describe("the laptop panel: fastest refresh and a sharp scale", () => {
  const scales = [1, 1.25, 1.5, 1.7518248558044434, 2, 2.5];
  const spec = ["eDP-1", "LEN", "panel", "0"];
  const mode = (id: string, w: number, h: number, hz: number, props: Record<string, unknown> = {}) => [id, w, h, hz, 2, scales, props];
  const state = (o: { monitors?: unknown[]; logical?: unknown[]; scale?: number; props?: Record<string, unknown>; builtin?: boolean; connector?: string } = {}) => {
    const s = o.connector ? [o.connector, "LEN", "panel", "0"] : spec;
    return [42,
      o.monitors ?? [[s, [mode("2880x1800@60.001", 2880, 1800, 60.001, { "is-current": true, "is-preferred": true }), mode("2880x1800@120.000", 2880, 1800, 120), mode("2880x1800@90.000", 2880, 1800, 90), mode("1920x1200@120.000", 1920, 1200, 120), mode("2880x1800i@144", 2880, 1800, 144, { "is-interlaced": true })], o.builtin === false ? {} : { "is-builtin": true }]],
      o.logical ?? [[0, 0, o.scale ?? 1, 0, true, [s], {}]],
      o.props ?? { "layout-mode": 1 }];
  };
  it("picks the fastest mode at the panel's resolution (not interlaced) and the supported scale nearest 175 %", () => {
    const p = planDisplay(state())!;
    expect(p).toMatchObject({ change: true, serial: 42, connector: "eDP-1", mode: "2880x1800@120.000", refresh: 120, scale: 1.7518248558044434, from: { refresh: 60, scale: 1 } });
    expect(p.logical).toEqual([[0, 0, 1.7518248558044434, 0, true, [["eDP-1", "2880x1800@120.000", {}]]]]);
    expect(planDisplay(state(), { scale: 2 })!.scale).toBe(2);
  });
  it("is a no-op once set, and keeps an integer scale in physical layout mode", () => {
    const set = state({ scale: 1.7518248558044434, monitors: [[spec, [mode("2880x1800@120.000", 2880, 1800, 120, { "is-current": true })], { "is-builtin": true }]] });
    expect(planDisplay(set)!.change).toBe(false);
    expect(planDisplay(state({ props: { "layout-mode": 2 } }))!.scale).toBe(2);
  });
  it("leaves the screen alone with an external monitor, a mirror, a non-built-in screen or a strange answer", () => {
    expect(planDisplay(state({ logical: [[0, 0, 1, 0, true, [spec], {}], [1646, 0, 1, 0, false, [["DP-1", "D", "x", "1"]], {}]] }))).toBeNull();
    expect(planDisplay(state({ logical: [[0, 0, 1, 0, true, [spec, ["HDMI-1", "D", "x", "1"]], {}]] }))).toBeNull();
    expect(planDisplay(state({ builtin: false, connector: "DP-2" }))).toBeNull();
    for (const bad of [null, [], "x", [1, 2, 3], [42, [], [], {}], [42.5, [], [[0, 0, 1, 0, true, [spec], {}]], {}]]) expect(planDisplay(bad)).toBeNull();
  });
  it("keeps the refresh-rate mode (fixed or variable) the panel runs", () => {
    const vrr = state({ monitors: [[spec, [mode("a", 2880, 1800, 60, { "is-current": true }), mode("b", 2880, 1800, 120, { "refresh-rate-mode": "variable" }), mode("c", 2880, 1800, 90)], { "is-builtin": true }]] });
    expect(planDisplay(vrr)!.mode).toBe("c");
  });
  it("is applied with Mutter's own API, persistently, only when allowed, once by itself", () => {
    expect(ext).toContain('"ApplyMonitorsConfigAllowed"');
    expect(ext).toContain('new GLib.Variant("(uua(iiduba(ssa{sv}))a{sv})", [plan.serial, 2, plan.logical, {}])');
    expect(ext).toMatch(/!force && \(!s\.get_boolean\("display-tune"\) \|\| s\.get_boolean\("display-tuned"\)\)/);
    expect(schema).toMatch(/<key name="display-scale" type="d">\s*<range min="1\.0" max="3\.0"\/>\s*<default>1\.75<\/default>/);
  });
});

describe("the lock", () => {
  it("a Meet call holds the idle lock only: SessionManager flag 8, never suspend; bounded; released on disable", () => {
    expect(ext).toContain("const INHIBIT_IDLE = 8;");
    expect(ext).toMatch(/new GLib\.Variant\("\(susu\)", \["os\.purser\.Meet", 0, "A Purser Meet call is running", INHIBIT_IDLE\]\)/);
    expect(ext).toMatch(/"Uninhibit"/);
    expect(ext).toMatch(/schema_id: "org\.gnome\.desktop\.privacy"/);
    expect(ext).toMatch(/changed::disable-camera/);
    expect(ext).toMatch(/get_uint\("meet-hold-max-minutes"\)/);
    expect(schema).toMatch(/<key name="meet-hold-max-minutes" type="u">\s*<range min="15" max="480"\/>/);
    expect(ext).toMatch(/this\._quick\?\.setHold\(true\)/);
  });
  it("the instant lock stays: no delay, lock on, not switchable, and the key-removal rule is in the image", () => {
    expect(dconf).toContain("lock-delay=uint32 0");
    expect(dconf).toContain("lock-enabled=true");
    expect(read(`${ROOT}/etc/dconf/db/local.d/locks/purser`)).toMatch(/\/org\/gnome\/desktop\/screensaver\/lock-delay/);
    expect(dconf).not.toMatch(/lid-close-(ac|battery)-action='nothing'/);
    expect(existsSync(`${ROOT}/usr/lib/udev/rules.d/90-purser-lock-on-key-removal.rules`)).toBe(true);
  });
});
