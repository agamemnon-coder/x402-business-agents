// The site's own limit panel for the film, from this computer's copy (npm run judge).
// Run: npx tsx scripts/film/site.ts <out dir> (English only: the Dutch film leaves this panel out)
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
import { SAMPLE_ASKED_SHA256 } from "../../src/redesign/homeDemo.js";
import { startJudge } from "../../src/cli/judge.js";
const out = process.argv[2] ?? "film-shots"; mkdirSync(out, { recursive: true });
const { url } = await startJudge(0), home = url.replace("127.0.0.1", "localhost"), b = await chromium.launch();
const p = await b.newPage({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 4, reducedMotion: "reduce" });
await p.goto(home); await p.waitForTimeout(1500);
const win = p.locator('#window'); await win.scrollIntoViewIfNeeded(); await p.waitForTimeout(1200); await win.screenshot({ path: join(out, 'site-limit.png') });
const rows = await p.evaluate(() => { const w = document.querySelector('#window')!.getBoundingClientRect(); return [...document.querySelectorAll('#window .w-row')].map((e) => { const r = e.getBoundingClientRect(); return [(r.left - w.left) / w.width, (r.top - w.top) / w.height, (r.right - w.left) / w.width, (r.bottom - w.top) / w.height]; }); });
writeFileSync(join(out, "site.json"), JSON.stringify({ asked: SAMPLE_ASKED_SHA256, rows })); await b.close(); process.exit(0);
