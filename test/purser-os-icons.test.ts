// Purser OS's app icons (X-591-044): one set, in the image's hicolor theme, every app's .desktop naming one that is
// there, each a self-contained SVG on its own tile (so it reads on a light and a dark shell alike), and the image's
// build refusing a missing icon and writing the icon cache. Breaks if an app's icon is missing, if an icon reaches
// outside itself (a link, a script, an external image), or if the build loses either step.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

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

  it("the image build refuses an app whose icon is missing and writes the icon cache", () => {
    const cf = readFileSync("appliance/workstation/Containerfile", "utf8");
    expect(cf).toMatch(/names icon \$i, which is not in the image/);
    expect(cf).toContain("gtk-update-icon-cache --force --ignore-theme-index /usr/share/icons/hicolor");
  });
});
