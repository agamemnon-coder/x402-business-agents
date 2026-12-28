// Purser OS's app icons (X-591-044): one set, in the image's hicolor theme, every app's .desktop naming one that is
// there, each a self-contained SVG on its own tile (so it reads on a light and a dark shell alike), and the image's
// build refusing a missing icon and writing the icon cache. Breaks if an app's icon is missing, if an icon reaches
// outside itself (a link, a script, an external image), or if the build loses either step.
import { spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { iconThemeFor } from "../appliance/workstation/rootfs/usr/share/gnome-shell/extensions/purser@purser.os/state.js";
import { GRADIENT, PALETTE } from "../appliance/shell/src/brand.js";
import { appIcon, CATEGORY_TILES, categoryIcon, categoryIconName, dayIcons, FAMILY, FAMILY_DAY, GLYPHS, PURSER_APPS, shellIcons, SYSTEM_APPS, SYSTEM_ICONS, systemIcon, THEME_INDEX, THEME_INDEX_DAY } from "../appliance/workstation/branding/icons.js";

const ROOT = "appliance/workstation/rootfs/usr/share";
const APPS = join(ROOT, "applications");
const ICONS = join(ROOT, "icons/hicolor/scalable/apps");
const desktops = readdirSync(APPS).filter((f) => /^os\.purser\..+\.desktop$/.test(f));
const iconOf = (f: string) => /^Icon=(.+)$/m.exec(readFileSync(join(APPS, f), "utf8"))?.[1];

describe("Purser OS's app icons", () => {
  it("every app names an icon that is in the image", () => {
    expect(desktops.length).toBeGreaterThan(20);
    const missing = desktops.filter((f) => { const i = iconOf(f); return !i || !readdirSync(ICONS).includes(`${i}.svg`); });
    expect(missing).toEqual([]);
  });

  it("each icon is one self-contained SVG with a viewBox, on its own tile, reaching nothing outside itself", () => {
    for (const f of readdirSync(ICONS).filter((x) => x.endsWith(".svg"))) {
      const svg = readFileSync(join(ICONS, f), "utf8");
      expect(svg, f).toMatch(/^<svg[^>]*\sviewBox="[^"]+"/);
      expect(svg, f).not.toMatch(/<script|\son[a-z]+\s*=|xlink:href\s*=\s*"(?!#)|\shref\s*=\s*"(?!#)|<image|<foreignObject|url\((?!#)/i);
    }
  });

  it("one app, one icon: every launcher has its own glyph, and every file is what the one table makes", () => {
    expect(desktops.map((f) => iconOf(f)).sort()).toEqual(desktops.map((f) => f.replace(/\.desktop$/, "")).sort());
    expect(readdirSync(ICONS).filter((f) => f.startsWith("os.purser.")).sort()).toEqual(Object.keys(PURSER_APPS).map((c) => `os.purser.${c}.svg`).sort());
    for (const c of Object.keys(PURSER_APPS)) expect(readFileSync(join(ICONS, `os.purser.${c}.svg`), "utf8"), c).toBe(appIcon(c));
    const drawn = Object.values(PURSER_APPS).map((a) => a.glyph.join("|"));
    expect(new Set(drawn).size).toBe(drawn.length);
  });

  it("the image build refuses an app whose icon is missing, by night or by day, and writes the icon cache", () => {
    const cf = readFileSync("appliance/workstation/Containerfile", "utf8");
    expect(cf).toMatch(/names icon \$i, which is not in the image/);
    expect(cf).toContain("gtk-update-icon-cache --force --ignore-theme-index /usr/share/icons/hicolor");
    expect(cf).toMatch(/\[ -f "\/usr\/share\/icons\/Purser-Day\/scalable\/apps\/\$i\.svg" \] \|\| \{ echo "\$f names icon \$i, which has no day tile" >&2; exit 1; \}/);
    expect(cf).toContain("gtk-update-icon-cache --force /usr/share/icons/Purser-Day;");
  });
});

// Light and dark (X-591-044): by day the same apps on light tiles, in a second theme with the same names; the shell's
// extension moves between the two when the look turns. The apps' own pages draw the same tiles from the same colours.
describe("the icon set by day", () => {
  const DAY = join(ROOT, "icons/Purser-Day");
  const lum = (hex: string) => { const n = (i: number) => { const v = parseInt(hex.slice(i, i + 2), 16) / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * n(1) + 0.7152 * n(3) + 0.0722 * n(5); };
  const ratio = (a: string, b: string) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x! + 0.05) / (y! + 0.05); };

  it("has every icon the night has, each what the generator makes, and takes the rest from Purser", () => {
    const night = [...readdirSync(ICONS).filter((f) => f.startsWith("os.purser.")), ...readdirSync(join(ROOT, "icons/Purser/scalable/apps"))].sort();
    expect(readdirSync(join(DAY, "scalable/apps")).sort()).toEqual(night);
    const made = dayIcons();
    for (const f of night) expect(readFileSync(join(DAY, "scalable/apps", f), "utf8"), f).toBe(made[f.replace(/\.svg$/, "")]);
    expect(readFileSync(join(DAY, "index.theme"), "utf8")).toBe(THEME_INDEX_DAY);
    expect(THEME_INDEX_DAY).toContain("Inherits=Purser,Adwaita,hicolor");
  });

  it("every glyph reads on its own tile, by day and by night (3 to 1, what a picture needs), and each tile is on its side of the light", () => {
    for (const [look, fam] of [["day", FAMILY_DAY], ["night", FAMILY]] as const) for (const [name, f] of Object.entries(fam)) {
      for (const g of f.glyph) for (const b of f.bg) expect(ratio(g, b), `${look} ${name}: ${g} on ${b}`).toBeGreaterThanOrEqual(3);
      if (look === "day") for (const b of f.bg) expect(lum(b), name).toBeGreaterThan(0.5);
    }
    // A night tile left by day is what this refuses.
    expect(lum(FAMILY.navy.bg[0])).toBeLessThan(0.5);
  });

  it("the look turns the icons with it, and leaves another project's icons alone", () => {
    expect(iconThemeFor("prefer-dark", "Purser-Day")).toBe("Purser");
    expect(iconThemeFor("prefer-light", "Purser")).toBe("Purser-Day");
    expect(iconThemeFor("default", "Purser")).toBe("Purser-Day");
    expect(iconThemeFor("prefer-dark", "Purser")).toBeNull();
    expect(iconThemeFor("prefer-light", "Papirus")).toBeNull();
    const ext = readFileSync(join(ROOT, "gnome-shell/extensions/purser@purser.os/extension.js"), "utf8");
    expect(ext).toContain('connect("changed::color-scheme", () => this._syncIcons())');
    expect(ext).toContain("this._look.disconnect(this._lookId)");
  });

  it("an app's page draws the same glyph in the same family's colours as the app grid", () => {
    const js = readFileSync("appliance/workstation/ui/desk.js", "utf8"), css = readFileSync("appliance/workstation/ui/paper.css", "utf8");
    const page: Record<string, string> = { SecurityCenter: "security", Knowledge: "kb", TaskManager: "taskman", Observability: "observe" };
    const famOf = /var FAMILY_OF = \{(.*?)\};/s.exec(js)![1]!;
    for (const [cls, a] of Object.entries(PURSER_APPS)) {
      if (["Browser", "CloudBrowser", "Turnstone"].includes(cls)) continue; // programs of their own, no page of the desk
      const id = page[cls] ?? cls.toLowerCase();
      expect(JSON.parse(new RegExp(`^ {4}${id}: (\\[.*\\]),$`, "m").exec(js)![1]!), cls).toEqual(a.glyph);
      expect(famOf, cls).toMatch(new RegExp(`\\b${id}: "${a.family}"`));
    }
    const [day, night] = css.slice(0, css.indexOf("/* Ground and type")).split("@media (prefers-color-scheme: dark)").filter((x) => x.includes(".fam-"));
    for (const [part, fam] of [[day, FAMILY_DAY], [night, FAMILY]] as const) for (const [n, f] of Object.entries(fam)) {
      expect(part).toContain(`.fam-${n} { --ic-b1: ${f.bg[0]}; --ic-b2: ${f.bg[1]}; --ic-e: ${f.edge}; --ic-g1: ${f.glyph[0]}; --ic-g2: ${f.glyph[1]}; }`);
    }
  });
});

// The "Purser" icon theme (owner, 20 Dec 2026: "the app icons and the apps are still Fedora"): every app the desktop
// image can put in the grid as a Purser family tile, one table (branding/icons.ts SYSTEM_APPS); the category tiles the
// image build gives any other launcher (purser-brand-image); the shell's own icons; and the build's check failing a
// listed launcher that would show another project's icon (purser-nofedora-check). Refusals: a theme SVG with a colour
// outside the palette, a listed app missing from the theme, a launcher left with Fedora's icon.
const THEME = join(ROOT, "icons/Purser");
const LIBEXEC = "appliance/workstation/rootfs/usr/libexec/purser";
const themeSvgs = () => readdirSync(THEME, { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".svg"));
const temp = () => mkdtempSync(join(tmpdir(), "purser-icons-"));
const put = (root: string, p: string, body: string) => { mkdirSync(dirname(join(root, p)), { recursive: true }); writeFileSync(join(root, p), body); };

/** Well-formed XML, as far as an SVG of ours goes: balanced tags, quoted attributes, no stray "<" or "&". */
function parsesAsXml(svg: string): boolean {
  const stack: string[] = [];
  let i = 0;
  for (const m of svg.matchAll(/<(\/?)([A-Za-z][\w:.-]*)((?:\s+[\w:.-]+="[^"<]*")*)\s*(\/?)>/g)) {
    if (/[<]|&(?!(amp|lt|gt|quot|apos|#\d+);)/.test(svg.slice(i, m.index))) return false;
    i = m.index + m[0].length;
    const [, close, name, , self] = m;
    if (close) { if (stack.pop() !== name) return false; } else if (!self) stack.push(name!);
  }
  return stack.length === 0 && svg.slice(i).trim() === "" && svg.startsWith("<svg");
}

describe("the Purser icon theme covers every app in the grid", () => {
  const WANT = ["org.mozilla.firefox", "firefox", "org.gnome.Settings", "org.gnome.Nautilus", "org.gnome.Ptyxis", "org.gnome.TextEditor",
    "org.gnome.Calculator", "org.gnome.Calendar", "org.gnome.clocks", "org.gnome.Weather", "org.gnome.Contacts", "org.gnome.Maps",
    "org.gnome.Characters", "org.gnome.font-viewer", "org.gnome.DiskUtility", "org.gnome.baobab", "org.gnome.SystemMonitor", "org.gnome.Logs",
    "org.gnome.Software", "org.gnome.Loupe", "org.gnome.Papers", "org.gnome.Evince", "org.gnome.Showtime", "org.gnome.Totem", "org.gnome.Decibels",
    "org.gnome.Snapshot", "org.gnome.Yelp", "org.gnome.Tour", "org.gnome.Extensions", "org.gnome.Connections", "org.gnome.Boxes",
    "org.gnome.SimpleScan", "org.gnome.Console", "org.freedesktop.GnomeAbrt", "setroubleshoot", "firewall-config", "org.freedesktop.IBus.Setup",
    "toolbox", "chromium-browser"];
  const all = SYSTEM_APPS.flatMap((a) => [a.id, ...(a.aliases ?? [])]);

  it("the table names each app the desktop image shows, once, with its own name and a glyph", () => {
    for (const id of WANT) expect(all, id).toContain(id);
    expect(new Set(all).size).toBe(all.length);
    for (const a of SYSTEM_APPS) {
      expect(a.name, a.id).toMatch(/^\S/);
      expect(a.glyph.length, a.id).toBeGreaterThan(0);
      expect(Object.keys(FAMILY), a.id).toContain(a.family);
    }
  });

  it("every id and alias in the table has its SVG in the theme, the one the generator makes", () => {
    for (const a of SYSTEM_APPS) for (const n of [a.id, ...(a.aliases ?? [])]) {
      expect(readFileSync(join(THEME, "scalable/apps", `${n}.svg`), "utf8"), n).toBe(systemIcon(a.id));
    }
    expect(readFileSync(join(ROOT, "purser/brand/system-icons.list"), "utf8")).toBe(`${all.join("\n")}\n`);
  });

  it("has a category tile for every freedesktop main category the image build falls back to", () => {
    expect(Object.keys(CATEGORY_TILES).sort()).toEqual(["audiovideo", "development", "education", "game", "graphics", "network", "office", "science", "settings", "system", "utility"]);
    for (const c of Object.keys(CATEGORY_TILES)) expect(readFileSync(join(THEME, "scalable/apps", `${categoryIconName(c)}.svg`), "utf8"), c).toBe(categoryIcon(c));
    const bi = readFileSync(`${LIBEXEC}/purser-brand-image`, "utf8");
    for (const c of Object.keys(CATEGORY_TILES)) expect(bi, c).toContain(`echo ${c}; return`);
  });

  it("draws the shell's own icons: the app grid's button, the distributor logo under every name GNOME asks, Settings' gear", () => {
    const shell = shellIcons();
    for (const p of ["symbolic/actions/view-app-grid-symbolic.svg", "symbolic/places/start-here-symbolic.svg", "symbolic/places/distributor-logo-symbolic.svg",
      "symbolic/places/fedora-logo-icon-symbolic.svg", "scalable/places/start-here.svg", "scalable/places/distributor-logo.svg", "scalable/places/fedora-logo-icon.svg",
      "symbolic/apps/org.gnome.Settings-symbolic.svg"]) expect(readFileSync(join(THEME, p), "utf8"), p).toBe(shell[p]);
    // Symbolic icons are recoloured by their paths' fill: filled shapes only, one colour, no stroke.
    for (const [p, svg] of Object.entries(shell)) if (p.endsWith("-symbolic.svg")) {
      expect(svg, p).not.toMatch(/stroke/);
      expect(new Set(svg.match(/#[0-9a-f]{3,6}\b/gi)), p).toEqual(new Set(["#bebebe"]));
    }
    const idx = readFileSync(join(THEME, "index.theme"), "utf8");
    expect(idx).toBe(THEME_INDEX);
    for (const dir of new Set(Object.keys(shell).map((p) => dirname(p)).concat("scalable/apps"))) expect(idx, dir).toMatch(new RegExp(`^\\[${dir}\\]\\nSize=\\d+`, "m"));
  });

  it("each SVG in the theme parses, reaches nothing outside itself and uses only Purser's palette", () => {
    const allowed = new Set([...GRADIENT, ...Object.values(PALETTE).filter((c) => c.startsWith("#")), ...Object.values(FAMILY).flatMap((f) => [...f.bg, f.edge, ...f.glyph]), "#fff", "#ffffff", "#bebebe"].map((c) => c.toLowerCase()));
    const svgs = themeSvgs();
    expect(svgs.length).toBeGreaterThan(100);
    for (const f of svgs) {
      const svg = readFileSync(join(THEME, f), "utf8");
      expect(parsesAsXml(svg), f).toBe(true);
      expect(svg, f).not.toMatch(/<script|\son[a-z]+\s*=|\shref\s*=\s*"(?!#)|<image|<foreignObject|url\((?!#)|rgba?\(|hsla?\(/i);
      for (const c of svg.match(/#[0-9a-f]{3,8}\b/gi) ?? []) expect(allowed.has(c.toLowerCase()), `${f}: ${c}`).toBe(true);
    }
    expect(parsesAsXml("<svg><g></svg>")).toBe(false);
    expect(parsesAsXml('<svg><path d="M0 0" fill=red/></svg>')).toBe(false);
  });

  it("puts Purser's own app first where it has one for the job, keeps GNOME Settings visible with the Purser gear", () => {
    const d = readFileSync("appliance/workstation/rootfs/etc/dconf/db/local.d/00-purser", "utf8");
    // GNOME's app for the same job, when the image has it, sits right after Purser's (Files, the terminal).
    for (const [ours, theirs] of [["os.purser.Files", "org.gnome.Nautilus"], ["os.purser.Terminal", "org.gnome.Ptyxis"]] as const) {
      const folders = d.slice(d.indexOf("[org/gnome/desktop/app-folders]"));
      expect(folders, ours).toContain(`'${ours}.desktop'`);
      if (folders.includes(`'${theirs}.desktop'`)) expect(folders, theirs).toContain(`'${ours}.desktop', '${theirs}.desktop'`);
    }
    expect(d).toMatch(/apps=\['os\.purser\.Settings\.desktop', [^\]]*'org\.gnome\.Settings\.desktop'/);
    expect(readFileSync("appliance/workstation/Containerfile", "utf8")).not.toMatch(/for id in [^;]*org\.gnome\.Settings[ ;]/);
    expect(SYSTEM_ICONS["org.gnome.Settings"]!.glyph).toEqual(GLYPHS.Settings);
  });
});

/** A fake desktop-file-edit (CI has no desktop-file-utils): --set-icon=NAME FILE, in the [Desktop Entry] group. */
function fakeTools(): string {
  const bin = temp();
  put(bin, "desktop-file-edit", `#!/bin/bash\nicon=\${1#--set-icon=}; f=$2\n[ "$f" != "\${f%.broken.desktop}" ] && exit 1\nawk -v i="$icon" 'BEGIN{d=0} /^\\[/{if(g&&!d){print "Icon=" i; d=1} g=($0=="[Desktop Entry]")} g&&/^Icon=/{if(!d){print "Icon=" i; d=1}; next} {print} END{if(g&&!d) print "Icon=" i}' "$f" >"$f.new" && mv "$f.new" "$f"\n`);
  chmodSync(join(bin, "desktop-file-edit"), 0o755);
  return bin;
}
/** An image root with the Purser theme's list and a few of its icons, Purser's own app icon and launchers. */
function iconRoot(): string {
  const r = temp();
  for (const n of ["org.gnome.Nautilus", "purser-category-utility", "purser-category-network", "purser-category-graphics", "purser-category-system"]) put(r, `usr/share/icons/Purser/scalable/apps/${n}.svg`, "<svg/>");
  put(r, "usr/share/icons/hicolor/scalable/apps/os.purser.Status.svg", "<svg/>");
  put(r, "usr/share/icons/hicolor/scalable/apps/org.gnome.Boxes.svg", "<svg/>");
  put(r, "usr/share/purser/brand/system-icons.list", "org.gnome.Nautilus\norg.gnome.Boxes\ngnome-boxes\n");
  const app = (id: string, extra: string) => put(r, `usr/share/applications/${id}.desktop`, `[Desktop Entry]\nType=Application\nName=${id}\nExec=x\n${extra}`);
  app("org.gnome.Nautilus", "Icon=org.gnome.Nautilus\nCategories=GNOME;Utility;\n");
  app("os.purser.Status", "Icon=os.purser.Status\n");
  app("org.example.Paint", "Icon=org.example.Paint\nCategories=GTK;Graphics;2DGraphics;\n\n[Desktop Action new]\nName=New\nIcon=document-new\n");
  app("org.example.Chat", "Icon=/opt/chat/logo.png\nCategories=Network;InstantMessaging;\n");
  app("org.example.NoIcon", "Categories=X-Odd;\n");
  app("org.example.Monitor", "Icon=org.example.Monitor\nCategories=System;Monitor;\n");
  app("org.example.Hidden", "Icon=org.example.Hidden\nNoDisplay=true\n");
  app("org.example.Kde", "Icon=org.example.Kde\nOnlyShowIn=KDE;\n");
  return r;
}

describe("purser-brand-image's safety net and purser-nofedora-check's icon check, on an image root", () => {
  const brand = (root: string, bin: string) => spawnSync("bash", [`${LIBEXEC}/purser-brand-image`, "--launcher-icons", root], { encoding: "utf8", env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
  const check = (root: string) => spawnSync("bash", [`${LIBEXEC}/purser-nofedora-check`, root], { encoding: "utf8" });
  const iconOfApp = (root: string, id: string) => /^Icon=(.*)$/m.exec(readFileSync(join(root, `usr/share/applications/${id}.desktop`), "utf8"))?.[1];

  it("gives each visible launcher whose icon the theme does not draw the tile of its first main category, and logs it", () => {
    const r = iconRoot(), out = brand(r, fakeTools());
    expect(out.status, out.stderr).toBe(0);
    expect(iconOfApp(r, "org.example.Paint")).toBe("purser-category-graphics");
    expect(iconOfApp(r, "org.example.Chat")).toBe("purser-category-network");
    expect(iconOfApp(r, "org.example.NoIcon")).toBe("purser-category-utility");
    expect(iconOfApp(r, "org.example.Monitor")).toBe("purser-category-system");
    expect(out.stdout).toContain("/usr/share/applications/org.example.Chat.desktop: icon /opt/chat/logo.png is not in the Purser theme; now purser-category-network");
    expect(out.stdout).toContain("4 launcher(s) given a Purser category tile");
    // The theme's own, Purser's own app, a hidden one and one not shown in GNOME are left alone; the name stays.
    expect(iconOfApp(r, "org.gnome.Nautilus")).toBe("org.gnome.Nautilus");
    expect(iconOfApp(r, "os.purser.Status")).toBe("os.purser.Status");
    expect(iconOfApp(r, "org.example.Hidden")).toBe("org.example.Hidden");
    expect(iconOfApp(r, "org.example.Kde")).toBe("org.example.Kde");
    expect(readFileSync(join(r, "usr/share/applications/org.example.Paint.desktop"), "utf8")).toMatch(/^Name=org\.example\.Paint$[\s\S]*\[Desktop Action new\]\nName=New\nIcon=document-new/m);
    // Run again: nothing left to do.
    expect(brand(r, fakeTools()).stdout).toContain("0 launcher(s) given a Purser category tile");
  });

  it("keeps going when desktop-file-edit refuses a file, and says so", () => {
    const r = iconRoot();
    put(r, "usr/share/applications/org.example.broken.desktop", "[Desktop Entry]\nName=Broken\nIcon=x\n");
    const out = brand(r, fakeTools());
    expect(out.status).toBe(0);
    expect(out.stdout).toContain("org.example.broken.desktop: icon x is not in the Purser theme, and desktop-file-edit refused the file");
  });

  it("the check fails a listed app's launcher left with another icon, warns on an unlisted one, and passes after the safety net", () => {
    const r = iconRoot();
    put(r, "usr/share/applications/org.gnome.Boxes.desktop", "[Desktop Entry]\nName=Boxes\nExec=x\nIcon=org.gnome.Boxes\nCategories=System;\n");
    let out = check(r);
    expect(out.status).toBe(1);
    expect(out.stderr).toContain("/usr/share/applications/org.gnome.Boxes.desktop: icon org.gnome.Boxes is not in the Purser icon theme");
    expect(out.stderr).toMatch(/warning: \/usr\/share\/applications\/org\.example\.Paint\.desktop: icon org\.example\.Paint is not in the Purser icon theme/);
    expect(out.stderr).not.toMatch(/Nautilus|os\.purser\.Status|org\.example\.Hidden|org\.example\.Kde/);
    expect(brand(r, fakeTools()).status).toBe(0);
    out = check(r);
    expect(out.status, out.stderr).toBe(0);
    expect(out.stderr).not.toContain("without a Purser icon");
  });

  it("the image build runs the safety net before the check, after the launchers it hides", () => {
    const s = readFileSync(`${LIBEXEC}/purser-brand-image`, "utf8");
    expect(s.indexOf("launcher_icons /\n")).toBeGreaterThan(s.indexOf("org.fedoraproject.AnacondaWebUI"));
    expect(s.indexOf("launcher_icons /\n")).toBeLessThan(s.lastIndexOf("/usr/libexec/purser/purser-nofedora-check /"));
    expect(spawnSync("bash", ["-n", `${LIBEXEC}/purser-brand-image`]).status).toBe(0);
    expect(spawnSync("bash", ["-n", `${LIBEXEC}/purser-nofedora-check`]).status).toBe(0);
  });
});
