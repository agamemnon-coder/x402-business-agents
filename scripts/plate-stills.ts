// The still pictures of Home's seal (src/ui/plate.ts): waiting, signed and refused (with the lines of the signatures given), for each theme and for a wide and a
// narrow window. What a reader sees without WebGL2, with less motion or a data saver, and until the drawing is there. Each is
// the drawing's own first picture of that state, on the page's own flat ground (a see-through one costs three times the bytes). No server and no network: the page is made here.
// It writes the files, and their versions, into the source.
//   npx tsx scripts/plate-stills.ts
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { chromium } from "playwright";
import { DEMO_CSS, SAMPLE_SHA256, demoHtml } from "../src/redesign/homeDemo.js";
import { PLATE_BODY, PLATE_FILE, PLATE_JS, PLATE_KEYS, PLATE_STILLS, STILL_ROOM } from "../src/ui/plate.js";
import { SEAL_JS } from "../src/ui/seal.js";
import { MOTION_BODY, MOTION_FILE, MOTION_JS } from "../src/ui/sealMotion.js";
import { SITE_TOKENS } from "../src/ui/siteLook.js";

const MAX_BYTES = { wide: 150_000, small: 90_000 }, DENSITY = 1.5;
const at = (p: string) => new URL(`../${p}`, import.meta.url);
const version = (b: Buffer) => createHash("sha256").update(b).digest("hex").slice(0, 12);
const versions: Record<string, string> = { [PLATE_FILE]: version(PLATE_BODY), [MOTION_FILE]: version(MOTION_BODY) };
const asked = createHash("sha256").update(`${SAMPLE_SHA256}+1`).digest("hex"); // terms with one cent more: another fingerprint
const html = (state: string, signatures: string, width: number) => `<!doctype html><meta charset="utf-8"><style>${SITE_TOKENS}body{margin:150px auto 0;width:${width}px}${DEMO_CSS}</style>${demoHtml()}<script>${SEAL_JS}
document.getElementById("demo").seal = { now: ${JSON.stringify({ sha: SAMPLE_SHA256, asked, signatures, state })} };</script><script>${MOTION_JS}</script><script>${PLATE_JS}</script>`;
// Software drawing, so that the pictures come out alike on any machine.
const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
for (const { state, keys, theme, small, file } of PLATE_STILLS) {
  const width = small ? 532 : 806, most = small ? MAX_BYTES.small : MAX_BYTES.wide, page = await browser.newPage({ viewport: { width: small ? 760 : 1440, height: 1300 }, colorScheme: theme, deviceScaleFactor: DENSITY });
  await page.route("**/*", (r) => (new URL(r.request().url()).pathname === "/" ? r.fulfill({ contentType: "text/html", body: html(state, PLATE_KEYS[keys], width) }) : r.fulfill({ status: 404, body: "" })));
  // The page asks for a fast graphics card: here there is none. And one picture is enough.
  await page.addInitScript(`{ const get = HTMLCanvasElement.prototype.getContext; HTMLCanvasElement.prototype.getContext = function (t, o) { return get.call(this, t, o && { ...o, failIfMajorPerformanceCaveat: false, preserveDrawingBuffer: true }); };
    const raf = requestAnimationFrame.bind(globalThis); let drawn = 0; globalThis.requestAnimationFrame = (f) => raf((t) => { if (document.querySelector("[data-live]") && ++drawn > 1) return; f(t); }); }`);
  await page.goto("http://stills.test/");
  await page.waitForSelector(".demo[data-live]", { timeout: 120_000 });
  const url = await page.evaluate(([W, d, room, max]) => {
    const c = document.querySelector<HTMLCanvasElement>("#d-seal canvas")!, o = document.createElement("canvas"); o.width = Math.round(W * (1 + 2 * room.side) * d); o.height = Math.round(W * (1 + room.top + room.bottom) * d);
    const g = o.getContext("2d")!; g.fillStyle = getComputedStyle(document.body).getPropertyValue("--bg").trim(); g.fillRect(0, 0, o.width, o.height); const ground = g.getImageData(0, 0, 1, 1).data.join(); g.drawImage(c, 0, 0); for (let q = 0.9; ; q -= 0.04) { const u = o.toDataURL("image/webp", q); if ((u.length - 23) * 0.75 < max || q < 0.3) return `${c.width >= o.width - 1 && c.height >= o.height && ground !== "0,0,0,255"} ${u}`; }
  }, [width, DENSITY, STILL_ROOM, most] as const);
  const [whole, data] = url.split(" "), body = Buffer.from(data!.split(",")[1]!, "base64");
  if (whole !== "true" || body.length > most || body.length < 5_000) throw new Error(`${file}: ${whole}, ${body.length} bytes`);
  writeFileSync(at(`src/ui/${file}`), body); versions[file] = version(body); console.log(file, body.length, versions[file]); await page.close();
}
await browser.close();
const path = at("src/ui/assetVersions.ts");
writeFileSync(path, Object.entries(versions).reduce((t, [f, v]) => t.replace(new RegExp(`("${f.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&")}": ")[0-9a-f]*(")`), `$1${v}$2`), readFileSync(path, "utf8")));
