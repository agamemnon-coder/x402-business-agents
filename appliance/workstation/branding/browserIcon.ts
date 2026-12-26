// Purser Browser's icon in the app grid and the dock (rootfs/usr/share/applications/os.purser.Browser.desktop): Purser's
// own drawing, never Chromium's or Firefox's logo. A globe (the web), as a navy Purser family tile (network and building).
//   npx tsx appliance/workstation/branding/browserIcon.ts   -> rootfs/usr/share/icons/hicolor/scalable/apps/os.purser.Browser.svg
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { appIcon } from "./icons.js";

export const browserIcon = (): string => appIcon("Browser");

if (import.meta.url === `file://${process.argv[1]}`) {
  const out = join(import.meta.dirname, "..", "rootfs/usr/share/icons/hicolor/scalable/apps/os.purser.Browser.svg");
  writeFileSync(out, browserIcon());
  console.log(out);
}
