// Purser OS's pictures, made with Playwright (Chromium; the shell's Home with WebGL through SwiftShader):
//   --assets   the Plymouth theme's images, at twice 1920 x 1200 (purser.script scales them to the screen once):
//              appliance/mkosi.extra/usr/share/plymouth/themes/purser/*.png
//   --screens  1920 x 1200 (the X1 Carbon Gen 12's panel ratio), dark: the boot splash and the disk PIN prompt (the
//              theme's own images, placed exactly as purser.script places them at that size), Home and Settings (the
//              real shell, served by createShell with the labelled sample backend): appliance/branding/screens/*.png
//
//   npx tsx appliance/branding/render.ts --assets --screens
//
// PURSER_SCREENS_DIR=<dir> puts the screens somewhere else than in the repository; PURSER_SCREENS names which ones
// (boot-splash.png, pin-prompt.png, pin-retry.png, recovery.png, shutdown.png, home.png, ...).
//
// The boot's look is the workstation's own by night (24 Dec 2026): flat ink, one teal, Mona Sans, 12 px corners, red
// only where something was refused. No glow, no glass, no capsules, no gradient. Text the script draws itself (the boot
// code, a prompt's own words) is Inter: the one font the initrd carries.
//
// The splash's units: one unit is one CSS pixel of the pages below, two pixels of the PNG (deviceScaleFactor 2) and
// 2k pixels on the screen (purser.script's k = H / 2400).
import { mkdirSync, readFileSync } from "node:fs";
import { createServer as createTcp, type AddressInfo, type Server } from "node:net";
import { join } from "node:path";
import { chromium, type Browser } from "playwright";
import { FEATHER, SHIELD } from "../shell/src/brand.js";
import { createShell } from "../shell/src/server.js";
import { sampleBackend, type Variant } from "./sample.js";

const ROOT = join(import.meta.dirname, "..", "..");
const THEME = join(ROOT, "appliance/mkosi.extra/usr/share/plymouth/themes/purser");
const SCREENS = process.env.PURSER_SCREENS_DIR ?? join(ROOT, "appliance/branding/screens");
const MONA = readFileSync(join(ROOT, "src/ui/mona-sans.woff2")).toString("base64");
/** The night of the workstation's look (rootfs/usr/share/gnome-shell/extensions/purser@purser.os/stylesheet.css). */
const NIGHT = { ground: "#07121d", card: "#0c1b29", field: "#07121d", ink: "#eef4f6", muted: "#a5b8c5", line: "rgba(165,184,197,.24)", teal: "#3fd0bf", red: "#ff7a52" } as const;

/** The layout purser.script uses, in units (see above). render.ts's --screens places the images with the same. */
const SPLASH = {
  cySplash: 0.42, cyPrompt: 0.24, ringR: 92, wordDy: 160, statusDy: 96,
  panelY: 0.60, fieldDy: 256, detailDy: 180, bulletStep: 18, trail: 14, trailDt: 0.022, lap: 2.8,
} as const;

const page = (body: string, css = "") => `<!doctype html><html><head><meta charset="utf-8"><style>
@font-face{font-family:"Mona Sans";src:url(data:font/woff2;base64,${MONA}) format("woff2");font-weight:200 900;font-stretch:75% 125%}
html,body{margin:0;background:transparent;font-family:"Mona Sans",Inter,sans-serif;-webkit-font-smoothing:antialiased;color:${NIGHT.ink}}
#a{display:inline-block}${css}</style></head><body>${body}</body></html>`;

/** Lucide-style icons (24 x 24, 1.75 px strokes), the shield from the Purser Security mark. */
const icon = (inner: string, size = 22, stroke = 1.75) =>
  `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round">${inner}</svg>`;
const I = {
  shieldLock: `<path d="${SHIELD}"/><rect x="9" y="11" width="6" height="5" rx="1.2"/><path d="M10.3 11V9.6a1.7 1.7 0 0 1 3.4 0V11"/>`,
  shieldAlert: `<path d="${SHIELD}"/><path d="M12 8.5v4"/><path d="M12 15.8h.01"/>`,
  shieldCheck: `<path d="${SHIELD}"/><path d="m9 12 2 2 4-4"/>`,
  shieldX: `<path d="${SHIELD}"/><path d="m14.5 9.5-5 5"/><path d="m9.5 9.5 5 5"/>`,
  lockRetry: `<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.5-1.9"/><path d="M12 15v2"/>`,
  key: `<path d="M15 7a4 4 0 1 1-3.9 5H3v3h3v3h3v-3h2.1A4 4 0 0 1 15 7z"/><circle cx="15.5" cy="10.5" r=".6"/>`,
  chip: `<rect x="5" y="5" width="14" height="14" rx="2.5"/><rect x="9" y="9" width="6" height="6" rx="1"/><path d="M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3"/>`,
  unlock: `<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.8-1.2"/><path d="m9.5 16 1.8 1.8 3.4-3.4"/>`,
  clock: `<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>`,
  undo: `<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>`,
  badge: `<path d="M3.85 8.62a4 4 0 0 1 4.78-4.77 4 4 0 0 1 6.74 0 4 4 0 0 1 4.78 4.78 4 4 0 0 1 0 6.74 4 4 0 0 1-4.77 4.78 4 4 0 0 1-6.75 0 4 4 0 0 1-4.78-4.77 4 4 0 0 1 0-6.76Z"/><path d="m9 12 2 2 4-4"/>`,
  power: `<path d="M12 3v9"/><path d="M18.4 6.6a9 9 0 1 1-12.77.04"/>`,
  restart: `<path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/>`,
};

/** A state: one line of words by its icon, Dutch above and English below. Teal for what went well or is under way, red for a refusal. */
const state = (color: string, glyph: string, nl: string, en: string) => page(
  `<div id="a"><div class="p"><span class="i">${icon(glyph, 24, 1.75)}</span><span class="t"><span class="nl">${nl}</span><span class="en">${en}</span></span></div></div>`,
  `.p{display:flex;align-items:center;gap:14px;padding:12px 16px;white-space:nowrap}
   .i{display:flex;color:${color}}
   .t{display:flex;flex-direction:column;gap:4px;line-height:1.2}
   .nl{font-size:16px;font-weight:600;color:${color === NIGHT.red ? NIGHT.red : NIGHT.ink}}.en{font-size:13.5px;font-weight:450;color:${NIGHT.muted}}`);

/**
 * The prompt panel: 800 x 372 inside a 48 px margin (896 x 468 units). The field's middle is 256 units below the
 * image's top (purser.script FIELD_DY), a generic prompt's own words 180 (DETAIL_DY); the field holds the 32 dots
 * purser.script shows at most, 18 units apart.
 */
const panel = (o: { accent: string; icon: string; nl: string; en: string; hint: string; facts?: string; detail?: boolean }) => page(
  `<div id="a"><div class="pn"><div class="ic">${icon(o.icon, 32, 1.6)}</div><div class="nl">${o.nl}</div><div class="en">${o.en}</div>` +
  `${o.facts ? `<div class="c">${o.facts}</div>` : ""}<div class="f"></div><div class="h">${o.hint.split("<br>").map((l) => `<div>${l}</div>`).join("")}</div></div></div>`,
  `#a{padding:48px}
   .pn{position:relative;width:800px;height:372px;border-radius:12px;background:${NIGHT.card};box-shadow:inset 0 0 0 1px ${NIGHT.line}}
   .ic{position:absolute;left:92px;top:42px;color:${o.accent}}
   .nl{position:absolute;left:140px;top:34px;right:40px;font-size:25px;font-weight:650;letter-spacing:-.012em;line-height:1.2}
   .en{position:absolute;left:140px;top:68px;right:40px;font-size:16px;font-weight:450;color:${NIGHT.muted};line-height:1.3}
   .c{position:absolute;left:92px;top:${o.detail ? 116 : 128}px;font-size:13.5px;font-weight:500;color:${NIGHT.muted}}
   .f{position:absolute;left:92px;width:616px;top:176px;height:64px;box-sizing:border-box;border-radius:12px;background:${NIGHT.field};border:2px solid ${o.accent}}
   .h{position:absolute;left:92px;width:616px;top:264px;font-size:13.5px;line-height:1.45;color:${NIGHT.muted};text-wrap:pretty}
   .h div+div{margin-top:6px}`);

const { teal: TEAL, red: RED, muted: MUTED } = NIGHT;
const ASSETS: Record<string, string> = {
  // The orbit round the mark: one hairline.
  "ring.png": page(`<div id="a"><svg width="200" height="200" viewBox="0 0 200 200" style="display:block"><circle cx="100" cy="100" r="${SPLASH.ringR}" fill="none" stroke="${NIGHT.line}" stroke-width="1.5"/></svg></div>`),
  // The point that runs round it, and the smaller one the script repeats behind it, fainter each time: a short teal arc.
  "comet.png": page(`<div id="a"><div style="padding:4px"><div style="width:8px;height:8px;border-radius:50%;background:${TEAL}"></div></div></div>`),
  "trail.png": page(`<div id="a"><div style="padding:4px"><div style="width:6px;height:6px;border-radius:50%;background:${TEAL}"></div></div></div>`),
  // Purser's mark as docs/assets/brand/purser-mark-dark.svg draws it: the feather in ink on a light tile.
  "mark.png": page(`<div id="a" style="padding:8px"><svg viewBox="0 0 30 30" width="96" height="96" style="display:block"><rect width="30" height="30" rx="9" fill="${NIGHT.ink}"/><g transform="translate(7 7) scale(0.6666667)" fill="none" stroke="#0b1c2c" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${FEATHER.map((d) => `<path d="${d}"/>`).join("")}</g></svg></div>`),
  "bullet.png": page(`<div id="a"><div style="width:20px;height:20px;display:grid;place-items:center"><div style="width:10px;height:10px;border-radius:50%;background:${NIGHT.ink}"></div></div></div>`),
  "wordmark.png": page(`<div id="a"><div style="width:480px;text-align:center;padding:12px 0;font-size:34px;font-weight:650;letter-spacing:-.02em;line-height:1.2">Purser <span style="font-weight:400;color:${NIGHT.muted}">OS</span></div></div>`),
  "panel-pin.png": panel({ accent: TEAL, icon: I.shieldLock, nl: "Voer de schijf-PIN in", en: "Enter the disk PIN", facts: "TPM 2.0 + PIN · LUKS2 · PCR 11 policy, signed", hint: "De TPM opent de schijf alleen op deze machine, in een opstart die de eigenaar heeft ondertekend, met deze PIN.<br>The TPM opens the disk only on this machine, in a boot the owner signed, with this PIN." }),
  "panel-retry.png": panel({ accent: RED, icon: I.lockRetry, nl: "Verkeerde PIN: probeer het opnieuw", en: "Wrong PIN: try again", facts: "TPM 2.0 + PIN · Dictionary-attack lockout", hint: "Elke foute poging telt in de TPM; na te veel blokkeert hij een tijd.<br>Each wrong try counts in the TPM; after too many it locks for a while." }),
  "panel-token.png": panel({ accent: TEAL, icon: I.key, nl: "Voer de PIN in (TPM of beveiligingssleutel)", en: "Enter the PIN (TPM or security key)", facts: "TPM 2.0 + PIN · FIDO2 + PIN · LUKS2", hint: "Met een FIDO2-sleutel: raak hem aan als hij knippert.<br>With a FIDO2 key: touch it when it blinks." }),
  "panel-recovery.png": panel({ accent: RED, icon: I.shieldAlert, nl: "De TPM opent de schijf niet: herstelsleutel nodig", en: "The TPM did not open the disk: recovery key needed", facts: "Recovery key · Split 2 of 3 (KEYS.md)", hint: "De opstartketen is veranderd (Secure Boot, firmware, een niet-ondertekende image). Typ de herstelsleutel; meld het.<br>The boot chain changed (Secure Boot, firmware, an unsigned image). Type the recovery key; report it." }),
  "panel-passphrase.png": panel({ accent: TEAL, icon: I.shieldLock, nl: "Voer het schijfwachtwoord in", en: "Enter the disk passphrase", facts: "LUKS2 · AES-XTS", hint: "Het wachtwoord dat u bij de installatie koos. Later neemt de TPM met een PIN dit over.<br>The passphrase you chose at install; the TPM with a PIN takes over later." }),
  "panel-generic.png": panel({ accent: TEAL, icon: I.shieldLock, nl: "Invoer gevraagd", en: "Input requested", detail: true, hint: "Purser OS vraagt dit tijdens het opstarten.<br>Purser OS asks for this while it starts." }),
  "msg-tpm-unseal.png": state(MUTED, I.chip, "De TPM controleert de PIN", "The TPM is checking the PIN"),
  "msg-tpm-ok.png": state(TEAL, I.unlock, "Schijf geopend door de TPM", "Disk unlocked by the TPM"),
  "msg-integrity-ok.png": state(TEAL, I.shieldCheck, "Opstartketen geverifieerd", "Boot chain verified"),
  "msg-integrity-fail.png": state(RED, I.shieldX, "Platformcontrole mislukt: deze versie wordt niet goedgekeurd", "Platform check failed: this version is not approved"),
  "msg-update-trial.png": state(TEAL, I.clock, "Nieuwe versie op proef", "New version on trial"),
  "msg-update-fallback.png": state(TEAL, I.undo, "Terug naar de vorige versie", "Fell back to the previous version"),
  "msg-update-blessed.png": state(TEAL, I.badge, "Update goedgekeurd", "Update approved"),
  "msg-shutdown.png": state(MUTED, I.power, "Bezig met afsluiten", "Shutting down"),
  "msg-reboot.png": state(MUTED, I.restart, "Bezig met herstarten", "Restarting"),
};

async function assets(browser: Browser): Promise<void> {
  const ctx = await browser.newContext({ deviceScaleFactor: 2, viewport: { width: 1200, height: 900 } });
  const p = await ctx.newPage();
  for (const [name, html] of Object.entries(ASSETS)) {
    await p.setContent(html);
    await p.evaluate(() => document.fonts.ready);
    await p.locator("#a").screenshot({ path: join(THEME, name), omitBackground: true });
  }
  await ctx.close();
}

/** The splash at 1920 x 1200, from the theme's own images placed as purser.script places them (k = 1200 / 2400). */
async function splash(browser: Browser, file: string, o: { panel?: string; status?: string }): Promise<void> {
  const ctx = await browser.newContext({ deviceScaleFactor: 1, viewport: { width: 1920, height: 1200 } });
  const p = await ctx.newPage();
  const img = (name: string) => `data:image/png;base64,${readFileSync(join(THEME, name)).toString("base64")}`;
  const W = 1920, H = 1200, k = 0.5, u = 2 * k, cx = W / 2, cy = H * (o.panel ? SPLASH.cyPrompt : SPLASH.cySplash);
  const at = (name: string, x: number, y: number, f = k, opacity = 1) => `<img src="${img(name)}" style="position:absolute;left:${x}px;top:${y}px;transform:translate(-50%,-50%) scale(${f});transform-origin:center;opacity:${opacity}">`;
  const lap = (t: number) => { const q = (t * 2 * Math.PI) / SPLASH.lap; return q + 0.32 * Math.sin(q); };
  const t = 0.62, r = SPLASH.ringR * u, onRing = (a: number) => [cx + r * Math.sin(a), cy - r * Math.cos(a)] as const;
  const trail = Array.from({ length: SPLASH.trail }, (_, i) => { const [x, y] = onRing(lap(t - (i + 1) * SPLASH.trailDt)); return at("trail.png", x, y, k, 1 - (i + 1) / (SPLASH.trail + 1)); }).join("");
  const [hx, hy] = onRing(lap(t));
  const py = H * SPLASH.panelY, top = py - (468 * k * 2) / 2, bullets = 6;
  const html = `<!doctype html><html><body style="margin:0;width:${W}px;height:${H}px;position:relative;overflow:hidden;background:${NIGHT.ground}">
    ${at("ring.png", cx, cy)}${trail}${at("comet.png", hx, hy)}${at("mark.png", cx, cy)}
    ${o.panel ? at(o.panel, cx, py) + Array.from({ length: bullets }, (_, i) => at("bullet.png", cx - ((bullets - 1) * SPLASH.bulletStep * u) / 2 + i * SPLASH.bulletStep * u, top + SPLASH.fieldDy * u)).join("") : at("wordmark.png", cx, cy + SPLASH.wordDy * u)}
    ${o.status ? at(o.status, cx, H - SPLASH.statusDy * u) : ""}
  </body></html>`;
  await p.setContent(html);
  await p.waitForLoadState("load");
  await p.screenshot({ path: join(SCREENS, file) });
  await ctx.close();
}
const SPLASHES = {
    "boot-splash.png": { status: "msg-integrity-ok.png" }, "pin-prompt.png": { panel: "panel-pin.png" }, "pin-retry.png": { panel: "panel-retry.png" },
    "recovery.png": { panel: "panel-recovery.png" }, "shutdown.png": { status: "msg-shutdown.png" }, "check-failed.png": { status: "msg-integrity-fail.png" },
} as const;

async function shell(browser: Browser): Promise<void> {
  const servers: Server[] = [];
  /** The real shell on a free port with a sample backend (the shell checks its Host header against its own port). */
  const serve = async (variant: Variant) => {
    const probe = createTcp(); await new Promise<void>((r) => probe.listen(0, "127.0.0.1", r));
    const port = (probe.address() as AddressInfo).port; await new Promise<void>((r) => probe.close(() => r()));
    const server = createShell({ uiDir: join(ROOT, "appliance/shell/ui"), backend: sampleBackend(Date.now(), variant), port });
    await new Promise<void>((r) => server.listen(port, "127.0.0.1", r));
    servers.push(server);
    return port;
  };
  const ports = { healthy: await serve("healthy"), degraded: await serve("degraded"), offline: await serve("offline") };
  const ctx = await browser.newContext({ deviceScaleFactor: 1, viewport: { width: 1920, height: 1200 }, colorScheme: "dark", reducedMotion: "reduce" });
  const p = await ctx.newPage();
  let extra = "";
  const shot = async (variant: Variant, hash: string, file: string, lang = "en", then?: () => Promise<void>) => {
    await p.goto(`http://127.0.0.1:${ports[variant]}/?lang=${lang}${extra}${hash}`);
    await p.waitForSelector(`body[data-ready="${hash.split("/")[1]}"]`);
    await p.evaluate(() => document.fonts.ready);
    // Home: wait for the WebGL globe's first frame (SwiftShader is slow), or the 2D globe's.
    if (hash === "#/home") await p.waitForFunction(() => !!document.querySelector("canvas.g3d") || !!document.querySelector("canvas#globe"), null, { timeout: 120_000 });
    await p.waitForTimeout(hash === "#/home" ? 2500 : 700);
    if (then) await then();
    await p.screenshot({ path: join(SCREENS, file), timeout: 180_000 });
  };
  const only = process.env.PURSER_SCREENS?.split(",");
  const want = (f: string) => !only || only.includes(f);
  const S = async (...a: Parameters<typeof shot>) => { if (want(a[2])) { await shot(...a); console.log(a[2]); } };
  await S("healthy", "#/home", "home.png");
  await S("healthy", "#/home", "home-nl.png", "nl");
  await S("degraded", "#/home", "home-degraded.png");
  await S("offline", "#/home", "home-offline.png");
  extra = "&gl=0"; await S("healthy", "#/home", "home-2d-fallback.png"); extra = "";
  await S("healthy", "#/home", "home-widgets.png", "en", async () => {
    await p.locator(".whead .btn", { hasText: "Customize" }).click();
    await p.waitForSelector(".widgets.customizing");
    await p.evaluate(() => document.getElementById("main")!.scrollTo(0, 650));
    await p.waitForTimeout(800);
  });
  await S("healthy", "#/guard", "guard.png");
  await S("healthy", "#/defense", "defense.png");
  await S("healthy", "#/ask", "ask.png");
  await S("healthy", "#/repo", "repository.png");
  await S("degraded", "#/fleet", "fleet.png");
  await S("healthy", "#/admin", "admin.png");
  await S("degraded", "#/updates", "updates-refused.png");
  await S("healthy", "#/settings/claude", "settings-claude.png");
  await S("healthy", "#/settings/integrations", "settings-integrations.png");
  await S("healthy", "#/settings/lock", "settings.png", "nl");
  await S("healthy", "#/settings/network", "settings-network.png");
  await S("degraded", "#/settings/selftest", "settings-selftest.png", "en", async () => {
    await p.locator(".btn.primary", { hasText: "Run self-test" }).click();
    await p.waitForSelector(".verdict");
  });
  await S("healthy", "#/updates", "updates.png");
  await S("healthy", "#/settings/lock", "settings-confirm.png", "en", async () => {
    await p.locator(".seg button", { hasText: "15 min" }).click();
    await p.waitForSelector(".modal");
    await p.locator(".modal .pin").fill("12345678");
    await p.waitForTimeout(200);
  });
  await ctx.close();
  for (const s of servers) s.close();
}

const args = new Set(process.argv.slice(2));
mkdirSync(SCREENS, { recursive: true });
// WebGL through SwiftShader (the container has no GPU; the X1's Arc iGPU does this in hardware). One render at a time.
const browser = await chromium.launch({ ...(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {}), args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist", "--disable-dev-shm-usage"] });
try {
  if (args.has("--assets")) await assets(browser);
  if (args.has("--screens")) {
    const only = process.env.PURSER_SCREENS?.split(",");
    for (const [file, o] of Object.entries(SPLASHES)) if (!only || only.includes(file)) await splash(browser, file, o);
    if (!only || only.some((f) => !(f in SPLASHES))) await shell(browser);
  }
} finally {
  await browser.close();
}
