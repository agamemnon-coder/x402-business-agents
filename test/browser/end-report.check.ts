// "I have seen enough" in Chromium (28 Dec 2026, cloud/src/consoleReport.ts): a company made with a pilot key brings in five
// practice invoices, pays and signs, presses the button on Your pilot and reads its end report; and a second one with thirty
// made-up rows. The engine is the real one and no Claude is asked, so nothing leaves this machine. Test money only.
// Run: npx tsx test/browser/end-report.check.ts [screenshot dir]
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Page } from "playwright";
import { FakeAuthenticator } from "../../src/redteam/authenticator.js";
import { ORIGIN, RP, testCloud, type TestTenant } from "../support/cloud.js";
import { endFirm, many } from "../support/endFirm.js";

const shots = process.argv[2] ?? "";
if (shots) mkdirSync(shots, { recursive: true });
let failed = 0;
const ok = (cond: unknown, what: string) => { if (cond) console.log(`ok    ${what}`); else { failed++; console.log(`FAIL  ${what}`); } };
const c = testCloud({ engine: true, secureDefaults: true }); c.env.outbound = async () => new Response("{}", { status: 200 });
c.clock.now = new Date(); const tick = setInterval(() => { c.clock.now = new Date(); }, 20);
const browser = await chromium.launch(), errors: string[] = [];
async function open(t: TestTenant, slug: string, lang: "en" | "nl"): Promise<Page> {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce", acceptDownloads: true });
  await ctx.route("**/*", async (route) => {
    const r = route.request(); if (!r.url().startsWith(ORIGIN)) return route.abort();
    const { "user-agent": _agent, ...headers } = r.headers(), res = await c.fetch(r.url(), { method: r.method(), headers, ...(r.postDataBuffer() ? { body: new Uint8Array(r.postDataBuffer()!) } : {}) });
    await route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: Buffer.from(await res.arrayBuffer()) });
  });
  const page = await ctx.newPage(); page.setDefaultTimeout(30_000);
  page.on("pageerror", (e) => errors.push(String(e))); page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
  await page.addInitScript(([token, l, s]) => { sessionStorage.setItem("purser.cloud.session", JSON.stringify({ token, exp: Date.now() + 9e5, slug: s })); localStorage.setItem("purser.cloud.language", l!); localStorage.setItem(`purser.cloud.steps.${s!}`, JSON.stringify({ opened: true, on: true, held: true, no_own: true })); }, [t.session, lang, slug]);
  return page;
}
const LOOKS = [["wide-dark", 2000, 1080, "dark"], ["laptop-light", 1440, 900, "light"], ["phone-light", 390, 844, "light"]] as const;
async function look(p: Page, name: string) {
  for (const [tag, width, height, colorScheme] of LOOKS) {
    await p.setViewportSize({ width, height }); await p.emulateMedia({ colorScheme }); await p.waitForTimeout(150);
    ok(await p.evaluate("document.documentElement.scrollWidth <= innerWidth"), `${name} fits, ${tag}`);
    ok(await p.evaluate("[...document.querySelectorAll('.rp *')].every((e) => ![...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) || parseFloat(getComputedStyle(e).fontSize) >= 16)"), `${name}: no letters under 16 px, ${tag}`);
    if (shots) await p.screenshot({ path: join(shots, `${name}-${tag}.png`), fullPage: true });
  }
  await p.setViewportSize({ width: 1440, height: 900 });
}
const text = async (p: Page, sel: string) => (await p.innerText(sel)).replace(/\s+/g, " ");

try {
  const T = await c.tenant("end-walk", { sandbox: true }), key = T.session, req = (path: string, body: object = {}) => c.req("POST", path, { key, body });
  const phone = new FakeAuthenticator("platform"), s = await req("/v1/engine/passkey/start");
  await req("/v1/engine/passkey/finish", { code: s.json.code, credential: phone.register({ challenge: s.json.challenge as string, origin: ORIGIN, rpId: RP }) });
  await req("/v1/sandbox/practice-limit");
  const page = await open(T, "end-walk", "nl");
  await page.goto(`${ORIGIN}/#/report`); await page.waitForSelector("#rp-go"); ok(/nog niets om te tellen/.test(await text(page, "#view h1")), "with nothing in it, the report says so and leads to the Sandbox"); await look(page, "1-none");
  await page.goto(`${ORIGIN}/#/sandbox`); await page.waitForSelector(".sm-board"); await page.waitForTimeout(600); ok(await page.locator("#hu-enough").count() === 0, "the Sandbox does not ask before there is anything to look back on");
  for (const b of [{ one: "small", seed: "a" }, { trap: "changed_iban", seed: "b" }, { one: "big", seed: "c" }, { one: "small", seed: "d" }, { one: "small", seed: "e" }]) await req("/v1/sandbox/generate", { pack: "mixed", n: 1, ...b });
  for (const i of ((await c.req("GET", "/v1/engine/invoices", { key })).json.items as { id: string; status: string }[]).filter((x) => x.status === "ready")) {
    const r = (await req(`/v1/engine/invoices/${i.id}/pay`)).json as unknown as { alone?: boolean; proposal: { id: string; terms_sha256: string; challenge: string } };
    if (r.alone) continue;
    await new Promise((done) => setTimeout(done, 1_200));
    await req(`/v1/engine/proposals/${r.proposal.id}/approve`, { terms_sha256: r.proposal.terms_sha256, credential: phone.sign({ challenge: r.proposal.challenge, origin: ORIGIN, rpId: RP }) });
  }
  await req("/v1/engine/sync");
  for (const from of ["closing", "exit"]) { await page.goto(`${ORIGIN}/#/overview`); await page.waitForTimeout(500); await page.goto(`${ORIGIN}/#/${from}`); await page.waitForSelector("#rp-list"); ok(page.url().endsWith("#/report"), `#/${from} leads a company made with a pilot key to its end report`); }
  await page.goto(`${ORIGIN}/#/sandbox`); await page.waitForSelector("#hu-enough"); ok(true, "after three finished invoices the Sandbox offers it"); await look(page, "2-sandbox");
  await page.goto(`${ORIGIN}/#/pilot`); await page.waitForSelector("#hu-enough"); await look(page, "3-pilot");
  const notes = () => c.env.sql.all<{ id: string; text: string }>("SELECT id, text FROM pilot_feedback WHERE tenant_id = ?", [T.id]);
  const took = await page.evaluate("new Promise((done) => { const t = performance.now(); document.querySelector('#hu-enough').click(); const look = () => (document.querySelector('#rp-time, .skel') || !document.querySelector('#hu-enough')) ? done([performance.now() - t, true]) : performance.now() - t > 9000 ? done([9000, false]) : requestAnimationFrame(look); look(); })") as [number, boolean];
  // The old page stands until the report can be drawn (./consoleFast.ts): then it is there at once, never an empty form for long.
  ok(took[1] && took[0] < 1_000 * Number(process.env.CHECK_SLOW ?? 2), `the report comes in place of the page: ${Math.round(took[0])} ms`);
  await page.waitForSelector("#rp-list"); await page.waitForTimeout(300); ok((await notes()).length === 1, "the owner of Purser is told once");
  const says = await text(page, "#view h1"); ok(says === "5 facturen. Purser betaalde er 3 zelf, jij tekende er 1 en 1 is tegengehouden.", `one sentence says it: ${says}`);
  ok(await page.locator(".rp-r").count() === 5 && await page.locator(".rp-r.bad .rp-why").count() === 1, "each invoice has its line, and the stopped one says why");
  ok(/Claude las er geen/.test(await text(page, "#rp-ai")) && !/\$\d/.test(await text(page, "#view")), "no Claude, no cost: it says so and shows no dollars");
  const times = await text(page, "#rp-time"); ok(/s van binnen tot gecontroleerd/.test(times) && /wachten op jouw handtekening/.test(times) && !/geen tijd vastgelegd/.test(times), `the engine measured each check itself, and a person's own waiting stands apart (${times})`);
  await look(page, "4-report-five");
  await page.click("#rp-save"); ok(await page.locator("#rp-saves .note-bad").count() === 1, "the two questions are asked for by name when they are empty");
  await page.fill("#wl-n", "60"); await page.fill("#wl-h", "10"); await page.click("#rp-save"); await page.waitForSelector("#rp-saves .rp-f"); ok(/39 min/.test(await text(page, "#rp-saves")) && /niets over je eigen maand/.test(await text(page, "#rp-saves")), "with the two answers it says what the test saved, and no month");
  const [file] = await Promise.all([page.waitForEvent("download"), page.click("#rp-pdf")]); ok(/eindrapport\.pdf$/.test(file.suggestedFilename()), "the report comes as a PDF");
  await page.click("#rp-talk"); await page.fill("#rp-text", "Kan ik mijn eigen bank koppelen?"); await page.click("#rp-send"); await page.waitForSelector(".rp-talk .note-ok");
  ok((await notes()).some((x) => x.text === "[question · #/report] Ik wil met Max praten. Kan ik mijn eigen bank koppelen?"), "talking to Max is a note in the pilot desk, in the person's words"); await look(page, "5-asked");
  await page.goto(`${ORIGIN}/#/pilot`); await page.click("#hu-enough"); await page.waitForSelector("#rp-list"); ok((await notes()).filter((x) => x.id === "fb_enough").length === 1, "pressed again, nothing more is sent");
  await page.goto(`${ORIGIN}/#/welcome`); await page.waitForSelector("#wl-enough"); ok(true, "the first page offers it as the quiet choice, once something was tried"); await look(page, "6-welcome");
  await page.click("#wl-enough"); await page.waitForSelector("#rp-list");
  const B = await c.tenant("end-many", { sandbox: true }); await endFirm(c, B, many(30), new Date(Date.now() - 6 * 3_600_000).toISOString());
  const two = await open(B, "end-many", "en"); await two.goto(`${ORIGIN}/#/report`); await two.waitForSelector("#rp-show"); await look(two, "7-report-thirty");
  await two.click("#rp-show"); ok(await two.locator(".rp-r").count() === 30, "all thirty on one press"); await look(two, "8-report-thirty-all");
} catch (e) { failed++; console.log(`FAIL  the walk stopped: ${String(e)}`); }
ok(!errors.length, `no error on any page${errors.length ? `: ${errors.slice(0, 3).join(" | ")}` : ""}`);
await browser.close(); clearInterval(tick); c.close();
console.log(failed ? `${failed} failed` : "all good");
process.exit(failed ? 1 : 0);
