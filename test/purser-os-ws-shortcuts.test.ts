// Purser OS Workstation's keyboard shortcuts (appliance/workstation/src/shortcuts.ts; ROADMAP P1 91, 113): one list the
// overlay (? or Ctrl+/ in any Purser app), Settings' Keyboard page and the extension's Super+/ all show, held here to
// what the keys really do: the extension's schema defaults, Purser's dconf defaults, and the code in each app's script.
// No GNOME here: the schema, dconf and scripts are read as text.
import { readFileSync } from "node:fs";
import { type AddressInfo } from "node:net";
import { request } from "node:http";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { accelLabel, dconfList, schemaShortcuts, SHORTCUT_GROUPS, SHORTCUT_SOURCES, SHORTCUTS, shortcutsView } from "../appliance/workstation/src/shortcuts.js";
import { APPS } from "../appliance/workstation/src/actions.js";
import { createDesk } from "../appliance/workstation/src/desk.js";
import { sampleBackend } from "../appliance/workstation/branding/sample.js";
import { DESK_PANES } from "../appliance/workstation/rootfs/usr/share/gnome-shell/extensions/purser@purser.os/palette.js";

const WS = join(__dirname, "../appliance/workstation");
const read = (p: string) => readFileSync(join(WS, p), "utf8");
const schema = read(SHORTCUT_SOURCES.schema), dconf = read(SHORTCUT_SOURCES.dconf);
const ext = read("rootfs/usr/share/gnome-shell/extensions/purser@purser.os/extension.js");

describe("accelerators in a person's words", () => {
  it("turns GNOME's accelerators into readable keys, and refuses what is not one", () => {
    expect(accelLabel("<Super>space")).toBe("Super+Space");
    expect(accelLabel("<Super>slash")).toBe("Super+/");
    expect(accelLabel("<Shift>XF86Keyboard")).toBe("Shift+Keyboard key");
    expect(accelLabel("<Shift><Super>Left")).toBe("Super+Shift+Left");
    expect(accelLabel("<Primary>k")).toBe("Ctrl+K");
    expect(accelLabel("<Super>1")).toBe("Super+1");
    for (const bad of ["", "<Evil>x", "<Super>", "rm -rf /", "<Super>a b"]) expect(accelLabel(bad), bad).toBeNull();
  });
});

describe("every row matches its source", () => {
  const keys = schemaShortcuts(schema);
  it("every shortcut key of the extension's schema is listed, with its default as the keys shown", () => {
    expect([...keys.keys()].sort()).toEqual(["launcher", "shortcuts", ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => `open-pin-${n}`)].sort());
    for (const [key, accels] of keys) {
      const row = SHORTCUTS.find((s) => s.source.kind === "schema" && s.source.key === key);
      expect(row, key).toBeDefined();
      expect(row!.keys, key).toBe(accels.map(accelLabel).join(" or "));
    }
    // A schema row that is not an accelerator list (the lone Super key) still names a key the schema has.
    for (const s of SHORTCUTS) if (s.source.kind === "schema") expect(schema, s.source.key).toContain(`<key name="${s.source.key}"`);
  });
  it("the keys Purser moved in dconf are listed as dconf sets them; GNOME's own are ones dconf leaves alone", () => {
    for (const s of SHORTCUTS) {
      if (s.source.kind === "dconf") {
        const v = dconfList(dconf, s.source.schema, s.source.key);
        expect(v, s.id).not.toBeNull();
        expect(v!.map(accelLabel).join(" or "), s.id).toBe(s.keys);
      }
      if (s.source.kind === "gnome") expect(dconfList(dconf, s.source.schema, s.source.key), `${s.id}: dconf changes it, so it is not GNOME's default`).toBeNull();
    }
    // Super+Space left GNOME's input-source switch; Super+1..9 left GNOME's dash.
    expect(dconfList(dconf, "org/gnome/shell/keybindings", "switch-to-application-1")).toEqual([]);
  });
  it("every app shortcut is handled by the code its row names, in the file it names", () => {
    const ui = SHORTCUTS.filter((s) => s.source.kind === "ui");
    expect(ui.length).toBeGreaterThan(15);
    for (const s of ui) {
      if (s.source.kind !== "ui") continue;
      expect(read(s.source.file), `${s.id}: ${s.source.probe}`).toContain(s.source.probe);
      if (s.app) expect(APPS as readonly string[], s.id).toContain(s.app);
    }
  });
  it("ids are unique, every row is in a group the view shows, and no row speaks of approving or paying", () => {
    expect(new Set(SHORTCUTS.map((s) => s.id)).size).toBe(SHORTCUTS.length);
    const view = shortcutsView();
    expect(view.map((g) => g.group)).toEqual(SHORTCUT_GROUPS.filter((g) => SHORTCUTS.some((s) => s.group === g)));
    expect(view.reduce((n, g) => n + g.rows.length, 0)).toBe(SHORTCUTS.length);
    for (const s of SHORTCUTS) expect(s.does, s.id).not.toMatch(/\b(approv|pay|sign the|limit)/i);
  });
});

describe("where the list is shown", () => {
  it("Super+/ is bound in the session and unbound on lock, and opens Settings' Keyboard page", () => {
    expect(ext).toContain('const SHORTCUTS_KEY = "shortcuts";');
    expect(ext).toMatch(/Main\.wm\.addKeybinding\(SHORTCUTS_KEY, this\._settings, Meta\.KeyBindingFlags\.IGNORE_AUTOREPEAT, Shell\.ActionMode\.NORMAL \| Shell\.ActionMode\.OVERVIEW, \(\) => openPane\("settings\/keyboard"\)\);/);
    expect(ext).toContain("Main.wm.removeKeybinding(SHORTCUTS_KEY);");
    for (const pane of ["settings/keyboard", "settings/about"]) expect(DESK_PANES.some((p) => p.id === pane), pane).toBe(true);
    // The Purser menu (the indicator) has About this computer and the shortcuts, like the Apple menu (ROADMAP P1 91).
    expect(ext).toContain('[["settings/about", "About this computer"], ["settings/keyboard", "Keyboard shortcuts  ·  Super+/"]]');
  });
  it("every Purser app shows the list on ? (not while typing) or Ctrl+/, and closes it on Esc", () => {
    const desk = read("ui/desk.js");
    expect(desk).toMatch(/\(e\.key === "\?" && !typing && !e\.ctrlKey && !e\.metaKey && !e\.altKey\) \|\| \(e\.ctrlKey && e\.key === "\/"\)/);
    expect(desk).toContain('o.querySelector(".palette, .launcher, .sc-sheet")');
    expect(desk).toContain("if (Array.isArray(r.data.shortcuts)) SHORTCUTS = r.data.shortcuts;");
    expect(read("ui/system.js")).toContain("k.shortcuts()));");
    expect(desk).toContain("shortcuts: function () { return shortcutGroups(SHORTCUTS, \"\"); } };");
  });
  it("the server sends the list with the registry (Settings' Keyboard page shows that same list)", async () => {
    const server = createDesk({ uiDir: join(WS, "ui"), backend: sampleBackend(Date.parse("2026-12-20T09:41:00Z")), port: 0 });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const port = (server.address() as AddressInfo).port;
    server.close();
    const s2 = createDesk({ uiDir: join(WS, "ui"), backend: sampleBackend(Date.parse("2026-12-20T09:41:00Z")), port });
    await new Promise<void>((r) => s2.listen(port, "127.0.0.1", r));
    const body = await new Promise<string>((resolve) => {
      const r = request({ host: "127.0.0.1", port, path: "/api/actions", headers: { host: `127.0.0.1:${port}`, "x-purser-desk": "1" } }, (res) => { let b = ""; res.on("data", (c) => (b += c)); res.on("end", () => resolve(b)); });
      r.end();
    });
    s2.close();
    const j = JSON.parse(body) as { data: { shortcuts: { group: string; rows: { keys: string }[] }[] } };
    expect(j.data.shortcuts).toEqual(shortcutsView());
    expect(j.data.shortcuts[0]!.rows[0]!.keys).toBe("Super+Space");
  });
});
