// The site's own pictures for the film, from this computer's copy (npm run judge): the payment note and the limit panel.
// Run: npx tsx scripts/film/site.ts <out dir>
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import { SAMPLE_ASKED_SHA256 } from "../../src/redesign/homeDemo.js";
import { startJudge } from "../../src/cli/judge.js";
const out = process.argv[2] ?? "film-shots"; mkdirSync(out, { recursive: true });
const { url } = await startJudge(0), home = url.replace("127.0.0.1", "localhost"), b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 4, reducedMotion: "reduce" });
await p.goto(home); await p.waitForTimeout(1500);
const found = await p.evaluate(() => [...document.querySelectorAll<HTMLElement>("[data-terms-sha256],.purser-note")].map((e) => ({ tag: e.tagName, cls: e.className, id: e.id, sha: e.dataset.termsSha256, w: e.offsetWidth, h: e.offsetHeight })));

const type = await p.evaluate(() => { const s = getComputedStyle(document.querySelector('h1')!); return { weight: s.fontWeight, stretch: s.fontStretch, spacing: s.letterSpacing, size: s.fontSize, line: s.lineHeight, variation: s.fontVariationSettings }; });
console.log(type);
const win = p.locator('#window'); await win.scrollIntoViewIfNeeded(); await p.waitForTimeout(1200); await win.screenshot({ path: join(out, 'site-limit.png') });
const rows = await p.evaluate(() => { const w = document.querySelector('#window')!.getBoundingClientRect(); return [...document.querySelectorAll('#window .w-row')].map((e) => { const r = e.getBoundingClientRect(); return [(r.left - w.left) / w.width, (r.top - w.top) / w.height, (r.right - w.left) / w.width, (r.bottom - w.top) / w.height]; }); });
const note = p.locator(".purser-note").first(); await note.scrollIntoViewIfNeeded(); await p.waitForTimeout(2500); await note.screenshot({ path: join(out, "site-note.png") });
writeFileSync(join(out, "site.json"), JSON.stringify({ sha: found[0]!.sha, asked: SAMPLE_ASKED_SHA256, rows, type })); await b.close(); process.exit(0);
