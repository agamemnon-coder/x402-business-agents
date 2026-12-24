// Purser OS Workstation's lock screen status line (GNOME Shell 49 to 51, ES modules): under the top bar of the primary
// monitor, one line in words: the guard, the vault, updates, and Lockdown Mode when it is on (state.js lockStatus).
//
// It is drawn only while the screen is locked (extension.js creates it on the "unlock-dialog" session mode and destroys
// it on unlock). It reads the same local state file the top bar reads ($XDG_RUNTIME_DIR/purser/state.json, written by
// purser-desk): no network, no D-Bus, no process. Nothing on it is reactive: it takes no click and no key, so it can
// neither open an app nor approve anything from a locked screen, and it never stands in the way of GNOME's own unlock
// prompt (password, security key; a fingerprint only unlocks the screen, never approves; no face unlock).
/* global console */
import GLib from "gi://GLib";
import St from "gi://St";
import Clutter from "gi://Clutter";
import * as Main from "resource:///org/gnome/shell/ui/main.js";
import { lockStatus } from "./state.js";

/** While locked, the state file is read this often (the desk rewrites it every 15 s; a lock screen needs less). */
export const LOCK_POLL_S = 30;
/** The way back for a lost key (src/key/facts.ts LOST_HOW), for who can not get in: it must stand where they are. */
export const LOST = "Lost your key? Have your paper key ready. Hold Ctrl and Alt and press F5. If nothing happens, hold Fn too.";
export const AFTER_LOCKDOWN = "Key taken out? In Lockdown Mode it works again after a restart with the key in.";

export class LockStatus {
  /** @param {(done: (raw: unknown) => void) => void} read reads the state file asynchronously (extension.js readState). */
  constructor(read, raw) {
    this._read = read;
    this._dead = false;
    this._frame = new St.Widget({ style_class: "purser-lock-frame", reactive: false, can_focus: false, layout_manager: new Clutter.BinLayout() });
    this._line = new St.BoxLayout({ style_class: "purser-lock-status", reactive: false, x_align: Clutter.ActorAlign.CENTER, y_align: Clutter.ActorAlign.START, x_expand: true });
    this._stack = new St.BoxLayout({ orientation: Clutter.Orientation.VERTICAL, reactive: false, x_align: Clutter.ActorAlign.CENTER, x_expand: true, style_class: "purser-lock-stack" });
    this._stack.add_child(this._line);
    this._help = new St.Label({ style_class: "purser-lock-help", text: LOST, x_align: Clutter.ActorAlign.CENTER });
    this._help.clutter_text.line_wrap = true;
    this._stack.add_child(this._help);
    this._frame.add_child(this._stack);
    // Top chrome, above the screen shield, outside the input region: it is seen, never touched.
    Main.layoutManager.addTopChrome(this._frame, { affectsInputRegion: false, affectsStruts: false, trackFullscreen: false });
    this._monitorsId = Main.layoutManager.connect("monitors-changed", () => this._place());
    this._place();
    this._draw(raw);
    this._poll = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, LOCK_POLL_S, () => { this._refresh(); return GLib.SOURCE_CONTINUE; });
    this._refresh();
  }

  _place() {
    const m = Main.layoutManager.primaryMonitor;
    if (!m) return;
    const top = Main.panel?.height ?? 0;
    this._frame.set_position(m.x, m.y + top);
    this._frame.width = m.width;
  }

  _refresh() {
    this._read((raw) => { if (!this._dead) this._draw(raw); });
  }

  _draw(raw) {
    let v;
    try { v = lockStatus(raw, Date.now()); } catch (e) { console.error(`purser: lock status: ${e}`); return; }
    this._line.destroy_all_children();
    this._help.text = v.lockdown ? `${AFTER_LOCKDOWN}\n${LOST}` : LOST;
    this._line.accessible_name = `Purser: ${v.text}`;
    if (v.lockdown) this._line.add_child(new St.Label({ style_class: "purser-lock-chip lockdown", text: "Lockdown Mode", y_align: Clutter.ActorAlign.CENTER }));
    for (const it of v.items) {
      const item = new St.BoxLayout({ style_class: "purser-lock-item", y_align: Clutter.ActorAlign.CENTER });
      item.add_child(new St.Widget({ style_class: `purser-lock-dot ${it.level}`, y_align: Clutter.ActorAlign.CENTER }));
      item.add_child(new St.Label({ style_class: "purser-lock-label", text: it.label, y_align: Clutter.ActorAlign.CENTER }));
      item.add_child(new St.Label({ style_class: `purser-lock-value ${it.level}`, text: it.value, y_align: Clutter.ActorAlign.CENTER }));
      this._line.add_child(item);
    }
  }

  destroy() {
    this._dead = true;
    if (this._poll) GLib.source_remove(this._poll);
    this._poll = 0;
    if (this._monitorsId) Main.layoutManager.disconnect(this._monitorsId);
    this._monitorsId = 0;
    this._frame?.destroy(); // destroying a chrome actor untracks it (layout.js)
    this._frame = null;
    this._line = null;
    this._stack = null;
    this._help = null;
  }
}
