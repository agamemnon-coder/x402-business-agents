// Purser OS Workstation's launcher (GNOME Shell 49 to 51, ES modules): the full-screen Purser start screen that the
// Super key, the hot corner and the top bar's Purser button open in place of GNOME's overview.
//
// Drawn by the extension with St widgets over the desktop's own wallpaper (GNOME's BackgroundManager: the timed trust
// globe), dimmed under a Purser scrim: the clock and a status line (state.js, the same state file as the top bar), a big
// search field (palette.js paletteResults: apps, the desk's inner views, a calculator, Purser's actions), the open
// windows as cards on one row, and Purser's apps as tiles in Purser's folders (Security, Work, Build, System; dconf
// 00-purser's app folders and palette.js DESK_APPS). Keyboard first: type to search, the arrows move, Enter opens, Esc
// closes (Esc with a query clears it first). Reduced motion (GNOME's animations off) draws it without a fade.
//
// It only opens apps (Shell.App, or purser-app <id> for a desk app GNOME has not indexed yet) and runs the palette's own
// actions through extension.js runItem: nothing here approves, pays, signs or switches Lockdown Mode. It exists only in
// the user session: extension.js builds it from _startSession() and closes it in _stopSession() (on lock and disable).
/* global console, global */
import GLib from "gi://GLib";
import Gio from "gi://Gio";
import GObject from "gi://GObject";
import St from "gi://St";
import Clutter from "gi://Clutter";
import Meta from "gi://Meta";
import Shell from "gi://Shell";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import * as Background from "resource:///org/gnome/shell/ui/background.js";
import * as PanelMenu from "resource:///org/gnome/shell/ui/panelMenu.js";
import { indicatorView } from "./state.js";
import { launcherSections, paletteResults } from "./palette.js";

const ANIM_MS = 160;
const TILE_W = 106; // a tile's width in CSS px (stylesheet .purser-launcher-tile)
const MAX_WINDOWS = 6;
const MAX_RESULTS = 8;
const ARROWS = new Map([[Clutter.KEY_Up, St.DirectionType.UP], [Clutter.KEY_Down, St.DirectionType.DOWN], [Clutter.KEY_Left, St.DirectionType.LEFT], [Clutter.KEY_Right, St.DirectionType.RIGHT]]);

const scaleFactor = () => St.ThemeContext.get_for_stage(global.stage).scale_factor;
const animate = () => St.Settings.get().enable_animations;

/** Scroll the launcher's body so a focused tile or card is in view (its own few lines: GNOME moved its helper between
 *  versions, and a missing import would stop the whole extension from loading). */
function scrollIntoView(scroll, body, actor) {
  const adj = scroll.vadjustment ?? scroll.get_vscroll_bar?.()?.get_adjustment?.();
  if (!adj) return;
  let y = 0, a = actor;
  while (a && a !== body) { y += a.get_allocation_box().y1; a = a.get_parent(); }
  if (a !== body) return;
  const pad = 12 * scaleFactor();
  if (y < adj.value) adj.value = Math.max(0, y - pad);
  else if (y + actor.height > adj.value + adj.page_size) adj.value = y + actor.height - adj.page_size + pad;
}

/** An app's icon: its desktop file's (GNOME's index), else the icon named after it (Icon=os.purser.X, the Purser theme). */
function appIcon(gicon, desktop, size) {
  const icon = new St.Icon({ style_class: "purser-launcher-icon", icon_size: size });
  if (gicon) icon.gicon = gicon; else icon.icon_name = desktop.replace(/\.desktop$/, "");
  return icon;
}

export const PurserLauncher = GObject.registerClass({ Signals: { closed: {} } },
  class PurserLauncher extends St.Widget {
    /**
     * @param {{ apps: {id: string, name: string, keywords?: string}[], folders: {id: string, name: string, apps: string[]}[],
     *   iconFor: (desktop: string) => Gio.Icon | null, raw: unknown, mark: Gio.Icon, run: (item: object) => void }} o
     */
    _init(o) {
      super._init({ style_class: "purser-launcher", reactive: true, layout_manager: new Clutter.BinLayout(), accessible_name: "Purser launcher" });
      this._o = o;
      this._sel = 0;
      this._results = [];
      this._closing = false;
      this._grab = null;
      const m = Main.layoutManager.primaryMonitor;
      this.set_position(m.x, m.y);
      this.set_size(m.width, m.height);
      const sf = scaleFactor();

      // The desktop's own wallpaper (the timed globe), as GNOME draws it, under a navy scrim.
      this._bg = new Clutter.Actor({ x_expand: true, y_expand: true });
      this.add_child(this._bg);
      try {
        this._bgManager = new Background.BackgroundManager({ container: this._bg, monitorIndex: Main.layoutManager.primaryIndex, controlPosition: false, vignette: true });
      } catch (e) {
        console.error(`purser: launcher background: ${e}`);
      }
      this._scrim = new St.Widget({ style_class: "purser-launcher-scrim", x_expand: true, y_expand: true });
      this.add_child(this._scrim);

      const content = new St.BoxLayout({ style_class: "purser-launcher-content", orientation: Clutter.Orientation.VERTICAL, x_expand: true, y_expand: true, x_align: Clutter.ActorAlign.CENTER });
      const width = Math.min(m.width - 96 * sf, 1680 * sf);
      content.width = width;
      this._content = content;
      this.add_child(content);

      // The head: the mark and "Purser OS", the status line; the clock at the right.
      const head = new St.BoxLayout({ style_class: "purser-launcher-head", x_expand: true });
      const brand = new St.BoxLayout({ style_class: "purser-launcher-brand", orientation: Clutter.Orientation.VERTICAL, x_expand: true, y_align: Clutter.ActorAlign.CENTER });
      const name = new St.BoxLayout({ style_class: "purser-launcher-name" });
      name.add_child(new St.Icon({ style_class: "purser-launcher-mark", gicon: o.mark, icon_size: 26 }));
      name.add_child(new St.Label({ style_class: "purser-launcher-title", text: "Purser OS", y_align: Clutter.ActorAlign.CENTER }));
      brand.add_child(name);
      this._status = new St.BoxLayout({ style_class: "purser-launcher-status" });
      brand.add_child(this._status);
      head.add_child(brand);
      const clock = new St.BoxLayout({ style_class: "purser-launcher-clock", orientation: Clutter.Orientation.VERTICAL, y_align: Clutter.ActorAlign.CENTER });
      this._time = new St.Label({ style_class: "purser-launcher-time", x_align: Clutter.ActorAlign.END });
      this._date = new St.Label({ style_class: "purser-launcher-date", x_align: Clutter.ActorAlign.END });
      clock.add_child(this._time);
      clock.add_child(this._date);
      head.add_child(clock);
      content.add_child(head);

      // The search field.
      this._entry = new St.Entry({
        style_class: "purser-launcher-entry", can_focus: true, x_expand: true,
        hint_text: "Zoek apps, acties, rekenen…  ·  Search apps, actions, or type a sum",
        primary_icon: new St.Icon({ style_class: "purser-launcher-entry-icon", icon_name: "system-search-symbolic", icon_size: 20 }),
      });
      this._entry.clutter_text.connect("text-changed", () => { this._sel = 0; this._fill(); });
      this._entry.clutter_text.connect("activate", () => { if (this._results.length) this._activate(this._results[this._sel]); });
      this._entry.clutter_text.connect("key-press-event", (_a, ev) => this._entryKey(ev.get_key_symbol()));
      content.add_child(this._entry);

      // The body: the windows and the app sections, or the results of a search.
      this._scroll = new St.ScrollView({ style_class: "purser-launcher-scroll", hscrollbar_policy: St.PolicyType.NEVER, vscrollbar_policy: St.PolicyType.AUTOMATIC, overlay_scrollbars: true, x_expand: true, y_expand: true });
      this._body = new St.BoxLayout({ orientation: Clutter.Orientation.VERTICAL, x_expand: true });
      this._home = new St.BoxLayout({ style_class: "purser-launcher-home", orientation: Clutter.Orientation.VERTICAL, x_expand: true });
      this._list = new St.BoxLayout({ style_class: "purser-launcher-results", orientation: Clutter.Orientation.VERTICAL, x_expand: true, visible: false });
      this._body.add_child(this._home);
      this._body.add_child(this._list);
      this._scroll.set_child(this._body);
      content.add_child(this._scroll);
      content.add_child(new St.Label({ style_class: "purser-launcher-hint", x_align: Clutter.ActorAlign.CENTER, text: "Typ om te zoeken · pijltjes kiezen · Enter openen · Esc sluiten   ·   Type to search · arrows choose · Enter opens · Esc closes" }));

      this._buildWindows(width);
      this._buildSections(width);
      this._drawStatus(o.raw);
      this._tick();
      this._clock = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, 10, () => { this._tick(); return GLib.SOURCE_CONTINUE; });
      this.connect("destroy", () => this._onDestroy());
    }

    // ---- building -------------------------------------------------------------------------------------------------
    _button(styleClass, name, onClick) {
      const b = new St.Button({ style_class: styleClass, can_focus: true, reactive: true, accessible_name: name });
      b.connect("clicked", onClick);
      b.connect("key-focus-in", () => scrollIntoView(this._scroll, this._body, b));
      return b;
    }

    _header(text, count) {
      const h = new St.BoxLayout({ style_class: "purser-launcher-section-head" });
      h.add_child(new St.Label({ style_class: "purser-launcher-section-title", text }));
      if (count !== null) h.add_child(new St.Label({ style_class: "purser-launcher-section-count", text: String(count), y_align: Clutter.ActorAlign.CENTER }));
      return h;
    }

    /** The open windows (most recent first), as cards with a live thumbnail, on one row. */
    _buildWindows(width) {
      const sf = scaleFactor();
      const tracker = Shell.WindowTracker.get_default();
      const wins = global.display.get_tab_list(Meta.TabList.NORMAL, null).filter((w) => !w.skip_taskbar).slice(0, MAX_WINDOWS);
      if (!wins.length) return;
      const section = new St.BoxLayout({ style_class: "purser-launcher-windows-section", orientation: Clutter.Orientation.VERTICAL, x_expand: true });
      section.add_child(this._header("Open vensters  ·  Open windows", wins.length));
      const row = new St.BoxLayout({ style_class: "purser-launcher-windows", x_expand: true });
      const cardW = Math.min(260 * sf, Math.floor((width - (MAX_WINDOWS - 1) * 14 * sf) / MAX_WINDOWS)), thumbW = cardW - 16 * sf, thumbH = Math.round(thumbW * 0.58);
      for (const w of wins) {
        const app = tracker.get_window_app(w);
        const title = w.get_title() || app?.get_name() || "Window";
        const card = this._button("purser-launcher-window", title, () => { this.close(); Main.activateWindow(w); });
        card.width = cardW;
        const box = new St.BoxLayout({ orientation: Clutter.Orientation.VERTICAL, x_expand: true });
        const thumb = new St.Widget({ style_class: "purser-launcher-thumb", layout_manager: new Clutter.BinLayout(), width: thumbW, height: thumbH });
        const actor = w.get_compositor_private();
        if (actor && actor.width > 0 && actor.height > 0) {
          const s = Math.min(thumbW / actor.width, thumbH / actor.height, 1);
          thumb.add_child(new Clutter.Clone({ source: actor, width: Math.round(actor.width * s), height: Math.round(actor.height * s), x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.CENTER, x_expand: true, y_expand: true }));
        }
        box.add_child(thumb);
        const label = new St.BoxLayout({ style_class: "purser-launcher-window-label" });
        if (app) label.add_child(app.create_icon_texture(18 * sf));
        label.add_child(new St.Label({ style_class: "purser-launcher-window-title", text: title, x_expand: true, y_align: Clutter.ActorAlign.CENTER }));
        box.add_child(label);
        card.set_child(box);
        row.add_child(card);
      }
      section.add_child(row);
      this._home.add_child(section);
    }

    /** Purser's apps in Purser's folders, as tiles; two columns of section cards, balanced by their rows. */
    _buildSections(width) {
      const sf = scaleFactor();
      const sections = launcherSections(this._o.folders, this._o.apps);
      const cols = new St.BoxLayout({ style_class: "purser-launcher-columns", x_expand: true });
      const colW = Math.floor((width - 20 * sf) / 2);
      const perRow = Math.max(3, Math.floor((colW - 36 * sf) / (TILE_W * sf)));
      const columns = [0, 1].map(() => ({ box: new St.BoxLayout({ style_class: "purser-launcher-column", orientation: Clutter.Orientation.VERTICAL, x_expand: true, width: colW }), rows: 0 }));
      for (const s of sections) {
        const rows = Math.ceil(s.apps.length / perRow) + 1;
        const col = columns[0].rows <= columns[1].rows ? columns[0] : columns[1];
        col.rows += rows;
        const card = new St.BoxLayout({ style_class: "purser-launcher-section", orientation: Clutter.Orientation.VERTICAL, x_expand: true });
        card.add_child(this._header(s.title, s.apps.length));
        const layout = new Clutter.GridLayout({ column_spacing: 6 * sf, row_spacing: 6 * sf });
        const grid = new St.Widget({ style_class: "purser-launcher-grid", layout_manager: layout, x_expand: true });
        s.apps.forEach((a, i) => {
          const title = a.title ?? a.desktop;
          const tile = this._button("purser-launcher-tile", title, () => this._activate({ run: "app", app: a.desktop }));
          const box = new St.BoxLayout({ orientation: Clutter.Orientation.VERTICAL, x_expand: true });
          box.add_child(appIcon(this._o.iconFor(a.desktop), a.desktop, 52));
          box.add_child(new St.Label({ style_class: "purser-launcher-tile-label", text: title, x_align: Clutter.ActorAlign.CENTER }));
          tile.set_child(box);
          layout.attach(tile, i % perRow, Math.floor(i / perRow), 1, 1);
        });
        card.add_child(grid);
        col.box.add_child(card);
      }
      for (const c of columns) cols.add_child(c.box);
      this._home.add_child(cols);
    }

    _drawStatus(raw) {
      const v = indicatorView(raw, Date.now());
      this._status.destroy_all_children();
      for (const r of v.rows.filter((x) => ["guard", "vault", "n1", "approvals", "lockdown"].includes(x.id))) {
        const chip = new St.BoxLayout({ style_class: "purser-launcher-chip" });
        chip.add_child(new St.Widget({ style_class: `purser-launcher-dot ${r.level}`, y_align: Clutter.ActorAlign.CENTER }));
        chip.add_child(new St.Label({ style_class: "purser-launcher-chip-label", text: r.label, y_align: Clutter.ActorAlign.CENTER }));
        chip.add_child(new St.Label({ style_class: `purser-launcher-chip-value ${r.level}`, text: r.value, y_align: Clutter.ActorAlign.CENTER }));
        this._status.add_child(chip);
      }
      this._status.accessible_name = v.tooltip;
    }

    _tick() {
      const now = GLib.DateTime.new_now_local();
      this._time.text = now.format("%H:%M");
      this._date.text = now.format("%A %-d %B");
    }

    // ---- searching ------------------------------------------------------------------------------------------------
    _fill() {
      const q = this._entry.get_text().trim();
      this._home.visible = q === "";
      this._list.visible = q !== "";
      this._list.destroy_all_children();
      // "All apps" is this screen itself: it is left out of its own results.
      this._results = q ? paletteResults(q, this._o.apps, MAX_RESULTS + 1).filter((r) => r.run !== "apps").slice(0, MAX_RESULTS) : [];
      this._results.forEach((r, i) => {
        const row = new St.Button({ style_class: "purser-launcher-row", reactive: true, x_expand: true, accessible_name: r.title });
        const box = new St.BoxLayout({ style_class: "purser-launcher-row-box", x_expand: true });
        const icon = r.app ? appIcon(this._o.iconFor(r.app), r.app, 36) : new St.Icon({ style_class: "purser-launcher-row-icon", icon_name: r.icon ?? "application-x-executable-symbolic", icon_size: 24 });
        const text = new St.BoxLayout({ orientation: Clutter.Orientation.VERTICAL, x_expand: true, y_align: Clutter.ActorAlign.CENTER });
        text.add_child(new St.Label({ style_class: "purser-launcher-row-title", text: r.title }));
        if (r.subtitle) text.add_child(new St.Label({ style_class: "purser-launcher-row-subtitle", text: r.subtitle }));
        box.add_child(icon);
        box.add_child(text);
        row.set_child(box);
        row.connect("clicked", () => this._activate(r));
        row.connect("notify::hover", () => { if (row.hover) { this._sel = i; this._mark(); } });
        this._list.add_child(row);
      });
      this._mark();
    }

    _mark() {
      this._list.get_children().forEach((c, i) => { if (i === this._sel) c.add_style_pseudo_class("selected"); else c.remove_style_pseudo_class("selected"); });
    }

    _entryKey(sym) {
      if (sym === Clutter.KEY_Escape) {
        if (this._entry.get_text()) this._entry.set_text(""); else this.close();
        return Clutter.EVENT_STOP;
      }
      if (this._list.visible && (sym === Clutter.KEY_Down || sym === Clutter.KEY_Up)) {
        const n = this._results.length;
        if (n) this._sel = (this._sel + (sym === Clutter.KEY_Down ? 1 : n - 1)) % n;
        this._mark();
        return Clutter.EVENT_STOP;
      }
      if (!this._list.visible && sym === Clutter.KEY_Down) {
        this._home.navigate_focus(null, St.DirectionType.TAB_FORWARD, false);
        return Clutter.EVENT_STOP;
      }
      return Clutter.EVENT_PROPAGATE;
    }

    // A key on a tile or a card (the search field handles its own): arrows move, Esc closes, a letter starts a search.
    vfunc_key_press_event(event) {
      const sym = event.get_key_symbol();
      if (sym === Clutter.KEY_Escape) { this.close(); return Clutter.EVENT_STOP; }
      const dir = ARROWS.get(sym);
      if (dir !== undefined) {
        if (!this._home.navigate_focus(global.stage.get_key_focus(), dir, false) && dir === St.DirectionType.UP) this._entry.grab_key_focus();
        return Clutter.EVENT_STOP;
      }
      const ch = event.get_key_unicode();
      const mods = event.get_state() & (Clutter.ModifierType.CONTROL_MASK | Clutter.ModifierType.MOD1_MASK | Clutter.ModifierType.SUPER_MASK);
      if (!mods && ch && /^\S$/u.test(ch)) {
        this._entry.grab_key_focus();
        this._entry.set_text(this._entry.get_text() + ch);
        return Clutter.EVENT_STOP;
      }
      return Clutter.EVENT_PROPAGATE;
    }

    // Super pressed and let go on its own closes the launcher, as it opened it.
    vfunc_key_release_event(event) {
      const sym = event.get_key_symbol();
      if (sym === Clutter.KEY_Super_L || sym === Clutter.KEY_Super_R) { this.close(); return Clutter.EVENT_STOP; }
      return Clutter.EVENT_PROPAGATE;
    }

    // A click on the empty ground (not on a tile, a card or the field) closes it, as GNOME's overview did.
    vfunc_button_release_event(event) {
      const a = global.stage.get_event_actor(event);
      if (a === this || a === this._scrim || a === this._content || a === this._body || a === this._home || this._bg.contains(a)) { this.close(); return Clutter.EVENT_STOP; }
      return Clutter.EVENT_PROPAGATE;
    }

    _activate(r) {
      if (!r) return;
      this.close();
      this._o.run(r);
    }

    // ---- opening and closing --------------------------------------------------------------------------------------
    open() {
      Main.layoutManager.addTopChrome(this);
      this._grab = Main.pushModal(this, { actionMode: Shell.ActionMode.SYSTEM_MODAL });
      if ((this._grab.get_seat_state() & Clutter.GrabState.KEYBOARD) === 0) {
        Main.popModal(this._grab);
        this._grab = null;
        return false;
      }
      this._entry.grab_key_focus();
      if (animate()) {
        this.opacity = 0;
        this._content.set_pivot_point(0.5, 0.4);
        this._content.set_scale(0.98, 0.98);
        this.ease({ opacity: 255, duration: ANIM_MS, mode: Clutter.AnimationMode.EASE_OUT_QUAD });
        this._content.ease({ scale_x: 1, scale_y: 1, duration: ANIM_MS, mode: Clutter.AnimationMode.EASE_OUT_QUAD });
      }
      return true;
    }

    close() {
      if (this._closing) return;
      this._closing = true;
      if (this._grab) { Main.popModal(this._grab); this._grab = null; }
      this.emit("closed");
      if (animate()) this.ease({ opacity: 0, duration: ANIM_MS * 0.75, mode: Clutter.AnimationMode.EASE_OUT_QUAD, onStopped: () => this.destroy() });
      else this.destroy();
    }

    _onDestroy() {
      if (this._clock) GLib.source_remove(this._clock);
      this._clock = 0;
      if (this._grab) { Main.popModal(this._grab); this._grab = null; }
      this._bgManager?.destroy();
      this._bgManager = null;
    }
  },
);

// ---------------------------------------------------------------------------------------------------------------
// The hot corner: the primary monitor's top-left pixel opens the launcher (once per visit: the pointer leaves to arm it
// again). GNOME's own hot corner stays off (dconf enable-hot-corners=false), so GNOME's overview never opens from it.
// Hidden over a fullscreen window (trackFullscreen), like GNOME's.
export class HotCorner {
  constructor(onTrigger) {
    this._armed = true;
    this._actor = new Clutter.Actor({ name: "purser-hot-corner", reactive: true, width: 1, height: 1 });
    Main.layoutManager.addChrome(this._actor, { affectsInputRegion: true, trackFullscreen: true });
    this._ids = [
      this._actor.connect("enter-event", () => { if (this._armed) { this._armed = false; onTrigger(); } return Clutter.EVENT_PROPAGATE; }),
      this._actor.connect("leave-event", () => { this._armed = true; return Clutter.EVENT_PROPAGATE; }),
      this._actor.connect("button-release-event", () => { onTrigger(); return Clutter.EVENT_STOP; }),
    ];
    this._monitorsId = Main.layoutManager.connect("monitors-changed", () => this._place());
    this._place();
  }

  _place() {
    const m = Main.layoutManager.primaryMonitor;
    if (m) this._actor.set_position(m.x, m.y);
  }

  destroy() {
    for (const id of this._ids) this._actor.disconnect(id);
    this._ids = [];
    if (this._monitorsId) Main.layoutManager.disconnect(this._monitorsId);
    this._monitorsId = 0;
    this._actor.destroy(); // destroying a chrome actor untracks it (layout.js)
  }
}

// ---------------------------------------------------------------------------------------------------------------
// The top bar's Purser button, where GNOME's Activities button was (hidden while this one is there): the Purser mark
// and the word, opening the launcher on a click, a tap, Enter or Space.
export const PurserActivities = GObject.registerClass(
  class PurserActivities extends PanelMenu.Button {
    _init(mark, onActivate) {
      super._init(0.0, "Purser", true);
      this._onActivate = onActivate;
      this.add_style_class_name("purser-activities");
      this.accessible_name = "Purser launcher (Super)";
      const box = new St.BoxLayout({ style_class: "purser-activities-box", y_align: Clutter.ActorAlign.CENTER });
      box.add_child(new St.Icon({ style_class: "purser-activities-mark", gicon: mark, icon_size: 16, y_align: Clutter.ActorAlign.CENTER }));
      box.add_child(new St.Label({ style_class: "purser-activities-label", text: "Purser", y_align: Clutter.ActorAlign.CENTER }));
      this.add_child(box);
    }

    vfunc_event(event) {
      const t = event.type();
      if (t === Clutter.EventType.BUTTON_RELEASE || t === Clutter.EventType.TOUCH_END) { this._onActivate(); return Clutter.EVENT_STOP; }
      return Clutter.EVENT_PROPAGATE;
    }

    vfunc_key_release_event(event) {
      const sym = event.get_key_symbol();
      if (sym === Clutter.KEY_Return || sym === Clutter.KEY_KP_Enter || sym === Clutter.KEY_space) { this._onActivate(); return Clutter.EVENT_STOP; }
      return Clutter.EVENT_PROPAGATE;
    }
  },
);

/** The installed apps GNOME shows, for the launcher's search and tiles: [{id, name, keywords}] and their infos by id. */
export function installedApps() {
  const infos = Gio.AppInfo.get_all().filter((a) => a.should_show()).slice(0, 2000);
  return { byId: new Map(infos.map((a) => [a.get_id(), a])), list: infos.map((a) => ({ id: a.get_id(), name: a.get_name(), keywords: (a.get_keywords?.() ?? []).join(" ") })) };
}

/** GNOME's app folders as dconf sets them (00-purser): [{id, name, apps}]; empty when they cannot be read. */
export function readFolders() {
  try {
    const root = new Gio.Settings({ schema_id: "org.gnome.desktop.app-folders" });
    return root.get_strv("folder-children").slice(0, 32).map((id) => {
      const f = new Gio.Settings({ schema_id: "org.gnome.desktop.app-folders.folder", path: `/org/gnome/desktop/app-folders/folders/${id}/` });
      return { id, name: f.get_string("name"), apps: f.get_strv("apps") };
    });
  } catch (e) {
    console.error(`purser: app folders: ${e}`);
    return [];
  }
}
