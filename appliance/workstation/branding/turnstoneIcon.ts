// Turnstone's sandbox's icon in the app grid (rootfs/usr/share/applications/os.purser.Turnstone.desktop): Purser's own
// drawing, never Turnstone's logo. A box (the sandbox) with a small lock on its face, as a Purser family tile.
//   npx tsx appliance/workstation/branding/turnstoneIcon.ts   -> rootfs/usr/share/icons/hicolor/scalable/apps/os.purser.Turnstone.svg
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { familyTile } from "./icons.js";

export const TURNSTONE_GLYPH = [
  "M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z",
  "m3.3 7 8.7 5 8.7-5",
  "M12 22V12",
  "M15.5 13.5h3v3.2h-3z",
  "M16.2 13.5v-1a.8.8 0 0 1 1.6 0v1",
] as const;

export const turnstoneIcon = (): string => familyTile(TURNSTONE_GLYPH, "white", "pTurnstone");

if (import.meta.url === `file://${process.argv[1]}`) {
  const out = join(import.meta.dirname, "..", "rootfs/usr/share/icons/hicolor/scalable/apps/os.purser.Turnstone.svg");
  writeFileSync(out, turnstoneIcon());
  console.log(out);
}
