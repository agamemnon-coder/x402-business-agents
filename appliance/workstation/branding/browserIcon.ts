// Purser Browser's icon in the app grid and the dock (rootfs/usr/share/applications/os.purser.Browser.desktop): Purser's
// own drawing, never Chromium's or Firefox's logo. A globe (the web), as a navy Purser family tile (network and building).
//   npx tsx appliance/workstation/branding/browserIcon.ts   -> rootfs/usr/share/icons/hicolor/scalable/apps/os.purser.Browser.svg
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { familyTile } from "./icons.js";

export const BROWSER_GLYPH = [
  "M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z",
  "M2 12h20",
  "M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z",
] as const;

export const browserIcon = (): string => familyTile(BROWSER_GLYPH, "navy", "pBrowser");

if (import.meta.url === `file://${process.argv[1]}`) {
  const out = join(import.meta.dirname, "..", "rootfs/usr/share/icons/hicolor/scalable/apps/os.purser.Browser.svg");
  writeFileSync(out, browserIcon());
  console.log(out);
}
