// Purser OS Workstation's bar (GNOME Shell 49 to 51, ES modules): Purser's own dock, in place of GNOME's dash (which the
// extension keeps hidden: hide-dash). A slim floating glass bar at the foot of the primary monitor: at the left the
// Purser mark (it opens the Purser launcher), then the pinned Purser apps as their family tiles (the os.purser.* icons),
// a short blue bar under a running app's tile (brighter under the focused one), each named in a Purser tooltip on hover
// or focus; at the right a small status cluster: the guard, the vault and approvals as dots (state.js, no clock).
//
// The pins are GNOME's favourites, Purser's own apps only (palette.js pinnedApps); Super+1 to Super+9 open them
// (extension.js binds open-pin-1..9; dconf 00-purser takes GNOME's switch-to-application keys off them). It slides out
// of the way when a window overlaps it and comes back when the pointer touches the foot of the screen (a thin edge at the
// bar's width), or when nothing overlaps it any more. It opens apps only; it approves, pays and switches nothing.
// It exists only in the user session: extension.js builds it in _startSession() and destroys it in _stopSession()
// (on lock and on disable), with every signal it connected.
/* global global */
import GLib from "gi://GLib";
import St from "gi://St";
import Clutter from "gi://Clutter";
import Meta from "gi://Meta";
import Shell from "gi://Shell";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import { indicatorView } from "./state.js";

const ICON = 44;
const MARGIN = 12; // the gap between the bar and the foot of the screen, CSS px
const SLIDE_MS = 180;
const STATUS = ["guard", "vault", "approvals"];

export class PurserBar {
  /** @param {{ mark: import("gi://Gio").Icon, pins: string[], openApp: (desktop: string) => void, openLauncher: () => void }} o */
  constructor(o) {
    this._o = o;
    this._hidden = false;
    this._hover = false;
    this._tiles = [];
    this._sigs = [];
    this._idle = 0;
    this._later = 0;

    this.actor = new St.BoxLayout({ style_class: "purser-bar", reactive: true, track_hover: true, accessible_name: "Purser bar" });
    const mark = new St.Button({ style_class: "purser-bar-mark", can_focus: true, accessible_name: "Purser launcher (Super)" });
    mark.set_child(new St.Icon({ gicon: o.mark, icon_size: 22 }));
    mark.connect("clicked", () => o.openLauncher());
    this._tip(mark, "Purser  ·  Super");
    this.actor.add_child(mark);
    this.actor.add_child(new St.Widget({ style_class: "purser-bar-separator", y_align: Clutter.ActorAlign.CENTER }));
    this._pinBox = new St.BoxLayout({ style_class: "purser-bar-pins" });
    this.actor.add_child(this._pinBox);
    this.actor.add_child(new St.Widget({ style_class: "purser-bar-separator", y_align: Clutter.ActorAlign.CENTER }));
    this._status = new St.BoxLayout({ style_class: "purser-bar-status", y_align: Clutter.ActorAlign.CENTER });
    this.actor.add_child(this._status);

    // The tooltip: one label above the bar, seen and never touched.
    this._label = new St.Label({ style_class: "purser-bar-tooltip", visible: false });
    Main.layoutManager.addTopChrome(this._label, { affectsInputRegion: false });
    // The edge that brings a hidden bar back: a thin reactive strip at the foot, the bar's width.
    this._edge = new St.Widget({ style_class: "purser-bar-edge", reactive: true, visible: false });
    Main.layoutManager.addChrome(this._edge, { affectsInputRegion: true, trackFullscreen: true });
    Main.layoutManager.addChrome(this.actor, { affectsInputRegion: true, affectsStruts: false, trackFullscreen: true });

    const on = (obj, sig, fn) => this._sigs.push([obj, obj.connect(sig, fn)]);
    on(this.actor, "notify::width", () => this._place());
    on(this.actor, "notify::height", () => this._place());
    on(this.actor, "notify::hover", () => { if (this.actor.hover) this._hover = true; else this._settle(); });
    on(this._edge, "enter-event", () => { this._hover = true; this._show(); return Clutter.EVENT_PROPAGATE; });
    on(this._edge, "leave-event", () => { this._settle(); return Clutter.EVENT_PROPAGATE; });
    on(Main.layoutManager, "monitors-changed", () => this._place());
    on(Shell.AppSystem.get_default(), "app-state-changed", () => this._marks());
    on(Shell.WindowTracker.get_default(), "notify::focus-app", () => this._marks());
    on(Main.overview, "showing", () => { this.actor.hide(); this._edge.hide(); });
    on(Main.overview, "hidden", () => { this.actor.show(); this._queue(); });
    // What can make a window overlap the bar, or stop overlapping it.
    on(global.display, "restacked", () => this._queue());
    on(global.display, "grab-op-end", () => this._queue());
    on(global.display, "window-created", () => this._queue());
    on(global.workspace_manager, "active-workspace-changed", () => this._queue());
    for (const s of ["size-changed", "minimize", "unminimize", "map", "destroy"]) on(global.window_manager, s, () => this._queue());

    this.setPins(o.pins);
    this.update(null);
    this._place();
  }

  /** A Purser tooltip above `actor` while it is hovered or focused. */
  _tip(actor, text) {
    const show = () => {
      this._label.text = text;
      this._label.show();
      const [x, y] = actor.get_transformed_position();
      const lw = this._label.width, lh = this._label.height;
      this._label.set_position(Math.round(x + actor.width / 2 - lw / 2), Math.round(y - lh - 10 * St.ThemeContext.get_for_stage(global.stage).scale_factor));
    };
    const hide = () => this._label.hide();
    actor.connect("notify::hover", () => (actor.hover ? show() : hide()));
    actor.connect("key-focus-in", show);
    actor.connect("key-focus-out", hide);
    actor.connect("destroy", hide);
  }

  setPins(pins) {
    this._pins = pins.slice(0, 10);
    this._pinBox.destroy_all_children();
    this._tiles = [];
    const sys = Shell.AppSystem.get_default();
    this._pins.forEach((desktop, i) => {
      const app = sys.lookup_app(desktop);
      const name = app?.get_name() ?? desktop.replace(/^os\.purser\.|\.desktop$/g, "");
      const tile = new St.Button({ style_class: "purser-bar-tile", can_focus: true, accessible_name: name });
      const box = new St.BoxLayout({ orientation: Clutter.Orientation.VERTICAL });
      const icon = new St.Icon({ style_class: "purser-bar-icon", icon_size: ICON });
      if (app?.get_app_info()?.get_icon()) icon.gicon = app.get_app_info().get_icon(); else icon.icon_name = desktop.replace(/\.desktop$/, "");
      const run = new St.Widget({ style_class: "purser-bar-running", x_align: Clutter.ActorAlign.CENTER, opacity: 0 });
      box.add_child(icon);
      box.add_child(run);
      tile.set_child(box);
      tile.connect("clicked", () => this._o.openApp(desktop));
      this._tip(tile, i < 9 ? `${name}  ·  Super+${i + 1}` : name);
      this._pinBox.add_child(tile);
      this._tiles.push({ desktop, tile, run });
    });
    this._marks();
  }

  /** The running bar under a running app's tile; brighter and wider under the focused app's. */
  _marks() {
    const sys = Shell.AppSystem.get_default();
    const focus = Shell.WindowTracker.get_default().focus_app;
    for (const t of this._tiles) {
      const app = sys.lookup_app(t.desktop);
      const running = !!app && app.state !== Shell.AppState.STOPPED;
      t.run.opacity = running ? 255 : 0;
      if (app && focus === app) t.run.add_style_pseudo_class("focused"); else t.run.remove_style_pseudo_class("focused");
    }
  }

  /** The status cluster: the guard, the vault and approvals as dots (state.js indicatorView), no words, no clock. */
  update(raw) {
    const v = indicatorView(raw, Date.now());
    this._status.destroy_all_children();
    for (const r of v.rows.filter((x) => STATUS.includes(x.id))) {
      const dot = new St.Widget({ style_class: `purser-bar-dot ${r.level}`, reactive: true, track_hover: true, accessible_name: `${r.label}: ${r.value}`, y_align: Clutter.ActorAlign.CENTER });
      this._tip(dot, `${r.label}: ${r.value}`);
      this._status.add_child(dot);
    }
  }

  openPin(i) {
    const d = this._pins?.[i];
    if (d) this._o.openApp(d);
  }

  // ---- placing and hiding ---------------------------------------------------------------------------------------
  _place() {
    const m = Main.layoutManager.primaryMonitor;
    if (!m) return;
    const sf = St.ThemeContext.get_for_stage(global.stage).scale_factor;
    const w = this.actor.width, h = this.actor.height;
    const x = Math.round(m.x + (m.width - w) / 2), y = Math.round(m.y + m.height - h - MARGIN * sf);
    this.actor.set_position(x, y);
    this._edge.set_position(x, m.y + m.height - 2 * sf);
    this._edge.set_size(w, 2 * sf);
    this._area = { x, y, w, h };
    this._queue();
  }

  /** The pointer left the bar or its edge: give it a moment to reach the bar, then hide again if a window overlaps. */
  _settle() {
    if (this._later) GLib.source_remove(this._later);
    this._later = GLib.timeout_add(GLib.PRIORITY_LOW, 700, () => { this._later = 0; this._hover = this.actor.hover; this._queue(); return GLib.SOURCE_REMOVE; });
  }

  /** Coalesce the many window signals into one check, when the shell is idle. */
  _queue() {
    if (this._idle) return;
    this._idle = GLib.idle_add(GLib.PRIORITY_LOW, () => { this._idle = 0; this._check(); return GLib.SOURCE_REMOVE; });
  }

  /** Hide when a window on this workspace overlaps the bar (unless the pointer is on it); show when none does. */
  _check() {
    const a = this._area;
    if (!a || Main.overview.visible) return;
    const ws = global.workspace_manager.get_active_workspace();
    const overlaps = ws.list_windows().some((w) => {
      if (w.minimized || !w.showing_on_its_workspace() || w.get_window_type() === Meta.WindowType.DESKTOP) return false;
      const r = w.get_frame_rect();
      return r.x < a.x + a.w && r.x + r.width > a.x && r.y < a.y + a.h && r.y + r.height > a.y;
    });
    if (overlaps && !this._hover) this._hide(); else this._show();
  }

  _show() {
    if (!this._hidden) return;
    this._hidden = false;
    this._edge.hide();
    this._slide(0);
  }

  _hide() {
    if (this._hidden) return;
    this._hidden = true;
    this._label.hide();
    this._slide(this.actor.height + MARGIN * St.ThemeContext.get_for_stage(global.stage).scale_factor + 4);
    this._edge.show();
  }

  _slide(dy) {
    this.actor.remove_transition("translation-y");
    if (St.Settings.get().enable_animations) this.actor.ease({ translation_y: dy, duration: SLIDE_MS, mode: Clutter.AnimationMode.EASE_OUT_QUAD });
    else this.actor.translation_y = dy;
  }

  destroy() {
    if (this._idle) GLib.source_remove(this._idle);
    if (this._later) GLib.source_remove(this._later);
    this._idle = this._later = 0;
    for (const [obj, id] of this._sigs) obj.disconnect(id);
    this._sigs = [];
    this.actor.destroy(); // destroying a chrome actor untracks it (layout.js); its tiles hide the tooltip as they go
    this._edge.destroy();
    this._label.destroy();
  }
}
