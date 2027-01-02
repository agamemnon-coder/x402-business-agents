// "Ask for the key" in Teams (cloud/node-host/azure/teamsCall.ts): the panel beside a meeting at the width Teams gives it, as somebody who tied
// their account to ask only, and the meeting's stage, in Teams' three colours. The library of Microsoft's is a stand-in here: what it is asked is
// what is checked (the token, and the stage's own address), not how Teams shows it. Every address is answered here; nothing leaves this machine.
//   npx tsx test/browser/teams-call.check.ts [folder for pictures]
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { join } from "node:path";
import type { Page } from "playwright";
import { callPage } from "../../cloud/node-host/azure/teamsCall.js";
import { tabHeaders } from "../../cloud/node-host/azure/teamsTab.js";
import { addPerson, ORIGIN, testCloud, type TestTenant } from "../support/cloud.js";
import "../support/fieldSealKey.js";
import { ANNA, BORIS, FakeTeams, invoice, tie, withTeams } from "../support/fakeTeams.js";

const { chromium } = createRequire(import.meta.url)("playwright") as typeof import("playwright"), pictures = process.argv[2];
let failed = 0;
const ok = (cond: unknown, what: string, more = "") => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}${more ? `: ${more}` : ""}`); } };
const c = testCloud(); c.clock.now = new Date("2026-11-10T13:59:00Z");
const ms = await new FakeTeams().init(); await withTeams(c, ms); const A = await c.tenant("company-a"), tom = await addPerson(c, "company-a", A.session, "clerk", "Tom de Wit"), anna = await addPerson(c, "company-a", A.session, "cfo", "Anna Visser"); await invoice(c, A.id, "AP-1");
c.clock.now = new Date("2026-11-10T14:00:00Z"); await c.env.sql.run("UPDATE users SET display_name = 'Otto van Dam' WHERE id = ?", [A.owner]);
const LIB = (theme: string, locale: string, o: { token: string | null; stage: boolean }) => `window.asked=[];window.opened=[];window.microsoftTeams={app:{initialize:async()=>{},getContext:async()=>({app:{theme:${JSON.stringify(theme)},locale:${JSON.stringify(locale)}}}),registerOnThemeChangeHandler(){},openLink:async(u)=>{window.opened.push(u)}},authentication:{getAuthToken:async()=>{${o.token ? `return ${JSON.stringify(o.token)}` : "throw new Error('no')"}}},meeting:{shareAppContentToStage:(f,u)=>{window.asked.push(u);f(${o.stage ? "null,true" : "{errorCode:501},null"})}}};`;
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
async function open(o: { w: number; h: number; theme: string; locale: string; path: string; token?: string | null; stage?: boolean }): Promise<{ p: Page; errors: string[]; end(): Promise<void> }> {
  const ctx = await browser.newContext({ viewport: { width: o.w, height: o.h }, deviceScaleFactor: o.w < 600 ? 2 : 1, timezoneId: "Europe/Amsterdam" }), p = await ctx.newPage(), errors: string[] = [], lib = LIB(o.theme, o.locale, { token: o.token === undefined ? await ms.tabToken(BORIS) : o.token, stage: o.stage ?? true });
  await ctx.addInitScript({ content: "globalThis.__name=(f)=>f" }); p.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); }); p.on("pageerror", (e) => errors.push(String(e)));
  await p.route("**/*", async (r) => { const u = new URL(r.request().url()); if (u.origin !== ORIGIN) return r.abort(); if (u.pathname === "/lib.js") return r.fulfill({ contentType: "text/javascript", headers: { "access-control-allow-origin": "*" }, body: lib });
    if (u.pathname.startsWith("/v1/teams/call")) return r.fulfill({ contentType: "text/html", headers: tabHeaders("N"), body: callPage({ origin: ORIGIN, nonce: "N", lang: "nl", theme: "default", stage: u.searchParams.get("id"), lib: { src: `${ORIGIN}/lib.js`, integrity: `sha384-${createHash("sha384").update(lib).digest("base64")}` } }) });
    const q = r.request(), a = await c.fetch(q.url(), { method: q.method(), headers: q.headers(), ...(q.postData() ? { body: q.postData()! } : {}) }); return r.fulfill({ status: a.status, headers: Object.fromEntries(a.headers), body: Buffer.from(await a.arrayBuffer()) }); });
  await p.goto(`${ORIGIN}${o.path}`); return { p, errors, end: () => ctx.close() };
}
async function look(s: { p: Page; errors: string[] }, name: string, says: RegExp): Promise<void> {
  await s.p.waitForFunction((r) => new RegExp(r).test(document.querySelector("h1")?.textContent ?? ""), says.source, { timeout: 12_000 }).catch(() => undefined); const h = (await s.p.locator("h1").innerText().catch(() => "")).replace(/\n/g, " "), wide = await s.p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  ok(says.test(h), `${name}: ${h}`); ok(wide <= 0, `${name}: no wider than its place`); ok(!s.errors.length, `${name}: nothing blocked, no error`, s.errors.join(" | ").slice(0, 300)); if (pictures) await s.p.screenshot({ path: join(pictures, `call-${name}.png`), fullPage: true });
}
const none = await open({ w: 320, h: 720, theme: "default", locale: "nl-nl", path: "/v1/teams/call" }); await look(none, "not-tied", /^Is het echt je collega/); await none.p.locator("button", { hasText: "Koppel het in Purser" }).click(); ok((await none.p.evaluate(() => (window as never as { opened: string[] }).opened))[0] === `${ORIGIN}/#/connections`, "tying is in Purser, in the person's own browser"); await none.end();
await tie(c, ms, A); await tie(c, ms, { ...A, session: tom.session, ownerPasskey: tom.passkey } as TestTenant, BORIS);
for (const [name, theme, locale, w] of [["nl", "default", "nl-nl", 320], ["dark-en", "dark", "en-us", 320], ["contrast-nl", "contrast", "nl-nl", 360]] as const) {
  const nl = locale.startsWith("nl"), s = await open({ w, h: 720, theme, locale, path: "/v1/teams/call", stage: theme !== "dark" }); await look(s, `panel-${name}-1`, nl ? /^Is het echt/ : /^Is it really/); ok(!(await s.p.locator("#ik-sum").count()), `panel-${name}: an account that only asks is asked no amount`); await s.p.locator(".ik-row", { hasText: "Anna" }).click(); await look(s, `panel-${name}-2`, nl ? /cijfers tegen Anna/ : /digits to Anna/);
  const { stage_id, code, answer_id } = (await c.env.sql.first<{ stage_id: string; code: string; answer_id: string }>("SELECT * FROM key_checks WHERE state = 'open'"))!; await s.p.locator("button", { hasText: nl ? "Laat het iedereen zien" : "Show it to everybody" }).click();
  const at = `${ORIGIN}/v1/teams/call/stage?id=${stage_id}`, { asked, opened } = await s.p.evaluate(() => ({ asked: (window as never as { asked: string[] }).asked, opened: (window as never as { opened: string[] }).opened })); ok(asked[0] === at, `panel-${name}: its own page goes on the stage`); ok(theme === "dark" ? opened[0] === `${ORIGIN}/key/s/${stage_id}` : !opened.length, `panel-${name}: where Teams does not put it there, it opens in the browser to share by hand`); ok(!(await s.p.content()).includes(answer_id), `panel-${name}: the address to answer at is not in it`);
  const all = await open({ w: 1280, h: 720, theme, locale, path: at.slice(ORIGIN.length), token: null }); await look(all, `stage-${name}-1`, nl ? /^Anna typt/ : /^Anna types/); ok((await all.p.innerText(".ik-code")) === code, `stage-${name}: everybody sees the digits`); ok(!/48|Visser|Tom|company/.test((await all.p.innerText("main")).replace(code, "")), `stage-${name}: no amount, no other name, no company`); if (theme === "default") { const own = await open({ w, h: 720, theme, locale, path: "/v1/teams/call", token: await ms.tabToken(ANNA) }); await own.p.waitForSelector("#ik-sum"); ok(true, "an owner's own tie may name an amount"); await own.end(); }
  const end = theme === "dark" ? "here" : "not_me"; await c.env.sql.run("UPDATE key_checks SET state = ?, ended_at = ? WHERE state = 'open'", [end, c.clock.now.toISOString()]); await look(s, `panel-${name}-3`, end === "here" ? /^Anna gave the key/ : /^Dit is niet Anna/); await look(all, `stage-${name}-2`, end === "here" ? /^Anna gave the key/ : /^Dit is niet Anna/); if (end === "not_me") { await s.p.locator(".ik-link", { hasText: "Ik heb dit gezien" }).click(); await s.p.waitForSelector(".ik-row"); ok(true, `panel-${name}: "not me" stays until somebody says they saw it`); } await s.end(); await all.end(); void anna;
}
const away = await open({ w: 320, h: 720, theme: "default", locale: "en-gb", path: "/v1/teams/call", token: null }); await away.p.waitForFunction(() => /Teams does not say who you are/.test(document.body.textContent ?? "")); ok(true, "no token of Teams': it says so, and where else to ask"); await away.end();
await browser.close(); c.close(); console.log(failed ? `${failed} failed` : "all well"); process.exit(failed ? 1 : 0);
