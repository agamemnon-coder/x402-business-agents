// Purser OS Workstation's look after the first ThinkPad (19 Dec 2026): the shell theme in the Purser extension's
// stylesheet, the "Purser" icon theme for GNOME's and Fedora's own apps, the 4K wallpaper without banding, the login
// dialog, and the disk passphrase's own Plymouth panel. Checked as files: GNOME, GDM and Plymouth cannot run here.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { SYSTEM_ALIASES, SYSTEM_ICONS, systemIcon } from "../appliance/workstation/branding/icons.js";

const ROOT = "appliance/workstation/rootfs";
const read = (p: string) => readFileSync(p, "utf8");
const THEME = join(ROOT, "usr/share/icons/Purser");

describe("the Purser icon theme", () => {
  it("is GNOME's icon theme, inherits Adwaita for everything it does not draw, and has its cache built", () => {
    const idx = read(join(THEME, "index.theme"));
    expect(idx).toContain("Name=Purser");
    expect(idx).toContain("Inherits=Adwaita,hicolor");
    expect(read(`${ROOT}/etc/dconf/db/local.d/00-purser`)).toContain("icon-theme='Purser'");
    expect(read("appliance/workstation/Containerfile")).toContain("gtk-update-icon-cache --force /usr/share/icons/Purser");
  });
  it("draws every system app it names, and every alias, as the committed SVG the generator makes", () => {
    const files = readdirSync(join(THEME, "scalable/apps"));
    for (const name of [...Object.keys(SYSTEM_ICONS), ...Object.keys(SYSTEM_ALIASES)]) expect(files, name).toContain(`${name}.svg`);
    for (const name of Object.keys(SYSTEM_ICONS)) expect(read(join(THEME, "scalable/apps", `${name}.svg`)), name).toBe(systemIcon(name));
  });
  it("each icon is self-contained and paints its straight strokes (the glyph's gradient in user space)", () => {
    for (const f of readdirSync(join(THEME, "scalable/apps"))) {
      const svg = read(join(THEME, "scalable/apps", f));
      expect(svg, f).toMatch(/^<svg[^>]*\sviewBox="0 0 128 128"/);
      expect(svg, f).not.toMatch(/<script|\son[a-z]+\s*=|\shref\s*=\s*"(?!#)|<image|<foreignObject|url\((?!#)/i);
      expect(svg, f).toMatch(/<linearGradient id="[^"]+g" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="24" y2="24">/);
    }
  });
});

describe("the shell theme", () => {
  const css = read(`${ROOT}/usr/share/gnome-shell/extensions/purser@purser.os/stylesheet.css`);
  it("themes the shell's surfaces: top bar, overview, search, dock, app grid, menus, quick settings, dialogs, lock screen", () => {
    for (const sel of ["#panel", "#overviewGroup", ".search-entry", ".dash-background", ".app-folder-dialog", ".popup-menu-content", ".quick-toggle:checked", ".modal-dialog", ".unlock-dialog"]) expect(css, sel).toContain(sel);
  });
  it("changes no hit target's size (no dead zones): no width, height or margin on the shell's own buttons", () => {
    const theme = css.slice(css.indexOf("The Purser shell theme"));
    for (const rule of theme.split("}")) {
      const [sel, body = ""] = rule.split("{");
      if (!sel || /running-dot|dash-separator|purser-/.test(sel)) continue;
      expect(body, sel.trim()).not.toMatch(/(^|[;\s])(width|height|min-width|min-height|margin)\s*:/);
    }
  });
  it("uses only the Purser palette's accent for focus and selection", () => {
    expect(css).toContain(".search-entry:focus, #searchEntry:focus { border-color: #3fd0bf;");
    expect(css).not.toMatch(/#3584e4|@accent_color/);
  });
});

describe("the wallpaper and the login", () => {
  it("is drawn at 3840 x 2400, lines on one flat ink: no gradient that could band (the ThinkPad showed banding in an older one)", () => {
    const w = read("appliance/workstation/branding/wallpaper.ts");
    expect(w).toContain("size = { w: 3840, h: 2400 }");
    expect(w).not.toMatch(/createLinearGradient|createRadialGradient|-gradient\(|shadowBlur/);
    for (const n of ["globe-night", "globe-day", "login"]) {
      const jpg = readFileSync(`${ROOT}/usr/share/backgrounds/purser/purser-${n}.jpg`);
      // The JPEG's SOF0/SOF2 frame header: height then width, big-endian.
      let i = 2, w = 0, h = 0;
      while (i < jpg.length) { const m = jpg[i + 1]!, len = jpg.readUInt16BE(i + 2); if (m === 0xc0 || m === 0xc2) { h = jpg.readUInt16BE(i + 5); w = jpg.readUInt16BE(i + 7); break; } i += 2 + len; }
      expect([w, h], n).toEqual([3840, 2400]);
    }
  });
  it("is the engraved globe by day and by night on the desktop, and its night horizon on the login and lock screens", () => {
    const r = read("appliance/workstation/branding/render.ts");
    expect(r).toContain('wallpaper(browser, join(BG, "purser-globe-day.jpg"), "day", "desk")');
    expect(r).toContain('wallpaper(browser, join(BG, "purser-globe-night.jpg"), "night", "desk")');
    expect(r).toContain('wallpaper(browser, join(BG, "purser-login.jpg"), "night", "horizon")');
    expect(read(`${ROOT}/usr/libexec/purser/purser-gdm-background`)).toContain('img="/usr/share/backgrounds/purser/purser-login.jpg"');
    expect(read(`${ROOT}/etc/dconf/db/local.d/00-purser`)).toContain("[org/gnome/desktop/screensaver]\npicture-uri='file:///usr/share/backgrounds/purser/purser-login.jpg'");
  });
  it("styles GDM's login dialog in the palette, in the same rebuilt theme resource as the background", () => {
    const g = read(`${ROOT}/usr/libexec/purser/purser-gdm-background`);
    expect(g).toContain(".login-dialog .login-dialog-prompt-entry");
    expect(g).toContain(".login-dialog .login-dialog-button.default");
  });
  it("has the disk passphrase's own Plymouth panel", () => {
    expect(readdirSync("appliance/mkosi.extra/usr/share/plymouth/themes/purser")).toContain("panel-passphrase.png");
    expect(read("appliance/branding/render.ts")).toContain('"panel-passphrase.png": panel(');
  });
});
