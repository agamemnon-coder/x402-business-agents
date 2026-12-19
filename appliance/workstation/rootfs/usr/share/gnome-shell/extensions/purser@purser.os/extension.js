// Purser OS Workstation's top-bar indicator and companion (GNOME Shell 49 to 51, ES modules).
//
// It reads $XDG_RUNTIME_DIR/purser/state.json, which purser-desk (the user's own service) rewrites every 15 seconds,
// and draws what state.js says: a dot (green only on a live, all-good answer), the number of approvals waiting, a menu
// with the guard, the vault, the N1 link and approvals, and the companion. It raises a desktop notification for a new
// approval or a guard incident. It approves nothing and changes nothing: its actions open Purser's apps, and its power
// section locks, restarts or shuts down through GNOME's own dialogs (or restarts into Windows once, after a confirm).
/* global TextDecoder, console */
import GLib from "gi://GLib";
import Gio from "gi://Gio";
import GObject from "gi://GObject";
import St from "gi://St";
import Clutter from "gi://Clutter";
import { Extension } from "resource:///org/gnome/shell/extensions/extension.js";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import * as PanelMenu from "resource:///org/gnome/shell/ui/panelMenu.js";
import * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";
import * as MessageTray from "resource:///org/gnome/shell/ui/messageTray.js";
import * as ModalDialog from "resource:///org/gnome/shell/ui/modalDialog.js";
import * as Dialog from "resource:///org/gnome/shell/ui/dialog.js";
import { indicatorView, notifications, petView } from "./state.js";

const APPS = { status: "os.purser.Status.desktop",
  security: "os.purser.SecurityCenter.desktop",
  approvals: "os.purser.Approvals.desktop",
  ask: "os.purser.Ask.desktop",
  agents: "os.purser.Agents.desktop",
};
const POLL_S = 15;

function launch(id) {
  const app = Gio.DesktopAppInfo.new(APPS[id]);
  if (app) app.launch([], null);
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
      this._dot = new St.Widget({ style_class: "purser-dot", y_align: Clutter.ActorAlign.CENTER });
      this._badge = new St.Label({ style_class: "purser-badge", text: "", visible: false, y_align: Clutter.ActorAlign.CENTER });
      box.add_child(this._pet);
      box.add_child(this._mark);
      box.add_child(this._dot);
      box.add_child(this._badge);
      this.add_child(box);

      this._rows = new PopupMenu.PopupMenuSection();
      this.menu.addMenuItem(this._rows);
      this._says = new PopupMenu.PopupMenuItem("", { reactive: false });
      this._says.label.add_style_class_name("purser-says");
      this.menu.addMenuItem(this._says);
      this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
      for (const [id, label] of [["security", "Open the Security Center"], ["approvals", "Approvals (on the vault's screen)"], ["agents", "Agents hub"], ["ask", "Ask Purser"]]) {
        const item = new PopupMenu.PopupMenuItem(label);
        item.connect("activate", () => launch(id));
        this.menu.addMenuItem(item);
      }
      this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
      // Power: GNOME's own dialogs for restart and shut down (they ask, and list apps with unsaved work).
      const power = new PopupMenu.PopupSubMenuMenuItem("Aan/uit  ·  Power", true);
      power.icon.icon_name = "system-shutdown-symbolic";
      for (const [label, icon, act] of [
        ["Vergrendelen  ·  Lock", "system-lock-screen-symbolic", () => Main.screenShield.lock(true)],
        ["Herstarten  ·  Restart", "system-reboot-symbolic", () => spawn(["gnome-session-quit", "--reboot"])],
        ["Afsluiten  ·  Shut down", "system-shutdown-symbolic", () => spawn(["gnome-session-quit", "--power-off"])],
        ["Herstart naar Windows  ·  Restart into Windows", "computer-symbolic", () => new WindowsDialog().open()],
      ]) {
        const item = new PopupMenu.PopupImageMenuItem(label, icon);
        item.connect("activate", act);
        power.menu.addMenuItem(item);
      }
      this.menu.addMenuItem(power);
      this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
      const toggle = new PopupMenu.PopupSwitchMenuItem("Companion", this._settings.get_boolean("companion"));
      toggle.connect("toggled", (_i, on) => this._settings.set_boolean("companion", on));
      this.menu.addMenuItem(toggle);

      this._settingsId = this._settings.connect("changed", () => this._draw());
      this._animId = St.Settings.get().connect("notify::enable-animations", () => this._draw());
      this._poll = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, POLL_S, () => { this._read(); return GLib.SOURCE_CONTINUE; });
      this._read();
    }

    _read() {
      const path = GLib.build_filenamev([GLib.get_user_runtime_dir(), "purser", "state.json"]);
      Gio.File.new_for_path(path).load_contents_async(null, (f, res) => {
        let raw = null;
        try {
          const [, bytes] = f.load_contents_finish(res);
          if (bytes.length < 65536) raw = JSON.parse(new TextDecoder().decode(bytes));
        } catch {
          raw = null;
        }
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
      this.accessible_name = v.tooltip;
      this._rows.removeAll();
      for (const r of v.rows) {
        const item = new PopupMenu.PopupBaseMenuItem({ reactive: false });
        item.add_child(new St.Label({ text: r.label, style_class: "purser-row-label" }));
        item.add_child(new St.Label({ text: r.value, style_class: `purser-row-value ${r.level}`, x_expand: true, x_align: Clutter.ActorAlign.END }));
        this._rows.addMenuItem(item);
      }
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
      if (this._settingsId) this._settings.disconnect(this._settingsId);
      if (this._animId) St.Settings.get().disconnect(this._animId);
      this._source?.destroy();
      super.destroy();
    }
  },
);

export default class PurserExtension extends Extension {
  enable() {
    this._indicator = new PurserIndicator(this);
    Main.panel.addToStatusArea(this.uuid, this._indicator, 0, "right");
  }

  disable() {
    this._indicator?.destroy();
    this._indicator = null;
  }
}
