// Every keyboard shortcut of Purser OS Workstation in one list (ROADMAP P1 113, 119, 182): the desktop's (the shell
// extension's own keys, the dconf defaults Purser changes, and GNOME's defaults Purser keeps) and the apps' (desk.js and
// each app's script). The shortcut overlay shows exactly this list: Super+/ anywhere (it opens Settings, Keyboard), and
// ? or Ctrl+/ inside any Purser app.
//
// The list cannot drift from what the keys really do: test/purser-os-ws-shortcuts.test.ts holds every row to its source.
//   - "schema": the key is in the extension's gschema, and the keys shown are that key's default;
//   - "dconf": Purser's dconf defaults (rootfs/etc/dconf/db/local.d/00-purser) set that GNOME key to these keys;
//   - "gnome": GNOME's own default, which Purser keeps (dconf does not take it away);
//   - "ui": the app's script handles it; `probe` is the code that does, found in that file.
// Shortcuts only open, move and edit: none approves, pays or changes a limit (no key on this desktop can).
import type { App } from "./actions.js";

export type ShortcutGroup = "Desktop" | "Windows" | "Every Purser app" | "Office" | "Sheets" | "Ask Purser" | "Local AI" | "Observability";
export type ShortcutSource =
  | { kind: "schema"; key: string }
  | { kind: "dconf"; schema: string; key: string }
  | { kind: "gnome"; schema: string; key: string }
  | { kind: "ui"; file: string; probe: string };
export interface Shortcut { id: string; keys: string; does: string; group: ShortcutGroup; app: App | null; source: ShortcutSource }

const MODS: Record<string, string> = { super: "Super", shift: "Shift", control: "Ctrl", ctrl: "Ctrl", primary: "Ctrl", alt: "Alt" };
const NAMES: Record<string, string> = { space: "Space", slash: "/", question: "?", xf86keyboard: "Keyboard key", page_up: "Page Up", page_down: "Page Down", print: "Print Screen", tab: "Tab", escape: "Esc", return: "Enter", up: "Up", down: "Down", left: "Left", right: "Right", f4: "F4" };

/** A GTK accelerator as GNOME stores it ("<Super>space", "<Shift>XF86Keyboard") in the words a person reads
 *  ("Super+Space", "Shift+Keyboard key"); null when it is not one. */
export function accelLabel(accel: string): string | null {
  const m = /^((?:<[A-Za-z]{3,8}>)*)([A-Za-z0-9_]{1,24})$/.exec(accel.trim());
  if (!m) return null;
  const mods: string[] = [];
  for (const x of m[1]!.matchAll(/<([A-Za-z]+)>/g)) { const n = MODS[x[1]!.toLowerCase()]; if (!n) return null; if (!mods.includes(n)) mods.push(n); }
  const k = m[2]!, key = NAMES[k.toLowerCase()] ?? (k.length === 1 ? k.toUpperCase() : k);
  const order = ["Ctrl", "Super", "Alt", "Shift"];
  return [...mods.sort((a, b) => order.indexOf(a) - order.indexOf(b)), key].join("+");
}

const EXT = "rootfs/usr/share/gnome-shell/extensions/purser@purser.os/schemas/org.gnome.shell.extensions.purser.gschema.xml";
export const SHORTCUT_SOURCES = { schema: EXT, dconf: "rootfs/etc/dconf/db/local.d/00-purser" } as const;

const S = (id: string, keys: string, does: string, group: ShortcutGroup, source: ShortcutSource, app: App | null = null): Shortcut => ({ id, keys, does, group, app, source });
const ui = (file: string, probe: string): ShortcutSource => ({ kind: "ui", file, probe });

export const SHORTCUTS: readonly Shortcut[] = [
  // The desktop: the extension's own keys (the schema) and the keys Purser moved in dconf.
  S("launcher", "Super+Space", "Open the Purser palette: apps, actions, settings, a calculator", "Desktop", { kind: "schema", key: "launcher" }),
  S("super", "Super", "Open the Purser launcher (press and release alone)", "Desktop", { kind: "schema", key: "super-key" }),
  S("shortcuts", "Super+/", "Show every keyboard shortcut (Settings, Keyboard)", "Desktop", { kind: "schema", key: "shortcuts" }),
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => S(`pin-${n}`, `Super+${n}`, `Open the Purser bar's app number ${n}`, "Desktop", { kind: "schema", key: `open-pin-${n}` })),
  S("input-source", "Keyboard key", "Switch the keyboard layout (it left Super+Space for the palette)", "Desktop", { kind: "dconf", schema: "org/gnome/desktop/wm/keybindings", key: "switch-input-source" }),
  S("input-source-back", "Shift+Keyboard key", "Switch the keyboard layout back", "Desktop", { kind: "dconf", schema: "org/gnome/desktop/wm/keybindings", key: "switch-input-source-backward" }),
  S("lock", "Super+L", "Lock the screen at once (the lid and removing your key lock too)", "Desktop", { kind: "gnome", schema: "org/gnome/settings-daemon/plugins/media-keys", key: "screensaver" }),
  S("apps", "Super+A", "All apps (GNOME's app grid)", "Desktop", { kind: "gnome", schema: "org/gnome/shell/keybindings", key: "toggle-application-view" }),
  S("notifications", "Super+V", "Notifications and the calendar", "Desktop", { kind: "gnome", schema: "org/gnome/shell/keybindings", key: "toggle-message-tray" }),
  S("screenshot", "Print Screen", "Take a screenshot or a screen recording", "Desktop", { kind: "gnome", schema: "org/gnome/shell/keybindings", key: "show-screenshot-ui" }),
  // Windows: GNOME's defaults, kept.
  S("switch-apps", "Super+Tab", "Switch between apps", "Windows", { kind: "gnome", schema: "org/gnome/desktop/wm/keybindings", key: "switch-applications" }),
  S("switch-group", "Super+` (the key above Tab)", "Switch between the windows of one app", "Windows", { kind: "gnome", schema: "org/gnome/desktop/wm/keybindings", key: "switch-group" }),
  S("maximize", "Super+Up", "Maximise the window", "Windows", { kind: "gnome", schema: "org/gnome/desktop/wm/keybindings", key: "maximize" }),
  S("tile-left", "Super+Left", "Put the window on the left half", "Windows", { kind: "gnome", schema: "org/gnome/mutter/keybindings", key: "toggle-tiled-left" }),
  S("tile-right", "Super+Right", "Put the window on the right half", "Windows", { kind: "gnome", schema: "org/gnome/mutter/keybindings", key: "toggle-tiled-right" }),
  S("minimize", "Super+H", "Hide the window", "Windows", { kind: "gnome", schema: "org/gnome/desktop/wm/keybindings", key: "minimize" }),
  S("close", "Alt+F4", "Close the window", "Windows", { kind: "gnome", schema: "org/gnome/desktop/wm/keybindings", key: "close" }),
  S("workspace-next", "Super+Page Down", "Next workspace", "Windows", { kind: "gnome", schema: "org/gnome/desktop/wm/keybindings", key: "switch-to-workspace-right" }),
  S("workspace-prev", "Super+Page Up", "Previous workspace", "Windows", { kind: "gnome", schema: "org/gnome/desktop/wm/keybindings", key: "switch-to-workspace-left" }),
  S("monitor-move", "Super+Shift+Left / Right", "Move the window to the screen beside", "Windows", { kind: "gnome", schema: "org/gnome/desktop/wm/keybindings", key: "move-to-monitor-left" }),
  // Every Purser app (desk.js).
  S("palette", "Ctrl+K", "The command palette: every action you may take, searchable", "Every Purser app", ui("ui/desk.js", 'e.key.toLowerCase() === "k"')),
  S("help", "? or Ctrl+/", "This list of shortcuts", "Every Purser app", ui("ui/desk.js", 'e.key === "?"')),
  S("escape", "Esc", "Close the palette, this list or a panel", "Every Purser app", ui("ui/desk.js", 'e.key === "Escape"')),
  // The apps' own.
  S("office-bold", "Ctrl+B", "Bold", "Office", ui("ui/office.js", 'e.key === "b"'), "docs"),
  S("office-italic", "Ctrl+I", "Italic", "Office", ui("ui/office.js", 'e.key === "i"'), "docs"),
  S("office-find", "Ctrl+F", "Find and replace", "Office", ui("ui/office.js", 'e.key === "f"'), "docs"),
  S("office-save", "Ctrl+S", "Save now (it also saves by itself)", "Office", ui("ui/office.js", 'e.key === "s"'), "docs"),
  S("sheets-fill", "Ctrl+D", "Fill down from the cell above", "Sheets", ui("ui/office.js", 'e.key === "d"'), "sheets"),
  S("ask-send", "Enter", "Ask (Shift+Enter for a new line)", "Ask Purser", ui("ui/askpurser.js", 'e.key === "Enter" && !e.shiftKey'), "ask"),
  S("ask-local", "Alt+L", "Keep this conversation on this machine, or not", "Ask Purser", ui("ui/askpurser.js", 'e.altKey && (e.key === "l"'), "ask"),
  S("ask-engine", "Alt+1 to Alt+3", "Choose who answers", "Ask Purser", ui("ui/askpurser.js", "e.altKey && /^[123]$/.test(e.key)"), "ask"),
  S("ask-new", "Alt+N", "A new conversation", "Ask Purser", ui("ui/askpurser.js", 'e.altKey && (e.key === "n"'), "ask"),
  S("ai-send", "Ctrl+Enter", "Send to the local model", "Local AI", ui("ui/ai.js", 'e.key === "Enter" && (e.ctrlKey || e.metaKey)'), "ai"),
  S("observe-tabs", "1 to 6", "Switch between the console's views", "Observability", ui("ui/observe.js", "var n = Number(e.key)"), "observe"),
  S("observe-find", "/", "Search the traces", "Observability", ui("ui/observe.js", 'e.key === "/"'), "observe"),
  S("observe-move", "J / K", "Next and previous trace", "Observability", ui("ui/observe.js", 'e.key === "j"'), "observe"),
  S("observe-span", "[ and ]", "Previous and next span of the trace", "Observability", ui("ui/observe.js", 'e.key === "["'), "observe"),
];

/** What the overlay and Settings show: the rows, without where each was checked, grouped in this order. */
export const SHORTCUT_GROUPS: readonly ShortcutGroup[] = ["Desktop", "Windows", "Every Purser app", "Office", "Sheets", "Ask Purser", "Local AI", "Observability"];
export function shortcutsView(): { group: ShortcutGroup; rows: { keys: string; does: string }[] }[] {
  return SHORTCUT_GROUPS.map((group) => ({ group, rows: SHORTCUTS.filter((s) => s.group === group).map((s) => ({ keys: s.keys, does: s.does })) })).filter((g) => g.rows.length > 0);
}

/** The schema's keys that are shortcuts (type "as", an accelerator list) and their defaults, from the gschema's text. */
export function schemaShortcuts(xml: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const m of xml.matchAll(/<key name="([a-z0-9-]{1,40})" type="as">\s*<default><!\[CDATA\[\[([^\]]*)\]\]\]><\/default>/g)) {
    out.set(m[1]!, [...m[2]!.matchAll(/'([^']{1,40})'/g)].map((x) => x[1]!));
  }
  return out;
}

/** One key of a dconf keyfile section ("[org/gnome/desktop/wm/keybindings]" then "key=['a', 'b']"); null when unset. */
export function dconfList(text: string, schema: string, key: string): string[] | null {
  let inSection = false;
  for (const l of text.split("\n")) {
    const sec = /^\[([^\]]+)\]\s*$/.exec(l);
    if (sec) { inSection = sec[1] === schema; continue; }
    if (!inSection) continue;
    const kv = /^([a-z0-9-]+)=(.*)$/.exec(l.trim());
    if (kv && kv[1] === key) return /^@as \[\]$/.test(kv[2]!.trim()) ? [] : [...kv[2]!.matchAll(/'([^']{1,40})'/g)].map((x) => x[1]!);
  }
  return null;
}
