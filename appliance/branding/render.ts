// Purser OS's pictures, made with Playwright (Chromium; the shell's Home with WebGL through SwiftShader):
//   --assets   the Plymouth theme's images, at twice 1920 x 1200 (purser.script scales them to the screen once):
//              appliance/mkosi.extra/usr/share/plymouth/themes/purser/*.png
//   --screens  1920 x 1200 (the X1 Carbon Gen 12's panel ratio), dark: the boot splash and the disk PIN prompt (the
//              theme's own images, placed exactly as purser.script places them at that size), Home and Settings (the
//              real shell, served by createShell with the labelled sample backend): appliance/branding/screens/*.png
//
//   npx tsx appliance/branding/render.ts --assets --screens
import { mkdirSync, readFileSync } from "node:fs";
import { createServer as createTcp, type AddressInfo, type Server } from "node:net";
import { join } from "node:path";
import { chromium, type Browser } from "playwright";
import { markSvg, PALETTE } from "../shell/src/brand.js";
import { createShell } from "../shell/src/server.js";
import { sampleBackend, type Variant } from "./sample.js";

const ROOT = join(import.meta.dirname, "..", "..");
const THEME = join(ROOT, "appliance/mkosi.extra/usr/share/plymouth/themes/purser");
const SCREENS = join(ROOT, "appliance/branding/screens");
const FONT = "Inter, system-ui, sans-serif";

const page = (body: string, css = "") => `<!doctype html><html><head><meta charset="utf-8"><style>
html,body{margin:0;background:transparent;font-family:${FONT};-webkit-font-smoothing:antialiased;color:${PALETTE.ink}}
#a{display:inline-block}${css}</style></head><body>${body}</body></html>`;

/** Bilingual pill: the dot's colour is the state's (as in the security visuals). */
const pill = (color: string, nl: string, en: string) => page(`<div id="a"><div class="p"><span class="d"></span><span class="nl">${nl}</span><span class="sep">·</span><span class="en">${en}</span></div></div>`,
  `.p{display:flex;align-items:center;gap:12px;height:44px;padding:0 22px 0 18px;margin:10px;border-radius:999px;background:rgba(15,23,41,.82);border:1px solid rgba(157,184,255,.22);font-size:16px;font-weight:560;white-space:nowrap}
   .d{width:10px;height:10px;border-radius:50%;background:${color};box-shadow:0 0 0 4px ${color}26,0 0 16px ${color}99}.sep{color:${PALETTE.faint}}.en{color:${PALETTE.muted};font-weight:500}`);

const LOCK = `<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>`;
const ALERT = `<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>`;
const KEY = `<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M15 7a4 4 0 1 1-3.9 5H3v3h3v3h3v-3h2.1A4 4 0 0 1 15 7z"/></svg>`;

/** The prompt panel: 780 x 340 inside a 24 px margin for its shadow (828 x 388 at 1920 x 1200); the field's middle is 256 px below the image's top (purser.script FIELD_DY). */
const panel = (o: { accent: string; icon: string; nl: string; en: string; hint: string; chips?: string[] }) => page(
  `<div id="a"><div class="pn"><div class="ic">${o.icon}</div><div class="nl">${o.nl}</div><div class="en">${o.en}</div>` +
  `<div class="c">${(o.chips ?? []).map((c) => `<span>${c}</span>`).join("")}</div><div class="f"></div><div class="h">${o.hint}</div></div></div>`,
  `.pn{position:relative;width:780px;height:340px;margin:24px;border-radius:24px;background:linear-gradient(180deg,rgba(18,27,48,.94),rgba(11,18,34,.96));border:1px solid rgba(157,184,255,.22);
      box-shadow:0 30px 70px rgba(0,0,0,.55),inset 0 1px 0 rgba(255,255,255,.05);overflow:hidden}
   .pn:before{content:"";position:absolute;left:0;right:0;top:0;height:3px;background:${o.accent};opacity:.9}
   .ic{position:absolute;left:36px;top:34px;width:52px;height:52px;border-radius:14px;display:grid;place-items:center;color:${o.accent};background:${o.accent}1f;border:1px solid ${o.accent}55}
   .nl{position:absolute;left:108px;top:34px;right:30px;font-size:25px;font-weight:660;letter-spacing:-.01em}
   .en{position:absolute;left:108px;top:72px;right:30px;font-size:16.5px;color:${PALETTE.muted}}
   .f{position:absolute;left:110px;width:560px;top:203px;height:58px;border-radius:15px;background:rgba(5,7,13,.72);border:1px solid ${o.accent}88;box-shadow:0 0 0 4px ${o.accent}14}
   .c{position:absolute;left:108px;top:126px;display:flex;gap:8px}.c span{font-size:12.5px;font-weight:600;letter-spacing:.02em;color:${PALETTE.muted};padding:4px 10px;border-radius:999px;border:1px solid rgba(157,184,255,.22);background:rgba(157,184,255,.06)}
   .h{position:absolute;left:40px;right:40px;top:286px;text-align:center;font-size:13px;line-height:1.45;color:${PALETTE.faint}}`);

const ASSETS: Record<string, string> = {
  "mark.png": page(`<div id="a" style="padding:56px"><div style="filter:drop-shadow(0 14px 30px rgba(0,0,0,.55)) drop-shadow(0 0 28px rgba(110,160,255,.25))">${markSvg(144, "m")}</div></div>`),
  // The glow is soft: drawn at half the resolution of the others (purser.script scales it by 2k).
  "glow.png": page(`<div id="a"><div style="width:320px;height:320px;border-radius:50%;background:radial-gradient(circle,rgba(61,107,255,.42) 0%,rgba(61,107,255,.16) 32%,rgba(16,185,129,.07) 52%,rgba(16,185,129,0) 70%)"></div></div>`),
  "ring.png": page(`<div id="a"><svg width="276" height="276" viewBox="0 0 276 276"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#a8c6ff"/><stop offset=".55" stop-color="#6ea0ff"/><stop offset="1" stop-color="#34d399"/></linearGradient></defs>
    <circle cx="138" cy="138" r="130" fill="none" stroke="rgba(157,184,255,.13)" stroke-width="2"/>
    <circle cx="138" cy="138" r="130" fill="none" stroke="url(#g)" stroke-width="2" stroke-dasharray="2 14" opacity=".55"/></svg></div>`),
  "comet.png": page(`<div id="a"><div style="width:32px;height:32px;border-radius:50%;background:radial-gradient(circle,#fff 0%,#dbe7ff 18%,rgba(110,168,255,.7) 34%,rgba(52,211,153,.18) 60%,rgba(52,211,153,0) 72%)"></div></div>`),
  "bullet.png": page(`<div id="a"><div style="width:22px;height:22px;display:grid;place-items:center"><div style="width:13px;height:13px;border-radius:50%;background:#f3f6fc;box-shadow:0 0 10px rgba(168,198,255,.7)"></div></div></div>`),
  "wordmark.png": page(`<div id="a"><div style="width:440px;text-align:center;padding:8px 0"><div style="font-size:36px;font-weight:660;letter-spacing:-.015em">Purser OS</div>
    <div style="margin-top:6px;font-size:13px;font-weight:600;letter-spacing:.32em;color:${PALETTE.faint}">PURSER SECURITY</div></div></div>`),
  "panel-pin.png": panel({ accent: PALETTE.info, icon: LOCK, nl: "Voer de schijf-PIN in", en: "Enter the disk PIN", chips: ["TPM 2.0 + PIN", "LUKS2", "PCR 11 policy, signed"], hint: "De TPM opent de schijf alleen op deze machine, in een opstart die de eigenaar heeft ondertekend, met deze PIN.<br>The TPM opens the disk only on this machine, in a boot the owner signed, with this PIN." }),
  "panel-retry.png": panel({ accent: PALETTE.warn, icon: LOCK, nl: "Verkeerde PIN: probeer het opnieuw", en: "Wrong PIN: try again", chips: ["TPM 2.0 + PIN", "Dictionary-attack lockout"], hint: "Elke foute poging telt in de TPM; na te veel blokkeert hij een tijd.<br>Each wrong try counts in the TPM; after too many it locks for a while." }),
  "panel-token.png": panel({ accent: PALETTE.info, icon: KEY, nl: "Voer de PIN in (TPM of beveiligingssleutel)", en: "Enter the PIN (TPM or security key)", chips: ["TPM 2.0 + PIN", "FIDO2 + PIN", "LUKS2"], hint: "Met een FIDO2-sleutel: raak hem aan als hij knippert.<br>With a FIDO2 key: touch it when it blinks." }),
  "panel-recovery.png": panel({ accent: PALETTE.bad, icon: ALERT, nl: "De TPM opent de schijf niet: herstelsleutel nodig", en: "The TPM did not open the disk: recovery key needed", chips: ["Recovery key", "Split 2 of 3 (KEYS.md)"], hint: "De opstartketen is veranderd (Secure Boot, firmware, een niet-ondertekende image). Typ de herstelsleutel; meld het.<br>The boot chain changed (Secure Boot, firmware, an unsigned image). Type the recovery key; report it." }),
  "panel-passphrase.png": panel({ accent: PALETTE.info, icon: LOCK, nl: "Voer het schijfwachtwoord in", en: "Enter the disk passphrase", chips: ["LUKS2", "AES-XTS"], hint: "Het wachtwoord dat u bij de installatie koos. Later neemt de TPM met een PIN dit over.<br>The passphrase you chose at install; the TPM with a PIN takes over later." }),
  "panel-generic.png": panel({ accent: PALETTE.info, icon: LOCK, nl: "Invoer gevraagd", en: "Input requested", hint: "Purser OS vraagt dit tijdens het opstarten.<br>Purser OS asks for this while it starts." }),
  "msg-tpm-unseal.png": pill(PALETTE.info, "De TPM controleert de PIN", "The TPM is checking the PIN"),
  "msg-tpm-ok.png": pill(PALETTE.ok, "Schijf geopend door de TPM", "Disk unlocked by the TPM"),
  "msg-integrity-ok.png": pill(PALETTE.ok, "Opstartketen geverifieerd", "Boot chain verified"),
  "msg-integrity-fail.png": pill(PALETTE.bad, "Platformcontrole mislukt: deze versie wordt niet goedgekeurd", "Platform check failed: not blessed"),
  "msg-update-trial.png": pill(PALETTE.warn, "Nieuwe versie op proef", "New version on trial"),
  "msg-update-fallback.png": pill(PALETTE.warn, "Terug naar de vorige versie", "Fell back to the previous version"),
  "msg-update-blessed.png": pill(PALETTE.ok, "Update goedgekeurd", "Update blessed"),
  "msg-shutdown.png": pill(PALETTE.info, "Veilig afsluiten", "Shutting down securely"),
  "msg-reboot.png": pill(PALETTE.info, "Veilig herstarten", "Restarting securely"),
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
async function splash(browser: Browser, prompt: boolean): Promise<void> {
  const ctx = await browser.newContext({ deviceScaleFactor: 1, viewport: { width: 1920, height: 1200 } });
  const p = await ctx.newPage();
  const img = (name: string) => `data:image/png;base64,${readFileSync(join(THEME, name)).toString("base64")}`;
  const W = 1920, H = 1200, cx = W / 2, cy = H * (prompt ? 0.27 : 0.42), ringR = 130, a = 2.2;
  const at = (name: string, x: number, y: number, extra = "") => `<img src="${img(name)}" style="position:absolute;left:${x}px;top:${y}px;transform:translate(-50%,-50%) scale(.5);transform-origin:center;${extra}">`;
  const py = H * 0.62, top = py - 388 / 2, bullets = 6;
  const html = `<!doctype html><html><body style="margin:0;width:${W}px;height:${H}px;position:relative;overflow:hidden;background:linear-gradient(180deg,${PALETTE.bgTop},${PALETTE.bgBottom})">
    <img src="${img("glow.png")}" style="position:absolute;left:${cx}px;top:${cy}px;transform:translate(-50%,-50%);opacity:.6">${at("ring.png", cx, cy)}${at("mark.png", cx, cy)}${at("comet.png", cx + ringR * Math.sin(a), cy - ringR * Math.cos(a))}
    ${prompt ? at("panel-pin.png", cx, py) + Array.from({ length: bullets }, (_, i) => at("bullet.png", cx - ((bullets - 1) * 26) / 2 + i * 26, top + 256)).join("") : at("wordmark.png", cx, cy + 205) + at("msg-integrity-ok.png", cx, H - 120)}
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
