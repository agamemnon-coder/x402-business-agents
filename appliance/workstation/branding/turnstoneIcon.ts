// Turnstone's sandbox's icon in the app grid (rootfs/usr/share/applications/os.purser.Turnstone.desktop): Purser's own
// drawing, never Turnstone's logo. A box (the sandbox) with a small lock on its face, as a Purser family tile.
//   npx tsx appliance/workstation/branding/turnstoneIcon.ts   -> rootfs/usr/share/icons/hicolor/scalable/apps/os.purser.Turnstone.svg
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { appIcon } from "./icons.js";

export const turnstoneIcon = (): string => appIcon("Turnstone");

if (import.meta.url === `file://${process.argv[1]}`) {
  const out = join(import.meta.dirname, "..", "rootfs/usr/share/icons/hicolor/scalable/apps/os.purser.Turnstone.svg");
  writeFileSync(out, turnstoneIcon());
  console.log(out);
}
