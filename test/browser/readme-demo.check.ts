// The README's small demo (docs/assets/readme/demo-*.svg, drawn by scripts/readme-demo-svg.ts) in Chromium, as GitHub
// shows it: an <img> in the README's column, about 830 px on a desktop and 326 px on a 390 px phone (where the README
// picks the narrow drawing). Since 22 Dec 2026 the drawing stands still (only the README's hero moves) and its words are
// outlines: opened on its own at that width, with and without reduced motion, no animation is in it, two pictures a
// moment apart are the same, and everything drawn lies inside the picture. Replaces the evidence map's check (21 Nov
// 2026, Max: "the second architecture animation can go"). Its words and figures: test/readme-demo.test.ts.
//   npx tsx test/browser/readme-demo.check.ts [screenshot dir]
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { DEMO_FILES } from "../../scripts/readme-demo-svg.js";
import { browserName, launchBrowser } from "./support/browser.js";

const shots = process.argv[2] ?? "test-results/readme-demo";
mkdirSync(shots, { recursive: true });
let failed = 0;
const fail = (what: string) => { failed++; console.log(`FAIL  ${what}`); };

const browser = await launchBrowser(browserName());
for (const [key, file] of Object.entries(DEMO_FILES)) {
  const width = key.startsWith("narrow") ? 326 : 830;
  const scheme = key.endsWith("dark") ? "dark" : "light";
  for (const motion of ["no-preference", "reduce"] as const) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, deviceScaleFactor: 2, colorScheme: scheme, reducedMotion: motion });
    const page = await context.newPage();
    await page.goto(pathToFileURL(resolve(file)).href);
    await page.evaluate(`(() => { const s = document.documentElement; s.setAttribute("width", "${width}"); s.removeAttribute("height"); })()`);
    const r = (await page.evaluate(`(() => {
      const svg = document.documentElement, all = svg.getBoundingClientRect(), out = [];
      const drawn = [...svg.querySelectorAll("path, rect, circle, line, polyline, polygon, image, text")].filter((e) => !e.closest("defs, clipPath, mask, symbol, pattern") && e.getClientRects().length);
      for (const e of drawn) { const b = e.getBoundingClientRect(); if (b.left < all.left - 1 || b.right > all.right + 1 || b.top < all.top - 1 || b.bottom > all.bottom + 1) out.push(e.tagName + " at " + Math.round(b.left) + "," + Math.round(b.top)); }
      return { drawn: drawn.length, out, moving: document.getAnimations().length + svg.querySelectorAll("animate, animateTransform, animateMotion, set").length };
    })()`)) as { drawn: number; out: string[]; moving: number };
    const before = failed, picture = () => page.locator("svg").screenshot({ animations: "allow", timeout: 90_000 });
    if (r.drawn < 20) fail(`${file} at ${width} px: only ${r.drawn} shapes are drawn`);
    if (r.out.length) fail(`${file} at ${width} px: outside the picture: ${r.out.slice(0, 4).join(" | ")}`);
    if (r.moving) fail(`${file} ${motion}: ${r.moving} animation(s) in a drawing that stands still`);
    const first = await picture();
    await page.waitForTimeout(1200);
    if (!first.equals(await picture())) fail(`${file} ${motion}: the picture changes by itself`);
    writeFileSync(join(shots, `${key}-${motion === "reduce" ? "reduce" : "as-is"}.png`), first);
    if (failed === before) console.log(`ok    ${file} at ${width} px, ${motion}: ${r.drawn} shapes, all inside, nothing moves`);
    await context.close();
  }
}
await browser.close();
console.log(failed ? `${failed} failed` : "all passed");
process.exit(failed ? 1 : 0);
