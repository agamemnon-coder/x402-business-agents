// The Teams card on the Connections page in Chromium, under Microsoft 365's (cloud/node-host/azure/teamsCard.ts), as a host that switched the
// part on serves it, on a phone and a laptop, light and dark, in both languages: nothing wider than the screen, nothing the
// page's policies refuse, no error. The part's own answers are written here; made-up data, this machine only.
//   npx tsx test/browser/teams-card.check.ts [folder for pictures]
import { createRequire } from "node:module";
import { join } from "node:path";
import { M365_CARD_JS } from "../../cloud/node-host/azure/m365Card.js";
import { teamsCard } from "../../cloud/node-host/azure/teamsCard.js";
import { MORE_IN_CONSOLE } from "../../cloud/src/console.js";
import { scriptJson } from "../../src/lib/scriptJson.js";
import { portalWorld } from "./support/portalWorld.js";

const { chromium } = createRequire(import.meta.url)("playwright") as typeof import("playwright");
MORE_IN_CONSOLE.connections = teamsCard(M365_CARD_JS);
const w = await portalWorld({ invoices: 3 }), browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const NOTICES = { on: false, quiet_from: "19:00", quiet_to: "07:30", summary_at: "08:00", trouble: null, sent_at: null }, OFF = { me: null, others: [], notices: NOTICES };
const ON = { me: { user: "u_1", name: "Anna", account: "anna@made-up.example", tied_at: "2026-12-01T09:00:00Z", until: "2027-03-01T09:00:00Z" }, others: [{ user: "u_2", name: "Carla van Voorbeeld", account: "carla.van.voorbeeld@made-up.example", tied_at: "2026-12-02T09:00:00Z", until: "2027-03-02T09:00:00Z" }], notices: { ...NOTICES, on: true, trouble: "not_there", sent_at: "2026-12-13T08:02:00Z" } };
const WELL = { ...ON, others: [], notices: { ...NOTICES, on: true, sent_at: "2026-12-14T08:02:00Z" } };
const M365 = { connection: { status: "not_connected", account: null, parts: [], connected_at: null, ended_reason: null }, mail: { folder: null, looked_at: null, filed: 0, busy: 0, refused: 0, left_alone: 0, was_there: 0, passing: false, why: [] }, files: { kind: null, folder: null, web_url: null, filed: 0, stuck: 0, why: [] }, last_run: null };
let state: object = OFF;
w.instead.answer = (path) => (path === "/v1/teams" ? { status: 200, body: JSON.stringify(state) } : path === "/v1/m365" ? { status: 200, body: JSON.stringify(M365) } : null);
let failed = 0;
const ok = (cond: unknown, what: string, more = "") => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}${more ? `: ${more}` : ""}`); } };
async function look(name: string, o: { width: number; dark: boolean; lang: "en" | "nl"; open?: boolean }): Promise<void> {
  const ctx = await browser.newContext({ viewport: { width: o.width, height: 3000 }, colorScheme: o.dark ? "dark" : "light", serviceWorkers: "block", reducedMotion: "reduce", deviceScaleFactor: 2 }), page = await ctx.newPage(), errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message)); page.on("console", (x) => { if (x.type() === "error") errors.push(x.text()); });
  await ctx.addInitScript({ content: `(()=>{const real=Date,off=${w.cloud.clock.now.getTime()}-real.now();window.Date=class extends real{constructor(...a){if(a.length)super(...a);else super(real.now()+off)}static now(){return real.now()+off}};localStorage.setItem('purser.cloud.language','${o.lang}');sessionStorage.setItem('purser.cloud.session',${scriptJson(JSON.stringify(w.owner))})})()` });
  await page.goto(`${w.origin}/#/connections`);
  await page.waitForSelector("#teams .oc-b h2.oc-h", { timeout: 30_000 });
  if (o.open) await page.evaluate(() => { for (const d of document.querySelectorAll<HTMLElement>("#teams .oc-x")) d.hidden = false; });
  const wide = await page.evaluate(() => [...document.querySelectorAll("#teams, #teams *")].filter((e) => e.getBoundingClientRect().right > innerWidth + 0.5).map((e) => `${e.tagName}.${e.className}`));
  ok(!wide.length, `${name}: nothing is wider than the screen`, wide.slice(0, 5).join(" "));
  const small = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>("#teams button, #teams input, #teams select, #teams summary")].filter((e) => e.checkVisibility() && e.getBoundingClientRect().height < 40).map((e) => e.innerText || e.id));
  if (o.width < 500) ok(!small.length, `${name}: every button is large enough for a thumb`, small.join(", "));
  ok(!errors.length, `${name}: no error`, errors.join(" | ").slice(0, 300));
  if (process.argv[2]) await page.locator("#teams").screenshot({ path: join(process.argv[2], `card-${name}.png`) });
  await ctx.close();
}
await look("off-phone-nl", { width: 390, dark: false, lang: "nl" });
state = ON;
for (const o of [["on-phone-nl", 390, false, "nl"], ["on-phone-dark-en", 390, true, "en"], ["on-small-nl", 320, false, "nl"], ["on-laptop-en", 1366, false, "en"]] as const) await look(o[0], { width: o[1], dark: o[2], lang: o[3], open: o[0].includes("small") });
state = WELL;
for (const o of [["well-laptop-nl", 1366, false, "nl"], ["well-laptop-dark-en", 1366, true, "en"]] as const) await look(o[0], { width: o[1], dark: o[2], lang: o[3] });
const ROOM = { id: "r_made-up-1", name: "Betalingen", by: "Anna", since: "2026-12-10T09:00:00Z", day: "2026-12-11", trouble: null };
state = { ...WELL, chat: { offer: { id: "r_made-up-1", added_at: "2026-12-14T09:12:00Z", name: "Betalingen" }, room: null } };
for (const o of [["chat-offer-laptop-nl", 1366, false, "nl"], ["chat-offer-phone-dark-en", 390, true, "en"]] as const) await look(o[0], { width: o[1], dark: o[2], lang: o[3] });
state = { ...WELL, chat: { offer: null, room: ROOM } }; await look("chat-on-phone-nl", { width: 390, dark: false, lang: "nl", open: true });
state = { ...WELL, chat: { offer: null, room: { ...ROOM, trouble: "not_there" } } }; await look("chat-lost-small-en", { width: 320, dark: false, lang: "en", open: true });
state = OFF;
await look("off-laptop-nl", { width: 1366, dark: false, lang: "nl" });
await browser.close(); await w.close();
console.log(failed ? `${failed} failed` : "all well");
process.exit(failed ? 1 : 0);
