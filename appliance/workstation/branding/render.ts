// Purser OS Workstation's pictures, made with Playwright (Chromium):
//   --assets   the image's own files: the apps' icons and the icon theme (--icons), the top-bar mark and the companion's frames (SVG), the login
//              logo (PNG), and the pictures (--wallpaper)
//   --wallpaper the desktop's picture by day and by night, the login's, and GDM's logo (wallpaper.ts; 3840 x 2400 JPEG)
//   --icons    the icons only (SVG text, no browser): Purser's own apps, the "Purser" theme (every system app, the category
//              tiles, the shell's icons) and "Purser-Day", the same apps on light tiles
//   --screens  appliance/branding/screens/workstation-*.png at 1920 x 1200 (the X1 Carbon Gen 12's panel ratio):
//              the apps are the REAL pages, served by createDesk with the labelled sample backend (sample.ts); the
//              desktop, the login and lock screens, the terminal and the vault's trusted prompt are RENDERS (HTML of
//              what GNOME, GDM, Purser Terminal and purser-vault-prompt draw with these themes), each labelled "Render" in a
//              corner, because GNOME cannot run here. The prompt's content comes from the real vault (vault.ts) asking
//              for one of the sample approvals.
//
//   npx tsx appliance/workstation/branding/render.ts --assets --screens
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer as createTcp, type AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { chromium, type Browser, type Page } from "playwright";
import { ml_dsa65 } from "@noble/post-quantum/ml-dsa.js";
import { generateKeyPairSync } from "node:crypto";
import { termsHash, type Terms } from "../../../src/lib/terms.js";
import { PALETTE } from "../../shell/src/brand.js";
import { createDesk } from "../src/desk.js";
import { promptView, type PromptRequest } from "../src/prompt.js";
import { createVault } from "../src/vault.js";
import { formatStatus, promptSegment } from "../src/cli.js";
import { dryRun } from "../src/releases.js";
import { appIcon, CATEGORY_TILES, categoryIcon, categoryIconName, dayIcons, logoSvg, MOODS, petSvg, PURSER_APPS, shellIcons, SYSTEM_ALIASES, SYSTEM_APPS, SYSTEM_ICONS, symbolicMark, systemIcon, THEME_INDEX, THEME_INDEX_DAY } from "./icons.js";
import { sampleBackend } from "./sample.js";
import { desktop, dock, lock, login, topbar } from "./scenes.js";
import { wallpaper } from "./wallpaper.js";

const WS = join(import.meta.dirname, "..");
const ROOTFS = join(WS, "rootfs");
const SCREENS = join(WS, "..", "branding", "screens");
const EXT = join(ROOTFS, "usr/share/gnome-shell/extensions/purser@purser.os/icons");
const ICONS = join(ROOTFS, "usr/share/icons/hicolor/scalable/apps");
const BG = join(ROOTFS, "usr/share/backgrounds/purser");
const NOW = Date.parse("2026-12-04T14:08:00Z");
const W = 1920, H = 1200;
const FONT = "Inter, system-ui, sans-serif";

const b64 = (file: string) => readFileSync(file).toString("base64");
const RENDER_TAG = (what: string) => `<div style="position:absolute;right:18px;bottom:14px;z-index:99;font:600 11px ${FONT};letter-spacing:.12em;text-transform:uppercase;color:rgba(243,246,252,.55);background:rgba(5,7,13,.55);border:1px solid rgba(157,184,255,.25);padding:5px 10px;border-radius:999px">Render · ${what}</div>`;

// ---------------------------------------------------------------------------------------------------------------
// The "Purser" icon theme (dconf: icon-theme='Purser'): every app GNOME and Fedora can put in the grid as a Purser tile
// (branding/icons.ts SYSTEM_APPS, each alias too), the category tiles the image build falls back to, the shell's own
// icons; Adwaita for the rest. And the list of the ids the image build's check holds to (purser-nofedora-check).
function iconTheme(): void {
  mkdirSync(ICONS, { recursive: true });
  for (const cls of Object.keys(PURSER_APPS)) writeFileSync(join(ICONS, `os.purser.${cls}.svg`), appIcon(cls));
  const DAY = join(ROOTFS, "usr/share/icons/Purser-Day");
  mkdirSync(join(DAY, "scalable/apps"), { recursive: true });
  writeFileSync(join(DAY, "index.theme"), THEME_INDEX_DAY);
  for (const [name, svg] of Object.entries(dayIcons())) writeFileSync(join(DAY, "scalable/apps", `${name}.svg`), svg);
  const THEME = join(ROOTFS, "usr/share/icons/Purser");
  mkdirSync(join(THEME, "scalable/apps"), { recursive: true });
  writeFileSync(join(THEME, "index.theme"), THEME_INDEX);
  for (const name of Object.keys(SYSTEM_ICONS)) writeFileSync(join(THEME, "scalable/apps", `${name}.svg`), systemIcon(name));
  for (const [alias, name] of Object.entries(SYSTEM_ALIASES)) writeFileSync(join(THEME, "scalable/apps", `${alias}.svg`), systemIcon(name));
  for (const cat of Object.keys(CATEGORY_TILES)) writeFileSync(join(THEME, "scalable/apps", `${categoryIconName(cat)}.svg`), categoryIcon(cat));
  for (const [path, svg] of Object.entries(shellIcons())) { mkdirSync(dirname(join(THEME, path)), { recursive: true }); writeFileSync(join(THEME, path), svg); }
  writeFileSync(join(ROOTFS, "usr/share/purser/brand/system-icons.list"), `${SYSTEM_APPS.flatMap((a) => [a.id, ...(a.aliases ?? [])]).join("\n")}\n`);
}

// ---------------------------------------------------------------------------------------------------------------
// Assets
async function assets(browser: Browser): Promise<void> {
  mkdirSync(EXT, { recursive: true }); mkdirSync(ICONS, { recursive: true }); mkdirSync(BG, { recursive: true });
  writeFileSync(join(ICONS, "purser-logo.svg"), logoSvg(128));
  iconTheme();
  writeFileSync(join(EXT, "purser-symbolic.svg"), symbolicMark());
  for (const m of MOODS) for (const f of ["a", "b"] as const) writeFileSync(join(EXT, `pet-${m}-${f}.svg`), petSvg(m, f));
  for (const f of ["a", "b"] as const) writeFileSync(join(EXT, `pet-off-${f}.svg`), petSvg("sleep", "a"));

  await pictures(browser);
}
/** The desktop by day and by night, and the one ground of the login and lock screens (wallpaper.ts). */
async function pictures(browser: Browser): Promise<void> {
  // GDM's logo: the mark on its light tile (docs/assets/brand/purser-mark-dark.svg) and the name, in Mona Sans.
  const ctx = await browser.newContext({ deviceScaleFactor: 2, viewport: { width: 900, height: 300 } });
  const p = await ctx.newPage();
  await p.setContent(`<html><head><style>@font-face{font-family:"Mona Sans";src:url(data:font/woff2;base64,${b64(join(WS, "../../src/ui/mona-sans.woff2"))}) format("woff2");font-weight:200 900}</style></head><body style="margin:0;background:transparent"><div id="a" style="display:inline-flex;align-items:center;gap:14px;padding:6px;font:640 26px 'Mona Sans',sans-serif;letter-spacing:-.02em;color:#eef4f6"><img width="44" height="44" src="data:image/svg+xml;base64,${b64(join(WS, "../../docs/assets/brand/purser-mark-dark.svg"))}"><span>Purser <span style="font-weight:400;color:#a5b8c5">OS</span></span></div></body></html>`);
  await p.evaluate(() => document.fonts.ready);
  mkdirSync(join(ROOTFS, "usr/share/pixmaps"), { recursive: true });
  await p.locator("#a").screenshot({ path: join(ROOTFS, "usr/share/pixmaps/purser-login-logo.png"), omitBackground: true });
  await ctx.close();
  await wallpaper(browser, join(BG, "purser-globe-day.jpg"), "day", "desk");
  await wallpaper(browser, join(BG, "purser-globe-night.jpg"), "night", "desk");
  await wallpaper(browser, join(BG, "purser-login.jpg"), "night", "horizon");
}

// ---------------------------------------------------------------------------------------------------------------
// The apps, for real (sample backend)
async function serve(role: "operator" | "approver" | "auditor" = "operator", variant: "healthy" | "incident" = "healthy") {
  const probe = createTcp(); await new Promise<void>((r) => probe.listen(0, "127.0.0.1", r));
  const port = (probe.address() as AddressInfo).port; await new Promise<void>((r) => probe.close(() => r()));
  const server = createDesk({ uiDir: join(WS, "ui"), backend: sampleBackend(NOW, variant, role), port });
  await new Promise<void>((r) => server.listen(port, "127.0.0.1", r));
  return { port, close: () => server.close() };
}
async function appShot(p: Page, port: number, hash: string, then?: (p: Page) => Promise<void>): Promise<Buffer> {
  await p.goto(`http://127.0.0.1:${port}/#${hash}`);
  await p.waitForFunction(() => !!document.querySelector("#main")?.firstElementChild, null, { timeout: 15_000 });
  await p.waitForTimeout(900);
  if (then) await then(p);
  return p.screenshot();
}

async function apps(browser: Browser): Promise<Record<string, Buffer>> {
  const s = await serve();
  const out: Record<string, Buffer> = {};
  const ctx = await browser.newContext({ deviceScaleFactor: 1, viewport: { width: W, height: H }, timezoneId: "Europe/Amsterdam", colorScheme: "dark", reducedMotion: "reduce" });
  await ctx.clock.setFixedTime(NOW);
  const p = await ctx.newPage();
  out["security-center"] = await appShot(p, s.port, "security");
  await p.setViewportSize({ width: 1180, height: 874 });
  // The night scene's clock (scenes.ts) says 20:08, so its window is opened then: one time in one picture.
  await ctx.clock.setFixedTime(NOW + 5 * 3_600_000);
  out["window-security"] = await appShot(p, s.port, "security");
  await ctx.clock.setFixedTime(NOW);
  await p.emulateMedia({ colorScheme: "light", reducedMotion: "reduce" });
  out["window-security-day"] = await appShot(p, s.port, "security");
  await p.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await p.setViewportSize({ width: W, height: H });
  out["status-security"] = await appShot(p, s.port, "status");
  out["status-uptime"] = await appShot(p, s.port, "status/uptime");
  out.approvals = await appShot(p, s.port, "approvals");
  out.cloud = await appShot(p, s.port, "cloud");
  out.kb = await appShot(p, s.port, "kb/Vault.md");
  out.releases = await appShot(p, s.port, "releases");
  out.socials = await appShot(p, s.port, "socials");
  out["settings-claude"] = await appShot(p, s.port, "settings/claude");
  out["settings-signin"] = await appShot(p, s.port, "settings/signin");
  out.audit = await appShot(p, s.port, "audit");
  out.welcome = await appShot(p, s.port, "welcome");
  out.migrate = await appShot(p, s.port, "migrate");
  // Files over the sample home (sampleHome.ts): Documents, then Contracts, one file selected (its preview and details).
  out.files = await appShot(p, s.port, "files", async (pg) => {
    await pg.dblclick('.fx-row[title$="/Documents"]'); await pg.waitForSelector('.fx-row[title$="/Documents/Contracts"]');
    await pg.dblclick('.fx-row[title$="/Documents/Contracts"]'); await pg.waitForSelector('.fx-row[title$="Pilot contract (draft).md"]');
    await pg.click('.fx-row[title$="Pilot contract (draft).md"]'); await pg.waitForSelector(".fx-pane .fx-kv"); await pg.waitForTimeout(300);
  });
  // The Terminal launcher (terminal.js); workstation-terminal.png stays the Purser Terminal render below.
  out["terminal-app"] = await appShot(p, s.port, "terminal", async (pg) => { await pg.waitForSelector(".tm-progs .sk-cmd"); });
  // Agent HQ (hq.js): the office on the sample's board (sampleHq.ts), the Payer's panel open.
  out["hq"] = await appShot(p, s.port, "hq", async (pg) => { await pg.waitForSelector(".ahq-who"); await pg.getByRole("button", { name: /^Payer:/ }).click(); await pg.waitForTimeout(300); });
  out.ask = await appShot(p, s.port, "ask", async (pg) => {
    await pg.fill("textarea.ak-q", "What does my travel note say about the VPN?");
    await pg.click('[data-action="call.ask.send"]');
    await pg.waitForFunction(() => !!document.querySelector(".ak-turn .ak-meta")?.firstElementChild, null, { timeout: 15_000 });
    await pg.waitForTimeout(300);
  });
  out.palette = await appShot(p, s.port, "security", async (pg) => { await pg.keyboard.press("Control+k"); await pg.keyboard.type("rel"); await pg.waitForTimeout(300); });
  await ctx.close();
  // The agents hub with motion: the pulses along the running tasks' edges, caught mid-run.
  const ctx2 = await browser.newContext({ deviceScaleFactor: 1, viewport: { width: W, height: H }, timezoneId: "Europe/Amsterdam", colorScheme: "dark" });
  await ctx2.clock.install({ time: NOW });
  const p2 = await ctx2.newPage();
  out.agents = await appShot(p2, s.port, "agents/defense", async (pg) => { await pg.waitForTimeout(1300); });
  await ctx2.close();
  // An auditor sees fewer apps and no buttons that change anything.
  const a = await serve("auditor");
  const ctx3 = await browser.newContext({ deviceScaleFactor: 1, viewport: { width: W, height: H }, timezoneId: "Europe/Amsterdam", colorScheme: "dark", reducedMotion: "reduce" });
  out["role-auditor"] = await appShot(await ctx3.newPage(), a.port, "audit");
  await ctx3.close(); a.close(); s.close();
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Renders of what GNOME, GDM, Purser Terminal and the trusted prompt draw
async function shoot(browser: Browser, name: string, html: string): Promise<void> {
  const ctx = await browser.newContext({ deviceScaleFactor: 1, viewport: { width: W, height: H }, timezoneId: "Europe/Amsterdam", colorScheme: "dark", reducedMotion: "reduce" });
  const p = await ctx.newPage();
  await p.setContent(`<!doctype html><html><head><meta charset="utf-8"></head><body style="margin:0;width:${W}px;height:${H}px;position:relative;overflow:hidden;font-family:${FONT};-webkit-font-smoothing:antialiased;color:${PALETTE.ink}">${html}</body></html>`);
  await p.evaluate(() => document.fonts.ready);
  await p.waitForTimeout(300);
  await p.screenshot({ path: join(SCREENS, `workstation-${name}.png`) });
  await ctx.close();
}

/** The real vault, asked to approve one of the sample payments: the PromptRequest it sends to the trusted prompt. */
async function realPrompt(): Promise<PromptRequest> {
  const seed = new Uint8Array(32).fill(7);
  const key = generateKeyPairSync("ec", { namedCurve: "P-256" });
  let got: PromptRequest | null = null;
  const vault = createVault({
    config: { rp_id: "purser-cloud.example", origin: "https://purser-cloud.example", credential_id: "c2FtcGxlLXZhdWx0LWNyZWRlbnRpYWw", phrase: ["harbour", "lantern", "cedar"] },
    secretKey: ml_dsa65.keygen(seed).secretKey,
    touchKey: { rp_id: "purser-vault.local", credential_id: "c2FtcGxlLWtleS1jcmVkZW50aWFs", public_key_pem: key.publicKey.export({ type: "spki", format: "pem" }).toString() },
    prompt: async (r) => { got = r; return { request: r.request, decision: "refuse" }; },
    base: () => ({ measured: true, image: "9c41e0d27a55b3f1", n2: "authenticated" }),
    now: () => NOW,
  });
  const terms = { schema: "kit11.approval-terms/v1", kind: "supplier_payment", proposal_id: "P-2412-0031", expires_at: "2026-12-04T14:55:00Z", payee: "Demo Supplier GmbH", amount: "12400.00", currency: "EUR", iban_last4: "4417", invoice: "AP-1188", memo: "Tents and canopies (sample)" } as Terms;
  await vault.handle(JSON.stringify({ op: "approval.request", id: "render-0001", terms, expect_terms_sha256: termsHash(terms) }));
  await new Promise((r) => setTimeout(r, 50));
  if (!got) throw new Error("the vault did not ask the prompt");
  return got;
}

/* eslint-disable no-control-regex -- terminal colours */
function ansiToHtml(s: string): string {
  const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  let out = "", open = 0;
  for (const part of s.split(/(\x1b\[[0-9;]*m)/)) {
    const m = /^\x1b\[([0-9;]*)m$/.exec(part);
    if (!m) { out += esc(part); continue; }
    const c = m[1]!;
    if (c === "0") { out += "</span>".repeat(open); open = 0; }
    else if (c === "1") { out += `<span style="font-weight:700">`; open++; }
    else { const rgb = /^38;2;(\d+);(\d+);(\d+)$/.exec(c); if (rgb) { out += `<span style="color:rgb(${rgb[1]},${rgb[2]},${rgb[3]})">`; open++; } }
  }
  return out + "</span>".repeat(open);
}
/* eslint-enable no-control-regex */

async function renders(browser: Browser, shots: Record<string, Buffer>): Promise<void> {
  const night = `data:image/jpeg;base64,${b64(join(BG, "purser-globe-night.jpg"))}`;
  const state = { at: new Date(NOW).toISOString(), guard: { state: "ok", incidents: 0, proposals: 0 }, vault: { state: "ready", pending: 0 }, n1: "authenticated", approvals: { waiting: 2 }, update: { state: "staged", due: true, version: "45.212" }, keys: { rotation_due: false } };

  // The desktop by day and by night, the login and the lock screen (scenes.ts), in the values of the shell's own stylesheets.
  for (const look of ["day", "night"] as const) await shoot(browser, look === "night" ? "desktop" : "desktop-day", desktop(look, shots[look === "night" ? "window-security" : "window-security-day"]!, "Purser Security Center"));
  await shoot(browser, "login", login());
  await shoot(browser, "lock", lock());

  // The trusted prompt on VT 9: what purser-vault-prompt draws for the real vault's request (its own CSS, as a page).
  const pr = await realPrompt();
  const v = promptView(pr);
  const rows = v.rows.map(([k, val]) => `<div style="display:contents"><div style="color:#a3aec4;font-size:17px">${k}</div><div style="font-size:19px;font-weight:600">${val}</div></div>`).join("");
  await shoot(browser, "approval", `<div style="position:absolute;inset:0;background:linear-gradient(180deg,#05070d,#0a1020)"></div>
    <div style="position:absolute;left:28px;top:22px;display:flex;align-items:center;gap:10px;font:600 12px JetBrains Mono,monospace;letter-spacing:.2em;color:#8b95aa"><span style="width:9px;height:9px;border-radius:5px;background:#34d399;box-shadow:0 0 12px #34d399"></span>VT 9 · PURSER VAULT · A SESSION OF ITS OWN</div>
    <div style="position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:900px;padding:38px 46px;border-radius:26px;background:rgba(15,23,41,.94);border:1px solid rgba(157,184,255,.24);box-shadow:0 40px 100px rgba(0,0,0,.6)">
      <div style="font:600 12px JetBrains Mono,monospace;letter-spacing:.3em;color:#8b95aa">PURSER VAULT · TRUSTED SCREEN</div>
      <div style="font:700 34px ${FONT};margin-top:12px">${v.title}</div>
      <div style="margin-top:12px;display:inline-flex;align-items:center;gap:12px;padding:10px 16px;border-radius:14px;background:rgba(52,211,153,.08);border:1px solid rgba(52,211,153,.35)"><span style="font:600 13px ${FONT};color:#a3aec4">Your words</span><span style="font:700 24px ${FONT};color:#34d399;letter-spacing:.02em">${v.phrase}</span></div>
      <div style="display:grid;grid-template-columns:150px 1fr;gap:10px 20px;margin-top:22px">${rows}</div>
      <div style="margin-top:22px;font:500 15px ${FONT};color:#a3aec4">Terms SHA-256, computed by the vault from the exact terms</div>
      <div style="margin-top:6px;font:500 19px JetBrains Mono,monospace;color:#a8c6ff;line-height:1.5">${v.hash.join("<br>")}</div>
      <div style="margin-top:24px;display:flex;align-items:center;gap:14px;padding:14px 18px;border-radius:14px;background:rgba(245,181,68,.08);border:1px solid rgba(245,181,68,.35);font:600 17px ${FONT};color:#f5b544"><svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="#f5b544" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M15 7a4 4 0 1 1-3.9 5H3v3h3v3h3v-3h2.1A4 4 0 0 1 15 7z"/></svg>${v.touch}</div>
    </div>${RENDER_TAG("purser-vault-prompt on VT 9, the real vault's request")}`);

  // The terminal: Purser Terminal (purser-terminal, VTE) with the Purser palette, the prompt's segment, `purser status` and a release dry run.
  const seg = ansiToHtml(promptSegment(state, NOW, true));
  const status = ansiToHtml(formatStatus(state, NOW, true));
  const view = { releases: [{ tag: "v1.7.0", name: "", published: null, prerelease: false, draft: false, url: "", notes: "" }], tags: [{ name: "v1.8.0", sha: "635359b2".padEnd(40, "0") }], ci: [{ workflow: "CI", state: "success" as const, sha: "635359b", at: "", url: "" }] };
  const dr = dryRun("v1.8.0", view, { sdk: "1.8.0", mcp: "1.7.0" });
  const green = (t: string) => `<span style="color:#34d399">${t}</span>`, red = (t: string) => `<span style="color:#f87171">${t}</span>`, dim = (t: string) => `<span style="color:#8b95aa">${t}</span>`;
  const ps = (cwd: string, branch: string) => `<span style="color:#8b95aa">owner@purser</span> ${seg} <span style="color:#a8c6ff"> ${branch}</span> <b>${cwd}</b>\n<span style="color:#6ea8ff">❯</span> `;
  const term = `${ps("~/Purser/Repository", "purser-os-workstation")}purser status\n${status}\n\n${ps("~/Purser/Repository", "purser-os-workstation")}purser release --dry-run v1.8.0\n${dr.checks.map((c) => `${c.ok ? green("✓") : red("✗")} ${c.name.padEnd(32)} ${dim(c.detail)}`).join("\n")}\n\n${ps("~/Purser/Repository", "purser-os-workstation")}purser kb vault\n<span style="color:#6ea8ff">Vault.md</span>  Vault\n  ${dim("The Purser Vault is a Firecracker microVM on this laptop with the CFO's ML-DSA-65 passkey and notary N2…")}\n<span style="color:#6ea8ff">Decisions/ADR-007 Vault on the laptop.md</span>  ADR-007: the vault on the laptop, behind a VM boundary\n\n${ps("~/Purser/Repository", "purser-os-workstation")}<span style="background:#6ea8ff;color:#05070d"> </span>`;
  await shoot(browser, "terminal", `<img src="${night}" style="position:absolute;inset:0;width:${W}px;height:${H}px;object-fit:cover;filter:brightness(.8)">${topbar("night")}
    <div style="position:absolute;left:210px;top:110px;width:1500px;height:900px;border-radius:14px;overflow:hidden;background:#05070d;box-shadow:0 30px 90px rgba(0,0,0,.6),0 0 0 1px rgba(255,255,255,.08);z-index:10">
      <div style="height:46px;background:#0a1020;display:flex;align-items:center;justify-content:center;font:700 14px ${FONT};border-bottom:1px solid rgba(157,184,255,.1);position:relative">owner@purser: ~/Purser/Repository<div style="position:absolute;left:14px;top:9px;display:flex;gap:8px"><span style="padding:4px 12px;border-radius:8px;background:rgba(110,168,255,.15);font:600 12px ${FONT};color:#cfe0ff">purser</span><span style="padding:4px 12px;border-radius:8px;font:600 12px ${FONT};color:#8b95aa">toolbox</span></div></div>
      <pre style="margin:0;padding:22px 26px;font:15px/1.6 'JetBrains Mono','DejaVu Sans Mono',monospace;color:#f3f6fc;white-space:pre-wrap">${term}</pre></div>${dock("night")}${RENDER_TAG("Purser Terminal with the Purser palette")}`);
}

const want = process.argv.slice(2);
if (want.includes("--icons")) iconTheme();
if (["--assets", "--screens", "--wallpaper"].some((x) => want.includes(x))) {
  const browser = await chromium.launch({ ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ["--use-gl=swiftshader", "--enable-unsafe-swiftshader", "--font-render-hinting=none"] });
  try {
    if (want.includes("--assets")) await assets(browser);
    else if (want.includes("--wallpaper")) await pictures(browser);
    if (want.includes("--screens")) {
      mkdirSync(SCREENS, { recursive: true });
      const shots = await apps(browser);
      for (const [k, buf] of Object.entries(shots)) if (!k.startsWith("window-")) writeFileSync(join(SCREENS, `workstation-${k}.png`), buf);
      await renders(browser, shots);
    }
  } finally {
    await browser.close();
  }
}
