// The breach desk, its page to print and the customer's own page in a real browser (npx tsx test/browser/breach.check.ts [screenshot dir]): one case
// walked from the four questions to the drafts, with made-up companies, in light, dark and on a phone, in both languages.
// The admin's passkey is a software one: what it signs is what a real one signs. Looks for script errors, a refusal by
// the page's own CSP, text wider than the screen and text under 14px.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Page } from "playwright";
import { breachSite, usePasskey } from "../support/breachSite.js";
import { signIn } from "../support/cloud.js";

const shots = process.argv[2] ?? "";
if (shots) mkdirSync(shots, { recursive: true });
let bad = 0;
const ok = (v: boolean, what: string) => { console.log(`${v ? "ok  " : "FAIL"} ${what}`); if (!v) bad++; };

const { c, alder, admin, at, close } = await breachSite();
const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});

for (const [mode, width, scheme, lang] of [["light", 1100, "light", "en"], ["dark", 1100, "dark", "nl"], ["phone", 390, "light", "nl"], ["phone-dark", 390, "dark", "en"]] as const) {
  const en = lang === "en", errors: string[] = [];
  const ctx = await browser.newContext({ viewport: { width, height: 860 }, colorScheme: scheme, isMobile: width < 600, hasTouch: width < 600, locale: en ? "en-GB" : "nl-NL", timezoneId: "Europe/Amsterdam", reducedMotion: "reduce" });
  const p = await ctx.newPage();
  p.on("pageerror", (e) => errors.push(String(e)));
  p.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  const look = async (q: Page, name: string) => {
    if (shots) await q.screenshot({ path: join(shots, `${name}-${mode}.png`), fullPage: true });
    const r = await q.evaluate((sel) => ({ over: document.documentElement.scrollWidth - innerWidth, small: [...document.querySelectorAll(sel)].filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim()) && (e as HTMLElement).offsetParent && parseFloat(getComputedStyle(e).fontSize) < 14).map((e) => e.textContent!.slice(0, 40)) }), q.url().includes("#") ? ".inc *, #incbar *" : "main *, header *");
    ok(r.over <= 0 && !r.small.length, `${mode}: ${name} fits the screen, no text under 14px${r.over > 0 ? ` (${r.over}px over)` : ""}${r.small.length ? ` (${r.small.slice(0, 3).join(" | ")})` : ""}`);
  };
  const press = async (e: string, n: string) => { await p.getByRole("button", { name: en ? e : n, exact: true }).first().click(); await p.waitForLoadState("networkidle"); await p.waitForTimeout(120); };
  await usePasskey(ctx, p, admin);
  await p.goto(`${at}/tools/breach-desk`); await look(p, "1-sign-in");
  await press("Sign in only to look", "Alleen inloggen om te kijken"); await look(p, "2-home");
  await press("Something may have leaked", "Er is misschien iets gelekt"); await look(p, "3a-what");
  await press("A supplier of ours was hacked", "Een leverancier van ons is gehackt"); await look(p, "3b-since");
  await press("I do not know", "Dat weet ik niet"); await look(p, "3c-whose");
  await press("All customers", "Alle klanten"); await press("Yes", "Ja"); await press("I do not know", "Dat weet ik niet"); await look(p, "3d-start");
  await press("Start and freeze now", "Nu starten en bevriezen"); await look(p, "4a-by-hand");
  await press("Done", "Gedaan"); await look(p, "5a-touched");
  await press("Yes, I am reasonably certain", "Ja, dat weet ik redelijk zeker"); await look(p, "5b-since"); await press("Just now", "Net"); await look(p, "5c-why");
  await p.locator("section.next textarea").fill(en ? "The supplier wrote that a copy was taken" : "De leverancier schreef dat er een kopie is gemaakt");
  await press("Write down", "Vastleggen"); await look(p, "6a-portal");
  await press("Yes", "Ja"); await look(p, "6b-send");
  await press("Go on without copying", "Verder zonder kopiëren"); await look(p, "6c-told");
  await press("By phone", "Telefonisch"); await press("Not now", "Nu niet"); await look(p, "6d-no-contact");
  await p.locator("main > details > summary").click(); await look(p, "7-whole-case");
  await p.goto(`${at}/tools/breach-card?lang=${lang}`); await look(p, "8-card");
  if (width > 600) { const pdf = await p.pdf({ preferCSSPageSize: true, ...(shots ? { path: join(shots, `card-${lang}.pdf`) } : {}) }); ok((pdf.toString("latin1").match(/\/Type\s*\/Page\b/g) ?? []).length === 1, `the ${lang} card prints on one page`); }

  c.clock.now = new Date();
  const token = await signIn(c, "alder", alder.ownerPasskey);
  await p.goto(`${at}/`);
  await p.evaluate(([t, l]) => { localStorage.setItem("purser.cloud.language", l!); sessionStorage.setItem("purser.cloud.session", JSON.stringify({ token: t, exp: Date.now() + 9e5, slug: "alder" })); }, [token, lang]);
  await p.goto(`${at}/#/settings`); await p.reload(); await p.waitForSelector("#incbar:not([hidden])");
  if (shots) await p.screenshot({ path: join(shots, `9-line-${mode}.png`) });
  await p.locator("#incbar a").click(); await p.waitForSelector(".inc"); await look(p, "10-customer");
  ok(!errors.length, `${mode}: no script error${errors.length ? ` (${errors.slice(0, 3).join(" | ")})` : ""}`);
  await ctx.close();
}
await browser.close(); close(); c.close();
if (bad) { console.error(`${bad} failed`); process.exitCode = 1; }
