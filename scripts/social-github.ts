// npm run social:github: the repository's social preview, docs/assets/social-preview-github.png (1280x640, the size GitHub asks
// for). The owner uploads it under Settings, General, Social preview. Simple on purpose (29 Dec 2026, the owner of two before it:
// "too busy, not the theme of our website"): the name, one line, and the signed seal of the homepage.
//
// The seal is the homepage's own drawing, taken from the page itself: npm run social:github [address], the live site by default,
// or a local build. It only opens that page.
import { chromium } from "playwright";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const from = process.argv[2] ?? "https://purseragent.com/", out = fileURLToPath(new URL("../docs/assets/social-preview-github.png", import.meta.url));
const data = (p: string, type: string) => `data:${type};base64,${readFileSync(new URL(`../${p}`, import.meta.url)).toString("base64")}`;
const b = await chromium.launch();
try {
  const home = await b.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, colorScheme: "dark" });
  await home.goto(from, { waitUntil: "load", timeout: 30_000 });
  // The moment it says "Signed": the seal is whole. Then its words and button go, so that only the drawing is left.
  let signed = false;
  for (let k = 0; k < 120 && !signed; k++) { signed = await home.evaluate(() => /Signed/.test((document.querySelector("#demo .d") as HTMLElement | null)?.innerText ?? "")); if (!signed) await home.waitForTimeout(150); }
  if (!signed) throw new Error("the seal on the page was never signed");
  await home.addStyleTag({ content: "#demo .pay, #demo a, #demo button { visibility: hidden !important; }" }).catch(() => home.evaluate(() => { for (const e of document.querySelectorAll<HTMLElement>("#demo .pay, #demo a, #demo button")) e.style.visibility = "hidden"; }));
  const box = (await home.locator("#demo .d-stage").boundingBox())!, side = 640, cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  const seal = (await home.screenshot({ clip: { x: cx - side / 2, y: cy - side / 2, width: side, height: side } })).toString("base64");
  // The page's own sign for Face ID, the first of the three beside its words: drawn large in the middle of the seal.
  const sign = await home.evaluate(() => document.querySelector("#demo .d-mk svg path")?.getAttribute("d") ?? "");
  if (!sign) throw new Error("the page's Face ID sign was not found");
  const p = await b.newPage({ viewport: { width: 1280, height: 640 }, deviceScaleFactor: 1 });
  await p.setContent(`<!doctype html><html lang="en"><meta charset="utf-8"><style>
@font-face { font-family: Mona; src: url(${data("src/ui/mona-sans.woff2", "font/woff2")}) format("woff2"); font-weight: 200 900; font-stretch: 75% 125%; }
* { box-sizing: border-box; margin: 0; } body { position: relative; width: 1280px; height: 640px; overflow: hidden; background: rgb(7, 18, 29); color: #f0f5f6; font-family: Mona; }
.s { position: absolute; right: 40px; top: 36px; width: 568px; height: 568px; } .i { position: absolute; left: 956px; top: 326px; width: 150px; height: 150px; transform: translate(-50%, -50%); fill: none; stroke: #f0f5f6; stroke-width: 1.15; stroke-linecap: round; stroke-linejoin: round; } .t { position: absolute; left: 84px; top: 0; bottom: 0; display: grid; align-content: center; gap: 30px; } .b { display: flex; align-items: center; gap: 22px; font-size: 92px; font-weight: 740; font-stretch: 112%; letter-spacing: -.05em; line-height: 1; } .b img { width: 88px; height: 88px; } p { font-size: 34px; line-height: 1.3; color: #a9bbc4; letter-spacing: -.02em; }
</style><img class="s" src="data:image/png;base64,${seal}" alt=""><svg class="i" viewBox="0 0 24 24"><path d="${sign}"/></svg><div class="t"><div class="b"><img src="${data("docs/assets/brand/purser-mark-dark.svg", "image/svg+xml")}" alt="">Purser</div><p>AI pays your invoices.<br>Your Face ID signs the big ones.</p></div></html>`);
  await p.evaluate(() => document.fonts.ready.then(() => Promise.all([...document.images].map((i) => i.decode())))); await p.waitForTimeout(300);
  await p.screenshot({ path: out }); console.log(`wrote ${out}`);
} finally { await b.close(); }
