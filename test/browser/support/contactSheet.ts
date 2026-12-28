// A contact sheet of a folder of screenshots (test/browser/pilot-tour.check.ts): one row per screen, one column per kind,
// for a person to judge side by side. npx tsx test/browser/support/contactSheet.ts <folder> <out.png> <screen,...> <kind,...> [px]
// A kind is "company:width:scheme". A second folder (AFTER=dir) sets before and after beside each other.
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { writeFileSync } from "node:fs";

const [dir, out, screens, kinds, px = "460"] = process.argv.slice(2) as [string, string, string, string, string?];
const after = process.env.AFTER, H = process.env.CROP ?? "620";
const cell = (d: string, s: string, k: string) => { const [co, w, sc] = k.split(":"); const f = resolve(d, `${co}-${s}-${w}-${sc}.png`); return existsSync(f) ? `<div class="c"><img src="${pathToFileURL(f).href}"></div>` : `<div class="c none">not there</div>`; };
const html = `<!doctype html><meta charset="utf-8"><style>body{margin:12px;font:600 15px sans-serif;background:#8a949c;color:#fff}.r{display:flex;gap:10px;margin:0 0 16px;align-items:flex-start}.n{width:90px;flex:none}.c{width:${px}px;max-height:${H}px;overflow:hidden;flex:none;background:#fff}.c img{width:100%;display:block}.none{color:#333;padding:20px;box-sizing:border-box}</style>`
  + screens.split(",").map((s) => `<div class="r"><div class="n">${s}</div>${kinds.split(",").map((k) => cell(dir, s, k) + (after ? cell(after, s, k) : "")).join("")}</div>`).join("");
const page = `${out}.html`;
writeFileSync(page, html);
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const p = await browser.newPage({ viewport: { width: 130 + kinds.split(",").length * (after ? 2 : 1) * (Number(px) + 10), height: 600 } });
await p.goto(pathToFileURL(resolve(page)).href);
await p.screenshot({ path: out, fullPage: true });
await browser.close();
