// The globe's still pictures, one per theme, for a browser without WebGL2 (src/ui/engravedGlobe.ts): Home's own section
// as it draws itself for a reader who asked for less motion, 1600 by 1000, as WebP under 200 kB.
//   npm run judge            (in another terminal; or any address that serves Home)
//   npx tsx scripts/engraved-globe-still.ts http://localhost:4000
// Then put each file's version (the first 12 hex digits of its SHA-256, printed here) in src/ui/assetVersions.ts.
import { createHash } from "node:crypto";
import { writeFileSync } from "node:fs";
import { chromium } from "playwright";
import { GLOBE_STILLS } from "../src/ui/engravedGlobe.js";

const MAX_BYTES = 200_000;
const base = process.argv[2];
if (!base) throw new Error("usage: npx tsx scripts/engraved-globe-still.ts <address that serves Home>");
const browser = await chromium.launch();
for (const [scheme, file] of Object.entries(GLOBE_STILLS) as ["light" | "dark", string][]) {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, colorScheme: scheme, reducedMotion: "reduce", deviceScaleFactor: 1 });
  await page.goto(`${base}/home`);
  const pic = page.locator("#g-pic");
  await pic.evaluate((el) => { for (const n of el.parentElement!.children) if (n !== el) (n as HTMLElement).style.visibility = "hidden"; (el as HTMLElement).style.height = "1000px"; });
  await pic.scrollIntoViewIfNeeded();
  await page.waitForTimeout(2500);
  const png = (await pic.screenshot()).toString("base64");
  const blank = await browser.newPage();
  // A lower quality until it fits: fine lines are the hardest thing for the format.
  const webp = Buffer.from(await blank.evaluate(async ([data, max]) => {
    const img = new Image(); img.src = `data:image/png;base64,${data}`; await img.decode();
    const c = document.createElement("canvas"); c.width = img.width; c.height = img.height; c.getContext("2d")!.drawImage(img, 0, 0);
    for (let q = 0.9; ; q -= 0.05) { const u = c.toDataURL("image/webp", q).split(",")[1]!; if (u.length * 0.75 < Number(max) || q < 0.15) return u; }
  }, [png, String(MAX_BYTES)] as const), "base64");
  if (webp.length > MAX_BYTES) throw new Error(`${file}: ${webp.length} bytes, over ${MAX_BYTES}`);
  writeFileSync(new URL(`../src/ui/${file}`, import.meta.url), webp);
  console.log(file, webp.length, createHash("sha256").update(webp).digest("hex").slice(0, 12));
  await page.close(); await blank.close();
}
await browser.close();
