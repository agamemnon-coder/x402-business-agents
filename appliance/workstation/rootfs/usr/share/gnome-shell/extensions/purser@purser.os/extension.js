// Purser OS Workstation's shell extension (GNOME Shell 49 to 51, ES modules): the top-bar indicator and companion, the
// Purser section of Quick Settings, the palette on Super+Space, the overview without its dock, the idle-lock hold
// during a Meet call, and the laptop panel at its fastest rate and a sharp scale on the first login.
//
// GNOME's start screen is Purser's (launcher.js, bar.js): the session lands on the desktop (and the Cockpit), never on
// GNOME's overview; the Super key, the hot corner and the top bar's Purser button (where Activities was) open the Purser
// launcher; the Purser bar stands where GNOME's dash was, its pins on Super+1 to Super+9. GNOME's overview is still
// reachable (Super+A, "Windows and workspaces") and is drawn in the Purser theme (stylesheet.css).
//
// It reads $XDG_RUNTIME_DIR/purser/state.json, which purser-desk (the user's own service) rewrites every 15 seconds,
// and draws what state.js says: a dot (green only on a live, all-good answer), the number of approvals waiting, a menu
// with the guard, the vault, the N1 link and approvals, and the companion. It raises a desktop notification for a new
// approval or a guard incident. It approves nothing and changes nothing: its actions open Purser's apps, and its power
// section locks, restarts or shuts down through GNOME's own dialogs (or restarts into Windows once, after a confirm).
//
// Session modes (metadata.json "session-modes": user and unlock-dialog): the extension stays enabled on the lock screen,
// so its stylesheet (the Purser lock screen, top bar and notifications) stays loaded there. On the lock screen it runs
// only the status line (lockscreen.js: words, nothing reactive); everything of the user session (the indicator and its
// menu, Quick Settings, the keybinding, the dash, the idle hold, notifications) is torn down on lock by _stopSession()
// and built again on unlock by _startSession(): nothing opens an app or approves anything from a locked screen.
//
// Everything enable() and _startSession() add, disable() and _stopSession() remove: the indicator, the Quick Settings
// items, the keybinding, the dash's visibility, the idle inhibitor, the lock status line, timers and signal handlers.
/* global TextDecoder, console, global */
import GLib from "gi://GLib";
import Gio from "gi://Gio";
import GObject from "gi://GObject";
import St from "gi://St";
import Clutter from "gi://Clutter";
import Meta from "gi://Meta";
import Shell from "gi://Shell";
import { Extension } from "resource:///org/gnome/shell/extensions/extension.js";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import * as PanelMenu from "resource:///org/gnome/shell/ui/panelMenu.js";
import * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";
import * as MessageTray from "resource:///org/gnome/shell/ui/messageTray.js";
import * as ModalDialog from "resource:///org/gnome/shell/ui/modalDialog.js";
import * as Dialog from "resource:///org/gnome/shell/ui/dialog.js";
import * as QuickSettings from "resource:///org/gnome/shell/ui/quickSettings.js";
import { iconThemeFor, indicatorView, lockdownView, notifications, petView } from "./state.js";
import { LockStatus } from "./lockscreen.js";
import { DESK_APPS, DESK_PANES, POWER, QUICK_APPS, paletteResults, pinnedApps } from "./palette.js";
import { planDisplay } from "./display.js";
import { HotCorner, PurserActivities, PurserLauncher, installedApps, readFolders } from "./launcher.js";
import { PurserBar } from "./bar.js";

const APPS = Object.fromEntries(QUICK_APPS.map((a) => [a.id, a.desktop]));
const POLL_S = 15;
const LAUNCHER_KEY = "launcher";
// Super+1..9: the Purser bar's pins (the extension's schema; dconf 00-purser takes GNOME's switch-to-application off them).
const PIN_KEYS = [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `open-pin-${n}`);
// Super+/: every keyboard shortcut (src/shortcuts.ts), shown on Purser Settings' Keyboard page.
const SHORTCUTS_KEY = "shortcuts";
// org.gnome.SessionManager.Inhibit flags: 8 = idle only. Never 4 (suspend): the lid, suspend and Super+L still lock.
const INHIBIT_IDLE = 8;
const DISPLAY_BUS = ["org.gnome.Mutter.DisplayConfig", "/org/gnome/Mutter/DisplayConfig", "org.gnome.Mutter.DisplayConfig"];

/** Open an app by desktop id, through the shell (it raises a window that is already open); a desk app GNOME has not
 *  indexed yet through purser-app <id>. */
function openApp(desktop) {
  const app = Shell.AppSystem.get_default().lookup_app(desktop);
  if (app) { app.activate(); return; }
  const info = Gio.DesktopAppInfo.new(desktop);
  if (info) { info.launch([], null); return; }
  const desk = DESK_APPS.find((d) => d.desktop === desktop);
  if (desk) spawn(["/usr/libexec/purser/purser-app", desk.id]);
}

function launch(id) {
  if (APPS[id]) openApp(APPS[id]);
}

/** A page of a desk app that DESK_PANES names (Settings' About or Keyboard page), as purser-app <app>/<sub>. */
function openPane(id) {
  const p = DESK_PANES.find((x) => x.id === id);
  if (p) spawn(["/usr/libexec/purser/purser-app", `${p.app}/${p.sub}`]);
}

/** Read purser-desk's state file asynchronously (never a sync read in the shell); null when missing, too large or bad. */
function readState(done) {
  const path = GLib.build_filenamev([GLib.get_user_runtime_dir(), "purser", "state.json"]);
  Gio.File.new_for_path(path).load_contents_async(null, (f, res) => {
    let raw = null;
    try {
      const [, bytes] = f.load_contents_finish(res);
      if (bytes.length < 65536) raw = JSON.parse(new TextDecoder().decode(bytes));
    } catch {
      raw = null;
    }
    done(raw);
  });
}

function spawn(argv) {
  try { Gio.Subprocess.new(argv, Gio.SubprocessFlags.NONE); } catch (e) { console.error(`purser: could not start ${argv[0]}: ${e}`); }
}

// "Restart into Windows": a confirm first (unsaved work is lost on a restart), then purser-boot-windows.service sets the
// firmware's BootNext to Windows Boot Manager, once, and restarts (polkit: the purser-desktop group; else the admin's).
const WindowsDialog = GObject.registerClass(
  class WindowsDialog extends ModalDialog.ModalDialog {
    _init() {
      super._init({ styleClass: "purser-windows-dialog", destroyOnClose: true });
      this.contentLayout.add_child(new Dialog.MessageDialogContent({
        title: "Herstarten naar Windows?  ·  Restart into Windows?",
        description: "De volgende start is Windows, één keer. Daarna start Purser OS weer.\nNiet-opgeslagen werk gaat verloren.\n\nThe next start is Windows, once; after that Purser OS again. Unsaved work is lost.",
      }));
      this.addButton({ label: "Annuleren · Cancel", action: () => this.close(), key: Clutter.KEY_Escape });
      this.addButton({ label: "Herstart naar Windows", isDefault: true, action: () => {
        this.close();
        spawn(["systemctl", "start", "--no-block", "purser-boot-windows.service"]);
      } });
    }
  },
);

/** Power, in one place (palette.js POWER): GNOME's own dialogs, the screen shield, or Windows behind its confirm. */
function runPower(run) {
  switch (run) {
    case "lock": Main.screenShield.lock(true); break;
    case "logout": spawn(["gnome-session-quit", "--logout"]); break;
    case "restart": spawn(["gnome-session-quit", "--reboot"]); break;
    case "poweroff": spawn(["gnome-session-quit", "--power-off"]); break;
    case "windows": new WindowsDialog().open(); break;
    default: break;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// The launcher (Super+Space): apps, Purser's actions, a calculator, and "Search everything" (GNOME's overview search).
const PaletteDialog = GObject.registerClass(
  class PaletteDialog extends ModalDialog.ModalDialog {
    _init(ext) {
      super._init({ styleClass: "purser-palette", destroyOnClose: true });
      this._ext = ext;
      this._sel = 0;
      this._results = [];
      const { byId, list } = installedApps();
      this._byId = byId;
      this._appList = list;
      this.buttonLayout.hide();
      this._entry = new St.Entry({ style_class: "purser-palette-entry", hint_text: "Zoek apps, acties, rekenen…  ·  Search apps, actions, or type a sum", can_focus: true, x_expand: true });
      this._entry.clutter_text.connect("text-changed", () => { this._sel = 0; this._fill(); });
      this._entry.clutter_text.connect("activate", () => this._run(this._results[this._sel]));
      this._entry.clutter_text.connect("key-press-event", (_a, ev) => this._key(ev.get_key_symbol()));
      this._list = new St.BoxLayout({ style_class: "purser-palette-list", orientation: Clutter.Orientation.VERTICAL, x_expand: true });
      this._hint = new St.Label({ style_class: "purser-palette-hint", text: "↑ ↓ kiezen · Enter openen · Esc sluiten   ·   ↑ ↓ choose · Enter open · Esc close" });
      this.contentLayout.add_child(this._entry);
      this.contentLayout.add_child(this._list);
      this.contentLayout.add_child(this._hint);
      this.setInitialKeyFocus(this._entry.clutter_text);
      this._fill();
    }

    _key(sym) {
      if (sym === Clutter.KEY_Escape) { this.close(); return Clutter.EVENT_STOP; }
      if (sym === Clutter.KEY_Down || sym === Clutter.KEY_Up) {
        const n = this._results.length;
        if (n) this._sel = (this._sel + (sym === Clutter.KEY_Down ? 1 : n - 1)) % n;
        this._mark();
        return Clutter.EVENT_STOP;
      }
      return Clutter.EVENT_PROPAGATE;
    }

    _fill() {
      this._results = paletteResults(this._entry.get_text(), this._appList, 9);
      this._list.destroy_all_children();
      this._results.forEach((r, i) => {
        const row = new St.Button({ style_class: "purser-palette-row", can_focus: true, x_expand: true, accessible_name: r.title });
        const box = new St.BoxLayout({ style_class: "purser-palette-row-box", x_expand: true });
        const info = r.app ? this._byId.get(r.app) : null;
        const icon = new St.Icon({ style_class: "purser-palette-icon", icon_size: 24 });
        if (info?.get_icon()) icon.gicon = info.get_icon(); else icon.icon_name = r.icon ?? "application-x-executable-symbolic";
        const text = new St.BoxLayout({ orientation: Clutter.Orientation.VERTICAL, x_expand: true, y_align: Clutter.ActorAlign.CENTER });
        text.add_child(new St.Label({ style_class: "purser-palette-title", text: r.title }));
        if (r.subtitle) text.add_child(new St.Label({ style_class: "purser-palette-subtitle", text: r.subtitle }));
        box.add_child(icon);
        box.add_child(text);
        row.set_child(box);
        row.connect("clicked", () => this._run(r));
        row.connect("notify::hover", () => { if (row.hover) { this._sel = i; this._mark(); } });
        this._list.add_child(row);
      });
      this._mark();
    }

    _mark() {
      this._list.get_children().forEach((c, i) => { if (i === this._sel) c.add_style_pseudo_class("selected"); else c.remove_style_pseudo_class("selected"); });
    }

    _run(r) {
      if (!r) return;
      this.close();
      runItem(this._ext, r);
    }
  },
);

/** What a palette or launcher result does: open an app or a desk view, copy a sum, search, or one of the shell actions. */
function runItem(ext, r) {
  switch (r.run) {
    case "app": openApp(r.app); break;
    // A view inside a desk app (the red team, a settings page): only one DESK_PANES names, as purser-app <app>/<sub>.
    case "pane": { const p = DESK_PANES.find((x) => x.id === r.pane); if (p) spawn(["/usr/libexec/purser/purser-app", `${p.app}/${p.sub}`]); break; }
    case "copy": St.Clipboard.get_default().set_text(St.ClipboardType.CLIPBOARD, r.text); break;
    case "search": Main.overview.focusSearch(); Main.overview.searchEntry.set_text(r.text); break;
    case "apps": ext.toggleLauncher(); break;
    case "overview": Main.overview.show(); break;
    case "display": ext.tuneDisplay(true); break;
    default: runPower(r.run); break;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Quick Settings: a Purser tile (the guard, the vault, the N1 link and approvals; Purser's apps; the screen; power),
// the companion's switch, and a top-bar icon while the idle lock is held for a Meet call.
const PurserQuick = GObject.registerClass(
  class PurserQuick extends QuickSettings.SystemIndicator {
    _init(ext) {
      super._init();
      this._ext = ext;
      this._hold = this._addIndicator();
      this._hold.icon_name = "camera-video-symbolic";
      this._hold.accessible_name = "Screen lock held: a Meet call is running";
      this._hold.visible = false;
      const gicon = Gio.icon_new_for_string(`${ext.path}/icons/purser-symbolic.svg`);
      this._gicon = gicon;

      const tile = new QuickSettings.QuickMenuToggle({ title: "Purser", subtitle: "Not checked", gicon, toggleMode: false });
      tile.add_style_class_name("purser-quick");
      tile.connect("clicked", () => tile.menu.open());
      tile.menu.setHeader(gicon, "Purser", "Approvals are made on the vault's screen, never here");
      this._rows = new PopupMenu.PopupMenuSection();
      tile.menu.addMenuItem(this._rows);
      tile.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem("Open"));
      for (const a of QUICK_APPS) {
        const item = new PopupMenu.PopupImageMenuItem(a.label, a.icon);
        item.connect("activate", () => { Main.panel.closeQuickSettings(); openApp(a.desktop); });
        tile.menu.addMenuItem(item);
      }
      const apps = new PopupMenu.PopupImageMenuItem("All apps  ·  Super", "view-app-grid-symbolic");
      apps.connect("activate", () => { Main.panel.closeQuickSettings(); ext.toggleLauncher(); });
      tile.menu.addMenuItem(apps);
      const display = new PopupMenu.PopupImageMenuItem("Sharp screen and highest refresh", "video-display-symbolic");
      display.connect("activate", () => ext.tuneDisplay(true));
      tile.menu.addMenuItem(display);
      tile.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem("Aan/uit  ·  Power"));
      for (const p of POWER) {
        const item = new PopupMenu.PopupImageMenuItem(p.label, p.icon);
        item.connect("activate", () => { Main.panel.closeQuickSettings(); runPower(p.run); });
        tile.menu.addMenuItem(item);
      }
      this._tile = tile;

      const companion = new QuickSettings.QuickToggle({ title: "Companion", subtitle: "In the top bar", iconName: "face-smile-symbolic", toggleMode: true });
      ext.getSettings().bind("companion", companion, "checked", Gio.SettingsBindFlags.DEFAULT);
      this._companion = companion;
      this.quickSettingsItems.push(tile, companion);
    }

    update(raw) {
      const v = indicatorView(raw, Date.now());
      this._tile.subtitle = { ok: "All checks hold", attention: v.badge ? `${v.badge} waiting` : "Something waits", alert: "Needs attention now", unknown: "No live answer" }[v.level];
      this._tile.checked = v.level === "ok";
      this._tile.menu.setHeader(this._gicon, "Purser", v.tooltip.replace(/^Purser: /, ""));
      this._rows.removeAll();
      for (const r of v.rows) {
        const item = new PopupMenu.PopupBaseMenuItem({ reactive: false });
        item.add_child(new St.Label({ text: r.label, style_class: "purser-row-label" }));
        item.add_child(new St.Label({ text: r.value, style_class: `purser-row-value ${r.level}`, x_expand: true, x_align: Clutter.ActorAlign.END }));
        this._rows.addMenuItem(item);
      }
    }

    setHold(on) {
      this._hold.visible = on;
    }

    destroy() {
      Gio.Settings.unbind(this._companion, "checked");
      this.quickSettingsItems.forEach((i) => i.destroy());
      this.quickSettingsItems = [];
      super.destroy();
    }
  },
);

// ---------------------------------------------------------------------------------------------------------------
const PurserIndicator = GObject.registerClass(
  class PurserIndicator extends PanelMenu.Button {
    _init(ext) {
      super._init(0.5, "Purser", false);
      this._ext = ext;
      this._settings = ext.getSettings();
      this._prev = null;
      this._raw = null;
      this._frame = 0;
      this._petTimer = 0;

      const box = new St.BoxLayout({ style_class: "purser-indicator", y_align: Clutter.ActorAlign.CENTER });
      this._pet = new St.Button({ style_class: "purser-pet", reactive: true, can_focus: true, accessible_name: "Purser companion: open Ask Purser" });
      this._petIcon = new St.Icon({ icon_size: 18 });
      this._pet.set_child(this._petIcon);
      this._pet.connect("clicked", () => { launch("ask"); return Clutter.EVENT_STOP; });
      this._mark = new St.Icon({ gicon: Gio.icon_new_for_string(`${ext.path}/icons/purser-symbolic.svg`), style_class: "system-status-icon" });
      // The security indicator: Lockdown Mode on (a shield and the word, in a Purser-blue pill), off (a dim shield) or
      // not checked (grey). Read from the same state file; it shows, it switches nothing (Lockdown is turned off only
      // with PIN and key, through the gate).
      this._shield = new St.BoxLayout({ style_class: "purser-shield unknown", y_align: Clutter.ActorAlign.CENTER });
      this._shieldIcon = new St.Icon({ style_class: "purser-shield-icon", icon_name: "security-high-symbolic", icon_size: 14 });
      this._shieldLabel = new St.Label({ style_class: "purser-shield-label", text: "", visible: false, y_align: Clutter.ActorAlign.CENTER });
      this._shield.add_child(this._shieldIcon);
      this._shield.add_child(this._shieldLabel);
      this._dot = new St.Widget({ style_class: "purser-dot", y_align: Clutter.ActorAlign.CENTER });
      this._badge = new St.Label({ style_class: "purser-badge", text: "", visible: false, y_align: Clutter.ActorAlign.CENTER });
      box.add_child(this._pet);
      box.add_child(this._mark);
      box.add_child(this._shield);
      box.add_child(this._dot);
      box.add_child(this._badge);
      this.add_child(box);

      this._rows = new PopupMenu.PopupMenuSection();
      this.menu.addMenuItem(this._rows);
      this._says = new PopupMenu.PopupMenuItem("", { reactive: false });
      this._says.label.add_style_class_name("purser-says");
      this.menu.addMenuItem(this._says);
      this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
      for (const [id, label] of [["security", "Open the Security Center"], ["approvals", "Approvals (on the vault's screen)"], ["agents", "Agents hub"], ["ask", "Ask Purser"], ["settings", "Purser Settings"]]) {
        const item = new PopupMenu.PopupMenuItem(label);
        item.connect("activate", () => launch(id));
        this.menu.addMenuItem(item);
      }
      // Like the Apple menu: what this computer is, and every shortcut (ROADMAP P1 91, 113).
      for (const [pane, label] of [["settings/about", "About this computer"], ["settings/keyboard", "Keyboard shortcuts  ·  Super+/"]]) {
        const item = new PopupMenu.PopupMenuItem(label);
        item.connect("activate", () => openPane(pane));
        this.menu.addMenuItem(item);
      }
      const launcher = new PopupMenu.PopupMenuItem("Palette  ·  Super+Space");
      launcher.connect("activate", () => ext.openPalette());
      this.menu.addMenuItem(launcher);
      const apps = new PopupMenu.PopupMenuItem("All apps  ·  Super");
      apps.connect("activate", () => ext.toggleLauncher());
      this.menu.addMenuItem(apps);
      this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
      // Power: GNOME's own dialogs for restart and shut down (they ask, and list apps with unsaved work).
      const power = new PopupMenu.PopupSubMenuMenuItem("Aan/uit  ·  Power", true);
      power.icon.icon_name = "system-shutdown-symbolic";
      for (const p of POWER) {
        const item = new PopupMenu.PopupImageMenuItem(p.label, p.icon);
        item.connect("activate", () => runPower(p.run));
        power.menu.addMenuItem(item);
      }
      this.menu.addMenuItem(power);
      this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
      const toggle = new PopupMenu.PopupSwitchMenuItem("Companion", this._settings.get_boolean("companion"));
      toggle.connect("toggled", (_i, on) => this._settings.set_boolean("companion", on));
      this._toggle = toggle;
      this.menu.addMenuItem(toggle);

      this._settingsId = this._settings.connect("changed::companion", () => { this._toggle.setToggleState(this._settings.get_boolean("companion")); this._draw(); });
      this._animId = St.Settings.get().connect("notify::enable-animations", () => this._draw());
      this._poll = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, POLL_S, () => { this._read(); return GLib.SOURCE_CONTINUE; });
      this._read();
    }

    _read() {
      readState((raw) => {
        if (this._gone) return;
        const now = Date.now();
        if (this._settings.get_boolean("notify")) for (const n of notifications(this._prev, raw, now)) this._notify(n);
        this._prev = raw;
        this._raw = raw;
        this._draw();
      });
    }

    _notify(n) {
      if (!this._source) {
        this._source = new MessageTray.Source({ title: "Purser", iconName: "security-high-symbolic" });
        this._source.connect("destroy", () => { this._source = null; });
        Main.messageTray.add(this._source);
      }
      const note = new MessageTray.Notification({ source: this._source, title: n.title, body: n.body, urgency: n.urgency === "critical" ? MessageTray.Urgency.CRITICAL : MessageTray.Urgency.NORMAL });
      note.connect("activated", () => launch(n.open));
      this._source.addNotification(note);
    }

    _draw() {
      const now = Date.now();
      const v = indicatorView(this._raw, now);
      this._dot.style_class = `purser-dot ${v.level}`;
      this._badge.text = v.badge;
      this._badge.visible = v.badge !== "";
      const ld = lockdownView(this._raw, now);
      this._shield.style_class = `purser-shield ${ld.state}`;
      this._shieldLabel.text = ld.label;
      this._shieldLabel.visible = ld.label !== "";
      this._shield.accessible_name = ld.accessible;
      this.accessible_name = `${v.tooltip}. ${ld.accessible}`;
      this._rows.removeAll();
      for (const r of v.rows) {
        const item = new PopupMenu.PopupBaseMenuItem({ reactive: false });
        item.add_child(new St.Label({ text: r.label, style_class: "purser-row-label" }));
        item.add_child(new St.Label({ text: r.value, style_class: `purser-row-value ${r.level}`, x_expand: true, x_align: Clutter.ActorAlign.END }));
        this._rows.addMenuItem(item);
      }
      this._ext.onState(this._raw);
      const pet = petView(this._raw, now, { enabled: this._settings.get_boolean("companion"), reducedMotion: !St.Settings.get().enable_animations });
      this._pet.visible = pet.visible;
      this._says.label.text = pet.visible ? pet.says : "";
      this._petMood = pet.mood;
      this._setFrame(0);
      if (this._petTimer) { GLib.source_remove(this._petTimer); this._petTimer = 0; }
      // Two frames, swapped twice a period: a handful of redraws a minute, no continuous animation (low CPU).
      if (pet.visible && pet.animation !== "none" && pet.periodMs > 0)
        this._petTimer = GLib.timeout_add(GLib.PRIORITY_LOW, Math.max(250, pet.periodMs / 2), () => { this._setFrame(this._frame ^ 1); return GLib.SOURCE_CONTINUE; });
    }

    _setFrame(f) {
      this._frame = f;
      this._petIcon.gicon = Gio.icon_new_for_string(`${this._ext.path}/icons/pet-${this._petMood}-${f ? "b" : "a"}.svg`);
    }

    destroy() {
      if (this._poll) GLib.source_remove(this._poll);
      if (this._petTimer) GLib.source_remove(this._petTimer);
      this._gone = true; // a read still on its way is dropped
      if (this._settingsId) this._settings.disconnect(this._settingsId);
      if (this._animId) St.Settings.get().disconnect(this._animId);
      this._source?.destroy();
      super.destroy();
    }
  },
);

// ---------------------------------------------------------------------------------------------------------------
export default class PurserExtension extends Extension {
  enable() {
    this._settings = this.getSettings();
    this._lastRaw = null;
    this._modeId = Main.sessionMode.connect("updated", () => this._syncMode());
    this._syncMode();
    this._skipStartupOverview();
    // Day and night: whoever turns the look (purser daynight, Settings, GNOME's Dark Style), the icons go with it.
    this._look = new Gio.Settings({ schema_id: "org.gnome.desktop.interface" });
    this._lookId = this._look.connect("changed::color-scheme", () => this._syncIcons());
    this._syncIcons();
  }

  _syncIcons() {
    const want = iconThemeFor(this._look.get_string("color-scheme"), this._look.get_string("icon-theme"));
    if (want) this._look.set_string("icon-theme", want);
  }

  disable() {
    if (this._lookId) this._look.disconnect(this._lookId);
    this._lookId = 0;
    this._look = null;
    if (this._modeId) Main.sessionMode.disconnect(this._modeId);
    this._modeId = 0;
    this._endStartup();
    this._hideLock();
    this._stopSession();
    this._settings = null;
  }

  // ---- the session's start: the desktop (and the Cockpit), never GNOME's overview ------------------------------
  // GNOME 49 runs its startup animation into the overview when the session mode has one (layout.js
  // _startupAnimationSession); with hasOverview off until startup-complete it zooms into the desktop instead.
  _skipStartupOverview() {
    if (!Main.layoutManager._startingUp || this._startupId) return;
    this._hadOverview = Main.sessionMode.hasOverview;
    Main.sessionMode.hasOverview = false;
    this._startupId = Main.layoutManager.connect("startup-complete", () => {
      this._endStartup();
      if (Main.overview.visible) Main.overview.hide();
      if (this._indicator && this._settings?.get_string("start-screen") === "cockpit") openApp(APPS.cockpit);
    });
  }

  _endStartup() {
    if (!this._startupId) return;
    Main.layoutManager.disconnect(this._startupId);
    this._startupId = 0;
    Main.sessionMode.hasOverview = this._hadOverview;
  }

  // ---- session modes: the user session, or the lock screen ------------------------------------------------------
  _syncMode() {
    if (Main.sessionMode.isLocked || Main.sessionMode.currentMode === "unlock-dialog") {
      this._stopSession();
      this._showLock();
    } else {
      this._hideLock();
      this._startSession();
    }
  }

  _showLock() {
    if (this._lock) return;
    // A failure here (a widget, a font, the state file) must never stand between the owner and GNOME's own unlock
    // prompt: the status line is left out and the lock screen works as GNOME's.
    try { this._lock = new LockStatus(readState, this._lastRaw); } catch (e) { console.error(`purser: lock status left out: ${e}`); this._lock = null; }
  }

  _hideLock() {
    this._lock?.destroy();
    this._lock = null;
  }

  _startSession() {
    if (this._indicator) return;
    this._cancel = new Gio.Cancellable();
    this._quick = new PurserQuick(this);
    Main.panel.statusArea.quickSettings.addExternalIndicator(this._quick);
    this._indicator = new PurserIndicator(this);
    Main.panel.addToStatusArea(this.uuid, this._indicator, 0, "right");

    // The overview without its dock: hidden and given no height, so no empty strip is left where it was.
    this._dashHidden = false;
    this._syncDash();
    this._dashId = this._settings.connect("changed::hide-dash", () => this._syncDash());

    // Super+Space: the palette (or GNOME's overview search, by the launcher-mode setting).
    Main.wm.addKeybinding(LAUNCHER_KEY, this._settings, Meta.KeyBindingFlags.IGNORE_AUTOREPEAT, Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW, () => this.openPalette());

    // The start screen is Purser's: the Super key, the hot corner and the Purser button open the Purser launcher;
    // the Purser bar replaces GNOME's dash, its pins on Super+1..9.
    this._mark = Gio.icon_new_for_string(`${this.path}/icons/purser-symbolic.svg`);
    this._takeSuperKey();
    this._corner = this._settings.get_boolean("hot-corner") ? new HotCorner(() => this.toggleLauncher()) : null;
    this._activities = Main.panel.statusArea.activities ?? null;
    this._activities?.container.hide();
    this._purserButton = new PurserActivities(this._mark, () => this.toggleLauncher());
    Main.panel.addToStatusArea(`${this.uuid}-activities`, this._purserButton, 0, "left");
    this._shell = new Gio.Settings({ schema_id: "org.gnome.shell" });
    this._pins = pinnedApps(this._shell.get_strv("favorite-apps"));
    this._favId = this._shell.connect("changed::favorite-apps", () => { this._pins = pinnedApps(this._shell.get_strv("favorite-apps")); this._bar?.setPins(this._pins); });
    this._bar = this._settings.get_boolean("bar") ? new PurserBar({ mark: this._mark, pins: this._pins, openApp, openLauncher: () => this.toggleLauncher() }) : null;
    PIN_KEYS.forEach((key, i) => Main.wm.addKeybinding(key, this._settings, Meta.KeyBindingFlags.IGNORE_AUTOREPEAT, Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW, () => this._openPin(i)));
    Main.wm.addKeybinding(SHORTCUTS_KEY, this._settings, Meta.KeyBindingFlags.IGNORE_AUTOREPEAT, Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW, () => openPane("settings/keyboard"));

    // A Meet call holds the idle lock: Purser Meet switches the camera on for a call and off when its window closes
    // (src/meet.ts, org.gnome.desktop.privacy disable-camera), so a switched-on camera is a call that runs.
    this._privacy = new Gio.Settings({ schema_id: "org.gnome.desktop.privacy" });
    this._cookie = 0;
    this._holdTimer = 0;
    this._holdSpent = false;
    this._holdGen ??= 0; // kept across lock and unlock, so an answer to an older request is never adopted
    this._privacyId = this._privacy.connect("changed::disable-camera", () => this._syncHold());
    this._holdSetId = this._settings.connect("changed::meet-hold", () => this._syncHold());
    this._syncHold();

    this.tuneDisplay(false);
  }

  _stopSession() {
    if (!this._indicator && !this._quick) return;
    this._palette?.close();
    this._palette = null;
    this._launcher?.close();
    this._launcher = null;
    Main.wm.removeKeybinding(LAUNCHER_KEY);
    for (const key of PIN_KEYS) Main.wm.removeKeybinding(key);
    Main.wm.removeKeybinding(SHORTCUTS_KEY);
    this._giveSuperKeyBack();
    this._corner?.destroy();
    this._corner = null;
    this._bar?.destroy();
    this._bar = null;
    if (this._favId) this._shell.disconnect(this._favId);
    this._favId = 0;
    this._shell = null;
    this._purserButton?.destroy();
    this._purserButton = null;
    this._activities?.container.show();
    this._activities = null;
    if (this._dashId) this._settings.disconnect(this._dashId);
    this._dashId = 0;
    this._showDash();
    if (this._privacyId) this._privacy.disconnect(this._privacyId);
    if (this._holdSetId) this._settings.disconnect(this._holdSetId);
    this._privacyId = this._holdSetId = 0;
    this._release();
    this._privacy = null;
    this._cancel?.cancel();
    this._cancel = null;
    this._indicator?.destroy();
    this._indicator = null;
    this._quick?.destroy();
    this._quick = null;
  }

  onState(raw) {
    this._lastRaw = raw;
    this._quick?.update(raw);
    this._bar?.update(raw);
  }

  // ---- the Super key: Purser's launcher in place of GNOME's overview ---------------------------------------------
  // GNOME's own handler of Mutter's overlay-key (windowManager.js: it toggles the overview) is blocked while the
  // extension runs and unblocked when it stops; the Purser handler is connected in its place.
  _takeSuperKey() {
    if (!this._settings.get_boolean("super-key") || this._overlayId) return;
    const id = GObject.signal_handler_find(global.display, { signalId: "overlay-key" });
    if (!id) { console.error("purser: GNOME's Super-key handler was not found; Super keeps opening the overview"); return; }
    GObject.signal_handler_block(global.display, id);
    this._shellOverlayId = id;
    this._overlayId = global.display.connect("overlay-key", () => {
      if (this._launcher || (Main.actionMode & (Shell.ActionMode.NORMAL | Shell.ActionMode.OVERVIEW))) this.toggleLauncher();
    });
  }

  _giveSuperKeyBack() {
    if (this._overlayId) global.display.disconnect(this._overlayId);
    if (this._shellOverlayId) GObject.signal_handler_unblock(global.display, this._shellOverlayId);
    this._overlayId = this._shellOverlayId = 0;
  }

  /** The Purser launcher (launcher.js), full screen; again closes it. User session only (nothing on a locked screen). */
  toggleLauncher() {
    if (this._launcher) { this._launcher.close(); return; }
    // Super pressed and let go closes it on the key's release; the overlay-key that follows must not open it again.
    if (!this._indicator || Date.now() - (this._launcherClosedAt ?? 0) < 300) return;
    this._palette?.close();
    if (Main.overview.visible) Main.overview.hide();
    const { byId, list } = installedApps();
    const launcher = new PurserLauncher({ apps: list, folders: readFolders(), iconFor: (id) => byId.get(id)?.get_icon() ?? null, raw: this._lastRaw, mark: this._mark, run: (r) => runItem(this, r) });
    launcher.connect("closed", () => { if (this._launcher === launcher) this._launcher = null; this._launcherClosedAt = Date.now(); });
    this._launcher = launcher;
    if (!launcher.open()) { this._launcher = null; launcher.destroy(); }
  }

  _openPin(i) {
    if (Main.overview.visible) Main.overview.hide();
    if (this._bar) this._bar.openPin(i); else if (this._pins?.[i]) openApp(this._pins[i]);
  }

  openPalette() {
    if (this._settings.get_string("launcher-mode") === "search") {
      if (Main.overview.visible) Main.overview.hide(); else Main.overview.focusSearch();
      return;
    }
    if (this._palette) { this._palette.close(); return; }
    this._launcher?.close();
    if (Main.overview.visible) Main.overview.hide();
    this._palette = new PaletteDialog(this);
    this._palette.connect("closed", () => { this._palette = null; });
    if (!this._palette.open()) { this._palette.destroy(); this._palette = null; }
  }

  // ---- the dash -------------------------------------------------------------------------------------------------
  _syncDash() {
    if (this._settings.get_boolean("hide-dash")) this._hideDash(); else this._showDash();
  }

  _hideDash() {
    const dash = Main.overview.dash;
    if (!dash || this._dashHidden) return;
    this._dashHidden = true;
    dash.hide();
    dash.height = 0;
  }

  _showDash() {
    const dash = Main.overview.dash;
    if (!dash || !this._dashHidden) return;
    this._dashHidden = false;
    dash.show();
    dash.height = -1;
    dash.setMaxSize(-1, -1);
  }

  // ---- the idle-lock hold during a Meet call --------------------------------------------------------------------
  _syncHold() {
    const call = this._privacy && !this._privacy.get_boolean("disable-camera");
    if (!call) this._holdSpent = false;
    if (call && this._settings.get_boolean("meet-hold") && !this._holdSpent) this._inhibit(); else this._release();
  }

  _inhibit() {
    if (this._cookie || this._holdTimer) return;
    const gen = ++this._holdGen;
    const max = Math.min(480, Math.max(15, this._settings.get_uint("meet-hold-max-minutes")));
    // Bounded: a call that never ends (or a camera left on) gets the normal idle lock back after `max` minutes.
    this._holdTimer = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, max * 60, () => { this._holdTimer = 0; this._holdSpent = true; this._release(); return GLib.SOURCE_REMOVE; });
    Gio.DBus.session.call("org.gnome.SessionManager", "/org/gnome/SessionManager", "org.gnome.SessionManager", "Inhibit",
      new GLib.Variant("(susu)", ["os.purser.Meet", 0, "A Purser Meet call is running", INHIBIT_IDLE]), new GLib.VariantType("(u)"),
      Gio.DBusCallFlags.NONE, 5000, null, (conn, res) => {
        let cookie = 0;
        try { [cookie] = conn.call_finish(res).deepUnpack(); } catch (e) { console.error(`purser: idle hold refused: ${e}`); }
        if (!cookie) return;
        if (gen !== this._holdGen || !this._holdTimer) { this._uninhibit(cookie); return; } // released while on its way
        this._cookie = cookie;
        this._quick?.setHold(true);
      });
  }

  _release() {
    this._holdGen = (this._holdGen ?? 0) + 1;
    if (this._holdTimer) { GLib.source_remove(this._holdTimer); this._holdTimer = 0; }
    if (this._cookie) { this._uninhibit(this._cookie); this._cookie = 0; }
    this._quick?.setHold(false);
  }

  _uninhibit(cookie) {
    Gio.DBus.session.call("org.gnome.SessionManager", "/org/gnome/SessionManager", "org.gnome.SessionManager", "Uninhibit",
      new GLib.Variant("(u)", [cookie]), null, Gio.DBusCallFlags.NONE, 5000, null, (conn, res) => {
        try { conn.call_finish(res); } catch (e) { console.error(`purser: idle hold release: ${e}`); }
      });
  }

  // ---- the laptop panel: fastest refresh, sharp scale (display.js plans; Mutter applies, persistently) -----------
  tuneDisplay(force) {
    const s = this._settings;
    if (!s || (!force && (!s.get_boolean("display-tune") || s.get_boolean("display-tuned")))) return;
    const [name, path, iface] = DISPLAY_BUS;
    const bus = Gio.DBus.session;
    const cancel = this._cancel;
    const say = (title, body) => this._indicator?._notify({ title, body, urgency: "normal", open: "devices" });
    bus.call(name, path, "org.freedesktop.DBus.Properties", "Get", new GLib.Variant("(ss)", [iface, "ApplyMonitorsConfigAllowed"]), null,
      Gio.DBusCallFlags.NONE, 5000, cancel, (c1, r1) => {
        let allowed;
        try { allowed = c1.call_finish(r1).recursiveUnpack()[0] === true; } catch { allowed = false; }
        if (!allowed) { if (force) say("The screen was left as it is", "This session may not change the display."); return; }
        bus.call(name, path, iface, "GetCurrentState", null, null, Gio.DBusCallFlags.NONE, 5000, cancel, (c2, r2) => {
          let plan = null;
          try { plan = planDisplay(c2.call_finish(r2).recursiveUnpack(), { scale: s.get_double("display-scale") }); } catch (e) { console.error(`purser: display state: ${e}`); }
          if (!plan) { if (force) say("The screen was left as it is", "Only the laptop panel on its own is set (no external screen attached)."); return; }
          if (!plan.change) { s.set_boolean("display-tuned", true); if (force) say("The screen is already set", `${plan.refresh} Hz at ${Math.round(plan.scale * 100)} %.`); return; }
          bus.call(name, path, iface, "ApplyMonitorsConfig", new GLib.Variant("(uua(iiduba(ssa{sv}))a{sv})", [plan.serial, 2, plan.logical, {}]), null,
            Gio.DBusCallFlags.NONE, 10000, cancel, (c3, r3) => {
              try {
                c3.call_finish(r3);
                s.set_boolean("display-tuned", true);
                say("Screen set", `${plan.refresh} Hz at ${Math.round(plan.scale * 100)} % (was ${plan.from.refresh} Hz at ${Math.round(plan.from.scale * 100)} %). Change it in Settings, Displays.`);
              } catch (e) {
                console.error(`purser: display apply: ${e}`);
              }
            });
        });
      });
  }
}

