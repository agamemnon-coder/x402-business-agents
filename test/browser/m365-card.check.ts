// The Microsoft 365 card on the Connections page in Chromium (cloud/node-host/azure/m365Card.ts), as a host that switched the
// part on serves it, on a phone and a laptop, light and dark, in both languages: nothing wider than the screen, nothing the
// page's policies refuse, no error. The part's own answers are written here; made-up data, this machine only.
//   npx tsx test/browser/m365-card.check.ts [folder for pictures]
import { createRequire } from "node:module";
import { join } from "node:path";
import { M365_CARD_JS } from "../../cloud/node-host/azure/m365Card.js";
import { MORE_IN_CONSOLE } from "../../cloud/src/console.js";
import { scriptJson } from "../../src/lib/scriptJson.js";
import { portalWorld } from "./support/portalWorld.js";

const { chromium } = createRequire(import.meta.url)("playwright") as typeof import("playwright");
MORE_IN_CONSOLE.connections = M365_CARD_JS;
const w = await portalWorld({ invoices: 3 }), browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const NONE = { mail: { folder: null, looked_at: null, filed: 0, busy: 0, refused: 0, left_alone: 0, was_there: 0, passing: false, why: [] }, files: { kind: null, folder: null, web_url: null, filed: 0, stuck: 0, why: [], last_at: null, book_at: null }, last_run: null };
const OFF = { connection: { status: "not_connected", account: null, parts: [], connected_at: null, ended_reason: null }, ...NONE };
const ON = { connection: { status: "connected", account: "facturen@made-up.example", parts: ["mail", "onedrive"], connected_at: "2026-12-01T09:00:00Z", ended_reason: null }, last_run: { at: "2026-12-14T09:58:00Z", trouble: null },
  mail: { folder: "Facturen van leveranciers", looked_at: null, filed: 14, busy: 1, refused: 1, left_alone: 3, was_there: 212, passing: true, why: ["it is larger than 25 MB"], labels: false, recent: [{ at: "2026-12-29T09:14:05Z", state: "filed", sender: "passed", sender_why: null, invoices: ["AP-31"] }, { at: "2026-12-29T09:02:41Z", state: "filed", sender: "unclear", sender_why: "place", invoices: ["AP-30"] }, { at: "2026-12-28T16:40:10Z", state: "filed", sender: "failed", sender_why: "failed", invoices: ["AP-29"] }] }, files: { kind: "onedrive", folder: "Purser", web_url: "https://made-up-my.sharepoint.com/personal/x/Documents/Apps/Purser", filed: 21, stuck: 0, why: [], last_at: "2026-12-13T16:20:00Z", book_at: "2026-12-13T16:21:00Z" } };
const BAD = { ...ON, last_run: { at: "2026-12-14T09:58:00Z", trouble: "signed_out" } };
const ALERTS = { channels: {}, targets: [{ id: "t1", channel: "teams", target: "https://prod-1.example/***" }], deliveries: [{ channel: "teams", status: "sent", updated_at: "2026-12-14T08:02:00Z" }] };
let state: object = OFF;
w.instead.answer = (path) => (path === "/v1/m365" ? { status: 200, body: JSON.stringify(state) } : path === "/v1/alerts" && state !== OFF ? { status: 200, body: JSON.stringify(ALERTS) } : null);
let failed = 0;
const ok = (cond: unknown, what: string, more = "") => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}${more ? `: ${more}` : ""}`); } };
async function look(name: string, o: { width: number; dark: boolean; lang: "en" | "nl"; open?: boolean }): Promise<void> {
  const ctx = await browser.newContext({ viewport: { width: o.width, height: 3000 }, colorScheme: o.dark ? "dark" : "light", serviceWorkers: "block", reducedMotion: "reduce", deviceScaleFactor: 2 }), page = await ctx.newPage(), errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message)); page.on("console", (x) => { if (x.type() === "error") errors.push(x.text()); });
  await ctx.addInitScript({ content: `(()=>{const real=Date,off=${w.cloud.clock.now.getTime()}-real.now();window.Date=class extends real{constructor(...a){if(a.length)super(...a);else super(real.now()+off)}static now(){return real.now()+off}};localStorage.setItem('purser.cloud.language','${o.lang}');sessionStorage.setItem('purser.cloud.session',${scriptJson(JSON.stringify(w.owner))})})()` });
  await page.goto(`${w.origin}/#/connections`);
  await page.waitForSelector("#m365 .oc-m", { timeout: 30_000 });
  if (o.open) await page.evaluate(() => { for (const d of document.querySelectorAll<HTMLElement>("#m365 .oc-x")) d.hidden = false; });
  const wide = await page.evaluate(() => [...document.querySelectorAll("#m365, #m365 *")].filter((e) => e.getBoundingClientRect().right > innerWidth + 0.5).map((e) => `${e.tagName}.${e.className}`));
  ok(!wide.length, `${name}: nothing is wider than the screen`, wide.slice(0, 5).join(" "));
  const small = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("#m365 button, #m365 input, #m365 select, #m365 summary")].filter((e) => e.checkVisibility() && (e.closest("label") ?? e).getBoundingClientRect().height < 40).map((e) => e.innerText || e.id));
  if (o.width < 500) ok(!small.length, `${name}: every button is large enough for a thumb`, small.join(", "));
  ok(!errors.length, `${name}: no error`, errors.join(" | ").slice(0, 300));
  if (process.argv[2]) await page.locator("#m365").screenshot({ path: join(process.argv[2], `${name}.png`) });
  await ctx.close();
}
await look("off-phone-nl", { width: 390, dark: false, lang: "nl" });
await look("off-phone-open-nl", { width: 390, dark: false, lang: "nl", open: true });
state = ON;
for (const o of [["on-phone-nl", 390, false, "nl"], ["on-phone-dark-en", 390, true, "en"], ["on-small-open-nl", 320, false, "nl"], ["on-laptop-en", 1366, false, "en"], ["on-laptop-nl", 1366, false, "nl"]] as const) await look(o[0], { width: o[1], dark: o[2], lang: o[3], open: o[0].includes("open") });
await look("mail-laptop-en", { width: 1366, dark: false, lang: "en", open: true });
state = { ...ON, connection: { ...ON.connection, parts: ["mail", "labels"] } };
await look("mail-phone-nl", { width: 390, dark: false, lang: "nl", open: true });
state = ON;
await look("on-laptop-dark-nl", { width: 1366, dark: true, lang: "nl" });
state = BAD;
await look("bad-laptop-nl", { width: 1366, dark: false, lang: "nl" });
state = OFF;
await look("off-laptop-nl", { width: 1366, dark: false, lang: "nl" });
await browser.close(); await w.close();
console.log(failed ? `${failed} failed` : "all well");
process.exit(failed ? 1 : 0);
