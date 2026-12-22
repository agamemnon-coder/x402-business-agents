// The README's screenshots, light theme, 1440 x 900, the first screen of each page; WebP, 960 px wide, in
// docs/assets/readme/. The README's hero is Home's first screen, light and dark (hero-light.webp, hero-dark.webp; restored
// 13 Nov, evening, owner), 1440 x 600.
//   npm run readme:shots -- --hero  the two hero shots only, from a local build
//   npm run readme:shots -- --banner  the README's banner, dark and light (scripts/readme-banner.html, 1280 x 400 at 2x)
//   npm run readme:shots -- --try-frame  /try on a phone at the approval: a frame of the recorded live walk of /try
//     (npm run record-try10: one test company, test money, a CDP virtual test passkey), at its "approve-held" mark
// The gallery's shots (GALLERY) are 1280 px wide; the rest 960.
//   npm run readme:shots            a local build of this checkout (nothing from the deployed site):
//     - the site's pages, served offline by the judge server (src/cli/judge.ts, the main run's committed record);
//     - Purser Cloud's console as a guest ("Try as guest": the demo company, made-up data, test money), served on this
//       machine by its own request handler over SQLite in memory, as test/browser/console.check.ts does.
//   npm run readme:shots -- --live  the deployed site and Purser Cloud's public preview: page loads and the guest
//     button only (the demo company is read-only); nothing is filed, signed or paid.
// Needs Playwright's Chromium (pre-installed in CI and the cloud sessions) and ffmpeg for the WebP files.
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { handle, type CloudEnv } from "../cloud/src/app.js";
import { dirBlobs, sqliteSql } from "../cloud/src/node.js";
import { startJudge } from "../src/cli/judge.js";

const ROOT = resolve(import.meta.dirname, "..");
export const OUT = join(ROOT, "docs/assets/readme");
/** Each shot: its file name, the page, and what the README's tile says it is. */
export const SITE_SHOTS: { file: string; path: string; label: string }[] = [
  { file: "proof.webp", path: "/proof", label: "Proof" },
  { file: "airwallex.webp", path: "/airwallex", label: "Airwallex" },
  { file: "metal.webp", path: "/metal", label: "Metal" },
  { file: "visa.webp", path: "/visa", label: "Visa" },
  { file: "claude.webp", path: "/claude", label: "Claude" },
  { file: "books.webp", path: "/books", label: "Books" },
  { file: "security.webp", path: "/security", label: "Security" },
];
/** The deployed site and Purser Cloud's public preview, for --live. */
export const LIVE = { site: "https://kit11.max-31b.workers.dev", cloud: "https://purser-try.max-31b.workers.dev" };
export const CLOUD_SHOT = { file: "cloud-guest.webp", label: "Purser Cloud as a guest" };
/** The README's banner (13 Nov, owner), drawn from scripts/readme-banner.html; dark and light, by prefers-color-scheme. */
export const BANNERS = [{ file: "banner-dark.png", theme: "dark" as const }, { file: "banner-light.png", theme: "light" as const }];
/** /try on a phone at the approval, from the recorded live walk (docs/video/recording-try-v10.json has its marks). */
export const TRY_PHONE = { file: "try-phone.webp", recording: "out/video/v10/recordings/try-walk.mp4", mark: "approve-held", label: "The live demo on a phone, before signing" };
/** The README's 2x2 gallery, larger than the rest. */
export const GALLERY = ["try-phone.webp", "proof.webp", "cloud-guest.webp", "security.webp"];
/** The README's screenshot strip (13 Dec 2026, Max: "really upgrade it"): /try's start, Purser Cloud's overview as a
 * guest, and an approval on a phone; at DPR 2 from a local build, WebP. `npm run readme:shots -- --strip`. */
export const STRIP = [
  { file: "shot-try.webp", label: "The live demo: your own test company" },
  { file: "shot-cloud.webp", label: "Purser Cloud: the overview" },
  { file: "shot-phone.webp", label: "The approval, on a phone" },
] as const;
/** The README's hero: Home's first screen, light and dark (a <picture> in the README, in the gallery since 13 Nov). */
export const HERO_SHOTS = [{ file: "hero-light.webp", scheme: "light" as const }, { file: "hero-dark.webp", scheme: "dark" as const }];

const tmp = mkdtempSync(join(process.env.TMPDIR ?? tmpdir(), "readme-shots-"));
const webp = (png: string, file: string) => execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", png, "-vf", `scale=${GALLERY.includes(file) ? 1280 : 960}:-1:flags=lanczos`, "-quality", "80", join(OUT, file)]);

/** Purser Cloud on this machine, over SQLite in memory: the guest opens the demo company from its committed seed. */
async function startCloud(): Promise<{ origin: string; server: import("node:http").Server }> {
  const port = 8890 + Math.floor(Math.random() * 100), origin = `http://localhost:${port}`;
  const env: CloudEnv = {
    sql: sqliteSql(":memory:"), blobs: dirBlobs(join(tmp, "blobs")), sessionSecret: "s".repeat(48),
    adminTokenSha256: createHash("sha256").update("readme-shots-admin-not-a-secret").digest("hex"),
    rpId: "localhost", origin, mailDomain: "in.purser.test", rate: { perMinute: 100_000, signInPerMinute: 100_000, failedAuthPerMinute: 100_000 },
    asset: async (path) => (path === "/assets/pdfjs.mjs" ? new Response(readFileSync(fileURLToPath(import.meta.resolve("unpdf/pdfjs")))) : null),
  };
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const r = await handle(new Request(`${origin}${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, ...(chunks.length ? { body: Buffer.concat(chunks) } : {}) }), env);
    res.writeHead(r.status, Object.fromEntries(r.headers));
    res.end(Buffer.from(await r.arrayBuffer()));
  });
  await new Promise<void>((r) => server.listen(port, "127.0.0.1", () => r()));
  return { origin, server };
}

async function main() {
  mkdirSync(OUT, { recursive: true });
  if (process.argv.includes("--try-frame")) {
    const rec = JSON.parse(readFileSync(join(ROOT, "docs/video/recording-try-v10.json"), "utf8")) as { marks: Record<string, number> };
    const at = rec.marks[TRY_PHONE.mark]! - 0.3;
    execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-ss", at.toFixed(2), "-i", join(ROOT, TRY_PHONE.recording), "-frames:v", "1", "-vf", "scale=540:-1:flags=lanczos", "-quality", "82", join(OUT, TRY_PHONE.file)]);
    console.log(`wrote docs/assets/readme/${TRY_PHONE.file} from ${TRY_PHONE.recording} at ${at.toFixed(2)} s`);
    return;
  }
  const require = createRequire(import.meta.url);
  const { chromium } = require("playwright") as typeof import("playwright");
  const browser = await chromium.launch();
  const shoot = async (url: string, file: string, before?: (p: import("playwright").Page) => Promise<void>, o: { scheme?: "light" | "dark"; height?: number } = {}) => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: o.height ?? 900 }, deviceScaleFactor: 1, colorScheme: o.scheme ?? "light", locale: "en-GB" });
    const page = await ctx.newPage();
    await page.goto(url, { waitUntil: "networkidle" });
    if (before) await before(page);
    await page.waitForTimeout(400);
    const png = join(tmp, file.replace(/\.webp$/, ".png"));
    await page.screenshot({ path: png });
    webp(png, file);
    await ctx.close();
    console.log(`wrote docs/assets/readme/${file} from ${url}`);
  };

  if (process.argv.includes("--banner")) {
    for (const b of BANNERS) {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 400 }, deviceScaleFactor: 2 });
      const page = await ctx.newPage();
      await page.goto(`${new URL(`file://${join(ROOT, "scripts/readme-banner.html")}`).href}?theme=${b.theme}`);
      await page.evaluate(() => document.fonts.ready);
      await page.screenshot({ path: join(OUT, b.file) });
      await ctx.close();
      console.log(`wrote docs/assets/readme/${b.file}`);
    }
    await browser.close();
    return;
  }
  const guest = async (p: import("playwright").Page) => {
    await p.click('button:has-text("Try as guest")');
    await p.waitForSelector('h1:text-is("Overview")', { timeout: 30_000 });
  };
  if (process.argv.includes("--strip")) {
    await strip(browser, guest);
    await browser.close();
    rmSync(tmp, { recursive: true, force: true });
    return;
  }
  if (process.argv.includes("--live")) {
    for (const s of SITE_SHOTS) await shoot(`${LIVE.site}${s.path}`, s.file);
    await shoot(`${LIVE.cloud}/`, CLOUD_SHOT.file, guest);
    await browser.close();
    rmSync(tmp, { recursive: true, force: true });
    return;
  }

  // The site, offline, from the committed record.
  const judge = await startJudge(0);
  for (const h of HERO_SHOTS) await shoot(`${judge.url}/`, h.file, undefined, { scheme: h.scheme, height: 600 });
  if (process.argv.includes("--hero")) { judge.server.close(); await browser.close(); rmSync(tmp, { recursive: true, force: true }); return; }
  for (const s of SITE_SHOTS) await shoot(`${judge.url}${s.path}`, s.file);
  judge.server.close();

  // Purser Cloud on this machine; the guest opens the demo company from its committed seed (cloud/src/guest/seed.gen.ts).
  const { origin, server } = await startCloud();
  await shoot(`${origin}/`, CLOUD_SHOT.file, guest);
  server.close();
  await browser.close();

  rmSync(tmp, { recursive: true, force: true });
}

/** The strip's three shots at DPR 2, each a WebP 1280 px wide (the phone's 600). */
async function strip(browser: import("playwright").Browser, guest: (p: import("playwright").Page) => Promise<void>) {
  const save = async (page: import("playwright").Page, file: string, width: number) => {
    const png = join(tmp, file.replace(/\.webp$/, ".png"));
    await page.waitForTimeout(1200);
    await page.screenshot({ path: png });
    execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", png, "-vf", `scale=${width}:-1:flags=lanczos`, "-quality", "78", join(OUT, file)]);
    console.log(`wrote docs/assets/readme/${file}`);
  };
  const judge = await startJudge(0);
  const wide = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 2, colorScheme: "dark", locale: "en-GB" });
  const t = await wide.newPage();
  await t.goto(`${judge.url}/home`, { waitUntil: "networkidle" });
  await save(t, STRIP[0].file, 1280);
  judge.server.close();
  const { origin, server } = await startCloud();
  const c = await wide.newPage();
  await c.goto(`${origin}/`, { waitUntil: "networkidle" });
  await guest(c);
  await save(c, STRIP[1].file, 1280);
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, colorScheme: "dark", locale: "en-GB", isMobile: true, hasTouch: true });
  const p = await phone.newPage();
  await p.goto(`${origin}/`, { waitUntil: "networkidle" });
  await guest(p);
  // The invoice that waits for the CFO: its terms and the Face ID button, as the CFO sees them on a phone.
  await p.click("text=Needs your approval");
  await p.waitForLoadState("networkidle");
  await save(p, STRIP[2].file, 600);
  server.close();
  await wide.close();
  await phone.close();
}

if (process.argv[1] && import.meta.url === new URL(`file://${resolve(process.argv[1])}`).href) await main();
