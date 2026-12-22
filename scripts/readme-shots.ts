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
import { C } from "./page-kit.js";
import { PRODUCT, productFile } from "./readme-visuals.js";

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
// The README's product pictures (22 Dec 2026), each light and dark, 1440 x 900 at DPR 2, WebP 1280 px wide, from a local
// build on test money with made-up companies. `npm run readme:shots -- --product` signs and changes one cent in Home's demo
// (a virtual test passkey) and takes the first two; with `--from <dir>` it also takes the others, whose PNGs
// (<png>-light.png, <png>-dark.png) come from a walk through the pilot and through Purser Cloud.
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
  if (process.argv.includes("--product")) {
    await product(browser, process.argv.includes("--from") ? resolve(process.argv[process.argv.indexOf("--from") + 1]!) : null);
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

/** The README's product pictures: Home's demo walked here, the rest from the PNGs of a recorded walk. */
async function product(browser: import("playwright").Browser, from: string | null) {
  // Each shot on a card of its own: round corners, a line and a soft shadow, on a transparent ground (GitHub's own).
  const save = async (png: string, base: string, theme: "light" | "dark") => {
    const card = await browser.newPage({ viewport: { width: 1320, height: 840 } }), c = C[theme];
    await card.setContent(`<body style="margin:0"><img src="data:image/png;base64,${readFileSync(png).toString("base64")}" style="display:block;margin:16px 20px;width:1280px;height:800px;box-sizing:border-box;object-fit:cover;object-position:top;border-radius:20px;border:2px solid ${c.line};box-shadow:0 6px 14px rgba(7,18,29,${theme === "dark" ? 0.6 : 0.16})">`);
    await card.evaluate(() => document.querySelector("img")!.decode());
    const framed = join(tmp, `framed-${base}-${theme}.png`);
    await card.screenshot({ path: framed, omitBackground: true });
    await card.close();
    execFileSync("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", framed, "-pix_fmt", "yuva420p", "-quality", "82", join(OUT, productFile(base, theme))]);
    console.log(`wrote docs/assets/readme/${productFile(base, theme)}`);
  };
  const judge = await startJudge(0);
  for (const theme of ["light", "dark"] as const) {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2, colorScheme: theme, locale: "en-GB", reducedMotion: "reduce" });
    const page = await ctx.newPage();
    const cdp = await ctx.newCDPSession(page);
    await cdp.send("WebAuthn.enable");
    await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", ctap2Version: "ctap2_1", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
    await page.goto(`${judge.url}/home`, { waitUntil: "networkidle" });
    const at = (...states: string[]) => page.waitForFunction((x) => x.includes(document.querySelector<HTMLElement>("#demo")!.dataset.state!), states, { timeout: 60_000 });
    const shot = async (base: string) => { await page.waitForTimeout(2600); await page.evaluate(() => scrollTo(0, 0)); const png = join(tmp, `${base}-${theme}.png`); await page.screenshot({ path: png }); await save(png, base, theme); };
    await page.click("#d-go");
    await at("make", "nokey");
    await page.click("#d-go");
    await at("sign");
    await page.click("#d-go");
    await at("paid");
    await shot("home-signed");
    await page.click("#d-go");
    await at("refused");
    await shot("home-refused");
    await ctx.close();
  }
  judge.server.close();
  if (from) for (const x of PRODUCT) if (x.png) for (const theme of ["light", "dark"] as const) await save(join(from, `${x.png}-${theme}.png`), x.base, theme);
}

if (process.argv[1] && import.meta.url === new URL(`file://${resolve(process.argv[1])}`).href) await main();
