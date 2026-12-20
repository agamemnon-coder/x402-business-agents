// Purser OS Workstation's pictures, made with Playwright (Chromium):
//   --assets   the image's own files: the apps' icons and the icon theme (--icons), the top-bar mark and the companion's frames (SVG), the login
//              logo (PNG), and the wallpaper: four stills of the trust globe (src/ui/globe.ts), each with the day and
//              night as they fall at 00, 06, 12 and 18 UTC, cross-faded by GNOME through the day (3840 x 2400 JPEG, grain-dithered)
//   --icons    the "Purser" icon theme only (SVG text, no browser): every system app, the category tiles, the shell's icons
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
import { netScript } from "../../../src/ui/netGlobe.js";
import { termsHash, type Terms } from "../../../src/lib/terms.js";
import { markSvg, PALETTE } from "../../shell/src/brand.js";
import { createDesk } from "../src/desk.js";
import { promptView, type PromptRequest } from "../src/prompt.js";
import { createVault } from "../src/vault.js";
import { formatStatus, promptSegment } from "../src/cli.js";
import { dryRun } from "../src/releases.js";
import { appIcon, CATEGORY_TILES, categoryIcon, categoryIconName, GLYPHS, logoSvg, MOODS, petSvg, shellIcons, SYSTEM_ALIASES, SYSTEM_APPS, SYSTEM_ICONS, symbolicMark, systemIcon, THEME_INDEX } from "./icons.js";
import { sampleBackend } from "./sample.js";
import { pinnedApps } from "../rootfs/usr/share/gnome-shell/extensions/purser@purser.os/palette.js";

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
const svgUri = (svg: string) => `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
const RENDER_TAG = (what: string) => `<div style="position:absolute;right:18px;bottom:14px;z-index:99;font:600 11px ${FONT};letter-spacing:.12em;text-transform:uppercase;color:rgba(243,246,252,.55);background:rgba(5,7,13,.55);border:1px solid rgba(157,184,255,.25);padding:5px 10px;border-radius:999px">Render · ${what}</div>`;

// ---------------------------------------------------------------------------------------------------------------
// The "Purser" icon theme (dconf: icon-theme='Purser'): every app GNOME and Fedora can put in the grid as a Purser tile
// (branding/icons.ts SYSTEM_APPS, each alias too), the category tiles the image build falls back to, the shell's own
// icons; Adwaita for the rest. And the list of the ids the image build's check holds to (purser-nofedora-check).
function iconTheme(): void {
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
  for (const cls of Object.keys(GLYPHS)) writeFileSync(join(ICONS, `os.purser.${cls}.svg`), appIcon(cls));
  writeFileSync(join(ICONS, "purser-logo.svg"), logoSvg(128));
  iconTheme();
  writeFileSync(join(EXT, "purser-symbolic.svg"), symbolicMark());
  for (const m of MOODS) for (const f of ["a", "b"] as const) writeFileSync(join(EXT, `pet-${m}-${f}.svg`), petSvg(m, f));
  for (const f of ["a", "b"] as const) writeFileSync(join(EXT, `pet-off-${f}.svg`), petSvg("sleep", "a"));

  const ctx = await browser.newContext({ deviceScaleFactor: 2, viewport: { width: 900, height: 300 } });
  const p = await ctx.newPage();
  await p.setContent(`<html><body style="margin:0;background:transparent"><div id="a" style="display:inline-flex;align-items:center;gap:16px;padding:6px;font-family:${FONT};color:${PALETTE.ink}">${markSvg(48, "ll")}<div><div style="font-size:24px;font-weight:680;letter-spacing:-.01em">Purser OS</div><div style="font-size:11px;font-weight:600;letter-spacing:.3em;color:${PALETTE.faint}">WORKSTATION</div></div></div></body></html>`);
  await p.evaluate(() => document.fonts.ready);
  mkdirSync(join(ROOTFS, "usr/share/pixmaps"), { recursive: true });
  await p.locator("#a").screenshot({ path: join(ROOTFS, "usr/share/pixmaps/purser-login-logo.png"), omitBackground: true });
  await ctx.close();

  for (const [name, hour] of [["night", 0], ["dawn", 6], ["day", 12], ["dusk", 18]] as const) await wallpaper(browser, join(BG, `purser-globe-${name}.jpg`), Date.UTC(2026, 11, 4, hour, 0, 0));
  // The login and lock screens: the same ground as a horizon (the Earth rising from the foot, the network over it).
  await wallpaper(browser, join(BG, "purser-login.jpg"), Date.UTC(2026, 11, 4, 0, 0, 0), "horizon");
}

/** The wallpaper: the website's ground (src/ui/netGlobe.ts, "hero"): a dotted Earth turning at the right, bleeding off,
 *  the land bright and the sea faint, and over it Purser's network of parties (an agent, an invoice, a coin, a cloud, a
 *  bank, a shield, a key, a phone) with straight lines and packets of light running along them, a field of faint points
 *  and data streams across; soft blue and violet glows behind. 3840 x 2400 (drawn at 1920 x 1200, twice the pixels):
 *  sharp on a 4K panel. A fine grain on top dithers the gradients (the first ThinkPad showed banding in the old one).
 *  Four stills, each a different moment of the same motion (GNOME cross-fades them through the day). */
async function wallpaper(browser: Browser, file: string, at: number, placement: "hero" | "horizon" = "hero", size = { w: 1920, h: 1200 }): Promise<void> {
  const ctx = await browser.newContext({ deviceScaleFactor: 2, viewport: { width: size.w, height: size.h }, colorScheme: "dark" });
  const p = await ctx.newPage();
  await p.clock.install({ time: at });
  // Grain: a fixed pseudo-random pattern (the same every build), at the device's pixels, blended in at a few levels.
  const grain = `(function(){var c=document.getElementById('grain'),d=window.devicePixelRatio||1,W=${size.w}*d,H=${size.h}*d;c.width=W;c.height=H;var x=c.getContext('2d'),im=x.createImageData(W,H),a=im.data,s=7;for(var i=0;i<a.length;i+=4){s=(s*16807)%2147483647;var v=(s/2147483647)*255;a[i]=a[i+1]=a[i+2]=v;a[i+3]=12;}x.putImageData(im,0,0);})();`;
  await p.setContent(`<!doctype html><html><body style="margin:0;width:${size.w}px;height:${size.h}px;overflow:hidden;background:
    radial-gradient(1200px 900px at 78% 46%, rgba(110,168,255,.16), transparent 70%),
    radial-gradient(900px 700px at 12% 8%, rgba(139,147,255,.12), transparent 70%),
    radial-gradient(700px 500px at 4% 96%, rgba(52,211,153,.06), transparent 70%),
    linear-gradient(180deg,#05070d,#07101f 60%,#0a1428)">
    <canvas id="n" style="position:absolute;left:0;top:0;width:${size.w}px;height:${size.h}px"></canvas>
    <canvas id="grain" style="position:absolute;left:0;top:0;width:${size.w}px;height:${size.h}px;mix-blend-mode:overlay"></canvas>
    <script>${netScript({ selector: "#n", placement, intensity: 1.25 })}</script><script>${grain}</script></body></html>`);
  // Let the motion run to a different moment for each still (the packets along the lines, the Earth's turn).
  await p.clock.runFor(4000 + (at % 86_400_000) / 3600);
  await p.waitForTimeout(400);
  await p.screenshot({ path: file, type: "jpeg", quality: 90 });
  await ctx.close();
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
  const ctx = await browser.newContext({ deviceScaleFactor: 1, viewport: { width: W, height: H }, colorScheme: "dark", reducedMotion: "reduce" });
  await ctx.clock.setFixedTime(NOW);
  const p = await ctx.newPage();
  out["security-center"] = await appShot(p, s.port, "security");
  await p.setViewportSize({ width: 1180, height: 874 });
  out["window-security"] = await appShot(p, s.port, "security");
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
  const ctx2 = await browser.newContext({ deviceScaleFactor: 1, viewport: { width: W, height: H }, colorScheme: "dark" });
  await ctx2.clock.install({ time: NOW });
  const p2 = await ctx2.newPage();
  out.agents = await appShot(p2, s.port, "agents/defense", async (pg) => { await pg.waitForTimeout(1300); });
  await ctx2.close();
  // An auditor sees fewer apps and no buttons that change anything.
  const a = await serve("auditor");
  const ctx3 = await browser.newContext({ deviceScaleFactor: 1, viewport: { width: W, height: H }, colorScheme: "dark", reducedMotion: "reduce" });
  out["role-auditor"] = await appShot(await ctx3.newPage(), a.port, "audit");
  await ctx3.close(); a.close(); s.close();
  return out;
}

// ---------------------------------------------------------------------------------------------------------------
// Renders of what GNOME, GDM, Purser Terminal and the trusted prompt draw
const TOPBAR = (o: { pet: string; badge?: string; dark?: boolean; clock?: string; lock?: boolean }) => `
  <div style="position:absolute;left:0;right:0;top:0;height:34px;display:flex;align-items:center;justify-content:space-between;padding:0 10px;background:${o.lock ? "transparent" : "rgba(0,0,0,.92)"};color:#fff;font:600 14px ${FONT};z-index:20">
    <div style="display:flex;align-items:center;gap:8px">${o.lock ? "" : `<div style="height:24px;padding:0 12px;border-radius:10px;display:flex;align-items:center;gap:7px"><img src="${svgUri(symbolicMark().replace("#bebebe", "#6ea8ff"))}" width="16" height="16"><span style="font:800 14px ${FONT};letter-spacing:.02em">Purser</span></div>`}</div>
    <div style="position:absolute;left:50%;transform:translateX(-50%)">${o.clock ?? "Fri 4 Dec  14:08"}</div>
    <div style="display:flex;align-items:center;gap:6px">
      ${o.lock ? "" : `<div style="display:flex;align-items:center;gap:6px;padding:3px 10px;border-radius:999px;background:rgba(255,255,255,.14)"><img src="${svgUri(o.pet)}" width="20" height="20"><img src="${svgUri(symbolicMark().replace("#bebebe", "#ffffff"))}" width="16" height="16"><span style="width:8px;height:8px;border-radius:4px;background:${PALETTE.warn}"></span>${o.badge ? `<span style="font:700 10px ${FONT};color:#05070d;background:${PALETTE.warn};border-radius:8px;padding:1px 6px">${o.badge}</span>` : ""}</div>`}
      <div style="display:flex;align-items:center;gap:12px;padding:3px 12px;border-radius:999px">${SYS}</div>
    </div>
  </div>`;
const SYS = ["M5 12.5a10 10 0 0 1 14 0M8.5 16a5 5 0 0 1 7 0M12 19.5h.01", "M3 8h16v8H3zM21 11v2", "M12 3v8M6.4 6.4a8 8 0 1 0 11.2 0"].map((d) => `<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round"><path d="${d}"/></svg>`).join("");

function dock(): string {
  // The Purser bar (the extension's bar.js), where GNOME's dash was: a slim navy glass bar with a blue hairline; the Purser
  // mark (it opens the Purser launcher), the pins (dconf's favourites, Purser's own apps only: palette.js pinnedApps) as
  // their family tiles, a blue bar under a running app (wider under the focused one), a Purser tooltip, and the status
  // dots at the right (the guard, the vault, approvals; no clock).
  const favs = (/^favorite-apps=\[([^\]]*)\]/m.exec(readFileSync(join(ROOTFS, "etc/dconf/db/local.d/00-purser"), "utf8"))?.[1] ?? "").match(/'([^']+)'/g)?.map((x) => x.slice(1, -1)) ?? [];
  const state: Record<string, "run" | "focus"> = { "os.purser.SecurityCenter.desktop": "focus", "os.purser.Approvals.desktop": "run", "os.purser.Ask.desktop": "run" };
  const tile = (d: string, i: number) => {
    let svg: string;
    try { svg = readFileSync(join(ICONS, `${d.replace(/\.desktop$/, "")}.svg`), "utf8"); } catch { return ""; }
    const s = state[d], hover = d === "os.purser.Approvals.desktop";
    const tip = hover ? `<div style="position:absolute;left:50%;bottom:72px;transform:translateX(-50%);white-space:nowrap;padding:6px 12px;border-radius:10px;background:rgba(10,16,32,.96);border:1px solid rgba(110,168,255,.28);font:600 12.5px ${FONT};color:#f3f6fc">Approvals  ·  Super+${i + 1}</div>` : "";
    return `<div style="position:relative;width:52px;height:58px;border-radius:14px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:3px;${hover ? "background:rgba(110,168,255,.16)" : ""}"><img src="${svgUri(svg)}" width="44" height="44"><span style="height:3px;border-radius:2px;width:${s === "focus" ? 22 : 12}px;background:${s === "focus" ? "#6ea8ff" : s ? "rgba(110,168,255,.65)" : "transparent"}"></span>${tip}</div>`;
  };
  const sep = `<div style="width:1px;height:28px;background:rgba(157,184,255,.18);margin:0 4px"></div>`;
  const dot = (c: string) => `<span style="width:10px;height:10px;border-radius:5px;background:${c}"></span>`;
  const mark = `<div style="width:44px;height:44px;border-radius:14px;display:grid;place-items:center;background:rgba(110,168,255,.12)"><img src="${svgUri(symbolicMark().replace("#bebebe", "#6ea8ff"))}" width="22" height="22"></div>`;
  return `<div style="position:absolute;left:50%;bottom:12px;transform:translateX(-50%);display:flex;gap:6px;align-items:center;padding:6px 10px;border-radius:22px;background:rgba(10,16,32,.86);border:1px solid rgba(110,168,255,.22);box-shadow:0 14px 40px rgba(0,0,0,.5);z-index:15">${mark}${sep}<div style="display:flex;gap:4px">${pinnedApps(favs).map(tile).join("")}</div>${sep}<div style="display:flex;gap:8px;padding:0 6px">${dot(PALETTE.ok)}${dot(PALETTE.ok)}${dot(PALETTE.warn)}</div></div>`;
}

function windowFrame(png: Buffer, o: { x: number; y: number; w: number; h: number; title: string }): string {
  return `<div style="position:absolute;left:${o.x}px;top:${o.y}px;width:${o.w}px;height:${o.h}px;border-radius:14px;overflow:hidden;box-shadow:0 30px 80px rgba(0,0,0,.6),0 0 0 1px rgba(255,255,255,.08);background:#0a1020;z-index:10">
    <div style="height:46px;display:flex;align-items:center;justify-content:center;background:#141a2a;border-bottom:1px solid rgba(255,255,255,.06);position:relative;font:700 14px ${FONT};color:#f3f6fc">${o.title}
      <div style="position:absolute;right:12px;top:11px;display:flex;gap:8px">${["–", "▢", "✕"].map((c) => `<span style="width:24px;height:24px;border-radius:12px;background:rgba(255,255,255,.08);display:grid;place-items:center;font-size:11px;color:#cfd6e4">${c}</span>`).join("")}</div></div>
    <img src="data:image/png;base64,${png.toString("base64")}" style="display:block;width:${o.w}px;height:${o.h - 46}px;object-fit:cover;object-position:top left"></div>`;
}

async function shoot(browser: Browser, name: string, html: string): Promise<void> {
  const ctx = await browser.newContext({ deviceScaleFactor: 1, viewport: { width: W, height: H }, colorScheme: "dark", reducedMotion: "reduce" });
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
  const day = `data:image/jpeg;base64,${b64(join(BG, "purser-globe-day.jpg"))}`;
  const state = { at: new Date(NOW).toISOString(), guard: { state: "ok", incidents: 0, proposals: 0 }, vault: { state: "ready", pending: 0 }, n1: "authenticated", approvals: { waiting: 2 }, update: { due: false }, keys: { rotation_due: false } };

  // The desktop: GNOME with the wallpaper, the top bar (the companion, the mark, two approvals), the dash, the Security
  // Center in its window, the indicator's menu open and an approval notification.
  const menuRows = [["Guard", "No open incident", PALETTE.ok], ["Vault", "Ready, measured", PALETTE.ok], ["N1 link", "Authenticated", PALETTE.ok], ["Approvals waiting", "2", PALETTE.warn]];
  const menu = `<div style="position:absolute;right:150px;top:42px;width:340px;border-radius:18px;background:rgba(36,38,48,.97);border:1px solid rgba(255,255,255,.08);box-shadow:0 20px 60px rgba(0,0,0,.6);padding:10px;z-index:30;font:500 13.5px ${FONT};color:#f3f6fc">
    ${menuRows.map(([k, v, c]) => `<div style="display:flex;justify-content:space-between;padding:8px 12px"><span style="color:#a3aec4">${k}</span><span style="font-weight:650;color:${c}">${v}</span></div>`).join("")}
    <div style="padding:6px 12px 10px;color:#a3aec4;font-style:italic">2 approvals waiting.</div><div style="height:1px;background:rgba(255,255,255,.08);margin:4px 0"></div>
    ${["Open the Security Center", "Approvals (on the vault's screen)", "Agents hub", "Ask Purser"].map((t) => `<div style="padding:9px 12px;border-radius:10px">${t}</div>`).join("")}
    <div style="height:1px;background:rgba(255,255,255,.08);margin:4px 0"></div><div style="display:flex;justify-content:space-between;align-items:center;padding:9px 12px">Companion<span style="width:38px;height:22px;border-radius:11px;background:#3d6bff;position:relative"><span style="position:absolute;right:3px;top:3px;width:16px;height:16px;border-radius:8px;background:#fff"></span></span></div></div>`;
  const note = `<div style="position:absolute;left:760px;top:44px;width:400px;border-radius:16px;background:rgba(36,38,48,.97);border:1px solid rgba(255,255,255,.08);box-shadow:0 20px 60px rgba(0,0,0,.55);padding:14px 16px;display:flex;gap:12px;z-index:31;font-family:${FONT}">
    <img src="${svgUri(markSvg(36, "nt"))}" width="36" height="36"><div><div style="font:700 14px ${FONT}">Approval waiting</div><div style="font:500 13px ${FONT};color:#c4cbd8;margin-top:2px">2 waiting. Approve on the vault's own screen, with your security key.</div></div><div style="margin-left:auto;font:500 12px ${FONT};color:#8b95aa">now</div></div>`;
  await shoot(browser, "desktop", `<img src="${day}" style="position:absolute;inset:0;width:${W}px;height:${H}px;object-fit:cover">${TOPBAR({ pet: petSvg("note", "a", 40), badge: "2" })}${windowFrame(shots["window-security"]!, { x: 70, y: 96, w: 1180, h: 920, title: "Purser Security Center" })}${dock()}${menu}${note}${RENDER_TAG("Purser OS shell on GNOME")}`);

  // The login screen (GDM): the wallpaper blurred behind the user list, the Purser logo and banner.
  await shoot(browser, "login", `<img src="${day}" style="position:absolute;inset:-40px;width:${W + 80}px;height:${H + 80}px;object-fit:cover;filter:blur(28px) brightness(.55) saturate(1.1)">
    ${TOPBAR({ pet: "", lock: true, clock: "Fri 4 Dec  14:08" })}
    <div style="position:absolute;left:50%;top:330px;transform:translateX(-50%);display:flex;flex-direction:column;align-items:center;gap:18px">
      <div style="width:128px;height:128px;border-radius:64px;background:linear-gradient(135deg,#3d6bff,#34d399);display:grid;place-items:center;font:700 52px ${FONT};color:#fff;box-shadow:0 0 0 4px rgba(255,255,255,.15)">O</div>
      <div style="font:700 26px ${FONT}">Owner</div>
      <div style="width:320px;height:44px;border-radius:12px;background:rgba(255,255,255,.12);border:1px solid rgba(255,255,255,.18);display:flex;align-items:center;padding:0 14px;color:rgba(255,255,255,.6);font:500 15px ${FONT}">Password</div>
      <div style="max-width:560px;text-align:center;font:500 13px ${FONT};color:rgba(243,246,252,.7);padding:10px 16px;border-radius:12px;background:rgba(5,7,13,.45);border:1px solid rgba(157,184,255,.2)">Purser OS Workstation · approvals happen only on the vault screen · test money only</div>
    </div>
    <img src="data:image/png;base64,${b64(join(ROOTFS, "usr/share/pixmaps/purser-login-logo.png"))}" style="position:absolute;left:50%;bottom:46px;transform:translateX(-50%);height:60px">${RENDER_TAG("GDM with Purser's logo, banner and background")}`);

  // The lock screen: GNOME's clock over the blurred wallpaper; notifications hidden on the lock screen (dconf, locked).
  await shoot(browser, "lock", `<img src="${day}" style="position:absolute;inset:-40px;width:${W + 80}px;height:${H + 80}px;object-fit:cover;filter:blur(22px) brightness(.6)">
    ${TOPBAR({ pet: "", lock: true, clock: "" })}
    <div style="position:absolute;left:50%;top:250px;transform:translateX(-50%);text-align:center"><div style="font:300 120px ${FONT};letter-spacing:-.03em">14:08</div><div style="font:600 26px ${FONT};margin-top:-6px">Friday 4 December</div></div>
    <div style="position:absolute;left:50%;bottom:150px;transform:translateX(-50%);display:flex;align-items:center;gap:10px;font:500 15px ${FONT};color:rgba(243,246,252,.75)"><img src="${svgUri(markSvg(26, "lk"))}" width="26" height="26">Locked · the vault stays sealed to this boot · notifications hidden</div>
    <div style="position:absolute;left:50%;bottom:110px;transform:translateX(-50%);font:500 14px ${FONT};color:rgba(243,246,252,.55)">Click or press a key to unlock</div>${RENDER_TAG("GNOME lock screen with Purser's wallpaper")}`);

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
  await shoot(browser, "terminal", `<img src="${day}" style="position:absolute;inset:0;width:${W}px;height:${H}px;object-fit:cover;filter:brightness(.8)">${TOPBAR({ pet: petSvg("note", "a", 40), badge: "2" })}
    <div style="position:absolute;left:210px;top:110px;width:1500px;height:900px;border-radius:14px;overflow:hidden;background:#05070d;box-shadow:0 30px 90px rgba(0,0,0,.6),0 0 0 1px rgba(255,255,255,.08);z-index:10">
      <div style="height:46px;background:#0a1020;display:flex;align-items:center;justify-content:center;font:700 14px ${FONT};border-bottom:1px solid rgba(157,184,255,.1);position:relative">owner@purser: ~/Purser/Repository<div style="position:absolute;left:14px;top:9px;display:flex;gap:8px"><span style="padding:4px 12px;border-radius:8px;background:rgba(110,168,255,.15);font:600 12px ${FONT};color:#cfe0ff">purser</span><span style="padding:4px 12px;border-radius:8px;font:600 12px ${FONT};color:#8b95aa">toolbox</span></div></div>
      <pre style="margin:0;padding:22px 26px;font:15px/1.6 'JetBrains Mono','DejaVu Sans Mono',monospace;color:#f3f6fc;white-space:pre-wrap">${term}</pre></div>${dock()}${RENDER_TAG("Purser Terminal with the Purser palette")}`);
}

const want = process.argv.slice(2);
if (want.includes("--icons")) iconTheme();
if (want.includes("--assets") || want.includes("--screens")) {
  const browser = await chromium.launch({ args: ["--use-gl=swiftshader", "--enable-unsafe-swiftshader", "--font-render-hinting=none"] });
  try {
    if (want.includes("--assets")) await assets(browser);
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
