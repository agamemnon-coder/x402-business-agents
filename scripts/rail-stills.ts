// The still picture of each small scene (src/ui/railScenes.ts), one per theme: what a reader sees without a script,
// without WebGL2, with less motion, and until the scene plays. Each is the scene's own last frame, drawn by its own code
// from today's records on a see-through ground, 800 by 680, as WebP under 60 kB. No server and no network: the page is
// made here. It writes the files, and their versions and stamps, into the source.
//   npx tsx scripts/rail-stills.ts
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";
import { airwallexRail, altaRail, t0Rail, visaRail, type RailFacts } from "../src/redesign/railFacts.js";
import { RAIL_BOX, RAIL_STILLS, RAILS_BODY, RAILS_CSS, RAILS_FILE, RAILS_JS, railSceneHtml, railStamp } from "../src/ui/railScenes.js";
import { MOTION_BODY, MOTION_FILE, MOTION_JS } from "../src/ui/sealMotion.js";
import { SITE_TOKENS, siteFontFace } from "../src/ui/siteLook.js";

const MAX_BYTES = 60_000;
const at = (p: string) => new URL(`../${p}`, import.meta.url);
const version = (b: Buffer) => createHash("sha256").update(b).digest("hex").slice(0, 12);
const facts = [airwallexRail(), altaRail(), visaRail(), t0Rail()].filter((f): f is RailFacts => !!f);
const versions: Record<string, string> = { [MOTION_FILE]: version(MOTION_BODY), [RAILS_FILE]: version(RAILS_BODY) };
const html = `<!doctype html><meta charset="utf-8"><style>${siteFontFace("/")}${SITE_TOKENS}body{margin:0;width:${RAIL_BOX.w}px}${RAILS_CSS}</style><section>${facts.map((f) => railSceneHtml(f)).join("")}</section><script>${MOTION_JS}</script><script>${RAILS_JS}</script>`;
// Software drawing, so that the pictures come out alike on any machine.
const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
for (const scheme of ["light", "dark"] as const) {
  const page = await browser.newPage({ viewport: { width: RAIL_BOX.w, height: RAIL_BOX.h * facts.length }, colorScheme: scheme, deviceScaleFactor: 2 });
  await page.route("**/*", (r) => {
    const p = new URL(r.request().url()).pathname;
    return p === "/" ? r.fulfill({ contentType: "text/html", body: html }) : p.includes("mona-sans") ? r.fulfill({ contentType: "font/woff2", body: readFileSync(at("src/ui/mona-sans.woff2")) }) : r.fulfill({ status: 404, body: "" });
  });
  // The page asks for a fast graphics card, and its clock follows the screen: here neither. Only the last frame is drawn.
  await page.addInitScript(`globalThis.__name = (f) => f; { const get = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (t, o) { const c = get.call(this, t, o && { ...o, failIfMajorPerformanceCaveat: false }); if (c && t === "webgl2" && !c.held) { c.held = true; const f = c.drawElements.bind(c); c.drawElements = (...a) => { if (globalThis.lastFrame) f(...a); }; } return c; };
    const raf = requestAnimationFrame.bind(globalThis); let now = 1000; globalThis.requestAnimationFrame = (f) => raf(() => f(now += 33)); }`);
  await page.goto("http://stills.test/");
  await page.waitForFunction((n) => document.querySelectorAll(".rs-again:not([hidden])").length === n, facts.length, { timeout: 600_000, polling: 500 });
  await page.evaluate(() => { (globalThis as { lastFrame?: boolean }).lastFrame = true; dispatchEvent(new Event("resize")); });
  await page.waitForTimeout(3000);
  for (const f of facts) {
    const url = await page.evaluate(([k, max]) => { const c = document.querySelector<HTMLCanvasElement>(`[data-rail="${k}"] canvas`)!; for (let q = 0.92; ; q -= 0.04) { const u = c.toDataURL("image/webp", q); if ((u.length - 23) * 0.75 < Number(max) || q < 0.2) return `${c.width} ${c.height} ${u}`; } }, [f.k, String(MAX_BYTES)] as const);
    const [w, h, data] = url.split(" "), body = Buffer.from(data!.split(",")[1]!, "base64"), file = RAIL_STILLS[f.k][scheme];
    if (Number(w) !== RAIL_BOX.w * 2 || Number(h) !== RAIL_BOX.h * 2 || body.length > MAX_BYTES) throw new Error(`${file}: ${w} by ${h}, ${body.length} bytes`);
    writeFileSync(at(`src/ui/${file}`), body); versions[file] = version(body); console.log(file, body.length, versions[file]);
  }
  await page.close();
}
await browser.close();
const put = (path: string, change: (s: string) => string) => writeFileSync(at(path), change(readFileSync(at(path), "utf8")));
put("src/ui/assetVersions.ts", (s) => Object.entries(versions).reduce((t, [f, v]) => t.replace(new RegExp(`("${f.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}": ")[0-9a-f]*(")`), `$1${v}$2`), s));
put("src/ui/railScenes.ts", (s) => facts.reduce((t, f) => t.replace(new RegExp(`(RAIL_STILLS_OF[^\\n]*\\b${f.k}: ")[0-9a-f]*(")`), `$1${railStamp(f)}$2`), s));
