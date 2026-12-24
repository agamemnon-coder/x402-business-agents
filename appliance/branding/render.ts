// Purser OS's pictures, made with Playwright (Chromium; the shell's Home with WebGL through SwiftShader):
//   --assets   the Plymouth theme's images, at twice 1920 x 1200 (purser.script scales them to the screen once):
//              appliance/mkosi.extra/usr/share/plymouth/themes/purser/*.png
//   --screens  1920 x 1200 (the X1 Carbon Gen 12's panel ratio), dark: the boot splash and the disk PIN prompt (the
//              theme's own images, placed exactly as purser.script places them at that size), Home and Settings (the
//              real shell, served by createShell with the labelled sample backend): appliance/branding/screens/*.png
//
//   npx tsx appliance/branding/render.ts --assets --screens
//
// The splash's units: one unit is one CSS pixel of the pages below, two pixels of the PNG (deviceScaleFactor 2) and
// 2k pixels on the screen (purser.script's k = H / 2400). The soft images (glow, halo) are drawn at half that
// resolution and the backdrop at a quarter; the script scales those by 2k, and the backdrop to cover the screen.
import { mkdirSync, readFileSync } from "node:fs";
import { createServer as createTcp, type AddressInfo, type Server } from "node:net";
import { join } from "node:path";
import { chromium, type Browser } from "playwright";
import { markSvg, PALETTE, SHIELD } from "../shell/src/brand.js";
import { createShell } from "../shell/src/server.js";
import { sampleBackend, type Variant } from "./sample.js";

const ROOT = join(import.meta.dirname, "..", "..");
const THEME = join(ROOT, "appliance/mkosi.extra/usr/share/plymouth/themes/purser");
const SCREENS = join(ROOT, "appliance/branding/screens");
const FONT = "Inter, system-ui, sans-serif";
/** The backdrop's edge, and the window's colour behind it (purser.script's Window.SetBackground*Color). */
const EDGE = "#03050b";

/** The layout purser.script uses, in units (see above). render.ts's --screens places the images with the same. */
const SPLASH = {
  cySplash: 0.42, cyPrompt: 0.27, ringR: 130, wordDy: 232, statusDy: 120,
  panelY: 0.62, fieldDy: 256, detailDy: 180, bulletStep: 18, trail: 9, trailDt: 0.03, lap: 2.8,
} as const;

const page = (body: string, css = "") => `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;background:transparent;font-family:${FONT};-webkit-font-smoothing:antialiased;color:${PALETTE.ink};font-feature-settings:"cv11","ss03"}
#a{display:inline-block}${css}</style></head><body>${body}</body></html>`;

/** A thin gradient border on a rounded box: a ring masked out of the box's own background, so a glass fill stays clear. */
const edge = (gradient: string) => `content:"";position:absolute;inset:0;border-radius:inherit;padding:1px;background:${gradient};
  -webkit-mask:linear-gradient(#000 0 0) content-box,linear-gradient(#000 0 0);-webkit-mask-composite:xor;mask-composite:exclude;pointer-events:none`;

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

/** A state: a glass capsule, the icon in its colour, Dutch above and English below. Red, amber and green states tint the glass too. */
const pill = (color: string, glyph: string, nl: string, en: string, strong = false) => page(
  `<div id="a"><div class="p"><span class="i">${icon(glyph, 19, 2)}</span><span class="t"><span class="nl">${nl}</span><span class="en">${en}</span></span></div></div>`,
  `.p{position:relative;display:flex;align-items:center;gap:14px;height:58px;padding:0 28px 0 11px;margin:16px 16px 22px;border-radius:999px;white-space:nowrap;
      background:${strong ? "rgba(46,17,27,.94)" : "rgba(17,25,46,.93)"};
      box-shadow:0 8px 18px rgba(0,0,0,.45),inset 0 1px 0 rgba(255,255,255,.07)${strong ? `,0 0 22px ${color}2e` : ""}}
   .p:before{${edge(`linear-gradient(90deg,${color}${strong ? "e6" : "99"},rgba(157,184,255,.20) 34%,rgba(157,184,255,.10) 70%,${color}40)`)}}
   .i{width:36px;height:36px;flex:none;border-radius:50%;display:grid;place-items:center;color:${color};
      background:radial-gradient(circle at 50% 30%,${color}40,${color}14 70%);box-shadow:inset 0 0 0 1px ${color}66,0 0 16px ${color}40}
   .t{display:flex;flex-direction:column;gap:3px;line-height:1.15}
   .nl{font-size:15px;font-weight:600;letter-spacing:-.005em;color:${strong ? "#ffe4e4" : PALETTE.ink}}.en{font-size:12.5px;font-weight:450;color:${PALETTE.muted}}`);

/**
 * The prompt panel: 800 x 372 of glass inside a 48 px margin for its shadow (896 x 468 units). The field's middle is
 * 256 units below the image's top (purser.script FIELD_DY), a generic prompt's own words 180 (DETAIL_DY); the field
 * holds the 32 dots purser.script shows at most, 18 units apart.
 */
const panel = (o: { accent: string; icon: string; nl: string; en: string; hint: string; chips?: string[]; detail?: boolean }) => page(
  `<div id="a"><div class="pn"><div class="sheen"></div><div class="ic">${icon(o.icon, 26, 1.7)}</div><div class="nl">${o.nl}</div><div class="en">${o.en}</div>` +
  `<div class="c">${(o.chips ?? []).map((c) => `<span>${c}</span>`).join("")}</div>${o.detail ? `<div class="d"></div>` : ""}` +
  `<div class="f"><span class="fl"></span></div><div class="h">${o.hint.split("<br>").map((l) => `<div>${l}</div>`).join("")}</div></div></div>`,
  `#a{padding:48px}
   .pn{position:relative;width:800px;height:372px;border-radius:28px;
      background:rgba(13,20,38,.92);
      box-shadow:0 16px 32px rgba(0,0,0,.5),inset 0 1px 0 rgba(255,255,255,.08),inset 0 -1px 0 rgba(0,0,0,.35)}
   .pn:before{${edge(`linear-gradient(165deg,${o.accent}c0,rgba(157,184,255,.24) 26%,rgba(157,184,255,.09) 58%,rgba(157,184,255,.06) 80%,${o.accent}55)`)}}
   .sheen{position:absolute;left:90px;right:90px;top:0;height:1px;background:linear-gradient(90deg,transparent,${o.accent},#ffffff,${o.accent},transparent);opacity:.75}
   .ic{position:absolute;left:40px;top:40px;width:54px;height:54px;border-radius:16px;display:grid;place-items:center;color:${o.accent};
      background:linear-gradient(160deg,${o.accent}38,${o.accent}0a);box-shadow:inset 0 0 0 1px ${o.accent}5c,inset 0 1px 0 rgba(255,255,255,.12),0 0 28px ${o.accent}30}
   .nl{position:absolute;left:114px;top:40px;right:36px;font-size:24px;font-weight:620;letter-spacing:-.018em;line-height:1.2}
   .en{position:absolute;left:114px;top:74px;right:36px;font-size:15.5px;font-weight:450;color:${PALETTE.muted};line-height:1.3}
   .c{position:absolute;left:114px;top:116px;display:flex;gap:8px}
   .c span{font-size:12px;font-weight:600;letter-spacing:.03em;color:#b9c5dc;padding:4px 11px;border-radius:999px;background:rgba(157,184,255,.07);box-shadow:inset 0 0 0 1px rgba(157,184,255,.20)}
   .d{position:absolute;left:60px;right:60px;top:110px;height:44px;border-radius:12px;background:linear-gradient(90deg,transparent,rgba(157,184,255,.07) 18%,rgba(157,184,255,.07) 82%,transparent)}
   .f{position:absolute;left:92px;width:616px;top:176px;height:64px;border-radius:18px;
      background:rgba(3,6,14,.84);
      box-shadow:inset 0 2px 8px rgba(0,0,0,.55),inset 0 0 0 1px ${o.accent}99,0 0 0 5px ${o.accent}14,0 0 30px ${o.accent}26}
   .fl{position:absolute;left:24px;right:24px;bottom:-1px;height:1px;background:linear-gradient(90deg,transparent,${o.accent}cc,transparent)}
   .h{position:absolute;left:56px;right:56px;bottom:28px;text-align:center;text-wrap:balance;font-size:12.5px;line-height:1.55;color:${PALETTE.faint}}
   .h div+div{margin-top:2px;color:#7f89a0}`);

const ASSETS: Record<string, string> = {
  // The backdrop: deep navy lit from the mark's place, the edges in the window's colour (so on a second, larger screen
  // it meets the plain background without a seam). Only light, so drawn small (640 x 400) and scaled to cover the screen.
  "backdrop.png": page(`<div id="a"><div class="b"><div class="s"></div><div class="v"></div></div></div>`,
    `.b{position:relative;width:320px;height:200px;overflow:hidden;background:radial-gradient(ellipse 62% 70% at 50% 42%,#101d3c 0%,#0b152d 26%,#070e1f 54%,${EDGE} 100%)}
     .s{position:absolute;inset:0;background:radial-gradient(ellipse 80% 40% at 50% 0%,rgba(110,168,255,.06),transparent 70%)}
     .v{position:absolute;inset:0;box-shadow:inset 0 0 36px 16px ${EDGE}}`),
  // Over it, a faint dot grid round the mark that fades out before the edges: crisp, at the screen's own scale (1920 x 1200).
  "grid.png": page(`<div id="a"><div class="g"></div></div>`,
    `.g{width:960px;height:600px;background-image:radial-gradient(circle,rgba(168,198,255,.17) .55px,transparent 1.05px);background-size:14px 14px;background-position:calc(50% + 7px) calc(42% + 7px);
        -webkit-mask-image:radial-gradient(ellipse 44% 54% at 50% 42%,rgba(0,0,0,.3) 0%,#000 30%,rgba(0,0,0,.4) 62%,transparent 100%)}`),
  // The light behind the mark, in two layers that breathe out of step: a wide aura (a quarter of the resolution, 760
  // units; the script scales it by 4k) and a close halo (half the resolution, 340 units; scaled by 2k).
  "glow.png": page(`<div id="a"><div style="width:190px;height:190px;border-radius:50%;background:radial-gradient(circle,rgba(70,118,255,.40) 0%,rgba(61,107,255,.18) 24%,rgba(56,130,230,.08) 42%,rgba(30,170,160,.035) 56%,rgba(16,185,129,0) 70%)"></div></div>`),
  "halo.png": page(`<div id="a"><div style="width:170px;height:170px;border-radius:50%;background:radial-gradient(circle,rgba(168,198,255,.34) 0%,rgba(130,175,255,.22) 26%,rgba(110,168,255,.08) 48%,rgba(110,168,255,0) 70%)"></div></div>`),
  // The orbit: a hairline in the mark's gradient on a faint full circle, and a dial of ticks outside it.
  "ring.png": page(`<div id="a"><svg width="320" height="320" viewBox="0 0 320 320"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#a8c6ff"/><stop offset=".55" stop-color="#6ea0ff"/><stop offset="1" stop-color="#34d399"/></linearGradient></defs>
    <circle cx="160" cy="160" r="130" fill="none" stroke="rgba(157,184,255,.10)" stroke-width="1.5"/>
    <circle cx="160" cy="160" r="130" fill="none" stroke="url(#g)" stroke-width="1" opacity=".42"/>
    ${Array.from({ length: 72 }, (_, i) => { const a = (i * 5 * Math.PI) / 180, big = i % 6 === 0, r1 = big ? 141 : 145, r2 = 149; return `<line x1="${(160 + r1 * Math.sin(a)).toFixed(2)}" y1="${(160 - r1 * Math.cos(a)).toFixed(2)}" x2="${(160 + r2 * Math.sin(a)).toFixed(2)}" y2="${(160 - r2 * Math.cos(a)).toFixed(2)}" stroke="${big ? "rgba(168,198,255,.30)" : "rgba(157,184,255,.11)"}" stroke-width="${big ? 1.3 : 1}" stroke-linecap="round"/>`; }).join("")}</svg></div>`),
  // The light on the orbit: a bright head, and a softer dot the script repeats behind it, smaller and fainter, as a trail.
  "comet.png": page(`<div id="a"><div style="width:30px;height:30px;border-radius:50%;background:radial-gradient(circle,#fff 0%,#eef4ff 13%,rgba(150,190,255,.85) 27%,rgba(110,168,255,.34) 45%,rgba(52,211,153,.10) 60%,rgba(52,211,153,0) 72%)"></div></div>`),
  "trail.png": page(`<div id="a"><div style="width:24px;height:24px;border-radius:50%;background:radial-gradient(circle,rgba(214,228,255,.80) 0%,rgba(130,178,255,.55) 26%,rgba(80,170,220,.20) 50%,rgba(52,211,153,0) 72%)"></div></div>`),
  "mark.png": page(`<div id="a" style="padding:64px"><div style="position:relative;width:144px;height:144px;filter:drop-shadow(0 18px 34px rgba(0,0,0,.62)) drop-shadow(0 0 26px rgba(110,160,255,.30))">${markSvg(144, "m")}
    <div style="position:absolute;inset:0;border-radius:43.2px;box-shadow:inset 0 1px 0 rgba(255,255,255,.20),inset 0 0 0 1px rgba(168,198,255,.16),inset 0 -14px 30px rgba(0,0,0,.18)"></div></div></div>`),
  "bullet.png": page(`<div id="a"><div style="width:20px;height:20px;display:grid;place-items:center"><div style="width:9px;height:9px;border-radius:50%;background:radial-gradient(circle at 50% 35%,#ffffff,#dfe8ff);box-shadow:0 0 0 1px rgba(255,255,255,.25),0 0 9px rgba(140,185,255,.85)"></div></div></div>`),
  "wordmark.png": page(`<div id="a"><div style="width:480px;text-align:center;padding:12px 0"><div style="font-size:40px;font-weight:620;letter-spacing:-.025em;line-height:1">Purser<span style="font-weight:300;color:#c5d3f0;margin-left:.2em;letter-spacing:-.01em">OS</span></div>
    <div style="margin:16px auto 0;width:150px;height:1px;background:linear-gradient(90deg,transparent,rgba(168,198,255,.6),rgba(52,211,153,.45),transparent)"></div>
    <div style="margin-top:12px;padding-left:.44em;font-size:11.5px;font-weight:600;letter-spacing:.44em;color:${PALETTE.faint}">PURSER SECURITY</div></div></div>`),
  "panel-pin.png": panel({ accent: PALETTE.info, icon: I.shieldLock, nl: "Voer de schijf-PIN in", en: "Enter the disk PIN", chips: ["TPM 2.0 + PIN", "LUKS2", "PCR 11 policy, signed"], hint: "De TPM opent de schijf alleen op deze machine, in een opstart die de eigenaar heeft ondertekend, met deze PIN.<br>The TPM opens the disk only on this machine, in a boot the owner signed, with this PIN." }),
  "panel-retry.png": panel({ accent: PALETTE.warn, icon: I.lockRetry, nl: "Verkeerde PIN: probeer het opnieuw", en: "Wrong PIN: try again", chips: ["TPM 2.0 + PIN", "Dictionary-attack lockout"], hint: "Elke foute poging telt in de TPM; na te veel blokkeert hij een tijd.<br>Each wrong try counts in the TPM; after too many it locks for a while." }),
  "panel-token.png": panel({ accent: PALETTE.info, icon: I.key, nl: "Voer de PIN in (TPM of beveiligingssleutel)", en: "Enter the PIN (TPM or security key)", chips: ["TPM 2.0 + PIN", "FIDO2 + PIN", "LUKS2"], hint: "Met een FIDO2-sleutel: raak hem aan als hij knippert.<br>With a FIDO2 key: touch it when it blinks." }),
  "panel-recovery.png": panel({ accent: PALETTE.bad, icon: I.shieldAlert, nl: "De TPM opent de schijf niet: herstelsleutel nodig", en: "The TPM did not open the disk: recovery key needed", chips: ["Recovery key", "Split 2 of 3 (KEYS.md)"], hint: "De opstartketen is veranderd (Secure Boot, firmware, een niet-ondertekende image). Typ de herstelsleutel; meld het.<br>The boot chain changed (Secure Boot, firmware, an unsigned image). Type the recovery key; report it." }),
  "panel-either.png": panel({ accent: PALETTE.info, icon: I.key, nl: "Typ uw herstelsleutel of schijfwachtwoord", en: "Type your recovery key or disk password", chips: ["Small letters, with the dashes"], hint: "Kleine letters, met de streepjes. De puntjes stoppen bij 32: typ gewoon door.<br>The dots stop at 32: keep typing. Not asked for your PIN first? Then the start of this laptop changed." }),
  "panel-passphrase.png": panel({ accent: PALETTE.info, icon: I.shieldLock, nl: "Voer het schijfwachtwoord in", en: "Enter the disk passphrase", chips: ["LUKS2", "AES-XTS"], hint: "Het wachtwoord dat u bij de installatie koos. Later neemt de TPM met een PIN dit over.<br>The passphrase you chose at install; the TPM with a PIN takes over later." }),
  "panel-generic.png": panel({ accent: PALETTE.info, icon: I.shieldLock, nl: "Invoer gevraagd", en: "Input requested", detail: true, hint: "Purser OS vraagt dit tijdens het opstarten.<br>Purser OS asks for this while it starts." }),
  "msg-tpm-unseal.png": pill(PALETTE.info, I.chip, "De TPM controleert de PIN", "The TPM is checking the PIN"),
  "msg-tpm-ok.png": pill(PALETTE.ok, I.unlock, "Schijf geopend door de TPM", "Disk unlocked by the TPM"),
  "msg-integrity-ok.png": pill(PALETTE.ok, I.shieldCheck, "Opstartketen geverifieerd", "Boot chain verified"),
  "msg-integrity-fail.png": pill(PALETTE.bad, I.shieldX, "Platformcontrole mislukt: deze versie wordt niet goedgekeurd", "Platform check failed: not blessed", true),
  "msg-update-trial.png": pill(PALETTE.warn, I.clock, "Nieuwe versie op proef", "New version on trial"),
  "msg-update-fallback.png": pill(PALETTE.warn, I.undo, "Terug naar de vorige versie", "Fell back to the previous version"),
  "msg-update-blessed.png": pill(PALETTE.ok, I.badge, "Update goedgekeurd", "Update blessed"),
  "msg-shutdown.png": pill(PALETTE.info, I.power, "Veilig afsluiten", "Shutting down securely"),
  "msg-reboot.png": pill(PALETTE.info, I.restart, "Veilig herstarten", "Restarting securely"),
};

async function assets(browser: Browser): Promise<void> {
  const ctx = await browser.newContext({ deviceScaleFactor: 2, viewport: { width: 1200, height: 900 } });
  const p = await ctx.newPage();
  const only = process.env.PURSER_ASSETS?.split(",");
  for (const [name, html] of Object.entries(ASSETS)) {
    if (only && !only.includes(name)) continue;
    await p.setContent(html);
    await p.evaluate(() => document.fonts.ready);
    await p.locator("#a").screenshot({ path: join(THEME, name), omitBackground: true });
  }
  await ctx.close();
}

/** The splash at 1920 x 1200, from the theme's own images placed as purser.script places them (k = 1200 / 2400). */
async function splash(browser: Browser, prompt: boolean): Promise<void> {
  const ctx = await browser.newContext({ deviceScaleFactor: 1, viewport: { width: 1920, height: 1200 } });
  const p = await ctx.newPage();
  const img = (name: string) => `data:image/png;base64,${readFileSync(join(THEME, name)).toString("base64")}`;
  const W = 1920, H = 1200, k = 0.5, u = 2 * k, cx = W / 2, cy = H * (prompt ? SPLASH.cyPrompt : SPLASH.cySplash);
  // An image at (x, y), its middle there, scaled by f (k for the full-resolution images, 2k for the half ones).
  const at = (name: string, x: number, y: number, f = k, opacity = 1) => `<img src="${img(name)}" style="position:absolute;left:${x}px;top:${y}px;transform:translate(-50%,-50%) scale(${f});transform-origin:center;opacity:${opacity}">`;
  // The backdrop and the grid cover the screen (their PNG's width and height are at bytes 16 and 20).
  const cover = (name: string) => { const b = readFileSync(join(THEME, name)); return Math.max(W / b.readUInt32BE(16), H / b.readUInt32BE(20)); };
  const lap = (t: number) => { const q = (t * 2 * Math.PI) / SPLASH.lap; return q + 0.32 * Math.sin(q); };
  const t = 0.62, r = SPLASH.ringR * u, onRing = (a: number) => [cx + r * Math.sin(a), cy - r * Math.cos(a)] as const;
  const trail = Array.from({ length: SPLASH.trail }, (_, i) => { const o = 1 - (i + 1) / (SPLASH.trail + 1); const [x, y] = onRing(lap(t - (i + 1) * SPLASH.trailDt)); return at("trail.png", x, y, k * (1 - i * 0.07), 0.9 * o * Math.sqrt(o)); }).join("");
  const [hx, hy] = onRing(lap(t));
  const py = H * SPLASH.panelY, top = py - (468 * k * 2) / 2, bullets = 6;
  const html = `<!doctype html><html><body style="margin:0;width:${W}px;height:${H}px;position:relative;overflow:hidden;background:${EDGE}">
    ${at("backdrop.png", cx, H / 2, cover("backdrop.png"))}${at("grid.png", cx, H / 2, cover("grid.png"))}${at("glow.png", cx, cy, 4 * k, 0.6)}${at("halo.png", cx, cy, 2 * k, 0.7)}${at("ring.png", cx, cy)}${trail}${at("comet.png", hx, hy)}${at("mark.png", cx, cy)}
    ${prompt ? at("panel-pin.png", cx, py) + Array.from({ length: bullets }, (_, i) => at("bullet.png", cx - ((bullets - 1) * SPLASH.bulletStep * u) / 2 + i * SPLASH.bulletStep * u, top + SPLASH.fieldDy * u)).join("") : at("wordmark.png", cx, cy + SPLASH.wordDy * u) + at("msg-integrity-ok.png", cx, H - SPLASH.statusDy * u)}
  </body></html>`;
  await p.setContent(html);
  await p.waitForLoadState("load");
  await p.screenshot({ path: join(SCREENS, prompt ? "pin-prompt.png" : "boot-splash.png") });
  await ctx.close();
}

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
  if (args.has("--screens")) { await splash(browser, false); await splash(browser, true); await shell(browser); }
} finally {
  await browser.close();
}
